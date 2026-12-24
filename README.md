<div align="center">

# gsearch

**一个服务配齐联网搜索、网页抓取和多步调研，只留 6 个常用工具**

![Node](https://img.shields.io/badge/Node.js-%3E%3D20-339933?logo=nodedotjs&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-stdio-8A2BE2)
![License](https://img.shields.io/badge/License-MIT-green)

</div>

## 能做什么

| 你对 AI 说 | 它会调用 | 由谁提供 |
|:-----------|:---------|:---------|
| 「查一下最近关于某某的新闻」 | `search`：联网搜索 | Exa，Tavily 后备 |
| 「读一下这几个网页 https://...」 | `extract`：读取已知网址的正文，也可以只取指定的字段 | Exa，Tavily 后备 |
| 「列出 10 家做某某的公司，附上官网和融资情况」 | `research`：多步调研，给出答案和来源 | Exa |
| 「把这个页面转成 markdown」 | `scrape`：抓取单个网页 | Firecrawl |
| 「这个文档站都有哪些页面？」 | `map`：列出站点的网址 | Firecrawl |
| 「把这个文档站的教程部分都抓下来」 | `crawl`：批量抓取多个页面 | Firecrawl |

## 开始之前

- 装好 [Node.js](https://nodejs.org) 20 或更高版本，终端里运行 `node -v` 可以查看
- 一个支持 MCP 的客户端，比如 Claude Code、Cursor、Claude Desktop
- API key 可以先不准备，搜索功能不填 key 也能试

## 第 1 步：先在终端跑一次

```bash
npx -y @arcdent/gsearch --list-tools   # 能列出 6 个工具就好了
```

`npx` 是 Node.js 自带的，会自动下载 gsearch 再运行，不用另外安装。第一次下载一般要十几秒，网慢时更久。别跳过这一步，不然客户端头一回启动时可能等不及，显示连接失败。

## 第 2 步：接入客户端

点开你用的客户端：

<details>
<summary><b>Claude Code</b></summary>

```bash
claude mcp add gsearch -- npx -y @arcdent/gsearch
```

</details>

<details>
<summary><b>Cursor</b></summary>

编辑 `~/.cursor/mcp.json`。只想在某个项目里用，就编辑那个项目的 `.cursor/mcp.json`：

```json
{
  "mcpServers": {
    "gsearch": {
      "command": "npx",
      "args": ["-y", "@arcdent/gsearch"]
    }
  }
}
```

</details>

<details>
<summary><b>Claude Desktop</b></summary>

打开「设置 → 开发者 → 编辑配置」，会打开 `claude_desktop_config.json`，加入和 Cursor 一样的那段 JSON。保存后重启 Claude Desktop。

</details>

<details>
<summary><b>其他客户端</b></summary>

大多数客户端都用同样的 JSON 格式。找到它的 MCP 配置文件，加入 Cursor 那段即可；找不到配置文件时，看客户端自己的文档。

</details>

## 第 3 步：试一下

重启客户端，对 AI 说「搜一下今天的科技新闻」。能返回带链接的搜索结果，就说明接好了。

## 第 4 步（可选）：填上 key

| 工具 | 不填 key | 填了 key |
|:-----|:---------|:---------|
| `search`、`extract` | 能做普通搜索和读网页，会限速；开着 VPN 或代理时可能被拒 | 全部功能，按 Exa 和 Tavily 账户的额度 |
| `research` | 用不了 | 按次收费，默认每次 $0.025 |
| `scrape` | 能用，会限速；开着 VPN 或代理时可能被拒 | 按 Firecrawl 套餐的额度 |
| `crawl`、`map` | 用不了 | 按 Firecrawl 套餐的额度 |

三家都可以免费注册申请 key，免费额度以官网为准：[Exa](https://dashboard.exa.ai/api-keys)、[Tavily](https://app.tavily.com)、[Firecrawl](https://www.firecrawl.dev/app/api-keys)。可以只填一家，也可以每家填好几个 key，用英文逗号隔开。

Tavily 是搜索和读网页的后备：Exa 的 key 用不了，或者有的网页它读不到时，会自动换成 Tavily，比如知乎专栏和 CSDN 主要靠它读。某一家的 key 全都用不了时，会自动改用它不带 key 的免费通道。

拿到后在配置里加上 `env`。Claude Code 用户先运行 `claude mcp remove gsearch`，再在 `claude mcp add gsearch` 后面加上 `-e EXA_API_KEY=你的key` 重新添加。

```json
{
  "mcpServers": {
    "gsearch": {
      "command": "npx",
      "args": ["-y", "@arcdent/gsearch"],
      "env": {
        "EXA_API_KEY": "你的 Exa key",
        "TAVILY_API_KEY": "tvly-...",
        "FIRECRAWL_API_KEY": "fc-..."
      }
    }
  }
}
```

> [!WARNING]
> key 只写在客户端配置里，不要发到聊天里，也不要提交到 git。

## Claude Code 插件：让内置搜索直接用 gsearch

Claude Code 自带 WebSearch 和 WebFetch，模型往往先用它们，想不起 gsearch。装上插件后，模型照常用内置工具，背后由 gsearch 执行：

| 内置工具 | 装上插件后 |
|:---------|:-----------|
| WebSearch | 改由 gsearch 搜索，返回原文摘录和网址。gsearch 出错时退回内置搜索 |
| WebFetch | 先用内置的。网站拒绝访问时自动换 gsearch 重读，比如知乎专栏 |

`search`、`extract`、`scrape` 会对模型隐藏，免得两套工具并存。`research`、`crawl`、`map` 没有对应的内置工具，照常可用。

在 Claude Code 里运行：

```text
/plugin install gsearch-web --marketplace ArcDent/general-search-mcp
```

安装时会弹出配置界面，可以改结果条数、摘录长度，以及要不要在读不到网页时换 gsearch。

- **以前配过名为 `gsearch` 的 MCP**：插件直接用它和它的 key，密钥那几栏留空。
- **没配过**：插件会自己启动 gsearch，把 key 填进配置界面就行，存在系统凭据里。不填也能用免费通道，会限速。

装之前要知道：

- 搜索会用你自己的 Exa 或 Tavily 额度。
- 搜索不能再转到后台跑。开着「读不到网页时换 gsearch」时，读网页也一样。
- 内网地址、IP 地址，以及带密码、令牌或签名参数的网址不会交给 gsearch。公司内部网站如果用的是普通域名，插件认不出来，介意的话在配置里关掉「读不到网页时换 gsearch」。

## 和官方 MCP 有什么不同

Exa、Tavily 和 Firecrawl 都有官方 MCP 服务器：[exa-mcp-server](https://github.com/exa-labs/exa-mcp-server)、[tavily-mcp](https://github.com/tavily-ai/tavily-mcp) 和 [firecrawl-mcp](https://github.com/firecrawl/firecrawl-mcp-server)。一起装功能最全，但要配好几个服务；搜索、读网页这几类工具每家都有一套，工具列表也长得多。

gsearch 把它们最常用的能力合成 6 个不重复的工具，一个服务、一份配置，还自带多 key 轮换、一家不行自动换另一家，以及返回长度限制，免得把对话撑爆。

这些需求 gsearch 不做，请直接用官方 MCP：

- 让 AI 操作网页，比如点击、输入
- 调研时接入 Similarweb、Fiber.ai 这类付费数据源
- 定期监控网页变化
- 抓取页数很多的大站点：gsearch 的 `crawl` 要等全部抓完才返回，可能超过客户端的等待时间

## 常见问题

**客户端里看不到 gsearch 的工具？**
先重做一遍第 1 步，能列出 6 个工具就说明下载和运行都没问题，再检查客户端的配置。改完配置要重启客户端。

**怎么确认 key 生效了？**
看客户端的 MCP 日志，启动时有一行 `Exa: 1 key, Tavily: no key, Firecrawl: 1 key`。显示 `no key` 就是没读到这一家的 key。

**返回的内容被截断了？**
为了不撑爆对话，每个工具都有返回长度上限，具体数字见[工具参数](docs/tools.md)。

**怎么更新？**
不用管，每次启动都会自动用最新版。装了 Claude Code 插件的话，运行 `claude plugin update gsearch-web@gsearch` 更新插件，它自带的 gsearch 会跟着更新。

**启动时卡住，或者提示超时？**
每次启动都要连 npm 查有没有新版，连不上就会卡住。经常连不上的话，可以装到本机：运行 `npm i -g @arcdent/gsearch`，再把配置里的启动命令换成 `gsearch`，后面不带参数，启动时就不用连 npm 了。这样不会自动更新，想更新时再运行一次这条命令。

## 鹭岛书阁

鹭岛书阁的资料检索不在 npm 包里，要用的话自己拉 `ludao` 分支编译：

```bash
git clone -b ludao https://github.com/ArcDent/general-search-mcp.git
cd general-search-mcp
npm ci
```

编译好之后怎么接入客户端、怎么打开鹭岛的工具，见[这个分支的 README](https://github.com/ArcDent/general-search-mcp/tree/ludao#-接入-mcp-客户端)。

## 更多文档

- [工具参数](docs/tools.md)：每个工具的全部参数，以及返回内容的长度上限
- [配置说明](docs/configuration.md)：全部环境变量、一家不行时怎么换、多 key 轮换、用 `.env` 存 key、连接自己部署的 Firecrawl
- [开发指南与设计取舍](CONTRIBUTING.md)：开发命令、项目结构、为什么这样设计
