import assert from "node:assert/strict";
import {
  DaemonClientRuntimeMetrics,
  getTopCounts,
  getTopHandlerTimings,
  type RuntimeMetricsHandlerTiming,
  type RuntimeMetricsHandlerTimingSummary,
} from "../paseo/packages/client/src/daemon-client-runtime-metrics";

/**
 * Baseline (pre-optimization) implementation for apples-to-apples comparison:
 * - Full-Map clones + .clear() in consumeCurrentBucket()
 * - Full-array copies + O(N log N) .sort() in getTopCounts() and getTopHandlerTimings()
 * - Repeated this.buckets.shift() in pruneBuckets()
 * - Always clones/merges into a fresh aggregate bucket even when only 1 bucket is active
 */
function baselineGetTopCounts(map: Map<string, number>, limit: number): Array<[string, number]> {
  return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
}

function baselineGetTopHandlerTimings(
  map: Map<string, RuntimeMetricsHandlerTiming>,
  limit: number,
): RuntimeMetricsHandlerTimingSummary[] {
  const rows = [...map.entries()].map(([type, value]) => ({
    type,
    count: value.count,
    totalMs: Math.round(value.totalMs),
    avgMs: Math.round((value.totalMs / value.count) * 100) / 100,
    maxMs: Math.round(value.maxMs * 100) / 100,
  }));
  rows.sort((a, b) => b.totalMs - a.totalMs);
  return rows.slice(0, limit);
}

interface BaselineBucket {
  inboundMessageCounts: Map<string, number>;
  inboundMessageBytes: Map<string, number>;
  inboundMessageHandlerMs: Map<string, RuntimeMetricsHandlerTiming>;
  inboundAgentStreamCounts: Map<string, number>;
  inboundAgentStreamByAgentCounts: Map<string, number>;
  inboundBinaryFrameCounts: Map<string, number>;
  endedAt: number;
}

class BaselineDaemonClientRuntimeMetrics {
  private readonly startedAt = Date.now();
  private readonly windowMs: number;
  private readonly buckets: BaselineBucket[] = [];
  private readonly inboundMessageCounts = new Map<string, number>();
  private readonly inboundMessageBytes = new Map<string, number>();
  private readonly inboundMessageHandlerMs = new Map<string, RuntimeMetricsHandlerTiming>();
  private readonly inboundAgentStreamCounts = new Map<string, number>();
  private readonly inboundAgentStreamByAgentCounts = new Map<string, number>();
  private readonly inboundBinaryFrameCounts = new Map<string, number>();

  constructor(
    private readonly logger: { info(obj: object, msg?: string): void },
    private readonly context: {
      connectionPath: "direct" | "relay";
      serverId: string | null;
      getConnectionStatus: () => string;
    },
    options?: { windowMs?: number },
  ) {
    this.windowMs =
      typeof options?.windowMs === "number" && options.windowMs > 0 ? options.windowMs : 60_000;
  }

  recordMessage(type: string, bytes: number, handlerMs: number): void {
    this.inboundMessageCounts.set(type, (this.inboundMessageCounts.get(type) ?? 0) + 1);
    this.inboundMessageBytes.set(type, (this.inboundMessageBytes.get(type) ?? 0) + bytes);
    const existing = this.inboundMessageHandlerMs.get(type);
    if (existing) {
      existing.count += 1;
      existing.totalMs += handlerMs;
      existing.maxMs = Math.max(existing.maxMs, handlerMs);
    } else {
      this.inboundMessageHandlerMs.set(type, { count: 1, totalMs: handlerMs, maxMs: handlerMs });
    }
  }

  recordAgentStream(payload: {
    agentId: string;
    event: { type: string; item?: { type: string } };
  }): void {
    const eventType =
      payload.event.type === "timeline" && payload.event.item
        ? `timeline:${payload.event.item.type}`
        : payload.event.type;
    this.inboundAgentStreamCounts.set(
      eventType,
      (this.inboundAgentStreamCounts.get(eventType) ?? 0) + 1,
    );
    this.inboundAgentStreamByAgentCounts.set(
      payload.agentId,
      (this.inboundAgentStreamByAgentCounts.get(payload.agentId) ?? 0) + 1,
    );
  }

