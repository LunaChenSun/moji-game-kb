'use strict';

/*
 * 采集器：GenshinTextCN（社区整理的纯净中文文本仓库）
 * 覆盖：书籍(books)、任务(quests)、角色(characters)、圣遗物(artifacts) 等
 * 性质：游戏内官方文本转写，official=true，source=in_game
 * 注意：该仓库部分为"空壳"（0 字节骨架），采集器自动跳过空文件。
 */

const fs = require('fs');
const path = require('path');
const { makeDoc } = require('../schema');

const REPO = process.env.GENSHIN_TEXT_CN_DIR || '/workspace/genshin-text-data';

// 路径 → content_type 映射
function classify(relPath, baseName) {
  if (relPath.startsWith('books')) return 'book';
  if (relPath.startsWith('quests')) return 'quest';
  if (relPath.startsWith('characters')) return 'character_intro';
  if (relPath.startsWith('artifacts')) return 'artifact_story';
  if (relPath.startsWith('domains') || relPath.startsWith('items')) return 'other';
  return 'other';
}

function stripFrontMatter(text) {
  // 去掉可能的 --- 包裹 YAML，保留正文
  return text.replace(/^---\n[\s\S]*?\n---\n?/, '');
}

function readNonEmpty(absPath) {
  try {
    const st = fs.statSync(absPath);
    if (!st.isFile() || st.size === 0) return null;
    return fs.readFileSync(absPath, 'utf8');
  } catch (e) {
    return null;
  }
}

async function collect() {
  const docs = [];
  if (!fs.existsSync(REPO)) {
    console.warn(`[genshintextcn] 仓库不存在: ${REPO}，跳过`);
    return docs;
  }
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { walk(full); continue; }
      if (e.name === 'README.md' || !e.name.endsWith('.md')) continue;
      const raw = readNonEmpty(full);
      if (!raw || !raw.trim()) continue;
      const rel = path.relative(REPO, full);
      const baseName = path.basename(e.name, '.md');
      const ct = classify(rel, baseName);
      const body = stripFrontMatter(raw).trim();
      // 标题取首行 # 标题，否则用文件名
      const m = body.match(/^#\s+(.+)$/m);
      const title = (m ? m[1] : baseName).trim();
      const bodyNoTitle = body.replace(/^#\s+.+$/m, '').trim();
      if (!bodyNoTitle) continue;
      docs.push(makeDoc({
        id: `gi:genshintextcn:${ct}:${baseName}`,
        source: 'in_game',
        official: true,
        content_type: ct,
        title,
        name: title,
        body: bodyNoTitle,
        tags: [],
        meta: { file: rel },
        url: '',
      }));
    }
  };
  walk(REPO);
  return docs;
}

module.exports = { collect };
