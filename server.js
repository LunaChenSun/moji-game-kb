'use strict';

/*
 * 原神资料库 —— 本地检索引擎 + 静态前端
 *
 *   node server.js           启动（默认端口 8787，可用 PORT 环境变量覆盖）
 *   浏览器打开 http://localhost:8787
 *
 * 设计：
 *   - 启动期只读轻量产物 docs.json / related.json / documents.json，秒级即可对外服务；
 *     倒排索引 mini.json 由后台线程 src/search-worker.js 异步重建，就绪后才开放检索；
 *   - /api/search 在内存里做检索，含双層"相关文献"联想，毫秒级返回；
 *   - 前端为纯静态页面，调用 /api/search，无需打包构建。
 */

const http = require('http');
const fs = require('fs');
const { catalogDocuments } = require('./src/catalog');
const path = require('path');
const zlib = require('zlib');
const { Worker } = require('worker_threads');
const { GAMES, SOURCES, CONTENT_TYPES } = require('./src/schema');
const { verify } = require('./src/artifact-manifest');

const ROOT = __dirname;
const OUT = path.join(ROOT, 'kbindex');
const FRONTEND = path.join(ROOT, 'frontend');
const PORT = process.env.PORT || 8787;

// —— 产物一致性校验（启动期，在载入大文件之前）——
const artifact = verify({ returnParsed: true });
if (artifact.status === 'failed') {
  console.error('[manifest] 产物一致性校验失败，服务拒绝启动：');
  for (const i of artifact.issues) console.error('  ✗ ' + i);
  process.exit(1);
}
for (const w of artifact.warnings) console.warn('[manifest] ! ' + w);
const BUILD = {
  buildId: artifact.buildId,
  builtAt: artifact.manifest ? artifact.manifest.builtAt : null,
  status: artifact.status,
  warnings: artifact.warnings,
  related: artifact.manifest ? artifact.manifest.related : null,
};
console.log(`[manifest] ${artifact.status} buildId=${BUILD.buildId}`);

function log(level, event, fields = {}) {
  process.stdout.write(JSON.stringify({
    ts: new Date().toISOString(), level, event, buildId: BUILD.buildId, ...fields,
  }) + '\n');
}

// —— 轻量产物（启动期复用校验阶段已读入的缓存，避免重复读盘解析）——
// 倒排索引由后台线程重建，不阻塞冷启动期间的首页 / 统计 / 浏览 / 详情请求。
const t0 = Date.now();
const DOCUMENTS_PATH = path.join(ROOT, 'data', 'processed', 'documents.json');
const liteData = (artifact.parsed && artifact.parsed.liteData)
  || JSON.parse(fs.readFileSync(path.join(OUT, 'docs.json'), 'utf8'));
const docs = liteData.docs;
const docById = new Map(docs.map((d) => [d.id, d]));
const related = (artifact.parsed && artifact.parsed.related)
  || JSON.parse(fs.readFileSync(path.join(OUT, 'related.json'), 'utf8'));
// 全量文档（含完整正文，用于导出/详情），按 id 建索引
const fullDocs = (artifact.parsed && artifact.parsed.fullDocs)
  || catalogDocuments(JSON.parse(fs.readFileSync(DOCUMENTS_PATH, 'utf8')));
const fullDocById = new Map(fullDocs.map((d) => [d.id, d]));
const docAliases = Object.create(null);
for (const d of fullDocs) {
  for (const id of d.alternateIds || []) {
    fullDocById.set(id, d);
    docAliases[id] = d.id;
  }
}
if (docs.length !== fullDocs.length) {
  console.error(`[manifest] 检索文档 ${docs.length} 篇与全文文档 ${fullDocs.length} 篇不一致，服务拒绝启动`);
  process.exit(1);
}
console.log(`轻量产物载入完成：${docs.length} 篇，耗时 ${Date.now() - t0} ms`);
log('info', 'ready', { docs: docs.length, consistency: BUILD.status, indexReady: false });

function docBrowseMeta(d) {
  const full = fullDocById.get(d.id);
  const bodyLen = d.bodyLen ?? (full && full.body ? full.body.length : (d.body || '').length);
  const date = full?.collectedAt?.slice(0, 10) || '';
  const statDerived = d.statDerived !== undefined ? !!d.statDerived : !!(full && full.meta && full.meta.textSource === 'stat-derived');
  return { bodyLen, date, statDerived };
}
const browseMetaById = new Map(docs.map((d) => [d.id, docBrowseMeta(d)]));

