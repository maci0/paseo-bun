import assert from "node:assert/strict";
import { z } from "../paseo/node_modules/zod/index.js";
import type { AgentTimelineItem } from "../paseo/packages/server/src/server/agent/agent-sdk-types.ts";
import {
  handleOmpHostToolRuntimeEvent,
  type OmpHostToolRouter,
} from "../paseo/packages/server/src/server/agent/providers/omp/host-tools.ts";
import {
  ompReplayedTurns,
  ompReplyStep,
} from "../paseo/packages/server/src/server/agent/providers/omp/metrics.ts";
import {
  type OmpAgentMessage,
  type OmpImageContent,
  OmpImageContentSchema,
  type OmpRpcHostToolCallRequest,
  OmpRpcHostToolCallRequestSchema,
  OmpRpcHostToolCancelRequestSchema,
  type OmpRpcHostToolResult,
  OmpRpcHostToolUpdateSchema,
  type OmpSessionState,
  type OmpTodoItem,
  type OmpTodoPhase,
  OmpTodoPhaseSchema,
  OmpTodoReminderEventSchema,
} from "../paseo/packages/server/src/server/agent/providers/omp/rpc-types.ts";
import type { OmpRuntimeSession } from "../paseo/packages/server/src/server/agent/providers/omp/runtime.ts";
import {
  mapOmpTodoReminderEvent,
  mapOmpTodoState,
  mapOmpTodoToolResult,
} from "../paseo/packages/server/src/server/agent/providers/omp/todo-mapper.ts";
import type { OmpToolResult } from "../paseo/packages/server/src/server/agent/providers/omp/tool-call-detail.ts";
import { splitOmpToolResultImages } from "../paseo/packages/server/src/server/agent/providers/omp/tool-result-images.ts";
import {
  type MeasuredStep,
  ReplayedTurns,
  type TurnMessageReader,
} from "../paseo/packages/server/src/server/agent/providers/turn-metrics.ts";

// ---------------------------------------------------------------------------
// 1. Exact pre-optimization baseline: OMP metrics (Zod schemas)
// ---------------------------------------------------------------------------

const baselineCount = z.number().nonnegative().optional().catch(undefined);
const baselineLabel = z.string().min(1).optional().catch(undefined);

const BaselineOmpUsageSchema = z.object({
  input: z.number().nonnegative(),
  output: z.number().nonnegative(),
  cacheRead: z.number().nonnegative(),
  cacheWrite: z.number().nonnegative(),
  cost: z.object({ total: z.number().nonnegative() }).optional().catch(undefined),
});

const BaselineOmpReplyMetricsSchema = z.object({
  model: baselineLabel,
  upstreamModel: baselineLabel,
  usage: BaselineOmpUsageSchema.optional().catch(undefined),
  timestamp: baselineCount,
  duration: baselineCount,
  ttft: baselineCount,
  completedAt: baselineCount,
  stopReason: baselineLabel,
  errorMessage: z.string().nullable().optional().catch(undefined),
});

const BaselineOmpPromptMetricsSchema = z.object({ timestamp: baselineCount });
const BASELINE_UNFINISHED_STOP_REASONS = new Set(["toolUse", "error", "aborted"]);

function baselineOmpReplyStep(message: OmpAgentMessage): MeasuredStep | null {
  if (message.role !== "assistant") return null;
  const reply = BaselineOmpReplyMetricsSchema.parse(message);
  const usage = reply.usage;
  const endedAt =
    reply.completedAt ??
    (reply.timestamp !== undefined && reply.duration !== undefined
      ? reply.timestamp + reply.duration
      : undefined);
  return {
    model: reply.upstreamModel ?? reply.model ?? null,
    tokens: usage
      ? {
          input: usage.input,
          output: usage.output,
          cacheRead: usage.cacheRead,
          cacheWrite: usage.cacheWrite,
        }
      : null,
    costUsd: usage?.cost?.total ?? null,
    durationMs: reply.duration ?? null,
    ttftMs: reply.ttft ?? null,
    endedAt: endedAt ?? null,
  };
}

function baselineIsFinalReply(message: OmpAgentMessage): boolean {
  if (message.role !== "assistant" || message.errorMessage) return false;
  return !BASELINE_UNFINISHED_STOP_REASONS.has(message.stopReason ?? "");
}

