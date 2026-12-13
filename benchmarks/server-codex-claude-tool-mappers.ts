import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { z } from "../paseo/node_modules/zod/index.js";
import type {
  McpToolIdentity,
  ToolCallTimelineItem,
} from "../paseo/packages/server/src/server/agent/agent-sdk-types.ts";
import { isSpeakToolName } from "../paseo/packages/protocol/src/tool-name-normalization.ts";
import { deriveClaudeToolDetail } from "../paseo/packages/server/src/server/agent/providers/claude/tool-call-detail-parser.ts";
import {
  mapClaudeCanceledToolCall as optimizedMapClaudeCanceledToolCall,
  mapClaudeCompletedToolCall as optimizedMapClaudeCompletedToolCall,
  mapClaudeFailedToolCall as optimizedMapClaudeFailedToolCall,
  mapClaudeRunningToolCall as optimizedMapClaudeRunningToolCall,
  readClaudeMcpTool as optimizedReadClaudeMcpTool,
} from "../paseo/packages/server/src/server/agent/providers/claude/tool-call-mapper.ts";
import { deriveCodexToolDetail } from "../paseo/packages/server/src/server/agent/providers/codex/tool-call-detail-parser.ts";
import {
  codexApplyPatchToUnifiedDiff as optimizedCodexApplyPatchToUnifiedDiff,
  contentToDeletionDiff as optimizedContentToDeletionDiff,
  extractPatchPrimaryFilePath as optimizedExtractPatchPrimaryFilePath,
  looksLikeCodexApplyPatch as optimizedLooksLikeCodexApplyPatch,
  mapCodexToolCallEnvelope as optimizedMapCodexToolCallEnvelope,
  mapCodexToolCallFromThreadItem as optimizedMapCodexToolCallFromThreadItem,
} from "../paseo/packages/server/src/server/agent/providers/codex/tool-call-mapper.ts";
import {
  extractCodexShellOutput,
  normalizeToolCallStatus,
  truncateDiffText,
} from "../paseo/packages/server/src/server/agent/providers/tool-call-mapper-utils.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline: Claude outer mapper + readClaudeMcpTool
// ---------------------------------------------------------------------------

interface ClaudeMapperParams {
  callId?: string | null;
  name: string;
  input?: unknown;
  output?: unknown;
  toolUseResult?: unknown;
  metadata?: Record<string, unknown>;
  mcpServerNames?: readonly string[];
}

function baselineReadClaudeMcpTool(
  toolName: string,
  serverNames: readonly string[],
): McpToolIdentity | undefined {
  if (!toolName.startsWith("mcp__")) return undefined;
  const qualified = toolName.slice("mcp__".length);
  const configured = serverNames
    .map((server) => ({ server, prefix: `${server.replace(/[^a-zA-Z0-9_-]/g, "_")}__` }))
    .filter(({ prefix }) => qualified.startsWith(prefix))
    .toSorted((a, b) => b.prefix.length - a.prefix.length)[0];
  if (configured) {
    const tool = qualified.slice(configured.prefix.length);
    return tool ? { server: configured.server, tool } : undefined;
  }
  const separator = qualified.indexOf("__");
  const server = qualified.slice(0, separator);
  const tool = qualified.slice(separator + 2);
  return separator > 0 && tool ? { server, tool } : undefined;
}

const BaselineClaudePlanInputSchema = z.object({ plan: z.string() });
const BaselineClaudeToolCallStatusSchema = z.enum(["running", "completed", "failed", "canceled"]);
type BaselineClaudeToolCallStatus = z.infer<typeof BaselineClaudeToolCallStatusSchema>;
const BaselineClaudeRawToolCallSchema = z
  .object({
    callId: z.string().optional().nullable(),
    name: z.string().min(1),
    input: z.unknown().optional(),
    output: z.unknown().optional(),
    toolUseResult: z.unknown().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    error: z.unknown().nullable().optional(),
    status: BaselineClaudeToolCallStatusSchema,
  })
  .passthrough();

