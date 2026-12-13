import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { z } from "../paseo/node_modules/zod/index.js";
import { safeParseSkippingUnknownVariants } from "../paseo/packages/protocol/src/validation/unknown-variants.ts";
import {
  jsonRecord,
  jsonValue,
} from "../paseo/packages/plugin/src/server/acp-internal/connection.ts";
import {
  ProviderEventSchema,
  parseProviderEvent,
  parseStrictProviderEvent,
  type ProviderEvent,
} from "../paseo/packages/plugin/src/server/provider.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementations
// ---------------------------------------------------------------------------

function baselineParseProviderEvent(event: unknown): ProviderEvent | null {
  const result = safeParseSkippingUnknownVariants(ProviderEventSchema, event);
  if (result.success) return result.data;
  if (result.unknownVariant) return null;
  throw result.error;
}

function baselineParseStrictProviderEvent(event: unknown): ProviderEvent {
  return ProviderEventSchema.parse(event);
}

function baselineJsonValue(value: unknown) {
  return z.json().parse(value);
}

function baselineJsonRecord(value: unknown): Record<string, ReturnType<typeof baselineJsonValue>> {
  if (value === undefined) return {};
  const parsed = baselineJsonValue(value);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
  return parsed;
}

// ---------------------------------------------------------------------------
// Synthetic realistic workloads
// ---------------------------------------------------------------------------

function buildMixedEvents(count: number): unknown[] {
  const events: unknown[] = [];
  for (let i = 0; i < count; i += 1) {
    const kind = i % 10;
    if (kind === 0 || kind === 1 || kind === 2) {
      events[i] = {
        type: "timeline.item",
        sessionId: "sess-1",
        timestamp: "2026-12-13T06:00:00.000Z",
        item: {
          id: `msg-${i}`,
          type: "assistant_message",
          text: `Streaming assistant response chunk ${i} with markdown **formatting** and \`code\`.`,
          messageId: `m-${i}`,
        },
      };
    } else if (kind === 3 || kind === 4) {
      events[i] = {
        type: "timeline.item",
        sessionId: "sess-1",
        item: {
          id: `reason-${i}`,
          type: "reasoning",
          text: `Analyzing step ${i}: inspecting module boundaries and checking edge cases.`,
        },
      };
    } else if (kind === 5) {
      events[i] = {
        type: "timeline.item",
        sessionId: "sess-1",
        item: {
          id: `tc-${i}`,
          type: "tool_call",
          callId: `call-${i}`,
          name: "Read",
          status: "completed",
          error: null,
          detail: {
            type: "read",
            filePath: `/workspace/src/module-${i % 20}.ts`,
            content: "export const ok = true;\n",
            offset: 1,
            limit: 120,
          },
          metadata: { durationMs: 4, cached: false },
        },
      };
    } else if (kind === 6) {
      events[i] = {
        type: "timeline.item",
        sessionId: "sess-1",
        item: {
          id: `tc-sh-${i}`,
          type: "tool_call",
          callId: `call-sh-${i}`,
          name: "Bash",
          status: "completed",
          error: null,
          detail: {
            type: "shell",
            command: "npx vitest run",
            cwd: "/workspace",
            output: "PASS src/server/provider.test.ts",
            exitCode: 0,
          },
        },
      };
    } else if (kind === 7) {
      events[i] = {
        type: "timeline.item",
        sessionId: "sess-1",
        item: {
          id: `tc-search-${i}`,
          type: "tool_call",
          callId: `call-search-${i}`,
          name: "Grep",
          mcp: { server: "ripgrep", tool: "search" },
          status: "completed",
          error: null,
          detail: {
            type: "search",
            query: "parseProviderEvent",
            toolName: "grep",
            filePaths: ["src/server/provider.ts", "src/server/acp-internal/connection.ts"],
            numFiles: 2,
            numMatches: 6,
            durationMs: 11,
            truncated: false,
            mode: "files_with_matches",
          },
        },
      };
    } else if (kind === 8) {
      events[i] = {
        type: "session.usage",
        sessionId: "sess-1",
        turnId: `turn-${i >> 4}`,
        usage: {
          inputTokens: 12000 + i,
          cachedInputTokens: 8000,
          outputTokens: 350 + (i % 100),
          totalCostUsd: 0.0145,
          contextWindowMaxTokens: 200000,
          contextWindowUsedTokens: 12350 + i,
        },
      };
    } else {
      events[i] = {
        type: "session.turn",
        sessionId: "sess-1",
        turnId: `turn-${i >> 4}`,
        state: "completed",
        metrics: [
          { label: "Model", value: "claude-sonnet" },
          { label: "Cache", value: "82%", tone: "ok" },
        ],
      };
    }
  }
  return events;
}

