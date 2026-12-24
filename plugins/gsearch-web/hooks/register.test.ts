import type { Args, EventResult, On, ToolCallResult } from 'claude-code'
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const BUNDLED = 'plugin:gsearch-web:bundled'
const SEARCH = { tool: 'WebSearch', tool_use_id: 's', query: '茶', mode: 'standard' } as const
const FETCH = { tool: 'WebFetch', tool_use_id: 'f', url: 'https://example.com/', prompt: '产地' } as const
const reply = (text: string, isError = false) => ({ value: { content: [{ type: 'text', text }], isError } })

async function world($: Engine, on: On, existing: 'connected' | 'unlisted' | 'failed' = 'connected', bundled: string | false = BUNDLED) {
  const connections: string[] = []
  const calls: Args<'mcp.call'>[] = []
  const notices: string[] = []
  const builtins: string[] = []
  const answers = {
    bundled,
    mcp: reply('正文') as EventResult<'mcp.call'>,
    fetch: { result: { code: 403 } } as ToolCallResult,
  }
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.toast', (_, e) => {
    notices.push(e.text)
    return { value: undefined }
  })
  on('mcp.connect', (_, e) => {
    connections.push(e.server)
    if (e.server === 'gsearch' && existing !== 'connected') {
      return { value: { isConnected: false, reason: existing, message: '连接未完成' } }
    }
    if (e.server === 'bundled' && !answers.bundled) return { value: { isConnected: false, reason: 'failed', message: '启动失败' } }
    return { value: { isConnected: true, server: e.server === 'bundled' ? answers.bundled as string : e.server } }
  })
  on('mcp.call', (_, e) => {
    calls.push(e)
    return answers.mcp
  })
  on('tool.run', (_, e) => {
    builtins.push(e.tool)
    return e.tool === 'WebSearch' ? { result: '内置搜索', context: ['原说明'] } : answers.fetch
  })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  return { connections, calls, notices, builtins, answers }
}

describe('选择服务', () => {
  test('已有 gsearch 时只连接它，使用默认搜索配置', async ($, on) => {
    const { connections, calls, notices } = await world($, on)
    await $.tool.run(SEARCH)
    expect(connections).toEqual(['gsearch'])
    expect(calls[0]).toMatchObject({ server: 'gsearch', args: { type: 'auto', numResults: 5, highlightChars: 500 } })
    expect(notices).toEqual([])
  })

  test('没配过才连接自带服务，多次搜索只提示一次免费限速', async ($, on) => {
    const { connections, calls, notices } = await world($, on, 'unlisted')
    await Promise.all([$.tool.run(SEARCH), $.tool.run({ ...SEARCH, tool_use_id: 's2' })])
    expect(connections).toEqual(['gsearch', 'bundled'])
    expect(calls.map(c => c.server)).toEqual([BUNDLED, BUNDLED])
    expect(notices).toEqual(['gsearch 还没填密钥，先用免费通道，会限速。执行 /plugin configure gsearch-web@gsearch 填写'])
  })

  test('配过但启动时还没连好，之后照样用它', async ($, on) => {
    const { connections, calls, builtins } = await world($, on, 'failed')
    await $.tool.run(SEARCH)
    expect(connections).toEqual(['gsearch'])
    expect(calls.map(c => c.server)).toEqual(['gsearch'])
    expect(builtins).toEqual([])
  })

  test('自带服务起不来时用内置搜索并保留原说明，恢复后接着用它', async ($, on) => {
    const { calls, answers } = await world($, on, 'unlisted', false)
    expect(await $.tool.run(SEARCH)).toEqual({
      result: '内置搜索', context: ['原说明', 'gsearch 没能搜索，这次用的是内置搜索。原因：启动失败'],
    })
    expect(calls).toEqual([])
    answers.bundled = BUNDLED
    await $.tool.run(SEARCH)
    expect(calls.map(c => c.server)).toEqual([BUNDLED])
  })

  test('同一个服务已用别的名字运行时，也藏起那个名字下的工具', async ($, on) => {
    on('tool.offer', () => ({ isOffered: true }))
    const { calls } = await world($, on, 'unlisted', 'my search')
    await $.tool.run(SEARCH)
    expect(calls[0]!.server).toBe('my search')
    const provider = { plugin: 'mcp:my search', tier: 'user' } as const
    const isOffered = async (tool: string) => (await $.tool.offer({ tool, provider, for: 'list' })).isOffered
    expect(await isOffered('mcp__my_search__search')).toBe(false)
    expect(await isOffered('mcp__other__search')).toBe(true)
  })
})

