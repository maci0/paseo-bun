import assert from "node:assert/strict";
import type { ProviderUpdateResult } from "@getpaseo/plugin/server/provider";
import type {
  ProviderInstallationUpdate,
  ProviderInstallationUpdateOperation,
  ProviderInstallationUpdateOutput,
  ProviderInstallationUpdateProgress,
} from "@getpaseo/protocol/messages";
import { ProviderUpdateOperation } from "../paseo/packages/server/src/server/agent/provider-installation/provider-update-operation.ts";

const DEFAULT_OUTPUT_LIMIT = 64 * 1024;

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline (O(N * W) Array.prototype.shift() queue)
// ---------------------------------------------------------------------------

interface ProviderUpdateOperationOptions {
  id: string;
  provider: string;
  startedAt: string;
  outputLimit: number;
  publish(progress: ProviderInstallationUpdateProgress): void;
}

class BaselineProviderUpdateOperation {
  private state: ProviderInstallationUpdateOperation;
  private readonly output: ProviderInstallationUpdateOutput[] = [];
  private outputLength = 0;
  private truncated = false;

  constructor(private readonly options: ProviderUpdateOperationOptions) {
    this.state = { status: "running", id: options.id, startedAt: options.startedAt };
    this.publish([]);
  }

  get running(): boolean {
    return this.state.status === "running";
  }

  append(entry: ProviderInstallationUpdateOutput): void {
    if (!this.running) return;
    const limit = this.options.outputLimit;
    const kept =
      entry.text.length > limit ? { type: entry.type, text: entry.text.slice(-limit) } : entry;
    if (kept !== entry) this.truncated = true;
    this.output.push(kept);
    this.outputLength += kept.text.length;
    while (this.outputLength > limit) {
      const dropped = this.output.shift()!;
      this.outputLength -= dropped.text.length;
      this.truncated = true;
    }
    this.publish([kept]);
  }

  settle(result: ProviderUpdateResult, finishedAt: string): void {
    if (!this.running) return;
    const { id, startedAt } = this.state;
    this.state =
      result.status === "succeeded"
        ? {
            status: "succeeded",
            id,
            startedAt,
            finishedAt,
            ...(result.message === undefined ? {} : { message: result.message }),
          }
        : { status: "failed", id, startedAt, finishedAt, message: result.message };
    this.publish([]);
  }

  snapshot(): ProviderInstallationUpdate {
    return {
      operation: this.state,
      output: [...this.output],
      ...(this.truncated ? { truncated: true } : {}),
    };
  }

  private publish(output: ProviderInstallationUpdateOutput[]): void {
    this.options.publish({ provider: this.options.provider, operation: this.state, output });
  }
}

// ---------------------------------------------------------------------------
// Workload generator & paired harness
// ---------------------------------------------------------------------------

interface Scenario {
  name: string;
  chunks: number;
  chunkSize: number;
  outputLimit: number;
  snapshotEvery: number;
  warmup: number;
  runs: number;
}

function buildChunks(count: number, chunkSize: number): ProviderInstallationUpdateOutput[] {
  const entries: ProviderInstallationUpdateOutput[] = [];
  const pad = "x".repeat(Math.max(0, chunkSize - 12));
  for (let i = 0; i < count; i += 1) {
    const seq = String(i).padStart(8, "0");
    entries.push({
      type: i % 5 === 0 ? "stderr" : "stdout",
      text: `${seq}:${pad}\n`.slice(0, chunkSize),
    });
  }
  return entries;
}

function runWorkload(
  Ctor: typeof BaselineProviderUpdateOperation | typeof ProviderUpdateOperation,
  entries: readonly ProviderInstallationUpdateOutput[],
  outputLimit: number,
  snapshotEvery: number,
): {
  publishedCount: number;
  lastPublished: ProviderInstallationUpdateProgress | undefined;
  sampledSnapshots: ProviderInstallationUpdate[];
  finalSnapshot: ProviderInstallationUpdate;
} {
  let publishedCount = 0;
  let lastPublished: ProviderInstallationUpdateProgress | undefined;
  const sampledSnapshots: ProviderInstallationUpdate[] = [];

  const op = new Ctor({
    id: "bench-op",
    provider: "claude",
    startedAt: "2026-01-01T00:00:00.000Z",
    outputLimit,
    publish(progress) {
      publishedCount += 1;
      lastPublished = progress;
    },
  });

  for (let i = 0; i < entries.length; i += 1) {
    op.append(entries[i]!);
    if (snapshotEvery > 0 && (i + 1) % snapshotEvery === 0) {
      sampledSnapshots.push(op.snapshot());
    }
  }

  op.settle({ status: "succeeded", message: "done" }, "2026-01-01T00:01:00.000Z");

  return {
    publishedCount,
    lastPublished,
    sampledSnapshots,
    finalSnapshot: op.snapshot(),
  };
}

function benchSync(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i += 1) fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

const scenarios: Scenario[] = [
  {
    name: "5k chunks (16B, 64KiB limit)",
    chunks: 5_000,
    chunkSize: 16,
    outputLimit: DEFAULT_OUTPUT_LIMIT,
    snapshotEvery: 0,
    warmup: 3,
    runs: 11,
  },
  {
    name: "10k chunks (16B, 64KiB limit)",
    chunks: 10_000,
    chunkSize: 16,
    outputLimit: DEFAULT_OUTPUT_LIMIT,
    snapshotEvery: 0,
    warmup: 2,
    runs: 9,
  },
  {
    name: "25k chunks (16B, 64KiB limit)",
    chunks: 25_000,
    chunkSize: 16,
    outputLimit: DEFAULT_OUTPUT_LIMIT,
    snapshotEvery: 0,
    warmup: 2,
    runs: 7,
  },
  {
    name: "50k chunks (16B, 64KiB limit)",
    chunks: 50_000,
    chunkSize: 16,
    outputLimit: DEFAULT_OUTPUT_LIMIT,
    snapshotEvery: 0,
    warmup: 1,
    runs: 5,
  },
  {
    name: "50k chunks (4B, 64KiB limit)",
    chunks: 50_000,
    chunkSize: 4,
    outputLimit: DEFAULT_OUTPUT_LIMIT,
    snapshotEvery: 0,
    warmup: 1,
    runs: 5,
  },
  {
    name: "25k chunks + snapshot@5000",
    chunks: 25_000,
    chunkSize: 16,
    outputLimit: DEFAULT_OUTPUT_LIMIT,
    snapshotEvery: 5_000,
    warmup: 2,
    runs: 7,
  },
];

console.log("Server ProviderUpdateOperation Queue Benchmark (median ms)");
console.log("=".repeat(82));

for (const scenario of scenarios) {
  const entries = buildChunks(scenario.chunks, scenario.chunkSize);

  const baselineOut = runWorkload(
    BaselineProviderUpdateOperation,
    entries,
    scenario.outputLimit,
    scenario.snapshotEvery,
  );
  const optimizedOut = runWorkload(
    ProviderUpdateOperation,
    entries,
    scenario.outputLimit,
    scenario.snapshotEvery,
  );
  assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

  const baseMs = benchSync(
    () =>
      runWorkload(
        BaselineProviderUpdateOperation,
        entries,
        scenario.outputLimit,
        scenario.snapshotEvery,
      ),
    scenario.warmup,
    scenario.runs,
  );
  const optMs = benchSync(
    () =>
      runWorkload(ProviderUpdateOperation, entries, scenario.outputLimit, scenario.snapshotEvery),
    scenario.warmup,
    scenario.runs,
  );
  const speedup = baseMs / optMs;

  console.log(
    `${scenario.name.padEnd(34)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
  );
}
