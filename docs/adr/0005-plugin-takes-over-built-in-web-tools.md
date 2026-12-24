---
status: accepted
---

# A Claude Code plugin answers the built-in web tools with gsearch

Claude Code's model tends to reach for its built-in `WebSearch` and `WebFetch` even when
gsearch is connected, and some of its subagents have no MCP tools at all. So an optional
plugin answers `WebSearch` with gsearch, re-reads with `extract` the pages `WebFetch` is
refused, and hides `search`, `extract` and `scrape`, which would only duplicate them.

`WebFetch` keeps its own first attempt because it is cheap: it returned a median of 926
characters over 407 calls. It failed 55 times, and `extract` read 31 of the 37 failed
pages tried again.

## Considered Options

- **Server instructions and `alwaysLoad` only:** a few lines, but the model may still pick
  the built-in tools, and subagents without MCP tools gain nothing.
- **Let Exa write a summary instead of returning passages:** about as long as five
  500-character passages once sources are added, slower, and it cannot be checked.
- **Hide all six tools:** rejected, because `research`, `crawl` and `map` have no
  built-in counterpart.

## Consequences

- Claude Code stops moving a hooked tool to the background, so searches always block.
- Hooks and built-in result shapes change with Claude Code, and the plugin has to follow.
- Passages are 500 characters by default for every client. At the former 1000, a search
  answered through the plugin would cost far more context than the built-in one.
- Local names, IP addresses and URLs with a login, token or signature are never sent to an
  Engine just because `WebFetch` could not read them. An intranet site on an ordinary
  domain cannot be told apart.
