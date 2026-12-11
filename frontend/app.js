'use strict';

/*
 * 墨籍 · 多游戏文字资料库前端（考据工作台版）
 * 纯静态实现，无外部依赖，直接调用 /api/search、/api/browse、/api/stats、/api/doc。
 */

const GAME_ORDER = ['gi', 'zzz', 'ww', 'hsr', 'ark'];
const TYPE_ORDER = [
  'character_intro', 'character_story', 'operator', 'quest', 'story', 'dialogue', 'book', 'readable',
  'weapon_story', 'artifact_story', 'material', 'food', 'enemy', 'lore',
  'bangboo', 'event', 'in_game_post', 'announcement', 'version_pv', 'wish', 'other',
];
const SUGGEST = ['雷神', '流萤', '黄泉', '阿米娅', '鍾離', '可莉 -活动', 'kl'];
const SPOTLIGHT_ENTITIES = [
  { name: '雷电将军', sub: '原神 · 别名雷神', q: '雷神', img: '/assets/gi-raiden-icon.png', tint: 'lavender' },
  { name: '流萤', sub: '星铁 · 双语全译', q: '流萤', img: '/assets/hsr-firefly-icon.png', tint: 'sky' },
  { name: '黄泉', sub: '星铁 · 虚无命途', q: '黄泉', img: '/assets/hsr-acheron-icon.png', tint: 'pink' },
  { name: '阿米娅', sub: '方舟 · 干员档案', q: '阿米娅', img: '/assets/ark-amiya-avatar.png', tint: 'lime' },
  { name: '钟离', sub: '原神 · 繁简同搜', q: '鍾離', img: '/assets/gi-zhongli.png', tint: 'amber' },
  { name: '纳西妲', sub: '原神 · 别名草神', q: '草神', img: '/assets/gi-nahida.png', tint: 'mint' },
];
const GAME_BADGE_VISUAL = {
  gi: { img: '/assets/gi-klee.png', alt: '原神' },
  hsr: { img: '/assets/hsr-firefly-icon.png', alt: '崩坏：星穹铁道' },
  ark: { img: '/assets/ark-amiya-avatar.png', alt: '明日方舟' },
  zzz: { mono: 'ZZZ' },
  ww: { mono: 'WW' },
};
const VISIBLE_TYPE_LIMIT = 8;
const HISTORY_KEY = 'kb-history';
const BASKET_KEY = 'kb-basket';

// 知识产权水印：随每一次导出（单篇 / 批量 / JSON）一并写入，使外传副本始终携带权属与许可声明
const IP_NOTICE =
  '本资料由「墨籍」原创整理自各游戏公开文本，仅供个人学习交流使用，禁止任何形式的商业转载、再分发与整库抓取。';

const state = {
  q: '',
  type: '',
  game: '',
  sort: 'relevance',
  nativeOnly: false,
  sharecode: '',
  stats: null,
  typesExpanded: false,
  mode: 'home', // 'home' | 'search' | 'browse'
  items: [],
  total: 0,
  offset: 0,
  hasMore: false,
  ms: 0,
  related: [],
  debounce: null,
  history: loadJsonList(HISTORY_KEY, 6),
  basket: loadBasket(),
};

const $ = (sel) => document.querySelector(sel);
const els = {
  brandHome: $('#brand-home'),
  basketBtn: $('#basket-btn'),
  basketCnt: $('#basket-cnt'),
  q: $('#q'),
  clear: $('#clear'),
  kbdHint: $('#kbd-hint'),
  gameFilters: $('#game-filters'),
  filters: $('#filters'),
  sortSelect: $('#sort-select'),
  nativeOnly: $('#native-only'),
  results: $('#results'),
  stat: $('#stat'),
  subtitle: $('#subtitle'),
  themeToggle: $('#theme-toggle'),
  backTop: $('#back-top'),
  toast: $('#toast'),
  mBack: $('#m-back'),
  mNav: $('#m-nav'),
  mPrevRes: $('#m-prev-res'),
  mResPos: $('#m-res-pos'),
  mNextRes: $('#m-next-res'),
  mGame: $('#m-game'),
  mType: $('#m-type'),
  mOfficial: $('#m-official'),
  mSource: $('#m-source'),
  mDate: $('#m-date'),
  mChars: $('#m-chars'),
  mTitle: $('#m-title'),
  mTags: $('#m-tags'),
  mClose: $('#m-close'),
  mFindBar: $('#m-find-bar'),
  mFindQ: $('#m-find-q'),
  mFindCount: $('#m-find-count'),
  mFindPrev: $('#m-find-prev'),
  mFindNext: $('#m-find-next'),
  mFindClear: $('#m-find-clear'),
  mScroll: $('#m-scroll'),
  mToc: $('#m-toc'),
  mSpeakers: $('#m-speakers'),
  mBody: $('#m-body'),
  mRelated: $('#m-related'),
  mBasketToggle: $('#m-basket-toggle'),
  mExportMd: $('#m-export-md'),
  mCopy: $('#m-copy'),
  mShare: $('#m-share'),
  mSourceLink: $('#m-source-link'),
  mHint: $('#m-hint'),
  basketModal: $('#basket-modal'),
  bmBody: $('#bm-body'),
  bmExportMd: $('#bm-export-md'),
  bmExportJson: $('#bm-export-json'),
  bmClear: $('#bm-clear'),
};

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function safeFilename(name) {
  const cleaned = String(name || 'export').replace(/[\\/:*?"<>|\r\n]+/g, '_').trim();
  return cleaned.slice(0, 80) || 'export';
}

function safeUrl(u) {
  let s = '';
  if (typeof u === 'string') s = u;
  else if (u && typeof u === 'object') {
    s = u.fandom || u.wiki || u.official || u.bbs || Object.values(u).find((v) => typeof v === 'string') || '';
  }
  s = String(s).trim();
  return /^https?:\/\//i.test(s) ? s : '';
}

function gameLabelOf(gameCode) {
  if (!gameCode) return '全部游戏';
  const labels = (state.stats && state.stats.gameLabels) || {};
  return labels[gameCode] || gameCode;
}

function typeLabelOf(typeCode) {
  if (!typeCode) return '';
  const labels = (state.stats && state.stats.typeLabels) || {};
  return labels[typeCode] || typeCode.replace(/_/g, ' ');
}

function currentScopeLabel() {
  const g = gameLabelOf(state.game);
  const t = state.type ? ` · ${typeLabelOf(state.type)}` : '';
  return g + t;
}

function siteName() {
  return state.game ? `${gameLabelOf(state.game)}资料库` : '墨籍';
}

function apiUrl(path) {
  if (!state.sharecode) return path;
  return path + (path.includes('?') ? '&' : '?') + 'sharecode=' + encodeURIComponent(state.sharecode);
}

function buildUrl(docId = null) {
  const p = new URLSearchParams();
  if (state.sharecode) p.set('sharecode', state.sharecode);
  if (state.q.trim()) p.set('q', state.q.trim());
  if (state.game) p.set('game', state.game);
  if (state.type) p.set('type', state.type);
  if (state.sort && state.sort !== 'relevance') p.set('sort', state.sort);
  if (state.nativeOnly) p.set('native', '1');
  if (state.mode !== 'home' && state.offset) p.set('offset', String(state.offset));
  if (state.mode !== 'home' && state.items.length > 20) p.set('shown', String(state.items.length));
  if (docId) p.set('doc', docId);
  const s = p.toString();
  return location.pathname + (s ? '?' + s : '');
}

function syncUrl(mode = 'replace', docId = null) {
  const url = buildUrl(docId);
  if (mode === 'push') history.pushState({ doc: docId || null }, '', url);
  else history.replaceState({ doc: docId || null }, '', url);
}

let toastTimer = null;
function showToast(msg, ms = 2600) {
  if (!els.toast) return;
  clearTimeout(toastTimer);
  els.toast.textContent = msg;
  els.toast.hidden = false;
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, ms);
}

async function fetchApi(path, signal) {
  const res = await fetch(apiUrl(path), { signal });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch (_) {}

  if (res.status === 429) throw new Error('请求过于频繁，请稍后再试');
  if (res.status === 403 && !data) throw new Error('访问受限或分享凭证无效');
  if (!data) throw new Error(`服务返回异常 (${res.status})`);
  return { status: res.status, ok: res.ok, data };
}

function loadJsonList(key, limit) {
  try {
    const raw = localStorage.getItem(key);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x.trim()).slice(0, limit) : [];
  } catch (_) { return []; }
}

