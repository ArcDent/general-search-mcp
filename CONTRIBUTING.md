# 开发指南与设计取舍

## 开发环境

需要 Node.js 20 或更高版本。`npm install` 会顺带构建出 `build/index.js`。

```bash
npm run build        # 重新构建
npm run watch        # 改代码时自动重新编译
npm test             # 构建后运行 test/ 下的测试
npm run list-tools   # 列出全部工具和说明
npm run inspector    # 用 MCP Inspector 调试服务器

npm run test:plugin  # 检查插件并运行它的测试，要先装好 Claude Code
```

想让客户端直接用本地改过的代码，把启动命令换成 `node /仓库的完整路径/build/index.js`。

## 项目结构

```text
general-search-mcp/
├── src/
│   ├── index.ts            # 入口：注册工具、stdio 传输、--list-tools
│   ├── config.ts           # 读取环境变量，key 只在这里解析
│   ├── keys.ts             # 多 key 轮换：选 key、冷却、报错里隐藏 key
│   ├── types.ts            # 共用的工具定义、空值清洗、截断
│   ├── search/tools.ts     # 搜索层：search、extract 的定义和输出
│   ├── search/fallback.ts  # 先问哪一家、什么时候换下一家
│   ├── search/engine.ts    # Exa 和 Tavily 共用的接口
│   ├── search/exa.ts       # 请求 Exa，含免费通道
│   ├── search/tavily.ts    # 请求 Tavily，含免费通道
│   ├── search/research.ts  # 搜索层：research
│   ├── search/exa-api.ts   # exa.ts 和 research.ts 共用：请求 Exa、换 key、报错
│   └── crawl/firecrawl.ts  # 抓取层：scrape、crawl、map
├── plugins/gsearch-web/    # Claude Code 插件：接管内置的 WebSearch 和 WebFetch
├── .claude-plugin/         # 插件市场清单，/plugin install 从这里找插件
├── test/                   # node:test 测试，跑的是编译后的 build/
├── docs/
│   ├── tools.md            # 工具参数
│   ├── configuration.md    # 配置说明
│   └── adr/                # 架构决策记录
├── .github/workflows/      # 推代码时跑测试，推 tag 后自动发版
├── CONTEXT.md              # 项目术语表
└── .env.example            # 环境变量模板
```

## 提交改动之前

- `npm test` 全部通过
- 改了工具的参数或返回格式，同步更新 [docs/tools.md](docs/tools.md)
- 改了环境变量或 key 的处理，同步更新 [docs/configuration.md](docs/configuration.md) 和 `.env.example`
- 命名和说法按 [CONTEXT.md](CONTEXT.md) 里的术语来
- `package.json` 里的 `@mendable/firecrawl-js` 固定在已验证的版本，不写 `^` 范围；升级时连同 `src/crawl/firecrawl.ts` 的注释和测试一起更新

## 发版

