import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { z } from "../paseo/node_modules/zod/index.js";
import type {
  McpToolIdentity,
  ToolCallDetail,
  ToolCallTimelineItem,
} from "../paseo/packages/server/src/server/agent/agent-sdk-types.ts";
import {
  deriveCodexToolDetail,
  normalizeCodexFilePath,
} from "../paseo/packages/server/src/server/agent/providers/codex/tool-call-detail-parser.ts";
import { deriveOpencodeToolDetail } from "../paseo/packages/server/src/server/agent/providers/opencode/tool-call-detail-parser.ts";
import { mapOpencodeToolCall } from "../paseo/packages/server/src/server/agent/providers/opencode/tool-call-mapper.ts";
import {
  ToolEditInputSchema,
  ToolEditOutputSchema,
  ToolGlobOutputSchema,
  ToolGrepOutputSchema,
  ToolReadInputSchema,
  ToolReadOutputSchema,
  ToolReadOutputWithPathSchema,
  ToolSearchInputSchema,
  ToolShellInputSchema,
  ToolShellOutputSchema,
  ToolWriteInputSchema,
  ToolWriteOutputSchema,
  parseKnownToolDetail,
  toEditToolDetail,
  toReadToolDetail,
  toSearchToolDetail,
  toShellToolDetail,
  toWriteToolDetail,
  toolDetailBranchByNameWithCwd,
  toolDetailBranchByToolName,
} from "../paseo/packages/server/src/server/agent/providers/tool-call-detail-primitives.ts";
import {
  nonEmptyString,
  normalizeToolCallStatus,
  truncateDiffText,
} from "../paseo/packages/server/src/server/agent/providers/tool-call-mapper-utils.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline: Codex
// ---------------------------------------------------------------------------

const BaselineCodexToolEnvelopeSchema = z
  .object({
    name: z.string().min(1),
    input: z.unknown().nullable(),
    output: z.unknown().nullable(),
    cwd: z.string().nullable().optional(),
  })
  .passthrough();

const BaselineCodexSpeakToolDetailSchema = z
  .object({
    name: z.literal("speak"),
    input: z
      .union([
        z.string().transform((text) => ({ text })),
        z.object({ text: z.string() }).passthrough(),
      ])
      .nullable(),
    output: z.unknown().nullable(),
    cwd: z.string().nullable().optional(),
  })
  .transform(({ input }) => {
    const text = input?.text?.trim() ?? "";
    if (!text) {
      return undefined;
    }
    return {
      type: "unknown",
      input: text,
      output: null,
    } satisfies ToolCallDetail;
  });

const BaselineCodexLooseEditOutputSchema = z.unknown().transform((value) => {
  const parsed = ToolEditOutputSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
});

function baselineNormalizePathForCwd(cwd: string | null): (filePath: string) => string | undefined {
  return (filePath) => normalizeCodexFilePath(filePath, cwd);
}

