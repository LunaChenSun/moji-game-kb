# 墨籍（Moji）· 二次元多游戏文字资料库

面向设定考据、文案查阅与多游戏文本整理的轻量级本地资料库与高精度中文检索工作台。采用 **零构建 Node.js 后端 + 原生静态前端（Bento 彩色便当盒设计）**，无外部字体与第三方统计依赖。

> **架构原则：代码与数据分离**
> 本仓库的 Git 提交历史仅托管采集器、语料清洗工具、索引构建器、HTTP 检索服务与前端界面，**不将** 40 MB+ 的游戏文本数据库（`data/processed/documents.json`）或派生检索索引（`kbindex/*.json`）塞进 Git 历史；压缩后的语料快照（`.json.gz` + `.sha256`）通过 **GitHub Releases** 按版本持续发布，避免仓库膨胀，同时支持跨设备一键恢复。

---

## 核心特性

- **五款游戏统一 Schema 架构**：支持《原神 (`gi`)》《崩坏：星穹铁道 (`hsr`)》《绝区零 (`zzz`)》《鸣潮 (`ww`)》《明日方舟 (`ark`)》，新增游戏只需在 `src/collectors/registry.js` 注册采集器。
- **高精度中文混合检索**：
  - 繁简同搜（`t2s.js`）、角色别名/社区俗称置顶（`aliases.js`）、拼音全拼 (`pyf`) 与精确首字母 (`pyi`) 召回；
  - 段内中文 bigram 切分、版本号保留（如 `1.4版本`）、`-排除词` 语法、错别字容错；
  - MiniSearch + 全文深层扫描 + 190 字 KWIC 命中上下文摘录 + 同游戏隔离的相关文献推荐。
- **分阶段启动与性能保障**：
  - 主线程先载入轻量目录毫秒级开放首页/浏览/详情，后台 Worker 线程异步反序列化倒排索引；
  - 产物 SHA-256 与检索契约指纹校验（`kbindex/manifest.json`）；静态与 JSON 响应自动 `gzip` 压缩。
- **Bento 彩色便当盒阅读工作台**：
  - 浅色 Bento 默认 + 深色夜间模式切换，纯系统字体零外链；
  - 长文自动章节目录（TOC）、文内查找、对白说话人筛选、跨查询摘录篮与 Markdown/JSON 批量导出。
- **面向持续数据更新的完整工具链**：
  - 内置官方资讯礼貌单并发增量刷新（含 `retcode=1034` 即时熔断与 `--only` 单游戏分批）；
  - 内置幂等语料清洗（`src/clean-corpus.js`）、自动备份与原子写盘；
  - 内置语料快照打包/校验/还原（`npm run data:pack` / `npm run data:unpack`），方便通过 GitHub Releases 附件或私有存储持续同步最新数据。

---

## 快速开始

### 环境要求
- Node.js 18+（推荐 Node.js 20 / 22 / 24）

### 1. 安装依赖
```bash
npm install
```

### 2. 准备语料数据（二选一）

- **方式 A：从 GitHub Releases 下载最新数据快照包并一键恢复（推荐）**
  在 GitHub 仓库的 **Releases** 页面下载最新的 `moji-corpus-*.json.gz`（及对应的 `.sha256` 文件），或使用 GitHub CLI 拉取：
  ```bash
  gh release download --pattern "moji-corpus-*" -D dist-data
  npm run data:unpack -- dist-data/moji-corpus-YYYYMMDD-NNNN.json.gz --build
  ```
  会自动校验 SHA-256（若同目录存在 `.sha256` 文件）、解压写入 `data/processed/documents.json` 并执行 `npm run build-index` 生成本地检索索引。

- **方式 B：从上游源自行采集构建**
  请参考 [DATA_UPDATE_GUIDE.md](./DATA_UPDATE_GUIDE.md) 准备外部语料目录（默认位于 `../sources`，可通过环境变量 `SOURCES_BASE` 指定），再执行采集、清洗与建索引：
  ```bash
  node src/clean-corpus.js
  npm run build-index
  ```

### 3. 启动本地服务
推荐仅监听本机回环地址 `127.0.0.1`：

```powershell
# Windows PowerShell
$env:BIND_HOST = '127.0.0.1'
npm start
```

```bash
# macOS / Linux
BIND_HOST=127.0.0.1 npm start
```

浏览器访问 `http://127.0.0.1:8787`。

---

## 持续数据更新工作流

面向长期不断补充新版本剧情、角色与官方资讯的推荐闭环：