function saveHistory(q) {
  const term = String(q || '').trim();
  if (!term) return;
  state.history = [term, ...state.history.filter((x) => x !== term)].slice(0, 6);
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history)); } catch (_) {}
}

function clearHistory() {
  state.history = [];
  try { localStorage.removeItem(HISTORY_KEY); } catch (_) {}
  if (state.mode === 'home') renderHome();
}

// —— 跨查询摘录篮 ——
function loadBasket() {
  try {
    const raw = localStorage.getItem(BASKET_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x) => x && x.id).slice(0, 100) : [];
  } catch (_) { return []; }
}

function persistBasket() {
  try { localStorage.setItem(BASKET_KEY, JSON.stringify(state.basket)); } catch (_) {}
  updateBasketUi();
}

function isInBasket(id) {
  return state.basket.some((x) => x.id === id);
}

function toggleBasketItem(item) {
  if (!item || !item.id) return false;
  if (isInBasket(item.id)) {
    state.basket = state.basket.filter((x) => x.id !== item.id);
    persistBasket();
    showToast('已从摘录篮移除');
    return false;
  }
  const entry = {
    id: item.id,
    title: item.title || item.name || item.id,
    game: item.game || 'gi',
    gameLabel: item.gameLabel || gameLabelOf(item.game),
    type: item.type || item.content_type || '',
    typeLabel: item.typeLabel || typeLabelOf(item.type || item.content_type),
    url: item.url || '',
  };
  state.basket = [entry, ...state.basket].slice(0, 100);
  persistBasket();
  showToast(`已加入摘录篮（共 ${state.basket.length} 篇）`);
  return true;
}

function updateBasketUi() {
  const n = state.basket.length;
  if (els.basketCnt) els.basketCnt.textContent = String(n);
  if (els.basketBtn) els.basketBtn.classList.toggle('has-items', n > 0);
  if (modal.doc && els.mBasketToggle) {
    const on = isInBasket(modal.doc.id);
    els.mBasketToggle.textContent = on ? '★ 已在摘录篮' : '☆ 加入摘录';
  }
  els.results.querySelectorAll('.star-btn[data-star-id]').forEach((btn) => {
    const on = isInBasket(btn.dataset.starId);
    btn.classList.toggle('on', on);
    btn.textContent = on ? '★ 已摘录' : '☆ 摘录';
  });
}

function renderBasketModal() {
  if (!state.basket.length) {
    els.bmBody.innerHTML = '<div class="empty"><div class="lead">摘录篮为空</div>检索或阅读时点击「☆ 摘录」，可跨多次搜索收集文献并一键合并导出。</div>';
    els.bmExportMd.disabled = true;
    els.bmExportJson.disabled = true;
    els.bmClear.disabled = true;
    return;
  }
  els.bmExportMd.disabled = false;
  els.bmExportJson.disabled = false;
  els.bmClear.disabled = false;
  const rows = state.basket.map((x) => `
    <li class="basket-item">
      <button class="basket-open" type="button" data-basket-open="${esc(x.id)}">
        <div>${esc(x.title)}</div>
        <div class="basket-meta">
          <span class="game-dot" data-game="${esc(x.game)}"></span>
          <span>${esc(x.gameLabel)}</span>
          <span>·</span>
          <span>${esc(x.typeLabel)}</span>
        </div>
      </button>
      <button class="btn xs" type="button" data-basket-del="${esc(x.id)}" title="移出摘录篮">移除</button>
    </li>`).join('');
  els.bmBody.innerHTML = `<ul class="basket-list">${rows}</ul>`;
}

function openBasketModal() {
  renderBasketModal();
  els.basketModal.hidden = false;
  document.body.classList.add('modal-open');
  document.getElementById('bm-close').focus();
}

function closeBasketModal() {
  if (els.basketModal.hidden) return;
  els.basketModal.hidden = true;
  if (modal.el.hidden) document.body.classList.remove('modal-open');
  els.basketBtn.focus();
}

function extractTerms(query) {
  const q = String(query || '').trim();
  if (!q) return [];
  const out = new Set();
  for (const part of q.split(/\s+/)) {
    if (!part || (part.startsWith('-') && part.length >= 2)) continue;
    out.add(part);
    for (const sub of part.split(/[：·•、，。！？（）《》「」【】\-]+/)) {
      if (sub && sub.length >= 2) out.add(sub);
    }
  }
  return [...out].filter(Boolean).sort((a, b) => b.length - a.length).slice(0, 8);
}

function highlighter(terms, mark = '<mark>') {
  if (!terms.length) return esc;
  const pattern = terms.map(t => escapeRegex(toSimplified(t))).join('|');
  const re = new RegExp(pattern, 'gi');
  return (text) => {
    const raw = String(text ?? '');
    let html = '', end = 0;
    for (const m of toSimplified(raw).matchAll(re)) {
      html += esc(raw.slice(end, m.index));
      end = m.index + m[0].length;
      html += mark + esc(raw.slice(m.index, end)) + '</mark>';
    }
    return html + esc(raw.slice(end));
  };
}

function updateSearchInputUi() {
  const hasText = els.q.value.length > 0;
  els.clear.hidden = !hasText;
  els.kbdHint.hidden = hasText;
}

// —— 导出 / 复制 辅助 ——
function downloadFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text);
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); } catch (e) {}
  document.body.removeChild(ta);
  return Promise.resolve();
}

function docToMarkdown(d) {
  const lines = [];
  lines.push(`# ${d.title || d.name || '未命名'}`);
  lines.push('');
  const typeLabel = d.typeLabel || typeLabelOf(d.content_type || d.type);
  const gameLabel = d.gameLabel || gameLabelOf(d.game);
  const tags = (d.tags || []).join('、');
  const meta = [gameLabel, typeLabel, d.sourceLabel || d.source, tags].filter(Boolean).join(' · ');
  if (meta) lines.push(`> ${meta}`);
  lines.push('');
  const body = (d.body || '').trim();
  lines.push(body || '（无正文）');
  const url = safeUrl(d.url);
  if (url) lines.push('', `来源：${url}`);
  lines.push('', '---', `> ${IP_NOTICE}`);
  return lines.join('\n');
}

function resultsToMarkdown(items, titleLine) {
  const lines = [];
  lines.push(`# ${titleLine}`);
  lines.push('');
  const missing = items.filter(d => d.fullTextUnavailable).length;
  lines.push(missing ? `> 共 ${items.length} 篇，其中 ${missing} 篇全文获取失败` : `> 共导出 ${items.length} 篇完整正文`);
  lines.push('');
  items.forEach((d, i) => {
    lines.push(`## ${i + 1}. ${d.title}`);
    lines.push('');
    lines.push(`> ${[d.gameLabel, d.typeLabel, d.sourceLabel || d.source].filter(Boolean).join(' · ')}`);
    if (d.tags && d.tags.length) lines.push(`> 标签：${d.tags.join('、')}`);
    lines.push('');
    if (d.fullTextUnavailable) lines.push('（全文获取失败，仅含已载入的资料）');
    if (d.body || !d.fullTextUnavailable) lines.push((d.body || '').trim() || '（无正文）');
    const url = safeUrl(d.url);
    if (url) lines.push('', `来源：${url}`);
    lines.push('');
  });
  lines.push('---', `> ${IP_NOTICE}`);
  return lines.join('\n');
}

