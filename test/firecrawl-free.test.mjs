// Crawl Layer on Firecrawl's cloud when no key works any more: only `scrape` goes
// on without a key. Kept in its own file because config.ts reads the environment once.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { replies, startFakeFirecrawl } from "./fake-firecrawl.mjs";

const fake = await startFakeFirecrawl();
after(() => fake.close());

process.env.FIRECRAWL_API_KEY = "fc-key-one,fc-key-two";
process.env.KEY_ROTATION = "sequential";
// No address of its own means the cloud. The SDK reads the variable again for each
// client, so setting it after the import leads the "cloud" requests to the fake.
process.env.FIRECRAWL_API_URL = "";
let instance = 0;
const load = async () =>
  (await import(`../build/crawl/firecrawl.js?case=${++instance}`)).crawlHandlers;
await load();
process.env.FIRECRAWL_API_URL = fake.url;

const KEYED = ["Bearer fc-key-one", "Bearer fc-key-two"];
const url = "https://example.com";

test("scrape goes on without a key when every key is out of credits, and says why", async () => {
  const { scrape } = await load();
  fake.setRoute(({ auth }) => (auth ? replies.paymentRequired : replies.scraped));
  const result = await scrape({ url });
  assert.equal(result.isError, undefined);
  assert.deepEqual(fake.requests.map((r) => r.auth), [...KEYED, undefined]);
  assert.match(
    result.content[0].text,
    /^Note: Firecrawl: no usable Firecrawl key: .*#1 HTTP 402, #2 HTTP 402.*\. Scraped without a key instead\.\nTitle: Hello\n/,
  );
});

test("scrape reports both reasons when free access is refused too", async () => {
  const { scrape } = await load();
  fake.setRoute(({ auth }) =>
    auth ? replies.paymentRequired : { status: 403, body: { success: false, error: "Looks like a VPN" } },
  );
  const result = await scrape({ url });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /no usable Firecrawl key: .*\nWithout a key: Looks like a VPN/);
});

test("scrape keeps to its keys when the page is the problem", async () => {
  const { scrape } = await load();
  fake.setRoute(() => ({ status: 403, body: { success: false, error: "Site not supported" } }));
  const result = await scrape({ url });
  assert.equal(result.isError, true);
  assert.deepEqual(fake.requests.map((r) => r.auth), [KEYED[0]]);
});

test("crawl and map have no free access to fall back to", async () => {
  for (const tool of ["crawl", "map"]) {
    const handlers = await load();
    fake.setRoute(() => replies.paymentRequired);
    const result = await handlers[tool]({ url, limit: 1 });
    assert.equal(result.isError, true);
    assert.deepEqual(fake.requests.map((r) => r.auth), KEYED, tool);
  }
});
