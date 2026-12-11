# 墨籍 · 多游戏文字资料库 — 项目交接文档

> 面向接手本项目的人或 AI。**当前状态按 2026-11-26 的实际代码与产物同步**；下文凡保留 9,486 篇、`buildId=20261122144230-f1970434`、40/40、15/15 等旧值，均为 **11-22 修复前基线**，按交接报告要求原样保留供对照（见 §0、§11）。
>
> **一句话现状（11-26）**：只读的多游戏文字检索站，原始采集记录 **9,486 条**，按同游戏官方帖子 ID 合并 11 组后对外可检索 **9,475 篇**；本轮 17 项缺陷已修复并逐项复测，新增 4 项自动化用例，门禁 **42/42 回归 + 17/17 冒烟 + 产物一致性全绿**（本次实跑）。修复与重建索引均在**本地工作区、尚未提交 Git**（HEAD 仍 `1b8a257`，`src/catalog.js` 未跟踪），**未上线**，公网链接仍为下线状态（404）。
>
> 架构决策与取舍过程见工作区根 `genshin-kb-架构优化评估-2026-11-10.md`。该评估文档第 2 章是 v2 阶段快照，当前实现以**本文**为准；11-19 / 11-22 / 11-26 的升级与实测结果分别记在该文「后续变更同步」附录与本文 §11。
>
> **本次同步依据（11-26）**：历史测试修复交接报告与缺陷报告。已先核对当前 Git 工作区与 `kbindex/manifest.json`，再核对原始记录数 / 对外馆藏数 / 索引覆盖数，并实跑 `npm.cmd run deploy:check`（42/42 + 17/17 + 一致性 ok，服务 426 ms 可响应）。
>
> **修复前基线（11-22，保留原文要点）**：5 款游戏共 9,486 篇文档，零空正文、零裸内部 ID 标题，已完成检索智能增强、星铁双语补全、明日方舟接入、研究者工作台前端升级、gzip 压缩、增量新闻脚本及本地 Git 初始化，门禁 40/40 + 15/15；按用户要求未重新发布上线。
>
> **11-22 复核补注（保留，属修复前基线）**：本文由另一路于 22:52 完成同步；本次复核修正了 3 处过时事实（清洗前备份已清、`mini.json` 体积与联想覆盖已随 ark 入库变化、星铁中文标题的统计口径），并标出一处数字分歧。浏览器端到端交互数据来自该轮实测记录，本次未重复实测。

---

## 0. 现状速览

| 项 | 当前值（11-26） |
| --- | --- |
| 原始采集记录 | **9,486 条**（`data/processed/documents.json`，11-22 起未改动；**修复前基线同为 9,486**） |
| 对外可检索馆藏 | **9,475 篇**：gi 5684 / zzz 1770 / ww 1246 / hsr 384 / ark 391。`src/catalog.js` 按同游戏官方帖子 ID 合并 **11 组**（gi 5 + zzz 6），与原始记录相差 11 篇；11-22 的 9,486 篇为合并前基线 |
| 索引覆盖 | `docs.json` / `mini.json` / `related.json` 均 **9,475**；联想 `mapped 9475 / missing 0`，跨游戏污染 0（11-22 基线为 9,486/9,486） |
| 当前产物批次 | `buildId=20261126033909-02193d1e`（builtAt 2026-11-26T03:39:09.753Z），`manifest.json` version 2；11-22 的 `20261122144230-f1970434` 为修复前基线 |
| 产物体积 | documents 41,655,207 B / docs 11,585,157 B / **mini 23,513,150 B** / related 5,098,635 B（11-22 基线见 §6） |
| 语料完整度 | 原始记录 **空正文 0 篇 / 裸内部 ID 标题 0 篇 / 同游戏重名碰撞 0 组**；展示层另有标题 `##` 清理与未解析变量兜底（§3、§11） |
| 门禁 | `npm.cmd run deploy:check` = 回归 **42/42** + 冒烟 **17/17** + 产物一致性 ok（11-26 实跑）；**修复前基线 40/40 + 15/15** |
| 分阶段启动 | 服务 **426 ms** 内可响应；索引加载期间 `/api/stats` 1–2 ms 无阻塞；Worker 后台建索引（11-26 冒烟实测；11-22 基线 417 ms） |
| 版本控制 | `master` / HEAD `1b8a257`；17 个文件已修改未提交 + `src/catalog.js` 未跟踪；`HANDOFF.md` 的既有改动来自本轮之前，归属需单独核对 |
| **线上状态** | **已下线**（历史云端演示实例已取消发布，当前仅本地运行；代码与数据已按开源规范分离，详见 `README.md`） |

> **两处口径说明（11-22 复核，属修复前基线口径；仍适用于原始 9,486 条记录）**：① 星铁「结构化条目 100% 含中文标题」是门禁口径（只校验 `source === 'hsr_data'`）；若按「`title` 含汉字」统计全部 324 篇 hsr 结构化条目，则为 **322 篇**，另 2 篇是联动角色 `Saber` / `Archer` 的英文代号标题（`source=community_db`）。② 纯图 / 视频官方资讯统一填入媒体提示文案并标 `meta.bodyAvailable:false`，当前实测 **103 篇**（全部 `official_news`）；11-22 同步文本记为 98 篇，属口径 / 时点差异，**以代码实测为准**。

---

## 1. 用户已确认的前提（**不要推翻**）

