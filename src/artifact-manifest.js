'use strict';

/*
 * 产物清单：一次构建对应一份带标识的产物集合。
 *
 * documents.json / docs.json / mini.json / related.json 分别由不同阶段写出，此前无版本契约，
 * 可能出现「新全文 + 旧索引」或「索引有、联想没有」的组合。现在构建完成后生成
 * manifest.json，记录各产物的字节数与 sha256、文档数、检索契约指纹、联想覆盖；
 * 服务启动期逐项校验，不一致则拒绝启动并指出差异。
 * docs.json 与 mini.json 是拆分后的产物（v2）：前者轻量供主线程秒级启动，
 * 后者是倒排索引、由后台线程异步加载，校验时只比对其字节数与哈希、不解析全文。
 *
 * 向后兼容：manifest 不存在时返回 status='unversioned'（仅警告，不拒绝启动），
 * 避免旧产物在部署新服务时直接起不来。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { fingerprint } = require('./search-contract');
const { catalogDocuments } = require('./catalog');

const ROOT = path.join(__dirname, '..');
const P = {
  documents: path.join(ROOT, 'data', 'processed', 'documents.json'),
  docs: path.join(ROOT, 'kbindex', 'docs.json'),
  mini: path.join(ROOT, 'kbindex', 'mini.json'),
  related: path.join(ROOT, 'kbindex', 'related.json'),
  manifest: path.join(ROOT, 'kbindex', 'manifest.json'),
};

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function statFromBuf(p, buf) {
  return {
    file: path.relative(ROOT, p).split(path.sep).join('/'),
    bytes: buf.length,
    sha256: sha256(buf),
  };
}

function statOf(p) {
  return statFromBuf(p, fs.readFileSync(p));
}

function readJSON(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

/** 构建完成后调用：各产物此时都已落盘，取各自指纹生成清单。 */
function createManifest({ relatedReused = false } = {}) {
  const builtAt = new Date().toISOString();
  const docBuf = fs.readFileSync(P.documents);
  const docsBuf = fs.readFileSync(P.docs);
  const relBuf = fs.readFileSync(P.related);
  const documents = statFromBuf(P.documents, docBuf);
  const docs = statFromBuf(P.docs, docsBuf);
  const mini = statOf(P.mini);
  const related = statFromBuf(P.related, relBuf);
  const fullDocs = catalogDocuments(JSON.parse(docBuf.toString('utf8')));
  const docsCount = fullDocs.length;
  const lite = JSON.parse(docsBuf.toString('utf8'));
  const rel = JSON.parse(relBuf.toString('utf8'));
  let mapped = 0;
  for (const d of fullDocs) {
    if (Object.prototype.hasOwnProperty.call(rel, d.id)) mapped++;
  }
  const buildId = builtAt.replace(/[-:.TZ]/g, '').slice(0, 14) + '-' + mini.sha256.slice(0, 8);

  return {
    version: 2,
    buildId,
    builtAt,
    docCount: docsCount,
    contractFingerprint: fingerprint(),
    artifacts: { documents, docs, mini, related },
    indexCount: lite.count,
    related: {
      reused: !!relatedReused,
      mapped,
      missing: Math.max(0, docsCount - mapped),
    },
  };
}

function writeManifest(m) {
  const tmp = P.manifest + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(m, null, 2), 'utf8');
  fs.renameSync(tmp, P.manifest);
  return P.manifest;
}

/**
 * 启动期 / 发布门禁校验。
 * @param {{ returnParsed?: boolean }} [opts]
 * @returns {{status:'ok'|'unversioned'|'failed', issues:string[], warnings:string[], manifest:object|null, buildId:string, docCount:number|null, parsed?:object}}
 */
function verify({ returnParsed = false } = {}) {
  const out = {
    status: 'ok', issues: [], warnings: [],
    manifest: null, buildId: 'unversioned', docCount: null,
  };

  if (!fs.existsSync(P.manifest)) {
    out.status = 'unversioned';
    out.warnings.push('manifest.json 不存在：以无版本模式运行，建议重建索引生成产物清单');
    return out;
  }

  let m;
  try {
    m = JSON.parse(fs.readFileSync(P.manifest, 'utf8'));
  } catch (e) {
    out.status = 'failed';
    out.issues.push('manifest.json 无法解析：' + e.message);
    return out;
  }
  out.manifest = m;
  out.buildId = m.buildId || 'unknown';
  out.docCount = m.docCount;

  if (m.version !== 2) {
    out.status = 'failed';
    out.issues.push(`产物清单版本 ${m.version ?? '未知'} 不是当前的 2（拆分产物结构）：请重建索引`);
    return out;
  }

  const bufs = {};
  for (const key of ['documents', 'docs', 'mini', 'related']) {
    const want = m.artifacts && m.artifacts[key];
    if (!want) { out.issues.push(`manifest 缺少 ${key} 条目`); continue; }
    if (!fs.existsSync(P[key])) { out.issues.push(`产物缺失：${want.file}`); continue; }
    const buf = fs.readFileSync(P[key]);
    if (key !== 'mini') bufs[key] = buf;
    const got = statFromBuf(P[key], buf);
    if (got.bytes !== want.bytes || got.sha256 !== want.sha256) {
      out.issues.push(
        `产物已被改动：${key}（${want.file}）清单 ${want.sha256.slice(0, 12)}… / 实际 ${got.sha256.slice(0, 12)}…`
      );
    }
  }

  if (m.contractFingerprint !== fingerprint()) {
    out.issues.push('检索契约（字段 / 权重）与构建时不同：请重建索引');
  }

  let fullDocs = null;
  let liteData = null;
  let relatedData = null;

  if (bufs.documents) {
    try {
      fullDocs = catalogDocuments(JSON.parse(bufs.documents.toString('utf8')));
      if (fullDocs.length !== m.docCount) {
        out.issues.push(`documents 篇数 ${fullDocs.length} 与清单 docCount ${m.docCount} 不一致`);
      }
    } catch (e) {
      out.issues.push('documents.json 无法解析：' + e.message);
    }
  }

  if (bufs.docs) {
    try {
      liteData = JSON.parse(bufs.docs.toString('utf8'));
      const n = Array.isArray(liteData.docs) ? liteData.docs.length : -1;
      if (liteData.count !== m.docCount || n !== m.docCount) {
        out.issues.push(`docs 篇数（count=${liteData.count}, docs=${n}）与清单 docCount ${m.docCount} 不一致`);
      }
      if (m.indexCount !== m.docCount) {
        out.issues.push(`清单 indexCount ${m.indexCount} 与 docCount ${m.docCount} 不一致`);
      }
    } catch (e) {
      out.issues.push('docs.json 无法解析：' + e.message);
    }
  }

  if (returnParsed && bufs.related) {
    try {
      relatedData = JSON.parse(bufs.related.toString('utf8'));
    } catch (e) {
      out.issues.push('related.json 无法解析：' + e.message);
    }
  }

  if (m.related && m.related.missing > 0) {
    out.warnings.push(`联想映射缺失 ${m.related.missing} 篇：这些文档的相关文献降级为空`);
  }

  out.status = out.issues.length ? 'failed' : 'ok';
  if (returnParsed && out.status === 'ok') {
    out.parsed = { fullDocs, liteData, related: relatedData };
  }
  return out;
}

module.exports = { P, createManifest, writeManifest, verify, sha256 };
