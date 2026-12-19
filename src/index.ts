#!/usr/bin/env node
/**
 * gsearch entry point.
 *
 * Registers the Search Layer (Exa, with Tavily as backup) and Crawl Layer (Firecrawl)
 * tools on a single MCP server and serves them over stdio. Run with `--list-tools` to
 * print the exposed tools and exit.
 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  type CallToolResult,
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import {
  EXA_API_KEYS,
  FIRECRAWL_API_KEYS,
  FIRECRAWL_API_URL,
  KEY_ROTATION,
  KEY_ROTATION_INVALID,
  SERVER_NAME,
  SERVER_VERSION,
  TAVILY_API_KEYS,
} from "./config.js";
import { crawlHandlers, crawlTools } from "./crawl/firecrawl.js";
import { researchHandlers, researchTools } from "./search/research.js";
import { searchHandlers, searchTools } from "./search/tools.js";
import type { ToolDefinition, ToolHandler } from "./types.js";

const tools: ToolDefinition[] = [...searchTools, ...researchTools, ...crawlTools];
const handlers: Record<string, ToolHandler> = {
  ...searchHandlers,
  ...researchHandlers,
  ...crawlHandlers,
};

if (process.argv.includes("--list-tools")) {
  console.log(`${SERVER_NAME} v${SERVER_VERSION} — available tools:`);
  for (const tool of tools) {
    console.log(`\n- ${tool.name}\n  ${tool.description}`);
  }
  process.exit(0);
}

const server = new Server(
  { name: SERVER_NAME, version: SERVER_VERSION },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));

server.setRequestHandler(
  CallToolRequestSchema,
  async (request): Promise<CallToolResult> => {
    const handler = handlers[request.params.name];
    if (!handler) {
      throw new McpError(
        ErrorCode.MethodNotFound,
        `Unknown tool: ${request.params.name}`,
      );
    }
    return handler(request.params.arguments ?? {}) as Promise<CallToolResult>;
  },
);

server.onerror = (error) => {
  console.error(`[${SERVER_NAME}] MCP error:`, error);
};

process.on("SIGINT", async () => {
  await server.close();
  process.exit(0);
});

/** Startup label for an engine: key count only, never the keys themselves. */
function keyCount(keys: string[]): string {
  if (keys.length === 0) return "no key";
  return `${keys.length} key${keys.length > 1 ? "s" : ""}`;
}

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  if (KEY_ROTATION_INVALID) {
    console.error(
      `[${SERVER_NAME}] KEY_ROTATION "${KEY_ROTATION_INVALID}" is not recognised (use sequential or round-robin); using sequential`,
    );
  }
  console.error(
    `[${SERVER_NAME}] running on stdio — Exa: ${keyCount(EXA_API_KEYS)}, Tavily: ${keyCount(
      TAVILY_API_KEYS,
    )}, Firecrawl${FIRECRAWL_API_URL ? " (self-hosted)" : ""}: ${keyCount(
      FIRECRAWL_API_KEYS,
    )}, key rotation: ${KEY_ROTATION}`,
  );
}

main().catch((error) => {
  console.error(`[${SERVER_NAME}] fatal:`, error);
  process.exit(1);
});