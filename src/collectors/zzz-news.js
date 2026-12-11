'use strict';

/*
 * 采集器：绝区零官方资讯流（米游社 bbs-api，gids=8）
 * 覆盖：版本公告、维护/补偿、版本前瞻PV、角色演示、活动、祈愿等"官方发布的内容"
 * 性质：source=official_news，official=true，game=zzz
 *
 * 与 Genshin 版的区别：
 *   - gids=2(原神) -> gids=8(绝区零)，Referer 改为 miyoushe.com/zzz；
 *   - 这里直接逐篇调用 getPostFull 补全真实正文（沙箱实测 game=bh3 对绝区零帖子有效），
 *     因此产出的是「带完整正文的官方文档」，而非仅标题索引。
 *
 * 正文接口须带 Referer，否则 403（沿用 enrich-official 的经验）。
 */

const https = require('https');
const { makeDoc } = require('../schema');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const NEWS_BASE = 'https://bbs-api.miyoushe.com/post/api/getNewsList';
const FULL_API = 'https://bbs-api.mihoyo.com/post/wapi/getPostFull';
const HEADERS = {
  'User-Agent': UA,
  Referer: 'https://www.miyoushe.com/zzz',
  Origin: 'https://www.miyoushe.com',
};

const TYPE_MAP = {
  1: 'announcement', // 公告
  2: 'event', // 活动
  3: 'version_pv', // 资讯/前瞻
};

const CONTENT_TYPE_LABEL = {
  announcement: '公告',
  event: '活动',
  version_pv: '版本PV/资讯',
  wish: '祈愿',
  other: '其他',
};

function getJSON(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: HEADERS }, (res) => {
      let buf = '';
      res.on('data', (c) => (buf += c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(buf));
        } catch (e) {
          reject(new Error('JSON parse fail: ' + buf.slice(0, 120)));
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(20000, () => req.destroy(new Error('timeout')));
  });
}

function htmlToText(html) {
  if (!html) return '';
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<\/div>/gi, '\n')
    .replace(/<li>/gi, '\n- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function getPostFull(postId) {
  return new Promise((resolve, reject) => {
    const url = `${FULL_API}?post_id=${postId}&game=bh3&read=1`;
    let tries = 0;
    const attempt = () => {
      const req = https.get(url, { headers: HEADERS }, (r) => {
        let buf = '';
        r.on('data', (c) => (buf += c));
        r.on('end', () => {
          try {
            const j = JSON.parse(buf);
            if (j.retcode !== 0 || !j.data || !j.data.post) {
              if (j.retcode === 1034) {
                const err = new Error('retcode=1034 (触发米游社风控校验，已熔断)');
                err.code = 'MIYOUSHE_1034';
                return reject(err);
              }
              if (tries < 2) {
                tries++;
                return setTimeout(attempt, tries * 2000);
              }
              return reject(new Error('retcode=' + j.retcode + ' ' + (j.message || '')));
            }
            resolve(j.data.post.post);
          } catch (e) {
            if (tries++ < 3) return setTimeout(attempt, 1000 * tries);
            reject(e);
          }
        });
      });
      req.on('error', (e) => {
        if (tries++ < 3) return setTimeout(attempt, 1000 * tries);
        reject(e);
      });
      req.setTimeout(15000, () => {
        req.destroy();
        if (tries++ < 3) return setTimeout(attempt, 1000 * tries);
        reject(new Error('timeout'));
      });
    };
    attempt();
  });
}

function refineContentType(baseType, text) {
  const t = (text || '').toLowerCase();
  if (/祈愿|卡池|up/.test(t)) return 'wish';
  if (/前瞻|特别节目|pv/.test(t)) return 'version_pv';
  if (/维护|停服|补偿|更新说明/.test(t)) return 'announcement';
  return baseType;
}