const baselineReader: TurnMessageReader<OmpAgentMessage> = {
  prompt: (message) =>
    message.role === "user"
      ? { startedAt: BaselineOmpPromptMetricsSchema.parse(message).timestamp ?? null }
      : null,
  reply: (message) => {
    const step = baselineOmpReplyStep(message);
    return step
      ? {
          step,
          final: baselineIsFinalReply(message),
          endedOnTools: message.role === "assistant" && message.stopReason === "toolUse",
        }
      : null;
  },
};

function baselineOmpReplayedTurns(): ReplayedTurns<OmpAgentMessage> {
  return new ReplayedTurns(baselineReader);
}

// ---------------------------------------------------------------------------
// 2. Exact pre-optimization baseline: OMP todo-mapper (ZodArray per call)
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function baselineResultDetails(result: OmpToolResult): Record<string, unknown> | null {
  if (typeof result === "string" || result === null) return null;
  return isRecord(result.details) ? result.details : null;
}

function baselineNormalizeOmpTodoStatus(status: OmpTodoItem["status"]) {
  if (status === "completed") return "completed" as const;
  if (status === "in_progress") return "in_progress" as const;
  return "pending" as const;
}

function baselineMapOmpTodoItems(items: readonly OmpTodoItem[]): AgentTimelineItem | null {
  if (items.length === 0) return null;
  return {
    type: "todo",
    items: items
      .filter((item) => item.status !== "abandoned")
      .map((item) => ({
        text:
          item.status === "blocked"
            ? `${item.content} (${item.blocker ? `blocked: ${item.blocker}` : "blocked"})`
            : item.content,
        status: baselineNormalizeOmpTodoStatus(item.status),
        completed: item.status === "completed",
      })),
  };
}

function baselineMapOmpTodoPhases(phases: readonly OmpTodoPhase[]): AgentTimelineItem | null {
  const todos = phases.flatMap((phase) => phase.tasks);
  return baselineMapOmpTodoItems(todos);
}

function baselineMapOmpTodoToolResult(result: OmpToolResult): AgentTimelineItem | null {
  const details = baselineResultDetails(result);
  const phases = OmpTodoPhaseSchema.array().safeParse(details?.phases);
  return phases.success ? baselineMapOmpTodoPhases(phases.data) : null;
}

function baselineMapOmpTodoReminderEvent(event: unknown): AgentTimelineItem | null {
  const parsed = OmpTodoReminderEventSchema.safeParse(event);
  return parsed.success ? baselineMapOmpTodoItems(parsed.data.todos) : null;
}

function baselineMapOmpTodoState(state: OmpSessionState): AgentTimelineItem[] {
  const phases = OmpTodoPhaseSchema.array().safeParse(state.todoPhases);
  if (!phases.success) return [];
  const item = baselineMapOmpTodoPhases(phases.data);
  return item ? [item] : [];
}

// ---------------------------------------------------------------------------
// 3. Exact pre-optimization baseline: OMP tool-result-images (Zod safeParse)
// ---------------------------------------------------------------------------

function baselineSplitOmpToolResultImages(result: OmpToolResult): {
  result: OmpToolResult;
  images: OmpImageContent[];
} {
  const images: OmpImageContent[] = [];
  if (
    !result ||
    typeof result === "string" ||
    !result.content?.some((block) => block.type === "image")
  ) {
    return { result, images };
  }

  const content = result.content.map((block) => {
    if (block.type !== "image") return block;
    const image = OmpImageContentSchema.safeParse(block);
    if (image.success) images.push(image.data);
    return { type: "text", text: "[image]" };
  });
  return { result: { ...result, content }, images };
}

// ---------------------------------------------------------------------------
// 4. Exact pre-optimization baseline: OMP host-tools (3-schema waterfall)
// ---------------------------------------------------------------------------

function baselineIsOmpHostToolEventType(type: string): boolean {
  return type === "host_tool_call" || type === "host_tool_cancel" || type === "host_tool_update";
}

