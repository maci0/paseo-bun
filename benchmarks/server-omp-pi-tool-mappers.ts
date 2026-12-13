import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { z } from "../paseo/node_modules/zod/index.js";
import type { ToolCallDetail } from "../paseo/packages/server/src/server/agent/agent-sdk-types.ts";
import { OmpHistoryMapper } from "../paseo/packages/server/src/server/agent/providers/omp/message-history.ts";
import type { OmpAgentMessage } from "../paseo/packages/server/src/server/agent/providers/omp/rpc-types.ts";
import {
  isOmpToolFailure,
  mapToolDetail as optimizedOmpMapToolDetail,
  parseToolArgs as optimizedOmpParseToolArgs,
  parseToolResult as optimizedOmpParseToolResult,
  resolveToolCallName as optimizedOmpResolveToolCallName,
  toolFailureMessage as optimizedOmpToolFailureMessage,
  withOmpToolIntent,
  type OmpToolResult,
  type OmpTrackedToolCall,
} from "../paseo/packages/server/src/server/agent/providers/omp/tool-call-detail.ts";
import { splitOmpToolResultImages } from "../paseo/packages/server/src/server/agent/providers/omp/tool-result-images.ts";
import {
  mapToolDetail as optimizedPiMapToolDetail,
  parseToolArgs as optimizedPiParseToolArgs,
  parseToolResult as optimizedPiParseToolResult,
  splitPiToolResultImages as optimizedPiSplitImages,
  type PiToolResult,
  type PiTrackedToolCall,
} from "../paseo/packages/server/src/server/agent/providers/pi/tool-call-mapper.ts";
import type { ProviderImageOutput } from "../paseo/packages/server/src/server/agent/providers/provider-image-output.ts";
import { omitNullArgs } from "../paseo/packages/server/src/server/agent/providers/tool-call-args.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline: OMP tool-call-detail.ts
// ---------------------------------------------------------------------------

const BaselineOmpTextContentSchema = z.object({
  type: z.literal("text"),
  text: z.string(),
});
const BaselineOmpUnknownContentSchema = z.object({ type: z.string() }).passthrough();
const BaselineOmpContentSchema = z.union([
  BaselineOmpTextContentSchema,
  BaselineOmpUnknownContentSchema,
]);
const BaselineOmpErrorSchema = z.union([
  z.string(),
  z.object({ message: z.string() }).passthrough(),
]);
const BaselineOmpDetailsSchema = z
  .object({
    diff: z.string().optional(),
    error: BaselineOmpErrorSchema.optional(),
  })
  .passthrough();
const BaselineXdevExecuteDetailsSchema = z.object({
  tool: z.string().trim().min(1),
  mode: z.literal("execute"),
  args: z.unknown().optional(),
  inner: z.unknown().optional(),
});
const BaselineOmpResultObjectSchema = z
  .object({
    output: z.string().optional(),
    stdout: z.string().optional(),
    text: z.string().optional(),
    content: z.array(BaselineOmpContentSchema).optional(),
    exitCode: z.number().optional(),
    code: z.number().optional(),
    details: BaselineOmpDetailsSchema.optional(),
  })
  .passthrough();
const BaselineOmpResultSchema = z.union([z.string(), BaselineOmpResultObjectSchema, z.null()]);

const BaselineBashSchema = z.object({ command: z.string(), timeout: z.number().optional() });
const BaselineReadSchema = z.object({
  path: z.string(),
  offset: z.number().optional(),
  limit: z.number().optional(),
});
const BaselineEditSchema = z.object({
  path: z.string(),
  edits: z.array(z.object({ oldText: z.string(), newText: z.string() })),
});
const BaselineLegacyEditSchema = z.object({
  path: z.string(),
  old_string: z.string().optional(),
  oldString: z.string().optional(),
  new_string: z.string().optional(),
  newString: z.string().optional(),
});
const BaselineWriteSchema = z.object({ path: z.string(), content: z.string() });
const BaselineFindSchema = z.object({
  pattern: z.string(),
  path: z.string().optional(),
  limit: z.number().optional(),
});
const BaselineGrepSchema = z.object({
  pattern: z.string(),
  path: z.string().optional(),
  glob: z.string().optional(),
  ignoreCase: z.boolean().optional(),
  literal: z.boolean().optional(),
  context: z.number().optional(),
  limit: z.number().optional(),
});
const BaselineLsSchema = z.object({
  path: z.string().optional(),
  limit: z.number().optional(),
});