  recordBinaryFrame(kind: string, bytes: number, handlerMs: number): void {
    this.inboundBinaryFrameCounts.set(kind, (this.inboundBinaryFrameCounts.get(kind) ?? 0) + 1);
    this.inboundMessageBytes.set(
      `binary:${kind}`,
      (this.inboundMessageBytes.get(`binary:${kind}`) ?? 0) + bytes,
    );
    const existing = this.inboundMessageHandlerMs.get(`binary:${kind}`);
    if (existing) {
      existing.count += 1;
      existing.totalMs += handlerMs;
      existing.maxMs = Math.max(existing.maxMs, handlerMs);
    } else {
      this.inboundMessageHandlerMs.set(`binary:${kind}`, {
        count: 1,
        totalMs: handlerMs,
        maxMs: handlerMs,
      });
    }
  }

  flush(options?: { final?: boolean }): void {
    const now = Date.now();
    if (this.inboundMessageCounts.size > 0 || this.inboundBinaryFrameCounts.size > 0) {
      this.buckets.push({
        inboundMessageCounts: new Map(this.inboundMessageCounts),
        inboundMessageBytes: new Map(this.inboundMessageBytes),
        inboundMessageHandlerMs: new Map(
          [...this.inboundMessageHandlerMs.entries()].map(([key, value]) => [
            key,
            { count: value.count, totalMs: value.totalMs, maxMs: value.maxMs },
          ]),
        ),
        inboundAgentStreamCounts: new Map(this.inboundAgentStreamCounts),
        inboundAgentStreamByAgentCounts: new Map(this.inboundAgentStreamByAgentCounts),
        inboundBinaryFrameCounts: new Map(this.inboundBinaryFrameCounts),
        endedAt: now,
      });
      this.inboundMessageCounts.clear();
      this.inboundMessageBytes.clear();
      this.inboundMessageHandlerMs.clear();
      this.inboundAgentStreamCounts.clear();
      this.inboundAgentStreamByAgentCounts.clear();
      this.inboundBinaryFrameCounts.clear();
    }

    const cutoff = now - this.windowMs;
    while (this.buckets.length > 0 && this.buckets[0].endedAt < cutoff) {
      this.buckets.shift();
    }

    const aggregate: BaselineBucket = {
      inboundMessageCounts: new Map(),
      inboundMessageBytes: new Map(),
      inboundMessageHandlerMs: new Map(),
      inboundAgentStreamCounts: new Map(),
      inboundAgentStreamByAgentCounts: new Map(),
      inboundBinaryFrameCounts: new Map(),
      endedAt: Date.now(),
    };
    for (const bucket of this.buckets) {
      for (const [k, v] of bucket.inboundMessageCounts) {
        aggregate.inboundMessageCounts.set(k, (aggregate.inboundMessageCounts.get(k) ?? 0) + v);
      }
      for (const [k, v] of bucket.inboundMessageBytes) {
        aggregate.inboundMessageBytes.set(k, (aggregate.inboundMessageBytes.get(k) ?? 0) + v);
      }
      for (const [k, v] of bucket.inboundMessageHandlerMs) {
        const existing = aggregate.inboundMessageHandlerMs.get(k);
        if (existing) {
          existing.count += v.count;
          existing.totalMs += v.totalMs;
          existing.maxMs = Math.max(existing.maxMs, v.maxMs);
        } else {
          aggregate.inboundMessageHandlerMs.set(k, {
            count: v.count,
            totalMs: v.totalMs,
            maxMs: v.maxMs,
          });
        }
      }
      for (const [k, v] of bucket.inboundAgentStreamCounts) {
        aggregate.inboundAgentStreamCounts.set(
          k,
          (aggregate.inboundAgentStreamCounts.get(k) ?? 0) + v,
        );
      }
      for (const [k, v] of bucket.inboundAgentStreamByAgentCounts) {
        aggregate.inboundAgentStreamByAgentCounts.set(
          k,
          (aggregate.inboundAgentStreamByAgentCounts.get(k) ?? 0) + v,
        );
      }
      for (const [k, v] of bucket.inboundBinaryFrameCounts) {
        aggregate.inboundBinaryFrameCounts.set(
          k,
          (aggregate.inboundBinaryFrameCounts.get(k) ?? 0) + v,
        );
      }
    }

    const hasActivity =
      aggregate.inboundMessageCounts.size > 0 || aggregate.inboundBinaryFrameCounts.size > 0;
    if (!hasActivity && !options?.final) {
      return;
    }

    this.logger.info(
      {
        windowMs: Math.min(this.windowMs, Math.max(0, now - this.startedAt)),
        rollingWindowMs: this.windowMs,
        bucketCount: this.buckets.length,
        final: Boolean(options?.final),
        connectionPath: this.context.connectionPath,
        serverId: this.context.serverId,
        connectionStatus: this.context.getConnectionStatus(),
        inboundMessageTypesTop: baselineGetTopCounts(aggregate.inboundMessageCounts, 20),
        inboundMessageBytesTop: baselineGetTopCounts(aggregate.inboundMessageBytes, 20),
        inboundAgentStreamTypesTop: baselineGetTopCounts(aggregate.inboundAgentStreamCounts, 20),
        inboundAgentStreamAgentsTop: baselineGetTopCounts(
          aggregate.inboundAgentStreamByAgentCounts,
          20,
        ),
        inboundBinaryFrameTypesTop: baselineGetTopCounts(aggregate.inboundBinaryFrameCounts, 12),
        handlerTimingTop: baselineGetTopHandlerTimings(aggregate.inboundMessageHandlerMs, 20),
      },
      "ws_runtime_metrics_client",
    );
  }
}

