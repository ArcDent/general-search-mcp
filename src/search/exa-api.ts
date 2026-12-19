/**
 * Exa REST client shared by the Exa engine and `research`.
 *
 * Talks to https://api.exa.ai directly over axios: errors from the official
 * SDK carry no response headers, so the key pool could not read Retry-After.
 * Requests go through the key pool, which moves to the next key when Exa
 * rejects the current one (401/402/429).
 */
import axios from "axios";
import { EXA_API_KEYS, KEY_ROTATION } from "../config.js";
import { KeyPool, keyRejected, parseRetryAfter, type KeyFailure } from "../keys.js";
import { EngineError, send } from "./engine.js";

const BASE_URL = "https://api.exa.ai";
/** How to get a key, for errors that only a key can fix. */
export const GET_EXA_KEY = "Set EXA_API_KEY (get one free at https://dashboard.exa.ai/api-keys).";
/** Refusals by Exa's content policy. Asking another engine would only get around it. */
const POLICY_TAGS = ["PROHIBITED_CONTENT", "CONTENT_FILTER_ERROR"];
const pool = new KeyPool("Exa", EXA_API_KEYS, KEY_ROTATION);

interface ErrorBody {
  error?: string | { code?: string; message?: string };
  tag?: string;
}

/** Send one request with the given key. Use `withKey` unless the key is already decided. */
export function exaRequest<T>(
  key: string,
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>,
): Promise<T> {
  return send<T>({
    method,
    url: `${BASE_URL}${path}`,
    headers: { accept: "application/json", "x-api-key": key },
    data: body,
  });
}

/** Map an HTTP error to the key that caused it; network errors are not key failures. */
function exaFailure(error: unknown): KeyFailure | undefined {
  if (!axios.isAxiosError(error) || !error.response) return undefined;
  return {
    status: error.response.status,
    retryAfterSec: parseRetryAfter(error.response.headers["retry-after"]),
  };
}

/** Run a request through the key pool, trying each usable key at most once. */
export function withKey<T>(request: (key: string) => Promise<T>): Promise<T> {
  return pool.run(request, exaFailure);
}

/**
 * Turn any failure into an EngineError, in Exa's own words when it answered. Most
 * endpoints send `{error: "...", tag}`; Agent runs send `{error: {code, message}}`.
 */
export function exaError(error: unknown): EngineError {
  if (!axios.isAxiosError<ErrorBody>(error) || !error.response) {
    const message = error instanceof Error ? error.message : String(error);
    return new EngineError(pool.redact(message), keyRejected(error, undefined) ? "key" : "engine");
  }
  const { status, data } = error.response;
  const detail = typeof data?.error === "object" ? data.error : { message: data?.error };
  const tag = data?.tag ?? detail.code;
  const kind = keyRejected(error, { status })
    ? "key"
    : status === 400 || POLICY_TAGS.includes(tag ?? "")
      ? "request"
      : "engine";
  const reason = `HTTP ${status}${tag ? ` ${tag}` : ""}: ${detail.message ?? error.message}`;
  return new EngineError(pool.redact(reason), kind);
}
