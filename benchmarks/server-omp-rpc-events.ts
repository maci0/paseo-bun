import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";

import type {
  AgentTimelineItem,
  ToolCallIconName,
} from "../paseo/packages/server/src/server/agent/agent-sdk-types.ts";
import {
  mapOmpRuntimeEventToTimelineItem as optimizedMapOmpRuntimeEventToTimelineItem,
  type OmpRuntimeEventMapping,
} from "../paseo/packages/server/src/server/agent/providers/omp/event-mapper.ts";
import {
  OmpAutoCompactionEndEventSchema,
  OmpAutoCompactionStartEventSchema,
  OmpAutoRetryEndEventSchema,
  OmpAutoRetryStartEventSchema,
  OmpGoalUpdatedEventSchema,
  OmpLatePromptRejectionSchema,
  OmpNoticeEventSchema,
  OmpRetryFallbackAppliedEventSchema,
  OmpRetryFallbackSucceededEventSchema,
  OmpRuntimeEventSchema,
  parseOmpRuntimeEvent as optimizedParseOmpRuntimeEvent,
  type OmpGoal,
  type OmpGoalUpdatedEvent,
  type OmpRuntimeEvent,
} from "../paseo/packages/server/src/server/agent/providers/omp/rpc-types.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline: parseOmpRuntimeEvent
// ---------------------------------------------------------------------------

function baselineParseOmpRuntimeEvent(message: unknown): OmpRuntimeEvent | null {
  const rejection = OmpLatePromptRejectionSchema.safeParse(message);
  if (rejection.success) {
    return {
      type: "prompt_result",
      id: rejection.data.id,
      agentInvoked: false,
      status: "error",
      error: { message: rejection.data.error },
    };
  }
  const event = OmpRuntimeEventSchema.safeParse(message);
  return event.success ? event.data : null;
}

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline: mapOmpRuntimeEventToTimelineItem
// ---------------------------------------------------------------------------

type OmpTelemetryToolCallItem = Extract<AgentTimelineItem, { type: "tool_call" }>;

interface StatusLineInput {
  callId: string;
  name: string;
  label: string;
  text?: string;
  icon?: ToolCallIconName;
  status?: "running" | "completed" | "failed";
  error?: unknown;
  metadata?: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readEventType(value: unknown): string | null {
  if (!isRecord(value)) {
    return null;
  }
  return typeof value.type === "string" ? value.type : null;
}

function readCompactionPreTokens(value: unknown): number | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  return typeof value.tokensBefore === "number" ? value.tokensBefore : undefined;
}

function formatDelay(delayMs: number): string {
  if (delayMs < 1000) {
    return `${delayMs}ms`;
  }
  if (delayMs % 1000 === 0) {
    return `${delayMs / 1000}s`;
  }
  return `${(delayMs / 1000).toFixed(1)}s`;
}

function hashParts(...parts: string[]): string {
  const hash = createHash("sha1");
  for (const part of parts) {
    hash.update(part);
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 12);
}

function buildStatusLineItem(input: StatusLineInput): OmpTelemetryToolCallItem {
  const base = {
    type: "tool_call" as const,
    callId: input.callId,
    name: input.name,
    detail: {
      type: "plain_text" as const,
      label: input.label,
      ...(input.text ? { text: input.text } : {}),
      icon: input.icon ?? "sparkles",
    },
    metadata: input.metadata,
  };
  if (input.status === "running") {
    return { ...base, status: "running", error: null };
  }
  if (input.status === "failed") {
    return { ...base, status: "failed", error: input.error ?? input.text ?? input.label };
  }
  return { ...base, status: "completed", error: null };
}

function resolveGoal(event: OmpGoalUpdatedEvent): OmpGoal | null {
  return event.goal ?? event.state?.goal ?? null;
}

