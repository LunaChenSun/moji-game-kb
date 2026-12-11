'use strict';

/*
 * 原神可读文本（DimbreathBot/AnimeGameData 的 Readable/CHS 单卷文件）
 * 从 merge-supplement.js 的 collectGiReadable 抽取，逻辑不变。
 * 需要 existingDocs 做「内容 hash + 书名」去重与「现有合集覆盖」检测，避免重复导入。
 * exports.collect(existingDocs) → 返回 gi 文档数组（同步）。
 */

const fs = require('fs');
const path = require('path');
const { SOURCES_BASE, clean, cleanGameText, isDebugTitle, hash, extractGiTitle, createAdder, buildCoverage } = require('./_shared');

const GI_DATA = path.join(SOURCES_BASE, 'AnimeGameData');
const URL_GI_DATA = 'https://github.com/DimbreathBot/AnimeGameData';

module.exports.collect = function collectGiReadable(existingDocs = []) {
  const { newDocs, add } = createAdder();
  const dir = path.join(GI_DATA, 'Readable');
  if (!fs.existsSync(dir)) { console.warn('Readable 目录未就绪，跳过'); return newDocs; }

  const signatures = new Set();
  for (const d of existingDocs) {
    signatures.add(hash(d.body));
    if (d.content_type === 'book') signatures.add('T:' + d.title);
  }
  const isCovered = buildCoverage(existingDocs);

  let covered = 0;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.txt')) continue;
    const raw = fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\uFEFF/, '');
    const text = cleanGameText(clean(raw), 'gi');
    if (text.length < 40) continue;
    if (isCovered(text)) { covered++; continue; }
    const sig = hash(text);
    if (signatures.has(sig)) continue;
    const title = extractGiTitle(text, f);
    if (isDebugTitle(title)) continue;
    if (signatures.has('T:' + title)) continue;
    signatures.add(sig);
    signatures.add('T:' + title);
    add({
      game: 'gi', type: 'readable', id: `gi:readable:${f}`,
      title, body: text,
      tags: ['原神', '可读文本', '游戏内文本'],
      url: `${URL_GI_DATA}/blob/main/Readable/CHS/${f}`,
      meta: { dataSource: 'DimbreathBot/AnimeGameData Readable/CHS', sourceFile: f },
    });
  }
  console.log(`  Readable：被现有合集覆盖而跳过 ${covered} 篇`);
  return newDocs;
};
