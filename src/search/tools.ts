/**
 * The `search` and `extract` tools. Both ask the engines in the order set in
 * fallback.ts and say which engine each result came from.
 */
import { textResult, truncate, type ToolDefinition, type ToolHandler, type ToolResult } from "../types.js";
import { EngineError, MAX_TEXT_CHARS } from "./engine.js";
import { exa } from "./exa.js";
import { GET_EXA_KEY } from "./exa-api.js";
import { readInOrder, searchInOrder } from "./fallback.js";
import { tavily } from "./tavily.js";

const engines = [exa, tavily];

// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------

const searchTool: ToolDefinition = {
  name: "search",
  description:
    "Search the web for current information on any topic (Exa, with Tavily as backup). Use for news, facts, or data beyond your knowledge cutoff. Returns ranked results with titles, URLs, publication dates, and the passages most relevant to the query.",
  inputSchema: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description:
          "What to find, in natural language rather than keywords. Name the kind of source and the time period when they matter, e.g. 'news about EU battery rules this week'.",
      },
      objective: {
        type: "string",
        description:
          "Goal for this search turn; say which documents should rank first, which should be excluded, and what specific facts or figures to pull from them.",
      },
      type: {
        type: "string",
        enum: ["auto", "lite", "deep"],
        description:
          "'auto' balances quality and speed. 'lite' is faster and cheaper but only serves cached pages. 'deep' searches in several steps for hard questions and takes longer.",
        default: "auto",
      },
      numResults: {
        type: "integer",
        description: "Maximum number of results to return.",
        default: 5,
        minimum: 1,
        maximum: 20,
      },
      includeDomains: {
        type: "array",
        items: { type: "string" },
        description:
          'Only return results from these domains or paths, e.g. ["nodejs.org", "github.com/nodejs"].',
      },
      excludeDomains: {
        type: "array",
        items: { type: "string" },
        description: "Never return results from these domains or paths.",
      },
      startPublishedDate: {
        type: "string",
        description:
          "Only return pages published after this date, format YYYY-MM-DD. Drops every page without a known date, so prefer naming the period in the query.",
      },
      endPublishedDate: {
        type: "string",
        description:
          "Only return pages published before this date, format YYYY-MM-DD. Also drops every page without a known date.",
      },
      userLocation: {
        type: "string",
        description: "Two-letter ISO 3166-1 country code to favour results from, e.g. JP.",
      },
      highlightChars: {
        type: "integer",
        description:
          "Length of the relevant passages per result, in characters. Raise it when the answer needs more context.",
        default: 500,
        minimum: 100,
        maximum: 2000,
      },
      text: {
        type: "boolean",
        description: "Also return the start of each page's full text.",
        default: false,
      },
    },
    required: ["query"],
  },
};

const extractTool: ToolDefinition = {
  name: "extract",
  description:
    "Read one or more known URLs, PDFs included (Exa, with Tavily as backup). Returns each page as markdown with its links. Can return only the passages about a question, or named fields as JSON.",
  inputSchema: {
    type: "object",
    properties: {
      urls: {
        type: "array",
        items: { type: "string" },
        description: "URLs to read, up to 100.",
      },
      query: {
        type: "string",
        description:
          "Return only the passages relevant to this question instead of the whole page. With schema, guides what to extract.",
      },
      schema: {
        type: "object",
        description:
          'JSON Schema of the fields to extract. Returns JSON for each page instead of its text, e.g. {"type":"object","properties":{"price":{"type":"string"}}}. Exa only, so pages it cannot read are not tried with Tavily.',
      },
      maxAgeHours: {
        type: "integer",
        description:
          "Oldest cached copy to accept, in hours. Use 0 to fetch the page live when the answer depends on something that changes, such as a price or a version. Omit to accept any cached copy. Exa only, like schema.",
        minimum: 0,
        maximum: 720,
      },
    },
    required: ["urls"],
  },
};

// ---------------------------------------------------------------------------
// Formatters
// ---------------------------------------------------------------------------

function formatSearch(data: Awaited<ReturnType<typeof searchInOrder>>): string {
  const { source, results = [], notices = [], notes } = data;
  const out = notes.map((note) => `Note: ${note}`);
  for (const { message } of notices) {
    if (message) out.push(`Note: ${message}`);
  }
  out.push(
    results.length
      ? `Results from ${source}:`
      : "No results found. Try describing the page you want in other words.",
  );
  for (const [i, r] of results.entries()) {
    out.push(`\n[${i + 1}] ${r.title || "(untitled)"}`, `URL: ${r.url}`);
    if (r.publishedDate) out.push(`Published: ${r.publishedDate.slice(0, 10)}`);
    // Exa distributes the highlight budget across results, not per page.
    if (r.highlights?.length) out.push(`Content: ${r.highlights.join("\n")}`);
    if (r.text) out.push(`Text: ${truncate(r.text, MAX_TEXT_CHARS)}`);
  }
  return out.join("\n");
}

function formatExtract(data: Awaited<ReturnType<typeof readInOrder>>): string {
  const { pages, failed, notes } = data;
  const out = notes.map((note) => `Note: ${note}`);
  out.push(pages.length ? "Extracted content:" : "No page could be read.");
  let number = 0;
  for (const { url, title, source, freshness, body } of pages) {
    out.push("");
    if (url) out.push(`[${++number}]${title ? ` ${title}` : ""}`, `URL: ${url}`);
    out.push(`Source: ${source}${freshness ? `, ${freshness}` : ""}`, body);
  }
  if (failed.size) {
    out.push("\nFailed URLs:");
    for (const [url, reason] of failed) out.push(`- ${url}: ${reason}`);
  }
  return out.join("\n");
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

function toolError(tool: string, error: unknown): ToolResult {
  if (!(error instanceof EngineError)) throw error;
  const hint = exa.hasKey
    ? ""
    : `\nHint: no Exa key is configured, so only basic search and page reading are available. ${GET_EXA_KEY}`;
  return textResult(`${tool} error:\n${error.message}${hint}`, true);
}

const handleSearch: ToolHandler = async (args) => {
  try {
    return textResult(formatSearch(await searchInOrder(engines, args)));
  } catch (error) {
    return toolError("search", error);
  }
};

const handleExtract: ToolHandler = async (args) => {
  try {
    const data = await readInOrder(engines, args);
    return textResult(formatExtract(data), !data.pages.length);
  } catch (error) {
    return toolError("extract", error);
  }
};

export const searchTools: ToolDefinition[] = [searchTool, extractTool];

export const searchHandlers: Record<string, ToolHandler> = {
  search: handleSearch,
  extract: handleExtract,
};
