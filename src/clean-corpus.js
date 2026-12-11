'use strict';

/*
 * 语料深度清洗与补强脚本（幂等）：
 *   1. 备份 documents.json；
 *   2. 过滤 (test) / $HIDDEN 测试条目与空壳文档（genshintextcn / yatta 空书）；
 *   3. 离线刷新 gi:genshindb:*（补全 63 套圣遗物正文 + 空材料说明）；
 *   4. 离线刷新 hsr:hsrdata:*（StarRailRes 全量中文化）；
 *   5. 补全仅标题官方资讯（getPostFull，无文字的图文帖补标准提示）；
 *   6. 修正 gi:yatta:character:* 分类与 ww:wwdata:favorword:* 角色名；
 *   7. 美化裸 ID 标题（可读文本 · Book... / 过场对话 · Cs ... / 鸣潮异变生物）；
 *   8. 清洗游戏引擎标签与占位符、精确去重、同游戏重名消歧；
 *   9. 原子写回 data/processed/documents.json。
 */

const fs = require('fs');
const path = require('path');
const { cleanGameText, isDebugTitle, extractReadableSnippet, mapCsRegion } = require('./collectors/_shared');
const hsrCollector = require('./collectors/hsr-data');
const genshinDbCollector = require('./collectors/genshindb');
const { htmlToText, getPostFull } = require('./collectors/official-news');

const ROOT = path.join(__dirname, '..');
const PROC_DIR = path.join(ROOT, 'data', 'processed');
const DOC_PATH = path.join(PROC_DIR, 'documents.json');

function extractPostId(d) {
  if (d.meta && d.meta.post_id) return String(d.meta.post_id);
  const u = typeof d.url === 'string' ? d.url : '';
  const m = u.match(/article\/(\d+)/);
  return m ? m[1] : null;
}

function findDiffSnippet(doc, others, maxLen = 16) {
  const lines = String(doc.body || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^[-=—_*·•]+$/.test(l));
  const otherBodies = others.map((o) => String(o.body || ''));
  for (const l of lines) {
    const cleaned = l
      .replace(/^【[^】]{1,16}】\s*/, '')
      .replace(/^[「『《【（(\s]+/, '')
      .replace(/[」』》】）)\s]+$/, '')
      .trim();
    if (!cleaned || cleaned.length < 3) continue;
    const probe = cleaned.slice(0, 14);
    const shared = otherBodies.some((ob) => ob.includes(probe));
    if (!shared) {
      return cleaned.length > maxLen
        ? cleaned.slice(0, maxLen).replace(/[，,、：:；;]+$/, '') + '…'
        : cleaned;
    }
  }
  return extractReadableSnippet(doc.body || '', maxLen);
}

