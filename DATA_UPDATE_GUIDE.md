# 墨籍（genshin-kb）数据更新标准操作指南（低成本 AI 执行版）

> **用途**：本手册专为轻量/低成本 AI 代理（如 Flash / Mini / Haiku 等）设计。请**严格按步骤执行**，不要自行重构代码、不要跳过校验门禁、不要猜测未列出的命令。

---

## 0. 执行红线（必须遵守）

1. **只更新数据与索引，不改无关代码**：除非用户明确要求，禁止修改 `frontend/`、`server.js`、`src/search.js`、`src/tokenizer.js`、`tests/`。
2. **禁止线上发布**：绝不执行部署、推送远端仓库（`git push`）或暴露公网服务。
3. **禁止手动编辑 `documents.json` 或 `kbindex/`**：`data/processed/documents.json` 超过 40 MB，严禁用编辑器或模型直接改写，必须通过项目脚本原子写入。
4. **PowerShell 语法约束（Windows 环境）**：本机为 Windows PowerShell 5.1，**禁止使用 `&&` 或 `||`**；多条命令必须分开执行，或用 `;` 分隔并检查 `$LASTEXITCODE`。
5. **失败即停**：任意一步退出码非 0 时，**立即停止**，原样贴出报错日志和前一步状态，禁止强行跳过或删除测试用例来“凑通过”。
6. **保留自动备份**：脚本落盘前会在 `data/processed/` 生成 `documents.pre-*.json` 备份（最多保留 3 份），严禁手动删除最新备份；若更新后需要清理临时备份，仅在 `npm run deploy:check` 全部通过并经用户确认后处理。

---

## 1. 目录与数据架构速览

- **项目根目录**：在当前仓库根目录（`<repo-root>`）执行全部命令
- **外部上游语料缓存目录（`SOURCES_BASE`）**：默认位于仓库上一级 `../sources`，也可通过环境变量 `$env:SOURCES_BASE` 指定自定义目录
- **核心产物文件（均已被 `.gitignore` 忽略，不提交进 Git 仓库）**：
  - `data/processed/documents.json`：合并后的原始文档库（唯一事实源）
  - `data/processed/collect-report.json`：`collect-all.js` 采集门禁报告
  - `kbindex/`：检索索引与清单（`manifest.json` 等，由 `npm run build-index` 生成）
  - `dist-data/`：`npm run data:pack` 生成的压缩快照包（供上传 GitHub Releases / 离线备份）
- **内置脚本（见 `package.json`）**：
  - `npm run data:status` → `node src/data-snapshot.js status`（查看本地语料、索引与快照状态）
  - `npm run data:pack` → `node src/data-snapshot.js pack`（打包压缩快照 + SHA-256 校验和）
  - `npm run data:unpack -- <file.json.gz> --build` → 校验并还原语料快照 + 重建索引
  - `npm run refresh:news` → `node src/refresh-news.js`（增量刷新官方资讯 + 重建索引 + strict 回归）
  - `npm run collect` → `node src/collect-all.js`（统一采集器入口，支持 `--game=<id>` 和 `--dry-run`）
  - `npm run build-index` → `node src/build-index.js`（重建检索索引 + `kbindex/manifest.json`）
  - `npm run deploy:check` → `node tests/regression.js --strict && node tests/smoke.js`（最终验收总门禁）

### 1.1 五款游戏与采集器对照表