// 预排序浏览视图（供 /api/browse 毫秒级分页，冷启动即刻可用）
const BROWSE_TYPE_ORDER = [
  'character_intro', 'character_story', 'quest', 'story', 'dialogue', 'book', 'readable',
  'weapon_story', 'artifact_story', 'material', 'food', 'enemy', 'operator', 'lore',
  'bangboo', 'event', 'in_game_post', 'announcement', 'version_pv', 'wish', 'other',
];
const BROWSE_RANK = new Map(BROWSE_TYPE_ORDER.map((t, i) => [t, i]));
const sortedBrowseDocs = [...docs].sort((a, b) => {
  const ra = BROWSE_RANK.has(a.type) ? BROWSE_RANK.get(a.type) : 99;
  const rb = BROWSE_RANK.has(b.type) ? BROWSE_RANK.get(b.type) : 99;
  if (ra !== rb) return ra - rb;
  return String(a.title || '').localeCompare(String(b.title || ''), 'zh-Hans-CN');
});

// —— 后台索引线程 ——
let indexReady = false;
let indexError = null;
const pendingSearches = new Map();
let searchSeq = 0;
const indexWorker = new Worker(path.join(__dirname, 'src', 'search-worker.js'), {
  workerData: {
    miniPath: path.join(OUT, 'mini.json'),
    docsPath: path.join(OUT, 'docs.json'),
    documentsPath: DOCUMENTS_PATH,
  },
});
function failPendingSearches(errMsg) {
  for (const [id, done] of pendingSearches) {
    pendingSearches.delete(id);
    done({ error: errMsg });
  }
}
indexWorker.on('message', (m) => {
  if (!m) return;
  if (m.type === 'ready') {
    indexReady = true;
    log('info', 'index-ready', { ms: m.ms });
    return;
  }
  if (m.type === 'failed') {
    indexError = m.error;
    log('error', 'index-failed', { message: m.error });
    failPendingSearches(indexError);
    return;
  }
  if (m.type === 'result') {
    const done = pendingSearches.get(m.id);
    if (done) { pendingSearches.delete(m.id); done(m.out); }
  }
});
indexWorker.on('error', (e) => {
  indexError = e.message;
  log('error', 'index-worker-error', { message: e.message });
  failPendingSearches(indexError);
});
indexWorker.on('exit', (code) => {
  if (shuttingDown) return;
  indexReady = false;
  if (!indexError) indexError = `索引线程异常退出 (code=${code})`;
  log('error', 'index-worker-exit', { code });
  failPendingSearches(indexError);
});

// —— 类型统计（前端筛选用）——
const typeStats = {};
const gameStats = {};
const typesByGame = {};
for (const d of docs) {
  typeStats[d.type] = (typeStats[d.type] || 0) + 1;
  const g = d.game || 'gi';
  gameStats[g] = (gameStats[g] || 0) + 1;
  if (!typesByGame[g]) typesByGame[g] = {};
  typesByGame[g][d.type] = (typesByGame[g][d.type] || 0) + 1;
}

function formatRelatedList(docId, targetGame) {
  const rel = related[docId] || [];
  return rel
    .map((x) => {
      const d = docById.get(x.id);
      if (!d) return null;
      if (targetGame && (d.game || 'gi') !== targetGame) return null;
      return {
        id: d.id,
        title: d.title,
        type: d.type,
        typeLabel: d.typeLabel,
        game: d.game,
        gameLabel: GAMES[d.game] || d.game,
        score: x.score,
      };
    })
    .filter(Boolean)
    .slice(0, 6);
}

// 包装：附加"相关文献"联想（双层：标签共现 + TF-IDF 余弦，已在 build 阶段按游戏隔离算好）
function withRelated(out, opts) {
  const { results, ms, total } = out;
  let relatedList = [];
  if (results.length) {
    const targetGame = opts.game || (results[0].game || 'gi');
    relatedList = formatRelatedList(results[0].id, targetGame);
  }
  return {
    query: out.query,
    game: opts.game || '',
    type: opts.type || '',
    total,
    offset: out.offset || 0,
    hasMore: !!out.hasMore,
    ms,
    results,
    related: relatedList,
  };
}

// —— HTTP 服务 ——
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

// 允许被嵌入 iframe：平台的应用卡片 / 内置预览面板以 iframe 方式打开本站点，
// 原先的 X-Frame-Options: DENY + frame-ancestors 'none' 会让整页显示成白屏。
// 这里既不设 X-Frame-Options，也不设 frame-ancestors：写成 '*' 只匹配 http/https 等
// 网络协议，父页面若为 file:// 或客户端自定义协议仍会被拦（已实测控制台报错）。
// 本站为只读检索、无登录态与写操作，且数据默认允许公开获取，点击劫持风险可忽略。
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=(), payment=(), usb=()',
  'X-Robots-Tag': 'noindex, nofollow',
  'Server': 'gametext-kb', // 规范化 Server 头，消除 Node 版本信息泄露
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'",
};