// —— 书籍级阅读器弹窗 ——
const modal = {
  el: document.getElementById('modal'),
  doc: null,
  stack: [],
  pushedHistory: false,
  lastFocus: null,
  listIdx: -1,
  activeSpeaker: '',
  tocExpanded: true,
  findMarks: [],
  findIdx: -1,
  requestId: 0,

  async open(id, { pushHistory = true, pushStack = false, syncReplace = false, listIdx = -1 } = {}) {
    if (!id) return;
    const requestId = ++this.requestId;
    try {
      const { ok, data: d } = await fetchApi(`/api/doc/${encodeURIComponent(id)}`);
      if (requestId !== this.requestId) return;
      if (!ok || d.error) throw new Error(d.error || '文档不存在');
      if (pushStack && this.doc && this.doc.id !== d.id) this.stack.push(this.doc.id);

      if (this.el.hidden) {
        this.lastFocus = document.activeElement;
        this.pushedHistory = pushHistory;
      }
      this.doc = d;
      this.activeSpeaker = '';
      this.tocExpanded = null;
      if (listIdx >= 0) this.listIdx = listIdx;
      else if (pushStack) this.listIdx = -1;
      else if (this.listIdx < 0 && state.items.length) {
        this.listIdx = state.items.findIndex((x) => x.id === id);
      }

      this.renderDoc(d);
      this.el.hidden = false;
      document.body.classList.add('modal-open');
      els.mScroll.scrollTop = 0;

      if (pushHistory && !pushStack) syncUrl('push', d.id);
      else if (pushStack || syncReplace) syncUrl('replace', d.id);

      if (this.lastFocus && !this.el.hidden && !pushStack) {
        els.mClose.focus();
      }
    } catch (e) {
      if (requestId === this.requestId) showToast('文档加载失败：' + (e.message || e));
    }
  },

  renderDoc(d) {
    els.mBack.hidden = this.stack.length === 0;
    const showNav = this.listIdx >= 0 && state.items.length > 1 && this.stack.length === 0;
    els.mNav.hidden = !showNav;
    if (showNav) {
      els.mResPos.textContent = `${this.listIdx + 1} / ${state.items.length}`;
      els.mPrevRes.disabled = this.listIdx <= 0;
      els.mNextRes.disabled = this.listIdx >= state.items.length - 1;
    }

    const gl = d.gameLabel || gameLabelOf(d.game);
    els.mGame.innerHTML = `<span class="game-dot" data-game="${esc(d.game || '')}"></span>${esc(gl)}`;
    els.mGame.hidden = !gl;

    els.mType.textContent = d.typeLabel || typeLabelOf(d.content_type);
    els.mOfficial.hidden = !d.official;

    const srcLabel = d.sourceLabel || '';
    els.mSource.textContent = srcLabel ? srcLabel.split('（')[0] : '';
    els.mSource.hidden = !srcLabel;

    const dateStr = d.collectedAt?.slice(0, 10) || '';
    els.mDate.textContent = dateStr ? `收录 ${dateStr}` : '';
    els.mDate.hidden = !dateStr;

    const bodyText = (d.body || '').trim();
    els.mChars.textContent = `${bodyText.length.toLocaleString()} 字`;
    els.mChars.hidden = bodyText.length === 0;

    els.mTitle.textContent = d.title || d.name || '未命名';

    const tags = Array.isArray(d.tags) ? d.tags.filter(Boolean) : [];
    if (tags.length) {
      els.mTags.innerHTML = tags.map((t) => `<button class="tag-btn" type="button" data-tag="${esc(t)}">${esc(t)}</button>`).join('');
      els.mTags.hidden = false;
    } else {
      els.mTags.innerHTML = '';
      els.mTags.hidden = true;
    }

    const url = safeUrl(d.url);
    if (url) {
      els.mSourceLink.href = url;
      els.mSourceLink.hidden = false;
    } else {
      els.mSourceLink.removeAttribute('href');
      els.mSourceLink.hidden = true;
    }
    els.mHint.textContent = '';

    const defaultFind = state.q.trim();
    const showFind = bodyText.length > 400 || !!defaultFind;
    els.mFindBar.hidden = !showFind;
    els.mFindQ.value = showFind ? defaultFind : '';
    els.mFindClear.hidden = !els.mFindQ.value;

    updateBasketUi();
    this.renderBody(bodyText, els.mFindQ.value);
    this.renderDocRelated(d.related || []);
  },

  renderBody(bodyText, findQuery) {
    if (!bodyText) {
      els.mToc.hidden = true;
      els.mSpeakers.hidden = true;
      els.mBody.innerHTML = '<p class="doc-p">（无正文）</p>';
      this.findMarks = [];
      this.findIdx = -1;
      els.mFindCount.textContent = '';
      return;
    }
    const highlightLine = highlighter(extractTerms(findQuery), '<mark class="doc-mark">');

    const lines = bodyText.split('\n');
    const html = [];
    const sections = [];
    const speakerCounts = new Map();
    let totalDialogue = 0;

    let currentSpeaker = '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (/^【[^】]{1,40}】$/.test(line) || /^——\s*.{1,36}\s*——$/.test(line)) {
        currentSpeaker = '';
        const secId = `doc-sec-${sections.length}`;
        sections.push({ id: secId, text: line.replace(/^[【—\s]+|[】—\s]+$/g, '') });
        html.push(`<h3 class="doc-heading" id="${secId}">${highlightLine(line)}</h3>`);
        continue;
      }
      const dlg = line.match(/^([^：\n]{1,18})：(.*)$/);
      if (dlg) {
        const spk = dlg[1].replace(/^\*+|\*+$/g, '').trim();
        const rest = dlg[2].replace(/\{\.[a-zA-Z0-9_-]+\}/g, '').trim();
        currentSpeaker = spk;
        speakerCounts.set(spk, (speakerCounts.get(spk) || 0) + 1);
        totalDialogue++;
        if (this.activeSpeaker && spk !== this.activeSpeaker) continue;
        if (rest) {
          html.push(`<p class="doc-p"><span class="doc-speaker">${highlightLine(spk)}：</span>${highlightLine(rest)}</p>`);
        } else {
          html.push(`<p class="doc-p doc-speaker-line"><span class="doc-speaker">${highlightLine(spk)}</span></p>`);
        }
        continue;
      }
      const cleanLine = line.replace(/\{\.[a-zA-Z0-9_-]+\}/g, '').trim();
      if (!cleanLine) continue;
      if (this.activeSpeaker && currentSpeaker !== this.activeSpeaker) continue;
      html.push(`<p class="doc-p">${highlightLine(cleanLine)}</p>`);
    }

    // 章节目录 TOC（>=2 节时展示；超过 12 节默认折叠以免挤占正文首屏）
    if (sections.length >= 2) {
      if (this.tocExpanded === null) this.tocExpanded = sections.length <= 12;
      const chips = sections.map(
        (s) => `<button class="toc-chip" type="button" data-sec-id="${esc(s.id)}">${esc(s.text)}</button>`
      ).join('');
      els.mToc.innerHTML = `
        <div class="toc-head">
          <button class="toc-toggle" type="button" data-toc-toggle="1">章节目录 (${sections.length}) ${this.tocExpanded ? '▾ 收起' : '▸ 展开跳转'}</button>
        </div>
        ${this.tocExpanded ? `<div class="toc-list">${chips}</div>` : ''}`;
      els.mToc.hidden = false;
    } else {
      els.mToc.innerHTML = '';
      els.mToc.hidden = true;
    }

    // 说话人筛选（>=2 位说话人且总台词 >=4 行时展示）
    if (speakerCounts.size >= 2 && totalDialogue >= 4) {
      const topSpk = [...speakerCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
      let spHtml = `<button class="spk-chip ${this.activeSpeaker === '' ? 'on' : ''}" type="button" data-spk="">全部台词 (${totalDialogue})</button>`;
      for (const [spk, cnt] of topSpk) {
        const on = this.activeSpeaker === spk ? 'on' : '';
        spHtml += `<button class="spk-chip ${on}" type="button" data-spk="${esc(spk)}">${esc(spk)} (${cnt})</button>`;
      }
      els.mSpeakers.innerHTML = spHtml;
      els.mSpeakers.hidden = false;
    } else {
      els.mSpeakers.innerHTML = '';
      els.mSpeakers.hidden = true;
    }

    els.mBody.innerHTML = html.length ? html.join('') : '<p class="doc-p">（当前筛选下无内容）</p>';
    this.findMarks = [...els.mBody.querySelectorAll('.doc-mark')];
    this.findIdx = this.findMarks.length ? 0 : -1;
    this.updateFindCursor(false);
  },

  updateFindCursor(scroll = true) {
    this.findMarks.forEach((el, idx) => el.classList.toggle('active', idx === this.findIdx));
    const qVal = els.mFindQ.value.trim();
    if (!qVal) {
      els.mFindCount.textContent = '';
    } else if (!this.findMarks.length) {
      els.mFindCount.textContent = '0 命中';
    } else {
      els.mFindCount.textContent = `${this.findIdx + 1} / ${this.findMarks.length}`;
    }
    if (scroll && this.findIdx >= 0 && this.findMarks[this.findIdx]) {
      this.findMarks[this.findIdx].scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  },

  stepFind(delta) {
    if (!this.findMarks.length) return;
    this.findIdx = (this.findIdx + delta + this.findMarks.length) % this.findMarks.length;
    this.updateFindCursor(true);
  },

  stepResult(delta) {
    if (this.listIdx < 0 || !state.items.length) return;
    const nextIdx = this.listIdx + delta;
    if (nextIdx < 0 || nextIdx >= state.items.length) return;
    const item = state.items[nextIdx];
    if (item) this.open(item.id, { pushHistory: false, syncReplace: true, listIdx: nextIdx });
  },

  renderDocRelated(relList) {
    if (!relList || !relList.length) {
      els.mRelated.innerHTML = '';
      els.mRelated.hidden = true;
      return;
    }
    let html = '<div class="rel-title">同游戏相关文献 · 标签与文本关联</div><div class="rel-list">';
    for (const x of relList) {
      html += `<button class="rel" type="button" data-doc-id="${esc(x.id)}">${esc(x.title)}<span class="rel-type">${esc(x.typeLabel)}</span></button>`;
    }
    html += '</div>';
    els.mRelated.innerHTML = html;
    els.mRelated.hidden = false;
  },

  back() {
    const prevId = this.stack.pop();
    if (prevId) this.open(prevId, { pushHistory: false, pushStack: false, syncReplace: true });
  },

  close({ fromPop = false, skipBack = false } = {}) {
    this.requestId++;
    if (this.el.hidden) return;
    const wasPushed = this.pushedHistory;
    this.el.hidden = true;
    this.doc = null;
    this.stack = [];
    this.pushedHistory = false;
    this.listIdx = -1;
    this.activeSpeaker = '';
    this.findMarks = [];
    this.findIdx = -1;
    if (els.basketModal.hidden) document.body.classList.remove('modal-open');

    if (this.lastFocus && typeof this.lastFocus.focus === 'function' && document.contains(this.lastFocus)) {
      this.lastFocus.focus();
    }
    this.lastFocus = null;

    if (!fromPop && !skipBack) {
      if (wasPushed) history.back();
      else syncUrl('replace', null);
    }
  },

  exportMd() {
    if (!this.doc) return;
    const name = safeFilename(this.doc.title || this.doc.name || 'doc');
    downloadFile(`${name}.md`, docToMarkdown(this.doc), 'text/markdown;charset=utf-8');
    showToast('已导出 Markdown');
  },

  async copy() {
    if (!this.doc) return;
    try {
      await copyText(docToMarkdown(this.doc));
      els.mHint.textContent = '已复制全文';
      showToast('已复制全文到剪贴板');
    } catch (_) {
      showToast('复制失败，请检查剪贴板权限');
    }
  },

  async copyShareLink() {
    if (!this.doc) return;
    const url = location.origin + buildUrl(this.doc.id);
    try {
      await copyText(url);
      els.mHint.textContent = '已复制分享链接';
      showToast('已复制本篇分享链接');
    } catch (_) {
      showToast('复制链接失败');
    }
  },
};

