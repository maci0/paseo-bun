import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  CodexNotificationSchema,
  parseCodexNotification,
} from "../paseo/packages/server/src/server/agent/providers/codex-app-server-agent.ts";

type NotificationSample = {
  label: string;
  method: string;
  params: unknown;
};

const agentMessageDeltaSamples: NotificationSample[] = [
  {
    label: "item/agentMessage/delta (with threadId)",
    method: "item/agentMessage/delta",
    params: { threadId: "thread-1", itemId: "item-1", delta: "The quick brown " },
  },
  {
    label: "item/agentMessage/delta (no threadId)",
    method: "item/agentMessage/delta",
    params: { itemId: "item-1", delta: "fox jumps over " },
  },
  {
    label: "item/agentMessage/delta (extra fields)",
    method: "item/agentMessage/delta",
    params: { threadId: "thread-1", itemId: "item-1", delta: "the lazy dog.", seq: 42 },
  },
];

const reasoningDeltaSamples: NotificationSample[] = [
  {
    label: "item/reasoning/summaryTextDelta (with threadId)",
    method: "item/reasoning/summaryTextDelta",
    params: { threadId: "thread-1", itemId: "reason-1", delta: "Analyzing schema " },
  },
  {
    label: "item/reasoning/summaryTextDelta (no threadId)",
    method: "item/reasoning/summaryTextDelta",
    params: { itemId: "reason-1", delta: "dispatch cost..." },
  },
];