function baselineHandleOmpHostToolRuntimeEvent(
  event: unknown,
  router: OmpHostToolRouter | undefined,
  runtimeSession: OmpRuntimeSession,
  logger: { debug: (...args: unknown[]) => void },
): boolean {
  if (
    !isRecord(event) ||
    typeof event.type !== "string" ||
    !baselineIsOmpHostToolEventType(event.type)
  ) {
    return false;
  }

  const call = OmpRpcHostToolCallRequestSchema.safeParse(event);
  if (call.success) {
    if (!router) {
      runtimeSession.sendHostToolResult({
        type: "host_tool_result",
        id: call.data.id,
        result: {
          content: [
            {
              type: "text",
              text: `Host tool "${call.data.toolName}" was called before Paseo tools were registered`,
            },
          ],
          details: {},
          isError: true,
        },
        isError: true,
      });
      return true;
    }
    router.handleCall(call.data);
    return true;
  }

  const cancel = OmpRpcHostToolCancelRequestSchema.safeParse(event);
  if (cancel.success) {
    router?.handleCancel(cancel.data.targetId);
    return true;
  }

  const update = OmpRpcHostToolUpdateSchema.safeParse(event);
  if (update.success) {
    logger.debug({ id: update.data.id }, "Ignoring unexpected inbound OMP host tool update");
    return true;
  }

  logger.debug({ event }, "Dropped malformed OMP host tool frame");
  return true;
}

// ---------------------------------------------------------------------------
// Synthetic datasets
// ---------------------------------------------------------------------------

function buildOmpMessages(count: number): OmpAgentMessage[] {
  const messages: OmpAgentMessage[] = [];
  let ts = 1_700_000_000_000;
  for (let i = 0; i < count; i++) {
    const mod = i % 5;
    if (mod === 0) {
      messages.push({
        role: "user",
        content: `prompt ${i}`,
        timestamp: i % 25 === 0 ? "bad-ts" : ts,
      } as unknown as OmpAgentMessage);
      ts += 50;
    } else if (mod === 1 || mod === 3) {
      const malformed = i % 20 === 1;
      messages.push({
        role: "assistant",
        content: [{ type: "text", text: `step ${i}` }],
        model: "claude-sonnet-4-6",
        upstreamModel: i % 2 === 0 ? "claude-sonnet-4-6-20260101" : "",
        stopReason: mod === 1 ? "toolUse" : "stop",
        usage: malformed
          ? { input: -1, output: 100, cacheRead: 0, cacheWrite: 0, cost: { total: 0.01 } }
          : {
              input: 1200 + (i % 500),
              output: 400 + (i % 200),
              cacheRead: 3000,
              cacheWrite: 100,
              cost: i % 15 === 0 ? { total: Number.NaN } : { total: 0.0125 },
            },
        timestamp: ts,
        duration: malformed ? Number.POSITIVE_INFINITY : 1500 + (i % 400),
        ttft: malformed ? "fast" : 250 + (i % 100),
        completedAt: i % 3 === 0 ? ts + 1600 : undefined,
        extraKey: i,
      } as unknown as OmpAgentMessage);
      ts += 1800;
    } else if (mod === 2) {
      messages.push({
        role: "toolResult",
        toolCallId: `tc-${i}`,
        toolName: "bash",
        content: [{ type: "text", text: "ok" }],
      } as OmpAgentMessage);
      ts += 200;
    } else {
      messages.push({
        role: "assistant",
        content: [{ type: "text", text: `final ${i}` }],
        model: "gpt-5.4",
        stopReason: "stop",
        usage: {
          input: 2000,
          output: 800,
          cacheRead: 4000,
          cacheWrite: 0,
          cost: { total: 0.025 },
        },
        timestamp: ts,
        duration: 2100,
        ttft: 310,
        completedAt: ts + 2150,
      } as unknown as OmpAgentMessage);
      ts += 2500;
    }
  }
  return messages;
}