// —— 统计与筛选渲染 ——
async function loadStats() {
  try {
    const { data } = await fetchApi('/api/stats');
    state.stats = data;
    const aliases = data.docAliases || {};
    if (state.basket.some(item => Object.hasOwn(aliases, item.id))) {
      const seen = new Set();
      state.basket = state.basket.map(item => ({ ...item, id: aliases[item.id] || item.id }))
        .filter(item => {
          if (seen.has(item.id)) return false;
          seen.add(item.id);
          return true;
        });
      persistBasket();
      if (!els.basketModal.hidden) renderBasketModal();
    }
    renderGameFilters();
    renderFilters();

    const gamesList = orderedGames(data);
    const gameItems = gamesList
      .map((g) => `<span class="stat-item">${esc(data.gameLabels[g] || g)} ${data.games[g]}</span>`)
      .join('');
    els.stat.innerHTML = `<span class="stat-total">共 <b>${data.total.toLocaleString()}</b> 篇</span><span class="stat-games-short"> · ${gamesList.length} 款游戏</span><span class="stat-games">${gameItems}</span>`;

    if (els.subtitle) {
      const names = orderedGames(data).map((g) => data.gameLabels[g] || g).join(' · ');
      els.subtitle.textContent = `${names} ｜ 角色 · 干员 · 任务 · 书籍 · 剧情典藏检索`;
    }

    if (state.mode === 'home') renderHome();
    else if (state.mode === 'search' || state.mode === 'browse') renderResultsView();
  } catch (e) {
    els.stat.textContent = '馆藏统计加载失败';
  }
}

function orderedGames(data) {
  const keys = Object.keys(data.games || {});
  return GAME_ORDER.filter((k) => data.games[k]).concat(keys.filter((k) => !GAME_ORDER.includes(k)));
}

function renderGameFilters() {
  const data = state.stats;
  if (!data) return;
  const keys = orderedGames(data);
  let html = `<span class="filter-label">游戏</span>`;
  html += `<button class="chip game-chip ${state.game === '' ? 'on' : ''}" type="button" data-game="">全部 <span class="cnt">${data.total}</span></button>`;
  for (const k of keys) {
    const on = state.game === k ? 'on' : '';
    html += `<button class="chip game-chip ${on}" type="button" data-game="${esc(k)}"><span class="game-dot" data-game="${esc(k)}"></span>${esc(data.gameLabels[k] || k)} <span class="cnt">${data.games[k]}</span></button>`;
  }
  els.gameFilters.innerHTML = html;
}

function renderFilters() {
  const data = state.stats;
  if (!data) return;
  const types = (state.game && data.typesByGame[state.game]) || data.types || {};
  const rankMap = new Map(TYPE_ORDER.map((t, i) => [t, i]));
  const sortedKeys = Object.keys(types)
    .filter((k) => types[k] > 0)
    .sort((a, b) => {
      const diff = (types[b] || 0) - (types[a] || 0);
      if (diff !== 0) return diff;
      return (rankMap.get(a) ?? 99) - (rankMap.get(b) ?? 99);
    });

  let visibleKeys = state.typesExpanded ? sortedKeys : sortedKeys.slice(0, VISIBLE_TYPE_LIMIT);
  if (!state.typesExpanded && state.type && sortedKeys.includes(state.type) && !visibleKeys.includes(state.type)) {
    visibleKeys = [state.type, ...visibleKeys.slice(0, VISIBLE_TYPE_LIMIT - 1)];
  }
  const hiddenCount = Math.max(0, sortedKeys.length - visibleKeys.length);

  let html = `<span class="filter-label">类型</span>`;
  html += `<button class="chip ${state.type === '' ? 'on' : ''}" type="button" data-type="">全部</button>`;
  for (const k of visibleKeys) {
    const label = data.typeLabels[k] || k.replace(/_/g, ' ');
    const cnt = types[k] || 0;
    const on = state.type === k ? 'on' : '';
    html += `<button class="chip ${on}" type="button" data-type="${esc(k)}">${esc(label)} <span class="cnt">${cnt}</span></button>`;
  }
  if (sortedKeys.length > VISIBLE_TYPE_LIMIT) {
    html += state.typesExpanded
      ? `<button class="chip more-toggle" type="button" data-toggle-types="1">收起类型 ▴</button>`
      : `<button class="chip more-toggle" type="button" data-toggle-types="1">更多类型 (+${hiddenCount}) ▾</button>`;
  }
  els.filters.innerHTML = html;
}