function formatGoalText(event: OmpGoalUpdatedEvent, goal: OmpGoal | null): string {
  if (!goal) {
    return "OMP goal cleared.";
  }
  const parts = [
    goal.objective?.trim() || "OMP goal updated.",
    goal.status ? `Status: ${goal.status}` : null,
    goal.tokensUsed !== undefined ? `Tokens used: ${goal.tokensUsed}` : null,
    goal.tokenBudget !== undefined ? `Token budget: ${goal.tokenBudget}` : null,
    goal.timeUsedSeconds !== undefined ? `Time used: ${goal.timeUsedSeconds}s` : null,
    event.state?.mode ? `Mode: ${event.state.mode}` : null,
  ].filter((part): part is string => part !== null);
  return parts.join("\n");
}

function baselineMapOmpRuntimeEventToTimelineItem(event: unknown): OmpRuntimeEventMapping {
  const type = readEventType(event);
  switch (type) {
    case "notice": {
      const parsed = OmpNoticeEventSchema.safeParse(event);
      if (!parsed.success) {
        return { handled: true, item: null, logReason: "malformed_omp_notice" };
      }
      return {
        handled: true,
        item: {
          type: "notification",
          level: parsed.data.level,
          message: parsed.data.message,
        },
      };
    }
    case "goal_updated": {
      const parsed = OmpGoalUpdatedEventSchema.safeParse(event);
      if (!parsed.success) {
        return { handled: true, item: null, logReason: "malformed_omp_goal_updated" };
      }
      const goal = resolveGoal(parsed.data);
      const label = goal?.status ? `OMP goal ${goal.status}` : "OMP goal updated";
      const text = formatGoalText(parsed.data, goal);
      return {
        handled: true,
        item: buildStatusLineItem({
          callId: `omp-goal:${goal?.id ?? hashParts(text)}`,
          name: "omp_goal_updated",
          label,
          text,
          icon: "brain",
          metadata: {
            synthetic: true,
            source: "omp_goal_updated",
            ...(goal?.id ? { goalId: goal.id } : {}),
            ...(goal?.status ? { goalStatus: goal.status } : {}),
          },
        }),
      };
    }
    case "auto_retry_start": {
      const parsed = OmpAutoRetryStartEventSchema.safeParse(event);
      if (!parsed.success) {
        return { handled: true, item: null, logReason: "malformed_omp_auto_retry_start" };
      }
      const data = parsed.data;
      return {
        handled: true,
        item: buildStatusLineItem({
          callId: `omp-auto-retry:${data.attempt}`,
          name: "omp_auto_retry",
          label: `OMP retry ${data.attempt}/${data.maxAttempts}`,
          text: `Retrying in ${formatDelay(data.delayMs)}: ${data.errorMessage}`,
          icon: "sparkles",
          status: "running",
          metadata: {
            synthetic: true,
            source: "omp_auto_retry_start",
            attempt: data.attempt,
            maxAttempts: data.maxAttempts,
            delayMs: data.delayMs,
            ...(data.errorId !== undefined ? { errorId: data.errorId } : {}),
          },
        }),
      };
    }
    case "auto_retry_end": {
      const parsed = OmpAutoRetryEndEventSchema.safeParse(event);
      if (!parsed.success) {
        return { handled: true, item: null, logReason: "malformed_omp_auto_retry_end" };
      }
      const data = parsed.data;
      const status = data.success ? "completed" : "failed";
      return {
        handled: true,
        item: buildStatusLineItem({
          callId: `omp-auto-retry:${data.attempt}`,
          name: "omp_auto_retry",
          label: data.success
            ? `OMP retry ${data.attempt} recovered`
            : `OMP retry ${data.attempt} failed`,
          text: data.finalError ?? (data.success ? "Retry recovered." : "Retry failed."),
          icon: "sparkles",
          status,
          error: data.success ? undefined : (data.finalError ?? "OMP retry failed"),
          metadata: {
            synthetic: true,
            source: "omp_auto_retry_end",
            attempt: data.attempt,
            success: data.success,
          },
        }),
      };
    }
    case "retry_fallback_applied": {
      const parsed = OmpRetryFallbackAppliedEventSchema.safeParse(event);
      if (!parsed.success) {
        return { handled: true, item: null, logReason: "malformed_omp_retry_fallback_applied" };
      }
      const data = parsed.data;
      return {
        handled: true,
        item: buildStatusLineItem({
          callId: `omp-retry-fallback:${hashParts(data.role, data.from, data.to)}`,
          name: "omp_retry_fallback",
          label: `OMP fallback applied for ${data.role}`,
          text: `${data.from} -> ${data.to}`,
          icon: "sparkles",
          metadata: {
            synthetic: true,
            source: "omp_retry_fallback_applied",
            role: data.role,
            from: data.from,
            to: data.to,
          },
        }),
      };
    }
    case "retry_fallback_succeeded": {
      const parsed = OmpRetryFallbackSucceededEventSchema.safeParse(event);
      if (!parsed.success) {
        return { handled: true, item: null, logReason: "malformed_omp_retry_fallback_succeeded" };
      }
      const data = parsed.data;
      return {
        handled: true,
        item: buildStatusLineItem({
          callId: `omp-retry-fallback-succeeded:${hashParts(data.role, data.model)}`,
          name: "omp_retry_fallback",
          label: `OMP fallback succeeded for ${data.role}`,
          text: `Using ${data.model}`,
          icon: "sparkles",
          metadata: {
            synthetic: true,
            source: "omp_retry_fallback_succeeded",
            role: data.role,
            model: data.model,
          },
        }),
      };
    }
    case "auto_compaction_start": {
      const parsed = OmpAutoCompactionStartEventSchema.safeParse(event);
      if (!parsed.success) {
        return { handled: true, item: null, logReason: "malformed_omp_auto_compaction_start" };
      }
      return {
        handled: true,
        item: {
          type: "compaction",
          status: "loading",
          trigger: "auto",
        },
      };
    }
    case "auto_compaction_end": {
      const parsed = OmpAutoCompactionEndEventSchema.safeParse(event);
      if (!parsed.success) {
        return { handled: true, item: null, logReason: "malformed_omp_auto_compaction_end" };
      }
      const preTokens = readCompactionPreTokens(parsed.data.result);
      return {
        handled: true,
        item: {
          type: "compaction",
          status: "completed",
          trigger: "auto",
          ...(preTokens !== undefined ? { preTokens } : {}),
        },
      };
    }
    default:
      return { handled: false };
  }
}