const execOutputDeltaSamples: NotificationSample[] = [
  {
    label: "codex/event/exec_command_output_delta (chunk)",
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
    label: "codex/event/exec_command_output_delta (delta fallback)",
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
];

const mixedNotificationSamples: NotificationSample[] = [
  ...agentMessageDeltaSamples,
  ...reasoningDeltaSamples,
  ...execOutputDeltaSamples,
  {
    label: "thread/started",
    method: "thread/started",
    params: { thread: { id: "thread-1" } },
  },
  {
    label: "turn/started",
    method: "turn/started",
    params: { threadId: "thread-1", turn: { id: "turn-1" } },
  },
  {
    label: "turn/completed",
    method: "turn/completed",
    params: {
      threadId: "thread-1",
      turn: { id: "turn-1", status: "completed", error: null },
    },
  },
  {
    label: "error",
    method: "error",
    params: {
      threadId: "thread-1",
      willRetry: true,
      error: { message: "transient", additionalDetails: "retry" },
    },
  },
  {
    label: "warning",
    method: "warning",
    params: { threadId: "thread-1", message: "context warning" },
  },
  {
    label: "turn/plan/updated",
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
    label: "turn/diff/updated",
    method: "turn/diff/updated",
    params: { threadId: "thread-1", diff: "@@ -1,2 +1,2 @@\n-a\n+b\n" },
  },
  {
    label: "thread/tokenUsage/updated",
    method: "thread/tokenUsage/updated",
    params: { threadId: "thread-1", tokenUsage: { total: { inputTokens: 500 } } },
  },
  {
    label: "thread/compacted",
    method: "thread/compacted",
    params: { threadId: "thread-1", turnId: "turn-2" },
  },
  {
    label: "item/started",
    method: "item/started",
    params: {
      threadId: "thread-1",
      turnId: "turn-1",
      item: { id: "item-5", type: "commandExecution", command: "npm test" },
    },
  },
  {
    label: "item/completed",
    method: "item/completed",
    params: {
      threadId: "thread-1",
      turnId: "turn-1",
      item: { id: "item-5", type: "commandExecution", status: "completed" },
    },
  },
  {
    label: "codex/event/item_started",
    method: "codex/event/item_started",
    params: {
      thread_id: "thread-1",
      turn_id: "turn-1",
      msg: { type: "item_started", item: { id: "item-6", type: "agentMessage" } },
    },
  },
  {
    label: "codex/event/item_completed",
    method: "codex/event/item_completed",
    params: {
      thread_id: "thread-1",
      turn_id: "turn-1",
      msg: { type: "item_completed", item: { id: "item-6", type: "agentMessage" } },
    },
  },
  {
    label: "codex/event/exec_command_begin",
    method: "codex/event/exec_command_begin",
    params: {
      threadId: "thread-1",
      msg: { type: "exec_command_begin", call_id: "call-1", command: ["ls"], cwd: "/repo" },
    },
  },
  {
    label: "codex/event/exec_command_end",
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
    label: "codex/event/terminal_interaction",
    method: "codex/event/terminal_interaction",
    params: {
      threadId: "thread-1",
      msg: { type: "terminal_interaction", call_id: "call-1", process_id: 1234, stdin: "\n" },
    },
  },
  {
    label: "item/commandExecution/terminalInteraction",
    method: "item/commandExecution/terminalInteraction",
    params: { threadId: "thread-1", itemId: "item-7", processId: "pty-1", stdin: "q\n" },
  },
  {
    label: "codex/event/patch_apply_begin",
    method: "codex/event/patch_apply_begin",
    params: {
      threadId: "thread-1",
      msg: { type: "patch_apply_begin", call_id: "p-1", changes: { "a.ts": {} } },
    },
  },
  {
    label: "codex/event/patch_apply_end",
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
    label: "item/fileChange/outputDelta",
    method: "item/fileChange/outputDelta",
    params: { threadId: "thread-1", itemId: "fc-1", delta: "+export const x = 1;\n" },
  },
  {
    label: "codex/event/turn_diff",
    method: "codex/event/turn_diff",
    params: {
      threadId: "thread-1",
      msg: { type: "turn_diff", unified_diff: "--- a/f\n+++ b/f\n" },
    },
  },
  {
    label: "codex/event/turn_aborted",
    method: "codex/event/turn_aborted",
    params: { threadId: "thread-1", msg: { type: "turn_aborted", reason: "interrupted" } },
  },
  {
    label: "codex/event/task_complete",
    method: "codex/event/task_complete",
    params: { threadId: "thread-1", msg: { type: "task_complete" } },
  },
  {
    label: "codex/event/thread_rolled_back",
    method: "codex/event/thread_rolled_back",
    params: { threadId: "thread-1", msg: { type: "thread_rolled_back", num_turns: 2 } },
  },
  {
    label: "account/rateLimits/updated",
    method: "account/rateLimits/updated",
    params: { rateLimits: { primary: { usedPercent: 10 } } },
  },
];

const unknownAndInvalidSamples: NotificationSample[] = [
  {
    label: "unknown method 1",
    method: "codex/event/heartbeat",
    params: { ts: 1234567890 },
  },
  {
    label: "unknown method 2",
    method: "account/profile/updated",
    params: { plan: "pro" },
  },
  {
    label: "invalid item/agentMessage/delta",
    method: "item/agentMessage/delta",
    params: { itemId: "item-1", delta: 42 },
  },
  {
    label: "invalid codex/event/exec_command_output_delta",
    method: "codex/event/exec_command_output_delta",
    params: { msg: { type: "wrong_type" } },
  },
  {
    label: "invalid account/rateLimits/updated",
    method: "account/rateLimits/updated",
    params: {},
  },
  {
    label: "invalid thread/started (null params)",
    method: "thread/started",
    params: null,
  },
];

const allSamples: NotificationSample[] = [...mixedNotificationSamples, ...unknownAndInvalidSamples];

// Verify exact equivalence before benchmarking.
for (const sample of allSamples) {
  const expected = CodexNotificationSchema.parse({
    method: sample.method,
    params: sample.params,
  });
  const actual = parseCodexNotification(sample.method, sample.params);
  assert.deepEqual(actual, expected, `Mismatch for ${sample.label}`);
}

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

function makeScenario(
  label: string,
  samples: NotificationSample[],
  iterations: number,
): { label: string; runBase: () => number; runOpt: () => number } {
  return {
    label,
    runBase: () => {
      let count = 0;
      for (let i = 0; i < iterations; i += 1) {
        const sample = samples[i % samples.length]!;
        const res = CodexNotificationSchema.parse({
          method: sample.method,
          params: sample.params,
        });
        if (res.kind !== "invalid_payload") {
          count += 1;
        }
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < iterations; i += 1) {
        const sample = samples[i % samples.length]!;
        const res = parseCodexNotification(sample.method, sample.params);
        if (res.kind !== "invalid_payload") {
          count += 1;
        }
      }
      return count;
    },
  };
}

const scenarios = [
  makeScenario("item/agentMessage/delta (20k)", agentMessageDeltaSamples, 20_000),
  makeScenario("item/reasoning/summaryTextDelta (20k)", reasoningDeltaSamples, 20_000),
  makeScenario("codex/event/exec_command_output_delta (20k)", execOutputDeltaSamples, 20_000),
  makeScenario("mixed all 28 known notifications (20k)", mixedNotificationSamples, 20_000),
  makeScenario("unknown + invalid notifications (20k)", unknownAndInvalidSamples, 20_000),
];

console.log("Server Codex Notification Dispatch Benchmark (median ms)");
console.log("=".repeat(96));

for (const scenario of scenarios) {
  const baseCount = scenario.runBase();
  const optCount = scenario.runOpt();
  assert.equal(optCount, baseCount, `Count mismatch for ${scenario.label}`);

  const baseMs = benchSync(scenario.runBase, 1, 5);
  const optMs = benchSync(scenario.runOpt, 2, 7);
  const speedup = baseMs / optMs;
  console.log(
    `${scenario.label.padEnd(46)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
  );
}
