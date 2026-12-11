'use strict';

// 保留采集原件。索引、详情和导出共用同一套展示文本与官方帖子身份。
function catalogDocuments(records) {
  const documents = [];
  const byPost = new Map();
  for (const source of records) {
    let doc = source;
    const title = source.title?.replace(/(· 「)#{1,6}\s+/g, '$1');
    const body = source.body?.replace(/\{ABYSSWAR#\d+\}/g, '〔人数未提供〕');
    if (title !== source.title || body !== source.body) doc = { ...source, title, body };

    const postId = doc.source === 'official_news' && doc.meta?.post_id;
    if (!postId) {
      documents.push(doc);
      continue;
    }
    const key = doc.game + ':' + postId;
    if (!byPost.has(key)) {
      byPost.set(key, documents.length);
      documents.push(doc);
      continue;
    }
    const index = byPost.get(key);
    const prev = documents[index];
    const usable = d => d.meta?.bodyAvailable !== false && !d.meta?.fetchError && d.body && d.body !== d.name;
    const quality = d => usable(d) ? d.body.length : 0;
    const best = quality(doc) > quality(prev) ? doc : prev;
    const id = doc.id === doc.game + ':officialnews:' + postId ? doc.id : prev.id;
    const ids = new Set([prev.id, ...(prev.alternateIds || []), doc.id]);
    ids.delete(id);
    documents[index] = { ...best, id, title: best.name || best.title, alternateIds: [...ids] };
  }
  return documents;
}

module.exports = { catalogDocuments };
