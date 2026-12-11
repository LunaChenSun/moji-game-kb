'use strict';

/*
 * 检索回归基线 + 产物一致性门禁。
 *
 * 用法：
 *   node tests/regression.js             # 回归 + 一致性（无版本产物只告警）
 *   node tests/regression.js --strict    # 发布门禁：无版本产物也判失败
 *
 * 纪律：用例只写「最小不变量」（必须命中 / 必须不命中 / 结果必须属于某游戏），
 * 不写精确条数——数据更新会让条数漂移，那样分不清是数据变了还是逻辑错了。
 * 新增游戏时，下面的循环会自动为它生成一条跨游戏隔离用例。
 */

const fs = require('fs');
const path = require('path');
const { createSearcher } = require('../src/search');
const { GAMES } = require('../src/schema');
const { verify } = require('../src/artifact-manifest');

const ROOT = path.join(__dirname, '..');
const STRICT = process.argv.includes('--strict');

function textOf(r) {
  return `${r.name || ''}${r.title || ''}`;
}
function hasEntity(o, re) {
  return o.results.some((r) => re.test(textOf(r)));
}

const CASES = [
  {
    name: '英文单词能命中正文 400 字之后的原文',
    q: 'Summerland', opts: { game: 'gi', type: 'book' },
    check: (o) => o.results.some(r => r.id === 'gi:genshintextcn:book:菲谢尔皇女夜谭'
      && r.matchInBody && /Summerland/i.test(r.snippet)),
  },
  {
    name: '同一游戏同一官方原帖只展示一次',
    q: '米提亚顾问的观察记录', opts: { game: 'gi' },
    check: (o) => o.results.filter(r => String(r.url).endsWith('/79426997')).length === 1,
  },
  {
    name: '中文精准：安比在原神下 0 条',
    q: '安比', opts: { game: 'gi' },
    check: (o) => o.total === 0,
    hint: '修复前会命中 1305 条',
  },
  {
    name: '容错不越界：安比不得误中安柏',
    q: '安比', opts: { game: 'gi' },
    check: (o) => !hasEntity(o, /安柏/),
    hint: '拼音约束把 anbi≠anbai 的模糊命中过滤掉',
  },
  {
    name: '跨游戏隔离：安比在绝区零下命中且首条是安比',
    q: '安比', opts: { game: 'zzz' },
    check: (o) => o.total > 0 && o.results.every((r) => r.game === 'zzz') && /安比/.test(textOf(o.results[0])),
  },
  {
    name: '正常查询未被精准化误杀：安柏在原神下仍有结果',
    q: '安柏', opts: { game: 'gi' },
    check: (o) => o.total > 0 && o.results.every((r) => r.game === 'gi'),
  },
  {
    name: '错别字容错：苛莉 → 可莉',
    q: '苛莉', opts: {},
    check: (o) => hasEntity(o, /可莉/),
    hint: '同音 keli，pyf 约束生效',
  },
  {
    name: '拼音精确：keli → 可莉',
    q: 'keli', opts: {},
    check: (o) => hasEntity(o, /可莉/),
  },
  {
    name: '英文名：Klee → 可莉',
    q: 'Klee', opts: {},
    check: (o) => hasEntity(o, /可莉/),
  },
  {
    name: '英文 / 跨游戏：March 7th',
    q: 'March 7th', opts: {},
    check: (o) => o.total > 0 && o.results.some((r) => /March 7th/i.test(textOf(r))),
  },
  {
    name: '中文资讯：权益升级',
    q: '权益升级', opts: {},
    check: (o) => o.total > 0,
  },
  {
    name: 'limit 上界收敛到 50',
    q: '可莉', opts: { limit: 999 },
    check: (o) => o.results.length > 0 && o.results.length <= 50,
  },
  {
    name: '超长查询不挂起且结构完整',
    q: '角色'.repeat(100), opts: {},
    check: (o) => Array.isArray(o.results) && Number.isFinite(o.total) && o.ms < 10000,
  },
  {
    name: '空格多词中文：可莉 蒙德 命中可莉',
    q: '可莉 蒙德', opts: {},
    check: (o) => o.total > 0 && hasEntity(o, /可莉/),
  },
  {
    name: '空格多词中文：钟离 璃月 命中 > 0',
    q: '钟离 璃月', opts: {},
    check: (o) => o.total > 0,
  },
  {
    name: '深层正文召回：特瓦林 命中捕风的异乡人',
    q: '特瓦林', opts: { game: 'gi', limit: 50 },
    check: (o) => o.results.some((r) => r.id === 'gi:yatta:quest:1001'),
  },
  {
    name: '深层正文召回：法厄同 命中合作者档案',
    q: '法厄同', opts: { game: 'zzz', limit: 50 },
    check: (o) => o.results.some((r) => r.id === 'zzz:zzzstory:information/workbench/archive.md'),
  },
  {
    name: '拼音首字母 pyi：kl 前 5 条含可莉',
    q: 'kl', opts: {},
    check: (o) => o.results.slice(0, 5).some((r) => /可莉/.test(textOf(r))),
  },
  {
    name: '拼音首字母 pyi：ab@zzz 首条为安比且收敛',
    q: 'ab', opts: { game: 'zzz' },
    check: (o) => o.total > 0 && o.total <= 30 && /安比/.test(textOf(o.results[0])),
  },
  {
    name: '拼音首字母 pyi：zl 前 3 条含钟离',
    q: 'zl', opts: {},
    check: (o) => o.results.slice(0, 3).some((r) => /钟离/.test(textOf(r))),
  },
  {
    name: '版本号不串：1.4版本 不误中 4.7版本商店上新',
    q: '1.4版本', opts: {},
    check: (o) => !o.results.some((r) => /4\.7版本商店上新/.test(r.title || '')),
  },
  {
    name: '别名导航：雷神 首条命中雷电将军',
    q: '雷神', opts: { game: 'gi' },
    check: (o) => o.total > 0 && /雷电将军/.test(textOf(o.results[0])),
  },
  {
    name: '别名导航：草神 首条命中纳西妲',
    q: '草神', opts: { game: 'gi' },
    check: (o) => o.total > 0 && /纳西妲/.test(textOf(o.results[0])),
  },
  {
    name: '繁体检索：鍾離 命中钟离',
    q: '鍾離', opts: { game: 'gi' },
    check: (o) => hasEntity(o, /钟离/),
  },
  {
    name: '繁体检索：萬葉 命中枫原万叶',
    q: '萬葉', opts: { game: 'gi' },
    check: (o) => hasEntity(o, /枫原万叶/),
  },
  {
    name: '星铁中文：三月七 命中 hsr 角色',
    q: '三月七', opts: { game: 'hsr' },
    check: (o) => o.total > 0 && o.results.some((r) => r.type === 'character_intro' && /三月七/.test(textOf(r))),
  },
  {
    name: '星铁中文：流萤 命中 hsr 角色',
    q: '流萤', opts: { game: 'hsr' },
    check: (o) => o.total > 0 && o.results.some((r) => r.type === 'character_intro' && /流萤/.test(textOf(r))),
  },
  {
    name: '星铁中文：黄泉 命中 hsr 角色',
    q: '黄泉', opts: { game: 'hsr' },
    check: (o) => o.total > 0 && o.results.some((r) => r.type === 'character_intro' && /黄泉/.test(textOf(r))),
  },
  {
    name: '明日方舟：阿米娅 命中 ark 干员档案',
    q: '阿米娅', opts: { game: 'ark' },
    check: (o) => o.total > 0 && o.results.some((r) => r.type === 'operator' && /阿米娅/.test(textOf(r))),
  },
  {
    name: '英文模糊收紧：Kafka 不得误中凯亚',
    q: 'Kafka', opts: {},
    check: (o) => !hasEntity(o, /凯亚/),
  },
  {
    name: '排除词语法：可莉 -活动 结果不含活动',
    q: '可莉 -活动', opts: { game: 'gi', limit: 20 },
    check: (o) => o.total > 0 && o.results.every((r) => !/活动/.test(`${r.title || ''}${r.name || ''}${(r.tags || []).join('')}`)),
  },
  {
    name: '排序模式：sort=length 按字数降序',
    q: '可莉', opts: { game: 'gi', sort: 'length', limit: 10 },
    check: (o) => o.results.length >= 2 && (o.results[0].bodyLen || 0) >= (o.results[1].bodyLen || 0),
  },
];

