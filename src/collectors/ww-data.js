'use strict';

/*
 * 鸣潮（Wuthering Waves / ww）游戏内中文文本采集器
 * 数据源：Dimbreath/WutheringData 解包仓库 TextMap/zh-Hans（已镜像到 sources/）
 * 库洛游戏，非米哈游，不使用米游社 bbs-api。
 *
 * 说明（为什么用启发式分块）：
 *   WutheringData 的 TextMap 是纯本地化表 {tid: "中文文本"}，数值 tid 本身不含"属于哪个角色/武器"的信息；
 *   精确分组本需 ConfigDB 结构化映射，但本仓库未附带 ConfigDB（上游 404）。
 *   因此采用"标题行/内容行"启发式 + 少数文件特例分块，得到连贯可检索的文档。
 *   凡无法可靠分组的低价值/无水帖源（UI 字符串 Text、test 成就、Speaker 名表、TidText 名字字典、
 *   PhantomSkill 无名字重复、ResonantChain 机械文本）一律跳过，避免污染语料库。
 *
 * exports.collect() → 返回 ww 文档数组（同步）。
 */

const fs = require('fs');
const path = require('path');
const { SOURCES_BASE, clean, cleanGameText, readJson, createAdder } = require('./_shared');

const TEXTDIR = path.join(SOURCES_BASE, 'WutheringData', 'TextMap', 'zh-Hans');
const SRC_URL = 'https://github.com/Dimbreath/WutheringData/tree/main/TextMap/zh-Hans';
const DATA_SRC = 'Dimbreath/WutheringData (TextMap/zh-Hans)';

