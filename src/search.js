'use strict';

/*
 * 共享检索引擎：两路合并检索
 *   - 常规字段（title/name/tags/body/typeLabel/py）+ prefix/fuzzy：覆盖中文、音节拼音、英文名
 *   - 紧凑全拼字段（pyf）单独检索，关闭 prefix、仅精确/近精确：让 "keli" 精确命中「可莉」，
 *     而不会因 prefix 误中 "keliguoshicai"（颗粒果）这类更长全拼
 * 两路分数合并，pyf 路加权，保证拼音精确匹配优先。
 */

const MiniSearch = require('minisearch');
const { catalogDocuments } = require('./catalog');
const { tokenize, processTerm, fuzzyFor, cjkBigramOnly } = require('./tokenizer');
const { toPinyin } = require('./pinyin');
const { toSimplified } = require('./t2s');
const { resolveAliasCanonical, normEntityKey } = require('./aliases');
const { GAMES } = require('./schema');
const { FIELDS, STORE, BOOST, PYF_BOOST, PYI_BOOST, TYPE_WEIGHT } = require('./search-contract');

function isAsciiAlnum(ch) {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (code >= 48 && code <= 57) || (code >= 97 && code <= 122) || (code >= 65 && code <= 90);
}

function countTermHits(haystack, term, requireWordBoundary) {
  let count = 0;
  let pos = 0;
  while (count < 20) {
    const idx = haystack.indexOf(term, pos);
    if (idx === -1) break;
    if (requireWordBoundary) {
      const before = idx > 0 ? haystack[idx - 1] : '';
      const after = idx + term.length < haystack.length ? haystack[idx + term.length] : '';
      if (isAsciiAlnum(before) || isAsciiAlnum(after)) {
        pos = idx + term.length;
        continue;
      }
    }
    count++;
    pos = idx + term.length;
  }
  return count;
}

function matchTermWithFallback(haystack, term) {
  const isShortAscii = /^[a-z0-9]{1,2}$/.test(term);
  const direct = countTermHits(haystack, term, isShortAscii);
  if (direct > 0) return direct;
  const subParts = term.split(/[：·•、，。！？（）《》「」【】\-]+/).filter(Boolean);
  if (subParts.length <= 1) return 0;
  let minHits = Infinity;
  for (const sp of subParts) {
    const h = countTermHits(haystack, sp, /^[a-z0-9]{1,2}$/.test(sp));
    if (h === 0) return 0;
    if (h < minHits) minHits = h;
  }
  return Number.isFinite(minHits) ? minHits : 0;
}

function buildSnippet(fullBody, query, maxLen = 190) {
  const raw = String(fullBody || '');
  if (!raw) return { snippet: '', matchInBody: false };
  const lower = toSimplified(raw).toLowerCase();
  const qLower = toSimplified(String(query || '').trim()).toLowerCase();
  const candidates = [];
  if (qLower) {
    candidates.push(qLower);
    for (const part of qLower.split(/\s+/)) {
      if (part) candidates.push(part);
      for (const sp of part.split(/[：·•、，。！？（）《》「」【】\-]+/)) {
        if (sp && sp.length >= 2) candidates.push(sp);
      }
    }
  }
  let firstPos = -1;
  for (const term of candidates) {
    if (!term) continue;
    const idx = lower.indexOf(term);
    if (idx !== -1 && (firstPos === -1 || idx < firstPos)) {
      firstPos = idx;
      if (term === qLower) break;
    }
  }
  const matchInBody = firstPos >= 400;
  const start = firstPos > 0 ? Math.max(0, firstPos - 55) : 0;
  const end = Math.min(raw.length, start + maxLen);
  const slice = raw.slice(start, end).replace(/\s+/g, ' ').trim();
  const prefix = start > 0 ? '…' : '';
  const suffix = end < raw.length ? '…' : '';
  return { snippet: prefix + slice + suffix, matchInBody };
}

