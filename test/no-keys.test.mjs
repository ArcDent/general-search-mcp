// A fresh install without any key, with every service down: errors say how to get a key.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fakeApi } from "./fake-api.mjs";

// Only separators: parses to no key, and a local .env cannot fill it back in.
process.env.EXA_API_KEY = " , ";
process.env.TAVILY_API_KEY = " , ";
const fake = fakeApi();
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => new Response("down", { status: 503 });
after(() => { globalThis.fetch = originalFetch; });
const { searchHandlers: { search } } = await import("../build/search/tools.js");
const { researchHandlers: { research } } = await import("../build/search/research.js");

test("search tries both kinds of free access before it gives up", async () => {
  fake.setRoute(() => ({ status: 429, body: { error: { message: "Too many keyless requests" } } }));
  const result = await search({ query: "batteries" });
  assert.equal(result.isError, true);
  assert.match(
    result.content[0].text,
    /^search error:\nExa without a key: .*\nTavily without a key: HTTP 429: Too many keyless requests\nHint: no Exa key .*EXA_API_KEY/,
  );
});

test("research needs a key and asks for one", async () => {
  fake.setRoute(() => assert.fail("no request expected"));
  const result = await research({ query: "batteries" });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /research needs an Exa API key\. Set EXA_API_KEY/);
});
