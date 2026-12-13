import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  PluginProcessMessageSchema,
  PluginProcessRequestSchema,
  parsePluginProcessMessage,
  parsePluginProcessRequest,
  type PluginProcessMessage,
  type PluginProcessRequest,
} from "../paseo/packages/server/src/server/plugins/plugin-process-protocol.ts";

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function benchPaired(
  runBase: () => unknown,
  runOpt: () => unknown,
  samples = 9,
  warmup = 2,
): { baseMs: number; optMs: number } {
  for (let i = 0; i < warmup; i++) {
    if (i % 2 === 0) {
      runBase();
      runOpt();
    } else {
      runOpt();
      runBase();
    }
  }

  const baseSamples: number[] = [];
  const optSamples: number[] = [];

  for (let s = 0; s < samples; s++) {
    if (s % 2 === 0) {
      const t0 = performance.now();
      runBase();
      baseSamples.push(performance.now() - t0);

      const t1 = performance.now();
      runOpt();
      optSamples.push(performance.now() - t1);
    } else {
      const t1 = performance.now();
      runOpt();
      optSamples.push(performance.now() - t1);

      const t0 = performance.now();
      runBase();
      baseSamples.push(performance.now() - t0);
    }
  }

  return { baseMs: median(baseSamples), optMs: median(optSamples) };
}

function buildMixedMessages(count: number): PluginProcessMessage[] {
  const binaryFrame = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const templates: PluginProcessMessage[] = [
    {
      type: "paseo_frame",
      data: '{"id":"msg-1","type":"event","payload":{"seq":42,"delta":"hello"}}',
      isBinary: false,
    },
    {
      type: "paseo_frame",
      data: binaryFrame,
      isBinary: true,
    },
    {
      type: "provider.event",
      connectionId: "conn-1",
      event: {
        type: "timeline.item",
        sessionId: "sess-1",
        item: {
          id: "item-1",
          type: "assistant_message",
          text: "Streaming assistant response chunk with code and reasoning.",
          messageId: "m-1",
        },
        timestamp: "2026-12-13T08:00:00.000Z",
      },
    },
    {
      type: "provider.event",
      connectionId: "conn-1",
      event: {
        type: "timeline.item",
        sessionId: "sess-1",
        item: {
          id: "item-2",
          type: "tool_call",
          callId: "call-1",
          name: "read_file",
          status: "completed",
          error: null,
          detail: {
            type: "read",
            filePath: "/repo/src/index.ts",
            offset: 1,
            limit: 120,
          },
        },
      },
    },
    {
      type: "provider.event",
      connectionId: "conn-1",
      event: {
        type: "session.usage",
        sessionId: "sess-1",
        turnId: "turn-1",
        usage: {
          inputTokens: 12450,
          cachedInputTokens: 8200,
          outputTokens: 640,
          totalCostUsd: 0.014,
        },
      },
    },
    {
      type: "provider.event",
      connectionId: "conn-1",
      event: {
        type: "session.turn",
        sessionId: "sess-1",
        turnId: "turn-1",
        state: "completed",
        metrics: [{ label: "Duration", value: "1.2s", tone: "ok" }],
      },
    },
    {
      type: "subscription.event",
      subscriptionId: "sub-1",
      event: { channel: "status", updatedAt: 1734076800000, active: true },
    },
    {
      type: "tunnel.event",
      exposureId: "exp-1",
      event: {
        type: "ready",
        url: "https://preview.trycloudflare.com",
        stability: "ephemeral",
      },
    },
    {
      type: "result",
      requestId: "req-1",
      output: { ok: true, count: 12 },
    },
    {
      type: "provider.accepted",
      connectionId: "conn-1",
      acceptanceId: "acc-1",
    },
  ];

  const out: PluginProcessMessage[] = [];
  for (let i = 0; i < count; i++) {
    out.push(templates[i % templates.length]);
  }
  return out;
}