async function main() {
  const existing = JSON.parse(fs.readFileSync(DOC_PATH, 'utf8'));
  const beforeCount = existing.length;

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(PROC_DIR, `documents.pre-clean-${stamp}.json`);
  fs.copyFileSync(DOC_PATH, backup);
  console.log('已备份 →', backup);

  const backups = fs.readdirSync(PROC_DIR)
    .filter((f) => /^documents\.pre-clean-.*\.json$/.test(f))
    .sort()
    .reverse();
  for (const old of backups.slice(3)) {
    try { fs.unlinkSync(path.join(PROC_DIR, old)); } catch (_) {}
  }

  // 1) 过滤测试/隐藏文档 与 空壳文档
  let removedDebug = 0;
  let removedEmptyShell = 0;
  let docs = existing.filter((d) => {
    if (isDebugTitle(d.title)) {
      removedDebug++;
      return false;
    }
    const emptyBody = !(d.body || '').trim();
    if (emptyBody && (d.id.startsWith('gi:genshintextcn:') || d.id.startsWith('gi:yatta:book:'))) {
      removedEmptyShell++;
      return false;
    }
    return true;
  });

  // 2) 离线刷新 gi:genshindb:*（含 63 套圣遗物正文与材料兜底）
  const giDbFresh = await genshinDbCollector.collect();
  const giDbById = new Map(giDbFresh.map((d) => [d.id, d]));
  let refreshedGiDb = 0;
  docs = docs.map((d) => {
    if (giDbById.has(d.id)) {
      refreshedGiDb++;
      const fresh = giDbById.get(d.id);
      giDbById.delete(d.id);
      return fresh;
    }
    return d;
  });

  // 3) 离线刷新 hsr:hsrdata:*（StarRailRes 中英双语补全）
  const hsrFresh = hsrCollector.collect();
  const hsrById = new Map(hsrFresh.map((d) => [d.id, d]));
  let refreshedHsr = 0;
  docs = docs.map((d) => {
    if (hsrById.has(d.id)) {
      refreshedHsr++;
      const fresh = hsrById.get(d.id);
      hsrById.delete(d.id);
      return fresh;
    }
    return d;
  });
  for (const extra of hsrById.values()) docs.push(extra);

  // 4) 补全仅标题官方资讯（body === title）
  const titleOnlyNews = docs.filter(
    (d) => d.source === 'official_news' && (d.body || '').trim() === (d.title || '').trim() && extractPostId(d)
  );
  let enrichedNews = 0;
  let fallbackNews = 0;
  if (titleOnlyNews.length) {
    console.log(`补全仅标题官方资讯：${titleOnlyNews.length} 篇...`);
    let idx = 0;
    const conc = 3;
    await Promise.all(Array.from({ length: conc }, async () => {
      while (idx < titleOnlyNews.length) {
        const doc = titleOnlyNews[idx++];
        const pid = extractPostId(doc);
        let text = '';
        try {
          const post = await getPostFull(pid);
          if (post && post.content) text = htmlToText(post.content);
        } catch (_) {}
        if (text.length >= 30) {
          doc.body = text;
          doc.meta = { ...(doc.meta || {}), bodyAvailable: true };
          enrichedNews++;
        } else {
          doc.body = `【官方图文/视频资讯】${doc.title}\n（原帖为官方长图或视频动态，请点击右上角「来源」查看完整媒体内容。）`;
          doc.meta = { ...(doc.meta || {}), bodyAvailable: false };
          fallbackNews++;
        }
      }
    }));
  }

  // 5) 修正原神角色故事分类
  let fixedGiStory = 0;
  for (const d of docs) {
    if (d.id.startsWith('gi:yatta:character:') && d.content_type !== 'character_story') {
      d.content_type = 'character_story';
      const tags = new Set(d.tags || []);
      tags.add('角色故事');
      d.tags = [...tags];
      fixedGiStory++;
    }
  }

  // 6) 补全鸣潮 FavorWord 角色名
  const wwRoles = new Set(
    docs
      .filter((d) => d.game === 'ww' && d.content_type === 'character_intro')
      .map((d) => String(d.title || '').split(' · ')[0].trim())
      .filter(Boolean)
  );
  const wwVoices = docs
    .filter((d) => d.id.startsWith('ww:wwdata:favorword:'))
    .sort((a, b) => Number(a.id.split(':').pop()) - Number(b.id.split(':').pop()));
  let currentRole = '';
  let prevEnded = false;
  let fixedWwVoices = 0;
  for (const v of wwVoices) {
    const part = String(v.title || '').split(' · ').slice(-1)[0].trim();
    const m = String(v.body || '').match(/([\u4e00-\u9fff]{2,6})的(?:喜好|烦恼|想法)/);
    if (m && wwRoles.has(m[1])) currentRole = m[1];
    else if (prevEnded && /^闲趣·一$/.test(part)) currentRole = '漂泊者';
    if (currentRole) {
      const nextTitle = `${currentRole} · ${part}`;
      if (v.title !== nextTitle || v.name !== currentRole) fixedWwVoices++;
      v.title = nextTitle;
      v.name = currentRole;
      const tags = new Set(v.tags || []);
      tags.add('鸣潮');
      tags.add('角色语音');
      tags.add(currentRole);
      v.tags = [...tags];
      v.meta = { ...(v.meta || {}), roleName: currentRole };
    }
    prevEnded = /力竭·一$/.test(part);
  }

  // 7) 清洗正文与标题标签/占位符
  let cleanedBodies = 0;
  for (const d of docs) {
    const cleanTitle = cleanGameText(d.title, d.game);
    if (cleanTitle && cleanTitle !== d.title) d.title = cleanTitle;
    if (d.name) {
      const cleanName = cleanGameText(d.name, d.game);
      if (cleanName && cleanName !== d.name) d.name = cleanName;
    }
    const cleanBody = cleanGameText(d.body || '', d.game);
    if (cleanBody !== (d.body || '')) {
      d.body = cleanBody;
      cleanedBodies++;
    }
    if (d.meta && 'hasPlaceholders' in d.meta) {
      d.meta.hasPlaceholders = /\{[A-Z_0-9]+\}/.test(d.body);
    }
  }

  // 8) 美化裸 ID 标题 & 鸣潮异变生物图鉴
  let beautifiedTitles = 0;
  for (const d of docs) {
    const t = String(d.title || '');
    const mRead = t.match(/^可读文本 · ([A-Za-z0-9_]+)$/);
    if (mRead) {
      const sn = extractReadableSnippet(d.body, 18);
      d.title = `可读文本 · ${sn}（${mRead[1]}）`;
      d.name = d.title;
      beautifiedTitles++;
      continue;
    }
    const mCs = t.match(/^过场对话 · (Cs .*)$/i);
    if (mCs) {
      const region = mapCsRegion(mCs[1]);
      const sn = extractReadableSnippet(d.body, 16);
      d.title = `过场对话 · ${region ? region + '「' : '「'}${sn}」`;
      d.name = d.title;
      beautifiedTitles++;
      continue;
    }
    if (d.game === 'ww' && /^(异变生物|人类) · 图鉴$/.test(t)) {
      const baseName = t.replace(/ · 图鉴$/, '');
      const sci = String(d.body || '').match(/学名[“"]([^”"\n]{1,24})[”"]/);
      const resType = String(d.body || '').match(/^【([^】\n]{1,12})】/);
      if (sci) {
        d.title = `${sci[1]} · ${baseName}图鉴`;
        d.name = sci[1];
      } else if (resType && /抗性/.test(d.body || '')) {
        d.title = `${baseName}抗性 · ${resType[1]}`;
        d.name = d.title;
      }
      beautifiedTitles++;
    }
  }

  // 9) 去重完全一致的 (game, title, body)
  const seen = new Set();
  let removedDup = 0;
  const deduped = [];
  for (const d of docs) {
    const key = `${d.game}||${d.title}||${(d.body || '').trim()}`;
    if (seen.has(key)) {
      removedDup++;
      continue;
    }
    seen.add(key);
    deduped.push(d);
  }

  // 10) 消歧同游戏内重名标题（为重名条目自动附加正文差异片段或序号）
  const groups = new Map();
  for (const d of deduped) {
    const gk = `${d.game}||${d.title}`;
    if (!groups.has(gk)) groups.set(gk, []);
    groups.get(gk).push(d);
  }
  let disambiguated = 0;
  for (const arr of groups.values()) {
    if (arr.length < 2) continue;
    const baseTitle = arr[0].title.replace(/\s*·\s*$/, '').trim();
    const used = new Set();
    for (let i = 0; i < arr.length; i++) {
      const d = arr[i];
      const others = arr.filter((_, j) => j !== i);
      const diff = findDiffSnippet(d, others, 16);
      let candidate = diff ? `${baseTitle} · 「${diff}」` : baseTitle;
      if (used.has(candidate)) {
        let seq = 2;
        while (used.has(`${candidate} #${seq}`)) seq++;
        candidate = `${candidate} #${seq}`;
      }
      used.add(candidate);
      d.title = candidate;
      disambiguated++;
    }
  }

  const tmp = DOC_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(deduped, null, 2), 'utf8');
  fs.renameSync(tmp, DOC_PATH);

  const emptyCount = deduped.filter((d) => !(d.body || '').trim()).length;
  console.log('========== 语料深度清洗完成 ==========');
  console.log({
    beforeCount,
    afterCount: deduped.length,
    removedDebug,
    removedEmptyShell,
    refreshedGiDb,
    refreshedHsr,
    enrichedNews,
    fallbackNews,
    fixedGiStory,
    fixedWwVoices,
    cleanedBodies,
    beautifiedTitles,
    removedDup,
    disambiguated,
    emptyCount,
  });
}

main().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
