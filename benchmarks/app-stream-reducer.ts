import assert from "node:assert/strict";
import type { AgentStreamEventPayload } from "@getpaseo/protocol/messages";
import {
  applyStreamEvent,
  flushHeadToTail,
  isAgentToolCallItem,
  mergeAgentToolCallItem,
  reduceStreamUpdate,
  streamTimelineItemIdentity,
  type AgentToolCallData,
  type AgentToolCallItem,
  type StreamItem,
  type ToolCallItem,
} from "../paseo/packages/app/src/types/stream.ts";

/** Exact pre-optimization `agentToolCallIdentity` baseline. */
function baselineAgentToolCallIdentity(input: { callId: string; turnId?: string }): string {
  if (!input.turnId) return input.callId;
  return `turn:${encodeURIComponent(input.turnId)}/${encodeURIComponent(input.callId)}`;
}

/** Exact pre-optimization `findExistingTimelineIdentityIndex` baseline. */
function baselineFindExistingTimelineIdentityIndex(state: StreamItem[], identity: string): number {
  return state.findIndex((entry) => streamTimelineItemIdentity(entry) === identity);
}

/** Exact pre-optimization `isUnchangedAgentToolCall`. */
function baselineIsUnchangedAgentToolCall(
  existing: AgentToolCallItem,
  merged: AgentToolCallItem,
): boolean {
  const before = existing.payload.data;
  const after = merged.payload.data;
  return (
    after.provider === before.provider &&
    after.callId === before.callId &&
    after.name === before.name &&
    after.mcp?.server === before.mcp?.server &&
    after.mcp?.tool === before.mcp?.tool &&
    after.status === before.status &&
    after.error === before.error &&
    after.detail === before.detail &&
    after.metadata === before.metadata &&
    merged.timelineCursor === existing.timelineCursor
  );
}

/** Exact pre-optimization `applyTimelineTurnId` baseline (always calls items.map). */
function baselineApplyTimelineTurnId(
  previous: StreamItem[],
  items: StreamItem[],
  turnId: string | undefined,
): StreamItem[] {
  if (!turnId || items === previous) return items;
  return items.map((item, index) =>
    item === previous[index] || item.turnId === turnId ? item : ({ ...item, turnId } as StreamItem),
  );
}

/** Exact pre-optimization live tool-call reduction (appendAgentToolCall + applyTimelineTurnId). */
function baselineReduceLiveToolCall(
  state: StreamItem[],
  event: Extract<AgentStreamEventPayload, { type: "timeline" }>,
  timestamp: Date,
): StreamItem[] {
  if (event.item.type !== "tool_call") {
    return reduceStreamUpdate(state, event, timestamp);
  }
  const data: AgentToolCallData = {
    provider: event.provider,
    callId: event.item.callId,
    name: event.item.name,
    status: event.item.status,
    error: event.item.error,
    detail: event.item.detail,
    ...(event.item.metadata !== undefined ? { metadata: event.item.metadata } : {}),
    ...(event.item.mcp !== undefined ? { mcp: event.item.mcp } : {}),
  };
  const turnId = event.turnId;
  const identity = baselineAgentToolCallIdentity({ callId: data.callId, turnId });
  const existingIndex = baselineFindExistingTimelineIdentityIndex(state, identity);

  let nextState: StreamItem[];
  if (existingIndex >= 0) {
    const existing = state[existingIndex];
    if (!existing || !isAgentToolCallItem(existing)) {
      nextState = state;
    } else {
      const merged = mergeAgentToolCallItem(existing, data, timestamp);
      if (baselineIsUnchangedAgentToolCall(existing, merged)) {
        nextState = state;
      } else {
        nextState = [...state];
        nextState[existingIndex] = merged;
      }
    }
  } else {
    const item: ToolCallItem = {
      kind: "tool_call",
      id: `agent_tool_${identity}`,
      ...(turnId ? { turnId } : {}),
      timestamp,
      payload: {
        source: "agent",
        data: {
          ...data,
          error: data.status === "failed" ? data.error : null,
        },
      },
    };
    nextState = [...state, item];
  }

  return baselineApplyTimelineTurnId(state, nextState, turnId);
}

