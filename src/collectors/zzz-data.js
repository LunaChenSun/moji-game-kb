'use strict';

/*
 * 采集器：zzz-data（绝区零结构化数据库，npm 包）
 * 覆盖：角色(Agents) / 音擎(W-Engines) / 驱动盘(Drive Discs) /
 *      邦布(Bangboos) / 异常(Anomalies) / 致命攻势(Deadly Assaults)
 * 性质：社区整理的结构化游戏数据库，official=false，source=community_db
 *
 * ⚠️ 数据局限（重要，写入 meta 供下游/交接参考）：
 *   zzz-data 仅有「数值与机制」字段，几乎不含官方文案/背景故事/角色生平文字。
 *   唯一的真实文本来自：驱动盘的两/四件套效果、致命攻势的敌人细节与 buff 机制描述。
 *   角色/音擎/邦布的"介绍"由数值字段拼装而成（非官方文案）。
 *   真正的角色故事、任务对话、可读书籍需要 yatta 类源（绝区零暂无可达等价源）。
 */

const path = require('path');
const { makeDoc } = require('../schema');

function load(name) {
  const d = require('zzz-data/data/' + name + '.json');
  return d[Object.keys(d)[0]] || [];
}

function htmlToText(h) {
  if (!h) return '';
  return String(h)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<\/div>/gi, '\n')
    .replace(/<li>/gi, '\n- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function statLine(label, v) {
  return v !== undefined && v !== null && v !== '' ? `${label}：${v}` : '';
}

function mapAgent(a) {
  const tags = [a.attribute, a.specialty, a.attackType, a.faction, '★' + a.rarity].filter(Boolean);
  const body = [
    statLine('英文名', a.enName),
    statLine('属性', a.attribute),
    statLine('定位/职业', a.specialty),
    statLine('攻击类型', a.attackType),
    statLine('阵营', a.faction),
    statLine('支援类型', a.assistType),
    statLine('稀有度', a.rarity),
    '',
    '—— 关键数值 ——',
    statLine('生命值', a.hp),
    statLine('攻击力', a.atk),
    statLine('防御力', a.def),
    statLine('暴击率', a.critRate),
    statLine('暴击伤害', a.critDamage),
    statLine('冲击力', a.impact),
    statLine('异常精通', a.anomalyMastery),
    statLine('异常资质', a.anomalyProficiency),
    statLine('能量上限', a.energyLimit),
    statLine('能量回复', a.energyRegen),
  ]
    .filter(Boolean)
    .join('\n');
  return makeDoc({
    id: `zzz:zzzdata:agent:${a.id}`,
    game: 'zzz',
    source: 'community_db',
    official: false,
    content_type: 'character_intro',
    title: a.name,
    name: a.name,
    body,
    tags,
    meta: {
      enName: a.enName,
      attribute: a.attribute,
      specialty: a.specialty,
      attackType: a.attackType,
      faction: a.faction,
      rarity: a.rarity,
      zzzId: a.id,
      textSource: 'stat-derived',
    },
    url: '',
  });
}

function mapWEngine(w) {
  const tags = [w.specialty, '★' + w.rarity].filter(Boolean);
  const body = [
    statLine('英文名', w.enName),
    statLine('稀有度', w.rarity),
    statLine('适配定位', w.specialty),
    statLine('基础攻击力', w.atk),
    statLine('副词条', w.advancedStat),
    statLine('副词条数值', w.advancedStatValue),
  ]
    .filter(Boolean)
    .join('\n');
  return makeDoc({
    id: `zzz:zzzdata.wengine:${w.id}`,
    game: 'zzz',
    source: 'community_db',
    official: false,
    content_type: 'weapon_story',
    title: w.name,
    name: w.name,
    body,
    tags,
    meta: {
      enName: w.enName,
      specialty: w.specialty,
      rarity: w.rarity,
      advancedStat: w.advancedStat,
      zzzId: w.id,
      textSource: 'stat-derived',
    },
    url: '',
  });
}

