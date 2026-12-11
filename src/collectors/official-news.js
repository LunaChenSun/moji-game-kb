'use strict';

/*
 * 采集器：米游社「原神」官方资讯流（bbs-api getNewsList + getPostFull）
 * 覆盖：版本公告、版本前瞻PV、角色演示、维护说明等官方内容
 * 性质：source=official_news，official=true
 */

const https = require('https');
const { makeDoc } = require('../schema');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const BASE = 'https://bbs-api.miyoushe.com/post/api/getNewsList';
const FULL_API = 'https://bbs-api.mihoyo.com/post/wapi/getPostFull';
const HEADERS = {
  'User-Agent': UA,
  Referer: 'https://www.miyoushe.com/',
  Origin: 'https://www.miyoushe.com',
};

const TYPE_MAP = {
  1: 'announcement',
  3: 'version_pv',
};

const CONTENT_TYPE_LABEL = {
  announcement: '公告',
  version_pv: '版本PV/资讯',
  wish: '祈愿',
};

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function getJSON(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: HEADERS }, (res) => {
      let buf = '';
      res.on('data', (c) => (buf += c));
      res.on('end', () => {
        try { resolve(JSON.parse(buf)); }
        catch (e) { reject(new Error('JSON parse fail: ' + buf.slice(0, 120))); }
      });
    });
    req.on('error', reject);
    req.setTimeout(20000, () => req.destroy(new Error('timeout')));
  });
}

function htmlToText(html) {
  if (!html) return '';
  return String(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<p[^>]*>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<div[^>]*>/gi, '\n')
    .replace(/<\/div>/gi, '\n')
    .replace(/<li>/gi, '\n- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/\uFFFD/g, '')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function getPostFull(postId) {
  for (let i = 0; i < 4; i++) {
    try {
      const j = await getJSON(`${FULL_API}?post_id=${postId}&game=bh3&read=1`);
      if (j && j.retcode === 0 && j.data && j.data.post) return j.data.post.post || {};
    } catch (_) {}
    await sleep(600 * (i + 1));
  }
  return null;
}

function refineContentType(baseType, text) {
  const t = text.toLowerCase();
  if (/祈愿|卡池|up/.test(t)) return 'wish';
  if (/前瞻|特别节目|pv/.test(t)) return 'version_pv';
  if (/维护|停服|补偿/.test(t)) return 'announcement';
  return baseType;
}

async function collect({ types = [1, 3], pages = 4, pageSize = 20 } = {}) {
  const posts = new Map();
  for (const type of types) {
    for (let page = 1; page <= pages; page++) {
      const url = `${BASE}?gids=2&page_size=${pageSize}&type=${type}&page_num=${page}`;
      let data;
      try {
        data = await getJSON(url);
      } catch (e) {
        console.warn(`[official-news] type=${type} page=${page} 请求失败: ${e.message}`);
        break;
      }
      const list = (data && data.data && data.data.list) || [];
      if (!list.length) break;
      for (const item of list) {
        const post = item && item.post;
        if (!post || !post.post_id) continue;
        const subject = (post.subject || '').trim();
        if (!subject || posts.has(post.post_id)) continue;
        posts.set(post.post_id, { post, baseType: TYPE_MAP[type] || 'announcement' });
      }
    }
  }

  const docs = [];
  for (const { post, baseType } of posts.values()) {
    const subject = post.subject.trim();
    let pubTime = '';
    if (post.created_at) {
      try { pubTime = new Date(post.created_at * 1000).toISOString().slice(0, 10); } catch (_) {}
    }
    const full = await getPostFull(post.post_id);
    const extracted = full ? htmlToText(full.content || '') : '';
    const hasRichBody = extracted.length >= 30;
    const body = hasRichBody
      ? extracted
      : `【官方图文/视频资讯】${subject}\n（原帖为官方长图或视频动态，请点击右上角「来源」查看完整媒体内容。）`;
    const ct = refineContentType(baseType, subject + ' ' + extracted);

    docs.push(makeDoc({
      id: `gi:officialnews:${post.post_id}`,
      source: 'official_news',
      official: true,
      content_type: ct,
      title: subject,
      name: subject,
      body,
      tags: pubTime ? [pubTime.slice(0, 7)] : [],
      meta: {
        post_id: post.post_id,
        uid: post.uid,
        cate_id: post.cate_id,
        created_at: post.created_at,
        published: pubTime,
        ct_label: CONTENT_TYPE_LABEL[ct],
        bodyAvailable: hasRichBody,
      },
      url: `https://www.miyoushe.com/ys/article/${post.post_id}`,
    }));
    await sleep(120);
  }
  return docs;
}

module.exports = { collect, htmlToText, getPostFull };