const BASELINE_SIMPLE_SCHEMAS = {
  bash: BaselineBashSchema,
  read: BaselineReadSchema,
  write: BaselineWriteSchema,
  find: BaselineFindSchema,
  grep: BaselineGrepSchema,
  ls: BaselineLsSchema,
} as const;

type SimpleToolKind = keyof typeof BASELINE_SIMPLE_SCHEMAS;

function baselineOmpParseToolResult(rawResult: unknown): OmpToolResult {
  const parsed = BaselineOmpResultSchema.safeParse(rawResult);
  return parsed.success ? (parsed.data as OmpToolResult) : null;
}

function baselineExtractText(result: OmpToolResult | PiToolResult): string | undefined {
  if (typeof result === "string") return result;
  if (!result) return undefined;
  const directText = result.output ?? result.stdout ?? result.text;
  if (directText) return directText;
  if (!result.content) return undefined;
  const parts: string[] = [];
  for (const block of result.content) {
    if (block.type === "text" && "text" in block) parts.push(block.text);
  }
  return parts.length > 0 ? parts.join("\n") : undefined;
}

function baselineOmpToolFailureMessage(result: OmpToolResult): string {
  const error = result && typeof result !== "string" ? result.details?.error : undefined;
  const errorMessage = typeof error === "string" ? error : error?.message;
  if (errorMessage) {
    return errorMessage.split("\n", 1)[0].slice(0, 240);
  }
  const output = baselineExtractText(result);
  const exitMessage = output?.match(/(?:Command|Process) exited with code \d+/i)?.[0];
  if (exitMessage) return exitMessage;
  const firstLine = output
    ?.split("\n")
    .find((line) => line.trim())
    ?.trim();
  if (firstLine) return firstLine.slice(0, 240);
  if (result && typeof result !== "string") {
    const code = result.exitCode ?? result.code;
    if (typeof code === "number") return `Tool exited with code ${code}`;
  }
  return "Tool call failed";
}

function baselineParseEditArgs(rawArgs: unknown) {
  const parsed = BaselineEditSchema.safeParse(rawArgs);
  if (parsed.success) {
    return { kind: "edit" as const, toolName: "edit" as const, args: parsed.data };
  }
  const legacy = BaselineLegacyEditSchema.safeParse(rawArgs);
  if (legacy.success) {
    const oldText = legacy.data.old_string ?? legacy.data.oldString;
    const newText = legacy.data.new_string ?? legacy.data.newString;
    if (oldText && newText !== undefined) {
      return {
        kind: "edit" as const,
        toolName: "edit" as const,
        args: { path: legacy.data.path, edits: [{ oldText, newText }] },
      };
    }
  }
  return { kind: "unknown" as const, toolName: "edit", args: rawArgs ?? null };
}

function baselineOmpParseToolArgs(
  toolName: string,
  rawArgs: unknown,
  intent?: unknown,
): OmpTrackedToolCall {
  let toolCall: OmpTrackedToolCall;
  if (toolName === "edit") {
    toolCall = baselineParseEditArgs(rawArgs);
  } else {
    const schema = BASELINE_SIMPLE_SCHEMAS[toolName as SimpleToolKind];
    if (schema) {
      const parsed = schema.safeParse(omitNullArgs(rawArgs));
      if (parsed.success) {
        toolCall = {
          kind: toolName as SimpleToolKind,
          toolName,
          args: parsed.data,
        } as OmpTrackedToolCall;
      } else {
        toolCall = { kind: "unknown", toolName, args: rawArgs ?? null };
      }
    } else {
      toolCall = { kind: "unknown", toolName, args: rawArgs ?? null };
    }
  }
  return typeof intent === "string" ? { ...toolCall, intent } : toolCall;
}