// 知识产权（IP）权属声明：机器可读地随每个 API 响应下发，主张内容所有权与许可边界。
// 资料库内容为作者原创整理，API 公开仅供检索，整库抓取 / 商用转载均不被授权。
const KB_IP_META = {
  attribution: '墨籍资料库（原创整理）',
  copyright: '© 墨籍资料库',
  license:
    '内容由作者原创整理自各游戏公开文本，仅供个人学习交流使用；禁止任何形式的商业转载、再分发与整库抓取。',
};

// 静态资源仅允许这些扩展名（纵深防御：禁止 .env / 配置 / 可执行文件被当作静态读取）
const ALLOWED_STATIC = new Set([
  '.html', '.js', '.css', '.svg', '.ico', '.png', '.jpg', '.jpeg', '.webp', '.woff2', '.woff', '.txt',
]);

// 轻量内存限速：每 IP 60s 内最多 200 次请求，防滥用 / 低强度 DoS
const RATE = { windowMs: 60_000, max: 200 };
const hits = new Map();
function rateLimit(ip) {
  const now = Date.now();
  const rec = hits.get(ip);
  if (!rec || now - rec.start > RATE.windowMs) {
    hits.set(ip, { start: now, count: 1 });
    return true;
  }
  rec.count++;
  return rec.count <= RATE.max;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hits) if (now - v.start > RATE.windowMs) hits.delete(k);
}, 120_000).unref();

function setSecurityHeaders(res) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
}

function sendBuffer(req, res, status, contentType, cacheControl, buf) {
  setSecurityHeaders(res);
  const acceptGzip = req && /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''));
  const compressible = !/^image\/(png|jpeg|webp|x-icon)/i.test(contentType);
  const isHead = req && req.method === 'HEAD';
  if (acceptGzip && compressible && buf.length > 2048) {
    const gz = zlib.gzipSync(buf);
    res.writeHead(status, {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
      'Content-Encoding': 'gzip',
      'Vary': 'Accept-Encoding',
      'Content-Length': gz.length,
    });
    res.end(isHead ? undefined : gz);
    return;
  }
  res.writeHead(status, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    'Vary': 'Accept-Encoding',
    'Content-Length': buf.length,
  });
  res.end(isHead ? undefined : buf);
}

function sendJSON(res, obj, status = 200, req = null) {
  const buf = Buffer.from(JSON.stringify({ ...obj, buildId: BUILD.buildId }));
  sendBuffer(req, res, status, 'application/json; charset=utf-8', 'no-store', buf);
}

function serveStatic(res, filePath, req = null) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      setSecurityHeaders(res);
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const isBinaryImg = ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp' || ext === '.ico';
    sendBuffer(req, res, 200, MIME[ext] || 'application/octet-stream', isBinaryImg ? 'public, max-age=86400' : 'no-cache', data);
  });
}

