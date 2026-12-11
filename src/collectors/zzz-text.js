'use strict';

/*
 * 绝区零游戏内文本（YinCQL/ZZZ-TextData v3.2.0 解包）
 * 从 merge-supplement.js 的 collectZZZText 抽取，逻辑不变。
 * 覆盖：代理人档案 / 绳网消息 / 信赖对话 / 天赋文本 / 绳网帖子 / 法厄同图鉴 / 都市快报 / 空洞见闻。
 * exports.collect() → 返回 zzz 文档数组（同步）。
 */

const fs = require('fs');
const path = require('path');
const { SOURCES_BASE, clean, stringsOf, joinUnique, readJson, entries, createAdder } = require('./_shared');

const ZZZ_TEXT = path.join(SOURCES_BASE, 'ZZZ-TextData-v.3.2.0');
const URL_ZZZ_TEXT = 'https://github.com/YinCQL/ZZZ-TextData/tree/v.3.2.0';

module.exports.collect = function collectZZZText() {
  const { newDocs, add } = createAdder();

  // 1) 代理人档案（角色故事/印象/短信签名）
  const partner = readJson(path.join(ZZZ_TEXT, 'PartnerConfig', 'PartnerConfig_CHS.json'));
  for (const [k, v] of entries(partner)) {
    if (!v || typeof v !== 'object') continue;
    const parts = [];
    if (v.outlook) parts.push(v.outlook);
    for (const key of ['profile', 'sender_note', 'impression']) {
      if (v[key]) parts.push(...stringsOf(v[key]));
    }
    const body = joinUnique(parts);
    const title = v.full_name || v.name || v.en_full_name || v.en_name || `伙伴 ${k}`;
    add({
      game: 'zzz', type: 'character_story', id: `zzz:zzztext:partner:${k}`,
      title: `${title} · 代理人档案`, body,
      tags: [v.camp, v.en_name, '绝区零', '代理人档案'],
      url: `${URL_ZZZ_TEXT}/PartnerConfig/PartnerConfig_CHS.json`,
      meta: { dataSource: 'YinCQL/ZZZ-TextData v3.2.0', version: '3.2.0' },
    });
  }

  // 2) 短信 / 委托对话
  const message = readJson(path.join(ZZZ_TEXT, 'MessageConfig', 'MessageConfig_CHS.json'));
  for (const [k, v] of entries(message)) {
    if (!v || !v.texts) continue;
    const parts = Object.entries(v.texts).map(([key, text]) => {
      const tag = /^Option/i.test(key) ? '【选项】' : '【消息】';
      return tag + clean(text);
    });
    const body = joinUnique(parts);
    if (body.length < 30) continue;
    const first = clean(Object.values(v.texts)[0] || '').replace(/^【[^】]+】/, '');
    add({
      game: 'zzz', type: 'dialogue', id: `zzz:zzztext:message:${k}`,
      title: `绳网消息 · ${first.slice(0, 26)}${first.length > 26 ? '…' : ''}`,
      body, tags: ['绝区零', '对话'],
      url: `${URL_ZZZ_TEXT}/MessageConfig/MessageConfig_CHS.json`,
      meta: { dataSource: 'YinCQL/ZZZ-TextData v3.2.0', version: '3.2.0' },
    });
  }

  // 3) 代理人信赖 / 好感对话
  const trust = readJson(path.join(ZZZ_TEXT, 'TrustLVConfig', 'TrustLVConfig_CHS.json'));
  for (const [k, v] of entries(trust)) {
    if (!v) continue;
    const body = joinUnique(stringsOf(v, ['name']));
    if (body.length < 30) continue;
    add({
      game: 'zzz', type: 'character_story', id: `zzz:zzztext:trust:${k}`,
      title: `${v.name || '代理人'} · 信赖对话`, body,
      tags: ['绝区零', '代理人好感'],
      url: `${URL_ZZZ_TEXT}/TrustLVConfig/TrustLVConfig_CHS.json`,
      meta: { dataSource: 'YinCQL/ZZZ-TextData v3.2.0', version: '3.2.0' },
    });
  }

  // 4) 天赋 / 角色机制文本
  const talent = readJson(path.join(ZZZ_TEXT, 'AvatarTalentConfig', 'AvatarTalentConfig_CHS.json'));
  for (const [k, v] of entries(talent)) {
    if (!v || !Array.isArray(v.talent_text) || !v.talent_text.length) continue;
    const body = joinUnique(stringsOf(v.talent_text));
    if (body.length < 20) continue;
    add({
      game: 'zzz', type: 'character_story', id: `zzz:zzztext:talent:${k}`,
      title: `${v.name || '代理人'} · 天赋文本`, body,
      tags: ['绝区零', '代理人天赋'],
      url: `${URL_ZZZ_TEXT}/AvatarTalentConfig/AvatarTalentConfig_CHS.json`,
      meta: { dataSource: 'YinCQL/ZZZ-TextData v3.2.0', version: '3.2.0' },
    });
  }

  // 5) 绳网帖子（游戏内虚构帖子，含评论）
  const knot = readJson(path.join(ZZZ_TEXT, 'InterKnotConfig', 'InterKnotConfig_CHS.json'));
  for (const [k, v] of entries(knot)) {
    if (!v) continue;
    const parts = [clean(v.text || '')];
    for (const c of v.comments || []) parts.push(`${c.commenter || '匿名'}：${clean(c.content || '')}`);
    const body = joinUnique(parts);
    if (body.length < 40) continue;
    add({
      game: 'zzz', type: 'in_game_post', id: `zzz:zzztext:interknot:${k}`,
      title: v.title || `绳网帖子 ${k}`, body,
      tags: ['绝区零', '绳网', v.poster].filter(Boolean),
      url: `${URL_ZZZ_TEXT}/InterKnotConfig/InterKnotConfig_CHS.json`,
      meta: { dataSource: 'YinCQL/ZZZ-TextData v3.2.0', version: '3.2.0', inGameFiction: true },
    });
  }

  // 6) 法厄同图鉴（敌人描述）
  const monster = readJson(path.join(ZZZ_TEXT, 'MonsterCardConfig', 'MonsterCardConfig_CHS.json'));
  for (const [k, v] of entries(monster)) {
    if (!v) continue;
    const body = joinUnique([v.card_text, v.card_quote, v.skill_text]);
    add({
      game: 'zzz', type: 'lore', id: `zzz:zzztext:monstercard:${k}`,
      title: `${v.monster_name || k} · 法厄同图鉴`, body,
      tags: ['绝区零', '以骸图鉴'],
      url: `${URL_ZZZ_TEXT}/MonsterCardConfig/MonsterCardConfig_CHS.json`,
      meta: { dataSource: 'YinCQL/ZZZ-TextData v3.2.0', version: '3.2.0' },
    });
  }

  // 7) 都市快报
  const news = readJson(path.join(ZZZ_TEXT, 'NewsConfig', 'NewsConfig_CHS.json'));
  for (const [k, v] of entries(news)) {
    if (!v) continue;
    const body = joinUnique([v.text]);
    if (!body) continue;
    add({
      game: 'zzz', type: 'lore', id: `zzz:zzztext:news:${k}`,
      title: v.title || `都市快报 ${k}`, body,
      tags: ['绝区零', '都市快报'],
      url: `${URL_ZZZ_TEXT}/NewsConfig/NewsConfig_CHS.json`,
      meta: { dataSource: 'YinCQL/ZZZ-TextData v3.2.0', version: '3.2.0' },
    });
  }

  // 8) 空洞见闻 · 特殊区域记录
  const special = readJson(path.join(ZZZ_TEXT, 'SpecialEventConfig', 'SpecialEventConfig_CHS.json'));
  for (const [k, v] of entries(special)) {
    if (!v) continue;
    const body = joinUnique([v.event_text, v.event_funtext]);
    add({
      game: 'zzz', type: 'lore', id: `zzz:zzztext:special:${k}`,
      title: `${v.event_name || k}${v.event_code ? `（${v.event_code}）` : ''}`, body,
      tags: ['绝区零', '空洞见闻', v.event_type].filter(Boolean),
      url: `${URL_ZZZ_TEXT}/SpecialEventConfig/SpecialEventConfig_CHS.json`,
      meta: { dataSource: 'YinCQL/ZZZ-TextData v3.2.0', version: '3.2.0' },
    });
  }

  // 9) 空洞见闻 · 侵蚀症状
  const erosion = readJson(path.join(ZZZ_TEXT, 'ErosionConfig', 'ErosionConfig_CHS.json'));
  for (const [k, v] of entries(erosion)) {
    if (!v) continue;
    const body = joinUnique([v.item_des, v.item_story]);
    if (!body) continue;
    add({
      game: 'zzz', type: 'lore', id: `zzz:zzztext:erosion:${k}`,
      title: `${v.item_name || k} · 侵蚀症状`, body,
      tags: ['绝区零', '空洞见闻', v.item_type].filter(Boolean),
      url: `${URL_ZZZ_TEXT}/ErosionConfig/ErosionConfig_CHS.json`,
      meta: { dataSource: 'YinCQL/ZZZ-TextData v3.2.0', version: '3.2.0' },
    });
  }

  return newDocs;
};