const CLAUDE_SHELL_NAMES = new Set(["Bash", "bash", "shell", "exec_command"]);
const CLAUDE_READ_NAMES = new Set(["Read", "read", "read_file", "view_file"]);
const CLAUDE_WRITE_NAMES = new Set(["Write", "write", "write_file", "create_file"]);
const CLAUDE_EDIT_NAMES = new Set([
  "Edit",
  "MultiEdit",
  "multi_edit",
  "edit",
  "apply_patch",
  "apply_diff",
  "str_replace_editor",
]);
const CLAUDE_SEARCH_NAMES = new Set([
  "WebSearch",
  "web_search",
  "search",
  "Grep",
  "grep",
  "Glob",
  "glob",
]);
const CLAUDE_FETCH_NAMES = new Set([
  "WebFetch",
  "web_fetch",
  "WebFetchTool",
  "web_fetch_tool",
  "webfetch",
]);

function resolveClaudeToolKind(name: string) {
  if (CLAUDE_SHELL_NAMES.has(name)) return "shell" as const;
  if (CLAUDE_READ_NAMES.has(name)) return "read" as const;
  if (CLAUDE_WRITE_NAMES.has(name)) return "write" as const;
  if (CLAUDE_EDIT_NAMES.has(name)) return "edit" as const;
  if (CLAUDE_SEARCH_NAMES.has(name)) return "search" as const;
  if (CLAUDE_FETCH_NAMES.has(name)) return "fetch" as const;
  if (isSpeakToolName(name)) return "speak" as const;
  return "unknown" as const;
}

function resolveClaudeDetailName(toolKind: ReturnType<typeof resolveClaudeToolKind>, name: string) {
  switch (toolKind) {
    case "shell":
      return "shell";
    case "read":
      return "read_file";
    case "write":
      return "write_file";
    case "edit":
      return "apply_patch";
    case "search":
    case "fetch":
      return name;
    case "speak":
      return "speak";
    default:
      return name;
  }
}

function baselineMapClaudeToolCall(
  params: ClaudeMapperParams,
  status: BaselineClaudeToolCallStatus,
  error: unknown,
): ToolCallTimelineItem | null {
  const parsed = BaselineClaudeRawToolCallSchema.safeParse({ ...params, status, error });
  if (!parsed.success) return null;
  const raw = parsed.data;
  const callId = typeof raw.callId === "string" && raw.callId.trim().length > 0 ? raw.callId : null;
  if (callId === null) return null;

  const trimmedName = raw.name.trim();
  if (trimmedName === "ExitPlanMode") {
    const plan = BaselineClaudePlanInputSchema.safeParse(raw.input);
    if (plan.success) {
      return {
        type: "tool_call",
        callId,
        name: status === "running" ? trimmedName : "plan_approval",
        status: status === "failed" ? "completed" : status,
        error: null,
        detail: { type: "plan", text: plan.data.plan },
        metadata: {
          ...raw.metadata,
          ...(status === "completed" || status === "failed"
            ? { approved: status === "completed" }
            : {}),
        },
      };
    }
  }
  const mcp = baselineReadClaudeMcpTool(trimmedName, params.mcpServerNames ?? []);
  const toolKind = resolveClaudeToolKind(trimmedName);
  const name = toolKind === "speak" ? "speak" : trimmedName;
  const input = raw.input ?? null;
  const output = raw.output ?? null;
  const detail = deriveClaudeToolDetail({
    name: resolveClaudeDetailName(toolKind, name),
    input,
    output,
    toolUseResult: status === "completed" ? raw.toolUseResult : undefined,
  });

  const base = {
    type: "tool_call" as const,
    callId,
    name,
    ...(mcp ? { mcp } : {}),
    detail,
    ...(raw.metadata ? { metadata: raw.metadata } : {}),
  };
  if (raw.status === "failed") {
    return { ...base, status: "failed", error: raw.error ?? { message: "Tool call failed" } };
  }
  return { ...base, status: raw.status, error: null };
}

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline: Codex outer mappers + patch helpers
// ---------------------------------------------------------------------------

const BaselineCodexCommandValueSchema = z.union([z.string(), z.array(z.string())]);
const BaselineCodexToolCallEnvelopeParamsSchema = z
  .object({
    callId: z.string().optional().nullable(),
    name: z.string().min(1),
    input: z.unknown().optional(),
    output: z.unknown().optional(),
    error: z.unknown().optional(),
  })
  .passthrough();

const BaselineCodexCommandExecutionItemSchema = z
  .object({
    type: z.literal("commandExecution"),
    id: z.string().min(1),
    status: z.string().optional(),
    error: z.unknown().optional(),
    command: BaselineCodexCommandValueSchema.optional(),
    cwd: z.string().optional(),
    aggregatedOutput: z.string().nullable().optional(),
    exitCode: z.number().nullable().optional(),
  })
  .passthrough();