1. **定位**：多游戏文字资料库，解决「查阅文件信息」；几十人规模、低并发、只读。不要上多实例、编排、CDN、鉴权、语义检索。
2. **开放是设计意图**：开放 API 与可枚举全文接口**默认允许第三方把全库数据爬走**。不要加鉴权、不要做软隔离、不要把「声明与实现矛盾」当缺陷。
3. **措辞与限速保持原样**：代码里三处写着「禁止整库抓取」（`server.js` 的 `KB_IP_META.license`、`frontend/app.js` 的 `IP_NOTICE` 与导出 `license` 字段）与第 2 条冲突，但用户已明确说「不必」改。限速 `200 次 / 60 秒 / 每 IP` 也不动。
4. **不擅自改动原件**：凡修改或补充原件内容（题目、表格、标注、措辞、格式等），先问、确认后再动。
5. **事实准确性优先**：结论要交叉核实；来源有分歧要标出来，不臆造。
6. **评测／交付偏好**：极简、该列表就列表；交付前必须实跑验证。

---

## 2. 工程结构

工程根目录：`<repo-root>`（外部上游语料缓存目录默认位于 `../sources`，可通过环境变量 `SOURCES_BASE` 覆写）。

```
genshin-kb/
├── package.json               # commonjs；scripts 见 §4
├── server.js                  # HTTP 入口：路由、静态托管、分阶段启动、限速、安全头、异常防护
├── src/
│   ├── schema.js              # 统一 Schema + GAMES/SOURCES/CONTENT_TYPES + makeDoc/isRetained
│   ├── t2s.js                 # 繁简转换映射表（索引期与查询期共用）
│   ├── aliases.js             # 多游戏角色别名/称号/俗称映射表（雷神/草神/萨姆/卡夫卡等）
│   ├── tokenizer.js           # 繁简归一 + 段内双字 bigram、版本号 token、拉丁词容错策略
│   ├── pinyin.js              # CJK→拼音：full / flat(pyf) / initials(pyi)
│   ├── search-contract.js     # ★检索契约：FIELDS/STORE/BOOST/PYF_BOOST/PYI_BOOST/TYPE_WEIGHT + 指纹
│   ├── search.js              # 两路检索 + -排除词 + 别名置顶 + 原生过滤/排序 + 完整正文扫描 + KWIC
│   ├── search-worker.js       # 后台线程：异步重建索引并响应检索消息
│   ├── search-cli.js          # 命令行检索（调试）
│   ├── clean-corpus.js        # ★幂等语料深度清洗/补全/消歧工具（离线，含备份）
│   ├── catalog.js             # ★11-26 新增展示目录层：同帖合并 / 标题清理 / 变量兜底（原始记录不动）
│   ├── collect-all.js         # ★统一采集/合并入口 + 发布门禁 + sourceBaselines
│   ├── refresh-news.js        # ★官方资讯一键增量刷新（officialextra/hsrnews/zzznews + 建索引 + strict 回归）
│   ├── build-index.js         # ★全量构建：catalogDocuments() + 拆分产物 + 别名注入 + 分组联想预计算
│   ├── artifact-manifest.js   # ★产物清单生成/校验，verify({returnParsed:true}) 复用读盘
│   └── collectors/            # registry.js + 各游戏/来源采集器 + _shared.js（清洗共用）
├── data/processed/
│   ├── documents.json         # ★全量统一文档，含完整正文（9,486 条原始记录 / 对外 9,475 篇）
│   └── collect-report.json    # 采集留痕（篇数/异常/基线/门禁结论）
├── kbindex/
│   ├── docs.json              # 轻量元数据（主线程启动只读这个）
│   ├── mini.json              # MiniSearch 倒排索引（STORE=[] 后已瘦身）
│   ├── related.json           # 预计算相关文献映射（同游戏隔离）
│   └── manifest.json          # ★buildId / 四份产物 sha256 / 契约指纹 / 联想覆盖
├── frontend/
│   ├── index.html             # 5 游戏探索首页 + 检索/浏览视图 + 摘录篮 & 阅读器弹窗
│   ├── app.js                 # 三模式状态机、TOC/对白角色筛选、上下篇切换、跨查询摘录篮、排序过滤
│   ├── style.css              # 暖墨底 / 宣纸浅色 / 朱砂单强调，纯系统字体零外链
│   ├── favicon.svg            # 消除 /favicon.ico 404
│   └── robots.txt
└── tests/
    ├── regression.js          # 42 条检索回归 + 产物质量基线（只记最小不变量；11-26 新增 4 条）
    └── smoke.js               # 17 项在线冒烟（含 ark 浏览、sort/nativeOnly、gzip、优雅关闭；11-26 新增 2 项）
```

**已删除的历史文件**（别再找）：`pipeline.js`、`zzz-merge.js`、`merge-*.js`、`out/` 目录、旧合并索引 `index.json`（现拆成 `docs.json` + `mini.json`）。

### 采集器注册表（`src/collectors/registry.js`）

| 游戏 | 已注册采集器 |
| --- | --- |
| `gi` | `genshindb`、`genshintextcn`、`officialnews`、`yattacorpus`、`readable`\*、`subtitle`\*、`officialextra`\*（`crossGame`） |
| `zzz` | `zzzdata`、`zzznews`、`zzztext`、`zzzstory` |
| `hsr` | `hsrdata`（`honkai-star-rail-db` + 本地 `sources/StarRailRes` 中文双语对齐）、`hsrnews`（米游社 gids=6，中文资讯） |
| `ww` | `wwdata`（WutheringData 解包仓库，含生物/技能中文命名美化） |
| `ark` | `arkdata`（`sources/ArknightsGameData/handbook_info_table.json` / GitHub Raw 干员档案，PRTS 为备选） |