| 游戏代号 | 游戏名称 | 采集器 key | 数据来源类型 | 上游地址 / 本地路径 |
| :--- | :--- | :--- | :--- | :--- |
| `gi` | 原神 | `genshindb` | npm 包 | `genshin-db`（`package.json`） |
| `gi` | 原神 | `yattacorpus` | 在线 API | `https://gi.yatta.moe/api/v2`（书籍/任务/角色故事/武器/圣遗物） |
| `gi` | 原神 | `officialnews` / `officialextra` | 在线 API | 米游社 `bbs-api`（`officialextra` 跨游戏同时抓 `gi`/`zzz`） |
| `gi` | 原神 | `readable`（增量） | 本地缓存 | `../sources/AnimeGameData/Readable/*.txt`（来自 `DimbreathBot/AnimeGameData`） |
| `gi` | 原神 | `subtitle`（增量） | 本地缓存 | `../sources/AnimeGameData/Subtitle/*.srt`（来自 `DimbreathBot/AnimeGameData`） |
| `gi` | 原神 | `genshintextcn` | 本地目录（可选） | 环境变量 `GENSHIN_TEXT_CN_DIR`（默认 `/workspace/genshin-text-data`，本机未配置时返回 0 篇） |
| `zzz` | 绝区零 | `zzzdata` | npm 包 | `zzz-data`（数值与驱动盘机制） |
| `zzz` | 绝区零 | `zzznews` | 在线 API | 米游社 `bbs-api`（`gids=8`） |
| `zzz` | 绝区零 | `zzztext` | 本地缓存 | `../sources/ZZZ-TextData-v.3.2.0`（来自 `YinCQL/ZZZ-TextData`） |
| `zzz` | 绝区零 | `zzzstory` | 本地缓存 | `../sources/ZZZStory-main/src/docs`（来自 `doupoa/ZZZStory`） |
| `hsr` | 崩坏：星穹铁道 | `hsrdata` | npm 包 + 本地缓存 | `honkai-star-rail-db` + `../sources/StarRailRes/{cn,en}/*.json`（来自 `Mar-7th/StarRailRes`） |
| `hsr` | 崩坏：星穹铁道 | `hsrnews` | 在线 API | 米游社 `bbs-api`（`gids=6`） |
| `ark` | 明日方舟 | `arkdata` | 本地优先 / 在线回退 | 优先 `../sources/ArknightsGameData/handbook_info_table.json`；若无本地缓存则拉 `Kengxxiao/ArknightsGameData` raw URL，再回退 PRTS Wiki |
| `ww` | 鸣潮 | `wwdata` | 本地缓存 | `../sources/WutheringData/TextMap/zh-Hans/*.json`（来自 `Dimbreath/WutheringData`） |

> **关键坑点预警**：
> 1. **不要盲目运行 `node src/collect-all.js --game=all` 或 `--game=gi`**：`genshintextcn` 在未设置 `GENSHIN_TEXT_CN_DIR` 时会返回 `0 篇`，触发 `collect-all.js` 硬门禁（`publishable=false`）导致全批不写盘。
> 2. **`arkdata` 会优先读取本地文件**：如果 `../sources/ArknightsGameData/handbook_info_table.json` 存在，它不会自动联网拉新版；更新方舟数据时必须先覆盖该 JSON 文件。
> 3. **`zzztext` 路径含版本号**：`src/collectors/zzz-text.js` 中硬编码了 `ZZZ-TextData-v.3.2.0`。下载新版 `ZZZ-TextData` 时，把解压后的内容直接覆盖到 `../sources/ZZZ-TextData-v.3.2.0`（或同时改 `src/collectors/zzz-text.js` 第 14–15 行）。

---

## 2. 先选更新场景（不要乱跑全量）

根据用户本次要求，选择对应的一条流程执行：

- **场景 A（日常/每周最常用）**：仅更新官方最新公告、前瞻、活动、角色演示资讯（原神 / 绝区零 / 星铁）→ 执行 **第 3 节**。
- **场景 B（版本大更新）**：更新某一款或某几款游戏的角色、干员、光锥、武器、圣遗物、剧情、书籍等游戏内文本 → 执行 **第 4 节**。
- **场景 C（只补新角色外号/别称）**：新角色上线后补检索别名（如玩家社区简称）→ 执行 **第 5 节**。

无论走哪个场景，最后**必须**执行 **第 6 节（统一验收与汇报）**。

---

## 3. 场景 A：日常官方资讯增量更新（最快、最安全）

所有命令均在仓库根目录（`<repo-root>`）下执行。

> 脚本已内置**单并发（`concurrency=1`）+ 1.8 秒礼貌间隔 + 跨游戏 2.5 秒缓冲 + `retcode=1034` 即时熔断**，且支持 `--only=gi` / `--only=hsr` / `--only=zzz` 按游戏分批刷新。

### Step A1：预演检查（Dry Run）
```powershell
node src/refresh-news.js --dry-run
```
- 如果只想稳妥分批更新单个游戏，可改为：`node src/refresh-news.js --only=gi --dry-run`（或 `--only=hsr`、`--only=zzz`，也可加 `--pages=1 --delay=2200` 进一步降速）。
- 确认输出中出现 `[DRY RUN] 门禁通过`，且退出码 `$LASTEXITCODE -eq 0`。
- **风控止损规则**：如果日志中出现 `retcode=1034`（米游社风控校验，已熔断），**严禁在短时间内重试**（重试只会延长 IP 冷却期）；立即停止并按第 8 节原样汇报。仅在出现偶发网络超时（`timeout` / `ECONNRESET` 且不含 `1034`）时，允许等待 30 秒后重试 1 次。