const BaselineCodexToolDetailPass2Schema = z.union([
  toolDetailBranchByNameWithCwd(
    "Bash",
    ToolShellInputSchema,
    ToolShellOutputSchema,
    (input, output) => toShellToolDetail(input, output),
  ),
  toolDetailBranchByNameWithCwd(
    "shell",
    ToolShellInputSchema,
    ToolShellOutputSchema,
    (input, output) => toShellToolDetail(input, output),
  ),
  toolDetailBranchByNameWithCwd(
    "bash",
    ToolShellInputSchema,
    ToolShellOutputSchema,
    (input, output) => toShellToolDetail(input, output),
  ),
  toolDetailBranchByNameWithCwd(
    "exec",
    ToolShellInputSchema,
    ToolShellOutputSchema,
    (input, output) => toShellToolDetail(input, output),
  ),
  toolDetailBranchByNameWithCwd(
    "exec_command",
    ToolShellInputSchema,
    ToolShellOutputSchema,
    (input, output) => toShellToolDetail(input, output),
  ),
  toolDetailBranchByNameWithCwd(
    "command",
    ToolShellInputSchema,
    ToolShellOutputSchema,
    (input, output) => toShellToolDetail(input, output),
  ),
  toolDetailBranchByNameWithCwd("read", ToolReadInputSchema, z.unknown(), (input, output, cwd) => {
    const parsedOutput = ToolReadOutputWithPathSchema.safeParse(output);
    return toReadToolDetail(input, parsedOutput.success ? parsedOutput.data : null, {
      normalizePath: baselineNormalizePathForCwd(cwd),
    });
  }),
  toolDetailBranchByNameWithCwd(
    "read_file",
    ToolReadInputSchema,
    z.unknown(),
    (input, output, cwd) => {
      const parsedOutput = ToolReadOutputWithPathSchema.safeParse(output);
      return toReadToolDetail(input, parsedOutput.success ? parsedOutput.data : null, {
        normalizePath: baselineNormalizePathForCwd(cwd),
      });
    },
  ),
  toolDetailBranchByNameWithCwd(
    "write",
    ToolWriteInputSchema,
    ToolWriteOutputSchema,
    (input, output, cwd) =>
      toWriteToolDetail(input, output, { normalizePath: baselineNormalizePathForCwd(cwd) }),
  ),
  toolDetailBranchByNameWithCwd(
    "write_file",
    ToolWriteInputSchema,
    ToolWriteOutputSchema,
    (input, output, cwd) =>
      toWriteToolDetail(input, output, { normalizePath: baselineNormalizePathForCwd(cwd) }),
  ),
  toolDetailBranchByNameWithCwd(
    "create_file",
    ToolWriteInputSchema,
    ToolWriteOutputSchema,
    (input, output, cwd) =>
      toWriteToolDetail(input, output, { normalizePath: baselineNormalizePathForCwd(cwd) }),
  ),
  toolDetailBranchByNameWithCwd(
    "edit",
    ToolEditInputSchema,
    BaselineCodexLooseEditOutputSchema,
    (input, output, cwd) =>
      toEditToolDetail(input, output, { normalizePath: baselineNormalizePathForCwd(cwd) }),
  ),
  toolDetailBranchByNameWithCwd(
    "apply_patch",
    ToolEditInputSchema,
    BaselineCodexLooseEditOutputSchema,
    (input, output, cwd) =>
      toEditToolDetail(input, output, { normalizePath: baselineNormalizePathForCwd(cwd) }),
  ),
  toolDetailBranchByNameWithCwd(
    "apply_diff",
    ToolEditInputSchema,
    BaselineCodexLooseEditOutputSchema,
    (input, output, cwd) =>
      toEditToolDetail(input, output, { normalizePath: baselineNormalizePathForCwd(cwd) }),
  ),
  toolDetailBranchByNameWithCwd("search", ToolSearchInputSchema, z.unknown(), (input) =>
    toSearchToolDetail({ input, toolName: "search" }),
  ),
  toolDetailBranchByNameWithCwd("web_search", ToolSearchInputSchema, z.unknown(), (input) =>
    toSearchToolDetail({ input, toolName: "web_search" }),
  ),
  BaselineCodexSpeakToolDetailSchema,
]);

function baselineDeriveCodexToolDetail(params: {
  name: string;
  input: unknown;
  output: unknown;
  cwd?: string | null;
}): ToolCallDetail {
  const pass1 = BaselineCodexToolEnvelopeSchema.safeParse({
    name: params.name,
    input: params.input ?? null,
    output: params.output ?? null,
    cwd: params.cwd ?? null,
  });
  if (!pass1.success) {
    return {
      type: "unknown",
      input: params.input ?? null,
      output: params.output ?? null,
    };
  }

  const detail = parseKnownToolDetail(BaselineCodexToolDetailPass2Schema, pass1.data);
  if (detail) {
    return detail;
  }

  return {
    type: "unknown",
    input: pass1.data.input,
    output: pass1.data.output,
  };
}

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline: OpenCode detail parser & mapper
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeSubAgentText(value: unknown): string | undefined {
  return nonEmptyString(value)?.trim().replace(/\s+/g, " ");
}

function readOutputText(value: unknown): string | undefined {
  if (typeof value === "string") {
    return nonEmptyString(value.trim());
  }
  if (!isRecord(value)) {
    return undefined;
  }
  return (
    readOutputText(value.output) ??
    readOutputText(value.text) ??
    readOutputText(value.content) ??
    readOutputText(value.result)
  );
}

function parseApplyPatchDirective(
  line: string,
): { kind: "add" | "update" | "delete"; path: string } | null {
  const trimmed = line.trim();
  if (trimmed.startsWith("*** Add File:")) {
    return { kind: "add", path: trimmed.replace("*** Add File:", "").trim() };
  }
  if (trimmed.startsWith("*** Update File:")) {
    return { kind: "update", path: trimmed.replace("*** Update File:", "").trim() };
  }
  if (trimmed.startsWith("*** Delete File:")) {
    return { kind: "delete", path: trimmed.replace("*** Delete File:", "").trim() };
  }
  return null;
}

function extractApplyPatchPrimaryFilePath(patchText: string): string | undefined {
  for (const line of patchText.split(/\r?\n/)) {
    const directive = parseApplyPatchDirective(line);
    if (directive?.path) {
      return directive.path;
    }
  }
  return undefined;
}

