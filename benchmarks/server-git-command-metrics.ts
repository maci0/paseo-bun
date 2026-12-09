import assert from "node:assert/strict";
import {
  BoundedSampleReservoir,
  type GitCommandDurationStats,
  type GitCommandRuntimeMetricsSnapshot,
  GitCommandRuntimeMetricsWindow,
  MAX_SAMPLE_RESERVOIR_CAPACITY,
  topCounts,
} from "../paseo/packages/server/src/utils/git-command-runtime-metrics";

interface BaselineMetric {
  queuedAtMs: number;
  startedAtMs: number | null;
  provenance: string;
}

/**
 * Baseline (pre-optimization) implementation for apples-to-apples comparison:
 * - Unbounded `number[]` arrays for queueWaitSamples and executionSamples
 * - Stack-unsafe `Math.min(...Array.from(pendingCommands, ...))` in snapshotAndReset()
 * - Full array copy + O(N log N) `.sort()` with `localeCompare` in operationsTop and topCounts()
 */
class BaselineGitCommandRuntimeMetricsWindow {
  private readonly pendingCommands = new Set<BaselineMetric>();
  private readonly activeCommands = new Set<BaselineMetric>();
  private active = 0;
  private peakActive = 0;
  private peakPending = 0;
  private submittedCount = 0;
  private startedCount = 0;
  private completedCount = 0;
  private failedCount = 0;
  private timedOutCount = 0;
  private readonly queueWaitSamples: number[] = [];
  private readonly executionSamples: number[] = [];
  private readonly operationCounts = new Map<string, number>();
  private readonly provenanceCounts = new Map<string, number>();

  constructor(
    private readonly limits: {
      concurrencyLimit: number;
      maxProcessesPerSecond: number;
    },
    private readonly clock: () => number = Date.now,
  ) {}

  submit(operation: string, provenance = "unattributed"): BaselineMetric {
    const metric: BaselineMetric = { queuedAtMs: this.clock(), startedAtMs: null, provenance };
    this.pendingCommands.add(metric);
    this.submittedCount += 1;
    this.operationCounts.set(operation, (this.operationCounts.get(operation) ?? 0) + 1);
    this.provenanceCounts.set(provenance, (this.provenanceCounts.get(provenance) ?? 0) + 1);
    return metric;
  }

  start(metric: BaselineMetric): void {
    if (!this.pendingCommands.delete(metric)) {
      return;
    }
    const now = this.clock();
    metric.startedAtMs = now;
    this.activeCommands.add(metric);
    this.active += 1;
    this.startedCount += 1;
    this.peakActive = Math.max(this.peakActive, this.active);
    this.queueWaitSamples.push(Math.max(0, now - metric.queuedAtMs));
  }

  finish(metric: BaselineMetric, outcome: { success: boolean; timedOut: boolean }): void {
    if (metric.startedAtMs === null) {
      return;
    }
    const startedAtMs = metric.startedAtMs;
    metric.startedAtMs = null;
    this.activeCommands.delete(metric);
    this.active = Math.max(0, this.active - 1);
    this.completedCount += 1;
    if (!outcome.success) {
      this.failedCount += 1;
    }
    if (outcome.timedOut) {
      this.timedOutCount += 1;
    }
    this.executionSamples.push(Math.max(0, this.clock() - startedAtMs));
  }