### Step A2：正式增量刷新 + 自动重建索引 + Strict 回归
```powershell
npm run refresh:news
```
（如上一步用的是分批参数，例如 `--only=gi`，则此处用 `node src/refresh-news.js --only=gi`；多个游戏分别执行时，前几批可加 `--skip-build`，最后一批不加 `--skip-build` 统一建索引。）
此命令会自动完成：
1. 温和抓取 `officialextra`（仅原神）、`hsrnews`、`zzznews` 新增帖子（互不重复）；
2. 对纯长图/视频帖自动补齐标准提示正文，防止空壳；
3. 自动同游戏重名消歧与备份，原子写回 `data/processed/documents.json`；
4. 自动执行 `node src/build-index.js` 和 `node tests/regression.js --strict`。

### Step A3：进入第 6 节完成最终 Smoke 验收。

---

## 4. 场景 B：版本大更新（按游戏更新游戏内语料）

按用户指定的游戏，只更新对应上游，再合并清洗。

### Step B1：更新对应游戏的上游源文件

#### 1) 明日方舟（`ark`）—— 新干员档案
下载最新版 `handbook_info_table.json` 覆盖本地缓存（默认 `../sources`，若设了 `$env:SOURCES_BASE` 请写入该目录）：
```powershell
$sources = if ($env:SOURCES_BASE) { $env:SOURCES_BASE } else { '..\sources' }
New-Item -ItemType Directory -Force (Join-Path $sources 'ArknightsGameData') | Out-Null
Invoke-WebRequest -Uri 'https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData/master/zh_CN/gamedata/excel/handbook_info_table.json' -OutFile (Join-Path $sources 'ArknightsGameData\handbook_info_table.json')
```
然后执行预演与合并：
```powershell
node src/collect-all.js --game=ark --dry-run
```
确认 `[publishable=true]` 且 `arkdata` 篇数 >= 上期（约 391 篇）后正式落盘：
```powershell
node src/collect-all.js --game=ark
```

#### 2) 崩坏：星穹铁道（`hsr`）—— 新角色 / 光锥 / 遗器（中英双语）
1. 更新 npm 包（如远端有新版）：
   ```powershell
   npm update honkai-star-rail-db
   ```
2. 更新 `../sources/StarRailRes` 下的 7 个必需 JSON 文件（来自 `https://raw.githubusercontent.com/Mar-7th/StarRailRes/master/index_new/`）：
   - `cn/characters.json`、`cn/light_cones.json`、`cn/light_cone_ranks.json`、`cn/relic_sets.json`
   - `en/characters.json`、`en/light_cones.json`、`en/relic_sets.json`
   ```powershell
   $sources = if ($env:SOURCES_BASE) { $env:SOURCES_BASE } else { '..\sources' }
   $base = 'https://raw.githubusercontent.com/Mar-7th/StarRailRes/master/index_new'
   $dst  = Join-Path $sources 'StarRailRes'
   New-Item -ItemType Directory -Force (Join-Path $dst 'cn'), (Join-Path $dst 'en') | Out-Null
   foreach ($f in @('cn/characters.json','cn/light_cones.json','cn/light_cone_ranks.json','cn/relic_sets.json','en/characters.json','en/light_cones.json','en/relic_sets.json')) {
     Invoke-WebRequest -Uri "$base/$f" -OutFile (Join-Path $dst $f)
   }
   ```
3. 预演与正式合并：
   ```powershell
   node src/collect-all.js --game=hsr --dry-run
   node src/collect-all.js --game=hsr
   ```

#### 3) 绝区零（`zzz`）—— 新代理人 / 绳网对话 / 主线剧情
1. 更新 npm 包（若有新版）：
   ```powershell
   npm update zzz-data
   ```
2. 按需更新本地解包目录（从 GitHub 下载最新版 zip 解压覆盖，保留原目录结构）：
   - `YinCQL/ZZZ-TextData` → 覆盖 `../sources/ZZZ-TextData-v.3.2.0/`（需包含 `PartnerConfig/PartnerConfig_CHS.json`、`MessageConfig/MessageConfig_CHS.json` 等子目录）
   - `doupoa/ZZZStory` → 覆盖 `../sources/ZZZStory-main/`（需包含 `src/docs/`）