function buildTodoWorkloads(count: number): {
  toolResults: OmpToolResult[];
  reminders: unknown[];
  states: OmpSessionState[];
} {
  const toolResults: OmpToolResult[] = [];
  const reminders: unknown[] = [];
  const states: OmpSessionState[] = [];
  for (let i = 0; i < count; i++) {
    const malformed = i % 10 === 9;
    const phases = malformed
      ? [{ name: "Bad", tasks: [{ content: 123, status: "pending" }] }]
      : [
          {
            name: "Phase 1",
            extraPhaseKey: i,
            tasks: [
              { content: `Task A-${i}`, status: "completed" },
              { content: `Task B-${i}`, status: "in_progress", extraTaskKey: true },
              { content: `Task C-${i}`, status: "blocked", blocker: i % 2 === 0 ? "review" : "" },
              { content: `Task D-${i}`, status: "abandoned" },
            ],
          },
          {
            name: "Phase 2",
            tasks: [
              { content: `Task E-${i}`, status: "pending" },
              { content: `Task F-${i}`, status: "pending" },
            ],
          },
        ];
    toolResults.push({ content: [], details: { phases } } as unknown as OmpToolResult);
    reminders.push(
      malformed
        ? { type: "todo_reminder", todos: [{ content: "bad", status: "nope" }] }
        : {
            type: "todo_reminder",
            extraEventKey: i,
            todos: [
              { content: `Rem A-${i}`, status: "in_progress" },
              { content: `Rem B-${i}`, status: "blocked", blocker: "ci" },
              { content: `Rem C-${i}`, status: "abandoned" },
            ],
          },
    );
    states.push({
      isStreaming: false,
      isCompacting: false,
      sessionId: `s-${i}`,
      messageCount: i,
      queuedMessageCount: 0,
      todoPhases: phases,
    });
  }
  return { toolResults, reminders, states };
}

function buildImageToolResults(totalBlocks: number): OmpToolResult[] {
  const results: OmpToolResult[] = [];
  let blocks = 0;
  let idx = 0;
  while (blocks < totalBlocks) {
    const mod = idx % 4;
    if (mod === 0 || mod === 1) {
      // Text-only tool results (fast path)
      const content = [
        { type: "text", text: `line ${idx}a` },
        { type: "text", text: `line ${idx}b` },
      ];
      results.push({ content } as unknown as OmpToolResult);
      blocks += content.length;
    } else if (mod === 2) {
      // Mixed text + valid images with unknown keys
      const content = [
        { type: "text", text: `caption ${idx}` },
        { type: "image", data: "aGVsbG8=", mimeType: "image/png", extra: idx },
        { type: "image", data: "blob:sha256:0000", mimeType: "image/webp" },
      ];
      results.push({ content, details: { idx } } as unknown as OmpToolResult);
      blocks += content.length;
    } else {
      // Mixed text + valid + malformed image
      const content = [
        { type: "image", data: "aGVsbG8=", mimeType: "image/jpeg" },
        { type: "image", data: 12345, mimeType: "image/png" },
        { type: "text", text: `tail ${idx}` },
      ];
      results.push({ content } as unknown as OmpToolResult);
      blocks += content.length;
    }
    idx++;
  }
  return results;
}

function buildHostToolEvents(count: number): unknown[] {
  const events: unknown[] = [];
  for (let i = 0; i < count; i++) {
    const mod = i % 10;
    if (mod < 4) {
      events.push({
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", delta: "hi" },
      });
    } else if (mod === 4 || mod === 5) {
      events.push({
        type: "host_tool_call",
        id: `call-${i}`,
        toolCallId: `tc-${i}`,
        toolName: "create_agent",
        arguments: { prompt: `task ${i}`, nested: { n: i } },
        extra: true,
      });
    } else if (mod === 6 || mod === 7) {
      events.push({
        type: "host_tool_cancel",
        id: `cancel-${i}`,
        targetId: `call-${i - 2}`,
      });
    } else if (mod === 8) {
      events.push({
        type: "host_tool_update",
        id: `upd-${i}`,
        partialResult: {
          content: [
            { type: "text", text: "running", extra: 1 },
            { type: "text", text: "still running" },
          ],
          details: { step: i },
          isError: false,
        },
      });
    } else {
      events.push(
        i % 20 === 9
          ? {
              type: "host_tool_call",
              id: `bad-${i}`,
              toolCallId: "t",
              toolName: "n",
              arguments: [],
            }
          : {
              type: "host_tool_update",
              id: `bad-u-${i}`,
              partialResult: { content: [{ type: "text", text: 999 }] },
            },
      );
    }
  }
  return events;
}