\* 标记 `incremental: true`，由 `collect-all.js` 自动纳入 0 篇白名单（无新内容属正常，不判硬失败）。加新游戏只需登记一行 + 提供 `exports.collect(existingDocs)`，不用改合并逻辑。

---

## 3. 数据流

**离线（手工触发）**

```
registry → 各采集器 → Schema 归一(makeDoc) → collect-all 合并/过滤/门禁
   → data/processed/documents.json（备份 + 原子 rename；原始采集记录，不改写）
   → [可选] clean-corpus.js 一次性清洗/迁移
   → catalogDocuments() 生成展示目录（同帖合并 / 标题清理 / 变量兜底）
   → build-index.js 全量重建 → kbindex/{docs,mini,related,manifest}.json
```

- 合并：**incoming 优先覆盖同 id，其余现有文档全部保留**；`--game=xxx` 只跑该游戏（含跨游戏采集器）。
- 采集门禁：硬失败（采集异常、非增量源 0 篇、较上期下降 >50%）→ `publishable=false`、退出码 1、**不写 `documents.json`**，报告照常落盘；「声明游戏无数据」只告警不阻断。`collect-report.json` 用 `sourceBaselines` 保留各源最近一次成功基线，单游戏运行不会冲掉其它源基线；自动备份只保留最近 3 份。
- 落盘前校验采输出：未知枚举、缺失/重复 id 判硬失败；新增空 body 只作带清单的告警。
- **展示目录层（11-26 新增 `src/catalog.js`）**：`catalogDocuments()` 只在 `build-index.js` / `server.js` / `artifact-manifest.js` 读盘后生成展示副本，**不改 `documents.json` 原始记录**；同游戏同 `meta.post_id` 的官方资讯合并为一条（保留正文更完整的一份，旧 ID 写入 `alternateIds` 供深链与旧摘录归并）；展示标题去掉字面量 `##` 章节标记；`{ABYSSWAR#\d+}` 一类未解析变量在展示层兜底为「〔人数未提供〕」。原始记录保留供查证。
- **采集失败处理（11-26 加固）**：① 详情返回 `retcode=1034` / `fetchError` 的降级稿不得覆盖已入库的完整正文；该批详情全失败时脚本退出 1、工作副本不写降级稿。② `sourceBaselines` 只记最近一次**成功**基线，失败轮不得覆盖（连续两次只返回同一批 80 篇仍以 391 为基线、两轮均退出 1）。③ `incremental:true` 来源允许 0 篇与 1 篇，不再因自然波动被「下降 >50%」误判。④ 三个资讯列表请求全部断网时 `refresh-news.js --dry-run` 退出 1，不再把「读不到」报成「0 条新资讯」。
- `clean-corpus.js` 是**一次性幂等迁移**，已在 11-19 执行：9208 → 9096（剔除 17 篇 `(test)/$HIDDEN` 与 95 篇同游戏完全重复 `(title, body)`），清洗 1890 篇正文残留的 `<color=...>`、`{NICKNAME}`、`{PlayerName}`、`{M#}/{F#}`、`{RUBY#}`、`PLAYERAVATAR/MATEAVATAR`、对白行首 `#`；修正 122 篇 gi 角色故事分类、离线刷新 324 篇 hsr、为 146 篇 ww 语音补标题/标签。清洗前备份 `documents.pre-clean-2026-11-19T14-35-48-033Z.json` 已在 11-22 随 `documents.pre-*` 临时备份一并清理（`.gitignore` 已忽略该模式，当前 `data/processed/` 下无 `pre-*` 备份）。

**在线（分阶段启动）**

```
server.js → verify({returnParsed:true}) 校验并复用读盘（主线程轻量加载 11 ms）
   → 立即 listen，首页 / stats / browse / doc 详情 / health 全部可用
   → 同时启动 search-worker.js，独立线程读 mini.json 并 createSearcher（约 5.6 s）
   → 收到 ready 后 indexReady=true，开放 /api/search
```

- 索引未就绪时 `/api/search` 返回 **503 + `ready:false`**，前端显示「索引正在加载」并每 1.5 秒自动重试。**关键**：MiniSearch 反序列化是同步 CPU 密集操作，只在主线程 `setImmediate` 延后照样阻塞事件循环，必须用 Worker。
- 检索请求经 `postMessage` 转发给 worker；完整正文随 `indexData.fullDocs` 一并载入，供深层正文精确扫描与 KWIC 摘录。结果回传后由主线程 `withRelated()` 拼联想（**已修复「全部游戏」下未按首条结果游戏隔离的漏洞**）。11-26 起无效 `game` 参数保留原值并返回 0 条，不再静默清空为全库；`/api/doc/:id` 兼容 `alternateIds` 旧 ID，旧分享链接仍可读到完整正文。
- 产物契约：`manifest.json` 记 buildId、四份产物字节数 + sha256、检索契约指纹、联想覆盖；启动期逐项校验，**不一致拒绝启动并指出差异**；清单缺失降级 `unversioned` 只告警；v1 旧清单明确报「请重建索引」。契约指纹一改，旧索引即被拒。
- 任何数据更新都必须**重建索引 → 跑门禁 → 重新发布（重启进程）**才生效；在线侧启动后不感知磁盘变化。

---

## 4. 运行与部署