3. 预演与正式合并：
   ```powershell
   node src/collect-all.js --game=zzz --dry-run
   node src/collect-all.js --game=zzz
   ```

#### 4) 鸣潮（`ww`）—— 游戏内中文文本
1. 更新 `Dimbreath/WutheringData` 的 `TextMap/zh-Hans/` 目录到 `../sources/WutheringData/TextMap/zh-Hans/`。
2. 预演与正式合并：
   ```powershell
   node src/collect-all.js --game=ww --dry-run
   node src/collect-all.js --game=ww
   ```

#### 5) 原神（`gi`）—— 结构化数据 / Yatta 长文本 / 可读文本与字幕
> 注意：`--game=gi` 里包含需要外部环境变量的 `genshintextcn`，直接跑 `collect-all --game=gi` 若未配置 `GENSHIN_TEXT_CN_DIR` 会被门禁拦截。

- **情况 5a（更新 `genshin-db` 角色/武器/圣遗物/材料）**：
  ```powershell
  npm update genshin-db
  node src/clean-corpus.js
  ```
  `clean-corpus.js` 会离线自动刷新所有 `gi:genshindb:*`（含圣遗物与材料正文兜底）。
- **情况 5b（更新 `AnimeGameData` 可读文本/字幕 或 `yatta-corpus`）**：
  - 若已有本地 `genshin-text-data` 仓库，先设置环境变量再跑：
    ```powershell
    $env:GENSHIN_TEXT_CN_DIR = '你的本地路径'
    node src/collect-all.js --game=gi --dry-run
    node src/collect-all.js --game=gi
    ```
  - 若没有 `genshin-text-data` 仓库、只想跑 `yattacorpus` / `readable` / `subtitle`：不要硬删 `registry.js`，请先向用户确认后再执行单采集器增量合入，避免绕过门禁。

### Step B2：深度清洗（幂等，版本大更后必跑）
```powershell
node src/clean-corpus.js
```
此步骤会自动完成：
- 过滤 `(test)` / `$HIDDEN` 测试脏数据与空壳文档；
- 清洗游戏引擎标签与占位符；
- 刷新 `gi:genshindb:*` 与 `hsr:hsrdata:*`；
- 补全仅标题官方资讯、美化裸 ID 标题、精确去重与同游戏重名消歧。

### Step B3：重建索引
```powershell
npm run build-index
```
确认最后输出了新的 `buildId`、`docCount` 及 `产物一致性：ok`。

---

## 5. 场景 C：为新角色/新干员补充检索别名（可选）

如果本次版本更新引入了有高知名度社区简称的新角色（例如外号、英文简称），可按现有格式向 `src/aliases.js` 追加词条：
1. 先读取 `src/aliases.js`，严格遵循现有分组结构（`gi` / `hsr` / `zzz` / `ww` / `ark`）。
2. 禁止删改已有别名。
3. 修改完成后执行 `node --check src/aliases.js`，再跑 `npm run build-index` 与第 6 节验收。

---

## 6. 统一验收门禁（所有更新完成后必跑）

每次数据更新结束前，**必须**按顺序执行下面两条检查，缺一不可：

### Step V1：全量回归 + 产物一致性 + HTTP 冒烟测试
```powershell
npm run deploy:check
```
**通过标准**：
- `tests/regression.js --strict` 全部通过（0 失败），且输出 `产物一致性：ok`；
- `tests/smoke.js` 全部通过（0 失败）；
- 命令退出码为 `0`。

### Step V2：抽样检索验证（确认新数据真的搜得到）
用 CLI 对本次新增的 2~3 个新角色/新资讯标题执行实测检索：
```powershell
node src/search-cli.js "本次新增的关键词1"
node src/search-cli.js "本次新增的关键词2"
```
确认能命中目标文档，且标题无乱码、无 `{RUBY#...}` / `<color=...>` 残留、正文非空。

### Step V3：生成数据快照并检查 Git 变更边界
本项目采用**代码与数据分离**策略：`data/processed/documents.json`、`kbindex/*.json`、`dist-data/` 均已被 `.gitignore` 忽略，**严禁使用 `git add -f` 将大语料或索引强行提交到 GitHub**。

