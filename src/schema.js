'use strict';

/*
 * 统一文档 Schema —— 多源采集的"通用语言"
 *
 * 设计目标：
 *  1. game-agnostic 基础字段 + 各游戏可在 meta 里扩展；
 *  2. 用 source / official / content_type / tags 三道开关实现"剔除社区水帖"；
 *  3. 任意采集器输出都归一成这个结构，下游索引用同一套逻辑。
 *
 * 过滤规则（解决用户"除了社区那些没有信息量的帖子"）：
 *   - 只保留 official === true 的文档，或 source 为官方/wiki 类来源；
 *   - 社区灌水帖（official=false 且非官方wiki）在 pipeline 阶段被丢弃。
 */

const GAMES = {
  gi: '原神',
  hsr: '崩坏：星穹铁道',
  zzz: '绝区零',
  ww: '鸣潮',
  ark: '明日方舟',
};

const SOURCES = {
  in_game: '游戏内文本（角色故事/任务/书籍/武器背景）',
  official_news: '官方资讯流（米游社官方号 / HoYoLAB / 官网公告）',
  wiki: '官方向资料站（观测枢等，天然无社区水帖）',
  community_db: '社区整理的游戏数据库（yatta / GenshinData 等，结构化、无灌水帖）',
  official_site: '官网',
};

// 内容类型：决定这条文档是什么"性质"的官方内容
const CONTENT_TYPES = {
  character_intro: '角色介绍',
  weapon_story: '武器背景',
  artifact_story: '圣遗物',
  material: '材料',
  food: '食物',
  enemy: '敌人',
  operator: '干员',
  quest: '任务文案',
  book: '书籍',
  bangboo: '邦布',
  event: '活动',
  announcement: '公告',
  version_pv: '版本PV',
  wish: '祈愿',
  other: '其他',
  // 资料补全阶段新增（游戏内中文原文）
  character_story: '角色故事',
  dialogue: '对话文本',
  in_game_post: '游戏内帖子',
  lore: '世界观图鉴',
  story: '剧情文本',
  readable: '可读文本',
};

/**
 * 文本归一化：把来源里常见的"字面转义序列"还原成真正的空白字符。
 * 例如 yatta 接口返回的换行是字面 "\n"（反斜杠+n），必须还原成真实换行，
 * 否则页面会把 `\n` 当普通字符显示成一行。
 * 仅处理明确是转义残骸的序列，不动正常文本。
 */
function normalizeText(s) {
  if (s == null) return '';
  return String(s)
    .replace(/\\n/g, '\n') // 字面反斜杠+n → 换行
    .replace(/\\t/g, '\t') // 字面反斜杠+t → 制表符
    .replace(/\\r/g, '')   // 字面反斜杠+r → 去除
}

/**
 * 创建一篇统一文档。
 * 必填：game, source, official, content_type, title, body
 */
function makeDoc({
  id,
  game = 'gi',
  source,
  official,
  content_type,
  title,
  name = '',
  body = '',
  tags = [],
  meta = {},
  url = '',
}) {
  if (!game || !(game in GAMES)) throw new Error('未知 game: ' + game);
  if (!source || !(source in SOURCES)) throw new Error('未知 source: ' + source);
  if (!content_type || !(content_type in CONTENT_TYPES)) throw new Error('未知 content_type: ' + content_type);
  return {
    id: id || `${game}:${source}:${name || title}`,
    game,
    source,
    official: !!official,
    content_type,
    title: normalizeText(title || name),
    name: normalizeText(name),
    body: normalizeText(body || ''),
    tags: Array.from(new Set(tags.filter(Boolean))),
    meta,
    url,
    collectedAt: new Date().toISOString(),
  };
}

/**
 * 过滤策略：
 *   - 仅「官方资讯流(official_news)」可能混入社区水帖，故只对它用 official 开关过滤；
 *   - 游戏内文本(in_game) / 官方向wiki / 社区数据库(community_db) 都是结构化、无灌水帖的
 *     游戏文本，全部保留（无论 official 真假）。
 * 这样既满足"官方发的东西 + 有信息量的游戏文本都要"，又"剔除社区水帖"。
 */
function isRetained(doc) {
  if (doc.source === 'official_news') return doc.official === true;
  return true;
}

module.exports = { GAMES, SOURCES, CONTENT_TYPES, makeDoc, isRetained, normalizeText };