const server = http.createServer((req, res) => {
  const tReq = Date.now();
  const reqPath = String(req.url).split('?')[0];
  res.on('finish', () => log('info', 'request', {
    method: req.method, path: reqPath, status: res.statusCode, ms: Date.now() - tReq,
  }));

  if (shuttingDown) {
    setSecurityHeaders(res);
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Connection': 'close' });
    return res.end('服务正在关闭');
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    setSecurityHeaders(res);
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
    return res.end('Method Not Allowed');
  }

  // —— 轻量限速（防滥用 / DoS）：优先取反向代理透传的真实 IP ——
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '')
    .split(',')[0].trim() || 'unknown';
  if (!rateLimit(ip)) {
    setSecurityHeaders(res);
    res.writeHead(429, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '60' });
    return res.end('请求过于频繁，请稍后再试');
  }

  let p;
  let u;
  try {
    u = new URL(req.url, `http://localhost:${PORT}`);
    p = decodeURIComponent(u.pathname);
  } catch (e) {
    setSecurityHeaders(res);
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('400');
  }

  try {
    if (p === '/t2s.js') return serveStatic(res, path.join(ROOT, 'src', 't2s.js'), req);
    if (p === '/favicon.ico') {
      const icoPath = path.join(FRONTEND, 'favicon.ico');
      if (fs.existsSync(icoPath)) return serveStatic(res, icoPath, req);
      setSecurityHeaders(res);
      res.writeHead(204);
      return res.end();
    }

    if (p === '/api/health') {
      return sendJSON(res, {
        ok: true,
        ready: true, // 服务可响应（首页 / 统计 / 浏览 / 详情已可用）
        indexReady, // 倒排索引是否就绪（检索是否可用）
        indexStatus: indexError ? 'failed' : (indexReady ? 'ready' : 'loading'),
        buildId: BUILD.buildId,
        builtAt: BUILD.builtAt,
        docCount: docs.length,
        consistency: { status: BUILD.status, warnings: BUILD.warnings },
        related: BUILD.related,
        uptimeSec: Math.round(process.uptime()),
      }, 200, req);
    }

    if (p === '/api/search') {
      const q = (u.searchParams.get('q') || '').trim().slice(0, 120);
      const type = u.searchParams.get('type') || '';
      const rawGame = u.searchParams.get('game') || '';
      const game = rawGame;
      const rawLimit = parseInt(u.searchParams.get('limit') || '20', 10);
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 50) : 20;
      const rawOffset = parseInt(u.searchParams.get('offset') || '0', 10);
      const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? rawOffset : 0;
      const rawSort = u.searchParams.get('sort') || 'relevance';
      const sort = ['relevance', 'length', 'date', 'title'].includes(rawSort) ? rawSort : 'relevance';
      const nativeOnly = u.searchParams.get('nativeOnly') === '1' || u.searchParams.get('nativeOnly') === 'true';
      if (!q || (game && !Object.hasOwn(GAMES, game)) || (type && !Object.hasOwn(CONTENT_TYPES, type))) {
        return sendJSON(res, {
          query: q, game, type, sort, nativeOnly, total: 0, offset, hasMore: false, ms: 0,
          results: [], related: [], ...KB_IP_META,
        }, 200, req);
      }
      if (!indexReady) {
        // 索引还在后台重建：明确告知而非让请求排队 8 秒，前端会按此标记自动重试。
        return sendJSON(res, {
          error: indexError ? '索引加载失败' : '索引加载中，请稍候重试',
          ready: false, query: q, game, type, sort, nativeOnly, total: 0, offset: 0, hasMore: false, ms: 0,
          results: [], related: [], ...KB_IP_META,
        }, 503, req);
      }
      const id = ++searchSeq;
      const timer = setTimeout(() => {
        if (!pendingSearches.delete(id)) return;
        if (!res.writableEnded) sendJSON(res, { error: '检索超时' }, 504, req);
      }, 30000);
      res.on('close', () => {
        if (pendingSearches.delete(id)) clearTimeout(timer);
      });
      pendingSearches.set(id, (out) => {
        clearTimeout(timer);
        if (res.writableEnded) return;
        if (out && out.error) {
          log('error', 'search-failed', { path: reqPath, message: out.error });
          return sendJSON(res, { error: '服务器内部错误' }, 500, req);
        }
        try {
          return sendJSON(res, { ...withRelated(out, { type, game, limit, offset }), sort, nativeOnly, ...KB_IP_META }, 200, req);
        } catch (e) {
          log('error', 'search-failed', { path: reqPath, message: e.message });
          return sendJSON(res, { error: '服务器内部错误' }, 500, req);
        }
      });
      indexWorker.postMessage({ type: 'search', id, q, opts: { type, game, limit, offset, sort, nativeOnly } });
      return;
    }

    if (p === '/api/browse') {
      const rawGame = u.searchParams.get('game') || '';
      const rawType = u.searchParams.get('type') || '';
      const rawLimit = parseInt(u.searchParams.get('limit') || '20', 10);
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 50) : 20;
      const rawOffset = parseInt(u.searchParams.get('offset') || '0', 10);
      const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? rawOffset : 0;
      const rawSort = u.searchParams.get('sort') || 'relevance';
      const sort = ['relevance', 'length', 'date', 'title'].includes(rawSort) ? rawSort : 'relevance';
      const nativeOnly = u.searchParams.get('nativeOnly') === '1' || u.searchParams.get('nativeOnly') === 'true';
      if ((rawGame && !(rawGame in GAMES)) || (rawType && !(rawType in CONTENT_TYPES))) {
        return sendJSON(res, {
          game: rawGame, type: rawType, sort, nativeOnly, offset, limit, total: 0, hasMore: false, results: [], ...KB_IP_META,
        }, 200, req);
      }
      const matched = [];
      for (const d of sortedBrowseDocs) {
        if (rawGame && (d.game || 'gi') !== rawGame) continue;
        if (rawType && d.type !== rawType) continue;
        const m = browseMetaById.get(d.id) || { bodyLen: 0, date: '', statDerived: false };
        if (nativeOnly && m.statDerived) continue;
        matched.push({ d, m });
      }
      if (sort === 'length') {
        matched.sort((a, b) => b.m.bodyLen - a.m.bodyLen);
      } else if (sort === 'date') {
        matched.sort((a, b) => String(b.m.date || '').localeCompare(String(a.m.date || '')));
      } else if (sort === 'title') {
        matched.sort((a, b) => String(a.d.title || '').localeCompare(String(b.d.title || ''), 'zh-Hans-CN'));
      }
      const slice = matched.slice(offset, offset + limit).map(({ d, m }) => {
        const rawSnippet = (d.body || '').slice(0, 190).replace(/\s+/g, ' ').trim();
        return {
          id: d.id,
          game: d.game || 'gi',
          gameLabel: GAMES[d.game] || d.game,
          title: d.title,
          name: d.name,
          type: d.type,
          typeLabel: d.typeLabel,
          source: d.source,
          official: d.official,
          statDerived: m.statDerived,
          date: m.date,
          tags: d.tags || [],
          body: d.body,
          snippet: rawSnippet + (m.bodyLen > 190 ? '…' : ''),
          bodyLen: m.bodyLen,
          url: d.url,
        };
      });
      return sendJSON(res, {
        game: rawGame,
        type: rawType,
        sort,
        nativeOnly,
        offset,
        limit,
        total: matched.length,
        hasMore: offset + slice.length < matched.length,
        results: slice,
        ...KB_IP_META,
      }, 200, req);
    }

    if (p === '/api/stats') {
      return sendJSON(res, {
        docAliases,
        total: docs.length,
        types: typeStats,
        games: gameStats,
        typesByGame,
        typeLabels: CONTENT_TYPES,
        gameLabels: GAMES,
        ...KB_IP_META,
      }, 200, req);
    }

    // 单篇完整文档（含完整正文，用于导出/详情）；p 已解码，此处直接匹配不再二次 decodeURIComponent
    const docMatch = p.match(/^\/api\/doc\/(.+)$/);
    if (docMatch) {
      const d = fullDocById.get(docMatch[1]);
      if (!d) return sendJSON(res, { error: 'not found' }, 404, req);
      const targetGame = d.game || 'gi';
      return sendJSON(res, {
        ...d,
        typeLabel: CONTENT_TYPES[d.content_type] || d.content_type,
        gameLabel: GAMES[targetGame] || targetGame,
        sourceLabel: SOURCES[d.source] || d.source,
        related: formatRelatedList(d.id, targetGame),
      }, 200, req);
    }

    // 静态前端（严格防路径遍历：归并 .. 后强制困在 FRONTEND 内，并按扩展名白名单放行）
    let rel = p === '/' ? '/index.html' : p;
    const safeRel = path.normalize(rel).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
    const fp = path.join(FRONTEND, safeRel);
    if (fp !== FRONTEND && !fp.startsWith(FRONTEND + path.sep)) {
      setSecurityHeaders(res);
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('forbidden');
    }
    const ext = path.extname(fp).toLowerCase();
    if (!ALLOWED_STATIC.has(ext)) {
      setSecurityHeaders(res);
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('forbidden');
    }
    serveStatic(res, fp, req);
  } catch (e) {
    log('error', 'request-error', { path: reqPath, message: e.message });
    if (!res.headersSent) sendJSON(res, { error: '服务器内部错误' }, 500, req);
    else if (!res.writableEnded) res.end();
  }
});

// 绑定网卡：部署时由平台反向代理访问，需监听所有网卡（默认）；
// 本地自测可设 BIND_HOST=127.0.0.1，仅本机可达，避免服务暴露在局域网。
const BIND_HOST = process.env.BIND_HOST || undefined;

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log('info', 'shutdown', { signal });
  server.close(async () => {
    try { await indexWorker.terminate(); } catch (_) { /* 线程已退出 */ }
    log('info', 'shutdown-complete', { signal });
    process.exit(0);
  });
  const force = setTimeout(() => process.exit(1), 10000);
  force.unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
// 父进程通过 IPC 触发关闭：Windows 下无法可靠投递 SIGTERM，自动化测试走这条路径。
// 生产部署没有 IPC 通道，这个监听器不会被触发。
process.on('message', (msg) => {
  if (msg && msg.type === 'shutdown') shutdown('ipc');
});

server.listen(PORT, BIND_HOST, () => {
  console.log(`✅ 资料库已启动： http://${BIND_HOST || 'localhost'}:${PORT}`);
});

module.exports = { server, BUILD, withRelated, isIndexReady: () => indexReady };
