import assert from "node:assert/strict";
import {
  createSessionEventQueue,
  getSessionEventQueueLength,
  shiftSessionEventQueue,
  takeProviderSubagentTimelineBatchFromQueue,
  type SessionEventQueueItem,
} from "../paseo/packages/server/src/server/agent/agent-manager.ts";
import type {
  AgentProvider,
  AgentTimelineItem,
} from "../paseo/packages/server/src/server/agent/agent-sdk-types.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline (O(Q^2) array .shift() in pump + batch)
// ---------------------------------------------------------------------------

const MAX_PROVIDER_SUBAGENT_TIMELINE_BATCH = 256;

function baselineTakeProviderSubagentTimelineBatch(
  queue: SessionEventQueueItem[],
  provider: AgentProvider,
  subagentId: string,
  first: { item: AgentTimelineItem; timestamp?: string },
): Array<{ item: AgentTimelineItem; timestamp?: string }> {
  const batch = [first];
  while (batch.length < MAX_PROVIDER_SUBAGENT_TIMELINE_BATCH && queue.length > 0) {
    const next = queue[0]!;
    if (
      next.kind !== "event" ||
      next.event.type !== "provider_subagent" ||
      next.event.provider !== provider ||
      next.event.event.type !== "timeline" ||
      next.event.event.id !== subagentId
    ) {
      break;
    }
    queue.shift();
    batch.push({ item: next.event.event.item, timestamp: next.event.event.timestamp });
  }
  return batch;
}

interface DrainSummary {
  totalDispatched: number;
  barrierCount: number;
  subagentBatchCount: number;
  subagentItemCount: number;
  mainEventCount: number;
  checksum: number;
  batchSizeHistogram: Record<number, number>;
}

function hashStep(acc: number, value: number): number {
  return Math.imul(acc ^ value, 16777619) >>> 0;
}

function drainBaseline(items: readonly SessionEventQueueItem[]): DrainSummary {
  const queue: SessionEventQueueItem[] = items.slice();
  let totalDispatched = 0;
  let barrierCount = 0;
  let subagentBatchCount = 0;
  let subagentItemCount = 0;
  let mainEventCount = 0;
  let checksum = 2166136261;
  const batchSizeHistogram: Record<number, number> = {};

  while (queue.length > 0) {
    const head = queue.shift()!;
    totalDispatched += 1;
    if (head.kind === "barrier") {
      barrierCount += 1;
      checksum = hashStep(checksum, 1);
      continue;
    }
    const { event } = head;
    if (event.type === "provider_subagent" && event.event.type === "timeline") {
      const batch = baselineTakeProviderSubagentTimelineBatch(
        queue,
        event.provider,
        event.event.id,
        {
          item: event.event.item,
          timestamp: event.event.timestamp,
        },
      );
      subagentBatchCount += 1;
      subagentItemCount += batch.length;
      batchSizeHistogram[batch.length] = (batchSizeHistogram[batch.length] ?? 0) + 1;
      checksum = hashStep(checksum, batch.length * 31 + event.event.id.length);
      continue;
    }
    mainEventCount += 1;
    checksum = hashStep(checksum, event.type.length + 7);
  }

  return {
    totalDispatched,
    barrierCount,
    subagentBatchCount,
    subagentItemCount,
    mainEventCount,
    checksum,
    batchSizeHistogram,
  };
}

function drainOptimized(items: readonly SessionEventQueueItem[]): DrainSummary {
  const queue = createSessionEventQueue();
  for (let i = 0; i < items.length; i += 1) {
    queue.items.push(items[i]!);
  }
  let totalDispatched = 0;
  let barrierCount = 0;
  let subagentBatchCount = 0;
  let subagentItemCount = 0;
  let mainEventCount = 0;
  let checksum = 2166136261;
  const batchSizeHistogram: Record<number, number> = {};

  while (getSessionEventQueueLength(queue) > 0) {
    const head = shiftSessionEventQueue(queue)!;
    totalDispatched += 1;
    if (head.kind === "barrier") {
      barrierCount += 1;
      checksum = hashStep(checksum, 1);
      continue;
    }
    const { event } = head;
    if (event.type === "provider_subagent" && event.event.type === "timeline") {
      const batch = takeProviderSubagentTimelineBatchFromQueue(
        queue,
        event.provider,
        event.event.id,
        {
          item: event.event.item,
          timestamp: event.event.timestamp,
        },
      );
      subagentBatchCount += 1;
      subagentItemCount += batch.length;
      batchSizeHistogram[batch.length] = (batchSizeHistogram[batch.length] ?? 0) + 1;
      checksum = hashStep(checksum, batch.length * 31 + event.event.id.length);
      continue;
    }
    mainEventCount += 1;
    checksum = hashStep(checksum, event.type.length + 7);
  }

  assert.equal(queue.head, 0);
  assert.equal(queue.items.length, 0);

  return {
    totalDispatched,
    barrierCount,
    subagentBatchCount,
    subagentItemCount,
    mainEventCount,
    checksum,
    batchSizeHistogram,
  };
}

