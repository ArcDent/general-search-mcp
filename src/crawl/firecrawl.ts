/**
 * Crawl Layer — Firecrawl engine.
 *
 * Exposes three tools:
 *  - `scrape` : fetch one known page as markdown/structured data
 *  - `crawl`  : traverse a site from a root URL, polling to a terminal state
 *  - `map`    : enumerate discoverable URLs under a site (no page bodies)
 *
 * Uses the official Firecrawl JS SDK (@mendable/firecrawl-js). The SDK resolves
 * FIRECRAWL_API_KEY / FIRECRAWL_API_URL from the environment; we pass them
 * explicitly so credential handling stays in one place. With several keys,
 * each request goes through the key pool, which moves to the next key when
 * Firecrawl rejects the current one (401/402/429). When no key works, `scrape`
 * falls back to the cloud's free access; `crawl` and `map` have none.
 */
import { Firecrawl } from "@mendable/firecrawl-js";
import {
  CRAWL_KEYLESS,
  FIRECRAWL_API_KEYS,
  FIRECRAWL_API_URL,
  KEY_ROTATION,
} from "../config.js";
import { KeyPool, keyRejected, type KeyFailure } from "../keys.js";
import {
  cleanParams,
  textResult,
  truncate,
  type ToolDefinition,
  type ToolHandler,
  type ToolResult,
} from "../types.js";

const clients = new Map<string, Firecrawl>();
const pool = new KeyPool("Firecrawl", FIRECRAWL_API_KEYS, KEY_ROTATION);
/** Whether `scrape` can do without its keys: only the cloud has free access. */
const FREE_SCRAPE = FIRECRAWL_API_KEYS.length > 0 && FIRECRAWL_API_URL === "";

/**
 * One SDK client per key ("" when keyless or self-hosted without a key).
 * apiKey is always passed, even as "": the SDK falls back to reading
 * process.env.FIRECRAWL_API_KEY itself, which may hold the raw
 * comma-separated key list.
 */
function client(key: string): Firecrawl {
  let instance = clients.get(key);
  if (!instance) {
    instance = new Firecrawl({
      apiKey: key,
      ...(FIRECRAWL_API_URL ? { apiUrl: FIRECRAWL_API_URL } : {}),
    });
    clients.set(key, instance);
  }
  return instance;
}

/** SDK errors carry the HTTP status; anything without one is not a key failure. */
function firecrawlFailure(error: unknown): KeyFailure | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? { status } : undefined;
}