function createSearcher(indexData) {
  const mini = MiniSearch.loadJS(indexData.mini, {
    fields: FIELDS,
    storeFields: STORE,
    tokenize,
    processTerm,
    searchOptions: { boost: BOOST, fuzzy: fuzzyFor, prefix: true },
  });
  const docs = indexData.docs;
  const docById = new Map(docs.map((d) => [d.id, d]));

  const fullBodyById = Array.isArray(indexData.fullDocs)
    ? new Map(catalogDocuments(indexData.fullDocs).map((d) => [d.id, d.body || '']))
    : null;
  const fullBodies = docs.map((d) => (fullBodyById ? (fullBodyById.get(d.id) ?? d.body ?? '') : (d.body || '')));
  const searchableFull = docs.map((d, i) => toSimplified(
    `${d.title || ''}\n${d.name || ''}\n${d.typeLabel || ''}\n${(d.tags || []).join(' ')}\n${fullBodies[i]}`
  ).toLowerCase());
  const entityNorms = docs.map((d) => {
    const isEntity = d.type === 'character_intro' || d.type === 'character_story' || d.type === 'operator';
    if (!isEntity) return null;
    const beforeParen = String(d.title || '').split(/\s*[（(]\s*/)[0].trim();
    const head = beforeParen.split(/\s*[·•]\s*/)[0].trim();
    return [normEntityKey(d.name), normEntityKey(beforeParen), normEntityKey(head)].filter(Boolean);
  });

  function parseQuery(rawQ) {
    const safeQ = toSimplified(String(rawQ || '').trim().slice(0, 120));
    if (!safeQ) return { safeQ: '', posQ: '', excludeTerms: [] };
    const tokens = safeQ.split(/\s+/).filter(Boolean);
    const pos = [];
    const excludeTerms = [];
    for (const t of tokens) {
      if (t.startsWith('-') && t.length >= 2) {
        excludeTerms.push(t.slice(1).toLowerCase());
      } else {
        pos.push(t);
      }
    }
    return { safeQ, posQ: pos.join(' '), excludeTerms };
  }

  function search(q, { type = '', game = '', limit = 20, offset = 0, sort = 'relevance', nativeOnly = false } = {}) {
    const tStart = process.hrtime.bigint();
    const { safeQ, posQ, excludeTerms } = parseQuery(q);
    if (!posQ) {
      return { query: safeQ, total: 0, offset: 0, hasMore: false, ms: 0, results: [] };
    }
    const scoreMap = new Map();

    // 中文查询：分段双字 bigram + AND 组合 + 实体名同音容错 + 全正文精确多词扫描
    const hasCJK = /[\u4e00-\u9fff]/.test(posQ);
    if (hasCJK) {
      const raw = mini.search(posQ, {
        boost: BOOST, fuzzy: () => 0, prefix: false, combineWith: 'AND',
        tokenize: cjkBigramOnly, processTerm,
      });
      for (const r of raw) scoreMap.set(r.id, (scoreMap.get(r.id) || 0) + r.score);

      const cjkStr = posQ.match(/[\u4e00-\u9fff]+/g);
      if (cjkStr && cjkStr.length) {
        const qp = toPinyin(cjkStr.join('')).flat;
        if (qp) {
          const fuzzRaw = mini.search(posQ, {
            fields: ['name', 'title'], fuzzy: fuzzyFor, prefix: false, combineWith: 'AND', tokenize: cjkBigramOnly,
          });
          for (const r of fuzzRaw) {
            const d = docs[r.id];
            if (d && d.pyf && d.pyf.startsWith(qp)) {
              scoreMap.set(r.id, (scoreMap.get(r.id) || 0) + r.score * PYF_BOOST);
            }
          }
        }
      }

      // 全正文精确多词扫描（解决 400 字截断不可搜与跨字段多词查询如 "可莉 蒙德"）
      const terms = posQ.toLowerCase().split(/\s+/).filter(Boolean);
      const hasTermLen2 = terms.some((t) => t.replace(/[：·•、，。！？（）《》「」【】\-]/g, '').length >= 2);
      const allHaveCJK = terms.length >= 2 && terms.every((t) => /[\u4e00-\u9fff]/.test(t));
      if (hasTermLen2 || allHaveCJK) {
        for (let i = 0; i < searchableFull.length; i++) {
          const hay = searchableFull[i];
          let minOcc = Infinity;
          let matchedAll = true;
          for (let k = 0; k < terms.length; k++) {
            const hits = matchTermWithFallback(hay, terms[k]);
            if (hits === 0) { matchedAll = false; break; }
            if (hits < minOcc) minOcc = hits;
          }
          if (matchedAll) {
            if (scoreMap.has(i)) {
              scoreMap.set(i, scoreMap.get(i) + 2.0);
            } else {
              scoreMap.set(i, 2.5 + Math.min(10, Math.log1p(minOcc) * 3));
            }
          }
        }
      }
    } else {
      const raw = mini.search(posQ, { fuzzy: fuzzyFor, prefix: true });
      const flatFuzzy = (t) => (t.length >= 3 ? 0.2 : 0);
      const flat = mini.search(posQ, { fields: ['pyf'], fuzzy: flatFuzzy, prefix: false });
      const initHits = mini.search(posQ, { fields: ['pyi'], fuzzy: () => 0, prefix: false });
      for (const r of raw) scoreMap.set(r.id, (scoreMap.get(r.id) || 0) + r.score);
      for (const r of flat) scoreMap.set(r.id, (scoreMap.get(r.id) || 0) + r.score * PYF_BOOST);
      const isShortAlpha = /^[a-z]{2,6}$/i.test(posQ);
      const qLow = posQ.toLowerCase();
      for (const r of initHits) {
        const d = docs[r.id];
        const pyiTokens = d && d.pyi ? d.pyi.split(' ') : [];
        const isPrimaryPyi = pyiTokens[0] === qLow;
        const dlFactor = isPrimaryPyi && pyiTokens.length > 1 ? 1 + 0.25 * Math.min(4, pyiTokens.length - 1) : 1;
        scoreMap.set(r.id, (scoreMap.get(r.id) || 0) + r.score * dlFactor * PYI_BOOST + (isShortAlpha ? 120 : 0));
      }

      // 包括完整英文单词；词边界检查避免命中更长拼写的子串。
      if (posQ.length >= 3) {
        const terms = posQ.toLowerCase().split(/\s+/).filter(Boolean);
        for (let i = 0; i < searchableFull.length; i++) {
          const hay = searchableFull[i];
          let minOcc = Infinity;
          let matchedAll = true;
          for (let k = 0; k < terms.length; k++) {
            const hits = countTermHits(hay, terms[k], /^[a-z0-9]+$/i.test(terms[k]));
            if (hits === 0) { matchedAll = false; break; }
            if (hits < minOcc) minOcc = hits;
          }
          if (matchedAll) {
            if (scoreMap.has(i)) {
              scoreMap.set(i, scoreMap.get(i) + 2.0);
            } else {
              scoreMap.set(i, 2.5 + Math.min(10, Math.log1p(minOcc) * 3));
            }
          }
        }
      }
    }

    // 别名 / 俗称实体置顶（如 雷神→雷电将军、草神→纳西妲、公子→达达利亚、萨姆→流萤）
    const canonMatches = resolveAliasCanonical(posQ);
    if (canonMatches.length) {
      const canonSet = new Set(canonMatches);
      for (let i = 0; i < docs.length; i++) {
        const norms = entityNorms[i];
        if (!norms) continue;
        if (norms.some((n) => canonSet.has(n))) {
          const bonus = docs[i].type === 'character_story' ? 420 : 500;
          scoreMap.set(i, (scoreMap.get(i) || 0) + bonus);
        }
      }
    }

    // 注意：build-index.js 用 mini.addAll(lite.map((d, i) => ({...d, id: i}))) 把
    // MiniSearch 的内部 id 设成数组下标 i，所以 docs[id] 等价于 docs[i]。
    let merged = [...scoreMap.entries()]
      .map(([id, score]) => [id, score * (TYPE_WEIGHT[docs[id] && docs[id].type] ?? 1)]);

    if (type || game || nativeOnly || excludeTerms.length) {
      merged = merged.filter(([id]) => {
        const d = docs[id];
        if (!d) return false;
        if (type && d.type !== type) return false;
        if (game && d.game !== game) return false;
        if (nativeOnly && d.statDerived) return false;
        if (excludeTerms.length) {
          const hay = searchableFull[id];
          for (const ex of excludeTerms) {
            if (hay.includes(ex)) return false;
          }
        }
        return true;
      });
    }

    if (sort === 'length') {
      merged.sort((a, b) => ((docs[b[0]]?.bodyLen || 0) - (docs[a[0]]?.bodyLen || 0)) || (b[1] - a[1]));
    } else if (sort === 'date') {
      merged.sort((a, b) => String(docs[b[0]]?.date || '').localeCompare(String(docs[a[0]]?.date || '')) || (b[1] - a[1]));
    } else if (sort === 'title') {
      merged.sort((a, b) => String(docs[a[0]]?.title || '').localeCompare(String(docs[b[0]]?.title || ''), 'zh-Hans-CN'));
    } else {
      merged.sort((a, b) => b[1] - a[1]);
    }

    const off = Math.max(0, parseInt(offset, 10) || 0);
    const n = Math.max(1, Math.min(Number(limit) || 20, 50));

    const results = merged.slice(off, off + n).map(([id, score]) => {
      const d = docs[id];
      const kwic = buildSnippet(fullBodies[id], posQ, 190);
      return {
        id: d.id,
        game: d.game || 'gi',
        gameLabel: GAMES[d.game] || d.game,
        title: d.title,
        name: d.name,
        type: d.type,
        typeLabel: d.typeLabel,
        source: d.source,
        official: d.official,
        statDerived: !!d.statDerived,
        date: d.date || '',
        bodyLen: d.bodyLen || fullBodies[id].length,
        tags: d.tags || [],
        body: d.body,
        snippet: kwic.snippet,
        matchInBody: kwic.matchInBody,
        url: d.url,
        score: +score.toFixed(3),
      };
    });

    const ms = Number(process.hrtime.bigint() - tStart) / 1e6;
    return {
      query: safeQ,
      total: merged.length,
      offset: off,
      hasMore: off + results.length < merged.length,
      ms: +ms.toFixed(2),
      results,
    };
  }

  return { search, docs, docById, mini };
}

module.exports = { createSearcher, buildSnippet, FIELDS, STORE, BOOST };