function forceGC(): void {
  if (typeof Bun !== "undefined" && typeof Bun.gc === "function") {
    Bun.gc(true);
  }
}

function mb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function formatRatio(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "inf";
  return `${(beforeMs / afterMs).toFixed(1)}x`;
}

function withMockedNow<T>(getNow: () => number, fn: () => T): T {
  const originalNow = Date.now;
  Date.now = getNow;
  try {
    return fn();
  } finally {
    Date.now = originalNow;
  }
}

// ---------------------------------------------------------------------------
// 1. Exact equivalence check across multi-bucket sliding window + ties
// ---------------------------------------------------------------------------
{
  let fakeNow = 10_000;
  withMockedNow(
    () => fakeNow,
    () => {
      const baseLogs: object[] = [];
      const optLogs: object[] = [];
      const ctx = {
        connectionPath: "direct" as const,
        serverId: "srv-eq",
        getConnectionStatus: () => "connected",
      };
      const baseline = new BaselineDaemonClientRuntimeMetrics(
        { info: (obj) => baseLogs.push(obj) },
        ctx,
        { windowMs: 10_000 },
      );
      const optimized = new DaemonClientRuntimeMetrics({ info: (obj) => optLogs.push(obj) }, ctx, {
        windowMs: 10_000,
      });

      let seed = 0x12345678;
      for (let step = 0; step < 60; step += 1) {
        fakeNow += 1_000;
        for (let i = 0; i < 64; i += 1) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          const type = `msg-${seed % 40}`;
          const bytes = (seed >>> 8) % 4096;
          const ms = ((seed >>> 16) % 20) + ((seed >>> 24) % 10) * 0.1;
          baseline.recordMessage(type, bytes, ms);
          optimized.recordMessage(type, bytes, ms);

          const streamPayload = {
            agentId: `agent-${seed % 80}`,
            event: { type: "timeline", item: { type: "text" } },
          };
          baseline.recordAgentStream(streamPayload);
          optimized.recordAgentStream(
            streamPayload as Parameters<DaemonClientRuntimeMetrics["recordAgentStream"]>[0],
          );

          if (i % 4 === 0) {
            const kind = `bin-${seed % 20}`;
            baseline.recordBinaryFrame(kind, bytes, ms);
            optimized.recordBinaryFrame(kind, bytes, ms);
          }
        }
        baseline.flush(step === 59 ? { final: true } : undefined);
        optimized.flush(step === 59 ? { final: true } : undefined);
      }

      assert.deepEqual(optLogs, baseLogs);
    },
  );
  console.log("Equivalence check passed (60 sliding-window flushes with ties & pruning).");
}