| 目的 | 命令 |
| --- | --- |
| 装依赖 | `npm install` |
| 采集（全量 / 单游戏） | `node src/collect-all.js` ／ `node src/collect-all.js --game=ark` |
| 仅刷新官方资讯并重建门禁 | `npm run refresh:news`（支持 `--dry-run` / `--skip-build`） |
| 只验证不写盘 | `node src/collect-all.js --game=ww --dry-run` |
| 全量重建索引 | `npm run build-index` |
| 只重建检索索引 | `SKIP_RELATED=1 npm run build-index`（复用旧联想，**新增文档时不要用**） |
| 回归测试 | `npm test`（42 条；修复前 40 条） |
| 在线冒烟 | `npm run smoke`（17 项；修复前 15 项） |
| 语料快照打包 / 恢复 | `npm run data:pack` ／ `npm run data:unpack -- <file.json.gz> --build` ／ `npm run data:status` |
| **发布前门禁** | `npm run deploy:check`（strict 回归 + 冒烟 + 一致性）；11-26 实跑 **42/42 + 17/17 + ok** |
| 本地起服 | `npm start`（默认 `PORT=8787`，可设 `BIND_HOST=127.0.0.1`） |
| 命令行检索 | `npm run search -- "keli"` |

**部署说明**：若部署到反向代理/托管平台，启动命令为 `node server.js`，服务监听 `PORT`（默认 `8787`），本地运行推荐设置 `BIND_HOST=127.0.0.1`。**未获用户明确授权不得执行公网发布或推送远端**。

**网关约束**：平台 Gateway 对 `/api/*` 逐个校验 sharecode，不带就 403（返回 HTML 而非 JSON）。前端所有 API 请求必须走 `apiUrl()` 带上 sharecode，不能只依赖首次访问种下的 cookie（第三方 iframe 里 cookie 会被拦）。

**健康检查**：`GET /api/health` 返回 `ok / ready / indexReady / indexStatus / buildId / docCount / consistency / related / uptimeSec`。平台会周期性回收并重启进程，重启后短暂出现 `indexStatus=loading`、`uptimeSec` 变小属正常。

---

## 5. API 与前端

| 端点 | 说明 |
| --- | --- |
| `GET /api/search?q=&game=&type=&limit=&offset=&sort=&nativeOnly=` | 检索（支持 `-排除词`、繁简同搜、角色别名置顶、`sort=relevance\|length\|date\|title`、`nativeOnly=1`）；`limit` 1–50 默认 20，未就绪 503；11-26 起无效 `game` 保留原值并返回 0 条，不再静默扩大为全库 |
| `GET /api/browse?game=&type=&limit=&offset=&sort=&nativeOnly=` | 分类分页浏览，支持同套过滤排序，**不依赖 Worker**，进程刚起即可秒级响应 |
| `GET /api/stats` | 类型 / 游戏 / 分游戏统计 |
| `GET /api/doc/:id` | 单篇完整文档（未截断正文）+ **同游戏相关文献**；id 是字符串，须 `encodeURIComponent` |
| `GET /api/health` | 就绪探针 |
| `GET /`、`/app.js`、`/style.css`、`/favicon.svg` | 静态托管，`no-cache`；`/favicon.ico` 无文件时返回 204 |

所有 JSON 响应注入 `buildId`；静态文本与 >2 KB JSON 响应按 `Accept-Encoding: gzip` 自动压缩（HEAD 安全）。非 `GET/HEAD` 请求返回 **405**；`/api/doc/%25` 这类异常编码返回 **404 且不崩服**（曾因重复 `decodeURIComponent` 触发未捕获 `URIError`）。安全头**不设** `X-Frame-Options` 与 CSP `frame-ancestors`（应用卡片/内置预览以 iframe 打开，设了会白屏；写成 `*` 也不够，因为 `*` 不匹配 `file://` 父页面）。进程内限速 `200/60s/每 IP`。

**前端三模式状态机**（`home` / `search` / `browse`）：

- **首页探索**：快捷检索示例（含 `-排除词` 示例）、本地检索历史（`localStorage` 最多 6 条）、5 游戏分馆藏总览卡片（`gi/hsr/zzz/ww/ark` 篇数 + 高频类型入口，点击直达分类浏览）。
- **命令式检索栏**：`/` 快速聚焦、`Esc` 清空/关闭；支持「仅原生设定」与排序下拉（相关性 / 字数 / 收录日期 / 标题）；类型按当前游戏频次排序默认展示前 8 项，其余收进「更多类型 (+N) ▾」，390px 窄屏使用紧凑占位符零截断。
- **结果卡片**：标题与 KWIC 摘录安全 `<mark>` 高亮、深层正文命中「正文深处命中」徽标、数值推演角标、☆ 跨查询摘录收藏按钮、「加载更多」增量分页、4 并发批量导出（失败警告 + 文件名清洗）。
- **书籍级阅读器 Reading Sheet**：桌面宽幅 / 移动端全屏抽屉；游戏、类型、官方标识、中文来源、收录日期、字数、标签；长文自动章节目录（TOC）与文内查找；对白文本自动生成说话人筛选条；同批检索结果 `◀`/`▶` 与 `←`/`→` 快捷键连续翻篇；跨查询摘录篮（`#basket-modal`，`kb-basket` 持久化，支持合并导出 MD/JSON）；同游戏相关文献连续跳转 + 「← 上一篇」栈返回；悬浮回到顶部按钮；`popstate` 浏览器返回键自然关闭。
- **11-26 交互修复**：搜索结果绑定 `resultContext`，慢请求下切换查询不会把导出文件标错；冷启动 503 自动重试成功后写回 `q`；`offset` 现可真实恢复分页位置（加载更多 / 直接带偏移量 / 刷新均一致）；阅读器关闭后迟到响应不再重开；详情与「按收录最新」统一用 `collectedAt`；繁体查询的标题高亮与文内查找按原字形定位；导出时全文获取失败会在文件里明确标注；摘录篮打开后键盘焦点锁在弹窗内。
- **12-07 Bento 彩色便当盒 UI 焕新与多端修补**：视觉由暖墨古籍升级为浅石磨灰网格底 + 薰衣草紫/姜黄/天蓝/酸绿/粉桃模块化 Bento 便当盒设计（默认浅色 Bento，完整保留深色夜间 Bento 切换并补齐 `color-scheme` 适配）；在 `frontend/assets/` 置入 8 张本地官方角色立绘与头像（零外链），首页升级为不对称英雄卡 + 6 角色快捷直达条 + 5 色游戏分馆网格；同步修复 ZZZ 多行对白 `{.me}` 泄漏与说话人筛选断行、超长章节目录（>12 节）默认折叠、390px 顶栏/占位符/英雄卡排版与 768px 第 5 卡孤立问题；删除 5 张未引用立绘、`src/collectors/enrich-official.js` 与 `data/raw/` 历史残留；`server.js` 补齐 `.png/.jpg/.webp/.ico` MIME 并跳过二进制图片 gzip 压缩。
- URL 参数：`sharecode`（必带）、`q`、`game`、`type`、`doc`（单篇深链）、`offset`（11-26 起可恢复位置）。视觉基因：Bento 彩色便当盒（浅灰网格默认 / 深色夜间模式），纯系统字体零外链。

