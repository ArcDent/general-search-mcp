/**
 * Try engines with keys first, then free access in the same order. Each engine
 * answers at most once: both routes can read the same pages, so only a missing
 * or rejected key is a reason to try the free route.
 */
import { EngineError, type Page, type SearchEngine, type SearchReply, type ToolArgs } from "./engine.js";

/** A page shorter than this is most likely a verification or error page marked as read. */
const MIN_PAGE_CHARS = 250;

async function inOrder(
  engines: SearchEngine[],
  ask: (engine: SearchEngine, free: boolean, source: string) => Promise<"done" | "empty" | "partial">,
) {
  const skipFree = new Set<SearchEngine>();
  const notes: string[] = [];
  const errors: string[] = [];
  let answered = false;
  for (const free of [false, true]) {
    for (const engine of engines) {
      if (free ? skipFree.has(engine) : !engine.hasKey) continue;
      const source = free ? `${engine.name} without a key` : engine.name;
      try {
        const status = await ask(engine, free, source);
        if (status === "done") return notes;
        answered = true;
        if (status === "empty") notes.push(`${source}: found nothing`);
      } catch (error) {
        if (!(error instanceof EngineError)) throw error;
        const reason = `${source}: ${error.message}`;
        if (error.kind === "request") throw new EngineError(reason, "request");
        errors.push(reason);
        notes.push(reason);
        if (error.kind === "key") continue;
      }
      skipFree.add(engine);
    }
  }
  if (!answered) throw new EngineError(errors.join("\n"));
  return errors;
}

export async function searchInOrder(engines: SearchEngine[], args: ToolArgs) {
  let found: SearchReply & { source?: string } | undefined;
  const notes = await inOrder(engines, async (engine, free, source) => {
    const reply = await engine.search(args, free);
    if (!reply.results?.length) {
      found ??= reply;
      return "empty";
    }
    found = { ...reply, source };
    return "done";
  });
  return { ...found, notes };
}

function bodyLength(page: Page): number {
  return page.body.replace(/!\[[^\]]*\]\([^)]*\)/g, "").trim().length;
}

export async function readInOrder(engines: SearchEngine[], args: ToolArgs) {
  const pages: Array<Page & { source: string }> = [];
  let failed = new Map<string, string>();
  let urls = args.urls as string[];
  const notes = await inOrder(engines, async (engine, free, source) => {
    const reply = await engine.read({ ...args, urls }, free);
    const pending = new Set<string>();
    for (const page of reply.pages) {
      const index = page.url ? pages.findIndex((p) => p.url === page.url) : -1;
      if (index < 0) pages.push({ ...page, source });
      else if (bodyLength(page) > bodyLength(pages[index])) pages[index] = { ...page, source };
      if (page.url && !args.schema && bodyLength(page) < MIN_PAGE_CHARS) pending.add(page.url);
    }

    // A merged reply can cover a URL without naming it. Only explicit failures carry over.
    const previous = failed;
    failed = new Map();
    for (const { url, reason } of reply.failed) {
      if (pages.some((p) => p.url === url)) continue;
      const reasons = [previous.get(url), `${source}: ${reason}`];
      failed.set(url, reasons.filter(Boolean).join("; "));
      pending.add(url);
    }
    urls = urls.filter((url) => pending.has(url));
    return urls.length ? "partial" : "done";
  });
  return { pages, failed, notes };
}
