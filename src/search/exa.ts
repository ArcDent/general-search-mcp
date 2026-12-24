/**
 * Exa, the Search Layer's first choice. Uses Exa's REST API with a key and Exa's
 * hosted MCP server without one, because the REST API has no keyless access.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { EXA_API_KEYS, SERVER_NAME, SERVER_VERSION } from "../config.js";
import { cleanParams, truncate, type ToolResult } from "../types.js";
import {
  MAX_PAGE_CHARS,
  MAX_TEXT_CHARS,
  passageChars,
  TIMEOUT_MS,
  type ReadReply,
  type SearchEngine,
  type SearchReply,
  type SearchResult,
  type ToolArgs,
} from "./engine.js";
import { exaError, exaRequest, withKey } from "./exa-api.js";

const HOSTED_MCP_URL = "https://mcp.exa.ai/mcp?tools=web_search_advanced_exa,web_fetch_exa";

interface ContentsResponse {
  results: Array<SearchResult & { id: string; summary?: string }>;
  statuses?: Array<
    | { id: string; status: "success"; source?: "cached" | "crawled" }
    | { id: string; status: "error"; error: { tag: string; httpStatusCode?: number } }
  >;
}

async function callHosted(tool: string, args: Record<string, unknown>): Promise<string> {
  const client = new Client({ name: SERVER_NAME, version: SERVER_VERSION });
  // One limit for connecting and calling together.
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const transport = new StreamableHTTPClientTransport(new URL(HOSTED_MCP_URL), {
      // Client.connect does not forward options.signal to notifications/initialized.
      fetch: (input, init) => globalThis.fetch(input, {
        ...init,
        signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal,
      }),
    });
    await client.connect(transport, { signal });
    const call = client.callTool({ name: tool, arguments: args }, undefined, { signal });
    const result = (await call) as ToolResult;
    const text = result.content[0].text;
    if (result.isError) throw new Error(text);
    return text;
  } catch (error) {
    // Exa's own text says to put a key in the hosted URL, which gsearch users never set.
    if (error instanceof StreamableHTTPError && error.code === 429) {
      throw new Error("HTTP 429: Exa's free rate limit was reached. Wait a moment, and send fewer calls at once.");
    }
    throw error;
  } finally {
    await client.close();
  }
}

function searchKeyed({ text, numResults = 5, highlightChars, ...rest }: ToolArgs): Promise<SearchReply> {
  const body = cleanParams({
    ...rest,
    numResults,
    contents: {
      highlights: { maxCharacters: passageChars(highlightChars) },
      ...(text ? { text: true } : {}),
    },
  });
  return withKey((key) => exaRequest(key, "POST", "/search", body));
}

async function searchHosted({ text, numResults = 5, highlightChars, ...rest }: ToolArgs): Promise<SearchReply> {
  // Hosted search rejects this REST-only ranking hint.
  delete rest.objective;
  const args = cleanParams({
    ...rest,
    numResults,
    enableHighlights: true,
    highlightsMaxCharacters: passageChars(highlightChars),
    ...(text ? { textMaxCharacters: MAX_TEXT_CHARS } : {}),
  });
  return JSON.parse(await callHosted("web_search_advanced_exa", args));
}

async function readKeyed({ urls, query, schema, maxAgeHours }: ToolArgs): Promise<ReadReply> {
  // Exa bills each requested content type separately.
  const body = cleanParams({ urls, maxAgeHours });
  if (schema) body.summary = cleanParams({ schema, query });
  else if (query) body.highlights = { query };
  else body.text = { linkStyle: "full" };
  const { results, statuses = [] } = await withKey((key) =>
    exaRequest<ContentsResponse>(key, "POST", "/contents", body),
  );

  const freshness = new Map<string, string>();
  const failed: ReadReply["failed"] = [];
  for (const entry of statuses) {
    if (entry.status === "error") {
      const { tag, httpStatusCode } = entry.error;
      failed.push({ url: entry.id, reason: `${tag}${httpStatusCode ? ` (HTTP ${httpStatusCode})` : ""}` });
    } else if (entry.source) {
      freshness.set(entry.id, entry.source === "cached" ? "cached copy" : "fetched live");
    }
  }
  const pages = results.map((r) => ({
    url: r.id,
    title: r.title,
    freshness: freshness.get(r.id),
    body: truncate(r.summary ?? r.highlights?.join("\n\n") ?? r.text ?? "", MAX_PAGE_CHARS),
  }));
  return { pages, failed };
}

async function readHosted({ urls, query, schema, maxAgeHours }: ToolArgs): Promise<ReadReply> {
  // Hosted fetch silently ignores these options.
  if (Object.keys(cleanParams({ query, schema, maxAgeHours })).length) {
    throw new Error("query, schema and maxAgeHours need an API key");
  }
  const markdown = await callHosted("web_fetch_exa", { urls, maxCharacters: MAX_PAGE_CHARS });
  const failed: ReadReply["failed"] = [];
  const body = markdown
    .replace(
      /\[Showing characters \d+ to \d+\. Call web_fetch_exa with this URL and offset=\d+ to read more\.\]/g,
      "… [truncated]",
    )
    .replace(/^Error fetching (\S+): (.+)$/gm, (_line, url: string, reason: string) => {
      failed.push({ url, reason });
      return "";
    })
    .trim();
  // One text for all pages; splitting it would tie gsearch to the hosted layout.
  return { pages: body ? [{ body }] : [], failed };
}

/** Make sure every failure leaves this engine as an EngineError. */
async function explained<T>(reply: Promise<T>): Promise<T> {
  try {
    return await reply;
  } catch (error) {
    throw exaError(error);
  }
}

export const exa: SearchEngine = {
  name: "Exa",
  hasKey: EXA_API_KEYS.length > 0,
  search: (args, free) => explained(free ? searchHosted(args) : searchKeyed(args)),
  read: (args, free) => explained(free ? readHosted(args) : readKeyed(args)),
};
