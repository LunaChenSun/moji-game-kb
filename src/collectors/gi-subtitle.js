'use strict';

/*
 * 原神过场字幕（DimbreathBot/AnimeGameData 的 Subtitle/CHS .srt）
 * 从 merge-supplement.js 的 collectGiSubtitle 抽取，逻辑不变。
 * 需要 existingDocs 做内容 hash 去重。
 * exports.collect(existingDocs) → 返回 gi 文档数组（同步）。
 */

const fs = require('fs');
const path = require('path');
const { SOURCES_BASE, clean, cleanGameText, isDebugTitle, extractReadableSnippet, mapCsRegion, hash, parseSrt, createAdder } = require('./_shared');

const GI_DATA = path.join(SOURCES_BASE, 'AnimeGameData');
const URL_GI_DATA = 'https://github.com/DimbreathBot/AnimeGameData';

module.exports.collect = function collectGiSubtitle(existingDocs = []) {
  const { newDocs, add } = createAdder();
  const dir = path.join(GI_DATA, 'Subtitle');
  if (!fs.existsSync(dir)) { console.warn('Subtitle 目录未就绪，跳过'); return newDocs; }

  const signatures = new Set();
  for (const d of existingDocs) signatures.add(hash(d.body));

  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.srt')) continue;
    const raw = fs.readFileSync(path.join(dir, f), 'utf8');
    const text = cleanGameText(clean(parseSrt(raw)), 'gi');
    if (text.length < 60) continue;
    const sig = hash(text);
    if (signatures.has(sig)) continue;
    const stem = path.basename(f, '.srt').replace(/_CHS$/, '').replace(/_/g, ' ');
    const region = mapCsRegion(stem);
    const snippet = extractReadableSnippet(text, 16);
    const title = `过场对话 · ${region ? region + '「' : '「'}${snippet}」`;
    if (isDebugTitle(title)) continue;
    signatures.add(sig);
    add({
      game: 'gi', type: 'dialogue', id: `gi:subtitle:${f}`,
      title, body: text,
      tags: ['原神', '过场字幕'],
      url: `${URL_GI_DATA}/blob/main/Subtitle/CHS/${f}`,
      meta: { dataSource: 'DimbreathBot/AnimeGameData Subtitle/CHS', sourceFile: f },
    });
  }
  return newDocs;
};