---

## 6. 检索设计要点（**改这里最容易出事**）

- **中文分词**（`tokenizer.js`）：汉字按**连续段内部**切双字 bigram，不在空格/标点两侧捏造跨词伪 bigram（修复「可莉 蒙德」「钟离 璃月」多词查询 0 命中）；单字汉字段保留单字精确，多字段仅产段内 bigram；`body` 字段只产双字 bigram、不产单字，控制索引体积。
- **版本号**：拉丁/数字 token 保留带小数点形式（`1.4`、`5.0`），避免 `1.4版本` 误中 `4.7版本商店上新`。
- **短查询噪声**：`fuzzyFor` 对 1–2 字母拉丁词**关闭模糊**（≥3 字保留 0.2），中文双字保留 0.5（苛莉→可莉）。
- **拼音首字母 `pyi`**（`pinyin.js`）：新增精确首字母字段，关 prefix 与 fuzzy，`BOOST.pyi=8`、`PYI_BOOST=3.5`。实测 `kl`（24 条，前排 可莉/柯莱/可琳）、`ab`（48 条，前排 安柏/安比）、`zl`（前 3 含 钟离）恢复预期。`pyf` 紧凑全拼仍只取名称，英文名/拉丁标签**绝不经过 pinyin-pro**。
- **中文精准 + 容错**：主路 `combineWith:'AND'` + 双字 bigram + 关中文模糊；例外路 name/title 模糊后用实体名 `pyf.startsWith(查询拼音)` 约束（苛莉→可莉生效，安比→安柏过滤）。**不要退回 OR + 单字**。
- **深层正文召回**：MiniSearch 混合检索之外，对完整正文做内存精确多词扫描，解决长文档靠后位置命中不到的问题（特瓦林命中 4,741 字处《捕风的异乡人》、法厄同命中 10 万字《合作者档案》）。`buildSnippet()` 生成 190 字命中上下文（KWIC），命中位置 ≥400 字标 `matchInBody=true`。**11-26 修复**：≥5 字母的纯英文单词不再跳过深层扫描（`Summerland` 命中《菲谢尔皇女夜谭》正文第 768 字处）。
- **索引瘦身**：`STORE = []`（不存字段副本）。11-19 时 `mini.json` 由 41.35 MB 降到 21.05 MB、Worker 加载 8.1 s → 5.6 s；11-22 接入 ark 391 篇并注入别名后为 23,527,769 B（**修复前基线**）；11-26 目录合并后为 **23,513,150 B**，体积回升来自数据增长，不是退化。
- **联想**：`computeRelated()` 按游戏分组 + 亚线性 TF，构建 7–8 分钟 → 89.8 秒；跨游戏污染 1,704 对（878 篇）→ 0；当前映射覆盖 **9,475/9,475，`missing: 0`**（11-22 的 9,486/9,486 为修复前基线）。
- **单一事实来源**：`src/search-contract.js` 统一 FIELDS/STORE/BOOST/PYF_BOOST/PYI_BOOST/TYPE_WEIGHT，整份契约取 sha256 写进 manifest，改字段或权重 → 旧索引启动期被拒 → 必须重建。
- **内部 id = docs 数组下标**（`mini.addAll` 用 `i` 作 id，`search.js` 依赖 `docs[id]`），不要改成文档字符串 id。`MiniSearch.loadJS` **不会恢复 searchOptions**，必须显式重传。
- **繁简归并与别名置顶**：`t2s.js` 在分词前把繁体字归并为简体；`aliases.js` 在构建期把角色俗称/称号注入索引并由 `search.js` `resolveAliasCanonical` 置顶实体（`雷神→雷电将军`、`草神→纳西妲`、`萨姆→流萤`）；短首字母 `pyi` 检索通过 `dlFactor` 补偿多别名导致的 BM25 长度惩罚，保证 `zl` 仍稳定召回钟离前 3；英文模糊从 `0.3` 收紧为 `0.2`（`Kafka` 不误中凯亚），支持 `-排除词` 语法。
- **展示目录层与检索层分离（11-26）**：`catalogDocuments()` 是目录规则的单一入口，只在构建 / 读盘时生成展示副本；原始 `documents.json` 9,486 条不动。改目录合并、标题清理或变量兜底规则后必须重建索引，否则启动期契约 / 指纹校验会拒旧产物。
- **回归纪律**：`tests/regression.js` 42 条只写「必须命中 / 必须不命中 / 结果必须属于某游戏 / 产物零污染」这类最小不变量，**不写精确条数**；新增游戏自动生成隔离用例。11-26 新增 4 项：深层英文检索、同帖唯一、无效游戏范围、旧分享链接；修复前基线为 40 条。

