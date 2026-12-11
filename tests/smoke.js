'use strict';

/*
 * 在线冒烟：真实起一次服务，验证健康探针、版本可关联、检索 / 详情 / 首页，
 * 以及结构化日志与优雅关闭。期望篇数从产物清单读取，不写死数字。
 *
 *   node tests/smoke.js            # 端口默认 8899，可用 SMOKE_PORT 覆盖
 */

const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.SMOKE_PORT || 8899);
const manifest = require('../kbindex/manifest.json');
const expectedDocs = manifest.docCount;

const child = spawn(process.execPath, ['server.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), BIND_HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
});
let output = '';
child.stdout.on('data', (c) => { output += c; });
child.stderr.on('data', (c) => { output += c; });

function get(p, headers = {}) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path: p, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, raw, body: raw.toString('utf8') });
      });
    }).on('error', reject);
  });
}

function waitFor(predicate, timeout = 30000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    (async function poll() {
      try {
        const r = await get('/api/health');
        if (r.status === 200) {
          const j = JSON.parse(r.body);
          if (predicate(j)) return resolve(j);
        }
      } catch (_) { /* 还没监听 / 响应未完整 */ }
      if (Date.now() - started > timeout) return reject(new Error('等待超时\n' + output));
      setTimeout(poll, 200);
    })();
  });
}

function jsonCheck(r, fn) {
  try { return r.status === 200 && fn(JSON.parse(r.body)); }
  catch (_) { return false; }
}

