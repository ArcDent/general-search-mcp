import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeApi } from "./fake-api.mjs";
import { EngineError } from "../build/search/engine.js";

process.env.EXA_API_KEY = "exa-test";
process.env.TAVILY_API_KEY = "tavily-test";
const fake = fakeApi();
const { searchHandlers: { search, extract } } = await import("../build/search/tools.js");
const { exa } = await import("../build/search/exa.js");
const { tavily } = await import("../build/search/tavily.js");
// Stub Tavily at the engine boundary so these tests need only Exa's REST adapter.
tavily.hasKey = true;
const url = "https://example.com";
const query = { query: "reports" };
const blocked = (id) => ({ id, status: "error", error: { tag: "SOURCE_NOT_AVAILABLE", httpStatusCode: 403 } });

test("search prints the publication date, passages and the number of characters cut", async () => {
  const result = {
    url, title: "Report", publishedDate: "2026-04-14T19:00:00Z",
    highlights: ["one", "two"], text: "x".repeat(4007),
  };
  fake.setRoute(() => ({ status: 200, body: { results: [result] } }));
  const reply = await search({ ...query, text: true });
  assert.ok(!reply.isError);
  assert.equal(reply.content[0].text, [
    "Results from Exa:", "", "[1] Report", `URL: ${url}`, "Published: 2026-04-14",
    "Content: one", "two", `Text: ${"x".repeat(4000)}… [truncated 7 chars]`,
  ].join("\n"));
});

test("search explains the switch before the winning engine's notices", async (t) => {
  fake.setRoute(() => ({ status: 200, body: { results: [] } }));
  t.mock.method(tavily, "search", async () => ({ results: [{ url }], notices: [{ message: "Limited" }] }));
  const reply = await search(query);
  assert.equal(reply.content[0].text, [
    "Note: Exa: found nothing", "Note: Limited", "Results from Tavily:", "", "[1] (untitled)", `URL: ${url}`,
  ].join("\n"));
});

test("when nothing matches, search keeps errors and notices without a found-nothing note", async (t) => {
  fake.setRoute(() => ({ status: 503, body: { error: "Offline" } }));
  t.mock.method(tavily, "search", async () => ({ notices: [{ message: "Limited" }] }));
  const reply = await search(query);
  assert.ok(!reply.isError);
  assert.equal(reply.content[0].text, [
    "Note: Exa: HTTP 503: Offline", "Note: Limited",
    "No results found. Try describing the page you want in other words.",
  ].join("\n"));
});

test("extract stops after Exa reads the whole page", async () => {
  const text = "a".repeat(250);
  const results = [{ id: url, text }];
  const statuses = [{ id: url, status: "success", source: "crawled" }];
  fake.setRoute(() => ({ status: 200, body: { results, statuses } }));
  const reply = await extract({ urls: [url], maxAgeHours: 0 });
  assert.ok(!reply.isError);
  assert.equal(reply.content[0].text, [
    "Extracted content:", "", "[1]", `URL: ${url}`, "Source: Exa, fetched live", text,
  ].join("\n"));
  assert.equal(fake.requests.length, 1);
});

test("extract labels each page, preserves the engine's truncation and combines failures", async (t) => {
  const urls = [url, `${url}/b`, `${url}/c`];
  const results = [{ id: url, title: "Report", text: "x".repeat(12007) }];
  const statuses = [{ id: url, status: "success", source: "cached" }, blocked(urls[1]), blocked(urls[2])];
  fake.setRoute(() => ({ status: 200, body: { results, statuses } }));
  t.mock.method(tavily, "read", async () => ({
    pages: [{ url: urls[1], body: "Page B" }], failed: [{ url: urls[2], reason: "Failed to fetch url" }],
  }));
  const reply = await extract({ urls });
  assert.ok(!reply.isError);
  assert.equal(reply.content[0].text, [
    "Extracted content:", "", "[1] Report", `URL: ${url}`, "Source: Exa, cached copy",
    `${"x".repeat(12000)}… [truncated 7 chars]`, "", "[2]", `URL: ${urls[1]}`, "Source: Tavily", "Page B",
    "", "Failed URLs:", `- ${urls[2]}: Exa: SOURCE_NOT_AVAILABLE (HTTP 403); Tavily: Failed to fetch url`,
  ].join("\n"));
});

test("extract reports unreadable pages separately from a failed step", async (t) => {
  fake.setRoute(() => ({ status: 200, body: { results: [], statuses: [blocked(url)] } }));
  t.mock.method(tavily, "read", async () => { throw new EngineError("No schema support"); });
  const reply = await extract({ urls: [url], schema: {} });
  assert.equal(reply.isError, true);
  assert.equal(reply.content[0].text, [
    "Note: Tavily: No schema support", "No page could be read.", "", "Failed URLs:",
    `- ${url}: Exa: SOURCE_NOT_AVAILABLE (HTTP 403)`,
  ].join("\n"));
});

test("a bad request returns only the offending step", async () => {
  fake.setRoute(() => ({ status: 400, body: { tag: "INVALID_REQUEST_BODY", error: "Missing query" } }));
  const reply = await search({});
  assert.equal(reply.isError, true);
  assert.equal(reply.content[0].text, "search error:\nExa: HTTP 400 INVALID_REQUEST_BODY: Missing query");
  assert.equal(fake.requests.length, 1);
});

test("free Exa text has no number, and a complete outage includes the key hint", async (t) => {
  exa.hasKey = false;
  t.after(() => { exa.hasKey = true; });
  t.mock.method(tavily, "read", async () => { throw new EngineError("Offline"); });
  const read = t.mock.method(exa, "read", async () => ({ pages: [{ body: "Combined" }], failed: [] }));
  const reply = await extract({ urls: [url] });
  assert.equal(reply.content[0].text, [
    "Note: Tavily: Offline", "Extracted content:", "", "Source: Exa without a key", "Combined",
  ].join("\n"));
  read.mock.mockImplementation(async () => { throw new EngineError("HTTP 429"); });
  const failure = await extract({ urls: [url] });
  assert.equal(failure.isError, true);
  assert.equal(failure.content[0].text, [
    "extract error:", "Tavily: Offline", "Exa without a key: HTTP 429",
    "Hint: no Exa key is configured, so only basic search and page reading are available. Set EXA_API_KEY (get one free at https://dashboard.exa.ai/api-keys).",
  ].join("\n"));
});
