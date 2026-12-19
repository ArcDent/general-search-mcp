import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { EngineError } from "../build/search/engine.js";
import { readInOrder, searchInOrder } from "../build/search/fallback.js";

const calls = [];
beforeEach(() => { calls.length = 0; });

function engine(name, keyed, free) {
  async function ask(args, withoutKey) {
    calls.push([name, withoutKey, args]);
    const reply = withoutKey ? free : keyed;
    assert.ok(reply, `Unexpected call to ${name} (free: ${withoutKey})`);
    if (reply instanceof Error) throw reply;
    return reply;
  }
  return { name, hasKey: keyed !== undefined, search: ask, read: ask };
}

const query = { query: "reports" };
const hit = { results: [{ url: "a" }] };
const rejected = new EngineError("No credits", "key");
const down = new EngineError("Unavailable");

test("both keys come before either free route, in engine order", async () => {
  const exa = engine("Exa", rejected, {});
  const tavily = engine("Tavily", rejected, hit);
  const reply = await searchInOrder([exa, tavily], query);
  assert.deepEqual(calls, [
    ["Exa", false, query], ["Tavily", false, query], ["Exa", true, query], ["Tavily", true, query],
  ]);
  assert.deepEqual(reply, {
    ...hit, source: "Tavily without a key",
    notes: ["Exa: No credits", "Tavily: No credits", "Exa without a key: found nothing"],
  });
});

test("an engine without a key waits for the free round; an outage rules out a second try", async () => {
  const reply = await searchInOrder([engine("Exa", down), engine("Tavily", undefined, {})], query);
  assert.deepEqual(calls, [["Exa", false, query], ["Tavily", true, query]]);
  assert.deepEqual(reply.notes, ["Exa: Unavailable"]);
});

test("an empty answer falls through, but a hit stops before the free round", async () => {
  const exa = engine("Exa", { results: [], notices: [{ message: "Ignored" }] });
  const reply = await searchInOrder([exa, engine("Tavily", hit)], query);
  assert.deepEqual(reply, { ...hit, source: "Tavily", notes: ["Exa: found nothing"] });
});

test("two empty answers keep only the first notices and neither engine is asked again", async () => {
  const first = { notices: [{ message: "First" }] };
  const second = { results: [], notices: [{ message: "Second" }] };
  const reply = await searchInOrder([engine("Exa", first), engine("Tavily", second)], query);
  assert.deepEqual(reply, { ...first, notes: [] });
});

test("a bad request stops immediately and reports only that step", async () => {
  const bad = new EngineError("Bad query", "request");
  await assert.rejects(searchInOrder([engine("Exa", rejected, hit), engine("Tavily", bad)], query), {
    kind: "request", message: "Tavily: Bad query",
  });
  assert.equal(calls.length, 2);
});

test("unexpected errors escape unchanged", async () => {
  const bug = new TypeError("bug");
  await assert.rejects(searchInOrder([engine("Exa", bug), engine("Tavily", hit)], query), (e) => e === bug);
});

test("both tools report every step when no engine answered", async () => {
  const engines = [engine("Exa", rejected, down), engine("Tavily", down)];
  const message = "Exa: No credits\nTavily: Unavailable\nExa without a key: Unavailable";
  await assert.rejects(searchInOrder(engines, query), { message });
  await assert.rejects(readInOrder(engines, { urls: ["a"] }), { message });
});

test("read forwards only failed and short pages, keeping the longer text in place", async () => {
  const image = `![logo](https://example.com/${"x".repeat(250)})`;
  const short = { url: "a", body: ` ${image} ${"a".repeat(249)}  ` };
  const full = { url: "b", body: "b".repeat(250) };
  const better = { url: "a", body: "A".repeat(250), title: "Report" };
  const kept = { url: "c", body: "short but useful" };
  const last = { url: "d", body: "only copy" };
  const exa = engine("Exa", {
    pages: [short, full, kept, last], failed: [{ url: "e", reason: "Missing" }],
  });
  const tavily = engine("Tavily", {
    pages: [better, { url: "c", body: "less" }, { url: "e", body: "found" }],
    failed: [{ url: "d", reason: "Missing" }],
  });
  const args = { urls: ["a", "b", "c", "d", "e", "omitted"], query: "price" };
  const reply = await readInOrder([exa, tavily], args);
  assert.deepEqual(calls, [
    ["Exa", false, args], ["Tavily", false, { urls: ["a", "c", "d", "e"], query: "price" }],
  ]);
  assert.deepEqual(reply.pages, [
    { ...better, source: "Tavily" }, { ...full, source: "Exa" }, { ...kept, source: "Exa" },
    { ...last, source: "Exa" }, { url: "e", body: "found", source: "Tavily" },
  ]);
  assert.equal(reply.failed.size, 0);
});

test("a short JSON answer does not trigger fallback", async () => {
  const exa = engine("Exa", { pages: [{ url: "a", body: "{}" }], failed: [] });
  await readInOrder([exa, engine("Tavily", down)], { urls: ["a"], schema: {} });
  assert.equal(calls.length, 1);
});

test("a short merged text stays intact and only explicit failures go to the next engine", async () => {
  const exa = engine("Exa", undefined, {
    pages: [{ body: "  A and B  " }], failed: [{ url: "c", reason: "Blocked" }],
  });
  const tavily = engine("Tavily", undefined, { pages: [{ url: "c", body: "C" }], failed: [] });
  const reply = await readInOrder([exa, tavily], { urls: ["a", "b", "c"] });
  assert.deepEqual(calls[1], ["Tavily", true, { urls: ["c"] }]);
  assert.deepEqual(reply.pages, [
    { body: "  A and B  ", source: "Exa without a key" },
    { url: "c", body: "C", source: "Tavily without a key" },
  ]);
});

test("a merged answer clears earlier failures except those both engines reported", async () => {
  const failed = ["a", "b"].map((url) => ({ url, reason: "Blocked" }));
  const tavily = engine("Tavily", { pages: [], failed });
  const exa = engine("Exa", undefined, { pages: [{ body: "A" }], failed: [{ url: "b", reason: "Gone" }] });
  const reply = await readInOrder([exa, tavily], { urls: ["a", "b"] });
  assert.deepEqual(reply.pages, [{ body: "A", source: "Exa without a key" }]);
  assert.deepEqual([...reply.failed], [["b", "Tavily: Blocked; Exa without a key: Gone"]]);
  assert.deepEqual(reply.notes, []);
});
