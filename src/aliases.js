'use strict';

/*
 * 多游戏角色别名 / 称号 / 俗称映射表。
 * 作用：
 *   1. 构建期（build-index.js）：给匹配本名的角色/干员实体注入别名到索引标签与拼音字段；
 *   2. 查询期（search.js）：把「雷神 / 草神 / 公子 / 萨姆」等常用俗称关联到对应实体并置顶。
 */

const { toSimplified } = require('./t2s');

const ENTITY_ALIASES = {
  // 原神
  '雷电将军': ['雷神', '影', '巴尔泽布', '雷电影'],
  '纳西妲': ['草神', '小草神', '布耶尔'],
  '温迪': ['风神', '巴巴托斯', '卖唱的'],
  '钟离': ['岩神', '岩王帝君', '摩拉克斯', '帝君'],
  '芙宁娜': ['水神', '芙芙', '芙卡洛斯'],
  '玛薇卡': ['火神', '希巴拉克'],
  '达达利亚': ['公子', '阿贾克斯', '鸭鸭'],
  '流浪者': ['散兵', '国崩', '倾奇者', '阿帽'],
  '阿蕾奇诺': ['仆人', '佩露薇利'],
  '那维莱特': ['水龙', '水龙王', '最高审判官'],
  '神里绫华': ['绫华', '神里', '白鹭公主'],
  '神里绫人': ['绫人', '大舅哥'],
  '枫原万叶': ['万叶', '叶天帝'],
  '八重神子': ['神子', '八重', '狐狸'],
  '珊瑚宫心海': ['心海', '军师'],
  '荒泷一斗': ['一斗', '牛牛'],
  '艾尔海森': ['海森', '书记官'],
  '莱欧斯利': ['莱欧', '典狱长', '公爵'],
  '茜特菈莉': ['黑曜石奶奶', '奶奶'],
  '丝柯克': ['师父'],
  '胡桃': ['堂主', '胡堂主'],
  '甘雨': ['椰羊', '王小美'],
  '刻晴': ['阿晴', '刻师傅'],
  '宵宫': ['烟花店老板'],
  '魈': ['降魔大圣', '金鹏'],
  '闲云': ['留云借风真君', '留云'],

  // 绝区零
  '星见雅': ['雅', '星见 雅', '虚狩'],
  '艾莲': ['艾莲·乔', '鲨鱼妹'],
  '莱卡恩': ['冯·莱卡恩', '狼哥'],
  '月城柳': ['柳'],
  '浅羽悠真': ['悠真'],
  '安比': ['安比·德玛拉'],
  '比利': ['比利·奇德'],
  '妮可': ['妮可·德玛拉'],
  '猫又': ['猫宫又奈'],
  '可琳': ['可琳·威克斯'],
  '简': ['简·杜'],

  // 鸣潮
  '今汐': ['令尹', '今州令尹'],
  '玦园': ['维里奈'],
  '维里奈': ['玦园'],
  '白莲': ['白芷'],
  '白芷': ['白莲'],
  '漂泊者': ['主角', '爷'],
  '长离': ['长离大人'],
  '守岸人': ['黑海岸'],

  // 崩坏：星穹铁道
  '三月七': ['小三月', '看板娘'],
  '丹恒•饮月': ['饮月', '饮月君', '龙尊', '丹恒·饮月'],
  '丹恒•腾荒': ['腾荒', '丹恒·腾荒'],
  '黄泉': ['雷电忘川守芽衣', '巡海游侠'],
  '大黑塔': ['黑塔女士'],
  '砂金': ['卡卡瓦夏'],
  '流萤': ['萨姆'],
  '阮•梅': ['阮梅'],
  '托帕&账账': ['托帕'],
  '开拓者': ['星', '穹', '爷', '主角'],

  // 明日方舟
  '阿米娅': ['兔兔', '小兔子', '驴'],
  '凯尔希': ['老女人', '凯太后', 'M3'],
  '银灰': ['恩希欧迪斯', '真银斩'],
  '能天使': ['阿能', '苹果派'],
  '推进之王': ['维娜', '推王'],
  '艾雅法拉': ['小羊', '火山'],
  '伊芙利特': ['小火龙'],
  '赛雷娅': ['塞妈', '钙质化'],
  '史尔特尔': ['42', '42姐'],
  '玛恩纳': ['叔叔'],
  '维什戴尔': ['ew', 'W异格'],
  'W': ['达不溜'],
  '假日威龙陈': ['水陈'],
  '百炼嘉维尔': ['百嘉'],
  '缄默德克萨斯': ['翼德', '异格德克萨斯'],
  '麒麟R夜刀': ['红刀'],
  '澄闪': ['粉毛'],
  '傀影': ['大猫'],
  '缪尔赛思': ['缪缪', '流形'],
};

function normEntityKey(s) {
  return toSimplified(String(s || ''))
    .toLowerCase()
    .replace(/[\s·•・()（）\-_]+/g, '')
    .trim();
}

// 反向索引：规范化别名/本名 → 规范化本名列表
const ALIAS_TO_CANONICAL = new Map();
const CANONICAL_BY_NORM = new Map();

for (const [canon, aliases] of Object.entries(ENTITY_ALIASES)) {
  const canonNorm = normEntityKey(canon);
  CANONICAL_BY_NORM.set(canonNorm, canon);
  const allTerms = [canon, ...aliases];
  for (const term of allTerms) {
    const k = normEntityKey(term);
    if (!k) continue;
    if (!ALIAS_TO_CANONICAL.has(k)) ALIAS_TO_CANONICAL.set(k, new Set());
    ALIAS_TO_CANONICAL.get(k).add(canonNorm);
  }
}

function getAliasesForName(name, title) {
  const candidates = new Set();
  for (const raw of [name, title]) {
    if (!raw) continue;
    const s = String(raw).trim();
    const beforeParen = s.split(/\s*[（(]\s*/)[0].trim();
    const head = beforeParen.split(/\s*[·•]\s*/)[0].trim();
    for (const part of [s, beforeParen, head]) {
      const n = normEntityKey(part);
      const canon = CANONICAL_BY_NORM.get(n);
      if (canon && ENTITY_ALIASES[canon]) {
        for (const a of ENTITY_ALIASES[canon]) candidates.add(a);
        candidates.add(canon);
      }
    }
  }
  return [...candidates];
}

function resolveAliasCanonical(query) {
  const n = normEntityKey(query);
  if (!n) return [];
  const set = ALIAS_TO_CANONICAL.get(n);
  return set ? [...set] : [];
}

module.exports = {
  ENTITY_ALIASES,
  normEntityKey,
  getAliasesForName,
  resolveAliasCanonical,
};
