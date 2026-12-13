/**
 * Paseo Waves 25-36 CPU & Callgrind Profiling Driver
 *
 * Exercises 4 headline Wave 25-36 hot paths in BEFORE (pre-optimization baseline)
 * and AFTER (optimized) variants using identical workloads & verified checksums:
 *   - `codex-notifications`: Zod `CodexNotificationSchema.parse` vs Wave 25 `parseCodexNotification`
 *   - `omp-rpc-events`: Zod `OmpRuntimeEventSchema`/`Omp*EventSchema` vs Wave 33 zero-Zod parser + mapper
 *   - `markdown-math-scan`: baseline block/math scanner vs Wave 26/33 cursor-based fast-path scanner
 *   - `timeline-reconcile`: O(N^2) `.findIndex` + array copy vs Wave 26/35 indexed lane reconciliation
 *
 * Usage:
 *   node --experimental-transform-types --import ./ts-resolve-hook.mjs \
 *     --cpu-prof --cpu-prof-dir=. --cpu-prof-name=cpuprof-codex-notifications-after.cpuprofile \
 *     profile-waves25-36.ts --kernel codex-notifications --variant after --mode cpuprof
 */

import { createHash } from "node:crypto";
import {
  adaptMarkdownMath,
  findBlockMathSpans,
  scanMarkdownMath,
} from "../../paseo/packages/app/src/components/markdown/math.ts";
import { reconcilePromptWindowItems } from "../../paseo/packages/app/src/timeline/session-stream-reducers.ts";
import {
  advanceTimelinePosition,
  isAgentToolCallItem,
  mergeAgentToolCallItem,
  replaceWithCanonicalStream,
  streamTimelineItemIdentity,
  upsertUserMessageAcrossStream,
  type AgentToolCallItem,
  type AssistantMessageItem,
  type CanonicalStreamReplacementInput,
  type CanonicalStreamReplacementResult,
  type CompactionItem,
  type PluginTimelineStreamItem,
  type StreamItem,
  type ThoughtItem,
  type TodoListItem,
  type UserMessageItem,
} from "../../paseo/packages/app/src/types/stream.ts";
import type {
  AgentTimelineItem,
  ToolCallIconName,
} from "../../paseo/packages/server/src/server/agent/agent-sdk-types.ts";
import {
  CodexNotificationSchema,
  parseCodexNotification,
} from "../../paseo/packages/server/src/server/agent/providers/codex-app-server-agent.ts";
import {
  mapOmpRuntimeEventToTimelineItem,
  type OmpRuntimeEventMapping,
} from "../../paseo/packages/server/src/server/agent/providers/omp/event-mapper.ts";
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
  parseOmpRuntimeEvent,
  type OmpGoal,
  type OmpGoalUpdatedEvent,
  type OmpRuntimeEvent,
} from "../../paseo/packages/server/src/server/agent/providers/omp/rpc-types.ts";
import {
  baselineAdaptMarkdownMath,
  baselineFindBlockMathSpans,
  baselineScanMarkdownMath,
  buildAngleBracketHeavyDoc,
  buildCurrencyProseDoc,
  buildMathAndCodeDoc,
  buildUnclosedDelimiterDoc,
} from "./baseline-markdown-math.ts";

type KernelName =
  | "codex-notifications"
  | "omp-rpc-events"
  | "markdown-math-scan"
  | "timeline-reconcile";
type Variant = "before" | "after";
type RunMode = "cpuprof" | "callgrind";

// ---------------------------------------------------------------------------
// 1. codex-notifications: CodexNotificationSchema.parse vs parseCodexNotification
// ---------------------------------------------------------------------------

interface CodexSample {
  method: string;
  params: unknown;
}

