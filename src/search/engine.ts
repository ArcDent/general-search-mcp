/**
 * What the Search Layer's engines have in common, so that a tool can ask one after
 * the other. An engine turns the tool's arguments into its own API's request and the
 * reply into the shapes below. Which engine is asked, and when, is up to fallback.ts.
 */
import axios, { type AxiosRequestConfig } from "axios";

/** Longest wait for one request, so a stuck engine leaves time for the next one. */
export const TIMEOUT_MS = 25_000;

/** Longest page text returned by `extract`, and by `search` with `text`. */
export const MAX_PAGE_CHARS = 12_000;
export const MAX_TEXT_CHARS = 4_000;

/** Raw tool arguments. They use Exa's parameter names. */
export type ToolArgs = Record<string, unknown>;

/** Length of the passages per result. Clients may send null or ignore the schema's limits. */
export function passageChars(highlightChars: unknown): number {
  const chars = Math.trunc(Number(highlightChars)) || 500;
  return Math.min(Math.max(chars, 100), 2000);
}

export interface SearchResult {
  title?: string;
  url: string;
  /** ISO 8601 date, when the engine knows it. */
  publishedDate?: string;
  /** Passages relevant to the query. */
  highlights?: string[];
  text?: string;
}

export interface SearchReply {
  /** Exa's hosted server leaves this out when nothing matches. */
  results?: SearchResult[];
  notices?: Array<{ message?: string }>;
}

export interface Page {
  /** The URL as requested. Left out when one text covers several pages. */
  url?: string;
  title?: string;
  /** How fresh the content is, when the engine says so. */
  freshness?: string;
  /** Text to show, already cut to MAX_PAGE_CHARS per page. */
  body: string;
}

export interface ReadReply {
  pages: Page[];
  failed: Array<{ url: string; reason: string }>;
}

export interface SearchEngine {
  name: string;
  hasKey: boolean;
  /** With `free`, ask without a key even when keys are configured. Throws EngineError. */
  search(args: ToolArgs, free: boolean): Promise<SearchReply>;
  /** Read `args.urls`. A page that cannot be read goes to `failed`. Throws EngineError. */
  read(args: ToolArgs, free: boolean): Promise<ReadReply>;
}

/**
 * Why an engine could not answer at all. `message` is ready to show and holds no key.
 *  - `key`: its keys were turned down, so its free access may still work
 *  - `request`: the arguments are wrong, so asking another engine would hide the mistake
 *  - `engine`: anything else, such as an outage, a timeout or an unsupported option
 */
export class EngineError extends Error {
  constructor(
    message: string,
    readonly kind: "key" | "request" | "engine" = "engine",
  ) {
    super(message);
  }
}

/** Send one REST request and return its body, or give up after TIMEOUT_MS. */
export async function send<T>(config: AxiosRequestConfig): Promise<T> {
  // Not axios's own `timeout`: it does not cover connecting, where a dead proxy hangs.
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    return (await axios.request<T>({ ...config, signal })).data;
  } catch (error) {
    throw signal.aborted ? new Error(`no reply within ${TIMEOUT_MS / 1000} seconds`) : error;
  }
}