function buildMixedRequests(count: number): PluginProcessRequest[] {
  const binaryFrame = new Uint8Array([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
  const templates: PluginProcessRequest[] = [
    {
      type: "paseo_frame",
      data: '{"id":"req-1","method":"subscribe","params":{"topic":"agents"}}',
      isBinary: false,
    },
    {
      type: "paseo_frame",
      data: binaryFrame,
      isBinary: true,
    },
    {
      type: "provider.send",
      connectionId: "conn-1",
      acceptanceId: "acc-1",
      input: {
        type: "session.prompt",
        sessionId: "sess-1",
        prompt: {
          clientMessageId: "cm-1",
          delivery: "auto",
          input: {
            type: "message",
            content: [{ type: "text", text: "Explain the IPC protocol hot path." }],
          },
          clearPendingPermissions: false,
        },
      },
    },
    {
      type: "provider.send",
      connectionId: "conn-1",
      acceptanceId: "acc-2",
      input: {
        type: "session.configure",
        requestId: "req-2",
        sessionId: "sess-1",
        changes: { model: "sonnet", mode: "code", providerOptions: { reasoning: "medium" } },
      },
    },
    {
      type: "provider.send",
      connectionId: "conn-1",
      acceptanceId: "acc-3",
      input: {
        type: "session.permission",
        sessionId: "sess-1",
        permissionId: "perm-1",
        response: { behavior: "allow", selectedActionId: "allow_once" },
      },
    },
    {
      type: "provider.send",
      connectionId: "conn-1",
      acceptanceId: "acc-4",
      input: {
        type: "session.interrupt",
        requestId: "req-4",
        sessionId: "sess-1",
      },
    },
    {
      type: "invoke",
      requestId: "req-5",
      method: "workspace.summary",
      input: { workspaceId: "ws-1" },
    },
    {
      type: "subscribe",
      requestId: "req-6",
      subscriptionId: "sub-1",
      method: "logs.stream",
      input: { tail: 100 },
    },
    {
      type: "hook",
      requestId: "req-7",
      name: "agent.open.before",
      input: { cwd: "/repo", provider: "claude" },
    },
    {
      type: "tool.call",
      requestId: "req-8",
      agent: {
        id: "agent-1",
        workspaceId: "ws-1",
        parentAgentId: null,
        provider: "claude",
        cwd: "/repo",
        title: "Investigate perf",
        background: false,
        metadata: { source: "cli" },
      },
      name: "search",
      input: { query: "PluginProcessMessageSchema" },
    },
  ];

  const out: PluginProcessRequest[] = [];
  for (let i = 0; i < count; i++) {
    out.push(templates[i % templates.length]);
  }
  return out;
}

function buildPaseoFrames(count: number): PluginProcessMessage[] {
  const binaryFrame = new Uint8Array(64);
  const out: PluginProcessMessage[] = [];
  for (let i = 0; i < count; i++) {
    out.push(
      i % 2 === 0
        ? { type: "paseo_frame", data: `{"seq":${i},"kind":"ping"}`, isBinary: false }
        : { type: "paseo_frame", data: binaryFrame, isBinary: true },
    );
  }
  return out;
}

function buildProviderEvents(count: number): PluginProcessMessage[] {
  const events = buildMixedMessages(10).filter((m) => m.type === "provider.event");
  const out: PluginProcessMessage[] = [];
  for (let i = 0; i < count; i++) {
    out.push(events[i % events.length]);
  }
  return out;
}

const FRAME_COUNT = 20_000;
const mixedMessages = buildMixedMessages(FRAME_COUNT);
const mixedRequests = buildMixedRequests(FRAME_COUNT);
const paseoFrames = buildPaseoFrames(FRAME_COUNT);
const providerEvents = buildProviderEvents(FRAME_COUNT);
const halfMessages = mixedMessages.slice(0, FRAME_COUNT / 2);
const halfRequests = mixedRequests.slice(0, FRAME_COUNT / 2);

function runMessagesBaseline(items: readonly unknown[]): PluginProcessMessage[] {
  const out: PluginProcessMessage[] = [];
  for (let i = 0; i < items.length; i++) {
    const parsed = PluginProcessMessageSchema.safeParse(items[i]);
    if (!parsed.success) throw parsed.error;
    out.push(parsed.data);
  }
  return out;
}

function runMessagesOptimized(items: readonly unknown[]): PluginProcessMessage[] {
  const out: PluginProcessMessage[] = [];
  for (let i = 0; i < items.length; i++) {
    const parsed = parsePluginProcessMessage(items[i]);
    if (!parsed.success) throw parsed.error;
    out.push(parsed.data);
  }
  return out;
}

function runRequestsBaseline(items: readonly unknown[]): PluginProcessRequest[] {
  const out: PluginProcessRequest[] = [];
  for (let i = 0; i < items.length; i++) {
    const parsed = PluginProcessRequestSchema.safeParse(items[i]);
    if (!parsed.success) throw parsed.error;
    out.push(parsed.data);
  }
  return out;
}

function runRequestsOptimized(items: readonly unknown[]): PluginProcessRequest[] {
  const out: PluginProcessRequest[] = [];
  for (let i = 0; i < items.length; i++) {
    const parsed = parsePluginProcessRequest(items[i]);
    if (!parsed.success) throw parsed.error;
    out.push(parsed.data);
  }
  return out;
}

interface Scenario {
  label: string;
  runBase: () => unknown;
  runOpt: () => unknown;
}

const scenarios: Scenario[] = [
  {
    label: "20k mixed PluginProcessMessage (child->daemon)",
    runBase: () => runMessagesBaseline(mixedMessages),
    runOpt: () => runMessagesOptimized(mixedMessages),
  },
  {
    label: "20k mixed PluginProcessRequest (daemon->child)",
    runBase: () => runRequestsBaseline(mixedRequests),
    runOpt: () => runRequestsOptimized(mixedRequests),
  },
  {
    label: "20k paseo_frame (string + Uint8Array)",
    runBase: () => runMessagesBaseline(paseoFrames),
    runOpt: () => runMessagesOptimized(paseoFrames),
  },
  {
    label: "20k provider.event (timeline/usage/turn)",
    runBase: () => runMessagesBaseline(providerEvents),
    runOpt: () => runMessagesOptimized(providerEvents),
  },
  {
    label: "20k bidirectional mixed (10k msg + 10k req)",
    runBase: () => [runMessagesBaseline(halfMessages), runRequestsBaseline(halfRequests)],
    runOpt: () => [runMessagesOptimized(halfMessages), runRequestsOptimized(halfRequests)],
  },
];

console.log("Server Plugin IPC Protocol Validation Benchmark (paired median ms, 20k frames)");
console.log("=".repeat(104));

for (const scenario of scenarios) {
  const baseOut = scenario.runBase();
  const optOut = scenario.runOpt();
  assert.deepEqual(optOut, baseOut, `Result mismatch for ${scenario.label}`);

  const { baseMs, optMs } = benchPaired(scenario.runBase, scenario.runOpt);
  const speedup = baseMs / optMs;

  console.log(
    `${scenario.label.padEnd(50)} | base: ${baseMs.toFixed(2).padStart(7)}ms | opt: ${optMs
      .toFixed(3)
      .padStart(7)}ms | ${speedup.toFixed(2).padStart(6)}x`,
  );
}