function buildCodexSamples(): CodexSample[] {
  return [
    {
      method: "item/agentMessage/delta",
      params: { threadId: "thread-1", itemId: "item-1", delta: "The quick brown " },
    },
    {
      method: "item/agentMessage/delta",
      params: { itemId: "item-1", delta: "fox jumps over " },
    },
    {
      method: "item/agentMessage/delta",
      params: { threadId: "thread-1", itemId: "item-1", delta: "the lazy dog.", seq: 42 },
    },
    {
      method: "item/reasoning/summaryTextDelta",
      params: { threadId: "thread-1", itemId: "reason-1", delta: "Analyzing schema " },
    },
    {
      method: "item/reasoning/summaryTextDelta",
      params: { itemId: "reason-1", delta: "dispatch cost..." },
    },
    {
      method: "codex/event/exec_command_output_delta",
      params: {
        threadId: "thread-1",
        msg: {
          type: "exec_command_output_delta",
          call_id: "call-1",
          stream: "stdout",
          chunk: "PASS src/server/agent/providers/codex-app-server-agent.test.ts\n",
        },
      },
    },
    {
      method: "codex/event/exec_command_output_delta",
      params: {
        msg: {
          thread_id: "thread-1",
          type: "exec_command_output_delta",
          call_id: "call-1",
          stream: "stderr",
          delta: "warning: deprecated flag\n",
        },
      },
    },
    { method: "thread/started", params: { thread: { id: "thread-1" } } },
    { method: "turn/started", params: { threadId: "thread-1", turn: { id: "turn-1" } } },
    {
      method: "turn/completed",
      params: { threadId: "thread-1", turn: { id: "turn-1", status: "completed", error: null } },
    },
    {
      method: "error",
      params: {
        threadId: "thread-1",
        willRetry: true,
        error: { message: "transient", additionalDetails: "retry" },
      },
    },
    { method: "warning", params: { threadId: "thread-1", message: "context warning" } },
    {
      method: "turn/plan/updated",
      params: {
        threadId: "thread-1",
        plan: [
          { step: "Read file", status: "completed" },
          { step: "Edit file", status: "in_progress" },
        ],
      },
    },
    {
      method: "turn/diff/updated",
      params: { threadId: "thread-1", diff: "@@ -1,2 +1,2 @@\n-a\n+b\n" },
    },
    {
      method: "thread/tokenUsage/updated",
      params: { threadId: "thread-1", tokenUsage: { total: { inputTokens: 500 } } },
    },
    { method: "thread/compacted", params: { threadId: "thread-1", turnId: "turn-2" } },
    {
      method: "item/started",
      params: {
        threadId: "thread-1",
        turnId: "turn-1",
        item: { id: "item-5", type: "commandExecution", command: "npm test" },
      },
    },
    {
      method: "item/completed",
      params: {
        threadId: "thread-1",
        turnId: "turn-1",
        item: { id: "item-5", type: "commandExecution", status: "completed" },
      },
    },
    {
      method: "codex/event/item_started",
      params: {
        thread_id: "thread-1",
        turn_id: "turn-1",
        msg: { type: "item_started", item: { id: "item-6", type: "agentMessage" } },
      },
    },
    {
      method: "codex/event/item_completed",
      params: {
        thread_id: "thread-1",
        turn_id: "turn-1",
        msg: { type: "item_completed", item: { id: "item-6", type: "agentMessage" } },
      },
    },
    {
      method: "codex/event/exec_command_begin",
      params: {
        threadId: "thread-1",
        msg: { type: "exec_command_begin", call_id: "call-1", command: ["ls"], cwd: "/repo" },
      },
    },
    {
      method: "codex/event/exec_command_end",
      params: {
        threadId: "thread-1",
        msg: {
          type: "exec_command_end",
          call_id: "call-1",
          aggregated_output: "ok\n",
          exit_code: 0,
          success: true,
        },
      },
    },
    {
      method: "codex/event/terminal_interaction",
      params: {
        threadId: "thread-1",
        msg: { type: "terminal_interaction", call_id: "call-1", process_id: 1234, stdin: "\n" },
      },
    },
    {
      method: "item/commandExecution/terminalInteraction",
      params: { threadId: "thread-1", itemId: "item-7", processId: "pty-1", stdin: "q\n" },
    },
    {
      method: "codex/event/patch_apply_begin",
      params: {
        threadId: "thread-1",
        msg: { type: "patch_apply_begin", call_id: "p-1", changes: { "a.ts": {} } },
      },
    },
    {
      method: "codex/event/patch_apply_end",
      params: {
        threadId: "thread-1",
        msg: {
          type: "patch_apply_end",
          call_id: "p-1",
          changes: { "a.ts": {} },
          stdout: "done",
          stderr: "",
          success: true,
        },
      },
    },
    {
      method: "item/fileChange/outputDelta",
      params: { threadId: "thread-1", itemId: "fc-1", delta: "+export const x = 1;\n" },
    },
    {
      method: "codex/event/turn_diff",
      params: {
        threadId: "thread-1",
        msg: { type: "turn_diff", unified_diff: "--- a/f\n+++ b/f\n" },
      },
    },
    {
      method: "codex/event/turn_aborted",
      params: { threadId: "thread-1", msg: { type: "turn_aborted", reason: "interrupted" } },
    },
    {
      method: "codex/event/task_complete",
      params: { threadId: "thread-1", msg: { type: "task_complete" } },
    },
    {
      method: "codex/event/thread_rolled_back",
      params: { threadId: "thread-1", msg: { type: "thread_rolled_back", num_turns: 2 } },
    },
    {
      method: "account/rateLimits/updated",
      params: { rateLimits: { primary: { usedPercent: 10 } } },
    },
    { method: "codex/event/heartbeat", params: { ts: 1234567890 } },
    { method: "item/agentMessage/delta", params: { itemId: "item-1", delta: 42 } },
  ];
}

function runCodexNotifications(variant: Variant, iterations: number): number {
  const samples = buildCodexSamples();
  const len = samples.length;
  let checksum = 0;
  if (variant === "before") {
    for (let i = 0; i < iterations; i += 1) {
      for (let j = 0; j < len; j += 1) {
        const s = samples[j]!;
        const parsed = CodexNotificationSchema.parse({ method: s.method, params: s.params });
        checksum += parsed.kind.length;
      }
    }
  } else {
    for (let i = 0; i < iterations; i += 1) {
      for (let j = 0; j < len; j += 1) {
        const s = samples[j]!;
        const parsed = parseCodexNotification(s.method, s.params);
        checksum += parsed.kind.length;
      }
    }
  }
  return checksum;
}