/** Exact pre-optimization `flushHeadToTail` baseline. */
function baselineFlushHeadToTail(tail: StreamItem[], head: StreamItem[]): StreamItem[] {
  if (head.length === 0) {
    return tail;
  }
  const finalized = head.map((item) => {
    if (item.kind === "thought" && item.status !== "ready") {
      return { ...item, status: "ready" as const };
    }
    return item;
  });
  const tailIds = new Set(tail.map((item) => item.id));
  const newItems = finalized.filter((item) => !tailIds.has(item.id));
  if (newItems.length === 0) {
    return tail;
  }
  return [...tail, ...newItems];
}

interface TimedEvent {
  event: Extract<AgentStreamEventPayload, { type: "timeline" }>;
  timestamp: Date;
}

function buildToolCallEvents(toolCount: number): TimedEvent[] {
  const events: TimedEvent[] = [];
  let ts = 1_700_000_000_000;
  for (let i = 0; i < toolCount; i += 1) {
    const turnId = `turn-${Math.floor(i / 8)}/sub:${i % 3}`;
    const callId = `call_${i}:tool/exec`;
    events.push({
      event: {
        type: "timeline",
        provider: "claude",
        turnId,
        item: {
          type: "tool_call",
          callId,
          name: "shell",
          status: "running",
          error: null,
          detail: { type: "shell", command: `echo step-${i}` },
        },
      },
      timestamp: new Date((ts += 10)),
    });
    events.push({
      event: {
        type: "timeline",
        provider: "claude",
        turnId,
        item: {
          type: "tool_call",
          callId,
          name: "shell",
          status: "completed",
          error: null,
          detail: { type: "shell", command: `echo step-${i}`, output: `ok-${i}`, exitCode: 0 },
        },
      },
      timestamp: new Date((ts += 10)),
    });
  }
  return events;
}

function buildTailItems(count: number): StreamItem[] {
  const items: StreamItem[] = [];
  for (let i = 0; i < count; i += 1) {
    items.push({
      kind: "assistant_message",
      id: `tail-msg-${i}`,
      text: `Message ${i}`,
      timestamp: new Date(1_700_000_000_000 + i),
    });
  }
  return items;
}

function buildSmallHead(size: number, duplicateFirst: boolean): StreamItem[] {
  const head: StreamItem[] = [];
  for (let i = 0; i < size; i += 1) {
    if (i === 0 && duplicateFirst) {
      head.push({
        kind: "assistant_message",
        id: "tail-msg-0",
        text: "Message 0",
        timestamp: new Date(1_700_000_000_000),
      });
    } else if (i % 2 === 0) {
      head.push({
        kind: "thought",
        id: `head-thought-${i}`,
        text: `Thinking ${i}`,
        status: "loading",
        timestamp: new Date(1_700_001_000_000 + i),
      });
    } else {
      head.push({
        kind: "assistant_message",
        id: `head-msg-${i}`,
        text: `Assistant reply ${i}`,
        timestamp: new Date(1_700_001_000_000 + i),
      });
    }
  }
  return head;
}