// ---------------------------------------------------------------------------
// 2. Top-K Selection (getTopCounts & getTopHandlerTimings) on 100k–1M keys
// ---------------------------------------------------------------------------
console.log("\n=== Top-K Selection on High-Cardinality Maps (100k – 1M keys) ===");
{
  for (const keyCount of [100_000, 250_000, 1_000_000]) {
    const countMap = new Map<string, number>();
    const timingMap = new Map<string, RuntimeMetricsHandlerTiming>();
    let seed = 0xdeadbeef;
    for (let i = 0; i < keyCount; i += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const key = `agent-${i}`;
      countMap.set(key, (seed % 500) + 1);
      const totalMs = ((seed >>> 8) % 500) + ((seed >>> 20) % 10) * 0.1;
      timingMap.set(key, {
        count: (seed % 10) + 1,
        totalMs,
        maxMs: totalMs / 2,
      });
    }

    assert.deepEqual(getTopCounts(countMap, 20), baselineGetTopCounts(countMap, 20));
    assert.deepEqual(
      getTopHandlerTimings(timingMap, 20),
      baselineGetTopHandlerTimings(timingMap, 20),
    );

    const repeats = keyCount >= 1_000_000 ? 3 : 5;

    let t0 = performance.now();
    for (let r = 0; r < repeats; r += 1) {
      baselineGetTopCounts(countMap, 20);
    }
    const baseCountMs = (performance.now() - t0) / repeats;

    t0 = performance.now();
    for (let r = 0; r < repeats; r += 1) {
      getTopCounts(countMap, 20);
    }
    const optCountMs = (performance.now() - t0) / repeats;

    t0 = performance.now();
    for (let r = 0; r < repeats; r += 1) {
      baselineGetTopHandlerTimings(timingMap, 20);
    }
    const baseTimingMs = (performance.now() - t0) / repeats;

    t0 = performance.now();
    for (let r = 0; r < repeats; r += 1) {
      getTopHandlerTimings(timingMap, 20);
    }
    const optTimingMs = (performance.now() - t0) / repeats;

    console.log(`\n  ${keyCount.toLocaleString()} distinct keys (top 20):`);
    console.log(
      `    getTopCounts         : baseline ${baseCountMs.toFixed(2)} ms | optimized ${optCountMs.toFixed(2)} ms (${formatRatio(baseCountMs, optCountMs)})`,
    );
    console.log(
      `    getTopHandlerTimings : baseline ${baseTimingMs.toFixed(2)} ms | optimized ${optTimingMs.toFixed(2)} ms (${formatRatio(baseTimingMs, optTimingMs)})`,
    );
  }
}

