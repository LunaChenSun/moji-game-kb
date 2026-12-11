'use strict';

/*
 * 语料快照打包 / 恢复工具（代码与数据分离方案，面向持续数据更新与 GitHub Releases 分发）
 *
 * 用法：
 *   node src/data-snapshot.js status                         # 查看本地语料与索引状态
 *   node src/data-snapshot.js pack [--out=dist-data]         # 将 documents.json 压缩打包为 .json.gz + .sha256 + .meta.json
 *   node src/data-snapshot.js unpack <file.json.gz> [--build]# 校验并原子恢复到 data/processed/documents.json（可选重建索引）
 *
 * 设计目的：
 *   1. Git 仓库仅存代码（< 3 MB），不把 40 MB+ 的 documents.json 与派生 kbindex/ 塞进 Git 历史；
 *   2. 每次持续增量更新并通过 deploy:check 后，用 pack 生成 ~8-11 MB 压缩包，上传至 GitHub Releases 或私有网盘；
 *   3. 跨设备或新环境 clone 后，用 unpack --build 一条命令还原完整可检索库。
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { GAMES } = require('./schema');

const ROOT = path.join(__dirname, '..');
const PROC_DIR = path.join(ROOT, 'data', 'processed');
const DOC_PATH = path.join(PROC_DIR, 'documents.json');
const MANIFEST_PATH = path.join(ROOT, 'kbindex', 'manifest.json');
const DEFAULT_OUT_DIR = path.join(ROOT, 'dist-data');

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function formatMB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function validateDocumentsArray(docs) {
  if (!Array.isArray(docs) || docs.length === 0) {
    throw new Error('文档数据必须为非空 JSON 数组');
  }
  const byGame = {};
  for (let i = 0; i < docs.length; i++) {
    const d = docs[i];
    if (!d || typeof d !== 'object' || !d.id || !d.game || !d.title) {
      throw new Error(`第 ${i} 条文档缺少必填字段 (id/game/title)`);
    }
    if (!(d.game in GAMES)) {
      throw new Error(`第 ${i} 条文档 game 非法: ${d.game}`);
    }
    byGame[d.game] = (byGame[d.game] || 0) + 1;
  }
  return byGame;
}

function cmdStatus() {
  console.log('=== 墨籍本地数据与索引状态 ===');
  if (fs.existsSync(DOC_PATH)) {
    const st = fs.statSync(DOC_PATH);
    let count = '?';
    try {
      const arr = JSON.parse(fs.readFileSync(DOC_PATH, 'utf8'));
      count = Array.isArray(arr) ? arr.length : 'invalid';
    } catch (_) {}
    console.log(`documents.json : 存在（${count} 条，${formatMB(st.size)}）`);
  } else {
    console.log('documents.json : 不存在（请运行 npm run data:unpack 或按 DATA_UPDATE_GUIDE.md 采集）');
  }

  if (fs.existsSync(MANIFEST_PATH)) {
    try {
      const m = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
      console.log(`kbindex        : buildId=${m.buildId}, docCount=${m.docCount}, builtAt=${m.builtAt}`);
    } catch (e) {
      console.log(`kbindex        : manifest 读取失败 (${e.message})`);
    }
  } else {
    console.log('kbindex        : 未构建（请运行 npm run build-index）');
  }

  if (fs.existsSync(DEFAULT_OUT_DIR)) {
    const snaps = fs.readdirSync(DEFAULT_OUT_DIR).filter((f) => f.endsWith('.json.gz')).sort().reverse();
    console.log(`dist-data 快照 : ${snaps.length} 份${snaps.length ? '（最新：' + snaps[0] + '）' : ''}`);
  } else {
    console.log('dist-data 快照 : 0 份');
  }
}

function cmdPack(args) {
  let outDir = DEFAULT_OUT_DIR;
  for (const a of args) {
    if (a.startsWith('--out=')) outDir = path.resolve(a.slice(6));
  }
  if (!fs.existsSync(DOC_PATH)) {
    throw new Error(`找不到 ${DOC_PATH}，无法打包`);
  }

  const rawBuf = fs.readFileSync(DOC_PATH);
  const docs = JSON.parse(rawBuf.toString('utf8'));
  const byGame = validateDocumentsArray(docs);

  fs.mkdirSync(outDir, { recursive: true });
  const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const baseName = `moji-corpus-${dateTag}-${docs.length}`;
  const gzName = `${baseName}.json.gz`;
  const gzPath = path.join(outDir, gzName);
  const shaPath = path.join(outDir, `${baseName}.sha256`);
  const metaPath = path.join(outDir, `${baseName}.meta.json`);

  const gzBuf = zlib.gzipSync(rawBuf, { level: 9 });
  const gzSha = sha256Buffer(gzBuf);
  const rawSha = sha256Buffer(rawBuf);

  fs.writeFileSync(gzPath, gzBuf);
  fs.writeFileSync(shaPath, `${gzSha}  ${gzName}\n`, 'utf8');

  const meta = {
    generatedAt: new Date().toISOString(),
    file: gzName,
    docCount: docs.length,
    byGame,
    rawBytes: rawBuf.length,
    gzipBytes: gzBuf.length,
    compressionRatio: Number(((1 - gzBuf.length / rawBuf.length) * 100).toFixed(1)),
    rawSha256: rawSha,
    gzipSha256: gzSha,
  };
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');

  console.log(`✅ 快照打包完成：${gzPath}`);
  console.log(`   原始大小：${formatMB(rawBuf.length)} → 压缩后：${formatMB(gzBuf.length)}（节省 ${meta.compressionRatio}%）`);
  console.log(`   文档总数：${docs.length} 篇，分布：${JSON.stringify(byGame)}`);
  console.log(`   SHA-256 ：${gzSha}`);
  console.log(`   校验文件：${shaPath}`);
  console.log(`   清单文件：${metaPath}`);
}

function cmdUnpack(args) {
  const buildAfter = args.includes('--build');
  const targetArg = args.find((a) => !a.startsWith('--'));
  if (!targetArg) {
    throw new Error('请指定快照文件路径，例如：npm run data:unpack -- dist-data/moji-corpus-xxxx.json.gz --build');
  }
  const inputPath = path.resolve(targetArg);
  if (!fs.existsSync(inputPath)) {
    throw new Error(`找不到快照文件：${inputPath}`);
  }

  const inputBuf = fs.readFileSync(inputPath);
  // 若同目录存在对应 .sha256 文件，优先校验完整性
  const shaCandidate = inputPath.replace(/\.json\.gz$/i, '.sha256');
  if (shaCandidate !== inputPath && fs.existsSync(shaCandidate)) {
    const expected = fs.readFileSync(shaCandidate, 'utf8').trim().split(/\s+/)[0];
    const actual = sha256Buffer(inputBuf);
    if (!expected || expected.toLowerCase() !== actual.toLowerCase()) {
      throw new Error(`SHA-256 校验失败！期望=${expected} 实际=${actual}`);
    }
    console.log(`✓ SHA-256 校验通过 (${actual.slice(0, 12)}…)`);
  }

  let jsonBuf;
  if (inputPath.toLowerCase().endsWith('.gz')) {
    jsonBuf = zlib.gunzipSync(inputBuf);
  } else {
    jsonBuf = inputBuf;
  }

  const docs = JSON.parse(jsonBuf.toString('utf8'));
  const byGame = validateDocumentsArray(docs);

  fs.mkdirSync(PROC_DIR, { recursive: true });
  if (fs.existsSync(DOC_PATH)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backup = path.join(PROC_DIR, `documents.pre-unpack-${stamp}.json`);
    fs.copyFileSync(DOC_PATH, backup);
    console.log(`已备份现有库 → ${path.basename(backup)}`);
    const backups = fs.readdirSync(PROC_DIR)
      .filter((f) => /^documents\.pre-unpack-.*\.json$/.test(f))
      .sort()
      .reverse();
    for (const old of backups.slice(3)) {
      try { fs.unlinkSync(path.join(PROC_DIR, old)); } catch (_) {}
    }
  }

  const tmp = DOC_PATH + '.tmp';
  fs.writeFileSync(tmp, jsonBuf);
  fs.renameSync(tmp, DOC_PATH);
  console.log(`✅ 已恢复 ${docs.length} 篇文档至 ${DOC_PATH}（${formatMB(jsonBuf.length)}）`);
  console.log(`   分布：${JSON.stringify(byGame)}`);

  if (buildAfter) {
    console.log('\n▶ 运行 node src/build-index.js 重建检索索引...');
    execFileSync(process.execPath, [path.join(ROOT, 'src', 'build-index.js')], { cwd: ROOT, stdio: 'inherit' });
  } else {
    console.log('\n下一步：运行 npm run build-index 重建检索索引，再运行 npm start 启动服务。');
  }
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'pack') return cmdPack(rest);
  if (cmd === 'unpack') return cmdUnpack(rest);
  if (cmd === 'status' || !cmd) return cmdStatus();
  throw new Error(`未知子命令：${cmd}（可选：status | pack | unpack）`);
}

if (require.main === module) {
  try {
    main();
  } catch (e) {
    console.error('✗', e.message || e);
    process.exit(1);
  }
}

module.exports = { validateDocumentsArray, sha256Buffer };
