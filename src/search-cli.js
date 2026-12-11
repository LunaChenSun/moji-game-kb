'use strict';

/*
 * 检索 CLI：node src/search-cli.js "<查询>"
 * 复用 src/search.js 的两路合并检索（中文 + 拼音精确 + 英文名 + 模糊 + 相关联想）。
 */

const fs = require('fs');
const path = require('path');
const { createSearcher } = require('./search');

const OUT = path.join(__dirname, '..', 'kbindex');
const DOCUMENTS_PATH = path.join(__dirname, '..', 'data', 'processed', 'documents.json');
const mini = JSON.parse(fs.readFileSync(path.join(OUT, 'mini.json'), 'utf8'));
const lite = JSON.parse(fs.readFileSync(path.join(OUT, 'docs.json'), 'utf8')).docs;
const fullDocs = JSON.parse(fs.readFileSync(DOCUMENTS_PATH, 'utf8'));
const related = JSON.parse(fs.readFileSync(path.join(OUT, 'related.json'), 'utf8'));
const { search, docById } = createSearcher({ mini, docs: lite, fullDocs });

function show(query) {
  const { results, ms, total } = search(query);
  console.log(`\n查询「${query}」 → ${total} 条结果，耗时 ${ms.toFixed(2)} ms\n`);
  results.forEach((r, i) => {
    console.log(
      `${String(i + 1).padStart(2)}. [${r.typeLabel}] ${r.title}` +
        (r.tags && r.tags.length ? `  #${r.tags.slice(0, 3).join(' #')}` : '')
    );
    const rel = (related[r.id] || []).slice(0, 4);
    if (rel.length) {
      const names = rel.map((x) => docById.get(x.id)?.title || x.id).join('、');
      console.log(`     ↳ 相关: ${names}`);
    }
  });
}

const q = process.argv.slice(2).join(' ');
if (!q) {
  console.log('用法: node src/search-cli.js "<查询>"');
  process.exit(0);
}
show(q);