// 声明的每个游戏都自动纳入隔离用例；新增游戏无需改测试
for (const g of Object.keys(GAMES)) {
  CASES.push({
    name: `跨游戏隔离：game=${g} 的结果必须全部属于 ${g}`,
    q: '可莉', opts: { game: g, limit: 50 },
    check: (o) => o.results.every((r) => r.game === g),
  });
}

function main() {
  const v = verify();
  console.log(`产物一致性：${v.status}  buildId=${v.buildId}  docCount=${v.docCount ?? '未知'}`);
  for (const w of v.warnings) console.log(`  ! ${w}`);
  for (const i of v.issues) console.log(`  ✗ ${i}`);
  let gateFailed = v.status === 'failed';
  if (STRICT && v.status === 'unversioned') {
    console.log('  ✗ strict 模式不允许无版本产物，请先重建索引');
    gateFailed = true;
  }

  const mini = JSON.parse(fs.readFileSync(path.join(ROOT, 'kbindex', 'mini.json'), 'utf8'));
  const lite = JSON.parse(fs.readFileSync(path.join(ROOT, 'kbindex', 'docs.json'), 'utf8')).docs;
  const fullDocs = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'processed', 'documents.json'), 'utf8'));
  const related = JSON.parse(fs.readFileSync(path.join(ROOT, 'kbindex', 'related.json'), 'utf8'));
  const searcher = createSearcher({ mini, docs: lite, fullDocs });

  const extraChecks = [
    {
      name: '分页互斥：可莉 offset=0 与 offset=5 结果不重叠',
      run: () => {
        const p0 = searcher.search('可莉', { limit: 5, offset: 0 });
        const p1 = searcher.search('可莉', { limit: 5, offset: 5 });
        const ids0 = new Set(p0.results.map((r) => r.id));
        const ok = p0.results.length === 5 && p1.results.length > 0 && p1.results.every((r) => !ids0.has(r.id));
        return { ok, actual: `p0=${p0.results.length}, p1=${p1.results.length}` };
      },
    },
    {
      name: '产物质量：related.json 跨游戏条目 === 0',
      run: () => {
        const gameOf = new Map(lite.map((d) => [d.id, d.game]));
        let cross = 0;
        for (const [srcId, list] of Object.entries(related)) {
          const sg = gameOf.get(srcId);
          for (const x of list) {
            const dg = gameOf.get(x.id);
            if (sg && dg && sg !== dg) cross++;
          }
        }
        return { ok: cross === 0, actual: `cross=${cross}` };
      },
    },
    {
      name: '产物质量：documents.json 无残留 <color= / {NICKNAME} / (test)$HIDDEN',
      run: () => {
        let color = 0, nick = 0, dbg = 0;
        for (const d of fullDocs) {
          if (/<color=/i.test(d.body || '')) color++;
          if (/\{NICKNAME\}/.test(d.body || '')) nick++;
          if (/^\s*\(test\)|\$HIDDEN/i.test(d.title || '')) dbg++;
        }
        return { ok: color === 0 && nick === 0 && dbg === 0, actual: `color=${color}, nick=${nick}, dbg=${dbg}` };
      },
    },
    {
      name: '产物质量：documents.json 零空正文且零裸内部 ID 标题',
      run: () => {
        let empty = 0, rawId = 0;
        for (const d of fullDocs) {
          if (!d.body || !String(d.body).trim()) empty++;
          if (/^(可读文本 · [A-Za-z]+\d|过场对话 · Cs|Humen_\d|Monster_\d)/.test(d.title || '')) rawId++;
        }
        return { ok: empty === 0 && rawId === 0, actual: `empty=${empty}, rawId=${rawId}` };
      },
    },
    {
      name: '产物质量：五款游戏（含 ark 明日方舟 >= 350 篇）均已入库且星铁结构化条目 100% 含中文标题',
      run: () => {
        const byGame = {};
        let hsrNoCjk = 0;
        for (const d of fullDocs) {
          byGame[d.game] = (byGame[d.game] || 0) + 1;
          if (d.game === 'hsr' && d.source === 'hsr_data' && !/[\u4e00-\u9fa5]/.test(d.title || '')) hsrNoCjk++;
        }
        const allPresent = Object.keys(GAMES).every((g) => (byGame[g] || 0) > 0);
        const ok = allPresent && (byGame.ark || 0) >= 350 && hsrNoCjk === 0;
        return { ok, actual: `byGame=${JSON.stringify(byGame)}, hsrNoCjk=${hsrNoCjk}` };
      },
    },
  ];

  let passed = 0;
  const failed = [];
  console.log('');
  for (const c of CASES) {
    let out = null;
    let ok = false;
    let err = '';
    try {
      out = searcher.search(c.q, c.opts);
      ok = c.check(out);
    } catch (e) {
      err = e.message;
    }
    if (ok) {
      passed++;
      console.log(`[PASS] ${c.name}`);
    } else {
      failed.push(c.name);
      const actual = out
        ? `total=${out.total} top=${out.results.slice(0, 3).map(textOf).join(' / ') || '(空)'}`
        : 'n/a';
      console.log(`[FAIL] ${c.name}${err ? ' — ' + err : ''}\n       实际: ${actual}${c.hint ? '\n       说明: ' + c.hint : ''}`);
    }
  }
  for (const ec of extraChecks) {
    let res = { ok: false, actual: 'n/a' };
    let err = '';
    try { res = ec.run(); } catch (e) { err = e.message; }
    if (res.ok) {
      passed++;
      console.log(`[PASS] ${ec.name}`);
    } else {
      failed.push(ec.name);
      console.log(`[FAIL] ${ec.name}${err ? ' — ' + err : ''}\n       实际: ${res.actual}`);
    }
  }

  const totalCases = CASES.length + extraChecks.length;
  console.log(`\n结果：${passed}/${totalCases} 通过；产物门禁：${gateFailed ? '未通过' : '通过'}`);
  if (failed.length || gateFailed) {
    console.log('门禁未通过，不应发布。');
    process.exit(1);
  }
}

main();
