import assert from "node:assert/strict";
import {
  getTopCounts,
  type WebSocketRuntimeMetricsSnapshot,
  WebSocketRuntimeMetricsWindow,
} from "../paseo/packages/server/src/server/websocket/runtime-metrics";

/**
 * Baseline (pre-optimization) implementation for apples-to-apples comparison:
 * - Unbounded `number[]` arrays for bufferedAmountSamples and requestLatencies
 * - Full array copy + O(N log N) sort in getTopCounts and computeLatencyStats
 */
class BaselineWebSocketRuntimeMetricsWindow {
  private windowStartedAt = 0;
  private readonly inboundSessionRequestCounts = new Map<string, number>();
  private readonly outboundBinaryFrameCounts = new Map<string, number>();
  private readonly bufferedAmountSamples: number[] = [];
  private readonly requestLatencies = new Map<string, number[]>();

  recordInboundSessionRequest(type: string): void {
    this.inboundSessionRequestCounts.set(type, (this.inboundSessionRequestCounts.get(type) ?? 0) + 1);
  }

  recordOutboundBinaryFrame(bufferedAmount?: number): void {
    this.outboundBinaryFrameCounts.set("binary", (this.outboundBinaryFrameCounts.get("binary") ?? 0) + 1);
    if (typeof bufferedAmount === "number") {
      this.bufferedAmountSamples.push(bufferedAmount);
    }
  }

  recordRequestLatency(type: string, durationMs: number): void {
    let latencies = this.requestLatencies.get(type);
    if (!latencies) {
      latencies = [];
      this.requestLatencies.set(type, latencies);
    }
    latencies.push(durationMs);
  }

  snapshotAndReset(): Pick<
    WebSocketRuntimeMetricsSnapshot,
    "inboundSessionRequestTypesTop" | "outboundBinaryFrameTypesTop" | "bufferedAmount" | "latency"
  > {
    const inboundSessionRequestTypesTop = baselineGetTopCounts(this.inboundSessionRequestCounts, 20);
    const outboundBinaryFrameTypesTop = baselineGetTopCounts(this.outboundBinaryFrameCounts, 12);

    let bufferedAmount: WebSocketRuntimeMetricsSnapshot["bufferedAmount"];
    if (this.bufferedAmountSamples.length === 0) {
      bufferedAmount = { p95: null, max: null };
    } else {
      const samples = [...this.bufferedAmountSamples].sort((a, b) => a - b);
      const p95Index = Math.ceil(samples.length * 0.95) - 1;
      bufferedAmount = {
        p95: samples[p95Index] ?? 0,
        max: samples[samples.length - 1] ?? 0,
      };
    }

    const latency: WebSocketRuntimeMetricsSnapshot["latency"] = [];
    for (const [type, latencies] of this.requestLatencies) {
      if (latencies.length === 0) continue;
      const sorted = [...latencies].sort((a, b) => a - b);
      const count = sorted.length;
      latency.push({
        type,
        count,
        minMs: Math.round(sorted[0] ?? 0),
        maxMs: Math.round(sorted[count - 1] ?? 0),
        p50Ms: Math.round(sorted[Math.floor(count / 2)] ?? 0),
        totalMs: Math.round(sorted.reduce((sum, v) => sum + v, 0)),
      });
    }
    latency.sort((a, b) => b.totalMs - a.totalMs);

    this.inboundSessionRequestCounts.clear();
    this.outboundBinaryFrameCounts.clear();
    this.bufferedAmountSamples.length = 0;
    this.requestLatencies.clear();
    this.windowStartedAt += 1;

    return {
      inboundSessionRequestTypesTop,
      outboundBinaryFrameTypesTop,
      bufferedAmount,
      latency: latency.slice(0, 15),
    };
  }
}

