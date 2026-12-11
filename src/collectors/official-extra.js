'use strict';

/*
 * 追加米游社官方资讯（含真实正文）
 * 从 merge-official-extra.js 抽取，逻辑不变：只新增本地库里没有的 post_id，不修改已有文档。
 * getPostFull 需带 Referer，否则 403。
 * exports.collect(existingDocs) → 返回新增官方资讯文档数组（异步，需网络）。
 */

const https = require('https');

const NEWS_BASE = 'https://bbs-api.miyoushe.com/post/api/getNewsList';
const FULL_API = 'https://bbs-api.mihoyo.com/post/wapi/getPostFull';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

function getJSON(url, referer) {
  return new Promise((resolve, reject) => {
    const headers = { 'User-Agent': UA, Referer: referer, Origin: 'https://www.miyoushe.com' };
    const req = https.get(url, { headers, timeout: 18000 }, (res) => {
      let buf = '';
      res.on('data', (c) => (buf += c));
      res.on('end', () => {
        try { resolve(JSON.parse(buf)); } catch (e) { reject(new Error('JSON: ' + buf.slice(0, 100))); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function htmlToText(html) {
  if (!html) return '';
  return String(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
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

function contentType(subject) {
  if (/祈愿|卡池|up|集结/i.test(subject)) return 'wish';
  if (/前瞻|特别节目|pv|演示|ep/i.test(subject)) return 'version_pv';
  return 'announcement';
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function makeRiskError(msg = 'retcode=1034 (触发米游社风控校验，已熔断)') {
  const err = new Error(msg);
  err.code = 'MIYOUSHE_1034';
  return err;
}

async function fetchFull(postId, referer) {
  for (let i = 0; i < 3; i++) {
    try {
      const j = await getJSON(`${FULL_API}?post_id=${postId}&game=bh3&read=1`, referer);
      if (j && j.retcode === 1034) throw makeRiskError();
      if (j && j.retcode === 0 && j.data && j.data.post) return j.data.post.post || {};
    } catch (e) {
      if (e && e.code === 'MIYOUSHE_1034') throw e;
    }
    if (i < 2) await sleep(1200 * (i + 1));
  }
  return null;
}

module.exports.collect = async function collectOfficialExtra(arg = []) {
  const opts = Array.isArray(arg)
    ? { existingDocs: arg }
    : (arg && typeof arg === 'object' ? arg : {});
  const existingDocs = Array.isArray(opts.existingDocs) ? opts.existingDocs : [];
  const targetGames = Array.isArray(opts.games) && opts.games.length ? opts.games : ['gi', 'zzz'];
  const pages = Number.isFinite(opts.pages) && opts.pages > 0 ? opts.pages : 3;
  const delayMs = Number.isFinite(opts.delayMs) && opts.delayMs >= 0 ? opts.delayMs : 1800;

  const known = new Set();
  for (const d of existingDocs) {
    const m = String(d.id).match(/officialnews\w*:(\d+)/) || String((d.meta && d.meta.post_id) || '').match(/^(\d+)$/);
    if (d.meta && d.meta.post_id) known.add(String(d.meta.post_id));
    if (m) known.add(m[1] || m[0]);
    const u = typeof d.url === 'string' ? d.url : '';
    const pm = u.match(/article\/(\d+)/);
    if (pm) known.add(pm[1]);
  }
  console.log(`已有官方资讯 post_id 数 ${known.size}（目标=${targetGames.join(',')}，pages=${pages}，单并发间隔=${delayMs}ms）`);

  const ALL_GAMES = [
    { gid: 2, key: 'gi', referer: 'https://www.miyoushe.com/', site: 'ys' },
    { gid: 8, key: 'zzz', referer: 'https://www.miyoushe.com/zzz', site: 'zzz' },
  ];
  const GAMES = ALL_GAMES.filter((g) => targetGames.includes(g.key));
  const candidates = [];
  for (const g of GAMES) {
    for (const type of [1, 3]) {
      for (let page = 1; page <= pages; page++) {
        let j;
        try {
          j = await getJSON(`${NEWS_BASE}?gids=${g.gid}&page_size=20&type=${type}&page_num=${page}`, g.referer);
        } catch (e) { throw new Error(`资讯列表 ${g.key}/${type}/${page}: ${e.message}`); }
        if (j && j.retcode === 1034) throw makeRiskError();
        if (j?.retcode !== 0 || !Array.isArray(j.data?.list)) throw new Error('资讯列表响应无效');
        const list = j.data.list;
        if (!list.length) break;
        for (const it of list) {
          const p = it.post;
          if (!p || !p.post_id || !p.subject) continue;
          if (known.has(String(p.post_id))) continue;
          known.add(String(p.post_id));
          candidates.push({ ...g, post: p, type });
        }
        if (list.length < 20) break;
        if (page < pages) await sleep(300);
      }
    }
  }
  console.log('待补全新资讯', candidates.length, '篇');

  let ok = 0, fail = 0;
  const added = [];
  for (let idx = 0; idx < candidates.length; idx++) {
    const c = candidates[idx];
    const full = await fetchFull(c.post.post_id, c.referer);
    if (!full) {
      fail++;
    } else {
      const body = htmlToText(full.content || c.post.content || '');
      if (body.length < 20) {
        fail++;
      } else {
        ok++;
        const pub = c.post.created_at ? new Date(c.post.created_at * 1000).toISOString().slice(0, 10) : '';
        added.push({
          id: `${c.key}:officialextra:${c.post.post_id}`,
          game: c.key,
          source: 'official_news',
          official: true,
          content_type: contentType(c.post.subject),
          title: c.post.subject,
          name: c.post.subject,
          body,
          tags: pub ? [pub.slice(0, 7), c.key === 'gi' ? '原神' : '绝区零'] : [c.key === 'gi' ? '原神' : '绝区零'],
          meta: {
            post_id: c.post.post_id,
            published: pub,
            dataSource: '米游社 bbs-api getNewsList + getPostFull',
            supplement: true,
          },
          url: `https://www.miyoushe.com/${c.site}/article/${c.post.post_id}`,
          collectedAt: new Date().toISOString(),
        });
      }
    }
    if (idx + 1 < candidates.length && delayMs > 0) await sleep(delayMs);
  }
  console.log(`正文获取：成功 ${ok}，跳过/失败 ${fail}`);
  const byGame = {};
  for (const d of added) byGame[d.game] = (byGame[d.game] || 0) + 1;
  console.log('新增官方资讯', JSON.stringify(byGame));
  return added;
};