---

## 7. 踩过的坑（保留有价值的经验）

**历史采集/索引坑**：`genshin-db` 实际版本 5.2.15；yatta URL 拼接不能多斜杠、并发要降到 3 并重试；`computeRelated` 候选须按共现词数截断 top 400；yatta 书籍返回 `？？？` 是源站上限；米游社文章页是客户端渲染，正文必须走 `bbs-api getPostFull` 且带 `Referer`；`gids` 原神 2 / 星铁 6 / 绝区零 8；绝区零无可达的 yatta 等价源；文档 id 是字符串，路由不能写 `(\d+)`。

**架构与运维坑**：中文 OR + 单字导致泛滥；`collect-all` 曾是 existing 优先会覆盖新正文；`hsr-news` 首次 60 篇全失败（`retcode=1034` 限频）→ 退避重试 + 并发 1；`SKIP_RELATED=1` 复用旧联想会让新增文档静默无联想；应用卡片白屏 → 去掉 `X-Frame-Options: DENY` 与 `frame-ancestors`（写成 `*` 仍会被拦）；前端 API 只靠 cookie 过网关 → `apiUrl()` 统一带 sharecode；冷启动 8 秒同步反序列化必须放进 Worker；无头浏览器 `--virtual-time-budget` 截图会停在异步请求前 → 用 CDP 真实等待；平台会回收进程，`uptimeSec` 不增反降是正常的。

**11-19 新增坑**：① 空格分隔多词生成跨词伪 bigram 导致 0 命中 → 段内切分；② `1.4版本` 误中 `4.7版本` → 保留版本号 token；③ 短拼音 `kl/ab` 因 1–2 字母模糊命中数千英文噪声 → 关短词模糊 + 新增 `pyi` 精确首字母；④ `/api/doc/:id` 重复 `decodeURIComponent`，`/api/doc/%25` 抛未捕获 `URIError` 打崩进程 → 去掉重复解码 + 全局 try/catch；⑤ `withRelated()` 在「全部游戏」下未按首条结果游戏隔离 → 修正；⑥ 同游戏内完全重复 `(title, body)` 文档与游戏引擎残留标签污染检索 → `clean-corpus.js` 一次性迁移 + 采集器同步清洗；⑦ 首轮 UI 三缺陷：移动端顶栏 `#stat` 横向溢出、`[hidden]` 被 `.btn` 的 `inline-flex` 覆盖导致「← 上一篇」误显、「← 上一篇」未同步 URL。

**11-26 新增坑（17 项，逐项复现步骤见 §11 与缺陷报告）**：① 详情失败占位覆盖完整正文、失败基线被下一轮当成功基线、增量来源「0 篇过 / 1 篇拦」倒挂、列表全断网却报成功——采集链路四处「静默成功」；② ≥5 字母纯英文词跳过深层正文扫描、无效 `game` 静默清空成全库查询；③ 同一官方帖被两个采集器重复入库、39 个标题带字面量 `##`、未解析游戏变量直接展示——目录层缺统一展示规整；④ 收录日期误用发布日、繁体命中不高亮；⑤ 慢请求下导出标错查询、阅读器被迟到响应重开、503 重试后不写 URL、`offset` 不生效、导出失败仍声称全文、弹窗不锁焦点——前端六处状态 / 时序问题。经验：原始采集记录与展示目录必须分层；「没有新数据」与「读不到数据」必须分开判；异步响应要绑定发起时的上下文。

---

## 8. 已知限制与待办

| 项 | 状态 / 处理 |
| --- | --- |
| **公网已下线** | 11-17 取消发布，链接返回 404；11-22、11-26 均未重新发布上线。本地代码与产物最新且门禁全绿。 |
| 本地 Git | 仓库采用**代码与数据分离**策略：`.gitignore` 忽略 `node_modules/`、`*.tmp`、`.env`、`data/processed/documents.json`、`data/processed/*.pre-*.json`、`data/processed/collect-report.json`、`data/raw/`、`kbindex/*.json`、`dist-data/` 等；跨环境数据同步统一走 `npm run data:pack` / `npm run data:unpack`（GitHub Releases 附件或私有存储）。 |
| 390px 极窄屏 | 搜索框占位符已缩短、无截断；仅顶栏 `.stat-pill` 在 390px 下「共 9,486」与「篇」之间仍会换行，不影响功能。**此为 11-22 修复前基线的端到端实测**，11-26 未重复窄屏实测；当前对外馆藏为 9,475 篇。 |
| 已完成补齐项 | 11-22 已通过本地 `sources/ArknightsGameData` 接入明日方舟 391 篇干员档案、通过 `sources/StarRailRes` 完成星铁 324 篇双语中文补全，并清零全部空正文、裸 ID 标题与同游戏重名组。 |
| 终末地 | 已评估不可行（源站整活 / 仅 1 个薄页），未建采集器。 |
| 米游社风控 | `bbs-api getPostFull` 高频连续抓取时可能返回 `retcode=1034` 验证码校验，`hsr-news` 已改为遇到 1034 快速跳过、`refresh:news` 自动忽略 `fetchError` 防止污染库；11-26 进一步保证详情失败稿不覆盖已入库完整正文，该批全失败时脚本退出 1。 |
| 措辞与限速 | 见 §1 第 3 条，用户明确不改。 |
| 检索能力 | 无语义/向量检索；联想是 TF-IDF + 标签共现；前端分页 `limit` 20（上限 50），无传统页码。 |
| 17 项缺陷 | **已修复并逐项复测**（11-26，见 §11）；修复前的 17 条复现记录见本地历史缺陷报告存档。 |