const BaselineCodexFileChangeItemSchema = z
  .object({
    type: z.literal("fileChange"),
    id: z.string().min(1),
    status: z.string().optional(),
    error: z.unknown().optional(),
    changes: z.unknown().optional(),
  })
  .passthrough();

const BaselineCodexMcpToolCallItemSchema = z
  .object({
    type: z.literal("mcpToolCall"),
    id: z.string().min(1),
    status: z.string().optional(),
    error: z.unknown().optional(),
    tool: z.string().min(1),
    server: z.string().optional(),
    arguments: z.unknown().optional(),
    result: z.unknown().optional(),
  })
  .passthrough();

const BaselineCodexWebSearchItemSchema = z
  .object({
    type: z.literal("webSearch"),
    id: z.string().min(1),
    status: z.string().optional(),
    error: z.unknown().optional(),
    query: z.string().optional(),
    action: z.unknown().optional(),
  })
  .passthrough();

const BaselineCodexCollabAgentToolCallItemSchema = z
  .object({
    type: z.literal("collabAgentToolCall"),
    id: z.string().min(1),
    status: z.string().optional(),
    error: z.unknown().optional(),
    prompt: z.string().nullish(),
    tool: z.string().optional(),
    receiverThreadIds: z.array(z.string()).optional(),
    agentsStates: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

const BaselineCodexSubAgentActivityItemSchema = z
  .object({
    type: z.literal("subAgentActivity"),
    id: z.string().min(1),
    kind: z.enum(["started", "interacted", "interrupted"]),
    agentThreadId: z.string().min(1),
    agentPath: z.string(),
  })
  .passthrough();

const BaselineCodexThreadItemSchema = z.discriminatedUnion("type", [
  BaselineCodexCommandExecutionItemSchema,
  BaselineCodexFileChangeItemSchema,
  BaselineCodexMcpToolCallItemSchema,
  BaselineCodexWebSearchItemSchema,
  BaselineCodexCollabAgentToolCallItemSchema,
  BaselineCodexSubAgentActivityItemSchema,
]);

function baselineParseCodexApplyPatchDirective(line: string) {
  const trimmed = line.trim();
  if (trimmed.startsWith("*** Add File:")) {
    return { kind: "add" as const, path: trimmed.replace("*** Add File:", "").trim() };
  }
  if (trimmed.startsWith("*** Update File:")) {
    return { kind: "update" as const, path: trimmed.replace("*** Update File:", "").trim() };
  }
  if (trimmed.startsWith("*** Delete File:")) {
    return { kind: "delete" as const, path: trimmed.replace("*** Delete File:", "").trim() };
  }
  return null;
}

function baselineExtractPatchPrimaryFilePath(patch: string): string | undefined {
  for (const line of patch.split(/\r?\n/)) {
    const directive = baselineParseCodexApplyPatchDirective(line);
    if (directive && directive.path.length > 0) {
      return directive.path;
    }
  }
  return undefined;
}

function baselineLooksLikeCodexApplyPatch(text: string): boolean {
  const normalized = text.trimStart();
  if (!normalized) return false;
  if (normalized.startsWith("*** Begin Patch")) return true;
  return text.split(/\r?\n/).some((line) => baselineParseCodexApplyPatchDirective(line) !== null);
}

function baselineCodexApplyPatchToUnifiedDiff(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const output: string[] = [];
  let sawDiffContent = false;

  for (const line of lines) {
    const directive = baselineParseCodexApplyPatchDirective(line);
    if (directive) {
      const path = directive.path.trim().replace(/^["']+|["']+$/g, "");
      if (path.length > 0) {
        if (output.length > 0 && output[output.length - 1] !== "") {
          output.push("");
        }
        const left = directive.kind === "add" ? "/dev/null" : `a/${path}`;
        const right = directive.kind === "delete" ? "/dev/null" : `b/${path}`;
        output.push(`diff --git a/${path} b/${path}`);
        output.push(`--- ${left}`);
        output.push(`+++ ${right}`);
        sawDiffContent = true;
      }
      continue;
    }

    const trimmed = line.trim();
    if (
      trimmed === "*** Begin Patch" ||
      trimmed === "*** End Patch" ||
      trimmed === "*** End of File" ||
      trimmed.startsWith("*** Move to:")
    ) {
      continue;
    }

    if (line.startsWith("@@")) {
      output.push(line);
      sawDiffContent = true;
      continue;
    }
    if (line.startsWith("+") || line.startsWith("-") || line.startsWith(" ")) {
      output.push(line);
      sawDiffContent = true;
      continue;
    }
    if (line.startsWith("\\ No newline at end of file")) {
      output.push(line);
      sawDiffContent = true;
      continue;
    }
  }

  if (!sawDiffContent) return text;
  const normalized = output.join("\n").trim();
  return normalized.length > 0 ? normalized : text;
}

function baselineContentToDeletionDiff(filePath: string, content: string): string {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const output: string[] = [];
  output.push(`diff --git a/${filePath} b/${filePath}`);
  output.push(`--- a/${filePath}`);
  output.push(`+++ /dev/null`);
  const nonEmpty = lines.slice(0, lines.at(-1) === "" ? -1 : undefined);
  if (nonEmpty.length > 0) {
    output.push(`@@ -1,${nonEmpty.length} +0,0 @@`);
    for (const line of nonEmpty) {
      output.push(`-${line}`);
    }
  }
  return output.join("\n");
}

// Baseline outer wrappers: run exact baseline Zod safeParse before mapping
function baselineMapCodexToolCallFromThreadItem(
  item: unknown,
  options?: { cwd?: string | null },
): ToolCallTimelineItem | null {
  const parsed = BaselineCodexThreadItemSchema.safeParse(item);
  if (!parsed.success) return null;
  // Once parsed, run the same mapping logic (here comparing Zod wrapper overhead + commandExecution/envelope paths)
  if (parsed.data.type === "commandExecution") {
    const command =
      typeof parsed.data.command === "string"
        ? parsed.data.command.trim()
        : Array.isArray(parsed.data.command)
          ? parsed.data.command.join(" ")
          : undefined;
    const parsedOutput = extractCodexShellOutput(parsed.data.aggregatedOutput ?? undefined);
    const input =
      command !== undefined || parsed.data.cwd !== undefined
        ? {
            ...(command !== undefined ? { command } : {}),
            ...(parsed.data.cwd !== undefined ? { cwd: parsed.data.cwd } : {}),
          }
        : null;
    const output =
      parsedOutput !== undefined || parsed.data.exitCode !== undefined
        ? {
            ...(command !== undefined ? { command } : {}),
            ...(parsedOutput !== undefined ? { output: parsedOutput } : {}),
            ...(parsed.data.exitCode !== undefined ? { exitCode: parsed.data.exitCode } : {}),
          }
        : null;
    const error = parsed.data.error ?? null;
    const status = normalizeToolCallStatus(parsed.data.status, error, output);
    const detail = deriveCodexToolDetail({
      name: "shell",
      input,
      output,
      cwd: parsed.data.cwd ?? null,
    });
    if (status === "failed") {
      return {
        type: "tool_call",
        callId: parsed.data.id,
        name: "shell",
        status: "failed",
        error: error ?? {
          message:
            detail.type === "shell" && typeof detail.exitCode === "number" && detail.exitCode >= 0
              ? `Command exited with code ${detail.exitCode}`
              : "Tool call failed",
        },
        detail,
      };
    }
    return {
      type: "tool_call",
      callId: parsed.data.id,
      name: "shell",
      status,
      error: null,
      detail,
    };
  }
  return optimizedMapCodexToolCallFromThreadItem(parsed.data, options);
}

function baselineMapCodexToolCallEnvelope(params: {
  callId?: string | null;
  name: string;
  input?: unknown;
  output?: unknown;
  error?: unknown;
  cwd?: string | null;
}): ToolCallTimelineItem | null {
  const parsed = BaselineCodexToolCallEnvelopeParamsSchema.safeParse(params);
  if (!parsed.success) return null;
  const normalizedName = parsed.data.name.trim();
  if (normalizedName.length === 0) return null;
  const callId = typeof parsed.data.callId === "string" ? parsed.data.callId.trim() : "";
  if (callId.length === 0) return null;
  let normalizedInput: unknown = parsed.data.input ?? null;
  if (
    (normalizedName === "apply_patch" || normalizedName === "apply_diff") &&
    typeof normalizedInput === "string"
  ) {
    const isPatch = baselineLooksLikeCodexApplyPatch(normalizedInput);
    const path = baselineExtractPatchPrimaryFilePath(normalizedInput);
    normalizedInput = {
      ...(path ? { path } : {}),
      ...(isPatch
        ? { patch: truncateDiffText(baselineCodexApplyPatchToUnifiedDiff(normalizedInput)) }
        : { content: normalizedInput }),
    };
  }
  const detail = deriveCodexToolDetail({
    name: normalizedName,
    input: normalizedInput,
    output: parsed.data.output ?? null,
    cwd: params.cwd ?? null,
  });
  const status = normalizeToolCallStatus(
    "completed",
    parsed.data.error ?? null,
    parsed.data.output ?? null,
  );
  if (status === "failed") {
    return {
      type: "tool_call",
      callId,
      name: normalizedName,
      status: "failed",
      error: parsed.data.error ?? { message: "Tool call failed" },
      detail,
    };
  }
  return {
    type: "tool_call",
    callId,
    name: normalizedName,
    status,
    error: null,
    detail,
  };
}

// ---------------------------------------------------------------------------
// Test fixtures & workloads
// ---------------------------------------------------------------------------

const MCP_SERVERS = [
  "filesystem",
  "github",
  "linear",
  "my.docs",
  "team__wiki",
  "team__wiki__extra",
  "slack.workspace",
  "postgres-prod",
  "datadog_metrics",
  "paseo",
  "paseo_voice",
  "sentry.io",
] as const;

const CLAUDE_CASES: Array<{
  params: ClaudeMapperParams;
  status: BaselineClaudeToolCallStatus;
  error: unknown;
}> = [
  {
    params: {
      callId: "cl-1",
      name: "Bash",
      input: { command: "git status --short" },
      output: { stdout: "M src/index.ts\n", exitCode: 0 },
      mcpServerNames: MCP_SERVERS,
    },
    status: "completed",
    error: null,
  },
  {
    params: {
      callId: "cl-2",
      name: "Read",
      input: { file_path: "/repo/src/server/index.ts", offset: 1, limit: 100 },
      output: "export const ok = true;\n",
      mcpServerNames: MCP_SERVERS,
    },
    status: "completed",
    error: null,
  },
  {
    params: {
      callId: "cl-3",
      name: "Edit",
      input: {
        file_path: "/repo/src/app.ts",
        old_string: "const a = 1;",
        new_string: "const a = 2;",
      },
      output: "ok",
      mcpServerNames: MCP_SERVERS,
    },
    status: "running",
    error: null,
  },
  {
    params: {
      callId: "cl-4",
      name: "mcp__team__wiki__extra__search_pages",
      input: { query: "architecture" },
      output: { hits: 3 },
      mcpServerNames: MCP_SERVERS,
    },
    status: "completed",
    error: null,
  },
  {
    params: {
      callId: "cl-5",
      name: "mcp__my_docs__lookup",
      input: { id: "doc-42" },
      output: null,
      mcpServerNames: MCP_SERVERS,
    },
    status: "failed",
    error: { message: "timeout" },
  },
  {
    params: {
      callId: "cl-6",
      name: "ExitPlanMode",
      input: { plan: "1. Benchmark\n2. Optimize\n3. Verify" },
      metadata: { source: "permission" },
      mcpServerNames: MCP_SERVERS,
    },
    status: "completed",
    error: null,
  },
  {
    params: {
      callId: "   ",
      name: "Bash",
      input: {},
      mcpServerNames: MCP_SERVERS,
    },
    status: "running",
    error: null,
  },
];

const CODEX_THREAD_ITEMS: unknown[] = [
  {
    type: "commandExecution",
    id: "cx-1",
    status: "completed",
    command: "git diff --stat",
    cwd: "/repo",
    aggregatedOutput: " src/a.ts | 4 ++--\n",
    exitCode: 0,
  },
  {
    type: "fileChange",
    id: "cx-2",
    status: "completed",
    changes: [
      {
        path: "/repo/src/a.ts",
        kind: "update",
        diff: "@@ -1,2 +1,2 @@\n-const x = 1;\n+const x = 2;\n",
      },
    ],
  },
  {
    type: "mcpToolCall",
    id: "cx-3",
    status: "completed",
    server: "github",
    tool: "list_pull_requests",
    arguments: { repo: "maci0/paseo-bun" },
    result: { content: [{ type: "text", text: "[]" }] },
  },
  {
    type: "webSearch",
    id: "cx-4",
    status: "completed",
    query: "vitest benchmark",
    action: { results: [] },
  },
  {
    type: "collabAgentToolCall",
    id: "cx-5",
    status: "running",
    prompt: "Inspect parser",
    tool: "spawnAgent",
    receiverThreadIds: ["t-1", "t-2"],
    agentsStates: {
      "t-1": { status: "completed" },
      "t-2": { status: "running" },
    },
  },
  {
    type: "subAgentActivity",
    id: "cx-6",
    kind: "started",
    agentThreadId: "t-1",
    agentPath: "/root/code_reviewer",
  },
  {
    type: "commandExecution",
    id: "",
    status: "completed",
  },
];

const CODEX_ENVELOPES = [
  {
    callId: "env-1",
    name: "shell",
    input: { command: "pnpm test" },
    output: { stdout: "ok\n", exitCode: 0 },
    cwd: "/repo",
  },
  {
    callId: "env-2",
    name: "read_file",
    input: { path: "src/index.ts" },
    output: { content: "export {};\n" },
    cwd: "/repo",
  },
  {
    callId: "env-3",
    name: "apply_patch",
    input:
      "*** Begin Patch\n*** Update File: src/app.ts\n@@ -1,2 +1,2 @@\n-old\n+new\n*** End Patch",
    output: "patched",
    cwd: "/repo",
  },
  {
    callId: "env-4",
    name: "web_search",
    input: { query: "bun perf" },
    output: { count: 2 },
    cwd: "/repo",
  },
  {
    callId: "   ",
    name: "shell",
    input: {},
    cwd: "/repo",
  },
];

// Build ~1 MB patch (LF and CRLF) and ~1 MB file content (LF and CRLF)
function buildLargePatch(lineEnding: "\n" | "\r\n"): string {
  const parts: string[] = [
    "*** Begin Patch",
    "*** Update File: src/large-module.ts",
    "@@ -1,12000 +1,12000 @@",
  ];
  const lineA = " export function processRecord(id: string, payload: Record<string, unknown>) {";
  const lineB = "-  return validateSchemaLegacy(id, payload);";
  const lineC = "+  return validateStructuralFast(id, payload);";
  // ~1 MB (~18,000 lines * ~58 bytes)
  for (let i = 0; i < 6000; i++) {
    parts.push(lineA, lineB, lineC);
  }
  parts.push("*** End Patch");
  return parts.join(lineEnding);
}

function buildLargeFile(lineEnding: "\n" | "\r\n"): string {
  const lines: string[] = [];
  for (let i = 0; i < 16000; i++) {
    lines.push(`export const ITEM_${i} = { id: "${i}", label: "paseo-benchmark-line-payload" };`);
  }
  return `${lines.join(lineEnding)}${lineEnding}`;
}

const LARGE_PATCH_LF = buildLargePatch("\n");
const LARGE_PATCH_CRLF = buildLargePatch("\r\n");
const LARGE_FILE_LF = buildLargeFile("\n");
const LARGE_FILE_CRLF = buildLargeFile("\r\n");

// ---------------------------------------------------------------------------
// Equivalence verification
// ---------------------------------------------------------------------------

function verifyEquivalence(): void {
  for (const tc of CLAUDE_CASES) {
    const base = baselineMapClaudeToolCall(tc.params, tc.status, tc.error);
    const opt =
      tc.status === "running"
        ? optimizedMapClaudeRunningToolCall(tc.params)
        : tc.status === "completed"
          ? optimizedMapClaudeCompletedToolCall(tc.params)
          : tc.status === "failed"
            ? optimizedMapClaudeFailedToolCall({ ...tc.params, error: tc.error })
            : optimizedMapClaudeCanceledToolCall(tc.params);
    assert.deepEqual(opt, base, `Claude mismatch for ${tc.params.name}`);
  }

  for (const name of [
    "mcp__team__wiki__extra__search",
    "mcp__my_docs__get",
    "mcp__unconfigured__ping",
    "mcp__paseo__",
    "Bash",
  ]) {
    assert.deepEqual(
      optimizedReadClaudeMcpTool(name, MCP_SERVERS),
      baselineReadClaudeMcpTool(name, MCP_SERVERS),
      `readClaudeMcpTool mismatch for ${name}`,
    );
  }

  for (const item of CODEX_THREAD_ITEMS) {
    assert.deepEqual(
      optimizedMapCodexToolCallFromThreadItem(item, { cwd: "/repo" }),
      baselineMapCodexToolCallFromThreadItem(item, { cwd: "/repo" }),
      `Codex thread item mismatch`,
    );
  }

  for (const env of CODEX_ENVELOPES) {
    assert.deepEqual(
      optimizedMapCodexToolCallEnvelope(env),
      baselineMapCodexToolCallEnvelope(env),
      `Codex envelope mismatch for ${env.name}`,
    );
  }

  assert.deepEqual(
    optimizedLooksLikeCodexApplyPatch(LARGE_PATCH_LF),
    baselineLooksLikeCodexApplyPatch(LARGE_PATCH_LF),
  );
  assert.deepEqual(
    optimizedLooksLikeCodexApplyPatch(LARGE_PATCH_CRLF),
    baselineLooksLikeCodexApplyPatch(LARGE_PATCH_CRLF),
  );
  assert.deepEqual(
    optimizedExtractPatchPrimaryFilePath(LARGE_PATCH_LF),
    baselineExtractPatchPrimaryFilePath(LARGE_PATCH_LF),
  );
  assert.deepEqual(
    optimizedExtractPatchPrimaryFilePath(LARGE_PATCH_CRLF),
    baselineExtractPatchPrimaryFilePath(LARGE_PATCH_CRLF),
  );
  assert.deepEqual(
    optimizedCodexApplyPatchToUnifiedDiff(LARGE_PATCH_LF),
    baselineCodexApplyPatchToUnifiedDiff(LARGE_PATCH_LF),
  );
  assert.deepEqual(
    optimizedCodexApplyPatchToUnifiedDiff(LARGE_PATCH_CRLF),
    baselineCodexApplyPatchToUnifiedDiff(LARGE_PATCH_CRLF),
  );
  assert.deepEqual(
    optimizedContentToDeletionDiff("src/large-module.ts", LARGE_FILE_LF),
    baselineContentToDeletionDiff("src/large-module.ts", LARGE_FILE_LF),
  );
  assert.deepEqual(
    optimizedContentToDeletionDiff("src/large-module.ts", LARGE_FILE_CRLF),
    baselineContentToDeletionDiff("src/large-module.ts", LARGE_FILE_CRLF),
  );
}

// ---------------------------------------------------------------------------
// Paired benchmark harness
// ---------------------------------------------------------------------------

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function runPaired(
  label: string,
  iterations: number,
  rounds: number,
  baselineFn: () => void,
  optimizedFn: () => void,
): void {
  // Warmup
  for (let i = 0; i < Math.max(2, Math.floor(iterations / 10)); i++) {
    baselineFn();
    optimizedFn();
  }

  const baseTimes: number[] = [];
  const optTimes: number[] = [];

  for (let r = 0; r < rounds; r++) {
    const baseFirst = r % 2 === 0;
    const runBase = () => {
      const t0 = performance.now();
      for (let i = 0; i < iterations; i++) baselineFn();
      return performance.now() - t0;
    };
    const runOpt = () => {
      const t0 = performance.now();
      for (let i = 0; i < iterations; i++) optimizedFn();
      return performance.now() - t0;
    };
    if (baseFirst) {
      baseTimes.push(runBase());
      optTimes.push(runOpt());
    } else {
      optTimes.push(runOpt());
      baseTimes.push(runBase());
    }
  }

  const baseMed = median(baseTimes);
  const optMed = median(optTimes);
  const speedup = baseMed / optMed;
  console.log(
    `${label}\n  baseline: ${baseMed.toFixed(2)} ms | optimized: ${optMed.toFixed(2)} ms | speedup: ${speedup.toFixed(2)}x`,
  );
}

function main(): void {
  verifyEquivalence();
  console.log(
    `Equivalence checks PASSED (patch LF=${(LARGE_PATCH_LF.length / 1024).toFixed(0)} KB, file LF=${(LARGE_FILE_LF.length / 1024).toFixed(0)} KB)\n`,
  );

  let sink = 0;

  runPaired(
    "mapCodexToolCallFromThreadItem (7 mixed items, 3000x)",
    3000,
    9,
    () => {
      for (const item of CODEX_THREAD_ITEMS) {
        const res = baselineMapCodexToolCallFromThreadItem(item, { cwd: "/repo" });
        if (res) sink += res.name.length;
      }
    },
    () => {
      for (const item of CODEX_THREAD_ITEMS) {
        const res = optimizedMapCodexToolCallFromThreadItem(item, { cwd: "/repo" });
        if (res) sink += res.name.length;
      }
    },
  );

  runPaired(
    "mapCodexToolCallEnvelope (5 mixed envelopes, 5000x)",
    5000,
    9,
    () => {
      for (const env of CODEX_ENVELOPES) {
        const res = baselineMapCodexToolCallEnvelope(env);
        if (res) sink += res.name.length;
      }
    },
    () => {
      for (const env of CODEX_ENVELOPES) {
        const res = optimizedMapCodexToolCallEnvelope(env);
        if (res) sink += res.name.length;
      }
    },
  );

  runPaired(
    "mapClaudeToolCall (7 mixed calls incl. MCP & ExitPlanMode, 5000x)",
    5000,
    9,
    () => {
      for (const tc of CLAUDE_CASES) {
        const res = baselineMapClaudeToolCall(tc.params, tc.status, tc.error);
        if (res) sink += res.name.length;
      }
    },
    () => {
      for (const tc of CLAUDE_CASES) {
        const res =
          tc.status === "running"
            ? optimizedMapClaudeRunningToolCall(tc.params)
            : tc.status === "completed"
              ? optimizedMapClaudeCompletedToolCall(tc.params)
              : tc.status === "failed"
                ? optimizedMapClaudeFailedToolCall({ ...tc.params, error: tc.error })
                : optimizedMapClaudeCanceledToolCall(tc.params);
        if (res) sink += res.name.length;
      }
    },
  );

  runPaired(
    "readClaudeMcpTool (12 configured servers, 20000x)",
    20000,
    9,
    () => {
      const a = baselineReadClaudeMcpTool("mcp__team__wiki__extra__search", MCP_SERVERS);
      const b = baselineReadClaudeMcpTool("mcp__my_docs__get", MCP_SERVERS);
      const c = baselineReadClaudeMcpTool("mcp__unconfigured__ping", MCP_SERVERS);
      if (a) sink += a.tool.length;
      if (b) sink += b.tool.length;
      if (c) sink += c.tool.length;
    },
    () => {
      const a = optimizedReadClaudeMcpTool("mcp__team__wiki__extra__search", MCP_SERVERS);
      const b = optimizedReadClaudeMcpTool("mcp__my_docs__get", MCP_SERVERS);
      const c = optimizedReadClaudeMcpTool("mcp__unconfigured__ping", MCP_SERVERS);
      if (a) sink += a.tool.length;
      if (b) sink += b.tool.length;
      if (c) sink += c.tool.length;
    },
  );

  runPaired(
    "codexApplyPatchToUnifiedDiff (1 MB LF patch, 30x)",
    30,
    9,
    () => {
      sink += baselineCodexApplyPatchToUnifiedDiff(LARGE_PATCH_LF).length;
    },
    () => {
      sink += optimizedCodexApplyPatchToUnifiedDiff(LARGE_PATCH_LF).length;
    },
  );

  runPaired(
    "codexApplyPatchToUnifiedDiff (1 MB CRLF patch, 30x)",
    30,
    9,
    () => {
      sink += baselineCodexApplyPatchToUnifiedDiff(LARGE_PATCH_CRLF).length;
    },
    () => {
      sink += optimizedCodexApplyPatchToUnifiedDiff(LARGE_PATCH_CRLF).length;
    },
  );

  runPaired(
    "contentToDeletionDiff (1 MB LF file, 30x)",
    30,
    9,
    () => {
      sink += baselineContentToDeletionDiff("src/large-module.ts", LARGE_FILE_LF).length;
    },
    () => {
      sink += optimizedContentToDeletionDiff("src/large-module.ts", LARGE_FILE_LF).length;
    },
  );

  runPaired(
    "contentToDeletionDiff (1 MB CRLF file, 30x)",
    30,
    9,
    () => {
      sink += baselineContentToDeletionDiff("src/large-module.ts", LARGE_FILE_CRLF).length;
    },
    () => {
      sink += optimizedContentToDeletionDiff("src/large-module.ts", LARGE_FILE_CRLF).length;
    },
  );

  runPaired(
    "extractPatchPrimaryFilePath + looksLikeCodexApplyPatch (1 MB patch, 200x)",
    200,
    9,
    () => {
      if (baselineLooksLikeCodexApplyPatch(LARGE_PATCH_LF)) sink += 1;
      const p = baselineExtractPatchPrimaryFilePath(LARGE_PATCH_LF);
      if (p) sink += p.length;
    },
    () => {
      if (optimizedLooksLikeCodexApplyPatch(LARGE_PATCH_LF)) sink += 1;
      const p = optimizedExtractPatchPrimaryFilePath(LARGE_PATCH_LF);
      if (p) sink += p.length;
    },
  );

  if (sink === -1) console.log(sink);
}

main();
