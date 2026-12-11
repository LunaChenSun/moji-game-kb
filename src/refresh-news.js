'use strict';

/*
 * 官方资讯一键增量刷新入口（单并发礼貌限速 + 1034 即时熔断 + 支持按游戏分批）：
 *   1) 顺序运行 gi(officialextra 仅原神)、hsr(hsrnews)、zzz(zzznews)，避免重复抓取；
 *   2) 全程单并发（concurrency=1）+ 礼貌间隔（默认 1800ms）+ 跨游戏 2500ms 缓冲；
 *   3) 任一通道触发米游社 retcode=1034 风控校验时立即熔断，跳过后续米游社请求，不写盘；
 *   4) 将仅标题官方资讯统一转为【官方图文/视频资讯】媒体提示正文（防止回归空壳/标题重复）；
 *   5) 备份并原子写回 data/processed/documents.json，随后执行 build-index 与 strict 回归门禁。
 *
 * 用法：
 *   node src/refresh-news.js                      # 依次温和刷新 gi / hsr / zzz + 重建索引 + strict 回归
 *   node src/refresh-news.js --dry-run            # 只采集与校验门禁，不写盘、不重建索引
 *   node src/refresh-news.js --only=gi --dry-run  # 只预演单游戏（可选 gi, hsr, zzz，支持逗号分隔）
 *   node src/refresh-news.js --only=hsr --pages=1 --delay=2200
 *   node src/refresh-news.js --skip-build         # 刷新写盘后跳过 build-index 与 regression
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { isRetained, GAMES, SOURCES, CONTENT_TYPES } = require('./schema');

const ROOT = path.join(__dirname, '..');
const DOC_PATH = path.join(ROOT, 'data', 'processed', 'documents.json');

const NEWS_COLLECTORS = [
  { key: 'officialextra', game: 'gi', mod: require('./collectors/official-extra'), allowEmpty: true, mode: 'gi-extra' },
  { key: 'hsrnews', game: 'hsr', mod: require('./collectors/hsr-news'), allowEmpty: true, mode: 'incremental' },
  { key: 'zzznews', game: 'zzz', mod: require('./collectors/zzz-news'), allowEmpty: true, mode: 'incremental' },
];

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function buildKnownPostIds(existing) {
  const known = new Set();
  for (const d of existing) {
    if (d.meta && d.meta.post_id) known.add(String(d.meta.post_id));
    const u = typeof d.url === 'string' ? d.url : '';
    const m = u.match(/article\/(\d+)/);
    if (m) known.add(m[1]);
  }
  return known;
}

function parseArgs(argv = process.argv.slice(2)) {
  const opts = {
    dryRun: false,
    skipBuild: false,
    only: null,
    pages: 2,
    delayMs: 1800,
  };
  for (const a of argv) {
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--skip-build') opts.skipBuild = true;
    else if (a.startsWith('--only=')) {
      const list = a.slice(7).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
      opts.only = list;
    } else if (a.startsWith('--pages=')) {
      const n = Number(a.slice(8));
      if (!Number.isInteger(n) || n < 1 || n > 10) {
        throw new Error(`--pages 参数无效：${a}（需为 1~10 的整数）`);
      }
      opts.pages = n;
    } else if (a.startsWith('--delay=')) {
      const n = Number(a.slice(8));
      if (!Number.isFinite(n) || n < 0 || n > 30000) {
        throw new Error(`--delay 参数无效：${a}（需为 0~30000 的毫秒数）`);
      }
      opts.delayMs = Math.round(n);
    }
  }
  if (opts.only) {
    const valid = new Set(NEWS_COLLECTORS.map((c) => c.game));
    const invalid = opts.only.filter((g) => !valid.has(g));
    if (!opts.only.length || invalid.length) {
      throw new Error(`--only 参数无效：${invalid.join(', ')}（可选：${[...valid].join(', ')}）`);
    }
  }
  return opts;
}

function normalizeNewsDoc(d) {
  if (d && d.meta && d.meta.fetchError) return null;
  const copy = { ...d, meta: { ...(d.meta || {}) } };
  const title = (copy.title || '').trim();
  const body = (copy.body || '').trim();
  if (copy.source === 'official_news' && title && (!body || body === title)) {
    copy.body = `【官方图文/视频资讯】${title}\n（原帖为官方长图或视频动态，请点击右上角「来源」查看完整媒体内容。）`;
    copy.meta.bodyAvailable = false;
  }
  return copy;
}

async function main() {
  const { dryRun, skipBuild, only, pages, delayMs } = parseArgs();

  if (!fs.existsSync(DOC_PATH)) {
    console.error('找不到 data/processed/documents.json');
    process.exit(1);
  }
  const existing = JSON.parse(fs.readFileSync(DOC_PATH, 'utf8'));
  const knownPostIds = buildKnownPostIds(existing);
  const collectors = only
    ? NEWS_COLLECTORS.filter((c) => only.includes(c.game))
    : NEWS_COLLECTORS;
  console.log(
    `[refresh-news] 载入现有文档 ${existing.length} 篇（knownPostIds=${knownPostIds.size}, games=${collectors.map((c) => c.game).join(',')}, pages=${pages}, delayMs=${delayMs}, dryRun=${dryRun}）`
  );

  const incoming = [];
  const results = [];
  const failures = [];
  let riskTripped = false;

  for (let idx = 0; idx < collectors.length; idx++) {
    const c = collectors[idx];
    if (riskTripped) {
      const msg = '已跳过（前置采集器触发 retcode=1034 风控熔断）';
      console.log(`↷ ${c.key} (${c.game}) ... ${msg}`);
      results.push({ key: c.key, game: c.game, count: 0, error: msg, skipped: true, ms: 0 });
      continue;
    }

    process.stdout.write(`▶ ${c.key} (${c.game}) ... `);
    const startedAt = Date.now();
    let docs = [];
    let error = null;
    try {
      docs = await (c.mode === 'gi-extra'
        ? c.mod.collect({ existingDocs: existing, games: ['gi'], pages, delayMs })
        : c.mod.collect({ pages, concurrency: 1, delayMs, knownPostIds }));
      if (!Array.isArray(docs)) docs = [];
    } catch (e) {
      error = e.message || String(e);
      if ((e && e.code === 'MIYOUSHE_1034') || /retcode=1034/.test(error)) {
        riskTripped = true;
      }
      console.log(`失败: ${error}`);
    }
    const normalized = docs.map(normalizeNewsDoc).filter(Boolean);
    if (!error && docs.length && !normalized.length) error = '所有新文档的详情均获取失败';
    incoming.push(...normalized);
    for (const d of normalized) {
      if (d.meta?.post_id) knownPostIds.add(String(d.meta.post_id));
    }
    results.push({ key: c.key, game: c.game, count: normalized.length, error, ms: Date.now() - startedAt });
    if (!error) console.log(`${normalized.length} 篇 (${Date.now() - startedAt}ms)`);

    if (error) {
      failures.push(`${c.key}: 采集异常 — ${error}`);
    } else if (!c.allowEmpty && normalized.length === 0) {
      failures.push(`${c.key}: 本次返回 0 篇`);
    }

    if (!riskTripped && idx + 1 < collectors.length && delayMs > 0) {
      await sleep(Math.max(2500, delayMs));
    }
  }

  for (const d of incoming) {
    if (!d.id) failures.push('采集输出存在缺失 id 的文档');
    if (!(d.game in GAMES)) failures.push(`game 非法: ${d.id} -> ${d.game}`);
    if (!(d.source in SOURCES)) failures.push(`source 非法: ${d.id} -> ${d.source}`);
    if (!(d.content_type in CONTENT_TYPES)) failures.push(`content_type 非法: ${d.id} -> ${d.content_type}`);
    if (!d.body || !String(d.body).trim()) failures.push(`空正文文档: ${d.id}`);
  }

  const byId = new Map(existing.map((d) => [d.id, d]));
  let added = 0;
  let updated = 0;
  for (const rawDoc of incoming) {
    const prev = byId.get(rawDoc.id);
    if (!prev) {
      byId.set(rawDoc.id, rawDoc);
      added++;
      continue;
    }
    // 保留已有更完整正文与既有消歧后缀标题
    const merged = { ...rawDoc };
    if (prev.meta && prev.meta.bodyAvailable === true && merged.meta && merged.meta.bodyAvailable === false && (prev.body || '').length > 60) {
      merged.body = prev.body;
      merged.meta.bodyAvailable = true;
    }
    if (prev.title && merged.title && prev.title.startsWith(merged.title + '（')) {
      merged.title = prev.title;
    }
    byId.set(rawDoc.id, merged);
    updated++;
  }

  // 防同游戏重名碰撞：仅当新增文档与库中其他 id 撞名时补区分后缀
  const titleOwner = new Map();
  for (const d of byId.values()) {
    const k = `${d.game}\0${d.title}`;
    if (!titleOwner.has(k)) titleOwner.set(k, d.id);
    else if (titleOwner.get(k) !== d.id) {
      const pid = d.meta && d.meta.post_id ? String(d.meta.post_id) : d.id.split(':').pop();
      d.title = `${d.title}（${pid}）`;
    }
  }

  const all = [...byId.values()].filter(isRetained);

  console.log('\n========== 资讯刷新汇总 ==========');
  for (const r of results) {
    const mark = r.skipped ? '↷' : (r.error ? '✗' : '✓');
    console.log(`  ${mark} ${r.key} (${r.game}): ${r.count} 篇 (${r.ms}ms)${r.error ? ' — ' + r.error : ''}`);
  }
  console.log(`新增 ${added} 篇，刷新 ${updated} 篇，合并总计 ${all.length} 篇`);

  if (failures.length) {
    console.error('\n✗ 门禁未通过，未写盘：');
    for (const f of failures) console.error('  - ' + f);
    if (riskTripped) {
      console.error('  [风控提示] 已在首次 retcode=1034 时立即熔断，请勿短时间重试；建议等待 15~30 分钟以上后，用 --only=gi --dry-run 单游戏试探。');
    }
    process.exit(1);
  }

  if (dryRun) {
    console.log('\n[DRY RUN] 门禁通过，未写入 documents.json 或重建索引。');
    return;
  }

  const procDir = path.dirname(DOC_PATH);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(procDir, `documents.pre-refresh-${stamp}.json`);
  fs.copyFileSync(DOC_PATH, backup);
  const backups = fs.readdirSync(procDir)
    .filter((f) => /^documents\.pre-refresh-.*\.json$/.test(f))
    .sort()
    .reverse();
  for (const old of backups.slice(3)) {
    try { fs.unlinkSync(path.join(procDir, old)); } catch (_) {}
  }

  const tmp = DOC_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(all, null, 2), 'utf8');
  fs.renameSync(tmp, DOC_PATH);
  console.log(`✅ 已原子写回 ${DOC_PATH}（备份：${path.basename(backup)}）`);

  if (skipBuild) {
    console.log('[--skip-build] 已跳过重建索引与 strict 回归。');
    return;
  }

  console.log('\n▶ 运行 npm run build-index ...');
  execFileSync(process.execPath, [path.join(ROOT, 'src', 'build-index.js')], { cwd: ROOT, stdio: 'inherit' });

  console.log('\n▶ 运行 node tests/regression.js --strict ...');
  execFileSync(process.execPath, [path.join(ROOT, 'tests', 'regression.js'), '--strict'], { cwd: ROOT, stdio: 'inherit' });
}

if (require.main === module) {
  main().catch((e) => {
    console.error('FATAL:', e.message || e);
    process.exit(1);
  });
}

module.exports = { parseArgs, normalizeNewsDoc, buildKnownPostIds };