// ---------------------------------------------------------------------------
// Workload generator
// ---------------------------------------------------------------------------

function buildWorkload(count: number, mode: "mixed" | "subagent_burst"): SessionEventQueueItem[] {
  const items: SessionEventQueueItem[] = [];
  const sharedBarrier = Promise.resolve();

  let i = 0;
  while (i < count) {
    if (mode === "subagent_burst") {
      const subagentId = `sub-${Math.floor(i / 400) % 4}`;
      const provider: AgentProvider = Math.floor(i / 800) % 2 === 0 ? "claude" : "codex";
      items.push({
        kind: "event",
        event: {
          type: "provider_subagent",
          provider,
          event: {
            type: "timeline",
            id: subagentId,
            item: { type: "assistant_message", text: `sub-${i}` },
          },
        },
      });
      i += 1;
      continue;
    }

    const phase = i % 500;
    if (phase === 0 && i + 120 <= count) {
      const subagentId = `sub-${Math.floor(i / 500) % 3}`;
      const provider: AgentProvider = i % 1000 === 0 ? "claude" : "codex";
      for (let j = 0; j < 120; j += 1) {
        items.push({
          kind: "event",
          event: {
            type: "provider_subagent",
            provider,
            event: {
              type: "timeline",
              id: subagentId,
              item: { type: "assistant_message", text: `s-${i + j}` },
            },
          },
        });
      }
      i += 120;
      continue;
    }

    if (i % 250 === 125) {
      items.push({ kind: "barrier", wait: sharedBarrier });
      i += 1;
      continue;
    }

    items.push({
      kind: "event",
      event: {
        type: "timeline",
        provider: "claude",
        item: { type: "assistant_message", text: `m-${i}` },
      },
    });
    i += 1;
  }

  return items;
}

// ---------------------------------------------------------------------------
// Paired benchmark harness
// ---------------------------------------------------------------------------

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function benchPair(
  baseFn: () => unknown,
  optFn: () => unknown,
  warmup: number,
  runs: number,
): { baseMs: number; optMs: number } {
  for (let i = 0; i < warmup; i += 1) {
    baseFn();
    optFn();
  }
  const baseSamples: number[] = [];
  const optSamples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    if ((i & 1) === 0) {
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

interface Scenario {
  name: string;
  count: number;
  mode: "mixed" | "subagent_burst";
  warmup: number;
  runs: number;
}

const scenarios: Scenario[] = [
  { name: "1k queued (mixed stream + subagent)", count: 1_000, mode: "mixed", warmup: 5, runs: 15 },
  {
    name: "10k queued (mixed stream + subagent)",
    count: 10_000,
    mode: "mixed",
    warmup: 3,
    runs: 9,
  },
  {
    name: "50k queued (mixed stream + subagent)",
    count: 50_000,
    mode: "mixed",
    warmup: 1,
    runs: 5,
  },
  {
    name: "50k queued (subagent timeline bursts)",
    count: 50_000,
    mode: "subagent_burst",
    warmup: 1,
    runs: 5,
  },
];

function main(): void {
  console.log("Server AgentManager sessionEventQueues Benchmark (median ms)");
  console.log("=".repeat(88));

  for (const scenario of scenarios) {
    const workload = buildWorkload(scenario.count, scenario.mode);
    const baselineOut = drainBaseline(workload);
    const optimizedOut = drainOptimized(workload);
    assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

    const { baseMs, optMs } = benchPair(
      () => drainBaseline(workload),
      () => drainOptimized(workload),
      scenario.warmup,
      scenario.runs,
    );
    const speedup = baseMs / optMs;

    console.log(
      `${scenario.name.padEnd(40)} | base: ${baseMs.toFixed(3).padStart(9)}ms | opt: ${optMs
        .toFixed(3)
        .padStart(8)}ms | ${speedup.toFixed(1).padStart(7)}x`,
    );
  }
}

main();
