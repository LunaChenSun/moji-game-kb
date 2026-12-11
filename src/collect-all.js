'use strict';

/*
 * 统一合并入口（取代散落的 pipeline / zzz-merge / merge-supplement / merge-official-extra 直接写盘）
 *
 * 流程：读 registry → 载入 existing documents.json → 跑目标游戏的 collect() →
 *       按 id 去重（incoming 优先，保留未被刷新的现有文档）→ isRetained 过滤 → 备份 + 原子写回。
 *
 * 用法：
 *   node src/collect-all.js                 # 默认 --game=all，跑全部游戏的全部采集器
 *   node src/collect-all.js --game=zzz      # 只跑绝区零（含跨游戏采集器），增量并入
 *   node src/collect-all.js --game=ww       # 阶段二：只跑鸣潮采集器，并入现有库
 *   node src/collect-all.js --game=all --dry-run   # 只采集不写盘（验证采集器/配置）
 *
 * 安全性：写盘前先备份 existing；用临时文件 + rename 原子替换，绝不会写出半截文件或丢失数据。
 */

const fs = require('fs');
const path = require('path');
const { isRetained, CONTENT_TYPES, GAMES, SOURCES } = require('./schema');
const registry = require('./collectors/registry');

const ROOT = path.join(__dirname, '..');
const DOC_PATH = path.join(ROOT, 'data', 'processed', 'documents.json');
const REPORT_PATH = path.join(ROOT, 'data', 'processed', 'collect-report.json');
const DROP_RATIO = 0.5;
// 增量型采集器：只补新增内容，无新内容时返回 0 篇属正常，不判失败（异常仍判失败）
const ALLOW_EMPTY = new Set(['officialextra']);
for (const list of Object.values(registry)) {
  for (const c of list) {
    if (c.incremental) ALLOW_EMPTY.add(c.key);
  }
}

function parseArgs() {
  const o = { game: 'all', dryRun: false };
  for (const a of process.argv.slice(2)) {
    if (a === '--dry-run') o.dryRun = true;
    else if (a.startsWith('--game=')) o.game = a.slice(7);
  }
  return o;
}