---

## 9. 变更纪律（**动手前必读**）

1. 任何检索相关改动：先 `npm test`，再 `npm run deploy:check`（42 回归 + 17 冒烟 + 一致性），全绿才谈发布。改了检索契约必须重建索引，否则启动期被契约指纹拒绝。
2. 任何采集改动：先 `--dry-run`；门禁失败退出码 1 且**不写盘**是保护而非故障。
3. 重新发布 / 取消发布都必须用户在本轮明确授权；发布后复测 `/api/health` 与代表性查询，确认 `buildId` 与预期一致。
4. 不擅自改原件措辞、不改限速、不动「开放可抓取」的设计、不为几十人规模引入重型架构。
5. 前端静态文件 `no-cache` 实时读盘，改完即生效；改了 `server.js` / `src/` / 产物就必须重启服务。
6. `catalogDocuments()` 是展示目录规则的单一入口；改同帖合并 / 标题清理 / 变量兜底规则必须重建索引，且**不要直接改写 `documents.json` 原始采集记录**。

---

## 10. 数据格式速查

**统一文档**（`data/processed/documents.json` 元素，`makeDoc()` 产出）

```jsonc
{
  "id": "gi:yatta:avatar:1000",   // 字符串、唯一
  "game": "gi|hsr|zzz|ww|ark",
  "source": "in_game|official_news|wiki|community_db|official_site",
  "official": true,
  "content_type": "character_intro|weapon_story|artifact_story|material|food|enemy|operator|quest|book|bangboo|event|announcement|version_pv|wish|other|character_story|dialogue|in_game_post|lore|story|readable",
  "title": "可莉", "name": "可莉", "body": "（完整正文）",
  "tags": ["火", "蒙德"], "meta": {}, "url": "", "collectedAt": "ISO 时间戳"
}
```

**`/api/search` 成功响应**（所有响应额外带 `buildId`）

```jsonc
{ "query":"keli", "game":"", "type":"", "total":6, "offset":0, "hasMore":false, "ms":27.9,
  "results":[{ "id","game","gameLabel","title","name","type","typeLabel","source","official",
               "tags","snippet","matchInBody","url","score" }],
  "related":[{ "id","title","type","typeLabel","game","gameLabel","score" }],
  "buildId":"20261126033909-02193d1e" }
```

**索引未就绪**：HTTP 503，`{ "ready":false, "error":"索引加载中，请稍候重试", "results":[], "total":0, ... }`。

**`/api/browse`**：`{ game, type, offset, limit, total, hasMore, sort, nativeOnly, results:[...] }`，不依赖 Worker。

**`/api/doc/:id`**：完整文档对象（body 未截断），附加 `typeLabel / gameLabel / sourceLabel` 与同游戏 `related`。

---

---

## 11. 11-26 测试与修复交接（17 项）

> 依据：11-26 历史测试修复交接报告与缺陷报告。本轮从「只找问题」开始，获准后修复，17 项均按原场景复测。

### 版本核对与三个数量口径

先按交接报告要求核对当前 Git 工作区与索引清单，再写数量：

| 核对项 | 实测值 |
| --- | --- |
| Git | 分支 `master`，HEAD `1b8a257`；17 个文件已修改未提交，`src/catalog.js` 为未跟踪文件；`HANDOFF.md` 的既有改动来自本轮之前、归属单独核对 |
| 索引清单 | `kbindex/manifest.json` version 2，`buildId=20261126033909-02193d1e`，`builtAt=2026-11-26T03:39:09.753Z`，`docCount=9475`，`indexCount=9475`，`related.mapped=9475 / missing=0`，契约指纹 `e58bdc87…` |
| **原始记录数** | **9,486 条**（`data/processed/documents.json`，11-22 起未改动） |
| **对外馆藏数** | **9,475 篇**（合并 11 组同游戏官方帖子 ID 后；gi 5684 / zzz 1770 / ww 1246 / hsr 384 / ark 391） |
| **索引覆盖数** | **9,475 / 9,475**（`docs.json` / `mini.json` / `related.json` 与 manifest 一致） |
| 门禁实测 | `npm.cmd run deploy:check` → 回归 **42/42**、冒烟 **17/17**、产物一致性 ok；服务 426 ms 可响应、加载期 `/api/stats` 1–2 ms |
| 上线状态 | **未上线**，公网链接 404 |

**修复前基线（保留，勿与当前值混用）**：馆藏 9,486 篇、`buildId=20261122144230-f1970434`、回归 **40/40**、冒烟 **15/15**、联想覆盖 9,486/9,486、mini 23,527,769 B。本文 §0、§6、§8 中的旧数字均已就地标注为基线。

### 17 项修复与复测