// —— 首页探索视图（Bento 彩色便当盒） ——
function renderHome() {
  state.mode = 'home';
  const totalText = state.stats ? state.stats.total.toLocaleString() : '9,486';
  const gameCount = state.stats ? orderedGames(state.stats).length : 5;

  const suggestHtml = SUGGEST.map(
    (t) => `<button class="suggest-btn" type="button" data-q="${esc(t)}">${esc(t)}</button>`
  ).join('');

  let secondaryTileHtml = '';
  if (state.history.length) {
    const hChips = state.history
      .map((t) => `<button class="suggest-btn hist" type="button" data-q="${esc(t)}">${esc(t)}</button>`)
      .join('');
    secondaryTileHtml = `
      <section class="bento-tile is-pink">
        <div class="sec-head">
          <h2 class="sec-title">最近检索</h2>
          <button class="sec-clear" id="clear-history" type="button">清空记录</button>
        </div>
        <div class="pill-row">${hChips}</div>
      </section>`;
  } else {
    secondaryTileHtml = `
      <section class="bento-tile is-pink">
        <div class="sec-head">
          <h2 class="sec-title">考据快捷玩法</h2>
          <span class="sec-sub">全库即时响应</span>
        </div>
        <div class="pill-row">
          <button class="suggest-btn" type="button" data-q="可莉 -活动">可莉 -活动（排除词）</button>
          <button class="suggest-btn" type="button" data-q="萬葉">萬葉（繁体同搜）</button>
          <button class="suggest-btn" type="button" data-q="草神">草神（别名直达）</button>
        </div>
      </section>`;
  }

  const spotlightCards = SPOTLIGHT_ENTITIES.map((c) => `
    <button class="spot-card" type="button" data-q="${esc(c.q)}" data-tint="${esc(c.tint)}">
      <img class="spot-avatar" src="${esc(c.img)}" alt="${esc(c.name)}" loading="lazy" />
      <span class="spot-name">${esc(c.name)}</span>
      <span class="spot-meta">${esc(c.sub)}</span>
    </button>
  `).join('');

  let gridHtml = '';
  if (state.stats) {
    const games = orderedGames(state.stats);
    const cards = games.map((g) => {
      const label = state.stats.gameLabels[g] || g;
      const total = state.stats.games[g] || 0;
      const tMap = (state.stats.typesByGame && state.stats.typesByGame[g]) || {};
      const topTypes = Object.entries(tMap)
        .filter(([, c]) => c > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4);
      const typeBtns = topTypes
        .map(([tk, cnt]) => `<button class="gc-type-btn" type="button" data-browse-game="${esc(g)}" data-browse-type="${esc(tk)}">${esc(typeLabelOf(tk))} · ${cnt}</button>`)
        .join('');
      const vis = GAME_BADGE_VISUAL[g] || { mono: g.toUpperCase() };
      const iconHtml = vis.img
        ? `<img class="gc-avatar" src="${esc(vis.img)}" alt="${esc(vis.alt || label)}" loading="lazy" />`
        : `<span class="gc-monogram">${esc(vis.mono)}</span>`;
      return `
        <article class="game-card" data-game="${esc(g)}">
          <div class="gc-head">
            <button class="gc-title-btn" type="button" data-browse-game="${esc(g)}">
              ${iconHtml}
              <span>${esc(label)}</span>
            </button>
            <span class="gc-count">${total.toLocaleString()} 篇</span>
          </div>
          <div class="gc-types">${typeBtns}</div>
          <div class="gc-foot">
            <button class="gc-browse" type="button" data-browse-game="${esc(g)}">浏览全部 →</button>
          </div>
        </article>`;
    }).join('');
    gridHtml = `
      <section class="home-section">
        <div class="sec-head">
          <h2 class="sec-title">五大游戏分馆总览</h2>
          <span class="sec-sub">点击游戏或高频分类直接浏览</span>
        </div>
        <div class="game-grid">${cards}</div>
      </section>`;
  }

  els.results.innerHTML = `
    <div class="home-view">
      <div class="bento-top">
        <section class="bento-hero">
          <div class="bento-hero-copy">
            <span class="bento-kicker">${gameCount} 款二游 · 共 ${totalText} 篇</span>
            <h2>二次元原典，<br>一索即达</h2>
            <p>收录原神、绝区零、鸣潮、星穹铁道与明日方舟的角色档案、剧情对白与官方文本。</p>
          </div>
          <div class="bento-hero-actions">
            <button class="bento-cta" type="button" data-q="雷神">搜「雷神」试看 →</button>
            <button class="bento-cta ghost" type="button" data-q="流萤">流萤双语</button>
            <button class="bento-cta ghost" type="button" data-q="阿米娅">方舟干员</button>
          </div>
          <img class="bento-hero-art" src="/assets/gi-raiden.png" alt="雷电将军立绘" />
        </section>

        <div class="bento-side">
          <section class="bento-tile is-lime">
            <div class="sec-head">
              <h2 class="sec-title">快捷检索示例</h2>
              <span class="sec-sub">别名 · 繁体 · 拼音首字母</span>
            </div>
            <div class="pill-row">${suggestHtml}</div>
          </section>
          ${secondaryTileHtml}
        </div>
      </div>

      <section class="home-section">
        <div class="sec-head">
          <h2 class="sec-title">热门角色与干员直达</h2>
          <span class="sec-sub">点击头像直接检索对应档案与角色故事</span>
        </div>
        <div class="spotlight-grid">${spotlightCards}</div>
      </section>

      ${gridHtml}
    </div>`;
}

// —— 检索 / 分类浏览执行器 ——
let reqSeq = 0;
let activeAbort = null;
let indexRetryCount = 0;
let indexRetryTimer = null;
let lastSearchKey = '';

function pageWindow(params) {
  const number = key => {
    const n = Number(params.get(key));
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
  };
  return { offset: number('offset'), shown: Math.max(20, number('shown')) };
}