async function collect(arg) {
  const opts = arg && !Array.isArray(arg) && typeof arg === 'object' ? arg : {};
  const {
    types = [1, 2, 3],
    pages = 12,
    pageSize = 20,
    concurrency = 1,
    delayMs = 1800,
    knownPostIds = null,
  } = opts;
  // 1) 拉取新闻列表，收集去重后的 post
  const posts = new Map();
  for (const type of types) {
    for (let page = 1; page <= pages; page++) {
      const url = `${NEWS_BASE}?gids=8&page_size=${pageSize}&type=${type}&page_num=${page}`;
      let data;
      try {
        data = await getJSON(url);
      } catch (e) {
        throw new Error(`绝区零资讯列表 ${type}/${page}: ${e.message}`);
      }
      if (data && data.retcode === 1034) {
        const err = new Error('retcode=1034 (触发米游社风控校验，已熔断)');
        err.code = 'MIYOUSHE_1034';
        throw err;
      }
      if (data?.retcode !== 0 || !Array.isArray(data.data?.list)) throw new Error('绝区零资讯列表响应无效');
      const list = data.data.list;
      if (!list.length) break;
      for (const item of list) {
        const post = item && item.post;
        if (!post || !post.post_id) continue;
        if (knownPostIds && knownPostIds.has(String(post.post_id))) continue;
        const subject = (post.subject || '').trim();
        if (!subject) continue;
        if (posts.has(post.post_id)) continue;
        posts.set(post.post_id, { post, baseType: TYPE_MAP[type] || 'announcement' });
      }
      // 该频道最后一页不足 pageSize 则停止（避免空转）
      if (list.length < pageSize) break;
      if (page < pages) await sleep(300);
    }
  }
  console.log(`[zzz-news] 列表收集 ${posts.size} 篇官方帖子（concurrency=${concurrency}, delayMs=${delayMs}），开始补全正文...`);

  // 2) 温和补全正文（单并发 + 固定间隔 + 1034 即时熔断）
  const ids = [...posts.keys()];
  const docs = [];
  let ok = 0;
  let fail = 0;
  let riskError = null;
  for (let i = 0; i < ids.length; i += concurrency) {
    const batch = ids.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (id) => {
        const { post, baseType } = posts.get(id);
        const subject = post.subject.trim();
        try {
          const full = await getPostFull(id);
          const text = htmlToText(full.content || '');
          const ct = refineContentType(baseType, subject + ' ' + text);
          let pubTime = '';
          if (post.created_at) {
            try {
              pubTime = new Date(post.created_at * 1000).toISOString().slice(0, 10);
            } catch (e) {}
          }
          docs.push(
            makeDoc({
              id: `zzz:officialnews:${id}`,
              game: 'zzz',
              source: 'official_news',
              official: true,
              content_type: ct,
              title: subject,
              name: subject,
              body: text && text.length >= 20 ? text : subject,
              tags: [pubTime ? pubTime.slice(0, 7) : '', '绝区零'].filter(Boolean),
              meta: {
                post_id: id,
                uid: post.uid,
                created_at: post.created_at,
                published: pubTime,
                ct_label: CONTENT_TYPE_LABEL[ct],
                bodyAvailable: text.length >= 20,
              },
              url: `https://www.miyoushe.com/zzz/article/${id}`,
            })
          );
          ok++;
        } catch (e) {
          fail++;
          if (e && e.code === 'MIYOUSHE_1034') {
            riskError = e;
            return;
          }
          // 正文失败也保留标题索引
          docs.push(
            makeDoc({
              id: `zzz:officialnews:${id}`,
              game: 'zzz',
              source: 'official_news',
              official: true,
              content_type: baseType,
              title: subject,
              name: subject,
              body: subject,
              tags: ['绝区零'],
              meta: { post_id: id, bodyAvailable: false, fetchError: e.message },
              url: `https://www.miyoushe.com/zzz/article/${id}`,
            })
          );
        }
      })
    );
    console.log(`  ... ${Math.min(i + concurrency, ids.length)}/${ids.length} (成功 ${ok}/失败 ${fail})`);
    if (riskError) throw riskError;
    if (i + concurrency < ids.length && delayMs > 0) await sleep(delayMs);
  }
  console.log(`[zzz-news] 完成：成功 ${ok} / 失败 ${fail}，共 ${docs.length} 篇`);
  return docs;
}

module.exports = { collect };
