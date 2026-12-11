'use strict';

/*
 * 采集器：honkai-star-rail-db + Mar-7th/StarRailRes 中英双语补全
 * 覆盖：角色 / 光锥 / 洞窟遗器 / 位面遗器
 * 性质：source=community_db，official=false，game=hsr
 */

const fs = require('fs');
const path = require('path');
const { makeDoc } = require('../schema');
const { SOURCES_BASE } = require('./_shared');

let DATA_DIR = '';
try {
  DATA_DIR = path.join(__dirname, '..', '..', 'node_modules', 'honkai-star-rail-db', 'dist', 'data') + path.sep;
} catch (e) {}

const STARRAIL_DIR = path.join(SOURCES_BASE, 'StarRailRes');

function load(name) {
  try {
    return require(DATA_DIR + name);
  } catch (e) {
    console.warn('[hsr-data] 无法加载', name, e.message);
    return {};
  }
}

function loadJsonOpt(p) {
  try {
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    console.warn('[hsr-data] 读取中文缓存失败', p, e.message);
  }
  return null;
}

const normKey = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

function buildStarRailCnIndex() {
  const cnChar = loadJsonOpt(path.join(STARRAIL_DIR, 'cn', 'characters.json'));
  const enChar = loadJsonOpt(path.join(STARRAIL_DIR, 'en', 'characters.json'));
  const cnLc = loadJsonOpt(path.join(STARRAIL_DIR, 'cn', 'light_cones.json'));
  const enLc = loadJsonOpt(path.join(STARRAIL_DIR, 'en', 'light_cones.json'));
  const cnLcRank = loadJsonOpt(path.join(STARRAIL_DIR, 'cn', 'light_cone_ranks.json')) || {};
  const cnRelic = loadJsonOpt(path.join(STARRAIL_DIR, 'cn', 'relic_sets.json'));
  const enRelic = loadJsonOpt(path.join(STARRAIL_DIR, 'en', 'relic_sets.json'));

  const charMap = new Map();
  if (cnChar && enChar) {
    for (const [id, en] of Object.entries(enChar)) {
      if (cnChar[id] && cnChar[id].name && cnChar[id].name !== '{NICKNAME}') {
        charMap.set(normKey(en.name), cnChar[id]);
      }
    }
  }
  const lcMap = new Map();
  if (cnLc && enLc) {
    for (const [id, en] of Object.entries(enLc)) {
      if (cnLc[id]) {
        lcMap.set(normKey(en.name), { ...cnLc[id], rank: cnLcRank[id] || null });
      }
    }
  }
  const relicMap = new Map();
  if (cnRelic && enRelic) {
    for (const [id, en] of Object.entries(enRelic)) {
      if (cnRelic[id]) relicMap.set(normKey(en.name), cnRelic[id]);
    }
  }
  return { charMap, lcMap, relicMap };
}

function formatLcRankDesc(rank) {
  if (!rank || !rank.desc) return '';
  const params = Array.isArray(rank.params) ? rank.params : [];
  return String(rank.desc).replace(/#(\d+)\[(i|f\d*)\](%?)/gi, (_, idxStr, fmt, pct) => {
    const idx = parseInt(idxStr, 10) - 1;
    const vals = params.map((row) => {
      const v = Array.isArray(row) ? row[idx] : undefined;
      if (!Number.isFinite(v)) return '?';
      if (pct === '%') {
        const scaled = v * 100;
        const m = fmt.match(/^f(\d+)$/i);
        return m ? Number(scaled.toFixed(parseInt(m[1], 10))).toString() : String(Math.round(scaled));
      }
      const m = fmt.match(/^f(\d+)$/i);
      return m ? Number(v.toFixed(parseInt(m[1], 10))).toString() : String(Math.round(v));
    });
    const uniq = [...new Set(vals)];
    const joined = uniq.length === 1 ? uniq[0] : vals.join('/');
    return joined + (pct || '');
  });
}

