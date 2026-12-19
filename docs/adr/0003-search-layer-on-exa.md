---
status: accepted
---

> Tavily came back as the backup on 2026-12-19, see
> [ADR-0004](0004-fall-back-from-exa-to-tavily.md). The decision below still holds.

# The Search Layer runs on Exa, and keyless calls go through Exa's hosted MCP server

The Search Layer moves from Tavily to Exa, which adds field extraction and
multi-step research. Exa's REST API has no keyless access, so without a key
`search` and `extract` call Exa's hosted MCP server instead: the README promises
that search can be tried before signing up. This is the one exception to
[ADR-0001](0001-unify-search-crawl-reimplement.md), and its reasons still hold,
because no child process is added and gsearch keeps its own tool names and output.

## Considered Options

- **Require a key for search:** the least code, but a new user has to register
  before the first search.
- **Use the `exa-js` SDK for keyed calls:** rejected because its errors carry no
  response headers, so the key pool could not honour `Retry-After`.

## Consequences

- Exa can change its hosted tools at any time, so the keyless path can break while
  the keyed path keeps working. Keyless errors therefore point to `EXA_API_KEY`.
- The hosted page reader ignores arguments it does not know. gsearch rejects the
  ones that need a key itself, rather than let them silently do nothing.
- Tool parameters use Exa's own names. Callers that relied on the Tavily-era names
  have to change them; see [docs/configuration.md](../configuration.md).