// ---------------------------------------------------------------------------
// 3. Full flush() with 100k – 1M distinct agent stream keys
// ---------------------------------------------------------------------------
console.log("\n=== Full flush() with 100k – 1M Distinct Agent Stream Keys ===");
for (const keyCount of [100_000, 250_000, 1_000_000]) {
  const keys = Array.from({ length: keyCount }, (_, i) => `agent-${i}`);

  let baseLog: object | undefined;
  let optLog: object | undefined;
  let baseFlushMs = 0;
  let optFlushMs = 0;
  let baseHeapDelta = 0;
  let optHeapDelta = 0;

  const fixedNow = 100_000;
  withMockedNow(
    () => fixedNow,
    () => {
      const ctx = {
        connectionPath: "direct" as const,
        serverId: "srv-bench",
        getConnectionStatus: () => "connected",
      };

      // Baseline
      forceGC();
      const baseline = new BaselineDaemonClientRuntimeMetrics(
        { info: (obj) => (baseLog = obj) },
        ctx,
      );
      baseline.recordMessage("agent_stream", 128, 1.5);
      const streamEvent = { type: "timeline", item: { type: "text" } };
      for (let i = 0; i < keyCount; i += 1) {
        baseline.recordAgentStream({ agentId: keys[i], event: streamEvent });
      }
      forceGC();
      const baseMemBefore = process.memoryUsage();
      const tBase = performance.now();
      baseline.flush();
      baseFlushMs = performance.now() - tBase;
      const baseMemAfter = process.memoryUsage();
      baseHeapDelta = baseMemAfter.heapUsed - baseMemBefore.heapUsed;

      // Optimized
      forceGC();
      const optimized = new DaemonClientRuntimeMetrics({ info: (obj) => (optLog = obj) }, ctx);
      optimized.recordMessage("agent_stream", 128, 1.5);
      for (let i = 0; i < keyCount; i += 1) {
        optimized.recordAgentStream({
          agentId: keys[i],
          event: streamEvent,
        } as Parameters<DaemonClientRuntimeMetrics["recordAgentStream"]>[0]);
      }
      forceGC();
      const optMemBefore = process.memoryUsage();
      const tOpt = performance.now();
      optimized.flush();
      optFlushMs = performance.now() - tOpt;
      const optMemAfter = process.memoryUsage();
      optHeapDelta = optMemAfter.heapUsed - optMemBefore.heapUsed;
    },
  );

  assert.deepEqual(optLog, baseLog);
  console.log(
    `  ${keyCount.toLocaleString()} keys: baseline ${baseFlushMs.toFixed(2)} ms (heap ${mb(baseHeapDelta)}) | optimized ${optFlushMs.toFixed(2)} ms (heap ${mb(optHeapDelta)}) | speedup ${formatRatio(baseFlushMs, optFlushMs)}`,
  );
}

// ---------------------------------------------------------------------------
// 4. Bucket Pruning Churn (2,500 buckets accumulated & pruned)
// ---------------------------------------------------------------------------
console.log("\n=== Bucket Pruning Churn (2,500 Buckets Accumulated & Pruned) ===");
{
  const totalBuckets = 2_500;
  let fakeNow = 100_000;
  let baseLastLog: object | undefined;
  let optLastLog: object | undefined;

  const ctx = {
    connectionPath: "relay" as const,
    serverId: "srv-prune",
    getConnectionStatus: () => "connected",
  };

  let basePruneMs = 0;
  withMockedNow(
    () => fakeNow,
    () => {
      const baseline = new BaselineDaemonClientRuntimeMetrics(
        { info: (obj) => (baseLastLog = obj) },
        ctx,
        { windowMs: 5_000 },
      );
      for (let i = 0; i < totalBuckets; i += 1) {
        fakeNow = 100_000 + i;
        baseline.recordMessage("ping", 64, 1);
        if (i < totalBuckets - 1) {
          baseline.flush();
        }
      }
      fakeNow = 100_000 + totalBuckets + 5_000 - 2;
      const t0 = performance.now();
      baseline.flush();
      basePruneMs = performance.now() - t0;
    },
  );

  let optPruneMs = 0;
  fakeNow = 100_000;
  withMockedNow(
    () => fakeNow,
    () => {
      const optimized = new DaemonClientRuntimeMetrics({ info: (obj) => (optLastLog = obj) }, ctx, {
        windowMs: 5_000,
      });
      for (let i = 0; i < totalBuckets; i += 1) {
        fakeNow = 100_000 + i;
        optimized.recordMessage("ping", 64, 1);
        if (i < totalBuckets - 1) {
          optimized.flush();
        }
      }
      fakeNow = 100_000 + totalBuckets + 5_000 - 2;
      const t0 = performance.now();
      optimized.flush();
      optPruneMs = performance.now() - t0;
    },
  );

  assert.deepEqual(optLastLog, baseLastLog);
  console.log(
    `  Prune 2,499 of 2,500 buckets: baseline ${basePruneMs.toFixed(2)} ms | optimized ${optPruneMs.toFixed(3)} ms (${formatRatio(basePruneMs, optPruneMs)})`,
  );
}