function load(f) {
  return readJson(path.join(TEXTDIR, f)) || {};
}
function vals(obj) {
  return Object.values(obj).map((x) => clean(String(x == null ? '' : x)));
}
function dedupeLines(body) {
  const seen = new Set();
  const out = [];
  for (const p of String(body).split('\n')) {
    const s = p.trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out.join('\n');
}

// 通用分块：短且无中文标点的行视为"标题/新块起点"，其余累积为正文；
// mergeLabels 命中的行并入当前块（如怪物图鉴里的"幻象-失序种"类别标签）。
function chunkUniversal(arr, { mergeLabels = null } = {}) {
  const blocks = [];
  let cur = null;
  const isHeader = (t) => t.length <= 16 && !/[。，！？；：、!?;:]/.test(t);
  for (const t of arr) {
    if (!t) continue;
    if (mergeLabels && mergeLabels.test(t)) {
      if (!cur) cur = { title: '未命名', body: '' };
      cur.body = cur.body ? cur.body + '\n' + t : t;
      continue;
    }
    if (isHeader(t)) {
      if (cur && cur.body) blocks.push(cur);
      cur = { title: t, body: '' };
    } else {
      if (!cur) cur = { title: '未命名', body: '' };
      cur.body = cur.body ? cur.body + '\n\n' + t : t;
    }
  }
  if (cur && cur.body) blocks.push(cur);
  return blocks;
}

module.exports.collect = function collectWWData() {
  const { newDocs, add } = createAdder();

  // 1) 角色介绍：RoleInfo 固定 [名字, 称号, 描述, "敬请期待"(占位)] × N
  const role = vals(load('RoleInfo.json'));
  const roleNames = new Set();
  for (let i = 0; i + 2 < role.length; i += 4) {
    const name = role[i], title = role[i + 1], desc = cleanGameText(role[i + 2], 'ww');
    if (name) roleNames.add(name);
    if (!name || !desc || desc.length < 10) continue;
    add({
      game: 'ww', type: 'character_intro', id: `ww:wwdata:roleinfo:${i}`,
      title: `${name} · ${title}`, body: desc,
      tags: ['鸣潮', '角色介绍', name, title], url: SRC_URL,
      meta: { dataSource: DATA_SRC },
    });
  }

  // 2) 角色故事：FavorStory 固定 [章节标题, 章节正文] 交替
  const story = vals(load('FavorStory.json'));
  for (let i = 0; i + 1 < story.length; i += 2) {
    const title = story[i], body = cleanGameText(story[i + 1], 'ww');
    if (!body || body.length < 20) continue;
    add({
      game: 'ww', type: 'character_story', id: `ww:wwdata:favorstory:${i}`,
      title, body, tags: ['鸣潮', '角色故事'], url: SRC_URL,
      meta: { dataSource: DATA_SRC },
    });
  }

  // 3) 角色语音/心声：FavorWord，以"·一"为块起点，
  //    同块内累积后续"心声·二..五 / 回想·一.."等，并用"<角色名>的喜好/烦恼/想法"自动关联归属角色。
  const fw = vals(load('FavorWord.json'));
  const fwBlocks = [];
  let fwCur = null;
  const isVoiceStart = (t) => /·一$/.test(t);
  for (const t of fw) {
    if (!t) continue;
    if (isVoiceStart(t)) {
      if (fwCur && fwCur.body) fwBlocks.push(fwCur);
      fwCur = { title: t, body: '' };
    } else {
      if (!fwCur) fwCur = { title: '鸣潮语音', body: '' };
      fwCur.body = fwCur.body ? fwCur.body + '\n\n' + t : t;
    }
  }
  if (fwCur && fwCur.body) fwBlocks.push(fwCur);
  let currentRole = '';
  let prevEnded = false;
  fwBlocks.forEach((b, idx) => {
    const cleanBody = cleanGameText(b.body, 'ww');
    const m = cleanBody.match(/([\u4e00-\u9fff]{2,6})的(?:喜好|烦恼|想法)/);
    if (m && roleNames.has(m[1])) currentRole = m[1];
    else if (prevEnded && /^闲趣·一$/.test(b.title)) currentRole = '漂泊者';
    const title = currentRole ? `${currentRole} · ${b.title}` : `鸣潮语音 · ${b.title}`;
    const tags = ['鸣潮', '角色语音', currentRole].filter(Boolean);
    add({
      game: 'ww', type: 'character_story', id: `ww:wwdata:favorword:${idx}`,
      title, body: cleanBody,
      tags, url: SRC_URL, meta: { dataSource: DATA_SRC, roleName: currentRole || undefined },
    });
    prevEnded = /力竭·一$/.test(b.title);
  });

  // 4) 技能：Skill [技能名, 技能描述] 交替（含 <color> 标签，clean 已剥离）
  chunkUniversal(vals(load('Skill.json'))).forEach((b, idx) => {
    if (b.body.length < 10) return;
    add({
      game: 'ww', type: 'character_story', id: `ww:wwdata:skill:${idx}`,
      title: `${b.title} · 技能`, body: b.body,
      tags: ['鸣潮', '技能', b.title], url: SRC_URL, meta: { dataSource: DATA_SRC },
    });
  });

  // 5) 武器：WeaponConf 以含"·"的条目为武器名，其余（含"武器"类别标签、重复 lore）并入正文
  const wc = vals(load('WeaponConf.json'));
  const wcBlocks = [];
  let wcCur = null;
  for (const t of wc) {
    if (!t) continue;
    if (/·/.test(t)) {
      if (wcCur && wcCur.body) wcBlocks.push(wcCur);
      wcCur = { title: t, body: '' };
    } else if (t !== '武器') {
      if (!wcCur) wcCur = { title: '武器', body: '' };
      wcCur.body = wcCur.body ? wcCur.body + '\n\n' + t : t;
    }
  }
  if (wcCur && wcCur.body) wcBlocks.push(wcCur);
  wcBlocks.forEach((b, idx) => {
    const body = dedupeLines(b.body);
    if (body.length < 10) return;
    add({
      game: 'ww', type: 'weapon_story', id: `ww:wwdata:weapon:${idx}`,
      title: b.title, body, tags: ['鸣潮', '武器', b.title], url: SRC_URL,
      meta: { dataSource: DATA_SRC },
    });
  });

  // 6) 敌人：MonsterInfo（怪物描述）+ MonsterHandBook（怪物图鉴，含"幻象-xxx"类别标签并入正文）
  chunkUniversal(vals(load('MonsterInfo.json')), { mergeLabels: /幻象/ }).forEach((b, idx) => {
    if (b.body.length < 8) return;
    add({
      game: 'ww', type: 'enemy', id: `ww:wwdata:monster:${idx}`,
      title: b.title, body: b.body, tags: ['鸣潮', '敌人', b.title], url: SRC_URL,
      meta: { dataSource: DATA_SRC },
    });
  });
  chunkUniversal(vals(load('MonsterHandBook.json')), { mergeLabels: /幻象/ }).forEach((b, idx) => {
    if (b.body.length < 8) return;
    const sci = b.body.match(/学名[“"]([^”"\n]{1,24})[”"]/);
    const resType = b.body.match(/^【([^】\n]{1,12})】/);
    let title = `${b.title} · 图鉴`;
    if (sci) title = `${sci[1]} · ${b.title}图鉴`;
    else if (resType && /抗性/.test(b.body)) title = `${b.title}抗性 · ${resType[1]}`;
    add({
      game: 'ww', type: 'enemy', id: `ww:wwdata:monsterhb:${idx}`,
      title, body: b.body, tags: ['鸣潮', '敌人图鉴', b.title, sci ? sci[1] : ''].filter(Boolean), url: SRC_URL,
      meta: { dataSource: DATA_SRC },
    });
  });

  // 7) 物品/材料：ItemInfo [物品名, 描述...] 交替，正文去重
  chunkUniversal(vals(load('ItemInfo.json'))).forEach((b, idx) => {
    const body = dedupeLines(b.body);
    if (body.length < 5) return;
    add({
      game: 'ww', type: 'material', id: `ww:wwdata:item:${idx}`,
      title: b.title, body, tags: ['鸣潮', '物品', b.title], url: SRC_URL,
      meta: { dataSource: DATA_SRC },
    });
  });

  // 8) 任务：Quest [任务名, 描述] 交替；主线"残鸣初奏"等出现重复，按 标题+正文 全局去重
  const qBlocks = chunkUniversal(vals(load('Quest.json')));
  const qSeen = new Set();
  qBlocks.forEach((b, idx) => {
    const key = b.title + '||' + b.body;
    if (qSeen.has(key)) return;
    qSeen.add(key);
    add({
      game: 'ww', type: 'quest', id: `ww:wwdata:quest:${idx}`,
      title: b.title, body: b.body, tags: ['鸣潮', '任务', b.title], url: SRC_URL,
      meta: { dataSource: DATA_SRC },
    });
  });

  // 9) 主线剧情对话：MultiText_1sthalf，key=MAIN_<场景>_<序号>，按场景前缀分组成连贯片段
  const mt = load('MultiText_1sthalf.json');
  const groups = {};
  for (const [k, v] of Object.entries(mt)) {
    const g = k.replace(/_\d+$/, '');
    const idx = parseInt((k.match(/_(\d+)$/) || [])[1] || '0', 10);
    (groups[g] = groups[g] || []).push({ idx, text: clean(String(v == null ? '' : v)) });
  }
  for (const g of Object.keys(groups)) {
    const lines = groups[g].sort((a, b) => a.idx - b.idx).map((x) => x.text).filter(Boolean);
    const body = lines.join('\n');
    if (body.length < 15) continue;
    add({
      game: 'ww', type: 'dialogue', id: `ww:wwdata:multitext:${g}`,
      title: `鸣潮主线剧情 · ${lines[0].slice(0, 18)}`, body,
      tags: ['鸣潮', '主线剧情对话'], url: SRC_URL, meta: { dataSource: DATA_SRC },
    });
  }

  // 10) 过场对话：SubtitleText [说话人, 台词] 交替，按 ~24 行（约12组）切块成可读对话片段
  const st = vals(load('SubtitleText.json'));
  const CHUNK = 24;
  for (let i = 0; i < st.length; i += CHUNK) {
    const slice = st.slice(i, i + CHUNK).filter(Boolean);
    if (slice.length < 4) continue;
    add({
      game: 'ww', type: 'dialogue', id: `ww:wwdata:subtitle:${i}`,
      title: `鸣潮过场对话 · ${slice[0].slice(0, 14)}`, body: slice.join('\n'),
      tags: ['鸣潮', '过场对话'], url: SRC_URL, meta: { dataSource: DATA_SRC },
    });
  }

  return newDocs;
};
