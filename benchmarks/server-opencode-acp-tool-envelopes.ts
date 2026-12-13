import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import type { ToolCall, ToolCallUpdate } from "@agentclientprotocol/sdk";
import { parseMcpToolName } from "../paseo/packages/protocol/src/mcp-tool-name.ts";
import type { ToolCallTimelineItem } from "../paseo/packages/server/src/server/agent/agent-sdk-types.ts";
import {
  ACPToolNameSchema,
  type ACPToolSnapshot,
  readACPToolName,
  readToolIdentity,
} from "../paseo/packages/server/src/server/agent/providers/acp-agent.ts";
import {
  __openCodeInternals,
  OpencodeToolPartTimelineEnvelopeSchema,
  parseOpenCodeToolPartEnvelope,
} from "../paseo/packages/server/src/server/agent/providers/opencode-agent.ts";
import {
  mapOpencodeToolCall,
  readOpenCodeMcpTool,
} from "../paseo/packages/server/src/server/agent/providers/opencode/tool-call-mapper.ts";

const OPENCODE_COUNT = 10_000;
const ACP_COUNT = 10_000;
const MCP_SERVER_NAMES = ["github", "linear", "test_mcp"] as const;

function buildOpenCodeParts(count: number): unknown[] {
  const parts: unknown[] = [];
  for (let i = 0; i < count; i += 1) {
    const mod = i % 10;
    if (mod === 9) {
      // Branch 3 / malformed mix (5% no id, 5% malformed state)
      if (i % 20 === 9) {
        parts.push({
          type: "tool",
          tool: "grep",
          callID: "   ",
          id: "",
          state: { status: "running", input: { pattern: `pat-${i}` } },
        });
      } else {
        parts.push({
          type: "tool",
          tool: "bash",
          callID: `call-${i}`,
          state: { status: 42 },
        });
      }
      continue;
    }

    if (mod === 7 || mod === 8) {
      // Branch 2: id fallback (callID absent or whitespace)
      parts.push({
        type: "tool",
        tool: mod === 7 ? "read" : "github_list_issues",
        callID: mod === 7 ? undefined : "  ",
        id: `part-${i}`,
        state: {
          status: "completed",
          input: { filePath: `/workspace/src/file-${i}.ts` },
          output: `contents-${i}`,
          metadata: { truncated: false, lines: 42 },
        },
      });
      continue;
    }

    // Branch 1: callID present (dominant hot path)
    parts.push({
      type: "tool",
      tool: mod === 0 ? "github_get_pull_request" : mod % 2 === 0 ? "bash" : "edit",
      callID: `call-${i}`,
      id: `part-${i}`,
      state: {
        status: mod % 3 === 0 ? "completed" : "running",
        input:
          mod % 2 === 0
            ? { command: `git status --short #${i}` }
            : { filePath: `/workspace/src/mod-${i}.ts`, oldString: "a", newString: "b" },
        output: mod % 3 === 0 ? "M src/index.ts\n" : undefined,
        metadata: { exitCode: 0, cwd: "/workspace" },
      },
    });
  }
  return parts;
}

interface AcpFrame {
  update: ToolCall | ToolCallUpdate;
  previous?: ACPToolSnapshot;
}