改动提交到 `dev` 并推上去，等 [CI](https://github.com/ArcDent/general-search-mcp/actions) 通过，再把 `dev` 合并进 `main`，打 tag 推上去：

```bash
git switch main && git merge --no-edit dev && git tag v0.3.0 && git push --atomic origin main v0.3.0
```

推上去之后，GitHub 依次跑测试、备好 Release 草稿、发到 npm、公开 Release，约 2 分钟，在 [Actions](https://github.com/ArcDent/general-search-mcp/actions) 页面看进度。npm 包和 Claude Code 插件用同一个版本号一起发，只改了其中一个也一样。

- **版本号取自 tag**，写成 `v` 加三段数字，要比上一版大。上一版是多少，用 `npm view @arcdent/gsearch version` 查。`package.json` 和 `plugin.json` 里的 `0.0.0-dev` 只是占位，不用动。
- **Release 说明自动生成**，取两版之间的提交标题，标题里「 - 」后面的内容会变成子列表。
- **试没发布的插件**：`claude --plugin-dir plugins/gsearch-web`。
- **试刚发布的 npm 包**：`npx -y @arcdent/gsearch@latest --list-tools`，第一行就是版本号。在仓库目录里别省掉 `@latest`，不然 npm 会把它当成本地的包，报 `command not found`。

出了问题：

| 情况 | 怎么办 |
|:-----|:-------|
| 只是网络出错 | 在 Actions 里点 Re-run failed jobs。已经发到 npm 的包会先核对内容，一致就跳过 |
| 测试没过，或者代码有问题 | 在 `dev` 修好，换下一个版本号再发 |
| 发出去的版本有问题 | 同一个版本号在 npm 上不能发第二次，修好后发下一个版本号 |

不要手动建 Release：插件总是从最新 Release 的 `gsearch-web.zip` 安装，缺了这个文件就装不上。

## 设计取舍

**自己实现，不代理官方 MCP。** 同时跑几家的官方 MCP，每家都要一个进程、一条 stdio 通道、一份配置。这里直接调用 Exa 和 Tavily 的 REST API、Firecrawl 的 JS SDK，工具名、参数处理和输出截断都统一。理由见 [ADR-0001](docs/adr/0001-unify-search-crawl-reimplement.md)。唯一的例外是 Exa 的免费通道走它官方托管的 MCP，因为 Exa 的接口不带 key 用不了，见 [ADR-0003](docs/adr/0003-search-layer-on-exa.md)。

**先 Exa，后 Tavily，再走免费通道。** Exa 搜得更准，还能按字段抽取；Tavily 能读到不少 Exa 读不到的网页，比如知乎专栏和 CSDN。每一家最多认真回答一次，免费通道只顶替不能用的 key，所以一次调用最多等两个慢请求，各 25 秒，不会碰到不少客户端 60 秒的超时。没读到的网址才交给下一家，读到的不重复花钱。理由见 [ADR-0004](docs/adr/0004-fall-back-from-exa-to-tavily.md)，完整规则见[配置说明](docs/configuration.md#一家不行时怎么办)。

**用插件接管内置工具，而不是劝模型换工具。** Claude Code 的模型习惯先用内置的 WebSearch 和 WebFetch，部分子代理也只有这两个。插件让它们背后走 gsearch，再把重复的三个 MCP 工具藏起来。WebFetch 只在读不到时才换，因为它平时返回得比 gsearch 短。理由见 [ADR-0005](docs/adr/0005-plugin-takes-over-built-in-web-tools.md)。

**只保留 6 个工具。** 几家的官方服务一起装，搜索、读网页这几类工具每家都有一套。gsearch 每类只留一个，AI 选工具时不用在重复的工具之间犹豫，每轮对话带上的工具说明也更短。新能力能做成现有工具的参数，就不加新工具，比如按字段抽取是 `extract` 的 `schema` 参数。代价是不提供官方的网页交互、网页监控、付费数据源等能力，README 里写明了这些需求该用官方 MCP。

**key 只解析一次，各家互不相干。** 所有 key 只在 `config.ts` 读取，其他模块用它导出的值。每一家有自己的 key 池，一家的 key 停用或冷却不影响别家。报错和日志里只写 key 的序号。

**空参数不发给上游。** 空字符串、`null`、空数组在发出请求前统一去掉，免得被上游当成筛选条件。

**返回内容有长度上限。** 每个工具的返回都会截断，免得一次调用把客户端的上下文撑满。具体数字见 [docs/tools.md](docs/tools.md#返回内容的长度上限)。

**`crawl` 等作业结束再返回。** 一次调用拿到完整结果，AI 不用自己轮询作业状态，所以没有单独的查询作业工具。代价是大站点可能超过客户端的等待时间。轮询出错时不换 key 重新建作业，免得同一次抓取跑两遍、扣两次额度。

**`research` 最多等 45 秒。** 调研可能要几分钟，而不少 MCP 客户端等 60 秒就会超时，所以没跑完时先返回任务编号。接着等还是调 `research`，只传 `runId`，没有另做查询工具。默认用便宜的 `low` 档，也只开放价格固定的档位，免得一次调用花掉意料之外的钱。

## 和官方 MCP 的对比数据

| | gsearch | exa-mcp-server 3.7.0 | firecrawl-mcp 3.41.0 |
|:--|:--|:--|:--|
| 工具数 | 6 | 默认 4 个，全部打开是 5 个 | 源码里登记了 32 个 `firecrawl_` 开头的工具名，其中一部分按条件注册，本地默认实际列出几个没有测 |
| 工具定义合计 | 7624 字符 | 默认 6884 字符，全部打开 13940 字符 | 没测 |

gsearch 测于 2026-12-19，exa-mcp-server 测于 2026-12-18，都是统计服务器实际列出的工具，字符数只算名称、说明和参数；Exa 测的是官方托管的服务，带了 key。firecrawl-mcp 是 2026-11-21 下载 npm 包读源码统计的，没有实际运行。官方包更新很快，这些数字只代表上面的版本。

## 其他分支

鹭岛书阁的资料检索与下载在 [`ludao` 分支](https://github.com/ArcDent/general-search-mcp/tree/ludao)，它通过 merge 跟进 `main`，设计记录见 [ADR-0002](docs/adr/0002-library-layer-opt-in-ludao.md)。这个分支不发布到 npm，要用的人自己编译，步骤见 [README](README.md#鹭岛书阁)。
