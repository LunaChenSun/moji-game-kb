'use strict';

const { toSimplified } = require('./t2s');

// 中文「一元组(精确) + 二元组(模糊)」分段混合分词
//  - 繁简归一化后再分词，保证繁体字检索（如 鍾離 / 萬葉）可命中简体索引
//  - 英文/数字保留带小数点版本号（如 1.4 / 5.0），避免 1.4 误中 4.7
//  - 汉字按连续段切分，不在空格/标点两侧捏造伪 bigram
//  - 正文(body)字段仅产出段内双字 bigram（不产出单字 unigram），控制索引体积
function tokenize(text, fieldName) {
  if (!text) return [];
  const s = toSimplified(String(text)).toLowerCase();
  const tokens = [];
  const latin = s.match(/[a-z0-9]+(?:\.[a-z0-9]+)*/g);
  if (latin) tokens.push(...latin);
  const cjkSegs = s.match(/[\u4e00-\u9fff]+/g);
  if (cjkSegs) {
    const bodyOnlyBigram = fieldName === 'body';
    for (const seg of cjkSegs) {
      if (seg.length === 1) {
        if (!bodyOnlyBigram) tokens.push(seg);
      } else {
        for (let i = 0; i < seg.length; i++) {
          if (!bodyOnlyBigram) tokens.push(seg[i]); // 单字精确（非正文）
          if (i < seg.length - 1) tokens.push(seg[i] + seg[i + 1]); // 段内双字 bigram
        }
      }
    }
  }
  return tokens;
}
const processTerm = (t) => toSimplified(t).toLowerCase();

// 查询专用分词（仅用于检索期，不影响索引构建期 tokenize）：
//   按连续汉字段分段后再切双字 bigram，确保空格分隔多词（如 "可莉 蒙德"）不会产生跨词伪 bigram；
//   单字汉字段保留单字精确，多字汉字段仅产出段内双字 bigram。
function cjkBigramOnly(text) {
  if (!text) return [];
  const s = toSimplified(String(text)).toLowerCase();
  const tokens = [];
  const latin = s.match(/[a-z0-9]+(?:\.[a-z0-9]+)*/g);
  if (latin) tokens.push(...latin);
  const cjkSegs = s.match(/[\u4e00-\u9fff]+/g);
  if (cjkSegs) {
    for (const seg of cjkSegs) {
      if (seg.length === 1) tokens.push(seg[0]);
      else {
        for (let i = 0; i < seg.length - 1; i++) tokens.push(seg[i] + seg[i + 1]);
      }
    }
  }
  return tokens;
}

// 模糊容错策略（构建期与查询期必须一致）：
//   - 拉丁词（拼音/英文）：>=3 字容错 0.2（1 编辑）；1–2 字关闭模糊，消除 kl/ab/zl 等短查询噪声。
//   - 中文：双字 bigram 保留 0.5（1 编辑，苛莉→可莉 等中文错别字容错）。
function fuzzyFor(term) {
  if (/^[\x00-\x7f]+$/.test(term)) {
    if (term.length >= 3) return 0.2;
    return 0;
  }
  return term.length === 2 ? 0.5 : 0;
}

module.exports = { tokenize, processTerm, fuzzyFor, cjkBigramOnly };