function normalizeDiffHeaderPath(rawPath: string): string {
  return rawPath.trim().replace(/^["']+|["']+$/g, "");
}

function applyPatchToUnifiedDiff(patchText: string): string {
  const lines = patchText.replace(/\r\n/g, "\n").split("\n");
  const output: string[] = [];
  let sawDiffContent = false;

  for (const line of lines) {
    const directive = parseApplyPatchDirective(line);
    if (directive) {
      const filePath = normalizeDiffHeaderPath(directive.path);
      if (filePath.length > 0) {
        if (output.length > 0 && output[output.length - 1] !== "") {
          output.push("");
        }
        const left = directive.kind === "add" ? "/dev/null" : `a/${filePath}`;
        const right = directive.kind === "delete" ? "/dev/null" : `b/${filePath}`;
        output.push(`diff --git a/${filePath} b/${filePath}`);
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

    if (
      line.startsWith("@@") ||
      line.startsWith("+") ||
      line.startsWith("-") ||
      line.startsWith(" ") ||
      line.startsWith("\\ No newline at end of file")
    ) {
      output.push(line);
      sawDiffContent = true;
    }
  }

  if (!sawDiffContent) {
    return patchText;
  }

  const normalized = output.join("\n").trim();
  return normalized.length > 0 ? normalized : patchText;
}

const BaselineOpencodeApplyPatchTextInputSchema = z
  .object({ patchText: z.string() })
  .passthrough()
  .transform((value) => {
    const filePath = extractApplyPatchPrimaryFilePath(value.patchText);
    return {
      filePath: filePath ?? "",
      oldString: undefined,
      newString: undefined,
      unifiedDiff: truncateDiffText(applyPatchToUnifiedDiff(value.patchText)),
    };
  });

const BaselineOpencodeGrepOutputSchema = z
  .union([
    ToolGrepOutputSchema,
    z.string().transform((output) => ({ numFiles: 0, filenames: [], content: output })),
  ])
  .nullable();

function extractOpenCodeTaskSessionId(value: unknown): string | undefined {
  const text = readOutputText(value);
  if (text) {
    const match = text.match(/\btask_id:\s*(ses_[A-Za-z0-9]+)/i);
    if (match?.[1]) {
      return match[1];
    }
  }
  if (!isRecord(value)) {
    return undefined;
  }

  return (
    normalizeSubAgentText(value.task_id) ??
    normalizeSubAgentText(value.taskId) ??
    normalizeSubAgentText(value.sessionID) ??
    normalizeSubAgentText(value.sessionId) ??
    extractOpenCodeTaskSessionId(value.output) ??
    extractOpenCodeTaskSessionId(value.text) ??
    extractOpenCodeTaskSessionId(value.content) ??
    extractOpenCodeTaskSessionId(value.result)
  );
}

function baselineDeriveOpencodeTaskDetail(
  input: unknown,
  output: unknown,
  metadata: Record<string, unknown> | undefined,
): ToolCallDetail | null {
  if (!isRecord(input)) {
    return null;
  }

  const subAgentType = normalizeSubAgentText(input.subagent_type ?? input.subAgentType);
  const description = normalizeSubAgentText(input.description);
  if (!subAgentType && !description) {
    return null;
  }

  const childSessionId =
    normalizeSubAgentText(metadata?.sessionId) ?? extractOpenCodeTaskSessionId(output);
  return {
    type: "sub_agent",
    ...(subAgentType ? { subAgentType } : {}),
    ...(description ? { description } : {}),
    ...(childSessionId ? { childSessionId } : {}),
    log: "",
    actions: [],
  };
}

function toOpencodeEditInput(value: { filePath: string; oldString?: string; newString?: string }) {
  return {
    filePath: value.filePath,
    oldString: nonEmptyString(value.oldString),
    newString: nonEmptyString(value.newString),
    unifiedDiff: undefined,
  };
}

const BaselineOpencodeEditInputSchema = z.union([
  z
    .object({
      filePath: z.string(),
      oldString: z.string().optional(),
      newString: z.string().optional(),
    })
    .passthrough()
    .transform(toOpencodeEditInput),
  z
    .object({ path: z.string(), oldString: z.string(), newString: z.string() })
    .passthrough()
    .transform((value) => toOpencodeEditInput({ ...value, filePath: value.path })),
  ToolEditInputSchema,
]);

const BaselineOpencodeEditOutputSchema = z.union([
  z.string().transform(() => null),
  ToolEditOutputSchema,
]);

const BaselineOpencodeKnownToolDetailSchema = z.union([
  toolDetailBranchByToolName(
    "shell",
    ToolShellInputSchema,
    ToolShellOutputSchema,
    toShellToolDetail,
  ),
  toolDetailBranchByToolName(
    "bash",
    ToolShellInputSchema,
    ToolShellOutputSchema,
    toShellToolDetail,
  ),
  toolDetailBranchByToolName(
    "exec_command",
    ToolShellInputSchema,
    ToolShellOutputSchema,
    toShellToolDetail,
  ),
  toolDetailBranchByToolName("read", ToolReadInputSchema, z.unknown(), (input, output) => {
    const parsedOutput = ToolReadOutputSchema.safeParse(output);
    return toReadToolDetail(input, parsedOutput.success ? parsedOutput.data : null);
  }),
  toolDetailBranchByToolName("read_file", ToolReadInputSchema, z.unknown(), (input, output) => {
    const parsedOutput = ToolReadOutputSchema.safeParse(output);
    return toReadToolDetail(input, parsedOutput.success ? parsedOutput.data : null);
  }),
  toolDetailBranchByToolName(
    "write",
    ToolWriteInputSchema,
    ToolWriteOutputSchema,
    toWriteToolDetail,
  ),
  toolDetailBranchByToolName(
    "write_file",
    ToolWriteInputSchema,
    ToolWriteOutputSchema,
    toWriteToolDetail,
  ),
  toolDetailBranchByToolName(
    "create_file",
    ToolWriteInputSchema,
    ToolWriteOutputSchema,
    toWriteToolDetail,
  ),
  toolDetailBranchByToolName(
    "edit",
    BaselineOpencodeEditInputSchema,
    BaselineOpencodeEditOutputSchema,
    toEditToolDetail,
  ),
  toolDetailBranchByToolName(
    "apply_patch",
    BaselineOpencodeEditInputSchema,
    BaselineOpencodeEditOutputSchema,
    toEditToolDetail,
  ),
  toolDetailBranchByToolName(
    "apply_patch",
    BaselineOpencodeApplyPatchTextInputSchema,
    z.unknown(),
    (input) => toEditToolDetail(input, null),
  ),
  toolDetailBranchByToolName(
    "patch",
    BaselineOpencodeApplyPatchTextInputSchema,
    z.unknown(),
    (input) => toEditToolDetail(input, null),
  ),
  toolDetailBranchByToolName(
    "apply_diff",
    BaselineOpencodeEditInputSchema,
    BaselineOpencodeEditOutputSchema,
    toEditToolDetail,
  ),
  toolDetailBranchByToolName("search", ToolSearchInputSchema, z.unknown(), (input) =>
    toSearchToolDetail({ input, toolName: "search" }),
  ),
  toolDetailBranchByToolName(
    "grep",
    ToolSearchInputSchema,
    BaselineOpencodeGrepOutputSchema,
    (input, output) => toSearchToolDetail({ input, output, toolName: "grep" }),
  ),
  toolDetailBranchByToolName("glob", ToolSearchInputSchema, z.unknown(), (input, output) => {
    const parsedOutput = ToolGlobOutputSchema.safeParse(output);
    return toSearchToolDetail({
      input,
      output: parsedOutput.success ? parsedOutput.data : null,
      toolName: "glob",
    });
  }),
  toolDetailBranchByToolName("web_search", ToolSearchInputSchema, z.unknown(), (input) =>
    toSearchToolDetail({ input, toolName: "web_search" }),
  ),
  toolDetailBranchByToolName(
    "skill",
    z.object({ name: z.string() }).passthrough(),
    z
      .union([
        z
          .object({ output: z.string() })
          .passthrough()
          .transform((value) => value.output),
        z.string(),
      ])
      .nullable(),
    (input, output) => {
      const skillName = input?.name.trim();
      if (!skillName) {
        return undefined;
      }
      return {
        type: "plain_text" as const,
        label: skillName,
        icon: "sparkles" as const,
        ...(output ? { text: output } : {}),
      } satisfies ToolCallDetail;
    },
  ),
]);

function baselineDeriveOpencodeToolDetail(
  toolName: string,
  input: unknown,
  output: unknown,
  metadata?: Record<string, unknown>,
): ToolCallDetail {
  if (toolName.trim().toLowerCase() === "task") {
    const taskDetail = baselineDeriveOpencodeTaskDetail(input, output, metadata);
    if (taskDetail) {
      return taskDetail;
    }
  }

  const detail = parseKnownToolDetail(BaselineOpencodeKnownToolDetailSchema, {
    toolName,
    input: input ?? null,
    output,
  });
  if (detail) {
    return detail;
  }
  return {
    type: "unknown",
    input: input ?? null,
    output: output ?? null,
  };
}

const BaselineOpencodeRawToolCallSchema = z
  .object({
    toolName: z.string().min(1),
    callId: z.string().optional().nullable(),
    status: z.unknown().optional(),
    input: z.unknown().optional(),
    output: z.unknown().optional(),
    error: z.unknown().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

interface OpencodeToolCallSample {
  toolName: string;
  callId?: string | null;
  status?: unknown;
  input?: unknown;
  output?: unknown;
  error?: unknown;
  metadata?: Record<string, unknown>;
  mcp?: McpToolIdentity;
}

function baselineMapOpencodeToolCall(params: OpencodeToolCallSample): ToolCallTimelineItem | null {
  const parsed = BaselineOpencodeRawToolCallSchema.safeParse(params);
  if (!parsed.success) {
    return null;
  }
  const raw = parsed.data;
  const callId =
    typeof raw.callId === "string" && raw.callId.trim().length > 0 ? raw.callId.trim() : null;
  if (callId === null) {
    return null;
  }
  const name = raw.toolName.trim();
  const input = raw.input ?? null;
  const output = raw.output ?? null;
  const error = raw.error ?? null;
  const rawStatus = typeof raw.status === "string" ? raw.status : undefined;
  const status = normalizeToolCallStatus(rawStatus, error, output);
  const detail = baselineDeriveOpencodeToolDetail(name, input, output, raw.metadata);

  if (status === "failed") {
    return {
      type: "tool_call",
      callId,
      name,
      ...(params.mcp ? { mcp: params.mcp } : {}),
      status: "failed",
      detail,
      error: error ?? { message: "Tool call failed" },
      ...(raw.metadata ? { metadata: raw.metadata } : {}),
    };
  }
  return {
    type: "tool_call",
    callId,
    name,
    ...(params.mcp ? { mcp: params.mcp } : {}),
    status,
    detail,
    error: null,
    ...(raw.metadata ? { metadata: raw.metadata } : {}),
  };
}

// ---------------------------------------------------------------------------
// Realistic corpora & equivalence assertions
// ---------------------------------------------------------------------------

interface CodexSample {
  name: string;
  input: unknown;
  output: unknown;
  cwd?: string | null;
}

const codexKnownSamples: CodexSample[] = [
  {
    name: "Bash",
    input: { command: "git status -sb", cwd: "/repo" },
    output: { output: "M src/index.ts\n", exitCode: 0 },
    cwd: "/repo",
  },
  {
    name: "shell",
    input: { cmd: ["npm", "test"], directory: "/repo" },
    output: "All tests passed",
    cwd: "/repo",
  },
  {
    name: "bash",
    input: { command: "ls -la" },
    output: { text: "total 12\n", metadata: { exit_code: 0 } },
  },
  {
    name: "exec",
    input: { command: "rg TODO src/" },
    output: { aggregated_output: "src/a.ts:1:TODO", exit_code: 0 },
  },
  {
    name: "exec_command",
    input: { cmd: "cat package.json" },
    output: { structuredContent: { content: '{"name":"app"}' }, exitCode: 0 },
  },
  {
    name: "command",
    input: { command: "echo ok" },
    output: { result: { command: "echo ok", output: "ok\n" }, exitCode: 0 },
  },
  {
    name: "read",
    input: { path: "/repo/src/index.ts", offset: 1, limit: 50 },
    output: "1\tconst a = 1;\n2\tconst b = 2;",
    cwd: "/repo",
  },
  {
    name: "read_file",
    input: null,
    output: { file_path: "/repo/src/util.ts", content: "export const x = 1;" },
    cwd: "/repo",
  },
  {
    name: "write",
    input: { filePath: "/repo/src/new.ts", content: "export default 42;\n" },
    output: "Wrote 19 bytes",
    cwd: "/repo",
  },
  {
    name: "write_file",
    input: { path: "/repo/src/b.ts", new_content: "hello" },
    output: { path: "/repo/src/b.ts", content: "hello" },
    cwd: "/repo",
  },
  {
    name: "create_file",
    input: { file_path: "src/c.ts", newContent: "world" },
    output: null,
    cwd: null,
  },
  {
    name: "edit",
    input: { file_path: "/repo/src/a.ts", old_string: "foo", new_string: "bar" },
    output: "Applied edit (loose string output)",
    cwd: "/repo",
  },
  {
    name: "apply_patch",
    input: { path: "/repo/src/a.ts", patch: "@@ -1 +1 @@\n-foo\n+bar" },
    output: { files: [{ path: "/repo/src/a.ts", diff: "@@ -1 +1 @@\n-foo\n+bar" }] },
    cwd: "/repo",
  },
  {
    name: "apply_diff",
    input: { filePath: "/repo/src/a.ts", unifiedDiff: "--- a/a.ts\n+++ b/a.ts\n-1\n+2" },
    output: 12345,
    cwd: "/repo",
  },
  {
    name: "search",
    input: { query: "deriveCodexToolDetail" },
    output: "src/parser.ts:10",
  },
  {
    name: "web_search",
    input: { q: "bun performance tips" },
    output: { results: [] },
  },
  {
    name: "speak",
    input: "  Build succeeded!  ",
    output: null,
  },
  {
    name: "speak",
    input: { text: "All checks passed." },
    output: { ok: true },
  },
];

const codexPartialSamples: CodexSample[] = [
  { name: "Bash", input: {}, output: null, cwd: "/repo" },
  { name: "exec_command", input: null, output: null, cwd: "/repo" },
  { name: "read", input: {}, output: null, cwd: "/repo" },
  { name: "read_file", input: { path: "" }, output: null, cwd: "/repo" },
  { name: "write", input: {}, output: null, cwd: "/repo" },
  { name: "edit", input: {}, output: null, cwd: "/repo" },
  { name: "apply_patch", input: null, output: null, cwd: "/repo" },
  { name: "search", input: {}, output: null },
  { name: "web_search", input: null, output: "ignored" },
  { name: "speak", input: "   ", output: null },
  { name: "speak", input: null, output: null },
];

const codexUnknownSamples: CodexSample[] = [
  { name: "mcp__github__list_issues", input: { repo: "paseo" }, output: { count: 3 } },
  { name: "mcp__linear__get_issue", input: { id: "ENG-1" }, output: null },
  { name: "custom_agent_tool", input: { foo: "bar" }, output: "ok" },
  { name: "", input: { a: 1 }, output: null },
  { name: "Bash", input: { command: "ls" }, output: null, cwd: 123 as unknown as string },
  { name: "Bash", input: { bad: 1 }, output: "some output" },
  { name: "edit", input: { bad: 1 }, output: "some output" },
];

interface OpencodeDetailSample {
  toolName: string;
  input: unknown;
  output: unknown;
  metadata?: Record<string, unknown>;
}

const samplePatchText = [
  "*** Begin Patch",
  "*** Update File: src/app.ts",
  "@@ -1,2 +1,2 @@",
  "-const a = 1;",
  "+const a = 2;",
  "*** End Patch",
].join("\n");

const opencodeKnownSamples: OpencodeDetailSample[] = [
  {
    toolName: "shell",
    input: { command: "git diff --stat" },
    output: { output: "1 file changed", exitCode: 0 },
  },
  {
    toolName: "bash",
    input: { cmd: ["bun", "test"] },
    output: "10 pass",
  },
  {
    toolName: "exec_command",
    input: { command: "pwd" },
    output: "/repo\n",
  },
  {
    toolName: "read",
    input: { filePath: "src/app.ts", offset: 1, limit: 20 },
    output: "<path>src/app.ts</path>\n<content>\n1: const a = 1;\n</content>",
  },
  {
    toolName: "read_file",
    input: { path: "src/b.ts" },
    output: { content: "export const b = 2;" },
  },
  {
    toolName: "write",
    input: { filePath: "src/c.ts", content: "export const c = 3;" },
    output: "ok",
  },
  {
    toolName: "write_file",
    input: { path: "src/d.ts", new_content: "hello" },
    output: { content: "hello" },
  },
  {
    toolName: "create_file",
    input: { file_path: "src/e.ts", newContent: "world" },
    output: null,
  },
  {
    toolName: "edit",
    input: { filePath: "src/app.ts", oldString: "a = 1", newString: "a = 2" },
    output: "Edit applied",
  },
  {
    toolName: "edit",
    input: { path: "src/v2.ts", oldString: "old", newString: "new" },
    output: { path: "src/v2.ts", diff: "-old\n+new" },
  },
  {
    toolName: "apply_patch",
    input: { file_path: "src/p.ts", old_string: "x", new_string: "y" },
    output: "patched",
  },
  {
    toolName: "apply_patch",
    input: { patchText: samplePatchText },
    output: "Success",
  },
  {
    toolName: "patch",
    input: { patchText: samplePatchText },
    output: { ok: true },
  },
  {
    toolName: "apply_diff",
    input: { filePath: "src/d.ts", oldString: "1", newString: "2" },
    output: null,
  },
  {
    toolName: "search",
    input: { query: "OpencodeKnownToolDetailSchema" },
    output: "matched",
  },
  {
    toolName: "grep",
    input: { pattern: "TODO" },
    output: "src/a.ts:1:TODO",
  },
  {
    toolName: "grep",
    input: { pattern: "FIXME" },
    output: { mode: "files_with_matches", numFiles: 1, filenames: ["src/a.ts"] },
  },
  {
    toolName: "glob",
    input: { pattern: "**/*.ts" },
    output: { durationMs: 4, numFiles: 2, filenames: ["src/a.ts", "src/b.ts"], truncated: false },
  },
  {
    toolName: "web_search",
    input: { q: "opencode tools" },
    output: null,
  },
  {
    toolName: "skill",
    input: { name: "  github  " },
    output: { output: "Loaded github skill" },
  },
  {
    toolName: "skill",
    input: { name: "env-setup" },
    output: "Setup instructions",
  },
  {
    toolName: "task",
    input: { subagent_type: "explore", description: "Search codebase" },
    output: "task_id: ses_abc123",
    metadata: { sessionId: "ses_meta999" },
  },
  {
    toolName: " Task ",
    input: { subAgentType: "review", description: "Check diff" },
    output: { text: "task_id: ses_xyz789" },
  },
];

const opencodePartialSamples: OpencodeDetailSample[] = [
  { toolName: "shell", input: {}, output: null },
  { toolName: "bash", input: null, output: null },
  { toolName: "read", input: {}, output: null },
  { toolName: "read", input: {}, output: undefined },
  { toolName: "write", input: {}, output: null },
  { toolName: "edit", input: {}, output: null },
  { toolName: "apply_patch", input: {}, output: null },
  { toolName: "apply_patch", input: {}, output: undefined },
  { toolName: "patch", input: {}, output: null },
  { toolName: "grep", input: {}, output: null },
  { toolName: "glob", input: {}, output: undefined },
  { toolName: "search", input: null, output: "ignored" },
  { toolName: "skill", input: { name: "   " }, output: null },
  { toolName: "skill", input: null, output: null },
];

const opencodeEdgeAndUnknownSamples: OpencodeDetailSample[] = [
  { toolName: "shell", input: { command: "ls" }, output: undefined },
  { toolName: "write", input: { filePath: "a.ts", content: "x" }, output: undefined },
  {
    toolName: "edit",
    input: { filePath: "a.ts", oldString: "a", newString: "b" },
    output: undefined,
  },
  { toolName: "grep", input: { pattern: "x" }, output: undefined },
  { toolName: "skill", input: { name: "github" }, output: undefined },
  {
    toolName: "apply_patch",
    input: { filePath: "", patchText: samplePatchText },
    output: "ok",
  },
  { toolName: "apply_patch", input: null, output: 123 },
  { toolName: "github_list_issues", input: { repo: "paseo" }, output: { items: [] } },
  { toolName: "linear_create_issue", input: { title: "Bug" }, output: null },
  { toolName: "custom_tool", input: { x: 1 }, output: "done" },
];

const opencodeMapperSamples: OpencodeToolCallSample[] = [
  ...opencodeKnownSamples.map((s, idx) => ({
    toolName: s.toolName,
    callId: `call_known_${idx}`,
    status: "completed",
    input: s.input,
    output: s.output,
    metadata: s.metadata,
  })),
  ...opencodePartialSamples.map((s, idx) => ({
    toolName: s.toolName,
    callId: `call_partial_${idx}`,
    status: "running",
    input: s.input,
    output: s.output,
  })),
  {
    toolName: "github_list_issues",
    callId: "call_mcp_1",
    status: "completed",
    input: { repo: "paseo" },
    output: { count: 2 },
    mcp: { server: "github", tool: "list_issues" },
  },
  {
    toolName: "shell",
    callId: "call_fail_1",
    status: "error",
    input: { command: "exit 1" },
    error: { message: "Command failed" },
  },
  { toolName: "", callId: "call_bad_1", input: {} },
  { toolName: "shell", callId: "   ", input: {} },
  { toolName: "shell", callId: null, input: {} },
  {
    toolName: "shell",
    callId: "call_bad_meta",
    input: { command: "ls" },
    metadata: "not-a-record" as unknown as Record<string, unknown>,
  },
];

// Verify exact equivalence on every single sample
for (const sample of [...codexKnownSamples, ...codexPartialSamples, ...codexUnknownSamples]) {
  assert.deepEqual(
    deriveCodexToolDetail(sample),
    baselineDeriveCodexToolDetail(sample),
    `Codex mismatch for ${sample.name} input=${JSON.stringify(sample.input)}`,
  );
}

for (const sample of [
  ...opencodeKnownSamples,
  ...opencodePartialSamples,
  ...opencodeEdgeAndUnknownSamples,
]) {
  assert.deepEqual(
    deriveOpencodeToolDetail(sample.toolName, sample.input, sample.output, sample.metadata),
    baselineDeriveOpencodeToolDetail(sample.toolName, sample.input, sample.output, sample.metadata),
    `OpenCode detail mismatch for ${sample.toolName} input=${JSON.stringify(sample.input)}`,
  );
}

for (const sample of opencodeMapperSamples) {
  assert.deepEqual(
    mapOpencodeToolCall(sample),
    baselineMapOpencodeToolCall(sample),
    `OpenCode mapper mismatch for ${sample.toolName} callId=${String(sample.callId)}`,
  );
}

// ---------------------------------------------------------------------------
// Paired benchmark harness
// ---------------------------------------------------------------------------

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function benchSync(fn: () => number, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i += 1) {
    fn();
  }
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  return median(times);
}

const ITERATIONS = 2_000;

const scenarios: Array<{ label: string; runBase: () => number; runOpt: () => number }> = [
  {
    label: `codex known tools (${ITERATIONS / 1000}k)`,
    runBase: () => {
      let count = 0;
      for (let i = 0; i < ITERATIONS; i += 1) {
        const res = baselineDeriveCodexToolDetail(codexKnownSamples[i % codexKnownSamples.length]!);
        if (res.type !== "unknown") count += 1;
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < ITERATIONS; i += 1) {
        const res = deriveCodexToolDetail(codexKnownSamples[i % codexKnownSamples.length]!);
        if (res.type !== "unknown") count += 1;
      }
      return count;
    },
  },
  {
    label: `codex partial streaming (${ITERATIONS / 1000}k)`,
    runBase: () => {
      let count = 0;
      for (let i = 0; i < ITERATIONS; i += 1) {
        const res = baselineDeriveCodexToolDetail(
          codexPartialSamples[i % codexPartialSamples.length]!,
        );
        if (res.type !== "unknown") count += 1;
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < ITERATIONS; i += 1) {
        const res = deriveCodexToolDetail(codexPartialSamples[i % codexPartialSamples.length]!);
        if (res.type !== "unknown") count += 1;
      }
      return count;
    },
  },
  {
    label: `codex unknown / MCP tools (${ITERATIONS / 1000}k)`,
    runBase: () => {
      let count = 0;
      for (let i = 0; i < ITERATIONS; i += 1) {
        const res = baselineDeriveCodexToolDetail(
          codexUnknownSamples[i % codexUnknownSamples.length]!,
        );
        if (res.type === "unknown") count += 1;
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < ITERATIONS; i += 1) {
        const res = deriveCodexToolDetail(codexUnknownSamples[i % codexUnknownSamples.length]!);
        if (res.type === "unknown") count += 1;
      }
      return count;
    },
  },
  {
    label: `opencode known tools (${ITERATIONS / 1000}k)`,
    runBase: () => {
      let count = 0;
      for (let i = 0; i < ITERATIONS; i += 1) {
        const s = opencodeKnownSamples[i % opencodeKnownSamples.length]!;
        const res = baselineDeriveOpencodeToolDetail(s.toolName, s.input, s.output, s.metadata);
        if (res.type !== "unknown") count += 1;
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < ITERATIONS; i += 1) {
        const s = opencodeKnownSamples[i % opencodeKnownSamples.length]!;
        const res = deriveOpencodeToolDetail(s.toolName, s.input, s.output, s.metadata);
        if (res.type !== "unknown") count += 1;
      }
      return count;
    },
  },
  {
    label: `opencode partial streaming (${ITERATIONS / 1000}k)`,
    runBase: () => {
      let count = 0;
      for (let i = 0; i < ITERATIONS; i += 1) {
        const s = opencodePartialSamples[i % opencodePartialSamples.length]!;
        const res = baselineDeriveOpencodeToolDetail(s.toolName, s.input, s.output, s.metadata);
        if (res.type !== "unknown") count += 1;
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < ITERATIONS; i += 1) {
        const s = opencodePartialSamples[i % opencodePartialSamples.length]!;
        const res = deriveOpencodeToolDetail(s.toolName, s.input, s.output, s.metadata);
        if (res.type !== "unknown") count += 1;
      }
      return count;
    },
  },
  {
    label: `opencode unknown / edge tools (${ITERATIONS / 1000}k)`,
    runBase: () => {
      let count = 0;
      for (let i = 0; i < ITERATIONS; i += 1) {
        const s = opencodeEdgeAndUnknownSamples[i % opencodeEdgeAndUnknownSamples.length]!;
        const res = baselineDeriveOpencodeToolDetail(s.toolName, s.input, s.output, s.metadata);
        if (res.type === "unknown") count += 1;
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < ITERATIONS; i += 1) {
        const s = opencodeEdgeAndUnknownSamples[i % opencodeEdgeAndUnknownSamples.length]!;
        const res = deriveOpencodeToolDetail(s.toolName, s.input, s.output, s.metadata);
        if (res.type === "unknown") count += 1;
      }
      return count;
    },
  },
  {
    label: `opencode mapOpencodeToolCall (${ITERATIONS / 1000}k)`,
    runBase: () => {
      let count = 0;
      for (let i = 0; i < ITERATIONS; i += 1) {
        const res = baselineMapOpencodeToolCall(
          opencodeMapperSamples[i % opencodeMapperSamples.length]!,
        );
        if (res !== null) count += 1;
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < ITERATIONS; i += 1) {
        const res = mapOpencodeToolCall(opencodeMapperSamples[i % opencodeMapperSamples.length]!);
        if (res !== null) count += 1;
      }
      return count;
    },
  },
];

console.log("Server Codex & OpenCode Tool-Call Detail Parser / Mapper Benchmark (median ms)");
console.log("=".repeat(96));

for (const scenario of scenarios) {
  const baseCount = scenario.runBase();
  const optCount = scenario.runOpt();
  assert.equal(optCount, baseCount, `Count mismatch for ${scenario.label}`);

  const baseMs = benchSync(scenario.runBase, 1, 3);
  const optMs = benchSync(scenario.runOpt, 2, 7);
  const speedup = baseMs / optMs;
  console.log(
    `${scenario.label.padEnd(42)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
  );
}