async function main() {
  const { game, dryRun } = parseArgs();

  if (!fs.existsSync(DOC_PATH)) {
    console.error('找不到 documents.json，请先运行过任意采集流程');
    process.exit(1);
  }
  const existing = JSON.parse(fs.readFileSync(DOC_PATH, 'utf8'));
  console.log(`载入现有文档 ${existing.length} 篇`);

  const target = game === 'all' ? Object.keys(registry) : [game];
  for (const g of target) {
    if (!registry[g]) { console.error('未知游戏：', g, '可选：', Object.keys(registry).join(', ')); process.exit(1); }
  }

  // 收集要运行的采集器：非 crossGame 仅当目标含其所属游戏；crossGame 总是纳入；按模块去重
  const seen = new Set();
  const toRun = [];
  for (const [g, list] of Object.entries(registry)) {
    for (const c of list) {
      if (!c.crossGame && !target.includes(g)) continue;
      if (seen.has(c.mod)) continue;
      seen.add(c.mod);
      toRun.push({ ...c, game: g });
    }
  }
  console.log(`将运行 ${toRun.length} 个采集器：${toRun.map((c) => c.key).join(', ')}`);

  const incoming = [];
  const byCollector = [];
  const sourceResults = [];
  for (const c of toRun) {
    process.stdout.write(`▶ ${c.key} ... `);
    let docs = [];
    let error = null;
    const startedAt = Date.now();
    try {
      docs = await c.mod.collect(existing);
      const usable = docs.filter((d) => !d.meta?.fetchError);
      if (docs.length && !usable.length) throw new Error('所有文档的详情均获取失败');
      docs = usable;
    } catch (e) {
      docs = [];
      error = e.message;
      console.log(`失败: ${e.message}`);
    }
    console.log(`${docs.length} 篇`);
    incoming.push(...docs);
    byCollector.push({ key: c.key, docs });
    sourceResults.push({
      key: c.key, game: c.game, count: docs.length,
      error, durationMs: Date.now() - startedAt,
    });
  }

  // 合并：按 id 去重（incoming 优先覆盖同 id，其余保留 existing，永不删除已有文档）
  const byId = new Map();
  for (const d of existing) byId.set(d.id, d);
  let added = 0, updated = 0;
  for (const d of incoming) {
    const prev = byId.get(d.id);
    if (prev && d.source === 'official_news' && d.meta?.bodyAvailable === false
        && prev.meta?.bodyAvailable !== false && prev.body && prev.body !== prev.title) continue;
    if (!byId.has(d.id)) { byId.set(d.id, d); added++; }
    else { byId.set(d.id, d); updated++; }
  }
  let all = [...byId.values()];
  const beforeFilter = all.length;
  all = all.filter(isRetained);
  const dropped = beforeFilter - all.length;

  const byGame = {};
  const byType = {};
  for (const d of all) {
    byGame[d.game] = (byGame[d.game] || 0) + 1;
    byType[d.content_type] = (byType[d.content_type] || 0) + 1;
  }

  console.log('\n========== 合并结果 ==========');
  console.log(`本次新增 ${added} 篇（刷新 ${updated} 篇，来自 ${toRun.length} 个采集器，incoming 共 ${incoming.length}）`);
  console.log(`过滤社区噪声 ${dropped} 篇`);
  console.log(`总计 ${all.length} 篇`);
  console.log('按游戏:', JSON.stringify(byGame));
  console.log('按类型:', JSON.stringify(byType, (k, v) => (CONTENT_TYPES[k] ? `${CONTENT_TYPES[k]}(${v})` : v)));

  const previous = (() => {
    try { return JSON.parse(fs.readFileSync(REPORT_PATH, 'utf8')); }
    catch (_) { return null; }
  })();
  const baseline = {};
  if (previous && previous.sourceBaselines && typeof previous.sourceBaselines === 'object') {
    for (const [k, cnt] of Object.entries(previous.sourceBaselines)) {
      if (k && Number.isFinite(cnt) && cnt > 0) baseline[k] = cnt;
    }
  }
  if (previous && previous.publishable !== false && Array.isArray(previous.sources)) {
    for (const s of previous.sources) {
      if (!Object.hasOwn(baseline, s.key) && s.ok !== false && !s.error && Number.isFinite(s.count) && s.count > 0) baseline[s.key] = s.count;
    }
  }

  const failures = [];
  const warnings = [];

  // 落盘前校验采集输出：未知枚举 / 缺失或重复 id 判硬失败。
  // 存量已有 97 篇空 body（全部集中在 artifact_story / material / book / other 等结构化类型），
  // 故新增文档空 body 只作带清单的告警，不阻断发布，避免存量与增量资讯被误杀。
  const existingIds = new Set(existing.map((d) => d.id));
  const incomingIds = new Set();
  const emptyBodyIds = [];
  for (const { key, docs } of byCollector) {
    for (const d of docs) {
      const id = d.id;
      if (!id) failures.push(`${key}: 采集输出存在无 id 的文档`);
      else if (incomingIds.has(id)) failures.push(`${key}: 采集输出 id 重复：${id}`);
      else incomingIds.add(id);
      if (!(d.game in GAMES)) failures.push(`${key}: game 非法：${id} → ${d.game}`);
      if (!(d.source in SOURCES)) failures.push(`${key}: source 非法：${id} → ${d.source}`);
      if (!(d.content_type in CONTENT_TYPES)) failures.push(`${key}: content_type 非法：${id} → ${d.content_type}`);
      if (!existingIds.has(id) && (!d.body || !String(d.body).trim())) emptyBodyIds.push(id);
    }
  }
  if (emptyBodyIds.length) {
    warnings.push(
      `新增文档中 ${emptyBodyIds.length} 篇 body 为空：${emptyBodyIds.slice(0, 5).join(', ')}${emptyBodyIds.length > 5 ? ' …' : ''}`
    );
  }

  for (const s of sourceResults) {
    if (s.error) { failures.push(`${s.key}: 采集异常 — ${s.error}`); continue; }
    if (s.count === 0) {
      if (!ALLOW_EMPTY.has(s.key)) failures.push(`${s.key}: 本次 0 篇（上游不可达 / 空结果）`);
      continue;
    }
    const prev = baseline[s.key];
    if (!ALLOW_EMPTY.has(s.key) && Number.isFinite(prev) && s.count < prev * DROP_RATIO) {
      failures.push(`${s.key}: ${s.count} 篇，较上期 ${prev} 篇下降超过 50%`);
    }
  }
  const declaredGames = Object.keys(GAMES);
  const gamesWithData = Object.keys(byGame);
  const missingGames = declaredGames.filter((g) => !gamesWithData.includes(g));
  if (missingGames.length) {
    warnings.push(`声明的游戏在库中无数据：${missingGames.join(', ')}（暂不接入应从声明中停用）`);
  }
  for (const s of sourceResults) s.ok = !failures.some((f) => f.startsWith(s.key + ':'));

  const nextBaselines = { ...baseline };
  for (const s of sourceResults) {
    if (!failures.length && s.ok && Number.isFinite(s.count) && s.count > 0) nextBaselines[s.key] = s.count;
  }

  const publishable = failures.length === 0;
  const report = {
    generatedAt: new Date().toISOString(),
    game, dryRun,
    existingDocs: existing.length,
    candidateDocs: all.length,
    incoming: incoming.length,
    added, updated, dropped,
    byGame, declaredGames, gamesWithData,
    baselineMode: previous ? 'previous-report' : 'first-run',
    allowEmpty: [...ALLOW_EMPTY],
    sourceBaselines: nextBaselines,
    sources: sourceResults,
    failures, warnings,
    publishable,
    written: false,
  };

  console.log('\n========== 采集门禁 ==========');
  for (const s of sourceResults) {
    console.log(`  ${s.ok ? '✓' : '✗'} ${s.key} (${s.game}) ${s.count} 篇${s.error ? ' — ' + s.error : ''}`);
  }
  for (const w of warnings) console.log(`  ! 警告：${w}`);
  if (failures.length) {
    console.log(`✗ 失败 ${failures.length} 项：`);
    for (const f of failures) console.log('   - ' + f);
    console.log('[publishable=false] 不写盘、不发布，退出码置 1');
  } else {
    console.log('[publishable=true] 全部采集器正常，可继续重建索引与发布');
  }
  if (!publishable) process.exitCode = 1;

  if (dryRun) {
    console.log('\n=== DRY RUN：未写文件（existing 保持不变）===');
    return;
  }

  function writeReport() {
    const reportTmp = REPORT_PATH + '.tmp';
    fs.writeFileSync(reportTmp, JSON.stringify(report, null, 2), 'utf8');
    fs.renameSync(reportTmp, REPORT_PATH);
    console.log('采集报告 →', REPORT_PATH);
  }

  if (!publishable) {
    writeReport();
    console.log('本次未通过门禁：documents.json 保持不变（避免半批数据与检索索引不一致）');
    return;
  }

  // 备份 + 原子写
  const procDir = path.dirname(DOC_PATH);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(procDir, `documents.pre-collectall-${stamp}.json`);
  fs.copyFileSync(DOC_PATH, backup);
  console.log('已备份 →', backup);

  const backups = fs.readdirSync(procDir)
    .filter((f) => /^documents\.pre-collectall-.*\.json$/.test(f))
    .sort()
    .reverse();
  for (const old of backups.slice(3)) {
    try { fs.unlinkSync(path.join(procDir, old)); } catch (_) {}
  }

  const tmp = DOC_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(all, null, 2), 'utf8');
  fs.renameSync(tmp, DOC_PATH);
  console.log(`✅ 已原子写回 ${DOC_PATH}`);

  report.written = true;
  writeReport();

  console.log('\n下一步：node src/build-index.js  重建检索索引（含相关联想）');
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
