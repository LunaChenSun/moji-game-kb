'use strict';

/*
 * 拼音辅助：把中文文本转成"可检索的拼音串"，挂到索引字段 'py' 上。
 *
 * 设计（关键：避免产生超长"怪物 token"导致短查询 prefix 误命中）：
 *   - 音节空格串 "ke li"  → 分词出 ke / li（命中「可莉」的任意音节）
 *   - 全拼紧凑串 "keli"    → 命中完整罗马音（prefix/fuzzy 也能兜小错）
 *   - 英文名 "klee"         → 独立 token（原神英文名 Klee，直接精确命中）
 * 不使用"首字母紧凑串"（如 klxklx），因为它会把整段首字母拼成一个 token，
 * 让 "kl" 之类短查询通过 prefix 误命中无关文档。
 * 注意：拼音仅在"构建期"参与，产物 docs.json / mini.json 里只有拼音 token，
 *       前端/浏览器无需再依赖 pinyin-pro。
 */

const { pinyin } = require('pinyin-pro');

// 返回 { full, flat, initials }：
//   full     —— 音节空格串 "ke li"（供 prefix 检索，匹配任意音节）
//   flat     —— 紧凑全拼 "keli"（供"精确/近精确"检索，关闭 prefix 避免 keli 误中 keliguoshicai）
//   initials —— 首字母串 "kl"（供 pyi 字段精确匹配实体名）
function toPinyin(text) {
  if (!text) return { full: '', flat: '', initials: '' };
  const s = String(text);
  const full = pinyin(s, { toneType: 'none' }).trim(); // "ke li"
  const flat = full.replace(/\s+/g, ''); // "keli"
  const initials = pinyin(s, { pattern: 'first', toneType: 'none' })
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase(); // "kl"
  return { full, flat, initials };
}

module.exports = { toPinyin };
