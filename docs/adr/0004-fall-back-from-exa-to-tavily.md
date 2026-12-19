---
status: accepted
---

# `search` and `extract` fall back from Exa to Tavily, then to free access

Exa searches better and can extract fields, but it cannot read some sites that matter
to our users: of six Zhihu columns it read two and Tavily all six, and of five CSDN
posts it read none and Tavily four. So Tavily stays as the second Engine, and when no
key works, both are asked without one. The order is Exa, Tavily, Exa's free access,
Tavily's free access.

Each Engine answers at most once per call. Free access only stands in for keys that do
not work, because it reaches exactly the same pages. This also caps a call at two slow
requests of 25 seconds, below the 60-second limit of many MCP clients.

## Considered Options

- **Ask Exa's free access before Tavily:** saves Tavily credits, but it allows about one
  call per second and has no field extraction or deep search.
- **Let Tavily answer `schema` and `maxAgeHours` with plain page text:** rejected. A call
  that expects a few fields for many URLs would get whole pages instead, and Tavily does
  not say how old its copy is. These options fail when Exa cannot serve them.
- **Add Firecrawl as a third reader:** reads a few more sites, but each page takes 4 to 25
  seconds. `scrape` is there when a caller wants it.

## Consequences

- A page that Exa reports as read can still be a verification page. Text under 250
  characters, not counting images, is therefore treated as unread.
- Falling back hides a broken key, so every result names its Engine and the reason an
  Engine was skipped.
- Queries and URLs that Exa cannot answer are also sent to Tavily.
