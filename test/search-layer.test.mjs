// `search` and `extract` with both real engines behind them and every service faked:
// each engine uses its own keys only, and free access carries no key at all.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fakeApi } from "./fake-api.mjs";

process.env.EXA_API_KEY = "exa-key-one,exa-key-two";
process.env.TAVILY_API_KEY = "tvly-key-one,tvly-key-two";
process.env.KEY_ROTATION = "sequential";
const fake = fakeApi();
// Exa's free access goes through its hosted MCP server, which is down here.
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => new Response("down", { status: 503 });
after(() => { globalThis.fetch = originalFetch; });
const { searchHandlers: { search, extract } } = await import("../build/search/tools.js");

const asked = () => fake.requests.map(({ url, key }) => [new URL(url).host, key]);
const page = { title: "Report", url: "https://example.com", content: "Passage" };

test("pages Exa cannot read go to Tavily, and only those", async () => {
  const [good, blocked] = ["https://example.com/good", "https://example.com/blocked"];
  fake.setRoute(({ url }) => ({
    status: 200,
    body: url.startsWith("https://api.exa.ai")
      ? {
          results: [{ id: good, url: good, text: "g".repeat(300) }],
          statuses: [
            { id: good, status: "success", source: "cached" },
            { id: blocked, status: "error", error: { tag: "SOURCE_NOT_AVAILABLE", httpStatusCode: 403 } },
          ],
        }
      : { results: [{ url: blocked, raw_content: "b".repeat(300) }], failed_results: [] },
  }));
  const { content: [{ text }] } = await extract({ urls: [good, blocked] });
  assert.deepEqual(asked(), [["api.exa.ai", "exa-key-one"], ["api.tavily.com", "tvly-key-one"]]);
  assert.deepEqual(fake.requests[1].body.urls, [blocked]);
  assert.match(text, /\/good\nSource: Exa, cached copy\ng+\n[\s\S]*\/blocked\nSource: Tavily\nb+$/);
});

test("when no Exa key works, Tavily answers with its own key and Exa is not asked again", async () => {
  fake.setRoute(({ url, key }) => url.startsWith("https://api.exa.ai")
    ? { status: 401, body: { tag: "INVALID_API_KEY", error: `Unknown key ${key}` } }
    : { status: 200, body: { results: [page] } });
  const { content: [{ text }] } = await search({ query: "batteries" });
  assert.deepEqual(asked(), [
    ["api.exa.ai", "exa-key-one"], ["api.exa.ai", "exa-key-two"], ["api.tavily.com", "tvly-key-one"],
  ]);
  assert.match(text, /^Note: Exa: no usable Exa key: 2 of 2 disabled .*\nResults from Tavily:\n/);
  assert.doesNotMatch(text, /exa-key|tvly-key/);

  fake.requests.length = 0;
  await search({ query: "batteries" });
  assert.deepEqual(asked(), [["api.tavily.com", "tvly-key-one"]]);
});

test("when no key works at all, free access is asked without any key", async () => {
  fake.setRoute(({ key }) => key
    ? { status: 432, body: { detail: { error: "Plan limit" } } }
    : { status: 200, body: { results: [page] } });
  const { content: [{ text }] } = await search({ query: "batteries" });
  assert.deepEqual(asked(), [
    ["api.tavily.com", "tvly-key-one"], ["api.tavily.com", "tvly-key-two"], ["api.tavily.com", undefined],
  ]);
  assert.match(text, /\nNote: Exa without a key: .*\nResults from Tavily without a key:\n/);
});
