'use strict';

/*
 * 采集器：明日方舟 干员档案
 * 优先数据源：本地/GitHub Kengxxiao/ArknightsGameData zh_CN/gamedata/excel/handbook_info_table.json
 * 回退数据源：PRTS wiki MediaWiki API（若解封）
 */

const fs = require('fs');
const path = require('path');
const https = require('https');
const { makeDoc } = require('../schema');
const { SOURCES_BASE, cleanGameText } = require('./_shared');

const ARK_CACHE = path.join(SOURCES_BASE, 'ArknightsGameData', 'handbook_info_table.json');
const ARK_RAW_URL = 'https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData/master/zh_CN/gamedata/excel/handbook_info_table.json';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const API = 'https://prts.wiki/api.php';
const CAT = 'Category:干员';

function fetchRawBuffer(url, timeout = 25000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': UA } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error('HTTP ' + res.statusCode));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('error', reject);
    req.setTimeout(timeout, () => req.destroy(new Error('timeout')));
  });
}

function collectFromGameData(json) {
  const dict = (json && json.handbookDict) || json || {};
  const docs = [];
  const seenCodeNames = new Set();

  for (const [cid, item] of Object.entries(dict)) {
    if (!cid.startsWith('char_') || !item || !Array.isArray(item.storyTextAudio)) continue;
    const sections = [];
    let codeName = '';
    let race = '';
    let origin = '';
    let gender = '';

    for (const block of item.storyTextAudio) {
      const stories = Array.isArray(block.stories) ? block.stories : [];
      const texts = stories
        .map((s) => cleanGameText((s && s.storyText) || '', 'ark'))
        .filter(Boolean);
      if (!texts.length) continue;
      const joined = texts.join('\n\n');
      if (!codeName) {
        const m = joined.match(/【代号】\s*([^\n\r]+)/);
        if (m) codeName = m[1].trim();
      }
      if (!race) {
        const m = joined.match(/【种族】\s*([^\n\r]+)/);
        if (m) race = m[1].trim();
      }
      if (!origin) {
        const m = joined.match(/【出身地】\s*([^\n\r]+)/);
        if (m) origin = m[1].trim();
      }
      if (!gender) {
        const m = joined.match(/【性别】\s*([^\n\r]+)/);
        if (m) gender = m[1].trim();
      }
      sections.push(`【${block.storyTitle || '档案'}】\n${joined}`);
    }

    if (!codeName || sections.length < 2) continue;
    if (seenCodeNames.has(codeName)) continue;
    seenCodeNames.add(codeName);

    const body = sections.join('\n\n');
    const tags = ['明日方舟', '干员', race, origin].filter(Boolean);
    docs.push(makeDoc({
      id: `ark:gamedata:operator:${cid}`,
      game: 'ark',
      source: 'in_game',
      official: true,
      content_type: 'operator',
      title: codeName,
      name: codeName,
      body,
      tags,
      meta: {
        charId: cid,
        race,
        origin,
        gender,
        archiveBlocks: sections.length,
        dataSource: 'Kengxxiao/ArknightsGameData',
      },
      url: `https://prts.wiki/w/${encodeURIComponent(codeName)}`,
    }));
  }
  return docs;
}

