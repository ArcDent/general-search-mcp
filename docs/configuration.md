# 配置说明

## 环境变量

| 变量 | 作用于 | 默认值 | 说明 |
|:-----|:-------|:-------|:-----|
| `EXA_API_KEY` | 搜索 | 空 | Exa 的 key，搜索层先用它。到 [dashboard.exa.ai](https://dashboard.exa.ai/api-keys) 申请 |
| `TAVILY_API_KEY` | 搜索 | 空 | Tavily 的 key，Exa 不行时用它。到 [app.tavily.com](https://app.tavily.com) 申请 |
| `FIRECRAWL_API_KEY` | 抓取 | 空 | Firecrawl 的 key，到 [firecrawl.dev](https://www.firecrawl.dev/app/api-keys) 申请 |
| `FIRECRAWL_API_URL` | 抓取 | 空 | 自己部署的 Firecrawl 地址，见[连接自己部署的 Firecrawl](#连接自己部署的-firecrawl) |
| `KEY_ROTATION` | 三家 | `sequential` | 配了多个 key 时怎么选，见[多 key 轮换](#多-key-轮换) |

三个 key 变量都可以写多个 key，用英文逗号分隔。

这些变量可以写在客户端配置的 `env` 里，写法见 [README 第 4 步](../README.md#第-4-步可选填上-key)；也可以写在 `.env` 文件里，见[用 .env 存 key](#用-env-存-key)。

## 不填 key 会怎样

三家各自判断有没有 key，互不影响，可以只填其中一家。一家没有 key，或者 key 全都用不了时，会改走它的**免费通道**，也就是不带 key 也能用的那部分功能：

| 提供方 | 免费通道能做什么 | 限制 |
|:-------|:-----------------|:-----|
| Exa | `search` 和 `extract` 的基本功能，`extract` 的正文里没有链接 | 不支持 `deep`、`query`、`schema`、`maxAgeHours`，`objective` 不起作用。每秒调用一次没有被拒，同时调用 10 次有 4 次被拒 |
| Tavily | `search` 和 `extract`，功能和带 key 时一样 | 按出口 IP 限速，和别人共用出口时容易被拒：隔 11 分钟试一次，3 次里通了 1 次 |
| Firecrawl | 只有 `scrape` | 按 IP 每天限量，走 VPN 或代理的出口会被拒 |

表里的限制测于 2026-12-18 和 19 日。免费通道由各家决定，以后可能会变。

Exa 的接口本身必须带 key，所以它的免费通道走的是官方托管的 MCP 服务 `https://mcp.exa.ai/mcp`。Exa 的文档写明，不带 key 时要用 IPv4 直接访问，走 IPv6 或代理需要 key。

`research` 需要 Exa 的 key，`crawl` 和 `map` 需要 Firecrawl 的 key，没有就用不了。

## 一家不行时怎么办

`search` 和 `extract` 按这个顺序找能用的：

1. Exa，用你的 key
2. Tavily，用你的 key
3. Exa 的免费通道
4. Tavily 的免费通道

没填 key 的那一家，跳过带 key 的那一步。

| 遇到什么 | 怎么办 |
|:---------|:-------|
| key 无效、额度用完、被限流 | 先换同一家的下一个 key，都不行再往下走 |
| 有的网页读不到，或者正文去掉图片后不足 250 个字符 | 只把这几个网址交给下一家。正文太短多半是验证页，两家都读到时留较长的 |
| 搜索 0 条、服务出错、25 秒没返回 | 换下一家 |
| 参数写错，或者内容违反 Exa 的政策 | 直接报错，不换 |

- **每一家最多回答一次。** 带 key 正常回答过，就不再走它的免费通道，因为实测 Exa 带 key 读不到的网页，免费通道同样读不到。
- **换了家会写明。** 结果里有 `Results from Tavily` 或 `Source: Tavily`。某一家整个用不了时，开头还有一行原因，比如 `Note: Exa: HTTP 401 …`，看到它就该检查这一家的 key 了。
- **`schema` 和 `maxAgeHours` 只有带 key 的 Exa 能用。** 别家按字段抽取不了，也保证不了内容有多新，所以 Exa 读不到就算失败，不会拿别的内容充数。
- **换到 Tavily 后，`objective` 和 `userLocation` 不起作用。** 它们只影响排序。
- **Exa 没答上来的搜索词和网址会发给 Tavily**，没填 `TAVILY_API_KEY` 时也一样。

`scrape` 在 Firecrawl 的 key 全都用不了时改走免费通道，连的是自己部署的实例时不会。`crawl`、`map` 和 `research` 没有后备，直接报错。

## 确认 key 是否生效

服务器启动时会在 stderr 打一行日志，写明每一家有几个 key、用哪种轮换方式，不会打印 key 本身。在客户端的 MCP 日志里能看到：

```text
[gsearch] running on stdio — Exa: 2 keys, Tavily: 1 key, Firecrawl: no key, key rotation: sequential
```

`no key` 表示没读到这一家的 key。`Firecrawl (self-hosted)` 表示抓取层连的是自己部署的实例。

## 用 .env 存 key

不想把 key 写在客户端配置里，可以单独建一个目录放 `.env`，比如 `~/.config/gsearch/.env`，内容照着 [.env.example](../.env.example) 写，填上需要的 key。`.env` 里是明文，不要放在会提交到 git 的目录里。

服务器读取的是**启动时所在目录**下的 `.env`，而客户端启动服务器时所在的目录不固定，所以要在启动命令里先切过去。macOS 和 Linux 可以这样写：

```json
{
  "mcpServers": {
    "gsearch": {
      "command": "/bin/sh",
      "args": ["-c", "cd ~/.config/gsearch && exec npx -y @arcdent/gsearch"]
    }
  }
}
```

Windows 上也是同样的思路，先切到 `.env` 所在的目录，再启动 `npx -y @arcdent/gsearch`。不方便的话，直接把 key 写在客户端配置的 `env` 里。

## 多 key 轮换

三个 key 变量都可以用英文逗号写多个 key，比如 `fc-aaa,fc-bbb`。三家各用各的 key，一家的 key 停用或冷却，不影响另外两家。

**选哪个 key**，由 `KEY_ROTATION` 决定，三家共用：

| 取值 | 怎么选 | 适合 |
|:-----|:-------|:-----|
| `sequential` | 一直用排在最前面的可用 key，出问题才换下一个 | 主 key 加备用 key，或者免费 key 在前、付费 key 兜底 |
| `round-robin` | 每次调用换下一个 key | 把用量平摊到各个 key |

填了其他值按 `sequential` 处理，并在启动日志里提示。

**什么时候换 key**，看上游返回什么：

| 上游返回 | 这个 key 怎么处理 |
|:---------|:------------------|
| 401 | key 无效，本次进程内不再使用 |
| 402，以及 Tavily 的 432、433 | 额度用完，歇 1 小时 |
| 429，带 `Retry-After` | 按给的秒数歇，最长 24 小时 |
| 429，不带 `Retry-After` | 从 60 秒起，每次翻倍，最长 1 小时；这个 key 成功一次后重新从 60 秒算 |
| 其他错误 | 不换 key |

遇到上面要换 key 的情况，同一次调用会马上换下一个 key 重试，每个 key 最多试一次。另外几点：

- **全部 key 都不可用时**，按[一家不行时怎么办](#一家不行时怎么办)往下走。说明里写明几个停用、几个在冷却、最早多少秒后能重试，只出现 key 的序号，不出现 key 本身。
- **只写一个 key 时不冷却**，每次调用都会先试它，不行再往下走。
- **`crawl` 不会重复建作业**：作业建好之后轮询出错，只记下这个 key 的状态，不换 key 重新建，报错里带上作业 ID。
- **`research` 只用创建任务的那个 key 查进度**：查询出错时不会重新建任务，报错里带上任务编号，可以传 `runId` 接着等。
- **同一账号下的多个 key 通常共享额度**，轮换只能把不同账号的额度加在一起。
- **多个 key 只写在客户端配置的 `env` 或 `.env` 里**，不要导出到全局 shell 环境。否则同一个终端里其他读这些变量的工具会读到整串逗号分隔的值。

## 连接自己部署的 Firecrawl

把 `FIRECRAWL_API_URL` 设成你的实例地址，比如 `https://firecrawl.your-domain.com`，抓取层就不再连官方云端。实例要不要 key 看你自己的部署；不需要的话只配 `FIRECRAWL_API_URL` 即可，请求不会带 key。

不用自建实例时，不要写这一项。写成空值会让 Firecrawl SDK 拿空地址发请求，所有抓取都会报 `Invalid URL`。

## 从 Tavily 版本升级

2026-12-18 起，搜索层默认用 Exa，Tavily 改作后备。`TAVILY_API_KEY` 照旧有效，再加上 `EXA_API_KEY` 并重启客户端即可。`TAVILY_HUMAN_ID` 不再读取。

`search` 和 `extract` 的参数名也换了。AI 会自己读到新的参数，只有在提示词或脚本里写过旧参数名时才需要改：

| 旧参数 | 现在 |
|:-------|:-----|
| `search_depth` | `type`：`basic` 对应 `auto`，`advanced` 对应 `deep`，`fast` 和 `ultra-fast` 对应 `lite` |
| `max_results` | `numResults` |
| `include_domains`、`exclude_domains` | `includeDomains`、`excludeDomains` |
| `start_date`、`end_date` | `startPublishedDate`、`endPublishedDate` |
| `country` | `userLocation`，国家全称改成两位代码 |
| `include_raw_content` | `text` |
| `topic`、`time_range` | 去掉，写进 `query` |
| `include_images`、`include_image_descriptions`、`include_favicon` | 去掉 |
| `extract_depth`、`format` | 去掉，`extract` 固定返回 markdown |