// ---------------------------------------------------------------------------
// Harness helpers
// ---------------------------------------------------------------------------

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function benchPaired(
  baseFn: () => unknown,
  optFn: () => unknown,
  warmups = 3,
  runs = 11,
): { baseMs: number; optMs: number } {
  for (let i = 0; i < warmups; i++) {
    baseFn();
    optFn();
  }
  const baseSamples: number[] = [];
  const optSamples: number[] = [];
  for (let i = 0; i < runs; i++) {
    if (i % 2 === 0) {
      const t0 = performance.now();
      baseFn();
      baseSamples.push(performance.now() - t0);
      const t1 = performance.now();
      optFn();
      optSamples.push(performance.now() - t1);
    } else {
      const t1 = performance.now();
      optFn();
      optSamples.push(performance.now() - t1);
      const t0 = performance.now();
      baseFn();
      baseSamples.push(performance.now() - t0);
    }
  }
  return { baseMs: median(baseSamples), optMs: median(optSamples) };
}

function runReplay(
  messages: readonly OmpAgentMessage[],
  factory: () => ReplayedTurns<OmpAgentMessage>,
) {
  const turns = factory();
  const emitted: unknown[] = [];
  for (let i = 0; i < messages.length; i++) {
    const metrics = turns.observe(messages[i]!);
    if (metrics.length > 0) emitted.push(metrics);
  }
  const tail = turns.end();
  if (tail.length > 0) emitted.push(tail);
  return { emitted, lastReply: turns.lastReply };
}

function runHostToolBatch(
  events: readonly unknown[],
  handler: typeof handleOmpHostToolRuntimeEvent,
  recordTrace: boolean,
) {
  const calls: string[] = [];
  const cancels: string[] = [];
  const missingResults: OmpRpcHostToolResult[] = [];
  const debugLogs: unknown[] = [];
  let handled = 0;

  const router = {
    handleCall: (req: OmpRpcHostToolCallRequest) => {
      if (recordTrace) calls.push(`${req.id}:${req.toolName}`);
    },
    handleCancel: (targetId: string) => {
      if (recordTrace) cancels.push(targetId);
    },
  } as unknown as OmpHostToolRouter;

  const runtimeSession = {
    sendHostToolResult: (result: OmpRpcHostToolResult) => {
      if (recordTrace) missingResults.push(result);
    },
  } as unknown as OmpRuntimeSession;

  const logger = {
    debug: (obj: unknown, msg: string) => {
      if (recordTrace) debugLogs.push([obj, msg]);
    },
  } as unknown as Parameters<typeof handleOmpHostToolRuntimeEvent>[3];

  for (let i = 0; i < events.length; i++) {
    if (handler(events[i], i % 50 === 4 ? undefined : router, runtimeSession, logger)) {
      handled++;
    }
  }
  return { handled, calls, cancels, missingResults, debugLogs };
}

function report(label: string, baseMs: number, optMs: number): void {
  console.log(
    `${label.padEnd(40)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(7)}ms | ${(baseMs / optMs).toFixed(2).padStart(7)}x`,
  );
}

