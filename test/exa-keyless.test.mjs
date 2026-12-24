// The Exa engine without a key, through a fake of Exa's hosted MCP server.
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";

// Free access is also used when configured keys stop working.
process.env.EXA_API_KEY = "exa-key-one";
const url = "https://example.com";
const originalFetch = globalThis.fetch;
const requests = [];
let onInitialized;
let reply;

// Keep the SDK's handshake and tool calls, but answer both locally.
globalThis.fetch = async (endpoint, init) => {
  requests.push(String(endpoint));
  if (init.method === "GET") return new Response(null, { status: 405 });
  const { id, method, params } = JSON.parse(init.body);
  if (method === "notifications/initialized") {
    return onInitialized ? onInitialized(init.signal) : new Response(null, { status: 202 });
  }
  let result;
  if (method === "initialize") {
    result = {
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "fake-exa", version: "1" },
    };
  } else {
    assert.equal(method, "tools/call");
    result = reply(params);
    if (result instanceof Response) return result;
  }
  return Response.json({ jsonrpc: "2.0", id, result });
};
beforeEach(() => { requests.length = 0; });
after(() => { globalThis.fetch = originalFetch; });
const { exa } = await import("../build/search/exa.js");
const search = (args) => exa.search(args, true);
const read = (args) => exa.read(args, true);
const answer = (text) => ({ content: [{ type: "text", text }] });

test("free search drops objective and empty values", async () => {
  const page = { title: "Report", url, publishedDate: "2026-04-14T19:00:00Z", highlights: ["a", "b"], text: "Page" };
  reply = (params) => {
    assert.equal(params.name, "web_search_advanced_exa");
    assert.deepEqual(params.arguments, {
      query: "batteries", userLocation: "JP", numResults: 5,
      enableHighlights: true, highlightsMaxCharacters: 1200, textMaxCharacters: 4000,
    });
    return answer(JSON.stringify({ results: [page] }));
  };
  const found = await search({
    query: "batteries", objective: "reports first", userLocation: "JP", text: true,
    highlightChars: 1200, type: null, includeDomains: [], startPublishedDate: "",
  });
  assert.equal(requests[0], "https://mcp.exa.ai/mcp?tools=web_search_advanced_exa,web_fetch_exa");
  assert.deepEqual(found, { results: [page] });
});

test("free search times out when the server never answers notifications/initialized", async () => {
  const originalTimeout = AbortSignal.timeout;
  let initializedSignal;
  let timer;
  try {
    AbortSignal.timeout = () => originalTimeout(25);
    onInitialized = (signal) => new Promise((_, reject) => {
      initializedSignal = signal;
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("free search is still pending")), 1000);
    });
    await Promise.race([
      assert.rejects(search({ query: "batteries" }), { kind: "engine", message: /timeout/i }),
      deadline,
    ]);
    assert.equal(initializedSignal.reason.name, "TimeoutError");
  } finally {
    clearTimeout(timer);
    onInitialized = undefined;
    AbortSignal.timeout = originalTimeout;
  }
});

test("free access passes on what the hosted server refuses", async () => {
  reply = ({ arguments: args }) => {
    assert.equal(args.type, "deep");
    assert.equal(args.textMaxCharacters, undefined);
    return { isError: true, ...answer("Unsupported search type") };
  };
  await assert.rejects(search({ query: "batteries", type: "deep" }), { kind: "engine", message: "Unsupported search type" });
});

test("a reply that is not JSON is still an engine failure", async () => {
  reply = () => answer("Search is down for maintenance");
  await assert.rejects(search({ query: "batteries" }), { kind: "engine" });
});

test("a free rate limit is explained without the hosted URL", async () => {
  reply = () => new Response("Add your key to https://mcp.exa.ai/mcp?exaApiKey=", { status: 429 });
  await assert.rejects(search({ query: "batteries" }), (error) => {
    assert.match(error.message, /^HTTP 429: /);
    assert.doesNotMatch(error.message, /mcp\.exa\.ai/);
    return true;
  });
});

test("free read replaces every pagination hint and separates the failed URLs", async () => {
  const urls = [url, `${url}/more`, `${url}/blocked`];
  reply = (params) => {
    assert.equal(params.name, "web_fetch_exa");
    assert.deepEqual(params.arguments, { urls, maxCharacters: 12000 });
    const pages = [11937, 9876].map((n) =>
      `Page\n[Showing characters 0 to ${n}. Call web_fetch_exa with this URL and offset=${n} to read more.]`,
    );
    return answer([...pages, `Error fetching ${url}/blocked: SOURCE_NOT_AVAILABLE`].join("\n\n"));
  };
  assert.deepEqual(await read({ urls, query: "", schema: null }), {
    pages: [{ body: "Page\n… [truncated]\n\nPage\n… [truncated]" }],
    failed: [{ url: `${url}/blocked`, reason: "SOURCE_NOT_AVAILABLE" }],
  });
});

test("free read rejects paid options before connecting", async () => {
  for (const option of [{ query: "price" }, { schema: {} }, { maxAgeHours: 0 }]) {
    await assert.rejects(read({ urls: [url], ...option }), {
      kind: "engine", message: "query, schema and maxAgeHours need an API key",
    });
  }
  assert.equal(requests.length, 0);
});