function baselineOmpResolveToolCallName(
  toolCall: OmpTrackedToolCall,
  result?: OmpToolResult,
): string {
  if (
    (toolCall.kind === "read" || toolCall.kind === "write") &&
    toolCall.args.path.startsWith("xd://")
  ) {
    return toolCall.args.path.slice("xd://".length).split(/[/?#]/, 1)[0] || toolCall.toolName;
  }
  if (toolCall.kind === "write" && result && typeof result !== "string") {
    const xdev = BaselineXdevExecuteDetailsSchema.safeParse(result.details?.xdev);
    if (xdev.success) return xdev.data.tool;
  }
  return toolCall.toolName;
}

function baselineOmpMapWriteDetail(
  args: { path: string; content: string },
  result: OmpToolResult,
): ToolCallDetail {
  if (result && typeof result !== "string" && result.details && "xdev" in result.details) {
    const xdev = BaselineXdevExecuteDetailsSchema.safeParse(result.details.xdev);
    if (xdev.success) {
      return {
        type: "unknown",
        input: xdev.data.args ?? null,
        output: { ...result, details: xdev.data.inner ?? null },
      };
    }
    return { type: "unknown", input: args, output: result };
  }
  if (args.path.startsWith("xd://")) {
    return {
      type: "plain_text",
      label: args.path.slice("xd://".length).split(/[/?#]/, 1)[0],
      text: baselineExtractText(result),
    };
  }
  return { type: "write", filePath: args.path, content: args.content };
}

function baselineOmpMapToolDetail(
  toolCall: OmpTrackedToolCall,
  result?: OmpToolResult,
): ToolCallDetail {
  if (toolCall.kind === "write") {
    return baselineOmpMapWriteDetail(toolCall.args, result ?? null);
  }
  return optimizedOmpMapToolDetail(toolCall, result);
}

// Baseline OmpHistoryMapper toolResult loop (pre-optimization: Zod parse + unconditional toolFailureMessage)
async function baselineOmpHistoryMapMessages(messages: readonly OmpAgentMessage[]) {
  const pending = new Map<string, OmpTrackedToolCall>();
  const events: unknown[] = [];
  for (const message of messages) {
    if (message.role === "assistant") {
      for (const content of message.content) {
        if (content.type === "toolCall") {
          const tracked = baselineOmpParseToolArgs(content.name, content.arguments, content.intent);
          pending.set(content.id, tracked);
          const detail = baselineOmpMapToolDetail(tracked, null);
          events.push({
            type: "timeline",
            provider: "omp",
            item: withOmpToolIntent(
              {
                type: "tool_call",
                callId: content.id,
                name: baselineOmpResolveToolCallName(tracked, null),
                status: "running",
                detail,
                error: null,
              },
              tracked,
            ),
          });
        }
      }
    } else if (message.role === "toolResult") {
      const tracked =
        pending.get(message.toolCallId) ?? baselineOmpParseToolArgs(message.toolName, null);
      pending.delete(message.toolCallId);
      const { result } = splitOmpToolResultImages(
        baselineOmpParseToolResult({ content: message.content, details: message.details }),
      );
      const detail = baselineOmpMapToolDetail(tracked, result);
      const isError = isOmpToolFailure(tracked, result, Boolean(message.isError));
      const errorText = baselineOmpToolFailureMessage(result);
      events.push({
        type: "timeline",
        provider: "omp",
        item: withOmpToolIntent(
          isError
            ? {
                type: "tool_call",
                callId: message.toolCallId,
                name: baselineOmpResolveToolCallName(tracked, result),
                status: "failed",
                detail,
                error: errorText,
              }
            : {
                type: "tool_call",
                callId: message.toolCallId,
                name: baselineOmpResolveToolCallName(tracked, result),
                status: "completed",
                detail,
                error: null,
              },
          tracked,
        ),
      });
    }
  }
  return events;
}

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline: Pi tool-call-mapper.ts
// ---------------------------------------------------------------------------

const BaselinePiImageSchema = z.object({
  type: z.literal("image"),
  data: z.string().min(1),
  mimeType: z.string().optional(),
});
const BaselinePiDetailsSchema = z.object({ diff: z.string().optional() }).passthrough();
const BaselinePiResultObjectSchema = z
  .object({
    output: z.string().optional(),
    stdout: z.string().optional(),
    text: z.string().optional(),
    content: z.array(BaselineOmpContentSchema).optional(),
    exitCode: z.number().optional(),
    code: z.number().optional(),
    details: BaselinePiDetailsSchema.optional(),
  })
  .passthrough();
const BaselinePiResultSchema = z.union([z.string(), BaselinePiResultObjectSchema, z.null()]);

function baselinePiParseToolResult(rawResult: unknown): PiToolResult {
  const parsed = BaselinePiResultSchema.safeParse(rawResult);
  return parsed.success ? (parsed.data as PiToolResult) : null;
}

function baselinePiToImageOutput(block: unknown): ProviderImageOutput | null {
  const parsed = BaselinePiImageSchema.safeParse(block);
  if (!parsed.success) return null;
  return { data: parsed.data.data, mimeType: parsed.data.mimeType ?? null };
}

function baselinePiWithoutImageData(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(baselinePiWithoutImageData);
  if (value === null || typeof value !== "object") return value;
  const image = baselinePiToImageOutput(value);
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      image && key === "data" ? "[image]" : baselinePiWithoutImageData(child),
    ]),
  );
}

function baselinePiSplitImages(result: PiToolResult): {
  images: ProviderImageOutput[];
  result: PiToolResult;
} {
  if (!result || typeof result === "string" || !result.content) {
    return { images: [], result };
  }
  const images: ProviderImageOutput[] = [];
  let replaced = false;
  const content = result.content.map((block) => {
    const image = baselinePiToImageOutput(block);
    if (image) {
      images.push(image);
      replaced = true;
      return { type: "text" as const, text: "[image]" };
    }
    return block;
  });
  if (!replaced) {
    return { images: [], result };
  }
  return {
    images,
    result: {
      ...result,
      content,
      ...(result.structuredContent === undefined
        ? {}
        : { structuredContent: baselinePiWithoutImageData(result.structuredContent) }),
    },
  };
}

function baselinePiParseToolArgs(toolName: string, rawArgs: unknown): PiTrackedToolCall {
  if (toolName === "edit") {
    return baselineParseEditArgs(rawArgs);
  }
  const schema = BASELINE_SIMPLE_SCHEMAS[toolName as SimpleToolKind];
  if (schema) {
    const parsed = schema.safeParse(omitNullArgs(rawArgs));
    if (parsed.success) {
      return { kind: toolName as SimpleToolKind, toolName, args: parsed.data } as PiTrackedToolCall;
    }
  }
  return { kind: "unknown", toolName, args: rawArgs ?? null };
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

interface ToolCase {
  name: string;
  args: unknown;
  intent?: unknown;
  result: unknown;
}

const TOOL_CASES: ToolCase[] = [
  {
    name: "bash",
    args: { command: "git status --short", timeout: null },
    intent: "Check repository status",
    result: {
      content: [{ type: "text", text: "M src/index.ts\nM package.json\n" }],
      exitCode: 0,
    },
  },
  {
    name: "read",
    args: { path: "src/server/index.ts", offset: 1, limit: 200 },
    result: {
      content: [
        { type: "text", text: "export const VERSION = '1.0.0';\n", extraKey: "stripped" },
        { type: "resource", uri: "file:///a" },
      ],
    },
  },
  {
    name: "edit",
    args: {
      path: "src/app.ts",
      edits: [{ oldText: "const a = 1;", newText: "const a = 2;", extra: true }],
    },
    result: {
      content: [{ type: "text", text: "Updated src/app.ts" }],
      details: { diff: "-const a = 1;\n+const a = 2;" },
    },
  },
  {
    name: "edit",
    args: { path: "src/legacy.ts", old_string: "foo", new_string: "bar" },
    result: { details: { diff: "-foo\n+bar" } },
  },
  {
    name: "write",
    args: { path: "src/new.ts", content: "export default 42;\n" },
    result: {
      content: [{ type: "text", text: "ok" }],
      details: {
        xdev: {
          tool: "  browser_click  ",
          mode: "execute",
          args: { selector: "#submit" },
          inner: { clicked: true },
        },
      },
    },
  },
  {
    name: "write",
    args: { path: "xd://browser_open/page?id=1", content: "{}" },
    result: { content: [{ type: "text", text: "opened" }] },
  },
  {
    name: "find",
    args: { pattern: "*.test.ts", path: "src", limit: null },
    result: "src/a.test.ts\nsrc/b.test.ts",
  },
  {
    name: "grep",
    args: {
      pattern: "safeParse",
      path: "src",
      glob: "*.ts",
      ignoreCase: true,
      literal: false,
      context: 2,
      limit: 50,
    },
    result: { content: [{ type: "text", text: "a.ts:1:safeParse" }] },
  },
  {
    name: "ls",
    args: { path: null, limit: 100 },
    result: { stdout: "a.ts\nb.ts\n" },
  },
  {
    name: "custom_mcp_tool",
    args: { query: "status", nested: { ok: true } },
    result: {
      content: [
        { type: "text", text: "screenshot taken" },
        { type: "image", data: "iVBORw0KGgoAAAANSUhEUg==", mimeType: "image/png" },
      ],
      structuredContent: {
        capture: { type: "image", data: "iVBORw0KGgoAAAANSUhEUg==", mimeType: "image/png" },
        id: "cap-1",
      },
    },
  },
  {
    name: "bash",
    args: { command: "bad", timeout: Number.NaN },
    result: { content: "not-an-array" },
  },
  {
    name: "read",
    args: { path: "src/x.ts", offset: undefined, limit: 10 },
    result: null,
  },
];

const LARGE_NON_ERROR_OUTPUT = `${"line of build output with details and file paths src/server/agent/index.ts\n".repeat(40_000)}`;
const LARGE_ERROR_OUTPUT = `\n   \n\t\nError: compilation failed in module A\n${"  at stackFrame (file.ts:10:5)\n".repeat(10_000)}`;

const FAILURE_CASES: OmpToolResult[] = [
  { details: { error: "First line of error\nSecond line\nThird line" } },
  { details: { error: { message: "Structured host error\ndetails" } } },
  { content: [{ type: "text", text: "some log\nCommand exited with code 127\ntrailing" }] },
  { content: [{ type: "text", text: LARGE_ERROR_OUTPUT }] },
  { exitCode: 2 },
  null,
];

function buildOmpHistoryMessages(largeNonErrorCount: number): OmpAgentMessage[] {
  const messages: OmpAgentMessage[] = [];
  for (let i = 0; i < largeNonErrorCount; i += 1) {
    const id = `call-${i}`;
    const c = TOOL_CASES[i % TOOL_CASES.length];
    messages.push({
      role: "assistant",
      content: [
        {
          type: "toolCall",
          id,
          name: c.name,
          arguments: (c.args ?? {}) as Record<string, unknown>,
          ...(typeof c.intent === "string" ? { intent: c.intent } : {}),
        },
      ],
    });
    const isLarge = i % 4 === 0;
    const isErr = i % 10 === 9;
    messages.push({
      role: "toolResult",
      toolCallId: id,
      toolName: c.name,
      content: [
        {
          type: "text",
          text: isErr
            ? LARGE_ERROR_OUTPUT
            : isLarge
              ? LARGE_NON_ERROR_OUTPUT
              : `short output #${i}\nline 2`,
        },
      ],
      isError: isErr,
      timestamp: 1700000000000 + i,
    });
  }
  return messages;
}

// ---------------------------------------------------------------------------
// Equivalence assertions
// ---------------------------------------------------------------------------

async function verifyEquivalence(): Promise<void> {
  for (const tc of TOOL_CASES) {
    const baseOmpCall = baselineOmpParseToolArgs(tc.name, tc.args, tc.intent);
    const optOmpCall = optimizedOmpParseToolArgs(tc.name, tc.args, tc.intent);
    assert.deepEqual(optOmpCall, baseOmpCall, `OMP parseToolArgs mismatch for ${tc.name}`);

    const baseOmpRes = baselineOmpParseToolResult(tc.result);
    const optOmpRes = optimizedOmpParseToolResult(tc.result);
    assert.deepEqual(optOmpRes, baseOmpRes, `OMP parseToolResult mismatch for ${tc.name}`);

    assert.equal(
      optimizedOmpResolveToolCallName(optOmpCall, optOmpRes),
      baselineOmpResolveToolCallName(baseOmpCall, baseOmpRes),
      `OMP resolveToolCallName mismatch for ${tc.name}`,
    );
    assert.deepEqual(
      optimizedOmpMapToolDetail(optOmpCall, optOmpRes),
      baselineOmpMapToolDetail(baseOmpCall, baseOmpRes),
      `OMP mapToolDetail mismatch for ${tc.name}`,
    );

    const basePiCall = baselinePiParseToolArgs(tc.name, tc.args);
    const optPiCall = optimizedPiParseToolArgs(tc.name, tc.args);
    assert.deepEqual(optPiCall, basePiCall, `Pi parseToolArgs mismatch for ${tc.name}`);

    const basePiRes = baselinePiParseToolResult(tc.result);
    const optPiRes = optimizedPiParseToolResult(tc.result);
    assert.deepEqual(optPiRes, basePiRes, `Pi parseToolResult mismatch for ${tc.name}`);

    const basePiSplit = baselinePiSplitImages(basePiRes);
    const optPiSplit = optimizedPiSplitImages(optPiRes);
    assert.deepEqual(optPiSplit, basePiSplit, `Pi splitPiToolResultImages mismatch for ${tc.name}`);

    assert.deepEqual(
      optimizedPiMapToolDetail(optPiCall, optPiSplit.result),
      optimizedPiMapToolDetail(basePiCall, basePiSplit.result),
      `Pi mapToolDetail mismatch for ${tc.name}`,
    );
  }

  for (const failure of FAILURE_CASES) {
    assert.equal(
      optimizedOmpToolFailureMessage(failure),
      baselineOmpToolFailureMessage(failure),
      "OMP toolFailureMessage mismatch",
    );
  }

  const historyMessages = buildOmpHistoryMessages(20);
  const baseHistory = await baselineOmpHistoryMapMessages(historyMessages);
  const optHistory = await new OmpHistoryMapper("omp").mapMessages(historyMessages);
  assert.deepEqual(optHistory, baseHistory, "OmpHistoryMapper.mapMessages mismatch");
}

// ---------------------------------------------------------------------------
// Paired benchmark runner
// ---------------------------------------------------------------------------

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

async function runPaired(
  label: string,
  iterations: number,
  rounds: number,
  baselineFn: () => void | Promise<void>,
  optimizedFn: () => void | Promise<void>,
): Promise<void> {
  // Warmup
  for (let i = 0; i < 3; i += 1) {
    await baselineFn();
    await optimizedFn();
  }

  const baseTimes: number[] = [];
  const optTimes: number[] = [];

  for (let r = 0; r < rounds; r += 1) {
    if (r % 2 === 0) {
      const t0 = performance.now();
      for (let i = 0; i < iterations; i += 1) await baselineFn();
      baseTimes.push(performance.now() - t0);

      const t1 = performance.now();
      for (let i = 0; i < iterations; i += 1) await optimizedFn();
      optTimes.push(performance.now() - t1);
    } else {
      const t1 = performance.now();
      for (let i = 0; i < iterations; i += 1) await optimizedFn();
      optTimes.push(performance.now() - t1);

      const t0 = performance.now();
      for (let i = 0; i < iterations; i += 1) await baselineFn();
      baseTimes.push(performance.now() - t0);
    }
  }

  const baseMed = median(baseTimes);
  const optMed = median(optTimes);
  const speedup = baseMed / optMed;
  console.log(
    `${label}: baseline=${baseMed.toFixed(2)}ms optimized=${optMed.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
  );
}

async function main(): Promise<void> {
  await verifyEquivalence();
  console.log("Equivalence assertions passed (assert.deepEqual).");

  const historyMessages = buildOmpHistoryMessages(40);
  let sink = 0;

  await runPaired(
    "OMP tool-call parse+resolve+detail (12 cases x 2,000)",
    2_000,
    9,
    () => {
      for (const tc of TOOL_CASES) {
        const call = baselineOmpParseToolArgs(tc.name, tc.args, tc.intent);
        const res = baselineOmpParseToolResult(tc.result);
        const name = baselineOmpResolveToolCallName(call, res);
        const detail = baselineOmpMapToolDetail(call, res);
        sink += name.length + detail.type.length;
      }
    },
    () => {
      for (const tc of TOOL_CASES) {
        const call = optimizedOmpParseToolArgs(tc.name, tc.args, tc.intent);
        const res = optimizedOmpParseToolResult(tc.result);
        const name = optimizedOmpResolveToolCallName(call, res);
        const detail = optimizedOmpMapToolDetail(call, res);
        sink += name.length + detail.type.length;
      }
    },
  );

  await runPaired(
    "Pi tool-call parse+splitImages+detail (12 cases x 2,000)",
    2_000,
    9,
    () => {
      for (const tc of TOOL_CASES) {
        const call = baselinePiParseToolArgs(tc.name, tc.args);
        const res = baselinePiParseToolResult(tc.result);
        const split = baselinePiSplitImages(res);
        const detail = optimizedPiMapToolDetail(call, split.result);
        sink += split.images.length + detail.type.length;
      }
    },
    () => {
      for (const tc of TOOL_CASES) {
        const call = optimizedPiParseToolArgs(tc.name, tc.args);
        const res = optimizedPiParseToolResult(tc.result);
        const split = optimizedPiSplitImages(res);
        const detail = optimizedPiMapToolDetail(call, split.result);
        sink += split.images.length + detail.type.length;
      }
    },
  );

  await runPaired(
    "OMP toolFailureMessage on large error output (200x)",
    200,
    9,
    () => {
      for (const f of FAILURE_CASES) {
        sink += baselineOmpToolFailureMessage(f).length;
      }
    },
    () => {
      for (const f of FAILURE_CASES) {
        sink += optimizedOmpToolFailureMessage(f).length;
      }
    },
  );

  await runPaired(
    "OmpHistoryMapper.mapMessages (40 tool calls incl. 3MB non-error outputs, 10x)",
    10,
    9,
    async () => {
      const events = await baselineOmpHistoryMapMessages(historyMessages);
      sink += events.length;
    },
    async () => {
      const events = await new OmpHistoryMapper("omp").mapMessages(historyMessages);
      sink += events.length;
    },
  );

  if (sink === -1) console.log(sink);
}

await main();
