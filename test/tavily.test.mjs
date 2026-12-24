// The Tavily engine with and without keys, using the same key pool throughout.
import assert from "node:assert/strict";
import { test } from "node:test";
import { EngineError } from "../build/search/engine.js";
import { fakeApi } from "./fake-api.mjs";

process.env.TAVILY_API_KEY = "tavily-key-one,tavily-key-two";
process.env.KEY_ROTATION = "sequential";
const fake = fakeApi();
const { tavily } = await import("../build/search/tavily.js");
const url = "https://example.com";
const query = "batteries";
const search = (args) => tavily.search(args, false);
const read = (args) => tavily.read(args, false);

test("search asks for five results and publication dates by default", async () => {
  fake.setRoute(() => ({ status: 200, body: { results: [] } }));
  await search({ query });
  assert.deepEqual(fake.requests, [{
    method: "POST", url: "https://api.tavily.com/search", key: "tavily-key-one",
    body: { query, search_depth: "basic", max_results: 5, include_published_date: true },
  }]);
  const { headers } = fake.requests[0].config;
  assert.equal(headers.get("Authorization"), "Bearer tavily-key-one");
  assert.equal(headers.get("X-Tavily-Access-Mode"), undefined);
});

test("search maps all three depths and filters out undated pages with either date bound", async () => {
  for (const [type, search_depth, start_date, end_date] of [
    ["lite", "fast", "2026-01-01", undefined],
    ["auto", "basic", undefined, "2026-12-01"],
    ["deep", "advanced", "2026-01-01", "2026-12-01"],
  ]) {
    fake.setRoute(() => ({ status: 200, body: { results: [] } }));
    await search({
      query, type, numResults: 2, text: true, objective: "rank reports first", userLocation: "JP",
      includeDomains: ["example.com"], excludeDomains: ["example.org"],
      startPublishedDate: start_date, endPublishedDate: end_date,
    });
    assert.deepEqual(fake.requests[0].body, {
      query, search_depth, max_results: 2, include_published_date: true, include_raw_content: true,
      include_domains: ["example.com"], exclude_domains: ["example.org"], filter_by_published_date: true,
      ...(start_date && { start_date }), ...(end_date && { end_date }),
    });
  }
});

test("search returns highlights, page text and ISO dates when available", async () => {
  const results = [
    { title: "Report", url, content: "price", raw_content: "Full report", published_date: "Fri, 18 Dec 2026 14:00:00 GMT" },
    { title: "Index", url: `${url}/index`, content: "links", raw_content: null, published_date: null },
  ];
  fake.setRoute(() => ({ status: 200, body: { results } }));
  assert.deepEqual(await search({ query, text: true }), { results: [
    { title: "Report", url, highlights: ["price"], text: "Full report", publishedDate: "2026-12-18T14:00:00.000Z" },
    { title: "Index", url: `${url}/index`, highlights: ["links"], text: undefined, publishedDate: undefined },
  ] });
});

test("search cuts each passage to highlightChars, 500 by default", async () => {
  fake.setRoute(() => ({ status: 200, body: { results: [{ title: "Report", url, content: "x".repeat(700) }] } }));
  for (const [args, passage] of [
    [{}, `${"x".repeat(500)}… [truncated 200 chars]`],
    [{ highlightChars: null }, `${"x".repeat(500)}… [truncated 200 chars]`],
    [{ highlightChars: 1000 }, "x".repeat(700)],
    [{ highlightChars: -1 }, `${"x".repeat(100)}… [truncated 600 chars]`],
    [{ highlightChars: 100.5 }, `${"x".repeat(100)}… [truncated 600 chars]`],
  ]) {
    assert.deepEqual((await search({ query, ...args })).results[0].highlights, [passage]);
    assert.equal("highlightChars" in fake.requests[0].body, false);
  }
});

test("a cut never splits a character stored as two units", async () => {
  const content = `${"x".repeat(499)}😀${"x".repeat(100)}`;
  fake.setRoute(() => ({ status: 200, body: { results: [{ title: "Report", url, content }] } }));
  const [passage] = (await search({ query })).results[0].highlights;
  assert.equal(passage, `${"x".repeat(499)}… [truncated 102 chars]`);
});

