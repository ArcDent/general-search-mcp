// Exa reads the keys once, and all tests share the same key pool.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { fakeApi } from "./fake-api.mjs";

process.env.EXA_API_KEY = "exa-key-one,exa-key-two";
process.env.KEY_ROTATION = "sequential";

const fake = fakeApi();
const { researchHandlers: { research } } = await import("../build/search/research.js");
const ONE = "exa-key-one";
const TWO = "exa-key-two";
const RUNS = "https://api.exa.ai/agent/runs";
const ID = "run-123";
const running = { id: ID, status: "running" };
const done = { id: ID, status: "completed", stopReason: "schema_satisfied", output: { text: "Done" } };

beforeEach((t) => t.mock.timers.enable({ apis: ["setTimeout", "Date"] }));

async function advance(t, ms) {
  // Let axios deliver the previous response before advancing the poll timer.
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(ms);
}

test("research defaults to low effort and lists each source once", async () => {
  const first = { url: "https://example.com/b", title: "Report B" };
  const second = { url: "https://example.com/a" };
  fake.setRoute(() => ({
    status: 200,
    body: {
      ...done,
      output: {
        text: "Two reports",
        structured: null,
        grounding: [{ citations: [first] }, { citations: [second, first] }],
      },
      costDollars: { total: 0.025 },
    },
  }));
  const result = await research({ query: "Find reports" });
  assert.deepEqual(fake.requests, [
    { method: "POST", url: RUNS, key: ONE, body: { query: "Find reports", effort: "low" } },
  ]);
  assert.equal(result.isError, undefined);
  assert.equal(
    result.content[0].text,
    `Two reports\n\nSources:\n[1] ${first.url} — Report B\n[2] ${second.url}\n\nRun ${ID}, cost $0.025`,
  );
});

test("research sends outputSchema and returns formatted JSON", async () => {
  const outputSchema = { type: "object", properties: { count: { type: "number" } } };
  const args = { query: "Count reports", effort: "medium", outputSchema };
  fake.setRoute(() => ({
    status: 200,
    body: { ...done, output: { text: "Two", structured: { count: 2 } } },
  }));
  const result = await research(args);
  assert.deepEqual(fake.requests[0].body, args);
  assert.equal(result.content[0].text, `{\n  "count": 2\n}\n\nRun ${ID}`);
});

test("research returns a runId after 45 seconds without starting another run", async (t) => {
  fake.setRoute(({ method }) => ({
    status: 200,
    body: method === "POST" ? { id: ID, status: "queued" } : running,
  }));
  const pending = research({ query: "Find reports" });
  for (let elapsed = 0; elapsed < 44_000; elapsed += 2_000) await advance(t, 2_000);
  await advance(t, 1_000);
  const result = await pending;
  assert.notEqual(result.isError, true);
  assert.equal(
    result.content[0].text,
    `Research is still running after 45s. Call research again with only runId "${ID}" to keep waiting. Starting a new run is billed again.`,
  );
  assert.equal(fake.requests.filter((r) => r.method === "POST").length, 1);
  assert.equal(fake.requests.filter((r) => r.method === "GET").length, 22);
});

test("research returns the runId even if a poll is still pending at 45 seconds", async (t) => {
  fake.setRoute(({ method }) => ({
    status: 200,
    body: method === "POST" ? running : new Promise(() => {}),
  }));
  const pending = research({ query: "Find reports" });
  await advance(t, 2_000);
  await advance(t, 43_000);
  const result = await pending;
  assert.notEqual(result.isError, true);
  assert.match(result.content[0].text, /still running after 45s.*runId "run-123"/);
});

test("research resumes with key #2 after a 404 and keeps polling with it", async (t) => {
  fake.setRoute(({ key }) => {
    if (key === ONE) return { status: 404, body: { error: "Not found" } };
    return { status: 200, body: fake.requests.length < 4 ? running : done };
  });
  const pending = research({ runId: ID, query: "ignored", effort: "high" });
  await advance(t, 2_000);
  await advance(t, 2_000);
  const result = await pending;
  assert.equal(result.content[0].text, `Done\n\nRun ${ID}`);
  assert.deepEqual(fake.requests.map((r) => r.key), [ONE, TWO, TWO, TWO]);
  for (const request of fake.requests) {
    assert.equal(request.method, "GET");
    assert.equal(request.url, `${RUNS}/${ID}`);
  }
});

test("research includes the run id when polling gets 500", async (t) => {
  fake.setRoute(({ method }) => method === "POST"
    ? { status: 200, body: running }
    : { status: 500, body: { error: { message: "Server error" } } });
  const pending = research({ query: "Find reports" });
  await advance(t, 2_000);
  const result = await pending;
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /research \(run run-123\) error: HTTP 500/);
});

test("research reports why a run failed", async () => {
  fake.setRoute(() => ({
    status: 200,
    body: { id: ID, status: "failed", error: { code: "internal", message: "Agent failed" } },
  }));
  const result = await research({ query: "Find reports" });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /run run-123 failed: Agent failed/);
});

test("research flags an incomplete answer when the run stops early", async () => {
  fake.setRoute(() => ({ status: 200, body: { ...done, stopReason: "iteration_limit_reached" } }));
  const result = await research({ query: "Find reports" });
  assert.equal(
    result.content[0].text,
    `Done\n\nNote: the run stopped early (iteration_limit_reached), so the result may be incomplete.\n\nRun ${ID}`,
  );
});

// Keep this last: a 402 disables key #1 in the shared pool.
test("research creates and polls with key #2 when key #1 gets 402", async (t) => {
  fake.setRoute(({ method, key }) => {
    if (key === ONE) return { status: 402, body: { error: "Payment required" } };
    return { status: 200, body: method === "POST" ? running : done };
  });
  const pending = research({ query: "Find reports" });
  await advance(t, 2_000);
  const result = await pending;
  assert.equal(result.content[0].text, `Done\n\nRun ${ID}`);
  assert.deepEqual(fake.requests.map((r) => [r.method, r.key]), [
    ["POST", ONE], ["POST", TWO], ["GET", TWO],
  ]);
});
