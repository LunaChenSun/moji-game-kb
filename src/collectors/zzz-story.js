'use strict';

/*
 * 绝区零剧情文档（doupoa/ZZZStory markdown）
 * 从 merge-supplement.js 的 collectZZZStory 抽取，逻辑不变。
 * 阶段二将升级为更全的 ZZZStory-N（替换本文件的数据源路径即可）。
 * exports.collect() → 返回 zzz 文档数组（同步）。
 */

const fs = require('fs');
const path = require('path');
const { SOURCES_BASE, walkMd, mdToText, createAdder } = require('./_shared');

const ZZZ_STORY = path.join(SOURCES_BASE, 'ZZZStory-main', 'src', 'docs');
const URL_ZZZ_STORY = 'https://github.com/doupoa/ZZZStory';

module.exports.collect = function collectZZZStory() {
  const { newDocs, add } = createAdder();
  for (const p of walkMd(ZZZ_STORY)) {
    const raw = fs.readFileSync(p, 'utf8');
    const rel = path.relative(ZZZ_STORY, p).replace(/\\/g, '/');
    const text = mdToText(raw);
    if (text.length < 120) continue;
    const titleMatch = raw.match(/^#{1,3}\s*(.+)$/m);
    let title = titleMatch ? titleMatch[1] : path.basename(p, '.md');
    title = title.replace(/[⌈⌋「」【】]/g, '').trim();
    const isMain = rel.startsWith('main-line/');
    const type = isMain ? 'story' : (rel.startsWith('knock-knock/') || rel.startsWith('inter-knot/') ? 'dialogue' : 'lore');
    add({
      game: 'zzz', type, id: `zzz:zzzstory:${rel}`,
      title: `${title}${isMain ? ' · 主线剧情' : ''}`,
      body: text,
      tags: ['绝区零', isMain ? '主线剧情' : '世界观', 'ZZZStory'],
      url: `${URL_ZZZ_STORY}/blob/main/src/docs/${rel}`,
      meta: { dataSource: 'doupoa/ZZZStory', sourceFile: rel },
    });
  }
  return newDocs;
};
