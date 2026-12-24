/**
 * Tavily, the Search Layer's backup. It reads many pages Exa cannot, and its REST API
 * answers the same way with a key and without one.
 */
import axios from "axios";
import { KEY_ROTATION, TAVILY_API_KEYS } from "../config.js";
import { KeyPool, keyRejected, parseRetryAfter, type KeyFailure } from "../keys.js";
import { cleanParams, truncate } from "../types.js";
import {
  EngineError,
  MAX_PAGE_CHARS,
  passageChars,
  send,
  type ReadReply,
  type SearchEngine,
  type SearchReply,
  type ToolArgs,
} from "./engine.js";

const BASE_URL = "https://api.tavily.com";
const MAX_URLS = 20;
const SEARCH_DEPTH: Record<string, string> = { lite: "fast", auto: "basic", deep: "advanced" };
const pool = new KeyPool("Tavily", TAVILY_API_KEYS, KEY_ROTATION);

interface SearchHit {
  title: string;
  url: string;
  content: string;
  raw_content: string | null;
  published_date: string | null;
}

interface ExtractResponse {
  results: Array<{ url: string; title: string; raw_content: string }>;
  failed_results: Array<{ url: string; error: string }>;
}

interface ErrorBody {
  detail?: { error?: string; failed_results?: ExtractResponse["failed_results"] };
  error?: { message?: string };
}

function tavilyFailure(error: unknown): KeyFailure | undefined {
  if (!axios.isAxiosError(error) || !error.response) return undefined;
  return {
    status: error.response.status,
    retryAfterSec: parseRetryAfter(error.response.headers["retry-after"]),
  };
}

function request<T>(path: string, body: Record<string, unknown>, free: boolean): Promise<T> {
  const post = (headers: Record<string, string>) =>
    send<T>({ method: "POST", url: `${BASE_URL}${path}`, headers, data: cleanParams(body) });
  if (free) return post({ "X-Tavily-Access-Mode": "keyless" });
  return pool.run((key) => post({ Authorization: `Bearer ${key}` }), tavilyFailure);
}

async function search(args: ToolArgs, free: boolean): Promise<SearchReply> {
  const { query, type = "auto", numResults = 5, startPublishedDate, endPublishedDate } = args;
  const { results } = await request<{ results: SearchHit[] }>("/search", {
    query,
    search_depth: SEARCH_DEPTH[type as string],
    max_results: numResults,
    include_domains: args.includeDomains,
    exclude_domains: args.excludeDomains,
    start_date: startPublishedDate,
    end_date: endPublishedDate,
    // Without this flag Tavily keeps undated pages even within a date range.
    filter_by_published_date: startPublishedDate || endPublishedDate ? true : undefined,
    include_published_date: true,
    include_raw_content: args.text ? true : undefined,
  }, free);
  return {
    results: results.map((r) => ({
      title: r.title,
      url: r.url,
      highlights: [truncate(r.content, passageChars(args.highlightChars))],
      text: r.raw_content ?? undefined,
      publishedDate: r.published_date ? new Date(r.published_date).toISOString() : undefined,
    })),
  };
}

async function read({ query, schema, maxAgeHours, ...args }: ToolArgs, free: boolean): Promise<ReadReply> {
  // Clients may send unused options as null.
  if (Object.keys(cleanParams({ schema, maxAgeHours })).length) {
    throw new Error("schema and maxAgeHours only work with an Exa key; leave them out to use Tavily");
  }
  const urls = args.urls as string[];
  const { results, failed_results } = await request<ExtractResponse>("/extract", {
    urls: urls.slice(0, MAX_URLS),
    query,
    extract_depth: "advanced",
    // Let Tavily report slow pages before the HTTP request times out.
    timeout: 20,
  }, free).catch((error) => {
    // Tavily answers with 400 instead of 200 when it rejects every URL.
    if (axios.isAxiosError<ErrorBody>(error) && error.response?.status === 400) {
      const failures = error.response.data?.detail?.failed_results;
      if (failures) return { results: [], failed_results: failures };
    }
    throw error;
  });
  const pages = results.map((r) => ({
    url: r.url,
    title: r.title,
    body: truncate(r.raw_content, MAX_PAGE_CHARS),
  }));
  const failed = failed_results.map((r) => ({ url: r.url, reason: r.error }));
  for (const url of urls.slice(MAX_URLS)) {
    failed.push({ url, reason: "Tavily reads at most 20 pages per call; ask for this one again" });
  }
  return { pages, failed };
}

async function explained<T>(reply: Promise<T>, free: boolean): Promise<T> {
  try {
    return await reply;
  } catch (error) {
    const response = axios.isAxiosError<ErrorBody>(error) ? error.response : undefined;
    let message = error instanceof Error ? error.message : String(error);
    if (response) {
      const { status, data } = response;
      message = `HTTP ${status}: ${data?.detail?.error ?? data?.error?.message ?? message}`;
    }
    const kind = !free && keyRejected(error, tavilyFailure(error)) ? "key" : "engine";
    throw new EngineError(pool.redact(message), kind);
  }
}

export const tavily: SearchEngine = {
  name: "Tavily",
  hasKey: TAVILY_API_KEYS.length > 0,
  search: (args, free) => explained(search(args, free), free),
  read: (args, free) => explained(read(args, free), free),
};