async function runQuery({ append = false, sync = true, offset = 0, shown = 20 } = {}) {
  clearTimeout(indexRetryTimer);
  const q = state.q.trim();

  if (!q && !state.game && !state.type) {
    if (activeAbort) activeAbort.abort();
    reqSeq++;
    indexRetryCount = 0;
    state.offset = 0;
    state.items = [];
    renderHome();
    if (sync) syncUrl('replace');
    return;
  }

  const mode = q ? 'search' : 'browse';
  const key = `${mode}|${q}|${state.game}|${state.type}|${state.sort}|${state.nativeOnly}`;
  if (key !== lastSearchKey) {
    indexRetryCount = 0;
    lastSearchKey = key;
  }

  const nextOffset = append ? state.offset + state.items.length : offset;
  if (!append) {
    if (activeAbort) activeAbort.abort();
    state.items = [];
    state.offset = offset;
    state.total = 0;
    state.hasMore = false;
    state.related = [];
    els.results.innerHTML = '<div class="loading"><span class="dot"></span><span class="dot"></span><span class="dot"></span></div>';
  } else {
    const moreBtn = document.getElementById('load-more');
    if (moreBtn) {
      moreBtn.disabled = true;
      moreBtn.textContent = '加载中…';
    }
  }

  const seq = ++reqSeq;
  const controller = new AbortController();
  activeAbort = controller;

  try {
    const extra = `&sort=${encodeURIComponent(state.sort)}&nativeOnly=${state.nativeOnly ? '1' : '0'}`;
    const endpoint = (mode === 'search' ? `/api/search?q=${encodeURIComponent(q)}&` : '/api/browse?')
      + `game=${encodeURIComponent(state.game)}&type=${encodeURIComponent(state.type)}${extra}`;
    const load = (start, count) => fetchApi(`${endpoint}&limit=${Math.min(count, 50)}&offset=${start}`, controller.signal);
    const { data } = await load(nextOffset, shown);
    if (seq !== reqSeq) return;

    if (mode === 'search' && data.ready === false) {
      els.results.innerHTML = `
        <div class="empty">
          <div class="lead">检索索引加载中</div>
          资料库正在后台重建倒排索引，即将自动重试（可先不带关键词浏览分类）…
        </div>`;
      if (indexRetryCount < 20) {
        indexRetryCount++;
        indexRetryTimer = setTimeout(() => {
          if (state.q.trim() === q) runQuery({ append, sync, offset, shown });
        }, 1500);
      }
      return;
    }

    if (data.error) {
      els.results.innerHTML = `<div class="empty"><div class="lead">查询出错</div>${esc(data.error)}</div>`;
      return;
    }

    const incoming = [...(data.results || [])];
    let more = data.hasMore;
    while (more && incoming.length < shown) {
      const { data: page, ok } = await load(nextOffset + incoming.length, shown - incoming.length);
      if (seq !== reqSeq) return;
      if (!ok || page.error) throw new Error(page.error || '分页读取失败');
      incoming.push(...page.results);
      more = page.hasMore && page.results.length > 0;
    }
    indexRetryCount = 0;
    state.mode = mode;
    state.total = data.total || 0;
    state.hasMore = !!more;
    state.ms = data.ms || 0;
    if (!append) state.related = Array.isArray(data.related) ? data.related : [];
    state.items = append ? state.items.concat(incoming) : incoming;
    state.resultContext = { query: q, game: data.game || '', type: data.type || '', total: state.total,
      ms: state.ms, scope: currentScopeLabel(), site: siteName(), mode };

    if (mode === 'search' && !append && incoming.length > 0) saveHistory(q);
    renderResultsView();
    if (sync) syncUrl('replace');
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    if (seq !== reqSeq) return;
    if (append) {
      showToast('加载更多失败：' + (e.message || e));
      renderResultsView();
    } else {
      els.results.innerHTML = `<div class="empty"><div class="lead">请求失败</div>${esc(e.message || e)}</div>`;
    }
  }
}

function renderResultsView() {
  const items = state.items;
  if (!items.length) {
    const scope = currentScopeLabel();
    const lead = state.mode === 'search'
      ? `在「${esc(scope)}」范围内未找到与「${esc(state.q.trim())}」匹配的内容`
      : `「${esc(scope)}」下暂无条目`;
    const chips = SUGGEST.map((t) => `<button class="suggest-btn" type="button" data-q="${esc(t)}">${esc(t)}</button>`).join('');
    els.results.innerHTML = `
      <div class="empty">
        <div class="lead">${lead}</div>
        试试更简短的关键词、拼音（keli / kl），或切换到「全部」游戏。
        <div class="suggest">${chips}</div>
      </div>`;
    return;
  }

  const terms = state.mode === 'search' ? extractTerms(state.q) : [];
  const highlight = highlighter(terms);
  const modeInfo = state.mode === 'search'
    ? `命中 <b>${state.total.toLocaleString()}</b> 篇 · 耗时 ${state.ms} ms`
    : `<span class="mode-pill">分类浏览</span> 收录 <b>${state.total.toLocaleString()}</b> 篇`;

  let html = `
    <div class="results-bar">
      <span><b>${esc(currentScopeLabel())}</b> · ${modeInfo} · 已展示 <b>${items.length}</b> 篇</span>
      <span class="export">
        <button class="btn sm" id="exp-md" type="button">导出结果(MD)</button>
        <button class="btn sm" id="exp-json" type="button">导出(JSON)</button>
      </span>
    </div>`;

  if (state.mode === 'search' && state.related.length) {
    html += '<div class="related"><div class="rel-title">同游戏相关文献 · 标签与文本关联</div><div class="rel-list">';
    for (const x of state.related) {
      html += `<button class="rel" type="button" data-doc-id="${esc(x.id)}" title="点击阅读全文">${esc(x.title)}<span class="rel-type">${esc(x.typeLabel)}</span></button>`;
    }
    html += '</div></div>';
  }

  html += '<ul class="list">';
  items.forEach((d, i) => {
    const gameName = gameLabelOf(d.game);
    const gameBadge = d.game ? `<span class="badge game"><span class="game-dot" data-game="${esc(d.game)}"></span>${esc(gameName)}</span>` : '';
    const officialBadge = d.official ? '<span class="badge official">官方</span>' : '';
    const deepBadge = d.matchInBody ? '<span class="badge deep">正文深处命中</span>' : '';
    const url = safeUrl(d.url);
    const link = url ? `<a class="src" href="${esc(url)}" target="_blank" rel="noopener">来源 ↗</a>` : '';
    const starred = isInBasket(d.id);
    const starBtn = `<button class="star-btn ${starred ? 'on' : ''}" type="button" data-star-id="${esc(d.id)}">${starred ? '★ 已摘录' : '☆ 摘录'}</button>`;
    const tags = (d.tags || []).slice(0, 5).map((t) => `<button class="tag-btn" type="button" data-tag="${esc(t)}">${esc(t)}</button>`).join('');
    const titleHtml = highlight(d.title);
    const cleanSnippet = String(d.snippet || (d.body || '').slice(0, 190))
      .replace(/\{\.[a-zA-Z0-9_-]+\}/g, '')
      .replace(/\*\*([^*\n]{1,18})\*\*(?=：)/g, '$1');
    const snippetHtml = highlight(cleanSnippet);
    const delay = Math.min((i % 20) * 16, 200);

    html += `
      <li class="item" data-id="${esc(d.id)}" data-game="${esc(d.game || '')}" data-idx="${i}" tabindex="0" role="button" aria-label="${esc(d.title)}" style="animation-delay:${delay}ms">
        <div class="item-head">
          ${gameBadge}<span class="type">${esc(d.typeLabel || typeLabelOf(d.type))}</span>${officialBadge}${deepBadge}
          <span class="title">${titleHtml}</span>
          <span class="item-actions">${starBtn}${link}</span>
        </div>
        ${tags ? `<div class="tags">${tags}</div>` : ''}
        <div class="body-snippet">${snippetHtml}</div>
      </li>`;
  });
  html += '</ul>';

  if (state.hasMore) {
    html += `
      <div class="load-more-wrap">
        <button class="btn" id="load-more" type="button">已加载 ${items.length} / ${state.total} 篇 · 加载更多</button>
      </div>`;
  }

  els.results.innerHTML = html;
}

// —— 4 并发批量全文拉取（带失败提示）——
async function fetchFullBatch(items, concurrency = 4) {
  const out = new Array(items.length);
  let idx = 0;
  let failedCount = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      const d = items[i];
      try {
        const { ok, data } = await fetchApi(`/api/doc/${encodeURIComponent(d.id)}`);
        if (ok && data && !data.error) {
          out[i] = { ...data, score: d.score };
          continue;
        }
      } catch (_) {}
      failedCount++;
      out[i] = { ...d, fullTextUnavailable: true };
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) || 1 }, worker));
  return { docs: out, failedCount };
}

function runExport(btn, fn) {
  if (!btn || btn.disabled) return;
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = '导出中…';
  Promise.resolve(fn())
    .catch((e) => showToast('导出失败：' + (e.message || e)))
    .finally(() => {
      btn.disabled = false;
      btn.textContent = label;
    });
}

