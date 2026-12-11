'use strict';

/*
 * 采集器：从 gi.yatta.moe（非官方但结构化的原神资料站，逆向自游戏数据）拉取全量游戏内文本。
 * 覆盖：书籍、任务文案（对话树）、角色故事/语音、武器背景、圣遗物故事。
 * 这些正是"所有文字资料"里 genshin-db 没有/不全的长文本主体。
 * 数据仅限非商业个人学习用途，引用需保留来源署名。
 */

const https = require('https');
const { makeDoc, SOURCES } = require('../schema');
const { cleanGameText, isDebugTitle } = require('./_shared');

const BASE = 'https://gi.yatta.moe/api/v2';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

// 端点版本哈希（缓存标识，缺失时服务端会回退到最新）
const VH = { book: '55F1', quest: '55F1', weapon: '55F1', avatar: '55F2', fetter: '55F2', reliquary: '55F2' };

/** 带重试与超时的 JSON 请求 */
function getJSON(url, { timeout = 10000, retries = 3 } = {}) {
  return new Promise((resolve, reject) => {
    let attempts = 0;
    const tryOnce = () =>
      new Promise((res, rej) => {
        const req = https.get(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } }, (r) => {
          if (r.statusCode !== 200) { r.resume(); return rej(new Error('HTTP ' + r.statusCode)); }
          let b = '';
          r.setEncoding('utf8');
          r.on('data', (c) => (b += c));
          r.on('end', () => {
            try { res(JSON.parse(b)); } catch (e) { rej(e); }
          });
        });
        req.on('error', rej);
        req.setTimeout(timeout, () => req.destroy(new Error('timeout')));
      });
    const loop = () => {
      if (attempts++ >= retries) return tryOnce().then(resolve).catch(reject);
      tryOnce().then(resolve).catch(() => setTimeout(loop, Math.min(3000, 300 * attempts)));
    };
    loop();
  });
}

/** 并发池（delay 为每请求之间的限流间隔，单位 ms，避免触发源站限流） */
async function mapPool(items, concurrency, fn, delay = 100) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) || 1 }, async () => {
    while (i < items.length) {
      const idx = i++;
      if (delay) await sleep(delay);
      try { out[idx] = await fn(items[idx], idx); } catch (e) { out[idx] = null; }
    }
  });
  await Promise.all(workers);
  return out;
}

/** 取列表：/chs/{type}?vh= */
async function fetchList(type) {
  const d = await getJSON(`${BASE}/chs/${type}?vh=${VH[type]}`);
  const items = d && d.data && d.data.items ? d.data.items : {};
  return Object.values(items);
}

/**
 * 取详情。prefix 自带大小写与路径形态，id 直接拼在末尾（不额外加斜杠）：
 *   fetchItem('CHS/quest', id, 'quest')          -> /CHS/quest/{id}
 *   fetchItem('CHS/readable/Book', id, 'book')   -> /CHS/readable/Book{id}
 *   fetchItem('chs/avatarFetter', id, 'fetter')  -> /chs/avatarFetter/{id}
 */
async function fetchItem(prefix, id, vhKey) {
  // prefix 自带完整路径形态并以"/"或连写结尾，id 直接拼接（不再额外加斜杠）：
  //   fetchItem('CHS/quest/', 1, 'quest')          -> /CHS/quest/1
  //   fetchItem('CHS/readable/Book', 1, 'book')    -> /CHS/readable/Book1
  const d = await getJSON(`${BASE}/${prefix}${id}?vh=${VH[vhKey]}`);
  return d && d.data !== undefined ? d.data : null;
}

/** 解析任务对话树，按 next 链重排成线性脚本 */
function parseQuest(data) {
  if (!data) return '';
  const storyList = (data.data && data.data.storyList) || data.storyList || {};
  const lines = [];
  for (const sk of Object.keys(storyList)) {
    const story = storyList[sk].story || {};
    for (const stk of Object.keys(story)) {
      const taskData = story[stk].taskData || [];
      for (const td of taskData) {
        const items = td.items || {};
        let cur = td.initDialog;
        const seen = new Set();
        let guard = 0;
        while (cur != null && !seen.has(cur) && guard++ < 5000) {
          seen.add(cur);
          const d = items[cur];
          if (!d) break;
          const texts = Array.isArray(d.text) ? d.text : [];
          for (const t of texts) {
            if (t && t.text) lines.push((d.role ? d.role + '：' : '') + t.text);
          }
          let nxt = null;
          for (const t of texts) if (t && t.next != null) nxt = t.next;
          cur = nxt;
        }
      }
    }
  }
  return lines.join('\n');
}

/** 1) 书籍：列表拿 name，readable 拿正文 */
async function collectBooks() {
  const list = await fetchList('book');
  const docs = await mapPool(list, 3, async (it) => {
    const title = cleanGameText(it.name, 'gi');
    if (isDebugTitle(title)) return null;
    const data = await fetchItem('CHS/readable/Book', it.id, 'book');
    const rawBody = typeof data === 'string' ? data : (data && data.data) || '';
    const body = cleanGameText(rawBody, 'gi');
    if (!body || body.length < 10) return null;
    return makeDoc({
      id: `gi:yatta:book:${it.id}`,
      source: 'community_db', official: false, content_type: 'book',
      name: title, title, body,
      tags: ['书籍', it.rank ? 'rank' + it.rank : ''].filter(Boolean),
      meta: { rank: it.rank, route: it.route },
      url: `https://gi.yatta.moe/archive/book/${it.id}`,
    });
  });
  return docs.filter(Boolean);
}