/** The job id on an SDK error: the crawl being polled, or one copied from Firecrawl's reply. */
function jobIdOf(error: unknown): string | undefined {
  const jobId = (error as { jobId?: unknown } | null)?.jobId;
  return typeof jobId === "string" ? jobId : undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function firecrawlError(where: string, error: unknown): ToolResult {
  // Scrape errors carry a job id too, but no tool can do anything with it.
  const jobId = where === "crawl" ? jobIdOf(error) : undefined;
  const hint = CRAWL_KEYLESS
    ? "\nHint: the crawl layer is running keyless. Set FIRECRAWL_API_KEY (get one free at https://firecrawl.dev) or FIRECRAWL_API_URL for a self-hosted instance."
    : "";
  return textResult(
    pool.redact(
      `Firecrawl ${where} error${jobId ? ` (job ${jobId})` : ""}: ${messageOf(error)}${hint}`,
    ),
    true,
  );
}

// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------

const scrapeTool: ToolDefinition = {
  name: "scrape",
  description:
    "Scrape a single known URL into clean content (Firecrawl engine). Use when you already know the exact page. Returns markdown by default; request other formats as needed.",
  inputSchema: {
    type: "object",
    properties: {
      url: { type: "string", description: "The URL to scrape." },
      formats: {
        type: "array",
        items: { type: "string" },
        description:
          'Output formats, e.g. ["markdown"], ["html"], ["links"], ["rawHtml"], ["screenshot"].',
        default: ["markdown"],
      },
      onlyMainContent: {
        type: "boolean",
        description: "Return only the main content, stripping nav/footers.",
        default: true,
      },
      includeTags: {
        type: "array",
        items: { type: "string" },
        description: "HTML tags/selectors to include.",
      },
      excludeTags: {
        type: "array",
        items: { type: "string" },
        description: "HTML tags/selectors to exclude.",
      },
      waitFor: {
        type: "number",
        description: "Milliseconds to wait for dynamic content before scraping.",
      },
      timeout: { type: "number", description: "Request timeout in milliseconds." },
      mobile: {
        type: "boolean",
        description: "Emulate a mobile device.",
        default: false,
      },
      maxAge: {
        type: "number",
        description: "Max cache age in ms; serve a cached copy if fresher.",
      },
    },
    required: ["url"],
  },
};

const crawlTool: ToolDefinition = {
  name: "crawl",
  description:
    "Crawl a website from a root URL and collect content across pages (Firecrawl engine). Starts the job and polls until it finishes. Keep limits low to avoid oversized output.",
  inputSchema: {
    type: "object",
    properties: {
      url: { type: "string", description: "The root URL to crawl." },
      limit: {
        type: "integer",
        description: "Maximum number of pages to crawl.",
        default: 20,
        minimum: 1,
      },
      maxDiscoveryDepth: {
        type: "integer",
        description: "Maximum link depth to discover from the root.",
        minimum: 1,
      },
      sitemap: {
        type: "string",
        enum: ["include", "skip", "only"],
        description: "How to use the site's sitemap during discovery.",
      },
      includePaths: {
        type: "array",
        items: { type: "string" },
        description: "Regex path patterns to include (e.g. /docs/.*).",
      },
      excludePaths: {
        type: "array",
        items: { type: "string" },
        description: "Regex path patterns to exclude.",
      },
      allowExternalLinks: {
        type: "boolean",
        description: "Follow links to external domains.",
        default: false,
      },
      crawlEntireDomain: {
        type: "boolean",
        description: "Crawl the whole domain rather than just the subtree.",
        default: false,
      },
      scrapeOptions: {
        type: "object",
        description:
          'Per-page scrape options, e.g. {"formats":["markdown"],"onlyMainContent":true}.',
      },
      pollInterval: {
        type: "integer",
        description: "Seconds between status polls while waiting.",
        default: 2,
        minimum: 1,
      },
      timeout: {
        type: "integer",
        description: "Overall wait timeout in seconds before giving up.",
      },
    },
    required: ["url"],
  },
};

const mapTool: ToolDefinition = {
  name: "map",
  description:
    "Discover the URLs available on a site without fetching page bodies (Firecrawl engine). Use to inventory a site before scraping. Returns a list of URLs.",
  inputSchema: {
    type: "object",
    properties: {
      url: { type: "string", description: "The root URL to map." },
      search: {
        type: "string",
        description: "Filter discovered URLs by a search term.",
      },
      sitemap: {
        type: "string",
        enum: ["include", "skip", "only"],
        description: "How to use the site's sitemap during discovery.",
      },
      includeSubdomains: {
        type: "boolean",
        description: "Include URLs from subdomains.",
        default: false,
      },
      limit: {
        type: "number",
        description: "Maximum number of URLs to return.",
      },
      ignoreQueryParameters: {
        type: "boolean",
        description: "Treat URLs that differ only by query string as one.",
      },
    },
    required: ["url"],
  },
};

// ---------------------------------------------------------------------------
// Formatters — defensive against the SDK's rich, evolving response shapes.
// ---------------------------------------------------------------------------

const MAX_CRAWL_PAGES = 40;
const MAX_PAGE_CHARS = 1500;
const MAX_MAP_URLS = 300;

interface FcDocument {
  markdown?: string;
  html?: string;
  rawHtml?: string;
  links?: string[];
  json?: unknown;
  metadata?: { title?: string; sourceURL?: string; url?: string };
}

function pageUrl(doc: FcDocument): string {
  return doc.metadata?.sourceURL ?? doc.metadata?.url ?? "";
}

function pageBody(doc: FcDocument): string {
  if (doc.markdown) return doc.markdown;
  if (doc.json !== undefined) return JSON.stringify(doc.json, null, 2);
  if (doc.html) return doc.html;
  if (doc.links && doc.links.length > 0) return doc.links.join("\n");
  return "";
}

function formatScrape(doc: FcDocument): string {
  const out: string[] = [];
  if (doc.metadata?.title) out.push(`Title: ${doc.metadata.title}`);
  const url = pageUrl(doc);
  if (url) out.push(`URL: ${url}`);
  const body = pageBody(doc);
  out.push("", body ? truncate(body, 20000) : "(no content returned)");
  return out.join("\n");
}

function formatCrawl(job: {
  status?: string;
  completed?: number;
  total?: number;
  creditsUsed?: number;
  data?: FcDocument[];
}): string {
  const out: string[] = [
    `Crawl status: ${job.status ?? "unknown"}`,
    `Pages: ${job.completed ?? 0}/${job.total ?? 0}`,
  ];
  if (job.creditsUsed != null) out.push(`Credits used: ${job.creditsUsed}`);
  const docs = job.data ?? [];
  out.push(`\nCollected ${docs.length} page(s):`);
  for (const [i, doc] of docs.slice(0, MAX_CRAWL_PAGES).entries()) {
    out.push(`\n[${i + 1}] ${pageUrl(doc)}`);
    if (doc.metadata?.title) out.push(`Title: ${doc.metadata.title}`);
    const body = pageBody(doc);
    if (body) out.push(truncate(body, MAX_PAGE_CHARS));
  }
  if (docs.length > MAX_CRAWL_PAGES) {
    out.push(`\n… and ${docs.length - MAX_CRAWL_PAGES} more page(s) not shown.`);
  }
  return out.join("\n");
}

function formatMap(data: {
  links?: Array<string | { url?: string; title?: string }>;
}): string {
  const links = data.links ?? [];
  const out: string[] = [`Discovered ${links.length} URL(s):`];
  for (const link of links.slice(0, MAX_MAP_URLS)) {
    if (typeof link === "string") out.push(link);
    else out.push(`${link.url ?? ""}${link.title ? ` — ${link.title}` : ""}`);
  }
  if (links.length > MAX_MAP_URLS) {
    out.push(`… and ${links.length - MAX_MAP_URLS} more not shown.`);
  }
  return out.join("\n");
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

const handleScrape: ToolHandler = async (args) => {
  const { url, ...rest } = args;
  // Without autoResume: false the SDK keeps asking for a slow document for up to
  // 20 minutes, longer than most MCP clients wait for a tool.
  const options = { ...cleanParams(rest), autoResume: false };
  // Cast at the SDK boundary: options are validated by Firecrawl server-side.
  const scrape = async (key: string) =>
    formatScrape((await client(key).scrape(String(url), options as never)) as FcDocument);
  try {
    return textResult(await pool.run(scrape, firecrawlFailure));
  } catch (error) {
    if (!FREE_SCRAPE || !keyRejected(error, firecrawlFailure(error))) {
      return firecrawlError("scrape", error);
    }
    const reason = messageOf(error);
    try {
      const page = await scrape("");
      return textResult(pool.redact(`Note: Firecrawl: ${reason}. Scraped without a key instead.\n`) + page);
    } catch (freeError) {
      return firecrawlError("scrape", new Error(`${reason}\nWithout a key: ${messageOf(freeError)}`));
    }
  }
};

const handleCrawl: ToolHandler = async (args) => {
  try {
    const { url, ...rest } = args;
    const options = cleanParams(rest);
    // A crawl job belongs to the key that started it. Errors raised while
    // polling carry the job id: they still bench the key, but never restart
    // the job under another key, which would run and bill the crawl twice.
    // Relies on SdkError.jobId (checked against SDK 4.61.0): the SDK also copies
    // one from an error reply, but Firecrawl sends none when it turns down a key.
    const job = await pool.run(
      (key) => client(key).crawl(String(url), options as never),
      (error) => {
        const failure = firecrawlFailure(error);
        return failure && { ...failure, noRetry: jobIdOf(error) !== undefined };
      },
    );
    return textResult(formatCrawl(job as never));
  } catch (error) {
    return firecrawlError("crawl", error);
  }
};

const handleMap: ToolHandler = async (args) => {
  try {
    const { url, ...rest } = args;
    const options = cleanParams(rest);
    const data = await pool.run(
      (key) => client(key).map(String(url), options as never),
      firecrawlFailure,
    );
    return textResult(formatMap(data as never));
  } catch (error) {
    return firecrawlError("map", error);
  }
};

export const crawlTools: ToolDefinition[] = [scrapeTool, crawlTool, mapTool];

export const crawlHandlers: Record<string, ToolHandler> = {
  scrape: handleScrape,
  crawl: handleCrawl,
  map: handleMap,
};