| 编号 | 原问题（修复前复现） | 修复后实测 | 主要代码位置 |
| --- | --- | --- | --- |
| 01 | 星铁资讯详情返回 1034，1,797 字旧正文被 13 字降级稿覆盖，脚本仍退出 0 | 保留 1,797 字原正文；该批详情全失败时退出 1，工作副本不写降级稿 | `src/collect-all.js`、`src/collectors/hsr-news.js` |
| 02 | 连续两次只返回同一批 80 篇，第二轮以失败报告的数量为基线 | 两轮均退出 1，成功基线始终 391，两轮均未写候选数据 | `src/collect-all.js` 的 `sourceBaselines` |
| 03 | 导出「可莉」期间改搜「安柏」，文件名与 query 变成安柏、正文仍是可莉 20 篇 | 文件名、query 与全部 20 个文档 ID 均对应「可莉」 | `frontend/app.js` 的 `resultContext` 与批量导出 |
| 04 | 增量资讯基线 41 篇：返回 0 篇通过，正常返回 1 篇反被判骤降 | ark 稳定 391 篇样本中，增量 0 篇与 1 篇均退出 0 | `src/collect-all.js` 的增量来源数量检查 |
| 05 | 三个资讯采集器列表请求全部断网，刷新脚本仍报「0 条新资讯」并成功退出 | `--dry-run` 退出 1 | `src/refresh-news.js`、三个 `src/collectors/*-news.js` |
| 06 | 原神书籍分类搜 `Summerland` 为 0 条（原词在《菲谢尔皇女夜谭》第 768 字处） | 返回对应书籍，摘要含原词并标「正文深处命中」 | `src/search.js` |
| 07 | 同一官方帖由两个采集器写入，《米提亚顾问的观察记录》显示两条 | 同帖只出现一次；旧 ID 深链与旧摘录可归并并读到完整正文；全库合并 11 组 | `src/catalog.js`、`src/build-index.js`、`server.js`、`frontend/app.js` |
| 08 | 详情把发布日期显示成收录日期，「按收录最新」也用发布日期 | 显示「收录 2026-11-09」；重建后全部索引条目日期与 `collectedAt` 日期部分一致 | `src/build-index.js`、`server.js`、`frontend/app.js` |
| 09 | 搜「鍾離」命中《钟离·角色故事》，标题不高亮、文内查找显示 0 次 | 标题有高亮；「鍾離」与「钟离」均显示第 1 处 / 共 21 处，显示仍用原文字形 | `src/t2s.js`、`frontend/app.js` 的 `highlighter` |
| 10 | 搜索 API 传入拼错的 `game=gii` 时静默扩大为全库（搜「可莉」返回 83 条） | 响应保留 `gii` 并返回 0 条；分类浏览同样为空 | `server.js` 的 `/api/search` |
| 11 | 39 个展示标题含字面量 `##`（如「菲谢尔皇女夜谭 · 「## 第一卷」」） | 显示为「菲谢尔皇女夜谭 · 「第一卷」」；9,475 篇目录标题已无 `##` | `src/catalog.js` |
| 12 | 《炽烈的还魂诗》碑文显示未解析变量 `{ABYSSWAR#1003}` | 正文显示「〔人数未提供〕」；目录层保留原始采集记录供查证 | `src/catalog.js`，文档 `gi:yatta:quest:1504` |
| 13 | 导出时详情请求失败，Markdown 仍写「共导出 1 篇完整正文」，该条却是「无正文」 | 文件明确标注「1 篇全文获取失败」，保留已载入内容并标记缺失条目 | `frontend/app.js` 的 `fetchFullBatch` / `resultsToMarkdown` |
| 14 | 点下一条后在详情返回前关闭阅读器，迟到响应把它重新打开 | 迟到响应返回后阅读器仍关闭，地址未恢复 `doc` 参数 | `frontend/app.js` 阅读器的 `open` / `close` |
| 15 | 首页搜索首次收到索引加载中 503，自动重试成功后地址仍留在首页 | 成功后地址含 `q`，刷新可恢复搜索 | `frontend/app.js` 的 `runQuery` 重试 |
| 16 | 加载更多后刷新丢失结果；直接带 `offset=20` 打开仍从第一条显示 | 刷新恢复已加载 40 条；显式偏移首条与 API 一致；从 `offset=20` 连续加载 80 条，刷新后数量与顺序一致 | `frontend/app.js` 的 `buildUrl` / `pageWindow` / `runQuery` |
| 17 | 摘录篮打开后按 Tab，焦点跳到背景主题按钮，Enter 可切换主题 | Tab 留在摘录篮内，Enter 作用于关闭按钮，背景主题保持原状态 | `frontend/app.js` 摘录篮打开与键盘处理 |

### 验证方式与范围

在项目根目录运行 `npm.cmd run deploy:check`（回归 42 条 + 冒烟 17 项 + 产物一致性）；需要重建索引时先 `npm.cmd run build-index`，生成 `kbindex/docs.json`、`mini.json`、`related.json`、`manifest.json`，四份须对应同一批构建。本轮新增 4 项自动化用例：深层英文检索、同帖唯一、无效游戏范围、旧分享链接；冒烟脚本启动本机服务、结束时会请求服务退出。

- **浏览器复测**：本机服务 + Microsoft Edge，覆盖慢请求下的导出与阅读器、搜索重试、分页恢复、繁体高亮、收录日期、摘录与键盘焦点。
- **采集复测**：在**临时项目副本**用模拟输入（详情 1034、片段数量、列表断网）验证当前程序的失败处理；**不覆盖真实上游实时响应，也不覆盖部署后的网关行为**。
- 环境：Windows / Node.js 24.15.0 / Microsoft Edge。修复与重建索引未提交 Git、未上线。

---

*同步：2026-11-26｜状态：原始记录 9,486 条 / 对外馆藏 9,475 篇 / 索引覆盖 9,475，17 项缺陷已修复复测，门禁 42/42 + 17/17 全绿；修复与索引**未提交、未上线**。11-22 的 9,486 篇、40/40、15/15 与 `20261122144230-f1970434` 为修复前基线，已保留并标注。*