/** 2) 任务文案：列表拿章节信息，quest 详情解析对话树 */
async function collectQuests() {
  const list = await fetchList('quest');
  const docs = await mapPool(list, 3, async (it) => {
    const data = await fetchItem('CHS/quest/', it.id, 'quest');
    const info = (data && data.info) || {};
    const title = cleanGameText(info.chapterTitle || it.chapterTitle || ('任务' + it.id), 'gi');
    if (isDebugTitle(title)) return null;
    const body = cleanGameText(parseQuest(data), 'gi');
    if (!body || body.length < 10) return null;
    return makeDoc({
      id: `gi:yatta:quest:${it.id}`,
      source: 'community_db', official: false, content_type: 'quest',
      name: title,
      title,
      body,
      tags: ['任务文案', it.type, info.route || it.route].filter(Boolean),
      meta: { type: it.type, route: info.route || it.route, chapterNum: info.chapterNum },
      url: `https://gi.yatta.moe/archive/quest/${it.id}`,
    });
  });
  return docs.filter(Boolean);
}

/** 3) 角色故事 + 语音：avatarFetter */
async function collectCharacters() {
  const list = await fetchList('avatar');
  const docs = await mapPool(list, 10, async (it) => {
    const name = cleanGameText(it.name, 'gi');
    if (isDebugTitle(name)) return null;
    const data = await fetchItem('chs/avatarFetter/', it.id, 'fetter');
    if (!data) return null;
    const story = data.story || {};
    const quotes = data.quotes || {};
    const parts = [];
    for (const k of Object.keys(story)) {
      const s = story[k];
      if (s && s.text) parts.push(`【${s.title || '角色故事'}】\n${s.text}`);
    }
    for (const k of Object.keys(quotes)) {
      const q = quotes[k];
      if (q && q.text) parts.push(`【${q.title || '语音'}】\n${q.text}`);
    }
    const body = cleanGameText(parts.join('\n\n'), 'gi');
    if (!body) return null;
    return makeDoc({
      id: `gi:yatta:character:${it.id}`,
      source: 'community_db', official: false, content_type: 'character_story',
      name, title: name + '·角色故事', body,
      tags: ['角色故事', '角色介绍'],
      meta: { avatarId: it.id },
      url: `https://gi.yatta.moe/archive/avatar/${it.id}`,
    });
  });
  return docs.filter(Boolean);
}

/** 4) 武器背景：readable/Weapon */
async function collectWeapons() {
  const list = await fetchList('weapon');
  const docs = await mapPool(list, 3, async (it) => {
    const name = cleanGameText(it.name, 'gi');
    if (isDebugTitle(name)) return null;
    const data = await fetchItem('CHS/readable/Weapon', it.id, 'weapon');
    const rawBody = typeof data === 'string' ? data : (data && data.data) || '';
    const body = cleanGameText(rawBody, 'gi');
    if (!body || body.length < 10) return null;
    return makeDoc({
      id: `gi:yatta:weapon:${it.id}`,
      source: 'community_db', official: false, content_type: 'weapon_story',
      name, title: name + '·背景故事', body,
      tags: ['武器背景'],
      meta: { weaponId: it.id },
      url: `https://gi.yatta.moe/archive/weapon/${it.id}`,
    });
  });
  return docs.filter(Boolean);
}

/** 5) 圣遗物故事：readable/Relic */
async function collectArtifacts() {
  const list = await fetchList('reliquary');
  const docs = await mapPool(list, 3, async (it) => {
    const name = cleanGameText(it.name, 'gi');
    if (isDebugTitle(name)) return null;
    const data = await fetchItem('CHS/readable/Relic', it.id, 'reliquary');
    const rawBody = typeof data === 'string' ? data : (data && data.data) || '';
    const body = cleanGameText(rawBody, 'gi');
    if (!body || body.length < 10) return null;
    return makeDoc({
      id: `gi:yatta:reliquary:${it.id}`,
      source: 'community_db', official: false, content_type: 'artifact_story',
      name, title: name + '·套装故事', body,
      tags: ['圣遗物'],
      meta: { reliquaryId: it.id },
      url: `https://gi.yatta.moe/archive/reliquary/${it.id}`,
    });
  });
  return docs.filter(Boolean);
}

async function collect() {
  const out = [];
  const t0 = Date.now();
  const steps = [
    ['书籍', collectBooks],
    ['任务文案', collectQuests],
    ['角色故事', collectCharacters],
    ['武器背景', collectWeapons],
    ['圣遗物故事', collectArtifacts],
  ];
  for (const [label, fn] of steps) {
    process.stdout.write(`  ▶ yatta ${label} ... `);
    const docs = await fn().catch((e) => { console.log('错误:', e.message); return []; });
    console.log(`${docs.length} 篇`);
    out.push(...docs);
  }
  console.log(`  ⏱ yatta 总计 ${out.length} 篇，耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  return out;
}

module.exports = { collect, collectBooks, collectQuests, collectCharacters, collectWeapons, collectArtifacts, SOURCES };
