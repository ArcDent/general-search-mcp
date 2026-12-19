/**
 * Centralised configuration. Environment is loaded once here; every other
 * module imports the resolved values from this file.
 *
 * Credentials never leave this module as literals — downstream code reads the
 * exported constants, and each engine decides keyed vs keyless independently.
 */
import { readFileSync } from "node:fs";
import dotenv from "dotenv";

dotenv.config();

export const SERVER_NAME = "gsearch";
// package.json is one level above both src/ and build/. Its version is a placeholder
// in the repository; the release workflow writes the one from the tag.
export const SERVER_VERSION: string = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;

/** Split a comma-separated key list: trim each key, drop empties and repeats. */
function parseKeys(raw: string | undefined): string[] {
  const keys = (raw ?? "").split(",").map((key) => key.trim()).filter(Boolean);
  return [...new Set(keys)];
}

// Search layer. Exa is asked first and Tavily is the backup. Each variable may list
// several keys, comma-separated.
export const EXA_API_KEYS = parseKeys(process.env.EXA_API_KEY);
export const TAVILY_API_KEYS = parseKeys(process.env.TAVILY_API_KEY);

// Crawl layer (Firecrawl). FIRECRAWL_API_KEY may list several keys, comma-separated.
export const FIRECRAWL_API_KEYS = parseKeys(process.env.FIRECRAWL_API_KEY);
export const FIRECRAWL_API_URL = process.env.FIRECRAWL_API_URL?.trim() ?? "";

// How an engine with several keys picks one: "sequential" keeps using the first
// usable key, "round-robin" moves to the next key on every call. Shared by all
// engines; an unrecognised value falls back to sequential and is reported at startup.
export type KeyRotation = "sequential" | "round-robin";
const KEY_ROTATION_RAW = process.env.KEY_ROTATION?.trim() ?? "";
export const KEY_ROTATION: KeyRotation =
  KEY_ROTATION_RAW.toLowerCase() === "round-robin" ? "round-robin" : "sequential";
/** The raw KEY_ROTATION value when it was set but not recognised, else "". */
export const KEY_ROTATION_INVALID = ["", "sequential", "round-robin"].includes(
  KEY_ROTATION_RAW.toLowerCase(),
)
  ? ""
  : KEY_ROTATION_RAW;

/** The crawl layer runs keyless when it has no credential of its own. */
export const CRAWL_KEYLESS = FIRECRAWL_API_KEYS.length === 0 && FIRECRAWL_API_URL === "";