// ---------------------------------------------------------------------------
// 5. High-Volume Message Recording (10M & 100M ops)
// ---------------------------------------------------------------------------
console.log("\n=== High-Volume Message Recording (10M & 100M ops) ===");
{
  const messageTypes = [
    "agent_stream",
    "terminal_output",
    "session_state",
    "ping",
    "pong",
    "diff_update",
    "workspace_sync",
    "metrics_ack",
  ];
  const fixedNow = 500_000;

  // 10M ops: Baseline vs Optimized with exact equivalence check
  const ops10M = 10_000_000;
  let baseLog10M: object | undefined;
  let optLog10M: object | undefined;
  let baseRecordMs = 0;
  let baseFlushMs = 0;
  let optRecordMs = 0;
  let optFlushMs = 0;

  withMockedNow(
    () => fixedNow,
    () => {
      const ctx = {
        connectionPath: "direct" as const,
        serverId: "srv-10m",
        getConnectionStatus: () => "connected",
      };

      forceGC();
      const baseline = new BaselineDaemonClientRuntimeMetrics(
        { info: (obj) => (baseLog10M = obj) },
        ctx,
      );
      let t0 = performance.now();
      for (let i = 0; i < ops10M; i += 1) {
        baseline.recordMessage(messageTypes[i & 7], (i & 1023) + 64, (i & 15) * 0.25);
      }
      baseRecordMs = performance.now() - t0;
      t0 = performance.now();
      baseline.flush();
      baseFlushMs = performance.now() - t0;

      forceGC();
      const optimized = new DaemonClientRuntimeMetrics({ info: (obj) => (optLog10M = obj) }, ctx);
      t0 = performance.now();
      for (let i = 0; i < ops10M; i += 1) {
        optimized.recordMessage(messageTypes[i & 7], (i & 1023) + 64, (i & 15) * 0.25);
      }
      optRecordMs = performance.now() - t0;
      t0 = performance.now();
      optimized.flush();
      optFlushMs = performance.now() - t0;
    },
  );

  assert.deepEqual(optLog10M, baseLog10M);
  console.log(`  10,000,000 ops (baseline vs optimized):`);
  console.log(
    `    Baseline : record ${(baseRecordMs / 1000).toFixed(2)} s (${(ops10M / (baseRecordMs * 1000)).toFixed(1)} M ops/s) | flush ${baseFlushMs.toFixed(3)} ms`,
  );
  console.log(
    `    Optimized: record ${(optRecordMs / 1000).toFixed(2)} s (${(ops10M / (optRecordMs * 1000)).toFixed(1)} M ops/s) | flush ${optFlushMs.toFixed(3)} ms`,
  );

  // 100M ops: Optimized sustained throughput + O(1) flush
  const ops100M = 100_000_000;
  let optLog100M: Record<string, unknown> | undefined;
  let opt100MRecordMs = 0;
  let opt100MFlushMs = 0;

  withMockedNow(
    () => fixedNow,
    () => {
      forceGC();
      const optimized = new DaemonClientRuntimeMetrics(
        { info: (obj) => (optLog100M = obj as Record<string, unknown>) },
        {
          connectionPath: "direct",
          serverId: "srv-100m",
          getConnectionStatus: () => "connected",
        },
      );
      let t0 = performance.now();
      for (let i = 0; i < ops100M; i += 1) {
        optimized.recordMessage(messageTypes[i & 7], (i & 1023) + 64, (i & 15) * 0.25);
      }
      opt100MRecordMs = performance.now() - t0;
      t0 = performance.now();
      optimized.flush();
      opt100MFlushMs = performance.now() - t0;
    },
  );

  const topTypes = optLog100M?.inboundMessageTypesTop as Array<[string, number]> | undefined;
  assert.equal(
    topTypes?.reduce((sum, [, c]) => sum + c, 0),
    ops100M,
  );
  console.log(
    `  100,000,000 ops (optimized): record ${(opt100MRecordMs / 1000).toFixed(2)} s (${(ops100M / (opt100MRecordMs * 1000)).toFixed(1)} M ops/s) | flush ${opt100MFlushMs.toFixed(3)} ms`,
  );
}
