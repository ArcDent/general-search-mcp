# 工具参数

gsearch 提供 6 个工具：`search`、`extract` 先用 Exa，不行再用 Tavily；`research` 由 Exa 提供；`scrape`、`crawl`、`map` 由 Firecrawl 提供。

| 工具 | 做什么 | 必填参数 |
|:-----|:-------|:---------|
| [`search`](#search) | 联网搜索，返回排好序的标题、链接、日期和相关段落 | `query` |
| [`extract`](#extract) | 读取一个或多个已知网址的正文，也可以只取指定的字段 | `urls` |
| [`research`](#research) | 多步调研，返回答案和来源 | `query` 或 `runId` |
| [`scrape`](#scrape) | 把一个已知页面抓成 markdown 等格式 | `url` |
| [`crawl`](#crawl) | 从一个网址出发抓取整站，等抓取作业结束再返回 | `url` |
| [`map`](#map) | 列出站点下能找到的网址，不抓正文 | `url` |

不填 key 时哪些工具能用、什么时候会换到 Tavily，见[配置说明](configuration.md#不填-key-会怎样)。

## 怎么选

- 不知道答案在哪：用 `search`
- 已经有网址：`extract` 一次能读多个网址，也能按字段抽取；`scrape` 只抓一个页面，但可以去掉导航和页脚、等动态内容加载完再抓
- 要查很多来源才能回答，或者要列一份清单：用 `research`，每次调研单独收费
- 要抓一整个站：先用 `map` 看看有哪些页面，再用 `crawl` 加上 `includePaths` 限定路径批量抓

## search

| 参数 | 默认值 | 说明 |
|:-----|:-------|:-----|
| `query` | 必填 | 用自然语言写要找什么，来源类型和时间也写在这里，如「本周关于某某的新闻报道」 |
| `objective` | 无 | 这次搜索的目标：哪些内容该排在前面、哪些要排除、要找哪些事实。只影响排序，只有带 key 的 Exa 会用 |
| `type` | `auto` | `lite` 更快更便宜，但只查缓存；`deep` 分几步搜，适合难找的问题，通常要 3 到 15 秒，没有 key 时多半用不了 |
| `numResults` | `5` | 返回几条，1 到 20。超过 10 条的部分，Exa 每条多收 $0.001 |
| `includeDomains`、`excludeDomains` | 不限 | 只看或排除这些域名，可以带路径，如 `github.com/nodejs` |
| `startPublishedDate`、`endPublishedDate` | 不限 | 只要这个日期之后或之前发布的网页，格式 `YYYY-MM-DD`。没有发布日期的网页会全部去掉，所以一般把时间写进 `query` 更合适 |
| `userLocation` | 不限 | 优先某个国家的结果，写两位国家代码，如 `JP`。只影响排序，Tavily 不用 |
| `highlightChars` | `500` | 每条结果的相关段落给多少字符，100 到 2000。答案需要更多上下文时调大 |
| `text` | `false` | 附上每条结果的网页正文 |

## extract

| 参数 | 默认值 | 说明 |
|:-----|:-------|:-----|
| `urls` | 必填 | 要读取的网址，一次最多 100 个，可以是 PDF |
| `query` | 无 | 只返回和这个问题相关的段落，不返回全文 |
| `schema` | 无 | 要抽取哪些字段，用 JSON Schema 写。每个网页返回一份 JSON，不返回正文；同时给了 `query` 时，按它的意思来抽 |
| `maxAgeHours` | 无 | 最多接受多少小时前的缓存，0 到 720，`0` 表示现抓。不填时只要有缓存就用，不管多旧 |

`schema` 和 `maxAgeHours` 只有带 key 的 Exa 能用。每个网页都会注明来自哪一家，Exa 带 key 时还会注明是缓存还是现抓。

按字段抽取的例子，从一个页面里取出标题和版本号：

```json
{
  "urls": ["https://nodejs.org/en/about/previous-releases"],
  "schema": {
    "type": "object",
    "properties": {
      "pageTitle": { "type": "string" },
      "ltsVersions": { "type": "array", "items": { "type": "string" } }
    }
  }
}
```

Exa 读不到的网页会交给 Tavily，两家都读不到的，连同原因列在返回内容的 `Failed URLs` 里。2026-12-19 实测了一批难读的站点，每个站点试了 2 到 6 篇：

| 站点 | 结果 |
|:-----|:-----|
| 知乎专栏、CSDN、X | 主要靠 Tavily，Exa 大多读不到 |
| 知乎问答 | Exa 读不到；Tavily 多数返回乱码，因为网站用特殊字体打乱了汉字 |
| ResearchGate | 两家都读不到，可以换 `scrape` |
| Reddit、百度贴吧 | 都读不到，`scrape` 也不行 |

## research

| 参数 | 默认值 | 说明 |
|:-----|:-------|:-----|
| `query` | 和 `runId` 二选一 | 用自然语言写要调研什么 |
| `effort` | `low` | 投入多少，按次收固定价格：`minimal` $0.012、`low` $0.025、`medium` $0.10、`high` $0.50 |
| `outputSchema` | 无 | 结果要哪些字段，用 JSON Schema 写，返回 JSON。适合列清单 |
| `runId` | 无 | 继续等一个没跑完的任务，不会另外收费。给了它，其他参数都不起作用 |

`research` 需要 key，一次调用最多等 45 秒。没跑完时会返回任务编号，AI 再调一次 `research`、只传 `runId` 就能接着等。重新传 `query` 会新建一个任务，再收一次费。

上面的价格是 2026-12-18 查的，以 [Exa 官网](https://exa.ai/docs/admin/pricing)为准。

## scrape

| 参数 | 默认值 | 说明 |
|:-----|:-------|:-----|
| `url` | 必填 | 要抓取的网址 |
| `formats` | `["markdown"]` | 还可以要 `html` 或 `links`。`rawHtml`、`screenshot` 目前拿不到内容，会返回 `(no content returned)` |
| `onlyMainContent` | `true` | 去掉导航和页脚，只留正文 |
| `includeTags`、`excludeTags` | 无 | 只保留或去掉这些 HTML 标签、选择器 |
| `waitFor` | 无 | 先等多少毫秒再抓，给动态内容留出加载时间 |
| `timeout` | 无 | 请求超时，单位毫秒 |
| `mobile` | `false` | 模拟手机访问 |
| `maxAge` | 无 | 缓存在这么多毫秒以内就直接用缓存 |

## crawl

`crawl` 会建一个抓取作业，一直等到作业结束才返回。页数多的站点可能超过客户端的等待时间，先用 `limit` 和 `includePaths` 把范围收小。

| 参数 | 默认值 | 说明 |
|:-----|:-------|:-----|
| `url` | 必填 | 起始网址 |
| `limit` | `20` | 最多抓多少页 |
| `maxDiscoveryDepth` | 无 | 从起始页往下最多跟几层链接 |
| `sitemap` | 无 | 怎么用站点地图：`include`、`skip`、`only` |
| `includePaths`、`excludePaths` | 无 | 按路径正则筛选，如 `/docs/.*` |
| `allowExternalLinks` | `false` | 跟着链接抓到外站 |
| `crawlEntireDomain` | `false` | 抓整个域名，不只抓起始路径下面的页面 |
| `scrapeOptions` | 无 | 每一页的抓取选项，如 `{"formats":["markdown"],"onlyMainContent":true}` |
| `pollInterval` | `2` | 等待期间每隔几秒查一次作业状态 |
| `timeout` | 无 | 最多等多少秒 |

## map

| 参数 | 默认值 | 说明 |
|:-----|:-------|:-----|
| `url` | 必填 | 站点网址 |
| `search` | 无 | 按关键词筛选网址 |
| `sitemap` | 无 | 怎么用站点地图：`include`、`skip`、`only` |
| `includeSubdomains` | `false` | 把子域名也算进来 |
| `limit` | 无 | 最多返回多少个网址 |
| `ignoreQueryParameters` | 无 | 只有查询参数不同的网址算作同一个 |

## 返回内容的长度上限

为了不把对话撑爆，返回内容超过下面的长度会被截掉，并注明截掉了多少字符，或者还有多少条没列出：

| 工具 | 上限 |
|:-----|:-----|
| `search` | Exa 的相关段落合计约为「条数 × `highlightChars`」，默认每条 500 字符，按相关程度分给各条，不另外注明；Tavily 的每条最多 `highlightChars` 字符。开了 `text` 时，每条结果的正文最多 4000 字符 |
| `extract` | 每个网址最多 12000 字符 |
| `research` | 最多 20000 字符 |
| `scrape` | 最多 20000 字符 |
| `crawl` | 最多列出 40 页，每页最多 1500 字符；`limit` 超过 40 时，多抓的页面不会显示 |
| `map` | 最多列出 300 个网址 |

在终端运行 `npx -y @arcdent/gsearch --list-tools` 可以列出全部工具和它们的英文说明。
