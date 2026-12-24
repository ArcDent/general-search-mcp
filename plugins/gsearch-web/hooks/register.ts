import type { EngineInterface, McpContentBlock, PluginOptions, Register } from 'claude-code'

const textOf = (content: readonly McpContentBlock[]) => content.map(block => block.text).join('')

// 拿到这类链接的人就能打开内容，不能交给第三方。
const SECRET_PARAM = /token|sig(nature)?$|secret|passw|credential|api[-_]?key|^key$|auth(?!or)|jwt|session|ticket/i

/** 可以交给第三方重读的网址，去掉了 # 后面的部分；不能交时没有返回值。 */
function shareableUrl(url: string) {
  if (!URL.canParse(url)) return
  const page = new URL(url)
  // 末尾的点不改变域名，不能让它绕过内网后缀检查。
  const host = page.hostname.replace(/\.+$/, '')
  if (!/^https?:$/.test(page.protocol) || page.username || page.password || !host.includes('.')) return
  if (host.startsWith('[') || /^\d+(\.\d+){3}$/.test(host)) return
  if (/(^|\.)(localhost|local|internal|lan|home\.arpa)$/.test(host)) return
  if (page.search.slice(1).split('&').some(pair => SECRET_PARAM.test(pair.split('=')[0]!))) return
  page.hash = ''
  return page.href
}

async function pickServer($: EngineInterface, options: PluginOptions) {
  const existing = await $.mcp.connect('gsearch')
  if (existing.isConnected) return existing.server
  // 会话刚启动时它常常还没连好，所以只看配没配过；真连不上时，后面的调用自己会报错。
  if (existing.reason !== 'unlisted') return 'gsearch'

  const bundled = await $.mcp.connect('bundled')
  if (!bundled.isConnected) throw new Error(bundled.message)
  if (!options.exaKey && !options.tavilyKey && !options.firecrawlKey) {
    $.ui.toast('gsearch 还没填密钥，先用免费通道，会限速。执行 /plugin configure gsearch-web@gsearch 填写')
  }
  return bundled.server
}

// 都是工具名里的写法。用户给同一个服务起了别的名字时，连上后再加进来。
const servers = new Set(['gsearch', 'plugin_gsearch-web_bundled'])
let picked: Promise<string> | undefined

/** 同时来的调用共用一次选择；失败了不记住，下次用到再试。 */
function server($: EngineInterface, options: PluginOptions) {
  return picked ??= pickServer($, options).then(name => {
    servers.add(name.replace(/[^\w-]/g, '_'))
    $.ui.invalidate('tool.offer')
    return name
  }).catch(error => {
    picked = undefined
    throw error
  })
}

async function askGsearch($: EngineInterface, server: string, tool: 'search' | 'extract', args: Record<string, unknown>) {
  const reply = await $.mcp.call(server, tool, args)
  const text = textOf(reply.content)
  if (reply.isError) throw new Error(text)
  return text
}

export const register: Register = (on, options) => {
  on('mcp.connect', { server: 'plugin:gsearch-web:bundled' }, (_, e, next) => {
    if (next.origin.plugin === 'engine') return { deny: '先检查是否已配置 gsearch' }
    return next(e)
  })

  on('session.start', ($, e, next) => {
    // npx 首次下载可能要十几秒，只让需要 gsearch 的调用等它。失败留给用到它的调用处理。
    server($, options).catch(() => {})
    return next(e)
  })

  const hidden = options.fetchFallback ? ['search', 'extract', 'scrape'] : ['search']
  on('tool.offer', { tool: /^mcp__.+__(search|extract|scrape)$/ }, async (_, e, next) => {
    const [, name, tool] = /^mcp__(.+)__(\w+)$/.exec(e.tool)!
    if (!servers.has(name!)) return next(e)
    const isOffered = !hidden.includes(tool!) && (await next(e)).isOffered
    // 会话中途装上插件或改了配置时，下一轮就生效，不用等新会话。
    return { isOffered, breakPromptCache: true }
  })

  on('tool.describe', { tool: 'WebSearch' }, async (_, e, next) => ({
    ...(await next(e)), isDeferred: false,
  }))

  on('tool.run', { tool: 'WebSearch' }, async ($, e, next) => {
    const started = Date.now()
    try {
      const name = await server($, options)
      if (next.signal.aborted) return { deny: '已取消' }
      const text = await askGsearch($, name, 'search', {
        query: e.query,
        includeDomains: e.allowed_domains,
        excludeDomains: e.blocked_domains,
        type: 'mode' in e && e.mode === 'extended' ? 'deep' : 'auto',
        numResults: options.numResults,
        highlightChars: options.highlightChars,
      })
      return { result: { query: e.query, results: [text], durationSeconds: (Date.now() - started) / 1000 } }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      if (/PROHIBITED_CONTENT|CONTENT_FILTER_ERROR/.test(reason)) return { deny: reason }
      const original = await next(e)
      if (original.deny !== undefined) return original
      return { ...original, context: [...(original.context ?? []), `gsearch 没能搜索，这次用的是内置搜索。原因：${reason}`] }
    }
  })

  // 只要注册了 WebFetch 的 hook，Claude Code 就不再把读网页转到后台。
  if (!options.fetchFallback) return
  on('tool.run', { tool: 'WebFetch' }, async ($, e, next) => {
    const started = Date.now()
    const first = await next(e)
    const url = shareableUrl(e.url)
    // 内置工具读不到时给的是 isError；deny 是别的插件拒绝了这次读取，要照办。
    if ((e.offset ?? 0) > 0 || !url || first.deny !== undefined) return first
    if (!first.isError) {
      // code 是 0 时，siteStatus 里可能有网站真正的回答。
      const code = first.result.code || (first.result.siteStatus ?? 0)
      if (!(code === 0 || code === 403 || code === 429 || code >= 500)) return first
    }

    const text = await server($, options).then(name => next.signal.aborted ? undefined : askGsearch($, name, 'extract', {
      urls: [url], ...(e.agentId ? {} : { query: e.prompt }),
    })).catch(() => undefined)
    if (text === undefined) return first
    const result = `内置工具没读到这个网页，以下由 gsearch 读取。\n${text}`
    return { result: {
      bytes: new TextEncoder().encode(result).length, code: 200, codeText: 'OK',
      result, durationMs: Date.now() - started, url: e.url,
    } }
  })
}