// ---------------------------------------------------------------------------
// Corpus generation (10,000 realistic streaming frames)
// ---------------------------------------------------------------------------

function buildTelemetryEvents(): unknown[] {
  return [
    {
      type: "notice",
      level: "warning",
      message: "Provider quota is getting low",
      source: "anthropic",
    },
    {
      type: "goal_updated",
      goal: {
        id: "goal-42",
        objective: "Optimize OMP RPC stream parser",
        status: "active",
        tokenBudget: 50000,
        tokensUsed: 12345,
        timeUsedSeconds: 42,
      },
      state: { enabled: true, mode: "active" },
    },
    {
      type: "auto_retry_start",
      attempt: 1,
      maxAttempts: 3,
      delayMs: 1500,
      errorMessage: "429 rate limited",
      errorId: 7,
    },
    {
      type: "auto_retry_end",
      success: true,
      attempt: 1,
    },
    {
      type: "retry_fallback_applied",
      from: "anthropic/claude-sonnet",
      to: "openai/gpt-5",
      role: "primary",
    },
    {
      type: "retry_fallback_succeeded",
      model: "openai/gpt-5",
      role: "primary",
    },
    {
      type: "auto_compaction_start",
      reason: "threshold",
      action: "context-full",
    },
    {
      type: "auto_compaction_end",
      action: "context-full",
      result: { tokensBefore: 98432, summary: "compacted" },
      aborted: false,
      willRetry: false,
    },
  ];
}

