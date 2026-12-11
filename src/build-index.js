'use strict';

/*
 * 构建可检索索引：复用已验证的中文 bigram 混合分词 + 模糊 + 双層联想
 * 输出（拆分产物，服务可分阶段启动）：
 *   kbindex/docs.json    —— 精简文档元数据（约 5.5M，启动期主线程只读这个）
 *   kbindex/mini.json    —— MiniSearch 序列化倒排索引（约 34M，后台线程异步重建）
 *   kbindex/related.json —— 预计算的"相关文献"映射（标签共现 + TF-IDF 余弦）
 * 运行：node src/build-index.js
 */

const fs = require('fs');
const path = require('path');
const MiniSearch = require('minisearch');
const { CONTENT_TYPES } = require('./schema');
const { catalogDocuments } = require('./catalog');
const { tokenize, processTerm, fuzzyFor } = require('./tokenizer');
const { toPinyin } = require('./pinyin');
const { getAliasesForName } = require('./aliases');
const { FIELDS, STORE, BOOST } = require('./search-contract');
const { createManifest, writeManifest } = require('./artifact-manifest');

// 从 fandom/wiki 链接里抠英文名（如 .../wiki/Klee → "klee"），让英文检索也能命中
function extractEnName(url) {
  let u = '';
  if (!url) return '';
  if (typeof url === 'string') u = url;
  else if (typeof url === 'object') u = url.fandom || url.wiki || url.official || Object.values(url).find((v) => typeof v === 'string') || '';
  try {
    const m = String(u).match(/\/wiki\/([^?#/]+)/i);
    if (m) return decodeURIComponent(m[1].replace(/_/g, ' ')).trim().toLowerCase();
  } catch (_) {}
  return '';
}

// 拉丁词（拼音/英文）容错：复用 tokenizer.fuzzyFor（见 tokenizer.js）

const PROCESSED = path.join(__dirname, '..', 'data', 'processed', 'documents.json');
const OUT_DIR = path.join(__dirname, '..', 'kbindex');

function build() {
  const docs = catalogDocuments(JSON.parse(fs.readFileSync(PROCESSED, 'utf8')));

  const indexTagsPerDoc = [];
  // 精简文档（供前端/CLI 展示与联想）
  const lite = docs.map((d) => {
    const bodySlice = (d.body || '').slice(0, 400);
    const isEntity = d.content_type === 'character_intro' || d.content_type === 'character_story' || d.content_type === 'operator';
    const aliases = isEntity ? getAliasesForName(d.name, d.title) : [];
    const cjkParts = [];
    if (d.name) cjkParts.push(d.name);
    if (d.title && d.title !== d.name) cjkParts.push(d.title);
    const cjkTags = [...(d.tags || []), ...aliases].filter((t) => /[\u4e00-\u9fff]/.test(t));
    if (cjkTags.length) cjkParts.push(cjkTags.join(' '));
    const { full: pyFull } = toPinyin(cjkParts.join(' '));
    const en = extractEnName(d.url);
    const metaEn = (d.meta && (d.meta.enName || d.meta.en)) || '';
    const latinTags = [...(d.tags || []), ...aliases].filter((t) => /^[a-z0-9 _-]+$/i.test(t));
    const rawLatin = [en, metaEn, ...latinTags].filter(Boolean).join(' ');
    const py = [pyFull, rawLatin].filter(Boolean).join(' ');
    const nameOnly = [d.name, d.title && d.title !== d.name ? d.title : ''].filter(Boolean).join(' ');
    const pyf = toPinyin(nameOnly).flat;
    const primary = (d.name || d.title || '').split(/\s*[·•（(]\s*/)[0].trim();
    const pyiSet = new Set();
    for (const part of [primary, d.name, ...aliases]) {
      if (!part) continue;
      const init = toPinyin(part).initials;
      if (/^[a-z]{2,12}$/.test(init)) pyiSet.add(init);
    }
    const pyi = [...pyiSet].join(' ');
    const enField = (en || metaEn || '').trim();
    indexTagsPerDoc.push([...new Set([...(d.tags || []), ...aliases])]);
    return {
      id: d.id,
      game: d.game || 'gi',
      title: d.title,
      name: d.name,
      type: d.content_type,
      typeLabel: CONTENT_TYPES[d.content_type] || d.content_type,
      source: d.source,
      official: d.official,
      statDerived: d.meta && d.meta.textSource === 'stat-derived' ? true : undefined,
      date: d.collectedAt ? d.collectedAt.slice(0, 10) : '',
      bodyLen: (d.body || '').length,
      tags: d.tags,
      body: bodySlice,
      py,
      pyf,
      pyi,
      en: enField,
      url: d.url,
    };
  });

  const mini = new MiniSearch({
    fields: FIELDS,
    storeFields: STORE,
    tokenize,
    processTerm,
    searchOptions: { boost: BOOST, fuzzy: fuzzyFor, prefix: true },
  });
  mini.addAll(lite.map((d, i) => ({ ...d, id: i, tags: indexTagsPerDoc[i] })));

  fs.mkdirSync(OUT_DIR, { recursive: true });

  // 拆成两份：轻量元数据供主线程秒级启动，倒排索引交给后台线程重建。
  // 先写临时文件，全部算完再统一 rename；清单最后写，代表这一批产物完整可用。
  const builtAt = new Date().toISOString();
  const docsTmp = path.join(OUT_DIR, 'docs.json.tmp');
  const miniTmp = path.join(OUT_DIR, 'mini.json.tmp');
  fs.writeFileSync(
    docsTmp,
    JSON.stringify({ version: 1, builtAt, count: lite.length, docs: lite }),
    'utf8'
  );
  fs.writeFileSync(miniTmp, JSON.stringify(mini.toJSON()), 'utf8');

  // —— 预计算相关文献（双層：标签共现 + TF-IDF 余弦）——
  // SKIP_RELATED=1 时复用已有 related.json（仅改 py 字段、未动正文/标签时可用，省去 ~7min 重算）
  let relatedReused = false;
  if (process.env.SKIP_RELATED) {
    console.log('⏩ SKIP_RELATED=1：复用已有 related.json');
    relatedReused = true;
  } else {
    const related = computeRelated(docs);
    const relTmp = path.join(OUT_DIR, 'related.json.tmp');
    fs.writeFileSync(relTmp, JSON.stringify(related), 'utf8');
    fs.renameSync(relTmp, path.join(OUT_DIR, 'related.json'));
  }
  fs.renameSync(docsTmp, path.join(OUT_DIR, 'docs.json'));
  fs.renameSync(miniTmp, path.join(OUT_DIR, 'mini.json'));
  // 旧版合并产物不再使用，清理以免与新产物并存造成混淆
  const legacyIndex = path.join(OUT_DIR, 'index.json');
  if (fs.existsSync(legacyIndex)) fs.unlinkSync(legacyIndex);

  const manifest = createManifest({ relatedReused });
  writeManifest(manifest);

  console.log(`✅ 索引构建完成：${lite.length} 篇文档`);
  console.log(`   docs.json / mini.json / related.json / manifest.json 已写入 ${OUT_DIR}`);
  console.log(`   buildId=${manifest.buildId} 联想覆盖=${manifest.related.mapped}/${manifest.docCount}`);
  return { count: lite.length, buildId: manifest.buildId };
}

// TF-IDF 余弦 + 标签共现，按游戏隔离分组预计算每篇 top-K 相关文献
function computeRelated(docs) {
  const MAX_DF = 300;
  const K = 8;
  const byGame = new Map();
  for (const d of docs) {
    const g = d.game || 'gi';
    if (!byGame.has(g)) byGame.set(g, []);
    byGame.get(g).push(d);
  }

  const out = {};
  for (const gdocs of byGame.values()) {
    const N = gdocs.length;
    const df = new Map();
    const docTokens = gdocs.map((d) => {
      const text = d.title + ' ' + (d.body || '').slice(0, 8000) + ' ' + (d.tags || []).join(' ');
      const toks = tokenize(text, 'body');
      const tf = new Map();
      for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
      for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
      return tf;
    });

    const idf = new Map();
    for (const [t, c] of df) idf.set(t, Math.log((N + 1) / (c + 1)) + 1);

    const vecs = docTokens.map((tf) => {
      const v = new Map();
      let norm = 0;
      for (const [t, f] of tf) {
        const w = (1 + Math.log(f)) * idf.get(t);
        v.set(t, w);
        norm += w * w;
      }
      return { v, norm: Math.sqrt(norm) || 1 };
    });

    const inv = new Map();
    for (let i = 0; i < N; i++) {
      for (const t of docTokens[i].keys()) {
        const c = df.get(t);
        if (c < 2 || c > MAX_DF) continue;
        if (!inv.has(t)) inv.set(t, []);
        inv.get(t).push(i);
      }
    }

    const tagSets = gdocs.map((d) => new Set(d.tags || []));
    for (let i = 0; i < N; i++) {
      const candCount = new Map();
      for (const t of docTokens[i].keys()) {
        const post = inv.get(t);
        if (!post) continue;
        for (const j of post) if (j !== i) candCount.set(j, (candCount.get(j) || 0) + 1);
      }
      const candArr = [...candCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 180);
      const scores = [];
      const vi = vecs[i].v;
      const normI = vecs[i].norm;
      for (const [j] of candArr) {
        const vj = vecs[j].v;
        const [small, large] = vi.size <= vj.size ? [vi, vj] : [vj, vi];
        let dot = 0;
        for (const [t, ws] of small) {
          const wl = large.get(t);
          if (wl) dot += ws * wl;
        }
        const cos = dot / (normI * vecs[j].norm);
        let overlap = 0;
        for (const tg of tagSets[i]) if (tagSets[j].has(tg)) overlap++;
        const score = cos + overlap * 0.05;
        if (score > 0.0005) scores.push([j, score, overlap]);
      }
      scores.sort((a, b) => b[1] - a[1]);
      out[gdocs[i].id] = scores.slice(0, K).map(([j, s, ov]) => ({
        id: gdocs[j].id,
        score: +s.toFixed(4),
        overlap: ov,
      }));
    }
  }
  return out;
}

build();