test("read sends only the first 20 URLs, truncates long pages and reports each failure", async () => {
  const urls = Array.from({ length: 21 }, (_, i) => `${url}/${i}`);
  const results = [{ url: urls[0], title: "Report", raw_content: "x".repeat(12007) }];
  const failed_results = [{ url: urls[1], error: "Not found" }];
  fake.setRoute(() => ({ status: 200, body: { results, failed_results } }));
  const reply = await read({ urls, query });
  assert.deepEqual(fake.requests, [{
    method: "POST", url: "https://api.tavily.com/extract", key: "tavily-key-one",
    body: { urls: urls.slice(0, 20), query, extract_depth: "advanced", timeout: 20 },
  }]);
  assert.deepEqual(reply, {
    pages: [{ url: urls[0], title: "Report", body: `${"x".repeat(12000)}… [truncated 7 chars]` }],
    failed: [
      { url: urls[1], reason: "Not found" },
      { url: urls[20], reason: "Tavily reads at most 20 pages per call; ask for this one again" },
    ],
  });
});

test("read rejects Exa-only options before sending a request", async () => {
  fake.setRoute(() => ({ status: 200, body: { results: [], failed_results: [] } }));
  for (const option of [{ schema: { type: "object" } }, { maxAgeHours: 0 }]) {
    await assert.rejects(read({ urls: [url], ...option }), {
      kind: "engine", message: "schema and maxAgeHours only work with an Exa key; leave them out to use Tavily",
    });
  }
  assert.equal(fake.requests.length, 0);
});

test("read treats options sent as null as left out", async () => {
  fake.setRoute(() => ({ status: 200, body: { results: [], failed_results: [] } }));
  await read({ urls: [url], query: null, schema: null, maxAgeHours: null });
  assert.deepEqual(fake.requests[0].body, { urls: [url], extract_depth: "advanced", timeout: 20 });
});

test("read turns a 400 with failed_results into individual page failures", async () => {
  const detail = { error: "All URLs failed validation.", failed_results: [{ url, error: "Blocked" }] };
  fake.setRoute(() => ({ status: 400, body: { detail } }));
  assert.deepEqual(await read({ urls: [url] }), { pages: [], failed: [{ url, reason: "Blocked" }] });
  assert.deepEqual(fake.requests[0].body, { urls: [url], extract_depth: "advanced", timeout: 20 });
});

test("other 400s are engine errors and redact the key in Tavily's reason", async () => {
  fake.setRoute(({ key }) => ({ status: 400, body: { detail: { error: `Denied ${key}` } } }));
  await assert.rejects(read({ urls: [url] }), { kind: "engine", message: "HTTP 400: Denied [key #1]" });
  assert.equal(fake.requests.length, 1);
});

test("when both keys are limited, the error reports only slot numbers and respects Retry-After", async () => {
  fake.setRoute(({ key }) => ({
    status: 429, headers: { "retry-after": "0" }, body: { detail: { error: `Limit reached for ${key}` } },
  }));
  await assert.rejects(search({ query }), (error) => {
    assert.ok(error instanceof EngineError);
    assert.equal(error.kind, "key");
    assert.match(error.message, /no usable Tavily key: .*#1 HTTP 429, #2 HTTP 429.*earliest retry in 0s/);
    assert.doesNotMatch(error.message, /tavily-key-one|tavily-key-two/);
    return true;
  });
  assert.deepEqual(fake.requests.map((r) => r.key), ["tavily-key-one", "tavily-key-two"]);
});

test("search moves to key #2 when key #1 gets 432", async () => {
  fake.setRoute(({ key }) => key === "tavily-key-one"
    ? { status: 432, body: { detail: { error: "No credits" } } }
    : { status: 200, body: { results: [{ url, title: "Report", content: "price" }] } });
  assert.equal((await search({ query })).results[0].title, "Report");
  assert.deepEqual(fake.requests.map((r) => r.key), ["tavily-key-one", "tavily-key-two"]);
});

test("free access sends no configured key and explains a 429 without rotating keys", async () => {
  fake.setRoute(() => ({ status: 429, body: { error: { message: "Free limit reached" } } }));
  await assert.rejects(tavily.search({ query }, true), { kind: "engine", message: "HTTP 429: Free limit reached" });
  assert.equal(fake.requests.length, 1);
  const { headers } = fake.requests[0].config;
  assert.equal(headers.get("X-Tavily-Access-Mode"), "keyless");
  assert.equal(headers.has("Authorization"), false);
});