function main() {
  console.log("OMP Metrics, Todo Mapper, Tool-Result Images & Host Tools Benchmark (paired)");
  console.log("=".repeat(88));

  // 1a. ompReplyStep (10k messages)
  const messages = buildOmpMessages(10_000);
  const baseSteps = messages.map((m) => baselineOmpReplyStep(m));
  const optSteps = messages.map((m) => ompReplyStep(m));
  assert.deepEqual(optSteps, baseSteps, "Equivalence failed for ompReplyStep");

  const replyStepRes = benchPaired(
    () => {
      let c = 0;
      for (let i = 0; i < messages.length; i++) {
        if (baselineOmpReplyStep(messages[i]!) !== null) c++;
      }
      return c;
    },
    () => {
      let c = 0;
      for (let i = 0; i < messages.length; i++) {
        if (ompReplyStep(messages[i]!) !== null) c++;
      }
      return c;
    },
  );
  report("ompReplyStep (10k messages)", replyStepRes.baseMs, replyStepRes.optMs);

  // 1b. ompReplayedTurns (10k messages)
  const baseReplay = runReplay(messages, baselineOmpReplayedTurns);
  const optReplay = runReplay(messages, ompReplayedTurns);
  assert.deepEqual(optReplay, baseReplay, "Equivalence failed for ompReplayedTurns");

  const replayRes = benchPaired(
    () => runReplay(messages, baselineOmpReplayedTurns),
    () => runReplay(messages, ompReplayedTurns),
  );
  report("ompReplayedTurns (10k messages)", replayRes.baseMs, replayRes.optMs);

  // 2. todo-mapper (5k todo lists across toolResult + reminder + state)
  const todos = buildTodoWorkloads(5_000);
  const baseTodoOut = {
    toolResults: todos.toolResults.map((r) => baselineMapOmpTodoToolResult(r)),
    reminders: todos.reminders.map((e) => baselineMapOmpTodoReminderEvent(e)),
    states: todos.states.map((s) => baselineMapOmpTodoState(s)),
  };
  const optTodoOut = {
    toolResults: todos.toolResults.map((r) => mapOmpTodoToolResult(r)),
    reminders: todos.reminders.map((e) => mapOmpTodoReminderEvent(e)),
    states: todos.states.map((s) => mapOmpTodoState(s)),
  };
  assert.deepEqual(optTodoOut, baseTodoOut, "Equivalence failed for todo-mapper");

  const todoRes = benchPaired(
    () => {
      let c = 0;
      for (let i = 0; i < todos.toolResults.length; i++) {
        if (baselineMapOmpTodoToolResult(todos.toolResults[i]!)) c++;
        if (baselineMapOmpTodoReminderEvent(todos.reminders[i]!)) c++;
        c += baselineMapOmpTodoState(todos.states[i]!).length;
      }
      return c;
    },
    () => {
      let c = 0;
      for (let i = 0; i < todos.toolResults.length; i++) {
        if (mapOmpTodoToolResult(todos.toolResults[i]!)) c++;
        if (mapOmpTodoReminderEvent(todos.reminders[i]!)) c++;
        c += mapOmpTodoState(todos.states[i]!).length;
      }
      return c;
    },
  );
  report("todo-mapper (5k todo lists x3)", todoRes.baseMs, todoRes.optMs);

  // 3. tool-result-images (10k content blocks)
  const imageResults = buildImageToolResults(10_000);
  const baseImgOut = imageResults.map((r) => baselineSplitOmpToolResultImages(r));
  const optImgOut = imageResults.map((r) => splitOmpToolResultImages(r));
  assert.deepEqual(optImgOut, baseImgOut, "Equivalence failed for splitOmpToolResultImages");

  const imgRes = benchPaired(
    () => {
      let c = 0;
      for (let i = 0; i < imageResults.length; i++) {
        c += baselineSplitOmpToolResultImages(imageResults[i]!).images.length;
      }
      return c;
    },
    () => {
      let c = 0;
      for (let i = 0; i < imageResults.length; i++) {
        c += splitOmpToolResultImages(imageResults[i]!).images.length;
      }
      return c;
    },
  );
  report("tool-result-images (10k blocks)", imgRes.baseMs, imgRes.optMs);

  // 4. host-tools (10k events)
  const hostEvents = buildHostToolEvents(10_000);
  const baseHostTrace = runHostToolBatch(
    hostEvents,
    baselineHandleOmpHostToolRuntimeEvent as typeof handleOmpHostToolRuntimeEvent,
    true,
  );
  const optHostTrace = runHostToolBatch(hostEvents, handleOmpHostToolRuntimeEvent, true);
  assert.deepEqual(optHostTrace, baseHostTrace, "Equivalence failed for host-tools");

  const hostRes = benchPaired(
    () =>
      runHostToolBatch(
        hostEvents,
        baselineHandleOmpHostToolRuntimeEvent as typeof handleOmpHostToolRuntimeEvent,
        false,
      ).handled,
    () => runHostToolBatch(hostEvents, handleOmpHostToolRuntimeEvent, false).handled,
  );
  report("host-tools dispatch (10k events)", hostRes.baseMs, hostRes.optMs);
}

main();
