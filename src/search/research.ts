/**
 * Run multi-step web research with Exa Agent and return the answer and sources.
 * A run can outlast an MCP call. Resume it by runId to avoid paying for a new run.
 */
import axios from "axios";
import { EXA_API_KEYS } from "../config.js";
import {
  cleanParams,
  textResult,
  truncate,
  type ToolDefinition,
  type ToolHandler,
  type ToolResult,
} from "../types.js";
import { exaError, exaRequest, GET_EXA_KEY, withKey } from "./exa-api.js";

const WAIT_MS = 45_000; // Most MCP clients time out after 60 seconds.
const POLL_MS = 2_000;
const MAX_REPORT_CHARS = 20_000;

interface AgentRun {
  id: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  stopReason?: string | null;
  output?: {
    text?: string;
    structured?: unknown;
    grounding?: Array<{ citations: Array<{ url: string; title?: string }> }>;
  } | null;
  error?: { code: string; message: string } | null;
  costDollars?: { total: number };
}

// ---------------------------------------------------------------------------
// Tool definition
// ---------------------------------------------------------------------------

const researchTool: ToolDefinition = {
  name: "research",
  description:
    "Run a multi-step web research task and get an answer with its sources, or JSON when outputSchema is set (Exa Agent). Use it to build lists, compare many sources, or fill in fields for several entities; use search for a single lookup. Each new run is billed. A run that outlasts one call returns a runId: call research again with only that runId to keep waiting.",
  inputSchema: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description: "What to research, in natural language. Required unless runId is given.",
      },
      effort: {
        type: "string",
        enum: ["minimal", "low", "medium", "high"],
        description:
          "How much work to put in, at a fixed price per run: minimal $0.012, low $0.025, medium $0.10, high $0.50.",
        default: "low",
      },
      outputSchema: {
        type: "object",
        description:
          "JSON Schema of the result. Use it when you need named fields or a list of records.",
      },
      runId: {
        type: "string",
        description:
          "A run that was still working. Pass it alone to keep waiting; this neither starts nor bills a new run.",
      },
    },
  },
};

// ---------------------------------------------------------------------------
// Formatter
// ---------------------------------------------------------------------------

function formatRun(run: AgentRun): string {
  const { output, stopReason } = run;
  const answer =
    output?.structured != null ? JSON.stringify(output.structured, null, 2) : output?.text;
  const out = [truncate(answer || "(no answer returned)", MAX_REPORT_CHARS)];
  if (stopReason && stopReason !== "schema_satisfied") {
    out.push("", `Note: the run stopped early (${stopReason}), so the result may be incomplete.`);
  }

  const seen = new Set<string>();
  for (const { citations } of output?.grounding ?? []) {
    for (const { url, title } of citations) {
      if (seen.has(url)) continue;
      if (!seen.size) out.push("", "Sources:");
      seen.add(url);
      out.push(`[${seen.size}] ${url}${title ? ` — ${title}` : ""}`);
    }
  }
  const total = run.costDollars?.total;
  out.push("", `Run ${run.id}${total != null ? `, cost $${total}` : ""}`);
  return out.join("\n");
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

function researchError(message: string, id?: unknown): ToolResult {
  return textResult(`Exa research${id ? ` (run ${id})` : ""} error: ${message}`, true);
}

function getRun(key: string, id: string): Promise<AgentRun> {
  return exaRequest<AgentRun>(key, "GET", `/agent/runs/${encodeURIComponent(id)}`);
}

// Only the team that created a run can see it. A different team's key gets 404.
async function findRun(runId: string) {
  let lastError: unknown;
  for (const key of EXA_API_KEYS) {
    try {
      return { key, run: await getRun(key, runId) };
    } catch (error) {
      const status = axios.isAxiosError(error) ? error.response?.status : undefined;
      if (status !== 404 && status !== 401) throw error;
      lastError = error;
    }
  }
  throw lastError;
}

async function waitForRun(key: string, run: AgentRun): Promise<ToolResult> {
  const { id } = run;
  // Unref'd: after a quick run, the leftover timer must not delay the process exit.
  const timeUp = new Promise<void>((resolve) => setTimeout(resolve, WAIT_MS).unref());
  while (run.status === "queued" || run.status === "running") {
    const poll = new Promise((resolve) => setTimeout(resolve, POLL_MS)).then(() => getRun(key, id));
    // The limit covers the request too: a poll that hangs must not cost us the run id.
    const next = await Promise.race([poll, timeUp]);
    if (!next) {
      return textResult(
        `Research is still running after ${WAIT_MS / 1000}s. Call research again with only runId "${id}" to keep waiting. Starting a new run is billed again.`,
      );
    }
    run = next;
  }
  if (run.status === "failed" || run.status === "cancelled") {
    return researchError(`run ${id} ${run.status}: ${run.error?.message ?? "no reason given"}`);
  }
  return textResult(formatRun(run));
}

const handleResearch: ToolHandler = async ({ query, effort = "low", outputSchema, runId }) => {
  if (!EXA_API_KEYS.length) return researchError(`research needs an Exa API key. ${GET_EXA_KEY}`);
  if (!query && !runId) {
    return researchError("provide query, or runId to keep waiting for an earlier run");
  }

  let id = runId;
  try {
    const { key, run } = runId
      ? await findRun(String(runId))
      : await withKey(async (key) => {
          const body = cleanParams({ query, effort, outputSchema });
          const run = await exaRequest<AgentRun>(key, "POST", "/agent/runs", body);
          return { key, run };
        });
    id = run.id;
    return await waitForRun(key, run);
  } catch (error) {
    return researchError(exaError(error).message, id);
  }
};

export const researchTools: ToolDefinition[] = [researchTool];

export const researchHandlers: Record<string, ToolHandler> = {
  research: handleResearch,
};