  snapshotAndReset(
    limiter = { active: this.active, pending: this.pendingCommands.size },
  ): GitCommandRuntimeMetricsSnapshot {
    const now = this.clock();
    const oldestPendingAtMs = Math.min(
      ...Array.from(this.pendingCommands, (metric) => metric.queuedAtMs),
    );
    const snapshot: GitCommandRuntimeMetricsSnapshot = {
      concurrencyLimit: this.limits.concurrencyLimit,
      maxProcessesPerSecond: this.limits.maxProcessesPerSecond,
      active: limiter.active,
      pending: limiter.pending,
      peakActive: this.peakActive,
      peakPending: this.peakPending,
      oldestPendingMs:
        limiter.pending > 0 && Number.isFinite(oldestPendingAtMs)
          ? Math.max(0, now - oldestPendingAtMs)
          : 0,
      submitted: this.submittedCount,
      started: this.startedCount,
      completed: this.completedCount,
      failed: this.failedCount,
      timedOut: this.timedOutCount,
      queueWaitMs: baselineSummarizeDurations(this.queueWaitSamples),
      executionMs: baselineSummarizeDurations(this.executionSamples),
      operationsTop: baselineTopCounts(this.operationCounts),
      provenanceTop: baselineTopCounts(this.provenanceCounts),
      pendingProvenanceTop: baselineTopProvenance(this.pendingCommands),
      activeProvenanceTop: baselineTopProvenance(this.activeCommands),
    };

    this.peakActive = limiter.active;
    this.peakPending = limiter.pending;
    this.submittedCount = 0;
    this.startedCount = 0;
    this.completedCount = 0;
    this.failedCount = 0;
    this.timedOutCount = 0;
    this.queueWaitSamples.length = 0;
    this.executionSamples.length = 0;
    this.operationCounts.clear();
    this.provenanceCounts.clear();
    return snapshot;
  }
}

function baselineTopProvenance(commands: ReadonlySet<BaselineMetric>): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const command of commands) {
    counts.set(command.provenance, (counts.get(command.provenance) ?? 0) + 1);
  }
  return baselineTopCounts(counts);
}

function baselineTopCounts(
  counts: ReadonlyMap<string, number>,
  limit = 12,
): Array<[string, number]> {
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, limit);
}