// —— 事件绑定 ——
els.brandHome.addEventListener('click', () => {
  state.q = '';
  state.game = '';
  state.type = '';
  state.sort = 'relevance';
  state.nativeOnly = false;
  state.typesExpanded = false;
  els.q.value = '';
  els.sortSelect.value = 'relevance';
  els.nativeOnly.checked = false;
  updateSearchInputUi();
  modal.close({ skipBack: true });
  closeBasketModal();
  renderGameFilters();
  renderFilters();
  runQuery({ append: false, sync: true });
});

els.q.addEventListener('input', () => {
  state.q = els.q.value;
  updateSearchInputUi();
  clearTimeout(state.debounce);
  state.debounce = setTimeout(() => runQuery({ append: false, sync: true }), 180);
});

els.q.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    clearTimeout(state.debounce);
    runQuery({ append: false, sync: true });
  } else if (e.key === 'Escape' && modal.el.hidden && els.q.value) {
    els.q.value = '';
    state.q = '';
    updateSearchInputUi();
    runQuery({ append: false, sync: true });
  }
});

els.clear.addEventListener('click', () => {
  els.q.value = '';
  state.q = '';
  updateSearchInputUi();
  els.q.focus();
  runQuery({ append: false, sync: true });
});

els.sortSelect.addEventListener('change', () => {
  state.sort = els.sortSelect.value || 'relevance';
  if (state.mode !== 'home') runQuery({ append: false, sync: true });
  else syncUrl('replace');
});

els.nativeOnly.addEventListener('change', () => {
  state.nativeOnly = els.nativeOnly.checked;
  if (state.mode !== 'home') runQuery({ append: false, sync: true });
  else syncUrl('replace');
});

els.gameFilters.addEventListener('click', (e) => {
  const b = e.target.closest('.game-chip');
  if (!b) return;
  state.game = b.dataset.game || '';
  if (state.type && state.stats && state.game) {
    const tMap = state.stats.typesByGame[state.game] || {};
    if (!tMap[state.type]) state.type = '';
  }
  renderGameFilters();
  renderFilters();
  runQuery({ append: false, sync: true });
});

els.filters.addEventListener('click', (e) => {
  const toggleBtn = e.target.closest('[data-toggle-types]');
  if (toggleBtn) {
    state.typesExpanded = !state.typesExpanded;
    renderFilters();
    return;
  }
  const b = e.target.closest('.chip[data-type]');
  if (!b) return;
  state.type = b.dataset.type || '';
  renderFilters();
  runQuery({ append: false, sync: true });
});

els.results.addEventListener('click', (e) => {
  const suggestBtn = e.target.closest('[data-q]');
  if (suggestBtn) {
    const q = suggestBtn.dataset.q || '';
    els.q.value = q;
    state.q = q;
    updateSearchInputUi();
    runQuery({ append: false, sync: true });
    return;
  }
  const clearHistBtn = e.target.closest('#clear-history');
  if (clearHistBtn) {
    clearHistory();
    return;
  }
  const browseBtn = e.target.closest('[data-browse-game]');
  if (browseBtn) {
    state.game = browseBtn.dataset.browseGame || '';
    state.type = browseBtn.dataset.browseType || '';
    state.q = '';
    els.q.value = '';
    updateSearchInputUi();
    renderGameFilters();
    renderFilters();
    runQuery({ append: false, sync: true });
    return;
  }
  const starBtn = e.target.closest('.star-btn[data-star-id]');
  if (starBtn) {
    e.stopPropagation();
    const item = state.items.find((x) => x.id === starBtn.dataset.starId);
    if (item) toggleBasketItem(item);
    return;
  }
  const tagBtn = e.target.closest('.tag-btn[data-tag]');
  if (tagBtn) {
    e.stopPropagation();
    const tag = tagBtn.dataset.tag || '';
    els.q.value = tag;
    state.q = tag;
    updateSearchInputUi();
    runQuery({ append: false, sync: true });
    return;
  }
  const relBtn = e.target.closest('.rel[data-doc-id]');
  if (relBtn) {
    modal.open(relBtn.dataset.docId, { pushHistory: true });
    return;
  }
  if (e.target.closest('#load-more')) {
    runQuery({ append: true });
    return;
  }
  const btn = e.target.closest('#exp-md, #exp-json');
  if (btn) {
    // 输入框可能已改变，而下一次检索尚在防抖中。使用产生屏幕上这批结果的条件。
    const { query, game, type, total, ms, scope, site, mode } = state.resultContext;
    const items = state.items;
    const base = safeFilename(`${site}_${query || type || '全部'}`);
    runExport(btn, async () => {
      const { docs: full, failedCount } = await fetchFullBatch(items, 4);
      if (failedCount > 0) showToast(`有 ${failedCount} 篇完整正文获取失败，已用摘要兜底导出`, 3600);
      if (btn.id === 'exp-md') {
        const title = `${site} · ${mode === 'browse' ? `分类浏览（${scope}）` : `检索结果：${query}`}`;
        downloadFile(`${base}.md`, resultsToMarkdown(full, title), 'text/markdown;charset=utf-8');
        if (!failedCount) showToast(`已导出 ${full.length} 篇到 Markdown`);
        return;
      }
      downloadFile(`${base}.json`, JSON.stringify({
        query, game, type, total, ms,
        attribution: '墨籍资料库（原创整理）',
        copyright: '© 墨籍资料库',
        license: '内容仅供个人学习交流，禁止商业转载与整库抓取',
        results: full,
      }, null, 2), 'application/json;charset=utf-8');
      if (failedCount === 0) showToast(`已导出 ${full.length} 篇到 JSON`);
    });
    return;
  }
  const itemLi = e.target.closest('.item[data-id]');
  if (itemLi && !e.target.closest('a')) {
    const idx = parseInt(itemLi.dataset.idx || '-1', 10);
    modal.open(itemLi.dataset.id, { pushHistory: true, listIdx: Number.isFinite(idx) ? idx : -1 });
  }
});

els.results.addEventListener('keydown', (e) => {
  const itemLi = e.target.closest('.item[data-id]');
  if (!itemLi || e.target.closest('a') || e.target.closest('button')) return;
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    const idx = parseInt(itemLi.dataset.idx || '-1', 10);
    modal.open(itemLi.dataset.id, { pushHistory: true, listIdx: Number.isFinite(idx) ? idx : -1 });
  }
});

// —— 阅读器弹窗事件 ——
modal.el.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', () => modal.close()));
els.mBack.addEventListener('click', () => modal.back());
els.mPrevRes.addEventListener('click', () => modal.stepResult(-1));
els.mNextRes.addEventListener('click', () => modal.stepResult(1));
els.mBasketToggle.addEventListener('click', () => {
  if (modal.doc) toggleBasketItem(modal.doc);
});
els.mExportMd.addEventListener('click', () => modal.exportMd());
els.mCopy.addEventListener('click', () => modal.copy());
els.mShare.addEventListener('click', () => modal.copyShareLink());