function buildStreamingCorpus(count: number): unknown[] {
  const telemetry = buildTelemetryEvents();
  const frames: unknown[] = Array.from({ length: count });

  for (let i = 0; i < count; i++) {
    const r = i % 100;
    if (r < 45) {
      frames[i] = {
        type: "message_update",
        assistantMessageEvent: {
          type: "text_delta",
          contentIndex: 0,
          delta: `chunk-${i} `,
        },
      };
    } else if (r < 62) {
      frames[i] = {
        type: "message_update",
        assistantMessageEvent: {
          type: "thinking_delta",
          contentIndex: 0,
          delta: `thought-${i} `,
        },
      };
    } else if (r < 70) {
      frames[i] = {
        type: "message_update",
        assistantMessageEvent: {
          type: "toolcall_delta",
          contentIndex: 1,
          delta: `{"line":${i}}`,
        },
      };
    } else if (r < 80) {
      frames[i] = {
        type: "tool_execution_update",
        toolCallId: `tc-${i % 16}`,
        toolName: "bash",
        partialResult: { stdout: `output line ${i}\n` },
      };
    } else if (r < 84) {
      frames[i] = {
        type: "tool_execution_start",
        toolCallId: `tc-${i}`,
        toolName: "read",
        args: { path: "src/index.ts", offset: 1, limit: 100 },
        intent: "Inspect file",
      };
    } else if (r < 88) {
      frames[i] = {
        type: "tool_execution_end",
        toolCallId: `tc-${i}`,
        toolName: "read",
        result: { content: [{ type: "text", text: "file contents" }] },
        isError: false,
      };
    } else if (r < 91) {
      frames[i] = {
        type: "message_end",
        message: {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "plan" },
            { type: "text", text: `Done step ${i}` },
            { type: "toolCall", id: `tc-${i}`, name: "bash", arguments: { command: "ls" } },
          ],
          provider: "anthropic",
          model: "claude-sonnet",
          stopReason: "toolUse",
        },
      };
    } else if (r < 93) {
      frames[i] = {
        type: "agent_end",
        messages: [
          { role: "user", content: "continue" },
          { role: "assistant", content: [{ type: "text", text: "ok" }] },
        ],
        isTerminal: true,
        awaitingAsyncWork: false,
      };
    } else if (r < 97) {
      frames[i] = telemetry[i % telemetry.length];
    } else if (r === 97) {
      frames[i] = {
        type: "subagent_event",
        payload: {
          id: `sa-${i % 4}`,
          event: {
            type: "message_update",
            assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "sub" },
          },
        },
      };
    } else if (r === 98) {
      frames[i] = {
        type: "response",
        command: "get_state",
        id: `req-${i}`,
        success: true,
      };
    } else {
      frames[i] =
        i % 200 === 99
          ? {
              type: "response",
              command: "prompt",
              id: `req-${i}`,
              success: false,
              error: "No API key configured",
            }
          : {
              type: "thinking_level_changed",
              thinkingLevel: "high",
              configured: "auto",
            };
    }
  }

  return frames;
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function runPaired(
  name: string,
  opsPerRound: number,
  rounds: number,
  baselineFn: () => void,
  optimizedFn: () => void,
): void {
  // Warmup
  for (let i = 0; i < 3; i++) {
    baselineFn();
    optimizedFn();
  }

  const baseTimes: number[] = [];
  const optTimes: number[] = [];

  for (let r = 0; r < rounds; r++) {
    if (r % 2 === 0) {
      const t0 = performance.now();
      baselineFn();
      const t1 = performance.now();
      optimizedFn();
      const t2 = performance.now();
      baseTimes.push(t1 - t0);
      optTimes.push(t2 - t1);
    } else {
      const t0 = performance.now();
      optimizedFn();
      const t1 = performance.now();
      baselineFn();
      const t2 = performance.now();
      optTimes.push(t1 - t0);
      baseTimes.push(t2 - t1);
    }
  }

  const baseMed = median(baseTimes);
  const optMed = median(optTimes);
  const speedup = baseMed / optMed;
  const baseNs = (baseMed * 1e6) / opsPerRound;
  const optNs = (optMed * 1e6) / opsPerRound;

  console.log(`\n=== ${name} ===`);
  console.log(
    `  Baseline : ${baseMed.toFixed(3)} ms median (${baseNs.toFixed(1)} ns/frame) [min=${Math.min(...baseTimes).toFixed(3)}, max=${Math.max(...baseTimes).toFixed(3)}]`,
  );
  console.log(
    `  Optimized: ${optMed.toFixed(3)} ms median (${optNs.toFixed(1)} ns/frame) [min=${Math.min(...optTimes).toFixed(3)}, max=${Math.max(...optTimes).toFixed(3)}]`,
  );
  console.log(`  Speedup  : ${speedup.toFixed(2)}x`);
}