function buildAcpFrames(count: number): AcpFrame[] {
  const frames: AcpFrame[] = [];
  const snapshots: ACPToolSnapshot[] = [];

  for (let i = 0; i < count; i += 1) {
    const mod = i % 10;
    if (mod === 0) {
      // Initial tool_call with direct `name`
      const toolCallId = `tc-${i}`;
      const name = i % 20 === 0 ? "mcp__github__list_issues" : "bash";
      const update = {
        sessionUpdate: "tool_call",
        toolCallId,
        title: name,
        kind: "execute",
        status: "in_progress",
        name,
      } as unknown as ToolCall;
      frames.push({ update });
      snapshots.push({
        toolCallId,
        name,
        ...(name.startsWith("mcp__") ? { mcp: { server: "github", tool: "list_issues" } } : {}),
        title: name,
        kind: "execute",
        status: "in_progress",
        content: null,
        locations: null,
        rawInput: undefined,
        rawOutput: undefined,
      });
    } else if (mod === 1) {
      // Initial tool_call with legacy `_meta.tool_name`
      const toolCallId = `tc-${i}`;
      const toolName = i % 20 === 1 ? "mcp_test_mcp_echo_ping" : "read_file";
      const update = {
        sessionUpdate: "tool_call",
        toolCallId,
        title: toolName,
        kind: "read",
        status: "in_progress",
        _meta: { tool_name: toolName },
      } as unknown as ToolCall;
      frames.push({ update });
      snapshots.push({
        toolCallId,
        name: toolName,
        ...(toolName.startsWith("mcp_") ? { mcp: { server: "test_mcp", tool: "echo_ping" } } : {}),
        title: toolName,
        kind: "read",
        status: "in_progress",
        content: null,
        locations: null,
        rawInput: undefined,
        rawOutput: undefined,
      });
    } else {
      // 80% streaming tool_call_update frames omitting tool name (previous snapshot carries identity)
      const previous = snapshots[snapshots.length - 1];
      const update: ToolCallUpdate = {
        sessionUpdate: "tool_call_update",
        toolCallId: previous?.toolCallId ?? `tc-${i}`,
        status: mod === 9 ? "completed" : "in_progress",
        title: previous?.title ?? "bash",
      };
      frames.push({ update, previous });
    }
  }

  return frames;
}

function baselineMapOpenCodeToolPart(
  part: unknown,
  mcpServerNames: readonly string[],
): ToolCallTimelineItem | null {
  const parsed = OpencodeToolPartTimelineEnvelopeSchema.safeParse(part);
  if (!parsed.success) {
    return null;
  }
  const mcp = readOpenCodeMcpTool(parsed.data.toolName, mcpServerNames);
  return mapOpencodeToolCall({ ...parsed.data, mcp });
}