function buildToolPayloads(count: number): Record<string, unknown>[] {
  const payloads: Record<string, unknown>[] = [];
  for (let i = 0; i < count; i += 1) {
    const entries: Array<Record<string, unknown>> = [];
    for (let j = 0; j < 15; j += 1) {
      entries.push({
        path: `/workspace/packages/plugin/src/server/module-${i % 10}/file-${j}.ts`,
        line: j * 12 + 1,
        match: true,
        score: 0.95,
        snippet:
          "export function parseEvent(payload: Record<string, unknown>) { return payload.type; }",
        tags: ["ts", "server", "acp"],
        meta: { index: j, nested: { ok: true, note: null } },
      });
    }
    payloads[i] = {
      tool: "grep",
      requestId: `req-${i}`,
      query: "parseEvent",
      results: entries,
      summary: { total: entries.length, truncated: false, durationMs: 8 },
    };
  }
  return payloads;
}

function benchSync(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i += 1) fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

const mixedEvents = buildMixedEvents(5_000);
const toolPayloads = buildToolPayloads(500);
const payloadBytes = JSON.stringify(toolPayloads[0]).length;

// ---------------------------------------------------------------------------
// Equivalence verification (strict assert.deepEqual)
// ---------------------------------------------------------------------------

for (let i = 0; i < mixedEvents.length; i += 1) {
  const ev = mixedEvents[i];
  assert.deepEqual(parseProviderEvent(ev), baselineParseProviderEvent(ev));
  assert.deepEqual(parseStrictProviderEvent(ev), baselineParseStrictProviderEvent(ev));
}

for (let i = 0; i < toolPayloads.length; i += 1) {
  const payload = toolPayloads[i];
  assert.deepEqual(jsonValue(payload), baselineJsonValue(payload));
  assert.deepEqual(jsonRecord(payload), baselineJsonRecord(payload));
}

// ---------------------------------------------------------------------------
// Paired benchmark runs
// ---------------------------------------------------------------------------

const scenarios: Array<{ label: string; runBase: () => number; runOpt: () => number }> = [
  {
    label: "parseProviderEvent (5,000 mixed/timeline)",
    runBase: () => {
      let count = 0;
      for (let i = 0; i < mixedEvents.length; i += 1) {
        if (baselineParseProviderEvent(mixedEvents[i]) !== null) count += 1;
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < mixedEvents.length; i += 1) {
        if (parseProviderEvent(mixedEvents[i]) !== null) count += 1;
      }
      return count;
    },
  },
  {
    label: "parseStrictProviderEvent / emit (5,000)",
    runBase: () => {
      let count = 0;
      for (let i = 0; i < mixedEvents.length; i += 1) {
        if (baselineParseStrictProviderEvent(mixedEvents[i]).type) count += 1;
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < mixedEvents.length; i += 1) {
        if (parseStrictProviderEvent(mixedEvents[i]).type) count += 1;
      }
      return count;
    },
  },
  {
    label: `jsonValue (500 x ${(payloadBytes / 1024).toFixed(1)} KB payloads)`,
    runBase: () => {
      let count = 0;
      for (let i = 0; i < toolPayloads.length; i += 1) {
        if (baselineJsonValue(toolPayloads[i]) !== null) count += 1;
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < toolPayloads.length; i += 1) {
        if (jsonValue(toolPayloads[i]) !== null) count += 1;
      }
      return count;
    },
  },
  {
    label: `jsonRecord (500 x ${(payloadBytes / 1024).toFixed(1)} KB payloads)`,
    runBase: () => {
      let count = 0;
      for (let i = 0; i < toolPayloads.length; i += 1) {
        if (baselineJsonRecord(toolPayloads[i]).tool === "grep") count += 1;
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < toolPayloads.length; i += 1) {
        if (jsonRecord(toolPayloads[i]).tool === "grep") count += 1;
      }
      return count;
    },
  },
];

console.log("Plugin / ACP Event & JSON Validation Benchmark (median ms)");
console.log("=".repeat(96));

for (const scenario of scenarios) {
  const baseCount = scenario.runBase();
  const optCount = scenario.runOpt();
  assert.equal(optCount, baseCount, `Count mismatch for ${scenario.label}`);

  const baseMs = benchSync(scenario.runBase, 1, 5);
  const optMs = benchSync(scenario.runOpt, 2, 7);
  const speedup = baseMs / optMs;
  console.log(
    `${scenario.label.padEnd(44)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
  );
}
