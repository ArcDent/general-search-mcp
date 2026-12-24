# gsearch

A single MCP server that unifies web search and web crawling behind one tool
surface: a Search Layer powered by Exa, with Tavily as backup, and a Crawl Layer
powered by Firecrawl.

## Language

**Search Layer**:
The group of tools that answer "find information / read a known page / work out an
answer". Contains `search`, `extract`, and `research`.
_Avoid_: search module, exa group

**Crawl Layer**:
The group of tools that discover and harvest site content using the Firecrawl
engine. Contains `scrape`, `crawl`, and `map`.
_Avoid_: crawl module, firecrawl group

**Engine**:
The upstream provider a tool delegates to. Three exist: Exa and Tavily (Search
Layer) and Firecrawl (Crawl Layer). Each has its own keys, kept apart from the others.
_Avoid_: backend, provider, vendor

**Fallback**:
Asking the next Engine when one cannot answer a call or read a page. Only `search`
and `extract` have it, in the order Exa, Tavily, then both through Free access.
_Avoid_: retry, rotation (that is the next key of the same Engine)

**Free access**:
What an Engine offers without a key, rate-limited: basic `search` and `extract` for Exa,
both in full for Tavily, `scrape` for Firecrawl. It stands in for an Engine's keys when
there are none or none of them works.
_Avoid_: anonymous mode, keyless mode

**search**:
Query the open web for a topic and return ranked results with the relevant
passages and source URLs. Exa engine, Tavily as Fallback.
_Avoid_: web-search, query

**extract**:
Pull the cleaned content of one or more already-known URLs, or only named fields
of it. Exa engine, Tavily as Fallback.
_Avoid_: fetch, read

**research**:
Have the Exa Agent work through a multi-step question and return one sourced
answer. Exa engine.
_Avoid_: deep search (that is a `type` of `search`), agent

**Run**:
One piece of work started by `research`, identified by its `runId` and billed once,
when it is created. A Run outlives the tool call that started it.
_Avoid_: job (that is a `crawl`), session

**scrape**:
Retrieve the content of a single known page as structured data or markdown.
Firecrawl engine.
_Avoid_: get, fetch-page

**crawl**:
Traverse a site from a root URL and collect content across many pages, polling
the job to a terminal state before returning. Firecrawl engine.
_Avoid_: spider, deep-crawl

**map**:
Enumerate the URLs discoverable under a site without fetching page bodies.
Firecrawl engine.
_Avoid_: sitemap, list-urls

**Plugin**:
The Claude Code plugin `gsearch-web`, shipped from this repository but not in the npm
package. It connects Claude Code's built-in web tools to gsearch.
_Avoid_: extension, mod

**Takeover**:
The Plugin answering a call the model made to a built-in tool. It always answers
`WebSearch`; it answers `WebFetch` only for a page the built-in tool could not read.
_Avoid_: Fallback (that is between Engines), proxy
