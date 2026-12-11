'use strict';

/*
 * 采集器：genshin-db（已整理的结构化实体 + 官方中文简介）
 * 覆盖：角色、武器、圣遗物、材料、食物、敌人
 * 性质：游戏本体官方文本，official=true，source=in_game
 */

const genshindb = require('genshin-db');
const { makeDoc } = require('../schema');

genshindb.setOptions({ resultLanguage: 'ChineseSimplified' });

function namesOf(type) {
  try {
    return genshindb[type]('names', { matchCategories: true, verboseCategories: true }) || [];
  } catch (e) {
    return [];
  }
}

function mapCharacter(c) {
  const tags = [c.elementText, c.weaponText, c.region, c.affiliation, c.associationType, '★' + c.rarity].filter(Boolean);
  const bodyParts = [];
  if (c.description) bodyParts.push(c.description);
  if (c.title) bodyParts.push(`【称号】${c.title}`);
  if (c.constellation) bodyParts.push(`【命之座】${c.constellation}`);
  if (c.birthday) bodyParts.push(`【生日】${c.birthday}`);
  if (c.cv) bodyParts.push(`【声优】${c.cv.chs || ''}`);
  return makeDoc({
    id: `gi:genshindb:char:${c.name}`,
    source: 'in_game',
    official: true,
    content_type: 'character_intro',
    title: c.name,
    name: c.name,
    body: bodyParts.join('\n'),
    tags,
    meta: {
      element: c.elementText, weapon: c.weaponText, region: c.region,
      rarity: c.rarity, title: c.title, birthday: c.birthday,
      version: c.version,
    },
    url: c.url || '',
  });
}

function mapWeapon(w) {
  const tags = [w.weaponText, '★' + w.rarity].filter(Boolean);
  const bodyParts = [];
  if (w.description) bodyParts.push(w.description);
  if (w.story) bodyParts.push(`【背景故事】${w.story}`);
  return makeDoc({
    id: `gi:genshindb:weapon:${w.name}`,
    source: 'in_game',
    official: true,
    content_type: 'weapon_story',
    title: w.name,
    name: w.name,
    body: bodyParts.join('\n'),
    tags,
    meta: { weapon: w.weaponText, rarity: w.rarity, version: w.version },
    url: w.url || '',
  });
}

function mapArtifact(a) {
  const parts = [];
  if (a.effect1Pc) parts.push(`【一件套】${a.effect1Pc}`);
  if (a.effect2Pc) parts.push(`【两件套】${a.effect2Pc}`);
  if (a.effect4Pc) parts.push(`【四件套】${a.effect4Pc}`);
  const pieceKeys = [
    ['flower', '生之花'],
    ['plume', '死之羽'],
    ['sands', '时之沙'],
    ['goblet', '空之杯'],
    ['circlet', '理之冠'],
  ];
  for (const [k, label] of pieceKeys) {
    const piece = a[k];
    if (!piece) continue;
    const lines = [`【${piece.relicText || label} · ${piece.name || ''}】`];
    if (piece.description) lines.push(piece.description);
    if (piece.story) lines.push(piece.story);
    parts.push(lines.join('\n'));
  }
  const rarities = Array.isArray(a.rarityList) ? a.rarityList.map((r) => '★' + r) : [];
  return makeDoc({
    id: `gi:genshindb:artifact:${a.name}`,
    source: 'in_game',
    official: true,
    content_type: 'artifact_story',
    title: a.name,
    name: a.name,
    body: parts.join('\n\n') || a.description || `【圣遗物套装】${a.name}`,
    tags: ['圣遗物', ...rarities],
    meta: { version: a.version, rarityList: a.rarityList },
    url: a.url || '',
  });
}

function mapMaterial(m) {
  const tags = [m.typeText, m.category, m.rarity ? '★' + m.rarity : ''].filter(Boolean);
  const body = (m.description || '').trim()
    || [m.typeText ? `【材料类型】${m.typeText}` : '', m.category ? `【分类】${m.category}` : ''].filter(Boolean).join('\n')
    || `【游戏内材料】${m.name}`;
  return makeDoc({
    id: `gi:genshindb:material:${m.name}`,
    source: 'in_game',
    official: true,
    content_type: 'material',
    title: m.name,
    name: m.name,
    body,
    tags,
    meta: { type: m.typeText, category: m.category, rarity: m.rarity, version: m.version },
    url: m.url || '',
  });
}

function mapFood(f) {
  const tags = ['★' + f.rarity].filter(Boolean);
  const bodyParts = [];
  if (f.description) bodyParts.push(f.description);
  if (f.effect) bodyParts.push(`【效果】${f.effect}`);
  return makeDoc({
    id: `gi:genshindb:food:${f.name}`,
    source: 'in_game',
    official: true,
    content_type: 'food',
    title: f.name,
    name: f.name,
    body: bodyParts.join('\n'),
    tags,
    meta: { rarity: f.rarity, version: f.version },
    url: f.url || '',
  });
}

function mapEnemy(e) {
  return makeDoc({
    id: `gi:genshindb:enemy:${e.name}`,
    source: 'in_game',
    official: true,
    content_type: 'enemy',
    title: e.name,
    name: e.name,
    body: e.description || '',
    tags: [],
    meta: { version: e.version },
    url: e.url || '',
  });
}

const CONFIG = [
  { type: 'characters', map: mapCharacter, ct: '角色介绍' },
  { type: 'weapons', map: mapWeapon, ct: '武器背景' },
  { type: 'artifacts', map: mapArtifact, ct: '圣遗物' },
  { type: 'materials', map: mapMaterial, ct: '材料' },
  { type: 'foods', map: mapFood, ct: '食物' },
  { type: 'enemies', map: mapEnemy, ct: '敌人' },
];

async function collect() {
  const docs = [];
  for (const cfg of CONFIG) {
    const items = namesOf(cfg.type);
    for (const it of items) {
      try {
        const d = cfg.map(it);
        if (d && d.title) docs.push(d);
      } catch (e) { /* skip bad item */ }
    }
  }
  return docs;
}

module.exports = { collect };