function baselineReadToolIdentity({
  update,
  previous,
  mcpServerNames,
}: {
  update: ToolCall | ToolCallUpdate;
  previous?: ACPToolSnapshot;
  mcpServerNames: readonly string[];
}): Pick<ACPToolSnapshot, "name" | "mcp"> {
  const name = ACPToolNameSchema.safeParse(update).data ?? previous?.name;
  const mcp = (name ? parseMcpToolName(name, mcpServerNames) : undefined) ?? previous?.mcp;
  return { ...(name ? { name } : {}), ...(mcp ? { mcp } : {}) };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function benchPaired(
  label: string,
  runBase: () => number,
  runOpt: () => number,
  warmup = 3,
  runs = 9,
): void {
  for (let i = 0; i < warmup; i += 1) {
    runBase();
    runOpt();
  }
  const baseTimes: number[] = [];
  const optTimes: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    if (i % 2 === 0) {
      const t0 = performance.now();
      runBase();
      baseTimes.push(performance.now() - t0);

      const t1 = performance.now();
      runOpt();
      optTimes.push(performance.now() - t1);
    } else {
      const t1 = performance.now();
      runOpt();
      optTimes.push(performance.now() - t1);

      const t0 = performance.now();
      runBase();
      baseTimes.push(performance.now() - t0);
    }
  }
  const baseMs = median(baseTimes);
  const optMs = median(optTimes);
  const speedup = baseMs / optMs;
  console.log(
    `${label.padEnd(50)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
  );
}

function main(): void {
  const openCodeParts = buildOpenCodeParts(OPENCODE_COUNT);
  const acpFrames = buildAcpFrames(ACP_COUNT);

  // 1. Assert exact equivalence for OpenCode envelope parsing and full tool-part mapping.
  const baseOpenCodeEnvelopes = openCodeParts.map((part) => {
    const parsed = OpencodeToolPartTimelineEnvelopeSchema.safeParse(part);
    return parsed.success ? parsed.data : null;
  });
  const optOpenCodeEnvelopes = openCodeParts.map((part) => parseOpenCodeToolPartEnvelope(part));
  assert.deepEqual(
    optOpenCodeEnvelopes,
    baseOpenCodeEnvelopes,
    "OpenCode envelope extraction mismatch",
  );

  const baseOpenCodeItems = openCodeParts.map((part) =>
    baselineMapOpenCodeToolPart(part, MCP_SERVER_NAMES),
  );
  const optOpenCodeItems = openCodeParts.map((part) =>
    __openCodeInternals.mapOpenCodeToolPart(part, MCP_SERVER_NAMES),
  );
  assert.deepEqual(optOpenCodeItems, baseOpenCodeItems, "OpenCode mapOpenCodeToolPart mismatch");

  // 2. Assert exact equivalence for ACP tool name extraction and readToolIdentity.
  const baseAcpNames = acpFrames.map((frame) => ACPToolNameSchema.safeParse(frame.update).data);
  const optAcpNames = acpFrames.map((frame) => readACPToolName(frame.update));
  assert.deepEqual(optAcpNames, baseAcpNames, "ACP tool name extraction mismatch");

  const baseAcpIdentities = acpFrames.map((frame) =>
    baselineReadToolIdentity({
      update: frame.update,
      previous: frame.previous,
      mcpServerNames: MCP_SERVER_NAMES,
    }),
  );
  const optAcpIdentities = acpFrames.map((frame) =>
    readToolIdentity({
      update: frame.update,
      previous: frame.previous,
      mcpServerNames: MCP_SERVER_NAMES,
    }),
  );
  assert.deepEqual(optAcpIdentities, baseAcpIdentities, "ACP readToolIdentity mismatch");

  console.log("OpenCode & ACP Tool Envelope Benchmark (paired interleaved median ms)");
  console.log("=".repeat(96));

  benchPaired(
    `OpenCode envelope parse (${OPENCODE_COUNT.toLocaleString()} parts)`,
    () => {
      let valid = 0;
      for (let i = 0; i < openCodeParts.length; i += 1) {
        if (OpencodeToolPartTimelineEnvelopeSchema.safeParse(openCodeParts[i]).success) {
          valid += 1;
        }
      }
      return valid;
    },
    () => {
      let valid = 0;
      for (let i = 0; i < openCodeParts.length; i += 1) {
        if (parseOpenCodeToolPartEnvelope(openCodeParts[i]) !== null) {
          valid += 1;
        }
      }
      return valid;
    },
  );

  benchPaired(
    `OpenCode mapOpenCodeToolPart (${OPENCODE_COUNT.toLocaleString()} parts)`,
    () => {
      let mapped = 0;
      for (let i = 0; i < openCodeParts.length; i += 1) {
        if (baselineMapOpenCodeToolPart(openCodeParts[i], MCP_SERVER_NAMES) !== null) {
          mapped += 1;
        }
      }
      return mapped;
    },
    () => {
      let mapped = 0;
      for (let i = 0; i < openCodeParts.length; i += 1) {
        if (__openCodeInternals.mapOpenCodeToolPart(openCodeParts[i], MCP_SERVER_NAMES) !== null) {
          mapped += 1;
        }
      }
      return mapped;
    },
  );

  benchPaired(
    `ACP tool name extract (${ACP_COUNT.toLocaleString()} frames)`,
    () => {
      let named = 0;
      for (let i = 0; i < acpFrames.length; i += 1) {
        if (ACPToolNameSchema.safeParse(acpFrames[i]!.update).data !== undefined) {
          named += 1;
        }
      }
      return named;
    },
    () => {
      let named = 0;
      for (let i = 0; i < acpFrames.length; i += 1) {
        if (readACPToolName(acpFrames[i]!.update) !== undefined) {
          named += 1;
        }
      }
      return named;
    },
  );

  benchPaired(
    `ACP readToolIdentity (${ACP_COUNT.toLocaleString()} frames)`,
    () => {
      let named = 0;
      for (let i = 0; i < acpFrames.length; i += 1) {
        const frame = acpFrames[i]!;
        if (
          baselineReadToolIdentity({
            update: frame.update,
            previous: frame.previous,
            mcpServerNames: MCP_SERVER_NAMES,
          }).name !== undefined
        ) {
          named += 1;
        }
      }
      return named;
    },
    () => {
      let named = 0;
      for (let i = 0; i < acpFrames.length; i += 1) {
        const frame = acpFrames[i]!;
        if (
          readToolIdentity({
            update: frame.update,
            previous: frame.previous,
            mcpServerNames: MCP_SERVER_NAMES,
          }).name !== undefined
        ) {
          named += 1;
        }
      }
      return named;
    },
  );
}

main();
