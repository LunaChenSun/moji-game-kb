'use strict';

/*
 * 检索契约：索引构建期与查询期共用的唯一事实来源。
 *
 * 之前 FIELDS / STORE / BOOST 在 build-index.js 与 search.js 各写一份字面量，
 * 改一处忘另一处会让排名悄悄变差。现在两边都引用本文件，并对整份契约取指纹
 * 写入产物清单；服务启动时比对指纹不同即拒绝启动，强制重建索引。
 */

const crypto = require('crypto');

const FIELDS = ['title', 'name', 'tags', 'body', 'typeLabel', 'py', 'pyf', 'pyi'];
const STORE = [];
const BOOST = { title: 5, name: 5, typeLabel: 3, tags: 2, py: 4, pyf: 5, pyi: 8, body: 1 };

// 紧凑全拼（pyf）与首字母（pyi）精确匹配的附加权重
const PYF_BOOST = 1.3;
const PYI_BOOST = 3.5;

// 补全资料后新增了大量「对话 / 游戏内帖子 / 图鉴短文本」，标题常含泛词，
// 容易把真正的实体页挤下去。对这些类型轻度降权，保证「搜实体第一条就是实体」；
// 查询词只在这些文本里出现时仍能召回（其它文档根本不匹配，降权不影响相对次序）。
const TYPE_WEIGHT = {
  in_game_post: 0.28,
  dialogue: 0.55,
  lore: 0.55,
  readable: 0.9,
  story: 0.9,
  character_story: 0.95,
};

/** 契约指纹：任何字段 / 权重变化都会让已构建索引失效，启动期据此拒绝旧索引。 */
function fingerprint() {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ FIELDS, STORE, BOOST, PYF_BOOST, PYI_BOOST, TYPE_WEIGHT }))
    .digest('hex');
}

module.exports = { FIELDS, STORE, BOOST, PYF_BOOST, PYI_BOOST, TYPE_WEIGHT, fingerprint };