async function main() {
  // 分阶段启动的核心验收：服务必须在索引就绪之前就能响应，且启动足够快。
  const t0 = Date.now();
  const firstHealth = await waitFor(() => true, 15000);
  const serveMs = Date.now() - t0;
  const earlyOk = serveMs < 2500;
  console.log(`[${earlyOk ? 'PASS' : 'FAIL'}] 分阶段启动：服务 ${serveMs}ms 内可响应（索引 ${firstHealth.indexReady ? 'ready' : 'loading'}）`);
  let pass = earlyOk ? 1 : 0;
  let extra = 1;

  // 索引仍在后台重建时：搜索必须明确降级，且主线程不能被阻塞。
  if (firstHealth.indexReady === false) {
    const earlySearch = await get('/api/search?q=Klee');
    let earlyJson = {};
    try { earlyJson = JSON.parse(earlySearch.body); } catch (_) {}
    const degradeOk = earlySearch.status === 503 && earlyJson.ready === false;
    console.log(`[${degradeOk ? 'PASS' : 'FAIL'}] 索引未就绪时搜索明确降级 (status=${earlySearch.status})`);
    if (degradeOk) pass++;
    extra++;
  }

  const loadingSamples = [];
  for (let i = 0; i < 5; i++) {
    const t = Date.now();
    const r = await get('/api/stats');
    loadingSamples.push({ status: r.status, ms: Date.now() - t });
    await new Promise((res) => setTimeout(res, 250));
  }
  const notBlocked = loadingSamples.every((x) => x.status === 200 && x.ms < 1000);
  console.log(`[${notBlocked ? 'PASS' : 'FAIL'}] 索引加载期间主线程仍可响应 /api/stats (${loadingSamples.map((x) => x.ms + 'ms').join(', ')})`);
  if (notBlocked) pass++;
  extra++;

  await waitFor((j) => j.indexReady === true, 40000);
  const checks = [
    {
      name: '错误游戏范围不返回全库搜索结果',
      path: '/api/search?game=gii&q=Klee',
      check: (r) => jsonCheck(r, (j) => j.game === 'gii' && j.total === 0 && !j.results.length),
    },
    {
      name: '合并官方资讯后旧分享链接仍返回完整正文',
      path: '/api/doc/gi:officialextra:79426997',
      check: (r) => jsonCheck(r, (j) => j.id === 'gi:officialnews:79426997'
        && j.alternateIds.includes('gi:officialextra:79426997') && j.body.includes('米提亚')),
    },
    {
      name: '/api/health 就绪探针与一致性状态',
      path: '/api/health',
      check: (r) => jsonCheck(r, (j) => j.ok && j.ready && j.indexReady && j.buildId === manifest.buildId
        && j.consistency.status === 'ok' && j.docCount === expectedDocs),
    },
    {
      name: '检索响应带 buildId 且跨游戏隔离',
      path: '/api/search?q=' + encodeURIComponent('安比') + '&game=zzz',
      check: (r) => jsonCheck(r, (j) => j.buildId === manifest.buildId && j.total > 0
        && j.results.every((x) => x.game === 'zzz')),
    },
    {
      name: '检索分页参数 offset/hasMore/snippet 正确',
      path: '/api/search?q=' + encodeURIComponent('可莉') + '&offset=5&limit=5',
      check: (r) => jsonCheck(r, (j) => j.offset === 5 && typeof j.hasMore === 'boolean'
        && j.results.length > 0 && typeof j.results[0].snippet === 'string'),
    },
    {
      name: '分类浏览 /api/browse?game=zzz&type=character_intro 正常返回',
      path: '/api/browse?game=zzz&type=character_intro',
      check: (r) => jsonCheck(r, (j) => j.total > 0 && j.results.length > 0
        && j.results.every((x) => x.game === 'zzz' && x.type === 'character_intro')),
    },
    {
      name: '异常百分比编码 /api/doc/%25 返回 404 且不崩服',
      path: '/api/doc/%25',
      check: (r) => r.status === 404,
    },
    {
      name: '统计响应带 buildId',
      path: '/api/stats',
      check: (r) => jsonCheck(r, (j) => j.buildId === manifest.buildId && j.total === expectedDocs),
    },
    {
      name: '静态首页可访问',
      path: '/',
      check: (r) => r.status === 200 && r.body.includes('墨籍'),
    },
    {
      name: '静态图标 /favicon.svg 返回 200',
      path: '/favicon.svg',
      check: (r) => r.status === 200 && r.body.includes('<svg'),
    },
    {
      name: '明日方舟分类浏览 /api/browse?game=ark >= 350 篇',
      path: '/api/browse?game=ark',
      check: (r) => jsonCheck(r, (j) => j.total >= 350 && j.results.length > 0 && j.results.every((x) => x.game === 'ark')),
    },
    {
      name: '高级过滤排序 /api/browse?game=gi&sort=length&nativeOnly=1',
      path: '/api/browse?game=gi&sort=length&nativeOnly=1',
      check: (r) => jsonCheck(r, (j) => j.sort === 'length' && j.nativeOnly === true && j.results.length >= 2
        && (j.results[0].bodyLen || 0) >= (j.results[1].bodyLen || 0)),
    },
    {
      name: 'gzip 传输压缩（/api/browse?game=gi&limit=20 + Accept-Encoding: gzip）',
      path: '/api/browse?game=gi&limit=20',
      headers: { 'Accept-Encoding': 'gzip' },
      check: (r) => {
        if (r.status !== 200 || r.headers['content-encoding'] !== 'gzip') return false;
        try {
          const j = JSON.parse(zlib.gunzipSync(r.raw).toString('utf8'));
          return j.total > 5000 && Array.isArray(j.results) && j.results.length === 20;
        } catch (_) { return false; }
      },
    },
  ];

  for (const c of checks) {
    const r = await get(c.path, c.headers || {});
    const ok = c.check(r);
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${c.name} (status=${r.status})`);
    if (!ok) console.log('       ', r.body.slice(0, 200));
    if (ok) pass++;
  }

  const s = await get('/api/search?q=Klee');
  const first = JSON.parse(s.body).results[0];
  if (first) {
    const d = await get('/api/doc/' + encodeURIComponent(first.id));
    const ok = jsonCheck(d, (j) => j.id === first.id && j.buildId === manifest.buildId
      && Array.isArray(j.related) && j.related.every((x) => x.game === j.game));
    console.log(`[${ok ? 'PASS' : 'FAIL'}] /api/doc/:id 单篇详情与同游戏相关文献 (status=${d.status})`);
    if (ok) pass++;
  }
  const total = checks.length + extra + (first ? 1 : 0);
  console.log(`\n冒烟：${pass}/${total} 通过`);

  // 优雅关闭（IPC 触发，跨平台可靠）
  child.send({ type: 'shutdown' });
  const exitCode = await new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); resolve('timeout'); }, 12000);
    child.on('exit', (code) => { clearTimeout(timer); resolve(code); });
  });

  const hasReady = output.includes('"event":"ready"');
  const hasRequest = output.includes('"event":"request"');
  const hasShutdown = output.includes('"event":"shutdown"') && output.includes('"event":"shutdown-complete"');
  console.log(`优雅关闭：exit=${exitCode}  日志 ready=${hasReady} request=${hasRequest} shutdown=${hasShutdown}`);

  if (pass !== total || exitCode !== 0 || !hasReady || !hasRequest || !hasShutdown) {
    console.log('在线冒烟未通过。\n--- 服务输出 ---\n' + output.slice(-1500));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e.message || e);
  child.kill('SIGKILL');
  process.exit(1);
});