function baselineGetTopCounts(map: Map<string, number>, limit: number): Array<[string, number]> {
  return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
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

// ---------------------------------------------------------------------------
// 1. Exact equivalence assertions (small samples & top-K tie-breaking)
// ---------------------------------------------------------------------------
{
  const baseline = new BaselineWebSocketRuntimeMetricsWindow();
  const optimized = new WebSocketRuntimeMetricsWindow(() => 1_000);

  let seed = 0x12345678;
  for (let i = 0; i < 4096; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const buffered = seed % 65_536;
    const latency = ((seed >>> 16) % 500) + 0.25;
    const type = `req-${i % 30}`;

    baseline.recordOutboundBinaryFrame(buffered);
    optimized.recordOutboundBinaryFrame(buffered);
    baseline.recordRequestLatency(type, latency);
    optimized.recordRequestLatency(type, latency);
    baseline.recordInboundSessionRequest(`msg-${i % 60}`);
    optimized.recordInboundSessionRequest(`msg-${i % 60}`);
  }

  const baseSnap = baseline.snapshotAndReset();
  const optSnap = optimized.snapshotAndReset();
  assert.deepEqual(optSnap.bufferedAmount, baseSnap.bufferedAmount);
  assert.deepEqual(optSnap.latency, baseSnap.latency);
  assert.deepEqual(optSnap.inboundSessionRequestTypesTop, baseSnap.inboundSessionRequestTypesTop);
  assert.deepEqual(optSnap.outboundBinaryFrameTypesTop, baseSnap.outboundBinaryFrameTypesTop);
  console.log("Equivalence check passed (exact 4,096-sample quantiles & top-K tie-breaking).");
}

// ---------------------------------------------------------------------------
// 2. High-volume streaming: Baseline vs Optimized (1M & 5M ops)
// ---------------------------------------------------------------------------
console.log("\n=== High-Volume Streaming: Baseline vs Optimized ===");
for (const ops of [1_000_000, 5_000_000]) {
  // Baseline
  forceGC();
  const baseMemBefore = process.memoryUsage();
  const baseline = new BaselineWebSocketRuntimeMetricsWindow();
  let t0 = performance.now();
  for (let i = 0; i < ops; i += 1) {
    const val = (i & 1023) + 1;
    baseline.recordOutboundBinaryFrame(val);
    baseline.recordRequestLatency("stream", val);
  }
  const baseRecordMs = performance.now() - t0;
  const baseMemPeak = process.memoryUsage();
  t0 = performance.now();
  const baseSnap = baseline.snapshotAndReset();
  const baseSnapMs = performance.now() - t0;
  const baseTotalMs = baseRecordMs + baseSnapMs;

  // Optimized
  forceGC();
  const optMemBefore = process.memoryUsage();
  const optimized = new WebSocketRuntimeMetricsWindow(() => 1_000);
  t0 = performance.now();
  for (let i = 0; i < ops; i += 1) {
    const val = (i & 1023) + 1;
    optimized.recordOutboundBinaryFrame(val);
    optimized.recordRequestLatency("stream", val);
  }
  const optRecordMs = performance.now() - t0;
  const optMemPeak = process.memoryUsage();
  t0 = performance.now();
  const optSnap = optimized.snapshotAndReset();
  const optSnapMs = performance.now() - t0;
  const optTotalMs = optRecordMs + optSnapMs;

  assert.equal(optSnap.outboundBinaryFrameTypesTop[0]?.[1], ops);
  assert.equal(optSnap.bufferedAmount.max, baseSnap.bufferedAmount.max);
  assert.equal(optSnap.latency[0]?.count, baseSnap.latency[0]?.count);
  assert.equal(optSnap.latency[0]?.minMs, baseSnap.latency[0]?.minMs);
  assert.equal(optSnap.latency[0]?.maxMs, baseSnap.latency[0]?.maxMs);
  assert.equal(optSnap.latency[0]?.totalMs, baseSnap.latency[0]?.totalMs);

  console.log(`\nOps: ${ops.toLocaleString()} (binary frame + request latency each)`);
  console.log(
    `  Baseline : record ${baseRecordMs.toFixed(1)} ms | snapshot ${baseSnapMs.toFixed(1)} ms | total ${baseTotalMs.toFixed(1)} ms | heap delta ${mb(baseMemPeak.heapUsed - baseMemBefore.heapUsed)} | rss delta ${mb(baseMemPeak.rss - baseMemBefore.rss)}`,
  );
  console.log(
    `  Optimized: record ${optRecordMs.toFixed(1)} ms | snapshot ${optSnapMs.toFixed(3)} ms | total ${optTotalMs.toFixed(1)} ms | heap delta ${mb(optMemPeak.heapUsed - optMemBefore.heapUsed)} | rss delta ${mb(optMemPeak.rss - optMemBefore.rss)}`,
  );
  console.log(
    `  Speedup  : total ${formatRatio(baseTotalMs, optTotalMs)} | snapshot ${formatRatio(baseSnapMs, optSnapMs)}`,
  );
}

// ---------------------------------------------------------------------------
// 3. Billion-operation streaming (Optimized only — baseline would OOM at >16 GiB)
// ---------------------------------------------------------------------------
console.log("\n=== Billion-Operation Streaming (Optimized Only) ===");
for (const ops of [100_000_000, 1_000_000_000]) {
  forceGC();
  const memBefore = process.memoryUsage();
  const metrics = new WebSocketRuntimeMetricsWindow(() => 1_000);
  const t0 = performance.now();
  for (let i = 0; i < ops; i += 1) {
    metrics.recordOutboundBinaryFrame((i & 1023) + 1);
  }
  const recordMs = performance.now() - t0;
  const memPeak = process.memoryUsage();
  const tSnap = performance.now();
  const snap = metrics.snapshotAndReset();
  const snapMs = performance.now() - tSnap;

  assert.equal(snap.outboundBinaryFrameTypesTop[0]?.[1], ops);
  assert.equal(snap.bufferedAmount.max, 1024);
  assert(snap.bufferedAmount.p95 !== null && snap.bufferedAmount.p95 >= 940 && snap.bufferedAmount.p95 <= 1010);

  const mopsPerSec = ops / (recordMs * 1_000);
  console.log(
    `  ${ops.toLocaleString()} ops: record ${(recordMs / 1000).toFixed(2)} s (${mopsPerSec.toFixed(1)} M ops/s) | snapshot ${snapMs.toFixed(3)} ms | p95=${snap.bufferedAmount.p95}, max=${snap.bufferedAmount.max} | heap delta ${mb(memPeak.heapUsed - memBefore.heapUsed)} | peak rss ${mb(memPeak.rss)}`,
  );
}

// ---------------------------------------------------------------------------
// 4. Top-K selection & snapshotAndReset() with 100k+ map keys
// ---------------------------------------------------------------------------
console.log("\n=== Top-K Selection (getTopCounts) on High-Cardinality Maps ===");
for (const keyCount of [100_000, 250_000]) {
  const map = new Map<string, number>();
  let seed = 0xdeadbeef;
  for (let i = 0; i < keyCount; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    map.set(`agent-${i}`, (seed % 500) + 1);
  }

  const expected = baselineGetTopCounts(map, 20);
  const actual = getTopCounts(map, 20);
  assert.deepEqual(actual, expected);

  const repeats = 10;
  let t0 = performance.now();
  for (let r = 0; r < repeats; r += 1) {
    baselineGetTopCounts(map, 20);
  }
  const baseMs = (performance.now() - t0) / repeats;

  t0 = performance.now();
  for (let r = 0; r < repeats; r += 1) {
    getTopCounts(map, 20);
  }
  const optMs = (performance.now() - t0) / repeats;

  console.log(
    `  ${keyCount.toLocaleString()} keys (top 20): baseline ${baseMs.toFixed(2)} ms | optimized ${optMs.toFixed(2)} ms (${formatRatio(baseMs, optMs)})`,
  );
}

console.log("\n=== snapshotAndReset() with 100,000 Count Keys + 50,000 Latency Types ===");
{
  const countKeys = 100_000;
  const latencyKeys = 50_000;
  const baseline = new BaselineWebSocketRuntimeMetricsWindow();
  const optimized = new WebSocketRuntimeMetricsWindow(() => 1_000);

  let seed = 0xabcdef01;
  for (let i = 0; i < countKeys; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const key = `req-${i}`;
    const repeats = (seed % 3) + 1;
    for (let j = 0; j < repeats; j += 1) {
      baseline.recordInboundSessionRequest(key);
      optimized.recordInboundSessionRequest(key);
    }
  }
  for (let i = 0; i < latencyKeys; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const key = `lat-${i}`;
    const dur = (seed % 500) + 1;
    baseline.recordRequestLatency(key, dur);
    optimized.recordRequestLatency(key, dur);
  }

  let t0 = performance.now();
  const baseSnap = baseline.snapshotAndReset();
  const baseMs = performance.now() - t0;

  t0 = performance.now();
  const optSnap = optimized.snapshotAndReset();
  const optMs = performance.now() - t0;

  assert.deepEqual(optSnap.inboundSessionRequestTypesTop, baseSnap.inboundSessionRequestTypesTop);
  assert.deepEqual(optSnap.latency, baseSnap.latency);

  console.log(
    `  snapshotAndReset: baseline ${baseMs.toFixed(2)} ms | optimized ${optMs.toFixed(2)} ms (${formatRatio(baseMs, optMs)})`,
  );
}