// ---------- PRTS 回退请求 ----------
function get(url, retries = 3) {
  return new Promise((resolve, reject) => {
    const attempt = (n) => {
      const req = https.get(url, { headers: { 'User-Agent': UA } }, (res) => {
        let buf = '';
        res.on('data', (c) => (buf += c));
        res.on('end', () => {
          if (res.statusCode === 403 || res.statusCode === 429) {
            if (n <= 1) return reject(new Error('HTTP ' + res.statusCode));
            const wait = (4 - n) * 4 + 2;
            return setTimeout(() => attempt(n - 1), wait * 1000);
          }
          if (res.statusCode !== 200) return reject(new Error('HTTP ' + res.statusCode));
          try { resolve(JSON.parse(buf)); }
          catch (e) { reject(new Error('JSON parse fail: ' + buf.slice(0, 120))); }
        });
      });
      req.on('error', (e) => (n <= 1 ? reject(e) : setTimeout(() => attempt(n - 1), 3000)));
      req.setTimeout(20000, () => { req.destroy(); if (n <= 1) reject(new Error('timeout')); else attempt(n - 1); });
    };
    attempt(retries);
  });
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function enc(s) { return encodeURIComponent(s); }

async function collectFromPrts() {
  try {
    const probe = await get(`${API}?action=query&meta=siteinfo&format=json`, 1);
    if (!probe || probe.error) return [];
  } catch (e) {
    console.warn('[ark-data] PRTS 不可达，跳过：', e.message);
    return [];
  }
  const titles = [];
  let cmcontinue = null;
  do {
    let url = `${API}?action=query&list=categorymembers&cmtitle=${enc(CAT)}&cmlimit=500&format=json`;
    if (cmcontinue) url += `&cmcontinue=${enc(cmcontinue)}`;
    const d = await get(url);
    for (const m of (d && d.query && d.query.categorymembers) || []) {
      if (m.title && !m.title.startsWith('Category:')) titles.push(m.title);
    }
    cmcontinue = (d && d.continue && d.continue.cmcontinue) || null;
    await sleep(800);
  } while (cmcontinue);

  const docs = [];
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    try {
      const url = `${API}?action=query&titles=${batch.map(enc).join('|')}&prop=revisions&rvprop=content&rvslots=main&format=json`;
      const d = await get(url);
      const pages = (d && d.query && d.query.pages) || {};
      for (const p of Object.values(pages)) {
        const rev = (p.revisions && p.revisions[0]) || {};
        const wt = (rev.slots && rev.slots.main && rev.slots.main['*']) || '';
        const secMatch = wt.match(/^==\s*干员档案\s*==([\s\S]*?)(?=^==[^=])/m);
        if (!secMatch) continue;
        const texts = [];
        let m;
        const re = /档案(\d+)文本=([\s\S]*?)(?=\n\s*\|\s*档案\d+[=:]|\n\s*\}\})/g;
        while ((m = re.exec(secMatch[1])) !== null) {
          const txt = cleanGameText(m[2].trim(), 'ark');
          if (txt) texts.push(txt);
        }
        if (!texts.length) continue;
        docs.push(makeDoc({
          id: `ark:prts:operator:${p.title}`,
          game: 'ark', source: 'wiki', official: false, content_type: 'operator',
          title: p.title, name: p.title, body: texts.join('\n\n'),
          tags: ['明日方舟', '干员'],
          meta: { archiveBlocks: texts.length, sourceSite: 'PRTS wiki' },
          url: `https://prts.wiki/w/${enc(p.title)}`,
        }));
      }
      await sleep(1200);
    } catch (_) {}
  }
  return docs;
}

async function collect() {
  if (fs.existsSync(ARK_CACHE)) {
    try {
      const json = JSON.parse(fs.readFileSync(ARK_CACHE, 'utf8'));
      const docs = collectFromGameData(json);
      if (docs.length > 0) {
        console.log(`[ark-data] 从本地 ArknightsGameData 缓存载入 ${docs.length} 篇干员档案`);
        return docs;
      }
    } catch (e) {
      console.warn('[ark-data] 本地缓存读取失败，尝试在线拉取：', e.message);
    }
  }
  try {
    const buf = await fetchRawBuffer(ARK_RAW_URL);
    const json = JSON.parse(buf.toString('utf8'));
    fs.mkdirSync(path.dirname(ARK_CACHE), { recursive: true });
    fs.writeFileSync(ARK_CACHE + '.tmp', buf);
    fs.renameSync(ARK_CACHE + '.tmp', ARK_CACHE);
    const docs = collectFromGameData(json);
    if (docs.length > 0) {
      console.log(`[ark-data] 从 GitHub ArknightsGameData 拉取并缓存 ${docs.length} 篇干员档案`);
      return docs;
    }
  } catch (e) {
    console.warn('[ark-data] ArknightsGameData 在线拉取失败，尝试 PRTS 回退：', e.message);
  }
  return collectFromPrts();
}

module.exports = { collect };