function baselineSummarizeDurations(samples: number[]): GitCommandDurationStats {
  if (samples.length === 0) {
    return { count: 0, p50Ms: null, p95Ms: null, maxMs: null };
  }
  const sorted = [...samples].sort((left, right) => left - right);
  return {
    count: sorted.length,
    p50Ms: Math.round(sorted[Math.floor(sorted.length / 2)] ?? 0),
    p95Ms: Math.round(sorted[Math.ceil(sorted.length * 0.95) - 1] ?? 0),
    maxMs: Math.round(sorted[sorted.length - 1] ?? 0),
  };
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

const LIMITS = { concurrencyLimit: 4, maxProcessesPerSecond: 64 };
const SUCCESS_OUTCOME = { success: true, timedOut: false };

// ---------------------------------------------------------------------------
// 1. Exact equivalence assertions (4,096 samples & top-12 localeCompare ties)
// ---------------------------------------------------------------------------
{
  let now = 1_000;
  const baseline = new BaselineGitCommandRuntimeMetricsWindow(LIMITS, () => now);
  const optimized = new GitCommandRuntimeMetricsWindow(LIMITS, () => now);

  let seed = 0x12345678;
  for (let i = 0; i < MAX_SAMPLE_RESERVOIR_CAPACITY; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const waitMs = ((seed >>> 16) % 200) + (seed & 3) * 0.25;
    const execMs = ((seed >>> 8) % 500) + ((seed >>> 2) & 3) * 0.25;
    const op = `op-${String(seed % 50).padStart(2, "0")}`;
    const prov = `prov-${String((seed >>> 4) % 40).padStart(2, "0")}`;

    const baseCmd = baseline.submit(op, prov);
    const optCmd = optimized.submit(op, prov);
    now += waitMs;
    baseline.start(baseCmd);
    optimized.start(optCmd);
    now += execMs;
    baseline.finish(baseCmd, SUCCESS_OUTCOME);
    optimized.finish(optCmd, SUCCESS_OUTCOME);
  }

  // Also leave some pending and active commands with tied provenances
  for (let i = 0; i < 40; i += 1) {
    const prov = `pending-${i % 20}`;
    baseline.submit("status", prov);
    optimized.submit("status", prov);
  }
  for (let i = 0; i < 30; i += 1) {
    const prov = `active-${i % 18}`;
    const b = baseline.submit("diff", prov);
    const o = optimized.submit("diff", prov);
    now += 1;
    baseline.start(b);
    optimized.start(o);
  }
  now += 25;

  const baseSnap = baseline.snapshotAndReset();
  const optSnap = optimized.snapshotAndReset();
  assert.deepEqual(optSnap, baseSnap);
  console.log(
    "Equivalence check passed (exact 4,096-sample quantiles, oldestPendingMs, & top-12 localeCompare tie-breaking).",
  );
}

// ---------------------------------------------------------------------------
// 2. High-volume lifecycle streaming: Baseline vs Optimized (1M & 5M ops)
// ---------------------------------------------------------------------------
console.log("\n=== High-Volume Command Lifecycle: Baseline vs Optimized ===");
for (const ops of [1_000_000, 5_000_000]) {
  // Baseline
  forceGC();
  let baseNow = 1_000;
  const baseMemBefore = process.memoryUsage();
  const baseline = new BaselineGitCommandRuntimeMetricsWindow(LIMITS, () => baseNow);
  let t0 = performance.now();
  for (let i = 0; i < ops; i += 1) {
    const wait = (i & 255) + 1;
    const exec = (i & 1023) + 1;
    const cmd = baseline.submit("status", "workspace-refresh");
    baseNow += wait;
    baseline.start(cmd);
    baseNow += exec;
    baseline.finish(cmd, SUCCESS_OUTCOME);
  }
  const baseRecordMs = performance.now() - t0;
  const baseMemPeak = process.memoryUsage();
  t0 = performance.now();
  const baseSnap = baseline.snapshotAndReset();
  const baseSnapMs = performance.now() - t0;
  const baseTotalMs = baseRecordMs + baseSnapMs;

  // Optimized
  forceGC();
  let optNow = 1_000;
  const optMemBefore = process.memoryUsage();
  const optimized = new GitCommandRuntimeMetricsWindow(LIMITS, () => optNow);
  t0 = performance.now();
  for (let i = 0; i < ops; i += 1) {
    const wait = (i & 255) + 1;
    const exec = (i & 1023) + 1;
    const cmd = optimized.submit("status", "workspace-refresh");
    optNow += wait;
    optimized.start(cmd);
    optNow += exec;
    optimized.finish(cmd, SUCCESS_OUTCOME);
  }
  const optRecordMs = performance.now() - t0;
  const optMemPeak = process.memoryUsage();
  t0 = performance.now();
  const optSnap = optimized.snapshotAndReset();
  const optSnapMs = performance.now() - t0;
  const optTotalMs = optRecordMs + optSnapMs;

  assert.equal(optSnap.submitted, baseSnap.submitted);
  assert.equal(optSnap.started, baseSnap.started);
  assert.equal(optSnap.completed, baseSnap.completed);
  assert.equal(optSnap.queueWaitMs.count, baseSnap.queueWaitMs.count);
  assert.equal(optSnap.queueWaitMs.maxMs, baseSnap.queueWaitMs.maxMs);
  assert.equal(optSnap.executionMs.count, baseSnap.executionMs.count);
  assert.equal(optSnap.executionMs.maxMs, baseSnap.executionMs.maxMs);
  assert.deepEqual(optSnap.operationsTop, baseSnap.operationsTop);
  assert.deepEqual(optSnap.provenanceTop, baseSnap.provenanceTop);

  console.log(`\nOps: ${ops.toLocaleString()} (submit + start + finish each)`);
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
// 3. Billion-operation reservoir stress (Optimized only — baseline would OOM at >8 GiB per array)
// ---------------------------------------------------------------------------
console.log("\n=== Billion-Operation Duration Reservoir Stress (Optimized Only) ===");
for (const ops of [100_000_000, 1_000_000_000]) {
  forceGC();
  const memBefore = process.memoryUsage();
  const reservoir = new BoundedSampleReservoir();
  const t0 = performance.now();
  for (let i = 0; i < ops; i += 1) {
    reservoir.record((i & 1023) + 1);
  }
  const recordMs = performance.now() - t0;
  const memPeak = process.memoryUsage();
  const tSnap = performance.now();
  const stats = reservoir.summarize();
  const snapMs = performance.now() - tSnap;

  assert.equal(stats.count, ops);
  assert.equal(stats.maxMs, 1024);
  assert.equal(reservoir.min, 1);
  assert(stats.p50Ms !== null && stats.p50Ms >= 470 && stats.p50Ms <= 555);
  assert(stats.p95Ms !== null && stats.p95Ms >= 940 && stats.p95Ms <= 1010);

  const mopsPerSec = ops / (recordMs * 1_000);
  console.log(
    `  ${ops.toLocaleString()} ops: record ${(recordMs / 1000).toFixed(2)} s (${mopsPerSec.toFixed(1)} M ops/s) | summarize ${snapMs.toFixed(3)} ms | p50=${stats.p50Ms}, p95=${stats.p95Ms}, max=${stats.maxMs} | heap delta ${mb(memPeak.heapUsed - memBefore.heapUsed)} | peak rss ${mb(memPeak.rss)}`,
  );
}

// ---------------------------------------------------------------------------
// 4. 100k+ pending commands stack safety & provenance top-12
// ---------------------------------------------------------------------------
console.log("\n=== 100,000+ Pending Commands (oldestPendingMs & pendingProvenanceTop) ===");
{
  const pendingCount = 150_000;
  let baseNow = 1_000;
  const baseline = new BaselineGitCommandRuntimeMetricsWindow(LIMITS, () => baseNow);
  baseline.submit("status", "oldest-prov");
  baseNow += 50;
  for (let i = 1; i < pendingCount; i += 1) {
    baseline.submit("diff", `prov-${i % 200}`);
  }
  baseNow += 75;

  let baselineThrewRangeError = false;
  try {
    baseline.snapshotAndReset();
  } catch (error) {
    baselineThrewRangeError = error instanceof RangeError;
  }
  console.log(
    `  Baseline (${pendingCount.toLocaleString()} pending): ${baselineThrewRangeError ? "FAILED with RangeError (call stack overflow in Math.min(...))" : "completed"}`,
  );

  let optNow = 1_000;
  const optimized = new GitCommandRuntimeMetricsWindow(LIMITS, () => optNow);
  optimized.submit("status", "oldest-prov");
  optNow += 50;
  for (let i = 1; i < pendingCount; i += 1) {
    optimized.submit("diff", `prov-${i % 200}`);
  }
  optNow += 75;

  const t0 = performance.now();
  const optSnap = optimized.snapshotAndReset();
  const optSnapMs = performance.now() - t0;

  assert.equal(optSnap.pending, pendingCount);
  assert.equal(optSnap.oldestPendingMs, 125);
  assert.equal(optSnap.pendingProvenanceTop.length, 12);
  console.log(
    `  Optimized (${pendingCount.toLocaleString()} pending): snapshot ${optSnapMs.toFixed(2)} ms | oldestPendingMs=${optSnap.oldestPendingMs} | pendingProvenanceTop=${optSnap.pendingProvenanceTop.length} entries`,
  );
}

// ---------------------------------------------------------------------------
// 5. Top-12 selection (topCounts) on High-Cardinality Maps (100k & 250k keys)
// ---------------------------------------------------------------------------
console.log("\n=== Top-12 Selection (topCounts with localeCompare tie-breaking) ===");
for (const keyCount of [100_000, 250_000]) {
  const map = new Map<string, number>();
  let seed = 0xdeadbeef;
  for (let i = 0; i < keyCount; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    map.set(`prov-${String(seed % 100_000).padStart(5, "0")}-${i}`, (seed % 500) + 1);
  }

  const expected = baselineTopCounts(map, 12);
  const actual = topCounts(map, 12);
  assert.deepEqual(actual, expected);

  const repeats = 5;
  let t0 = performance.now();
  for (let r = 0; r < repeats; r += 1) {
    baselineTopCounts(map, 12);
  }
  const baseMs = (performance.now() - t0) / repeats;

  t0 = performance.now();
  for (let r = 0; r < repeats; r += 1) {
    topCounts(map, 12);
  }
  const optMs = (performance.now() - t0) / repeats;

  console.log(
    `  ${keyCount.toLocaleString()} keys (top 12): baseline ${baseMs.toFixed(2)} ms | optimized ${optMs.toFixed(2)} ms (${formatRatio(baseMs, optMs)})`,
  );
}