```text
1. 拉取新增数据（日常资讯 npm run refresh:news / 版本大更 node src/collect-all.js --game=<id>）
        │
2. 深度清洗与重建索引（node src/clean-corpus.js → npm run build-index）
        │
3. 全量门禁验收（npm run deploy:check：回归 + 产物一致性 + HTTP 冒烟）
        │
4. 打包压缩快照（npm run data:pack → dist-data/moji-corpus-*.json.gz + .sha256）
        │
5. 将压缩快照发布为新的 GitHub Release 附件（绝不提交大语料到 Git 历史）：
   gh release create data-YYYYMMDD dist-data/moji-corpus-YYYYMMDD-*.json.gz dist-data/moji-corpus-YYYYMMDD-*.sha256 dist-data/moji-corpus-YYYYMMDD-*.meta.json --title "Corpus Snapshot YYYY-MM-DD" --notes "持续数据更新快照"
```

> 详细分步骤操作手册（可直接交给自动化脚本或轻量 AI 执行）见 [DATA_UPDATE_GUIDE.md](./DATA_UPDATE_GUIDE.md)。

---

## 常用命令一览

| 命令 | 说明 |
| --- | --- |
| `npm start` | 启动本地 HTTP 服务（默认端口 `8787`） |
| `npm run data:status` | 查看本地 `documents.json`、索引清单与快照包状态 |
| `npm run data:pack` | 将本地 `documents.json` 压缩打包到 `dist-data/` 并生成 SHA-256 校验和 |
| `npm run data:unpack -- <file.json.gz> --build` | 校验、恢复快照并重建检索索引 |
| `npm run refresh:news` | 礼貌增量刷新米游社官方资讯（支持 `--dry-run` / `--only=gi,hsr,zzz` / `--pages=N` / `--delay=MS`） |
| `npm run collect` | 统一采集器入口（支持 `--game=<gi\|hsr\|zzz\|ww\|ark>` / `--dry-run`） |
| `npm run build-index` | 全量重建 `kbindex/{docs,mini,related,manifest}.json` |
| `npm run search -- "可莉"` | 命令行检索调试 |
| `npm run deploy:check` | 运行全量检索回归（`--strict`）+ 产物一致性 + HTTP 冒烟测试 |

---

## 环境变量

见 [.env.example](./.env.example)：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | HTTP 服务监听端口 |
| `BIND_HOST` | 未设置（全网卡） | 本地使用建议设为 `127.0.0.1` |
| `SOURCES_BASE` | `../sources` | 外部上游解包语料目录路径 |
| `GENSHIN_TEXT_CN_DIR` | `/workspace/genshin-text-data` | 可选，`genshintextcn` 采集器目录 |

---

## 目录结构

```text
.
├── server.js                  # HTTP 服务、静态托管、分阶段加载、限速与 gzip
├── src/
│   ├── schema.js              # 统一文档 Schema 与过滤规则
│   ├── catalog.js             # 展示目录层（同帖合并 / 标题清理 / 变量兜底）
│   ├── tokenizer.js           # 繁简归一、中文段内 bigram 与版本号分词
│   ├── t2s.js / aliases.js / pinyin.js
│   ├── search-contract.js     # 检索字段权重契约与指纹
│   ├── search.js / search-worker.js / build-index.js / artifact-manifest.js
│   ├── collect-all.js / refresh-news.js / clean-corpus.js
│   ├── data-snapshot.js       # 语料快照打包 / SHA-256 校验 / 恢复工具
│   └── collectors/            # 五款游戏采集器与注册表
├── frontend/                  # 原生 HTML/CSS/JS Bento 前端
├── tests/                     # 检索回归测试与在线冒烟测试
├── DATA_UPDATE_GUIDE.md       # 持续数据更新标准操作手册
├── HANDOFF.md                 # 架构与检索设计交接文档
└── SECURITY.md                # 隐私与安全策略
```

---

## 隐私、安全与版权声明

- **隐私与数据安全**：无用户注册、无云端埋点、无需账号 Cookie 或私钥；详见 [SECURITY.md](./SECURITY.md)。
- **开源许可**：本项目源代码采用 [MIT License](./LICENSE)。
- **第三方内容版权**：Git 代码库仅包含程序源代码，Release 附件中的语料快照与界面示例素材仅限非商业个人学习与文本研究用途。文中涉及的所有游戏名称、角色设定、剧情文本与示例角色立绘/图标之版权均归原著作权方（米哈游 / HoYoverse、库洛游戏、鹰角网络等）所有；如版权方要求移除相关内容，请通过 Issue 联系删除。