如需打包本次最新语料用于跨设备同步或发布新版本数据快照到 GitHub Releases：
```powershell
npm run data:pack
```
产物位于 `dist-data/moji-corpus-<YYYYMMDD>-<docCount>.json.gz`（连同 `.sha256` 校验文件与 `.meta.json` 分布清单）。经用户明确授权后，可用 GitHub CLI 发布为新 Release 附件（**严禁擅自发布**）：
```powershell
gh release create data-<YYYYMMDD> dist-data/moji-corpus-<YYYYMMDD>-*.json.gz dist-data/moji-corpus-<YYYYMMDD>-*.sha256 dist-data/moji-corpus-<YYYYMMDD>-*.meta.json --title "Corpus Snapshot <YYYY-MM-DD>" --notes "增量数据更新"
```
在另一台机器下载并恢复时执行：
```powershell
gh release download --pattern "moji-corpus-*" -D dist-data
npm run data:unpack -- dist-data/moji-corpus-<YYYYMMDD>-<docCount>.json.gz --build
```

检查 Git 变更边界：
```powershell
git status --short
```
- 仅更新数据时，`git status --short` 正常情况下应为空（若更新了 npm 依赖或 `src/aliases.js`，仅显示 `package.json`/`package-lock.json` 或 `src/aliases.js`）。
- 除非用户明确指令，**不要擅自 `git commit` 或 `git push`**。

---

## 7. 常见故障快速排查表

| 报错现象 | 原因 | 标准处理方式 |
| :--- | :--- | :--- |
| `publishable=false`，提示 `较上期下降超过 50%` | 上游 API 限流/断连，或本地目录为空 | **停止写盘**，检查网络或 `../sources/` 下对应目录文件是否完整，不可修改 `DROP_RATIO` 绕过 |
| `genshintextcn: 本次 0 篇` | 未设置 `GENSHIN_TEXT_CN_DIR` | 不要用 `--game=all` 或 `--game=gi`；资讯更新改用 `npm run refresh:news`，原神结构化更新改用 `node src/clean-corpus.js` |
| `retcode=1034`（风控熔断） | 米游社 `getPostFull` 触发官方频率风控校验 | **立即停止，不要短时间重试**；等待自然冷却（建议 15~30 分钟以上）后，改用 `node src/refresh-news.js --only=gi --pages=1 --delay=2200 --dry-run` 单游戏小步试探 |
| `getPostFull` 返回 403 或 `timeout`（非 1034） | 网络抖动或临时超时 | 等待 30 秒后最多重试一次；仍失败则向用户报告，保留原数据不变 |
| `regression.js --strict` 提示产物不一致 | 更新了 `documents.json` 但忘跑索引 | 重新运行 `npm run build-index`，再跑 `npm run deploy:check` |
| PowerShell 报错 `标记 "&&" 不是此版本中的有效语句分隔符` | Windows PowerShell 5.1 不支持 `&&` | 拆分成多条独立命令执行 |

---

## 8. 交付汇报模板（交给用户的最终回复格式）

执行完毕后，请严格按以下模板向用户汇报，不编造任何未实测的数字：

```markdown
### 墨籍数据更新完成汇报
- **更新范围**：（例如：日常官方资讯 / 方舟干员档案 / 星铁 3.x 数据）
- **文档变化**：更新前 `X` 篇 → 更新后 `Y` 篇（净增 `Z` 篇）
- **最新索引**：`buildId = ...`，`docCount = ...`
- **门禁验收**：
  - `npm run deploy:check`：回归 `通过数/总数` + 产物一致性 `ok` + 冒烟 `通过数/总数`（退出码 `0`）
  - 新增抽样检索：`关键词1`（命中标题...）、`关键词2`（命中标题...）
- **变更文件清单**：列出 `git status --short` 实际输出
- **待确认事项**：是否需要清理 `data/processed/documents.pre-*.json` 备份并提交本地 Git？
```

---

## 9. 给用户的“一键派单提示词”（直接复制给便宜 AI）

把下面这段话直接发给任意便宜 AI，只需改第一句的【任务目标】即可：

> 请先完整阅读当前项目根目录下的 `DATA_UPDATE_GUIDE.md`，严格遵守第 0 节红线，按指南执行以下任务：
>
> **【任务目标】**：（三选一填写：例如 `执行场景 A，刷新最新官方资讯` / `执行场景 B，更新明日方舟与星铁最新游戏数据` / `执行场景 A + 为新角色 XXX 补充别名`）
>
> **要求**：
> 1. 每一步命令必须真实执行，不跳过 `--dry-run` 和 `npm run deploy:check`；
> 2. 禁止修改任何前端与检索代码，禁止线上发布，禁止自动 `git push`；
> 3. 完成后严格按指南第 8 节模板汇报结果。
