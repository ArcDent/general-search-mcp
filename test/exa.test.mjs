// The Exa engine with keys: what it sends, what it returns, and how it explains failures.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeApi } from "./fake-api.mjs";

// Config and the key pool are shared by all tests in this file.
process.env.EXA_API_KEY = "exa-key-one,exa-key-two";
process.env.KEY_ROTATION = "sequential";
const fake = fakeApi();
const { exa } = await import("../build/search/exa.js");
const url = "https://example.com";
const urls = [url];
const search = (args) => exa.search(args, false);
const read = (args) => exa.read(args, false);

test("search asks for five results with highlights by default", async () => {
  fake.setRoute(() => ({ status: 200, body: { results: [] } }));
  await search({ query: "batteries" });
  assert.deepEqual(fake.requests, [{
    method: "POST",
    url: "https://api.exa.ai/search",
    key: "exa-key-one",
    body: { query: "batteries", numResults: 5, contents: { highlights: { maxCharacters: 500 } } },
  }]);
});

test("a request without a reply is given up after 25 seconds, as the engine's fault", async (t) => {
  // The signal covers the whole request, connecting included; here it fires at once.
  t.mock.method(AbortSignal, "timeout", (ms) => {
    assert.equal(ms, 25_000);
    return AbortSignal.abort();
  });
  await assert.rejects(search({ query: "batteries" }), {
    kind: "engine", message: "no reply within 25 seconds",
  });
});

test("search passes filters through and returns Exa's reply unchanged", async () => {
  const options = {
    query: "batteries", objective: "rank reports first", type: "deep", numResults: 2,
    includeDomains: ["example.com"], excludeDomains: ["example.org"], userLocation: "JP",
    startPublishedDate: "2026-01-01", endPublishedDate: "2026-12-01",
  };
  const body = { notices: [{ message: "First" }], results: [{ title: "Report", url, highlights: ["a"] }] };
  fake.setRoute(() => ({ status: 200, body }));
  assert.deepEqual(await search({ ...options, text: true, highlightChars: 1200 }), body);
  assert.deepEqual(fake.requests[0].body, {
    ...options, contents: { highlights: { maxCharacters: 1200 }, text: true },
  });
});

test("read requests only highlights or a structured summary when asked", async () => {
  const query = "price";
  const schema = { type: "object", properties: { price: { type: "string" } } };
  const summary = '{"price":"$12"}';
  for (const [args, sent, content, body] of [
    [{ query }, { highlights: { query } }, { highlights: ["a", "b"] }, "a\n\nb"],
    [{ schema }, { summary: { schema } }, { summary }, summary],
    [{ schema, query }, { summary: { schema, query } }, { summary }, summary],
  ]) {
    fake.setRoute(() => ({ status: 200, body: { results: [{ id: url, url, ...content }] } }));
    const reply = await read({ urls, ...args });
    assert.deepEqual(fake.requests[0].body, { urls, ...sent });
    assert.equal(reply.pages[0].body, body);
  }
});

test("read keeps links, reports pages under the requested URL and lists failed ones", async () => {
  const urls = [url, `${url}/live`, `${url}/gone`, `${url}/blocked`];
  const results = [
    { id: url, url, title: "Report", text: "x".repeat(12007) },
    { id: urls[1], url: `${url}/redirect`, text: "Latest" },
  ];
  const statuses = [
    { id: urls[1], status: "success", source: "crawled" },
    { id: urls[2], status: "error", error: { tag: "NOT_FOUND", httpStatusCode: 404 } },
    { id: url, status: "success", source: "cached" },
    { id: urls[3], status: "error", error: { tag: "BLOCKED" } },
  ];
  fake.setRoute(() => ({ status: 200, body: { results, statuses } }));
  const reply = await read({ urls, maxAgeHours: 0 });
  assert.deepEqual(fake.requests, [{
    method: "POST", url: "https://api.exa.ai/contents", key: "exa-key-one",
    body: { urls, maxAgeHours: 0, text: { linkStyle: "full" } },
  }]);
  assert.deepEqual(reply, {
    pages: [
      { url, title: "Report", freshness: "cached copy", body: `${"x".repeat(12000)}… [truncated 7 chars]` },
      { url: urls[1], title: undefined, freshness: "fetched live", body: "Latest" },
    ],
    failed: [
      { url: urls[2], reason: "NOT_FOUND (HTTP 404)" },
      { url: urls[3], reason: "BLOCKED" },
    ],
  });
});

test("a failure says whether the request, the key or the engine is to blame", async () => {
  for (const [status, tag, kind] of [
    [400, "INVALID_REQUEST_BODY", "request"],
    [403, "PROHIBITED_CONTENT", "request"],
    [403, "FEATURE_DISABLED", "engine"],
    [503, "SERVICE_OVERLOADED", "engine"],
  ]) {
    fake.setRoute(({ key }) => ({ status, body: { tag, error: `Denied ${key}` } }));
    await assert.rejects(search({ query: "batteries" }), {
      kind, message: `HTTP ${status} ${tag}: Denied [key #1]`,
    });
    assert.equal(fake.requests.length, 1, `${tag} must not use up another key`);
  }
});

test("rejected keys are named by number only", async () => {
  // A zero cooldown leaves both keys available for the 402 test.
  fake.setRoute(({ key }) => ({
    status: 429, headers: { "retry-after": "0" }, body: { error: `Limit reached for ${key}` },
  }));
  await assert.rejects(read({ urls }), (error) => {
    assert.equal(error.kind, "key");
    assert.match(error.message, /no usable Exa key: .*#1 HTTP 429, #2 HTTP 429/);
    assert.doesNotMatch(error.message, /exa-key-one|exa-key-two/);
    return true;
  });
  assert.deepEqual(fake.requests.map((r) => r.key), ["exa-key-one", "exa-key-two"]);
});

test("search moves to key #2 when key #1 gets 402", async () => {
  fake.setRoute(({ key }) => key === "exa-key-one"
    ? { status: 402, body: { error: "No credits" } }
    : { status: 200, body: { results: [{ url, title: "Report" }] } });
  assert.equal((await search({ query: "batteries" })).results[0].title, "Report");
  assert.deepEqual(fake.requests.map((r) => r.key), ["exa-key-one", "exa-key-two"]);
});