// ---------------------------------------------------------------------------
// 2. omp-rpc-events: Zod safeParse vs Wave 33 structural parser + mapper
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
  if (!isRecord(value)) return null;
  return typeof value.type === "string" ? value.type : null;
}

function readCompactionPreTokens(value: unknown): number | undefined {
  if (!isRecord(value)) return undefined;
  return typeof value.tokensBefore === "number" ? value.tokensBefore : undefined;
}

function formatDelay(delayMs: number): string {
  if (delayMs < 1000) return `${delayMs}ms`;
  if (delayMs % 1000 === 0) return `${delayMs / 1000}s`;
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
  if (input.status === "running") return { ...base, status: "running", error: null };
  if (input.status === "failed") {
    return { ...base, status: "failed", error: input.error ?? input.text ?? input.label };
  }
  return { ...base, status: "completed", error: null };
}

function resolveGoal(event: OmpGoalUpdatedEvent): OmpGoal | null {
  return event.goal ?? event.state?.goal ?? null;
}

function formatGoalText(event: OmpGoalUpdatedEvent, goal: OmpGoal | null): string {
  if (!goal) return "OMP goal cleared.";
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

function baselineMapOmpRuntimeEventToTimelineItem(event: unknown): OmpRuntimeEventMapping {
  const type = readEventType(event);
  switch (type) {
    case "notice": {
      const parsed = OmpNoticeEventSchema.safeParse(event);
      if (!parsed.success) return { handled: true, item: null, logReason: "malformed_omp_notice" };
      return {
        handled: true,
        item: { type: "notification", level: parsed.data.level, message: parsed.data.message },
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
        item: { type: "compaction", status: "loading", trigger: "auto" },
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

function buildOmpStreamingCorpus(count: number): unknown[] {
  const telemetry: unknown[] = [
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
    { type: "auto_retry_end", success: true, attempt: 1 },
    {
      type: "retry_fallback_applied",
      from: "anthropic/claude-sonnet",
      to: "openai/gpt-5",
      role: "primary",
    },
    { type: "retry_fallback_succeeded", model: "openai/gpt-5", role: "primary" },
    { type: "auto_compaction_start", reason: "threshold", action: "context-full" },
    {
      type: "auto_compaction_end",
      action: "context-full",
      result: { tokensBefore: 98432, summary: "compacted" },
      aborted: false,
      willRetry: false,
    },
  ];

  const frames: unknown[] = Array.from({ length: count });
  for (let i = 0; i < count; i += 1) {
    const r = i % 100;
    if (r < 45) {
      frames[i] = {
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: `chunk-${i} ` },
      };
    } else if (r < 62) {
      frames[i] = {
        type: "message_update",
        assistantMessageEvent: { type: "thinking_delta", contentIndex: 0, delta: `thought-${i} ` },
      };
    } else if (r < 70) {
      frames[i] = {
        type: "message_update",
        assistantMessageEvent: { type: "toolcall_delta", contentIndex: 1, delta: `{"line":${i}}` },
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
      frames[i] = { type: "response", command: "get_state", id: `req-${i}`, success: true };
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
          : { type: "thinking_level_changed", thinkingLevel: "high", configured: "auto" };
    }
  }
  return frames;
}

function runOmpRpcEvents(variant: Variant, iterations: number): number {
  const frames = buildOmpStreamingCorpus(1000);
  const len = frames.length;
  let checksum = 0;
  if (variant === "before") {
    for (let i = 0; i < iterations; i += 1) {
      for (let j = 0; j < len; j += 1) {
        const parsed = baselineParseOmpRuntimeEvent(frames[j]);
        if (parsed !== null) {
          checksum += parsed.type.length;
          const mapped = baselineMapOmpRuntimeEventToTimelineItem(parsed);
          if (mapped.handled) checksum += 3;
        }
      }
    }
  } else {
    for (let i = 0; i < iterations; i += 1) {
      for (let j = 0; j < len; j += 1) {
        const parsed = parseOmpRuntimeEvent(frames[j]);
        if (parsed !== null) {
          checksum += parsed.type.length;
          const mapped = mapOmpRuntimeEventToTimelineItem(parsed);
          if (mapped.handled) checksum += 3;
        }
      }
    }
  }
  return checksum;
}

// ---------------------------------------------------------------------------
// 3. markdown-math-scan: baseline vs Wave 26/33 linear cursor math scanner
// ---------------------------------------------------------------------------

function buildMarkdownMathDocs(): string[] {
  return [
    buildAngleBracketHeavyDoc(120),
    buildUnclosedDelimiterDoc(80),
    buildCurrencyProseDoc(300),
    buildMathAndCodeDoc(12),
  ];
}

function runMarkdownMathScan(variant: Variant, iterations: number): number {
  const docs = buildMarkdownMathDocs();
  const len = docs.length;
  let checksum = 0;
  if (variant === "before") {
    for (let i = 0; i < iterations; i += 1) {
      for (let j = 0; j < len; j += 1) {
        const doc = docs[j]!;
        const adapted = baselineAdaptMarkdownMath(doc);
        const ranges = baselineScanMarkdownMath(doc);
        const spans = baselineFindBlockMathSpans(doc);
        checksum +=
          adapted.source.length + adapted.mathRanges.length + ranges.length + spans.length;
      }
    }
  } else {
    for (let i = 0; i < iterations; i += 1) {
      for (let j = 0; j < len; j += 1) {
        const doc = docs[j]!;
        const adapted = adaptMarkdownMath(doc);
        const ranges = scanMarkdownMath(doc);
        const spans = findBlockMathSpans(doc);
        checksum +=
          adapted.source.length + adapted.mathRanges.length + ranges.length + spans.length;
      }
    }
  }
  return checksum;
}

// ---------------------------------------------------------------------------
// 4. timeline-reconcile: O(N^2) baseline vs Wave 26/35 indexed reconciliation
// ---------------------------------------------------------------------------

function baselineMatchesProjectedRow(existing: StreamItem, incoming: StreamItem): boolean {
  const incomingIdentity = streamTimelineItemIdentity(incoming);
  if (incomingIdentity !== null) {
    return streamTimelineItemIdentity(existing) === incomingIdentity;
  }
  if (existing.kind === "assistant_message" && incoming.kind === "assistant_message") {
    return (
      existing.messageId === incoming.messageId &&
      existing.text === incoming.text &&
      existing.timestamp.getTime() === incoming.timestamp.getTime()
    );
  }
  return (
    existing.kind === "thought" &&
    incoming.kind === "thought" &&
    existing.text === incoming.text &&
    existing.timestamp.getTime() === incoming.timestamp.getTime()
  );
}

function baselineReconcilePromptWindowItems(input: {
  hydrated: StreamItem[];
  tail: StreamItem[];
  head: StreamItem[];
}): {
  page: StreamItem[];
  tail: StreamItem[];
  head: StreamItem[];
  acknowledgedClientMessageIds: string[];
} {
  let tail = input.tail;
  let head = input.head;
  const page: StreamItem[] = [];
  const acknowledgedClientMessageIds: string[] = [];
  for (const item of input.hydrated) {
    if (item.kind !== "user_message") {
      const tailIndex = tail.findIndex((candidate) => baselineMatchesProjectedRow(candidate, item));
      const headIndex =
        tailIndex < 0
          ? head.findIndex((candidate) => baselineMatchesProjectedRow(candidate, item))
          : -1;
      const lane = tailIndex >= 0 ? tail : head;
      const index = tailIndex >= 0 ? tailIndex : headIndex;
      const existing = lane[index];
      if (index >= 0 && existing) {
        const next = [...lane];
        next[index] =
          isAgentToolCallItem(existing) && isAgentToolCallItem(item)
            ? mergeAgentToolCallItem(
                existing,
                item.payload.data,
                item.timestamp,
                item.timelineCursor,
              )
            : { ...item, id: existing.id };
        if (tailIndex >= 0) tail = next;
        else head = next;
        continue;
      }
      page.push(item);
      continue;
    }
    const reconciled = upsertUserMessageAcrossStream({
      tail,
      head,
      message: item,
      insert: "none",
      presentation: "existing",
    });
    const location = reconciled.location;
    if (!location?.matched) {
      page.push(item);
      continue;
    }
    page.push(location.message);
    if (item.clientMessageId !== undefined) {
      acknowledgedClientMessageIds.push(item.clientMessageId);
    }
    tail = reconciled.tail;
    head = reconciled.head;
    if (location.lane === "tail") {
      tail = [...tail.slice(0, location.index), ...tail.slice(location.index + 1)];
    } else {
      head = [...head.slice(0, location.index), ...head.slice(location.index + 1)];
    }
  }
  return { page, tail, head, acknowledgedClientMessageIds };
}

function baselineFindExistingAgentToolCallIndex(
  state: StreamItem[],
  callId: string,
  turnId: string | undefined,
): number {
  const normalizedTurnId = turnId || undefined;
  for (let i = 0; i < state.length; i += 1) {
    const entry = state[i]!;
    if (
      isAgentToolCallItem(entry) &&
      entry.payload.data.callId === callId &&
      (entry.turnId || undefined) === normalizedTurnId
    ) {
      return i;
    }
  }
  return -1;
}

function baselineFindExistingPluginTimelineIndex(
  state: StreamItem[],
  pluginId: string,
  pluginItemId: string,
): number {
  for (let i = 0; i < state.length; i += 1) {
    const entry = state[i]!;
    if (
      entry.kind === "plugin" &&
      entry.pluginId === pluginId &&
      entry.pluginItemId === pluginItemId
    ) {
      return i;
    }
  }
  return -1;
}

function baselineMergeRetainedLifecycleItem(
  tail: StreamItem[],
  retained: StreamItem,
): StreamItem[] | null {
  if (retained.kind === "plugin") {
    const index = baselineFindExistingPluginTimelineIndex(
      tail,
      retained.pluginId,
      retained.pluginItemId,
    );
    const existing = tail[index];
    if (index < 0 || !existing || existing.kind !== "plugin") return null;
    const next = [...tail];
    next[index] = {
      ...retained,
      ...advanceTimelinePosition(existing.timelineCursor, retained.timelineCursor),
    };
    return next;
  }
  if (!retained.timelineCursor) return null;
  if (isAgentToolCallItem(retained)) {
    const tailIndex = baselineFindExistingAgentToolCallIndex(
      tail,
      retained.payload.data.callId,
      retained.turnId,
    );
    const existing = tail[tailIndex];
    if (tailIndex < 0 || !existing || !isAgentToolCallItem(existing)) return null;
    const next = [...tail];
    next[tailIndex] = mergeAgentToolCallItem(
      existing,
      retained.payload.data,
      retained.timestamp,
      retained.timelineCursor,
    );
    return next;
  }
  if (retained.kind === "todo_list") {
    const tailIndex = tail.length - 1;
    const existing = tail[tailIndex];
    if (!existing || existing.kind !== "todo_list" || existing.provider !== retained.provider) {
      return null;
    }
    const next = [...tail];
    next[tailIndex] = {
      ...existing,
      ...advanceTimelinePosition(existing.timelineCursor, retained.timelineCursor),
      timestamp: retained.timestamp,
      items: retained.items,
    };
    return next;
  }
  if (retained.kind === "compaction" && retained.status === "completed") {
    const tailIndex = tail.findIndex(
      (item) => item.kind === "compaction" && item.status === "loading",
    );
    const existing = tail[tailIndex];
    if (tailIndex < 0 || !existing || existing.kind !== "compaction") return null;
    const next = [...tail];
    next[tailIndex] = {
      ...existing,
      ...advanceTimelinePosition(existing.timelineCursor, retained.timelineCursor),
      status: "completed",
      trigger: retained.trigger ?? existing.trigger,
      preTokens: retained.preTokens ?? existing.preTokens,
    };
    return next;
  }
  return null;
}

function baselineReplaceWithCanonicalStream(
  input: CanonicalStreamReplacementInput,
): CanonicalStreamReplacementResult {
  const sendingClientMessageIds = new Set(input.sendingClientMessageIds);
  const unmatchedTailMessages: Array<UserMessageItem | undefined> = input.previousTail.filter(
    (item): item is UserMessageItem =>
      item.kind === "user_message" && item.clientMessageId !== undefined,
  );
  let nextHead = input.previousHead;
  const nextTail: StreamItem[] = [];
  const acknowledgedClientMessageIds = new Set<string>();

  for (const item of input.canonical) {
    if (item.kind !== "user_message") {
      nextTail.push(item);
      continue;
    }
    const tailUpsert = upsertUserMessageAcrossStream({
      tail: unmatchedTailMessages.filter((x): x is UserMessageItem => x !== undefined),
      head: [],
      message: item,
      insert: "none",
      presentation: "existing",
    });
    if (tailUpsert.location?.matched) {
      let seen = 0;
      for (let i = 0; i < unmatchedTailMessages.length; i += 1) {
        if (unmatchedTailMessages[i] !== undefined) {
          if (seen === tailUpsert.location.index) {
            unmatchedTailMessages[i] = undefined;
            break;
          }
          seen += 1;
        }
      }
      nextTail.push(tailUpsert.location.message);
      if (tailUpsert.location.message.clientMessageId) {
        acknowledgedClientMessageIds.add(tailUpsert.location.message.clientMessageId);
      }
      continue;
    }
    const headUpsert = upsertUserMessageAcrossStream({
      tail: [],
      head: nextHead,
      message: item,
      insert: "none",
      presentation: "existing",
    });
    if (headUpsert.location?.matched) {
      nextHead = [
        ...headUpsert.head.slice(0, headUpsert.location.index),
        ...headUpsert.head.slice(headUpsert.location.index + 1),
      ];
      nextTail.push(headUpsert.location.message);
      if (headUpsert.location.message.clientMessageId) {
        acknowledgedClientMessageIds.add(headUpsert.location.message.clientMessageId);
      }
      continue;
    }
    nextTail.push(item);
  }

  const retainedTailMessages: UserMessageItem[] = [];
  for (const local of unmatchedTailMessages) {
    if (!local) continue;
    const isUnreconciledLocal =
      local.clientMessageId !== undefined &&
      local.messageId === undefined &&
      local.timelineCursor === undefined;
    const preserveLocal = input.preserveContinuity
      ? isUnreconciledLocal
      : local.clientMessageId !== undefined && sendingClientMessageIds.has(local.clientMessageId);
    if (preserveLocal) {
      nextTail.push(local);
    } else if (
      input.preserveContinuity &&
      local.timelineCursor &&
      local.timelineCursor.epoch === input.canonicalCoverage.epoch &&
      (input.canonicalCoverage.endSeq === null ||
        local.timelineCursor.seq > input.canonicalCoverage.endSeq)
    ) {
      retainedTailMessages.push(local);
    }
  }
  nextHead = [...retainedTailMessages, ...nextHead];

  const canonicalTailAssistant = nextTail.at(-1);
  const retainedHead = input.preserveContinuity
    ? nextHead.filter(
        (item) =>
          !item.timelineCursor ||
          (item.timelineCursor.epoch === input.canonicalCoverage.epoch &&
            (input.canonicalCoverage.endSeq === null ||
              item.timelineCursor.seq > input.canonicalCoverage.endSeq)) ||
          (item.kind === "assistant_message" &&
            canonicalTailAssistant?.kind === "assistant_message" &&
            item.text.startsWith(canonicalTailAssistant.text)),
      )
    : nextHead.filter(
        (item) =>
          item.kind === "user_message" &&
          item.clientMessageId !== undefined &&
          sendingClientMessageIds.has(item.clientMessageId),
      );

  let reconciledTail = nextTail;
  const reconciledHeadIndexes = new Set<number>();
  for (const [headIndex, item] of retainedHead.entries()) {
    const merged = baselineMergeRetainedLifecycleItem(reconciledTail, item);
    if (!merged) continue;
    reconciledTail = merged;
    reconciledHeadIndexes.add(headIndex);
  }
  const tailIds = new Set(reconciledTail.map((item) => item.id));
  return {
    tail: reconciledTail,
    head: retainedHead.filter(
      (item, index) =>
        !reconciledHeadIndexes.has(index) &&
        (item.kind === "assistant_message" || !tailIds.has(item.id)),
    ),
    acknowledgedClientMessageIds: [...acknowledgedClientMessageIds],
  };
}

function makeToolCall(
  id: string,
  callId: string,
  seq: number,
  status: "running" | "completed" = "running",
  turnId?: string,
): AgentToolCallItem {
  return {
    kind: "tool_call",
    id,
    ...(turnId ? { turnId } : {}),
    timelineCursor: { epoch: "epoch-1", seq, anchorSeq: seq },
    timestamp: new Date(1_700_000_000_000 + seq * 1000),
    payload: {
      source: "agent",
      data: {
        provider: "claude",
        callId,
        name: "read_file",
        status,
        error: null,
        detail: { type: "unknown", input: { path: `/tmp/${callId}` }, output: null },
      },
    },
  };
}

function makePluginItem(
  id: string,
  pluginId: string,
  pluginItemId: string,
  seq: number,
): PluginTimelineStreamItem {
  return {
    kind: "plugin",
    id,
    pluginId,
    pluginItemId,
    itemKind: "card",
    version: 1,
    data: { seq },
    timelineCursor: { epoch: "epoch-1", seq, anchorSeq: seq },
    timestamp: new Date(1_700_000_000_000 + seq * 1000),
  };
}

function makeAssistantItem(
  id: string,
  seq: number,
  text: string,
  messageId?: string,
): AssistantMessageItem {
  return {
    kind: "assistant_message",
    id,
    ...(messageId ? { messageId } : {}),
    timelineCursor: { epoch: "epoch-1", seq, anchorSeq: seq },
    text,
    timestamp: new Date(1_700_000_000_000 + seq * 1000),
  };
}

function makeThoughtItem(id: string, seq: number, text: string): ThoughtItem {
  return {
    kind: "thought",
    id,
    timelineCursor: { epoch: "epoch-1", seq, anchorSeq: seq },
    text,
    timestamp: new Date(1_700_000_000_000 + seq * 1000),
    status: "ready",
  };
}

function makeUserItem(
  id: string,
  seq: number | undefined,
  text: string,
  opts?: { clientMessageId?: string; messageId?: string },
): UserMessageItem {
  return {
    kind: "user_message",
    id,
    ...(opts?.clientMessageId !== undefined ? { clientMessageId: opts.clientMessageId } : {}),
    ...(opts?.messageId !== undefined ? { messageId: opts.messageId } : {}),
    ...(seq !== undefined ? { timelineCursor: { epoch: "epoch-1", seq, anchorSeq: seq } } : {}),
    text,
    timestamp: new Date(1_700_000_000_000 + (seq ?? 0) * 1000),
  };
}

function makeCompactionItem(
  id: string,
  seq: number,
  status: "loading" | "completed",
): CompactionItem {
  return {
    kind: "compaction",
    id,
    timelineCursor: { epoch: "epoch-1", seq, anchorSeq: seq },
    status,
    timestamp: new Date(1_700_000_000_000 + seq * 1000),
  };
}

function makeTodoListItem(id: string, seq: number, label: string): TodoListItem {
  return {
    kind: "todo_list",
    id,
    provider: "claude",
    timelineCursor: { epoch: "epoch-1", seq, anchorSeq: seq },
    timestamp: new Date(1_700_000_000_000 + seq * 1000),
    items: [{ text: label, completed: false }],
    activity: { type: "created", count: 1 },
  };
}

function buildTimelineWorkloads(size: number) {
  const tail: StreamItem[] = [];
  const head: StreamItem[] = [];
  const hydrated: StreamItem[] = [];

  for (let i = 0; i < size; i += 1) {
    const seq = i + 1;
    const mod = i % 5;
    if (mod === 0) {
      tail.push(makeToolCall(`tail-tool-${i}`, `call-${i}`, seq, "running", `turn-${i % 10}`));
    } else if (mod === 1) {
      tail.push(makePluginItem(`tail-plugin-${i}`, "p1", `item-${i}`, seq));
    } else if (mod === 2) {
      tail.push(makeAssistantItem(`tail-asst-${i}`, seq, `assistant-${i}`, `msg-${i}`));
    } else if (mod === 3) {
      tail.push(makeThoughtItem(`tail-thought-${i}`, seq, `thought-${i}`));
    } else {
      tail.push(
        makeUserItem(`tail-user-${i}`, seq, `prompt-${i}`, { clientMessageId: `client-${i}` }),
      );
    }
  }

  const headCount = Math.max(20, Math.floor(size / 5));
  for (let i = 0; i < headCount; i += 1) {
    const seq = size + i + 1;
    if (i % 3 === 0) {
      head.push(makeToolCall(`head-tool-${i}`, `head-call-${i}`, seq, "running"));
    } else if (i % 3 === 1) {
      head.push(makePluginItem(`head-plugin-${i}`, "p2", `head-item-${i}`, seq));
    } else {
      head.push(
        makeUserItem(`head-user-${i}`, seq, `head-prompt-${i}`, {
          clientMessageId: `head-client-${i}`,
        }),
      );
    }
  }

  for (let i = 0; i < size; i += 1) {
    const seq = i + 1;
    const mod = i % 5;
    if (i % 5 === 4 && i < headCount) {
      hydrated.push(
        makeUserItem(`hyd-head-user-${i}`, size + i + 1, `head-prompt-${i}`, {
          clientMessageId: `head-client-${i}`,
          messageId: `server-head-${i}`,
        }),
      );
    } else if (i % 10 === 7) {
      hydrated.push(makeAssistantItem(`hyd-new-${i}`, size + headCount + i, `brand-new-${i}`));
    } else if (mod === 0) {
      hydrated.push(makeToolCall(`hyd-tool-${i}`, `call-${i}`, seq, "completed", `turn-${i % 10}`));
    } else if (mod === 1) {
      hydrated.push(makePluginItem(`hyd-plugin-${i}`, "p1", `item-${i}`, seq));
    } else if (mod === 2) {
      hydrated.push(makeAssistantItem(`hyd-asst-${i}`, seq, `assistant-${i}`, `msg-${i}`));
    } else if (mod === 3) {
      hydrated.push(makeThoughtItem(`hyd-thought-${i}`, seq, `thought-${i}`));
    } else {
      hydrated.push(
        makeUserItem(`hyd-user-${i}`, seq, `prompt-${i}`, {
          clientMessageId: `client-${i}`,
          messageId: `server-${i}`,
        }),
      );
    }
  }

  const canonical: StreamItem[] = [];
  const previousTail: StreamItem[] = [];
  const previousHead: StreamItem[] = [];
  const canonicalEndSeq = size * 2;
  for (let i = 0; i < size; i += 1) {
    const seq = i + 1;
    const mod = i % 5;
    if (mod === 0) {
      canonical.push(makeToolCall(`canon-tool-${i}`, `call-${i}`, seq, "running", `turn-${i % 8}`));
    } else if (mod === 1) {
      canonical.push(makePluginItem(`canon-plugin-${i}`, "p1", `item-${i}`, seq));
    } else if (mod === 2) {
      canonical.push(
        makeUserItem(`canon-user-${i}`, seq, `prompt-${i}`, {
          clientMessageId: `client-${i}`,
          messageId: `msg-${i}`,
        }),
      );
      if (i % 2 === 0) {
        previousTail.push(
          makeUserItem(`prev-tail-user-${i}`, undefined, `prompt-${i}`, {
            clientMessageId: `client-${i}`,
          }),
        );
      } else {
        previousHead.push(
          makeUserItem(`prev-head-user-${i}`, undefined, `prompt-${i}`, {
            clientMessageId: `client-${i}`,
          }),
        );
      }
    } else if (mod === 3 && i % 50 === 3) {
      canonical.push(makeCompactionItem(`canon-compact-${i}`, seq, "loading"));
    } else {
      canonical.push(makeAssistantItem(`canon-asst-${i}`, seq, `reply-${i}`, `amsg-${i}`));
    }
  }
  canonical.push(makeTodoListItem("canon-todo-last", canonicalEndSeq, "step-1"));

  const headUpdates = Math.max(50, Math.floor(size / 2));
  for (let i = 0; i < headUpdates; i += 1) {
    const targetIdx = i * 2;
    const futureSeq = canonicalEndSeq + i + 1;
    if (targetIdx < size) {
      const mod = targetIdx % 5;
      if (mod === 0) {
        previousHead.push(
          makeToolCall(
            `head-tool-upd-${i}`,
            `call-${targetIdx}`,
            futureSeq,
            "completed",
            `turn-${targetIdx % 8}`,
          ),
        );
      } else if (mod === 1) {
        previousHead.push(
          makePluginItem(`head-plugin-upd-${i}`, "p1", `item-${targetIdx}`, futureSeq),
        );
      } else if (mod === 3 && targetIdx % 50 === 3) {
        previousHead.push(makeCompactionItem(`head-compact-done-${i}`, futureSeq, "completed"));
      }
    }
  }
  previousHead.push(makeTodoListItem("head-todo-upd", canonicalEndSeq + headUpdates + 1, "step-2"));

  return {
    promptWindow: { hydrated, tail, head },
    canonicalInput: {
      canonical,
      previousTail,
      previousHead,
      sendingClientMessageIds: [],
      preserveContinuity: true,
      canonicalCoverage: { epoch: "epoch-1", endSeq: canonicalEndSeq },
    } satisfies CanonicalStreamReplacementInput,
  };
}

function runTimelineReconcile(variant: Variant, iterations: number): number {
  const { promptWindow, canonicalInput } = buildTimelineWorkloads(600);
  let checksum = 0;
  if (variant === "before") {
    for (let i = 0; i < iterations; i += 1) {
      const pw = baselineReconcilePromptWindowItems(promptWindow);
      const cr = baselineReplaceWithCanonicalStream(canonicalInput);
      checksum +=
        pw.page.length +
        pw.tail.length +
        pw.head.length +
        pw.acknowledgedClientMessageIds.length +
        cr.tail.length +
        cr.head.length +
        cr.acknowledgedClientMessageIds.length;
    }
  } else {
    for (let i = 0; i < iterations; i += 1) {
      const pw = reconcilePromptWindowItems(promptWindow);
      const cr = replaceWithCanonicalStream(canonicalInput);
      checksum +=
        pw.page.length +
        pw.tail.length +
        pw.head.length +
        pw.acknowledgedClientMessageIds.length +
        cr.tail.length +
        cr.head.length +
        cr.acknowledgedClientMessageIds.length;
    }
  }
  return checksum;
}

// ---------------------------------------------------------------------------
// CLI Dispatch
// ---------------------------------------------------------------------------

const DEFAULT_ITERS: Record<RunMode, Record<KernelName, number>> = {
  cpuprof: {
    "codex-notifications": 2_500,
    "omp-rpc-events": 250,
    "markdown-math-scan": 80,
    "timeline-reconcile": 100,
  },
  callgrind: {
    "codex-notifications": 40,
    "omp-rpc-events": 4,
    "markdown-math-scan": 3,
    "timeline-reconcile": 3,
  },
};

const KERNELS: Record<KernelName, (variant: Variant, iters: number) => number> = {
  "codex-notifications": runCodexNotifications,
  "omp-rpc-events": runOmpRpcEvents,
  "markdown-math-scan": runMarkdownMathScan,
  "timeline-reconcile": runTimelineReconcile,
};

function parseArgs() {
  const argv = process.argv.slice(2);
  let kernel = "codex-notifications";
  let variant: Variant = "after";
  let mode: RunMode = "cpuprof";
  let iterations: number | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--kernel" && argv[i + 1]) kernel = argv[++i]!;
    else if (arg === "--variant" && argv[i + 1]) variant = argv[++i] as Variant;
    else if (arg === "--mode" && argv[i + 1]) mode = argv[++i] as RunMode;
    else if (arg === "--iterations" && argv[i + 1]) iterations = Number(argv[++i]);
  }
  return { kernel, variant, mode, iterations };
}

const { kernel, variant, mode, iterations } = parseArgs();
const targets: KernelName[] =
  kernel === "all" ? (Object.keys(KERNELS) as KernelName[]) : [kernel as KernelName];

for (const name of targets) {
  const fn = KERNELS[name];
  if (!fn) {
    console.error(`Unknown kernel: ${name}`);
    process.exit(1);
  }
  const iters = iterations ?? DEFAULT_ITERS[mode][name];
  const warmupIters =
    mode === "callgrind"
      ? Math.max(1, Math.floor(iters / 10))
      : Math.max(2, Math.floor(iters / 20));
  fn(variant, warmupIters);

  const t0 = performance.now();
  const checksum = fn(variant, iters);
  const ms = performance.now() - t0;
  console.log(
    JSON.stringify({
      kernel: name,
      variant,
      mode,
      iterations: iters,
      ms: Number(ms.toFixed(2)),
      checksum,
      maxRssKiB: process.resourceUsage().maxRSS,
    }),
  );
}