describe('WebSearch', () => {
  test('立即加载，保留说明', async ($, on) => {
    on('tool.describe', (_, e) => ({ description: e.description, isDeferred: true }))
    const provider = { plugin: 'engine', tier: 'core' } as const
    expect(await $.tool.describe({ tool: 'WebSearch', description: '搜索', provider, isDeferred: true }))
      .toEqual({ description: '搜索', isDeferred: false })
  })

  test('域名、深度搜索和用户配置传给 search', { options: { numResults: 8, highlightChars: 900 } }, async ($, on) => {
    const { calls, builtins } = await world($, on)
    const input = { ...SEARCH, mode: 'extended' as const, allowed_domains: ['a.com'], blocked_domains: ['b.com'] }
    const answer = await $.tool.run(input)
    expect(calls[0]).toMatchObject({ tool: 'search', args: {
      query: '茶', includeDomains: ['a.com'], excludeDomains: ['b.com'], type: 'deep', numResults: 8, highlightChars: 900,
    } })
    expect(answer.result).toMatchObject({ query: '茶', results: ['正文'], durationSeconds: expect.any(Number) })
    expect(builtins).toEqual([])
  })

  test('调用抛错和服务报错都改用内置搜索并解释原因', async ($, on) => {
    const { answers } = await world($, on)
    for (const failure of [reply('限速', true), { deny: '限速' }]) {
      answers.mcp = failure
      const answer = await $.tool.run(SEARCH)
      expect(answer.result).toBe('内置搜索')
      expect(answer.context?.[1]).toMatch(/^gsearch 没能搜索，这次用的是内置搜索。原因：.*限速/)
    }
  })

  test('内容政策拒绝时原样返回，不交给内置搜索', async ($, on) => {
    const { answers, builtins } = await world($, on)
    for (const deny of ['拒绝：PROHIBITED_CONTENT', '拒绝：CONTENT_FILTER_ERROR']) {
      answers.mcp = reply(deny, true)
      expect(await $.tool.run(SEARCH)).toEqual({ deny })
    }
    expect(builtins).toEqual([])
  })
})

describe('WebFetch', () => {
  test('只在指定状态和报错时重读，主对话按问题摘录', async ($, on) => {
    const { calls, answers } = await world($, on)
    const kept = [200, 301, 399, 401, 404].map(code => ({ code }))
    for (const result of [...kept, { code: 0, siteStatus: 401 }, { code: 0, siteStatus: 404 }]) {
      answers.fetch = { result }
      expect(await $.tool.run(FETCH)).toEqual(answers.fetch)
    }
    expect(calls).toEqual([])
    const failures = [0, 403, 429, 500, 503].map(code => ({ result: { code } }))
    for (const first of [...failures, { isError: true as const, result: '出错' }]) {
      answers.fetch = first
      expect((await $.tool.run(FETCH)).result).toMatchObject({
        code: 200, url: FETCH.url, result: '内置工具没读到这个网页，以下由 gsearch 读取。\n正文',
      })
    }
    expect(calls[0]).toMatchObject({ tool: 'extract', args: { urls: [FETCH.url], query: FETCH.prompt } })
  })

  test('子代理取整页，重读失败时保留原结果', async ($, on) => {
    const { calls, answers } = await world($, on)
    await $.tool.run({ ...FETCH, agentId: 'a1' })
    expect(calls[0]!.args).toStrictEqual({ urls: [FETCH.url] })
    answers.mcp = reply('限速', true)
    expect(await $.tool.run(FETCH)).toEqual(answers.fetch)
  })

  test('别的插件拒绝读取时照办', async ($, on) => {
    const { calls, answers } = await world($, on)
    answers.fetch = { deny: '不许读' }
    expect(await $.tool.run(FETCH)).toEqual({ deny: '不许读' })
    expect(calls).toEqual([])
  })

  test('重读时去掉 # 后面的部分，普通参数保留', async ($, on) => {
    const { calls } = await world($, on)
    await $.tool.run({ ...FETCH, url: 'https://example.com/a?author=x&page=2#private' })
    expect(calls[0]!.args).toMatchObject({ urls: ['https://example.com/a?author=x&page=2'] })
  })

  test('不把续读、非网页、内网、IP 和含登录信息的网址交给第三方', async ($, on) => {
    const { calls } = await world($, on)
    await $.tool.run({ ...FETCH, offset: 1 })
    for (const url of [
      'ftp://example.com', 'http://localhost', 'http://a.local', 'http://a.INTERNAL.', 'http://a.lan',
      'http://a.home.arpa', 'http://127.0.0.1', 'https://8.8.8.8', 'http://[::1]', 'http://127.1',
      'http://preview.localhost/p', 'http://home.arpa',
      'https://user@example.com', 'https://user:pass@example.com', 'https://a.com/f?X-Amz-Signature=1',
      'https://a.com/f?sv=1&sig=2', 'https://a.com/?access_token=1', 'https://a.com/?apiKey=1',
    ]) await $.tool.run({ ...FETCH, url })
    expect(calls).toEqual([])
  })
})

for (const fetchFallback of [true, false]) {
  test(`读网页后备${fetchFallback ? '开启' : '关闭'}时只隐藏已接管的工具`, { options: { fetchFallback } }, async ($, on) => {
    on('tool.offer', () => ({ isOffered: true }))
    if (!fetchFallback) {
      const { calls, answers } = await world($, on)
      expect(await $.tool.run(FETCH)).toEqual(answers.fetch)
      expect(calls).toEqual([])
    }
    const provider = { plugin: 'gsearch-web', tier: 'user' } as const
    for (const server of ['gsearch', 'plugin_gsearch-web_bundled']) {
      for (const name of ['search', 'extract', 'scrape', 'research', 'crawl', 'map']) {
        const tool = `mcp__${server}__${name}`
        const hidden = name === 'search' || (fetchFallback && ['extract', 'scrape'].includes(name))
        for (const when of ['list', 'call'] as const) {
          expect((await $.tool.offer({ tool, provider, for: when })).isOffered).toBe(!hidden)
        }
      }
    }
  })
}