function main(): void {
  const FRAME_COUNT = 10_000;
  const ROUNDS = 9;
  const corpus = buildStreamingCorpus(FRAME_COUNT);
  const telemetryBase = buildTelemetryEvents();
  const telemetryCorpus = Array.from(
    { length: FRAME_COUNT },
    (_, i) => telemetryBase[i % telemetryBase.length],
  );

  // Strict equivalence verification on every frame
  for (let i = 0; i < corpus.length; i++) {
    const frame = corpus[i];
    const baseParsed = baselineParseOmpRuntimeEvent(frame);
    const optParsed = optimizedParseOmpRuntimeEvent(frame);
    assert.deepEqual(optParsed, baseParsed, `parseOmpRuntimeEvent mismatch at frame ${i}`);

    const baseMapped = baselineMapOmpRuntimeEventToTimelineItem(baseParsed ?? frame);
    const optMapped = optimizedMapOmpRuntimeEventToTimelineItem(optParsed ?? frame);
    assert.deepEqual(
      optMapped,
      baseMapped,
      `mapOmpRuntimeEventToTimelineItem mismatch at frame ${i}`,
    );
  }
  console.log(`Equivalence verified across all ${FRAME_COUNT} frames (assert.deepEqual passed).`);

  let sink = 0;

  runPaired(
    `parseOmpRuntimeEvent (${FRAME_COUNT.toLocaleString()} streaming frames)`,
    FRAME_COUNT,
    ROUNDS,
    () => {
      for (let i = 0; i < corpus.length; i++) {
        const res = baselineParseOmpRuntimeEvent(corpus[i]);
        if (res !== null) sink++;
      }
    },
    () => {
      for (let i = 0; i < corpus.length; i++) {
        const res = optimizedParseOmpRuntimeEvent(corpus[i]);
        if (res !== null) sink++;
      }
    },
  );

  runPaired(
    `parseOmpRuntimeEvent + mapOmpRuntimeEventToTimelineItem (${FRAME_COUNT.toLocaleString()} streaming frames)`,
    FRAME_COUNT,
    ROUNDS,
    () => {
      for (let i = 0; i < corpus.length; i++) {
        const parsed = baselineParseOmpRuntimeEvent(corpus[i]);
        if (parsed !== null) {
          const mapped = baselineMapOmpRuntimeEventToTimelineItem(parsed);
          if (mapped.handled) sink++;
        }
      }
    },
    () => {
      for (let i = 0; i < corpus.length; i++) {
        const parsed = optimizedParseOmpRuntimeEvent(corpus[i]);
        if (parsed !== null) {
          const mapped = optimizedMapOmpRuntimeEventToTimelineItem(parsed);
          if (mapped.handled) sink++;
        }
      }
    },
  );

  runPaired(
    `mapOmpRuntimeEventToTimelineItem (${FRAME_COUNT.toLocaleString()} telemetry events across 8 schemas)`,
    FRAME_COUNT,
    ROUNDS,
    () => {
      for (let i = 0; i < telemetryCorpus.length; i++) {
        const mapped = baselineMapOmpRuntimeEventToTimelineItem(telemetryCorpus[i]);
        if (mapped.handled) sink++;
      }
    },
    () => {
      for (let i = 0; i < telemetryCorpus.length; i++) {
        const mapped = optimizedMapOmpRuntimeEventToTimelineItem(telemetryCorpus[i]);
        if (mapped.handled) sink++;
      }
    },
  );

  if (sink === -1) console.log(sink);
}

main();