const CHARACTERS = (load('characters') || {}).characters || {};
const LIGHT_CONES = (load('light-cones') || {}).lightCones || {};
const CAVERN_RELICS = (load('cavern-relics') || {}).cavernRelics || {};
const PLANAR_ORNAMENTS = (load('planar-ornaments') || {}).planarOrnaments || {};
const CN_INDEX = buildStarRailCnIndex();

const PATH_CN = {
  Destruction: '毁灭', Hunt: '巡猎', Erudition: '智识', Harmony: '同谐',
  Nihility: '虚无', Preservation: '存护', Abundance: '丰饶',
  Remembrance: '记忆', Trailblaze: '开拓', Elation: '欢愉',
};
const ELEMENT_CN = {
  Physical: '物理', Fire: '火', Ice: '冰', Lightning: '雷', Wind: '风',
  Quantum: '量子', Imaginary: '虚数',
};
const RARITY_CN = {
  Five_Star: '五星', Four_Star: '四星', Three_Star: '三星',
  '5-Star': '五星', '4-Star': '四星', '3-Star': '三星',
};

function nameOf(v) {
  if (!v) return '';
  if (typeof v === 'string') return v;
  return v.name || v.display_name || '';
}
function htmlToText(h) {
  if (!h) return '';
  return String(h)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<p[^>]*>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<div[^>]*>/gi, '\n')
    .replace(/<\/div>/gi, '\n')
    .replace(/<li>/gi, '\n- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/\n{3,}/g, '\n\n').trim();
}
function statLine(label, v) {
  return v !== undefined && v !== null && v !== '' ? `${label}：${v}` : '';
}
function rarityName(r) { return RARITY_CN[nameOf(r)] || nameOf(r) || ''; }
function pathName(p) { return PATH_CN[nameOf(p)] || nameOf(p) || ''; }
function elementName(e) { return ELEMENT_CN[nameOf(e)] || nameOf(e) || ''; }

function mapCharacter(c, key) {
  const enName = c.name || key;
  const cnInfo = CN_INDEX.charMap.get(normKey(enName));
  const cnName = enName === 'Trailblazer' ? '开拓者' : ((cnInfo && cnInfo.name) || enName);
  const cnPath = pathName(c.path);
  const cnElem = elementName(c.type);
  const cnRarity = rarityName(c.rarity);
  const faction = nameOf(c.faction);
  const stats = c.stats || {};
  const s80 = (stats.level80 || stats.max) || {};
  const desc = htmlToText(c.desc);

  const isMultiPath = enName === 'Trailblazer' || enName === 'March 7th';
  const title = isMultiPath && cnPath
    ? `${cnName}·${cnPath}（${enName}）`
    : (cnName !== enName ? `${cnName}（${enName}）` : enName);

  const body = [
    statLine('中文名', cnName),
    statLine('英文名', enName),
    statLine('命途', cnPath),
    statLine('属性', cnElem),
    statLine('阵营', faction),
    statLine('稀有度', cnRarity),
    '',
    '—— 角色简介（英文资料） ——',
    desc,
    '',
    '—— 关键数值（80级） ——',
    statLine('生命值', s80.base_hp),
    statLine('攻击力', s80.base_atk),
    statLine('防御力', s80.base_def),
    statLine('速度', s80.base_speed),
  ].filter(Boolean).join('\n');

  const tags = ['崩坏星穹铁道', '角色', cnName, cnRarity, cnPath, cnElem, faction].filter(Boolean);
  return makeDoc({
    id: `hsr:hsrdata:character:${c.id != null ? c.id : key}`,
    game: 'hsr', source: 'community_db', official: false, content_type: 'character_intro',
    title, name: cnName,
    body, tags,
    meta: {
      cnName, enName, cnPath, cnElem, faction, rarity: cnRarity, hsrId: c.id,
      textSource: 'bilingual-db', release_date: c.release_date ? String(c.release_date) : '',
    },
    url: '',
  });
}