function mapDriveDisc(disc) {
  const tags = [disc.name].filter(Boolean);
  const body = [
    statLine('两件套效果', disc.twoPieceBonus),
    statLine('四件套效果', disc.fourPieceBonus),
  ]
    .filter(Boolean)
    .join('\n');
  return makeDoc({
    id: `zzz:zzzdata.drivedisc:${disc.id}`,
    game: 'zzz',
    source: 'community_db',
    official: false,
    content_type: 'artifact_story',
    title: disc.name,
    name: disc.name,
    body,
    tags,
    meta: {
      twoPieceBonus: disc.twoPieceBonus,
      fourPieceBonus: disc.fourPieceBonus,
      zzzId: disc.id,
      textSource: 'official-effect',
    },
    url: '',
  });
}

function mapBangboo(b) {
  const tags = ['★' + b.rarity].filter(Boolean);
  const body = [
    statLine('稀有度', b.rarity),
    '',
    '—— 关键数值 ——',
    statLine('生命值', b.hp),
    statLine('攻击力', b.atk),
    statLine('防御力', b.def),
    statLine('暴击率', b.critRate),
    statLine('暴击伤害', b.critDamage),
    statLine('冲击力', b.impact),
    statLine('异常精通', b.anomalyMastery),
  ]
    .filter(Boolean)
    .join('\n');
  return makeDoc({
    id: `zzz:zzzdata.bangboo:${b.id}`,
    game: 'zzz',
    source: 'community_db',
    official: false,
    content_type: 'bangboo',
    title: b.name,
    name: b.name,
    body,
    tags,
    meta: { rarity: b.rarity, zzzId: b.id, textSource: 'stat-derived' },
    url: '',
  });
}

function mapAnomaly(an) {
  const tags = [an.attribute, an.note].filter(Boolean);
  const body = [
    statLine('属性', an.attribute),
    statLine('类型', an.note),
    statLine('触发冷却(秒)', an.cd),
  ]
    .filter(Boolean)
    .join('\n');
  return makeDoc({
    id: `zzz:zzzdata.anomaly:${an.id}`,
    game: 'zzz',
    source: 'community_db',
    official: false,
    content_type: 'enemy',
    title: `${an.attribute}属性异常`,
    name: `${an.attribute}属性异常`,
    body,
    tags,
    meta: { attribute: an.attribute, note: an.note, cd: an.cd, zzzId: an.id, textSource: 'stat-derived' },
    url: '',
  });
}

function mapDeadlyAssault(da) {
  const enemyTexts = (da.enemies || [])
    .map((e) => htmlToText((e.details || []).join('\n')))
    .filter(Boolean);
  const buffText = htmlToText(da.buffs || '');
  const parts = [];
  parts.push(statLine('活动周期', da.period));
  if (enemyTexts.length) {
    parts.push('');
    parts.push('—— 登场敌人机制 ——');
    parts.push(enemyTexts.join('\n\n'));
  }
  if (buffText) {
    parts.push('');
    parts.push('—— 增益效果 ——');
    parts.push(buffText);
  }
  const body = parts.filter(Boolean).join('\n');
  return makeDoc({
    id: `zzz:zzzdata.deadly:${da.id}`,
    game: 'zzz',
    source: 'community_db',
    official: false,
    content_type: 'event',
    title: `致命攻势 ${da.period || da.id}`,
    name: `致命攻势 ${da.period || da.id}`,
    body,
    tags: (da.period ? [da.period] : []).concat(['致命攻势', 'Deadly Assault']),
    meta: { period: da.period, zzzId: da.id, textSource: 'official-effect' },
    url: '',
  });
}

async function collect() {
  const docs = [];
  for (const a of load('agents')) docs.push(mapAgent(a));
  for (const w of load('w-engines')) docs.push(mapWEngine(w));
  for (const d of load('drive-discs')) docs.push(mapDriveDisc(d));
  for (const b of load('bangboos')) docs.push(mapBangboo(b));
  for (const an of load('anomalies')) docs.push(mapAnomaly(an));
  for (const da of load('deadly-assaults')) docs.push(mapDeadlyAssault(da));
  return docs;
}

module.exports = { collect };