function measureMedianMs(runs: number, fn: () => unknown): number {
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

interface Scenario {
  name: string;
  warmupRuns: number;
  runs: number;
  runBaseline: () => unknown;
  runOptimized: () => unknown;
}

const events250 = buildToolCallEvents(250);
const events600 = buildToolCallEvents(600);
const tail500 = buildTailItems(500);
const tail2000 = buildTailItems(2000);
const head1 = buildSmallHead(1, false);
const head3PartialDup = buildSmallHead(3, true);

const scenarios: Scenario[] = [
  {
    name: "live reduceStreamUpdate (250 tool calls x 2 lifecycle events = 500 updates)",
    warmupRuns: 2,
    runs: 11,
    runBaseline: () => {
      let state: StreamItem[] = [];
      for (const { event, timestamp } of events250) {
        state = baselineReduceLiveToolCall(state, event, timestamp);
      }
      return state;
    },
    runOptimized: () => {
      let state: StreamItem[] = [];
      for (const { event, timestamp } of events250) {
        state = reduceStreamUpdate(state, event, timestamp);
      }
      return state;
    },
  },
  {
    name: "live reduceStreamUpdate (600 tool calls x 2 lifecycle events = 1,200 updates)",
    warmupRuns: 2,
    runs: 7,
    runBaseline: () => {
      let state: StreamItem[] = [];
      for (const { event, timestamp } of events600) {
        state = baselineReduceLiveToolCall(state, event, timestamp);
      }
      return state;
    },
    runOptimized: () => {
      let state: StreamItem[] = [];
      for (const { event, timestamp } of events600) {
        state = reduceStreamUpdate(state, event, timestamp);
      }
      return state;
    },
  },
  {
    name: "flushHeadToTail (1-item head -> 500-item tail, 500 flushes)",
    warmupRuns: 3,
    runs: 15,
    runBaseline: () => {
      let out: StreamItem[] = tail500;
      for (let i = 0; i < 500; i += 1) {
        out = baselineFlushHeadToTail(tail500, head1);
      }
      return out;
    },
    runOptimized: () => {
      let out: StreamItem[] = tail500;
      for (let i = 0; i < 500; i += 1) {
        out = flushHeadToTail(tail500, head1);
      }
      return out;
    },
  },
  {
    name: "flushHeadToTail (1-item head -> 2,000-item tail, 200 flushes)",
    warmupRuns: 3,
    runs: 15,
    runBaseline: () => {
      let out: StreamItem[] = tail2000;
      for (let i = 0; i < 200; i += 1) {
        out = baselineFlushHeadToTail(tail2000, head1);
      }
      return out;
    },
    runOptimized: () => {
      let out: StreamItem[] = tail2000;
      for (let i = 0; i < 200; i += 1) {
        out = flushHeadToTail(tail2000, head1);
      }
      return out;
    },
  },
  {
    name: "flushHeadToTail (3-item head w/ dup -> 2,000-item tail, 200 flushes)",
    warmupRuns: 3,
    runs: 15,
    runBaseline: () => {
      let out: StreamItem[] = tail2000;
      for (let i = 0; i < 200; i += 1) {
        out = baselineFlushHeadToTail(tail2000, head3PartialDup);
      }
      return out;
    },
    runOptimized: () => {
      let out: StreamItem[] = tail2000;
      for (let i = 0; i < 200; i += 1) {
        out = flushHeadToTail(tail2000, head3PartialDup);
      }
      return out;
    },
  },
];

// Also verify end-to-end applyStreamEvent with interleaved thoughts + tool calls
{
  let tail: StreamItem[] = [];
  let head: StreamItem[] = [];
  for (let i = 0; i < 50; i += 1) {
    const turnId = `turn-${i}`;
    let res = applyStreamEvent({
      tail,
      head,
      event: {
        type: "timeline",
        provider: "claude",
        turnId,
        item: { type: "reasoning", text: `Thinking ${i}` },
      },
      timestamp: new Date(1000 + i * 3),
    });
    tail = res.tail;
    head = res.head;
    res = applyStreamEvent({
      tail,
      head,
      event: {
        type: "timeline",
        provider: "claude",
        turnId,
        item: {
          type: "tool_call",
          callId: `c-${i}`,
          name: "shell",
          status: "running",
          error: null,
          detail: { type: "shell", command: "ls" },
        },
      },
      timestamp: new Date(1000 + i * 3 + 1),
    });
    tail = res.tail;
    head = res.head;
    res = applyStreamEvent({
      tail,
      head,
      event: {
        type: "timeline",
        provider: "claude",
        turnId,
        item: {
          type: "tool_call",
          callId: `c-${i}`,
          name: "shell",
          status: "completed",
          error: null,
          detail: { type: "shell", command: "ls", exitCode: 0 },
        },
      },
      timestamp: new Date(1000 + i * 3 + 2),
    });
    tail = res.tail;
    head = res.head;
  }
  assert.equal(tail.length, 100);
  assert.equal(head.length, 0);
}

console.log(
  "App stream reducer benchmark (baseline vs optimized: tool-call lookup, applyTimelineTurnId, flushHeadToTail)\n",
);

for (const scenario of scenarios) {
  const baselineResult = scenario.runBaseline();
  const optimizedResult = scenario.runOptimized();
  assert.deepEqual(
    optimizedResult,
    baselineResult,
    `Equivalence mismatch for scenario: ${scenario.name}`,
  );

  for (let i = 1; i < scenario.warmupRuns; i += 1) {
    scenario.runBaseline();
    scenario.runOptimized();
  }

  const baselineMs = measureMedianMs(scenario.runs, scenario.runBaseline);
  const optimizedMs = measureMedianMs(scenario.runs, scenario.runOptimized);
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);

  console.log(
    `${scenario.name}: baseline=${baselineMs.toFixed(3)}ms optimized=${optimizedMs.toFixed(3)}ms speedup=${speedup.toFixed(2)}x`,
  );
}

console.log("\nAll assert.deepEqual equivalence checks passed.");