function mapLightCone(lc, key) {
  const enName = lc.name || key;
  const cnLc = CN_INDEX.lcMap.get(normKey(enName));
  const cnName = (cnLc && cnLc.name) || enName;
  const cnPath = pathName(lc.path);
  const cnRarity = rarityName(lc.rarity);
  const s80 = (lc.stats && (lc.stats.level80 || lc.stats.max)) || {};
  const enEffect = htmlToText(lc.effect);
  const cnRankText = cnLc && cnLc.rank ? formatLcRankDesc(cnLc.rank) : '';
  const cnSkillName = cnLc && cnLc.rank && cnLc.rank.skill ? cnLc.rank.skill : '';
  const title = cnName !== enName ? `${cnName}（${enName}）` : enName;

  const parts = [
    statLine('中文名', cnName),
    statLine('英文名', enName),
    statLine('命途', cnPath),
    statLine('稀有度', cnRarity),
  ];
  if (cnLc && cnLc.desc) {
    parts.push('', '—— 光锥背景 ——', cnLc.desc.trim());
  }
  if (cnRankText) {
    parts.push('', `—— 光锥技能${cnSkillName ? `：${cnSkillName}` : ''} ——`, cnRankText);
  }
  if (enEffect) {
    parts.push('', '—— 英文效果对照 ——', enEffect);
  }
  parts.push(
    '',
    '—— 关键数值（80级） ——',
    statLine('生命值', s80.base_hp),
    statLine('攻击力', s80.base_atk),
    statLine('防御力', s80.base_def),
  );
  const body = parts.filter((x) => x !== undefined && x !== null && x !== '' ? true : x === '').join('\n').trim();
  const tags = ['崩坏星穹铁道', '光锥', cnName, cnRarity, cnPath].filter(Boolean);
  return makeDoc({
    id: `hsr:hsrdata:lightcone:${lc.id != null ? lc.id : key}`,
    game: 'hsr', source: 'community_db', official: false, content_type: 'weapon_story',
    title, name: cnName,
    body, tags,
    meta: { cnName, enName, cnPath, rarity: cnRarity, hsrId: lc.id, textSource: 'bilingual-db' },
    url: '',
  });
}

function mapRelicSet(r, key, typeLabel) {
  const enName = r.name || key;
  const cnRelic = CN_INDEX.relicMap.get(normKey(enName));
  const cnName = (cnRelic && cnRelic.name) || enName;
  const title = cnName !== enName ? `${cnName}（${enName}）` : enName;
  const cnDescs = cnRelic && Array.isArray(cnRelic.desc) ? cnRelic.desc : [];

  const parts = [
    statLine('中文名', cnName),
    statLine('英文名', enName),
    statLine('套装类型', r.set || typeLabel),
  ];
  if (cnDescs[0]) parts.push('', '—— 两件套效果 ——', cnDescs[0]);
  if (cnDescs[1]) parts.push('', '—— 四件套效果 ——', cnDescs[1]);
  if (!cnDescs.length) {
    if (r.two_set_effect) parts.push('', '—— 两件套效果 ——', r.two_set_effect);
    if (r.four_set_effect) parts.push('', '—— 四件套效果 ——', r.four_set_effect);
  }
  const body = parts.filter((x) => x !== undefined && x !== null).join('\n').trim();
  return makeDoc({
    id: `hsr:hsrdata:relic:${r.id != null ? r.id : key}`,
    game: 'hsr', source: 'community_db', official: false, content_type: 'artifact_story',
    title, name: cnName,
    body, tags: ['崩坏星穹铁道', typeLabel, cnName].filter(Boolean),
    meta: { cnName, enName, relicType: typeLabel, hsrId: r.id, textSource: 'bilingual-db' },
    url: '',
  });
}

function collect() {
  const docs = [];
  for (const [k, c] of Object.entries(CHARACTERS)) docs.push(mapCharacter(c, k));
  for (const [k, lc] of Object.entries(LIGHT_CONES)) docs.push(mapLightCone(lc, k));
  for (const [k, r] of Object.entries(CAVERN_RELICS)) docs.push(mapRelicSet(r, k, '洞窟遗器'));
  for (const [k, r] of Object.entries(PLANAR_ORNAMENTS)) docs.push(mapRelicSet(r, k, '位面遗器'));
  return docs;
}

module.exports = { collect };