els.mToc.addEventListener('click', (e) => {
  if (e.target.closest('[data-toc-toggle]')) {
    modal.tocExpanded = !modal.tocExpanded;
    if (modal.doc) modal.renderBody((modal.doc.body || '').trim(), els.mFindQ.value);
    return;
  }
  const chip = e.target.closest('.toc-chip[data-sec-id]');
  if (chip) {
    const target = document.getElementById(chip.dataset.secId);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
});

els.mSpeakers.addEventListener('click', (e) => {
  const chip = e.target.closest('.spk-chip[data-spk]');
  if (!chip) return;
  const spk = chip.dataset.spk || '';
  modal.activeSpeaker = modal.activeSpeaker === spk && spk !== '' ? '' : spk;
  if (modal.doc) modal.renderBody((modal.doc.body || '').trim(), els.mFindQ.value);
});

els.mTags.addEventListener('click', (e) => {
  const btn = e.target.closest('.tag-btn[data-tag]');
  if (!btn) return;
  const tag = btn.dataset.tag || '';
  modal.close({ skipBack: true });
  els.q.value = tag;
  state.q = tag;
  updateSearchInputUi();
  runQuery({ append: false, sync: true });
});

els.mRelated.addEventListener('click', (e) => {
  const btn = e.target.closest('.rel[data-doc-id]');
  if (!btn) return;
  modal.open(btn.dataset.docId, { pushHistory: false, pushStack: true });
});

els.mFindQ.addEventListener('input', () => {
  const v = els.mFindQ.value;
  els.mFindClear.hidden = !v;
  if (modal.doc) modal.renderBody((modal.doc.body || '').trim(), v);
});
els.mFindQ.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    modal.stepFind(e.shiftKey ? -1 : 1);
  }
});
els.mFindNext.addEventListener('click', () => modal.stepFind(1));
els.mFindPrev.addEventListener('click', () => modal.stepFind(-1));
els.mFindClear.addEventListener('click', () => {
  els.mFindQ.value = '';
  els.mFindClear.hidden = true;
  if (modal.doc) modal.renderBody((modal.doc.body || '').trim(), '');
  els.mFindQ.focus();
});

// —— 摘录篮弹窗事件 ——
els.basketBtn.addEventListener('click', openBasketModal);
els.basketModal.querySelectorAll('[data-close-basket]').forEach((el) => el.addEventListener('click', closeBasketModal));
els.bmBody.addEventListener('click', (e) => {
  const openBtn = e.target.closest('[data-basket-open]');
  if (openBtn) {
    closeBasketModal();
    modal.open(openBtn.dataset.basketOpen, { pushHistory: true });
    return;
  }
  const delBtn = e.target.closest('[data-basket-del]');
  if (delBtn) {
    state.basket = state.basket.filter((x) => x.id !== delBtn.dataset.basketDel);
    persistBasket();
    renderBasketModal();
  }
});
els.bmClear.addEventListener('click', () => {
  state.basket = [];
  persistBasket();
  renderBasketModal();
  showToast('已清空摘录篮');
});
els.bmExportMd.addEventListener('click', () => {
  if (!state.basket.length) return;
  runExport(els.bmExportMd, async () => {
    const { docs: full, failedCount } = await fetchFullBatch(state.basket, 4);
    if (failedCount > 0) showToast(`有 ${failedCount} 篇完整正文获取失败，已用元数据兜底`, 3600);
    downloadFile('墨籍_摘录篮合集.md', resultsToMarkdown(full, `墨籍 · 摘录篮合集 (${full.length} 篇)`), 'text/markdown;charset=utf-8');
    if (failedCount === 0) showToast(`已导出摘录篮 ${full.length} 篇到 Markdown`);
  });
});
els.bmExportJson.addEventListener('click', () => {
  if (!state.basket.length) return;
  runExport(els.bmExportJson, async () => {
    const { docs: full, failedCount } = await fetchFullBatch(state.basket, 4);
    if (failedCount > 0) showToast(`有 ${failedCount} 篇完整正文获取失败，已用元数据兜底`, 3600);
    downloadFile('墨籍_摘录篮合集.json', JSON.stringify({
      type: 'basket',
      count: full.length,
      attribution: '墨籍资料库（原创整理）',
      copyright: '© 墨籍资料库',
      license: '内容仅供个人学习交流，禁止商业转载与整库抓取',
      results: full,
    }, null, 2), 'application/json;charset=utf-8');
    if (failedCount === 0) showToast(`已导出摘录篮 ${full.length} 篇到 JSON`);
  });
});

// —— 回到顶部 ——
window.addEventListener('scroll', () => {
  if (els.backTop) els.backTop.hidden = window.scrollY < 400;
}, { passive: true });
if (els.backTop) {
  els.backTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
}

// —— 全局快捷键与浏览器返回键 ——
document.addEventListener('keydown', (e) => {
  const dialog = !els.basketModal.hidden ? els.basketModal : !modal.el.hidden ? modal.el : null;
  if (dialog && e.key === 'Tab') {
    const controls = [...dialog.querySelectorAll('button:enabled, input:enabled, a[href]')]
      .filter(el => el.getClientRects().length);
    const first = controls[0], last = controls[controls.length - 1];
    if (!dialog.contains(document.activeElement) || document.activeElement === (e.shiftKey ? first : last)) {
      e.preventDefault();
      (e.shiftKey ? last : first)?.focus();
    }
  }
  if (e.key === 'Escape' && !els.basketModal.hidden) {
    closeBasketModal();
    return;
  }
  if (e.key === 'Escape' && !modal.el.hidden) {
    if (document.activeElement === els.mFindQ && els.mFindQ.value) {
      els.mFindQ.value = '';
      els.mFindClear.hidden = true;
      if (modal.doc) modal.renderBody((modal.doc.body || '').trim(), '');
      els.mFindQ.blur();
      return;
    }
    modal.close();
    return;
  }
  const tag = (document.activeElement && document.activeElement.tagName) || '';
  const inField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable;
  if (!modal.el.hidden && !inField) {
    if (e.key === 'ArrowLeft') { e.preventDefault(); modal.stepResult(-1); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); modal.stepResult(1); return; }
  }
  if (e.key === '/' && modal.el.hidden && els.basketModal.hidden && !inField) {
    e.preventDefault();
    els.q.focus();
    els.q.select();
  }
});

window.addEventListener('popstate', () => {
  const p = new URL(location.href).searchParams;
  const nextQ = p.get('q') || '';
  const nextGame = (p.get('game') || '').toLowerCase();
  const nextType = p.get('type') || '';
  const nextSort = p.get('sort') || 'relevance';
  const nextNative = p.get('native') === '1';
  const windowParams = pageWindow(p);
  const changed = nextQ !== state.q || nextGame !== state.game || nextType !== state.type
    || nextSort !== state.sort || nextNative !== state.nativeOnly
    || windowParams.offset !== state.offset || windowParams.shown !== Math.max(20, state.items.length);

  state.q = nextQ;
  state.game = nextGame;
  state.type = nextType;
  state.sort = nextSort;
  state.nativeOnly = nextNative;
  els.q.value = state.q;
  els.sortSelect.value = state.sort;
  els.nativeOnly.checked = state.nativeOnly;
  updateSearchInputUi();
  renderGameFilters();
  renderFilters();

  const docId = p.get('doc');
  if (docId) {
    modal.open(docId, { pushHistory: false });
  } else {
    modal.close({ fromPop: true });
  }
  if (changed) runQuery({ sync: false, ...windowParams });
});

// —— 主题切换 ——
function getTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}
function applyThemeLabel() {
  const t = getTheme();
  const label = document.getElementById('tt-label');
  if (label) label.textContent = t === 'light' ? '深色' : '浅色';
  if (els.themeToggle) els.themeToggle.setAttribute('aria-pressed', String(t === 'light'));
}
function toggleTheme() {
  const next = getTheme() === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('kb-theme', next); } catch (_) {}
  applyThemeLabel();
}

// —— 初始化 ——
const params = new URL(location.href).searchParams;
state.sharecode = params.get('sharecode') || '';
state.game = (params.get('game') || '').toLowerCase();
state.type = params.get('type') || '';
state.q = params.get('q') || '';
state.sort = ['relevance', 'length', 'date', 'title'].includes(params.get('sort')) ? params.get('sort') : 'relevance';
state.nativeOnly = params.get('native') === '1';
const initDoc = params.get('doc');

if (state.q) els.q.value = state.q;
els.sortSelect.value = state.sort;
els.nativeOnly.checked = state.nativeOnly;
updateSearchInputUi();
updateBasketUi();

applyThemeLabel();
if (els.themeToggle) els.themeToggle.addEventListener('click', toggleTheme);

loadStats();
if (state.q.trim() || state.game || state.type) {
  runQuery({ sync: false, ...pageWindow(params) });
} else {
  renderHome();
}
if (initDoc) {
  modal.open(initDoc, { pushHistory: false });
}
