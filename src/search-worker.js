'use strict';

/*
 * 后台索引线程。
 *
 * MiniSearch 反序列化 34M 倒排索引约需 8s，原先在主线程同步执行，会让冷启动期间
 * 所有 HTTP 请求排队等待。现在把这一步放进独立线程：主线程读完轻量产物即可监听端口，
 * 提供首页 / 统计 / 详情；本线程就绪后通过消息接收检索请求，返回与原先完全一致的结果。
 *
 * 检索算法、字段与权重仍全部来自 src/search.js，本文件不做任何检索逻辑。
 */

const fs = require('fs');
const { parentPort, workerData } = require('worker_threads');
const { createSearcher } = require('./search');

let searcher = null;
let startupError = null;

try {
  const t0 = Date.now();
  const mini = JSON.parse(fs.readFileSync(workerData.miniPath, 'utf8'));
  const docs = JSON.parse(fs.readFileSync(workerData.docsPath, 'utf8')).docs;
  const fullDocs = workerData.documentsPath
    ? JSON.parse(fs.readFileSync(workerData.documentsPath, 'utf8'))
    : null;
  searcher = createSearcher({ mini, docs, fullDocs });
  parentPort.postMessage({ type: 'ready', ms: Date.now() - t0 });
} catch (e) {
  startupError = e.message;
  parentPort.postMessage({ type: 'failed', error: startupError });
}

parentPort.on('message', (m) => {
  if (!m || m.type !== 'search') return;
  if (!searcher) {
    parentPort.postMessage({ type: 'result', id: m.id, out: { error: startupError || '索引未就绪' } });
    return;
  }
  try {
    parentPort.postMessage({ type: 'result', id: m.id, out: searcher.search(m.q, m.opts) });
  } catch (e) {
    parentPort.postMessage({ type: 'result', id: m.id, out: { error: e.message } });
  }
});
