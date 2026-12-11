'use strict';

/*
 * 采集器共享 helper：文本清洗 / 去重 / markdown 解析 / 累加器
 * 从 merge-supplement.js 抽取，逻辑保持不变，供各 collect() 模块复用。
 */

const fs = require('fs');
const path = require('path');

// 外部上游语料目录：优先读环境变量 SOURCES_BASE，默认回退到仓库上一级的 ../sources
const SOURCES_BASE = process.env.SOURCES_BASE
  ? path.resolve(process.env.SOURCES_BASE)
  : path.join(__dirname, '..', '..', '..', 'sources');

// 这些键是结构化标识 / 数值，不作为正文文本收集
const SKIP_KEYS = new Set([
  'id', 'name', 'full_name', 'en_name', 'en_full_name', 'nickname', 'gender', 'stature',
  'birthday', 'camp', 'poster', 'likes', 'views', 'event_id', 'event_type', 'event_code',
  'item_id', 'item_type', 'monster_id', 'monster_name', 'role_id', 'message_id', 'floor',
  'script', 'title', 'item_name', 'event_name',
]);

function clean(s) {
  return String(s == null ? '' : s)
    .replace(/<color=[^>]*>/gi, '')
    .replace(/<\/color>/gi, '')
    .replace(/<[^>\n]{1,100}>/g, '')
    .replace(/\uFFFD/g, '')
    .replace(/\r/g, '')
    // 还原字面转义序列（含"过度转义" \\\\n 这种多层反斜杠情况）
    .replace(/\\+(n|t|r)/g, (_, c) => ({ n: '\n', t: '\t', r: '\r' })[c])
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

function isDebugTitle(title) {
  return /^\s*\(test\)|\$HIDDEN/i.test(String(title || ''));
}

function resolveSexPro(kind, inside) {
  const s = String(inside || '');
  if (/CUTEBIG|BIGBROTHER|BIGSISTER/i.test(s)) return '大哥哥/大姐姐';
  if (/YING.*KONG|KONG.*YING/i.test(s)) return '荧/空';
  if (/YING.*BROTHER|BROTHER.*YING/i.test(s)) return '荧/哥哥';
  if (/BROTHER.*SISTER|SISTER.*BROTHER|Twins2/i.test(s)) return '哥哥/妹妹';
  if (/HE.*SHE|SHE.*HE/i.test(s)) return '他/她';
  if (/HERO.*HEROINE|HEROINE.*HERO/i.test(s)) return '少侠/女侠';
  if (/UNCLE.*AUNT|AUNT.*UNCLE/i.test(s)) return '大叔/阿姨';
  if (/BOY.*GIRL|GIRL.*BOY|XIABOY/i.test(s)) return '少年/少女';
  return kind === 'MATEAVATAR' ? '亲人' : '旅行者';
}

function cleanGameText(text, game = 'gi') {
  if (text == null) return '';
  let s = String(text)
    .replace(/\r/g, '')
    .replace(/\\+(n|t|r)/g, (_, c) => ({ n: '\n', t: '\t', r: '\r' })[c])
    .replace(/<\/?(?:color|size|image|right)(?:=[^>]*|\s[^>]*)?>/gi, '')
    .replace(/\{RUBY#[^}]*\}/g, '')
    .replace(/\{REGEX#[^}]*\}/g, '')
    .replace(/\{NON_BREAK_SPACE\}/g, ' ')
    .replace(/\{TA\}/g, 'TA')
    .replace(/\{NICKNAME\}/g, '旅行者')
    .replace(/\{PlayerName\}/g, '漂泊者')
    .replace(/\{M#([^}]+)\}\{F#([^}]+)\}/g, (_, m, f) => (m === f ? m : `${m}/${f}`))
    .replace(/\{F#([^}]+)\}\{M#([^}]+)\}/g, (_, f, m) => (f === m ? f : `${f}/${m}`))
    .replace(/\{[MF]#([^}]+)\}/g, '$1')
    .replace(/\{(PLAYERAVATAR|MATEAVATAR)#SEXPRO\[([^\]]*)\]\}/g, (_, kind, inside) => resolveSexPro(kind, inside))
    .replace(/^([^：:\n]{1,24}：)#/gm, '$1');
  if (game === 'gi') {
    s = s.replace(/^#(?=[^\s#])/gm, '');
  }
  return s
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stringsOf(obj, extraSkip = []) {
  const skip = new Set([...SKIP_KEYS, ...extraSkip]);
  const out = [];
  (function walk(v) {
    if (typeof v === 'string') { const s = clean(v); if (s) out.push(s); return; }
    if (Array.isArray(v)) { for (const x of v) walk(x); return; }
    if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) { if (!skip.has(k)) walk(x); }
    }
  })(obj);
  return out;
}

function joinUnique(parts) {
  const seen = new Set();
  const out = [];
  for (const p of parts) {
    const s = clean(p);
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out.join('\n\n');
}

function hash(s) {
  let h = 5381;
  const t = String(s).slice(0, 300);
  for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0;
  return String(h);
}

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { console.warn('读取失败', p, e.message); return null; }
}

function entries(j) { return j ? (Array.isArray(j) ? j.map((v, i) => [i, v]) : Object.entries(j)) : []; }

function walkMd(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || ['components', 'public', 'tools'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkMd(p, out);
    else if (e.name.endsWith('.md')) out.push(p);
  }
  return out;
}

function mdToText(raw) {
  let s = raw.replace(/^---[\s\S]*?---\s*/, '');
  s = s.replace(/<Dialogue\s+role="([^"]*)">([\s\S]*?)<\/Dialogue>/g, (_, role, text) => `${role}：${text.trim()}`);
  s = s.replace(/<Action>([\s\S]*?)<\/Action>/g, (_, t) => `（${t.trim()}）`);
  s = s.replace(/<Scene>([\s\S]*?)<\/Scene>/g, (_, t) => `［${t.trim()}］`);
  s = s.replace(/<[^>]*>/gs, '');
  s = s.replace(/\{\{[^}]*\}\}/g, '');
  s = s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  s = s.replace(/^#{1,6}\s*/gm, '');
  s = s.replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

function extractReadableSnippet(text, maxLen = 18) {
  const lines = String(text || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^[-=—_*·•]+$/.test(l));
  let pick = '';
  for (const l of lines) {
    const cleaned = l
      .replace(/^【[^】]{1,16}】\s*/, '')
      .replace(/^[「『《【（(\s]+/, '')
      .replace(/[」』》】）)\s]+$/, '')
      .trim();
    if (!cleaned) continue;
    if (/^[^：:]{1,16}[：:]$/.test(cleaned) && lines.length > 1) continue;
    pick = cleaned;
    break;
  }
  if (!pick) pick = lines[0] || '';
  pick = pick.replace(/^[「『《【（(\s]+/, '').replace(/[，,、：:；;。！？!?]+$/, '').trim();
  if (pick.length > maxLen) {
    pick = pick.slice(0, maxLen).replace(/[，,、：:；;]+$/, '') + '…';
  }
  return pick || '节选';
}

function mapCsRegion(stem) {
  const s = String(stem || '');
  if (/(?:^|[\s_])(Mengde|MD)(?:$|[\s_\dA-Z])/i.test(s) || /Mengde/i.test(s)) return '蒙德';
  if (/(?:^|[\s_])(Liyue|LY)(?:$|[\s_\dA-Z])/i.test(s) || /Liyue/i.test(s)) return '璃月';
  if (/(?:^|[\s_])(Inazuma|DQ)/i.test(s) || /Inazuma/i.test(s)) return '稻妻';
  if (/(?:^|[\s_])(Sumeru|XM)(?:$|[\s_\dA-Z])/i.test(s) || /Sumeru/i.test(s)) return '须弥';
  if (/(?:^|[\s_])(Fontaine|FD)(?:$|[\s_\dA-Z])/i.test(s) || /Fontaine/i.test(s)) return '枫丹';
  if (/(?:^|[\s_])(Natlan|NT)(?:$|[\s_\dA-Z])/i.test(s) || /Natlan/i.test(s)) return '纳塔';
  if (/NodKrai/i.test(s)) return '挪德卡莱';
  if (/Activity/i.test(s)) return '活动';
  if (/Beyond/i.test(s)) return '千星奇域';
  return '';
}

function extractGiTitle(text, filename) {
  const stem = path.basename(filename, '.txt');
  const firstLine = text.split('\n').map((l) => l.trim()).find(Boolean) || '';
  const decorated = firstLine.match(/^([—]{1,3})(.+?)\1$/)
    || firstLine.match(/^[【《\[](.+?)[】》\]]$/);
  if (decorated) return decorated[decorated.length - 1].trim();
  if (firstLine.length <= 24 && !/[。！？!?]/.test(firstLine)) return firstLine.replace(/^[—\-「]+|[—\-」]+$/g, '').trim() || `可读文本 · ${extractReadableSnippet(text, 18)}（${stem}）`;
  return `可读文本 · ${extractReadableSnippet(text, 18)}（${stem}）`;
}

function parseSrt(raw) {
  const lines = [];
  for (const line of raw.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    if (/^\d+$/.test(t)) continue;
    if (t.includes('-->')) continue;
    if (/^\{?\\?(an8|pos|fad)/i.test(t)) continue;
    lines.push(t.replace(/\{\\[^}]*\}/g, ''));
  }
  return lines.join('\n');
}

// 现有原神书籍常是「多卷合集」，而 AnimeGameData 的 Readable 是单卷文件；
// 用归一化后的正文片段做包含检测，避免把已被合集覆盖的单卷重复导入。
const normText = (s) => String(s).replace(/[#*\s>\-—]/g, '').slice(0, 6000);
function buildCoverage(base) {
  const bodies = base
    .filter((d) => d.game === 'gi' && ['book', 'quest', 'weapon_story', 'artifact_story'].includes(d.content_type))
    .map((d) => normText(d.body));
  return (text) => {
    const n = normText(text);
    if (n.length < 80) return false;
    const probe = n.slice(0, 240);
    return bodies.some((b) => b.includes(probe));
  };
}

// 创建一个采集器的累加器：add(...) 产出标准文档，并累计 newDocs / stat
function createAdder() {
  const newDocs = [];
  const stat = {};
  const collectedAt = new Date().toISOString();
  function add({ game, type, id, title, body, tags = [], source = 'in_game', official = true, url, meta = {} }) {
    const text = cleanGameText(clean(body), game);
    if (!title || !text || isDebugTitle(title)) return;
    newDocs.push({
      id,
      game,
      source,
      official,
      content_type: type,
      title: String(title).slice(0, 120),
      name: String(title).slice(0, 120),
      body: text,
      tags: Array.from(new Set(tags.filter(Boolean))).slice(0, 12),
      meta: { ...meta, supplement: true, hasPlaceholders: /\{[A-Z_0-9]+\}/.test(text) },
      url: url || '',
      collectedAt,
    });
    stat[type] = (stat[type] || 0) + 1;
  }
  return { newDocs, stat, add, collectedAt };
}

module.exports = {
  SOURCES_BASE, SKIP_KEYS, clean, isDebugTitle, cleanGameText, stringsOf, joinUnique, hash, readJson, entries,
  walkMd, mdToText, extractReadableSnippet, mapCsRegion, extractGiTitle, parseSrt, normText, buildCoverage, createAdder,
};
