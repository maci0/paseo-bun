import assert from "node:assert/strict";
import type {
  ProviderInstallationUpdate,
  ProviderInstallationUpdateOutput,
  ProviderInstallationUpdateProgress,
} from "@getpaseo/protocol/messages";
import {
  PROVIDER_UPDATE_OUTPUT_LIMIT,
  applyProviderUpdateProgress,
} from "../paseo/packages/app/src/components/provider-update-progress.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline (spread + reduce + while/shift)
// ---------------------------------------------------------------------------

function baselineApplyProviderUpdateProgress(
  current: ProviderInstallationUpdate | null,
  progress: ProviderInstallationUpdateProgress,
  options: { outputLimit: number } = { outputLimit: PROVIDER_UPDATE_OUTPUT_LIMIT },
): ProviderInstallationUpdate {
  const previous = current?.operation.id === progress.operation.id ? current : null;
  const limit = options.outputLimit;
  const output: ProviderInstallationUpdateOutput[] = [
    ...(previous?.output ?? []),
    ...progress.output,
  ];
  let length = output.reduce((total, entry) => total + entry.text.length, 0);
  let truncated = previous?.truncated ?? false;
  while (length > limit && output.length > 1) {
    length -= output.shift()!.text.length;
    truncated = true;
  }
  const last = output.at(-1);
  if (last && last.text.length > limit) {
    output[output.length - 1] = { type: last.type, text: last.text.slice(-limit) };
    truncated = true;
  }
  return { operation: progress.operation, output, ...(truncated ? { truncated: true } : {}) };
}

// ---------------------------------------------------------------------------
// Workload generator & paired harness
// ---------------------------------------------------------------------------

const RUNNING_OPERATION = {
  status: "running",
  id: "bench-update-1",
  startedAt: "2026-11-13T00:00:00.000Z",
} as const;

interface Scenario {
  name: string;
  initialChunks: number;
  burstChunks: number;
  batchSize: number;
  chunkSize: number;
  outputLimit: number;
  warmup: number;
  runs: number;
}

function buildChunks(
  count: number,
  chunkSize: number,
  prefix: string,
): ProviderInstallationUpdateOutput[] {
  const entries: ProviderInstallationUpdateOutput[] = [];
  const pad = "x".repeat(Math.max(0, chunkSize - 12));
  for (let i = 0; i < count; i += 1) {
    const seq = String(i).padStart(7, "0");
    entries.push({
      type: i % 5 === 0 ? "stderr" : "stdout",
      text: `${prefix}${seq}:${pad}\n`.slice(0, chunkSize),
    });
  }
  return entries;
}

function buildBatches(
  entries: readonly ProviderInstallationUpdateOutput[],
  batchSize: number,
): ProviderInstallationUpdateProgress[] {
  const batches: ProviderInstallationUpdateProgress[] = [];
  for (let i = 0; i < entries.length; i += batchSize) {
    batches.push({
      provider: "codex",
      operation: RUNNING_OPERATION,
      output: entries.slice(i, i + batchSize),
    });
  }
  return batches;
}

function runWorkload(
  fn: typeof applyProviderUpdateProgress,
  initial: ProviderInstallationUpdate | null,
  batches: readonly ProviderInstallationUpdateProgress[],
  outputLimit: number,
): ProviderInstallationUpdate | null {
  let state = initial;
  const opts = { outputLimit };
  for (let i = 0; i < batches.length; i += 1) {
    state = fn(state, batches[i]!, opts);
  }
  return state;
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
    name: "1k burst (64B, 64KiB limit)",
    initialChunks: 500,
    burstChunks: 1_000,
    batchSize: 1_000,
    chunkSize: 64,
    outputLimit: PROVIDER_UPDATE_OUTPUT_LIMIT,
    warmup: 5,
    runs: 15,
  },
  {
    name: "5k burst (32B, 64KiB limit)",
    initialChunks: 1_000,
    burstChunks: 5_000,
    batchSize: 5_000,
    chunkSize: 32,
    outputLimit: PROVIDER_UPDATE_OUTPUT_LIMIT,
    warmup: 3,
    runs: 11,
  },
  {
    name: "10k burst (32B, 64KiB limit)",
    initialChunks: 1_000,
    burstChunks: 10_000,
    batchSize: 10_000,
    chunkSize: 32,
    outputLimit: PROVIDER_UPDATE_OUTPUT_LIMIT,
    warmup: 2,
    runs: 9,
  },
  {
    name: "20k burst (32B, 64KiB limit)",
    initialChunks: 2_000,
    burstChunks: 20_000,
    batchSize: 20_000,
    chunkSize: 32,
    outputLimit: PROVIDER_UPDATE_OUTPUT_LIMIT,
    warmup: 2,
    runs: 7,
  },
  {
    name: "20k burst (16B, 64KiB limit)",
    initialChunks: 2_000,
    burstChunks: 20_000,
    batchSize: 20_000,
    chunkSize: 16,
    outputLimit: PROVIDER_UPDATE_OUTPUT_LIMIT,
    warmup: 2,
    runs: 7,
  },
  {
    name: "10k rolling (250/batch, 32B)",
    initialChunks: 1_000,
    burstChunks: 10_000,
    batchSize: 250,
    chunkSize: 32,
    outputLimit: PROVIDER_UPDATE_OUTPUT_LIMIT,
    warmup: 2,
    runs: 9,
  },
];

console.log("App applyProviderUpdateProgress Benchmark (median ms)");
console.log("=".repeat(82));

for (const scenario of scenarios) {
  const initialEntries = buildChunks(scenario.initialChunks, scenario.chunkSize, "p");
  const initialState: ProviderInstallationUpdate = {
    operation: RUNNING_OPERATION,
    output: initialEntries,
  };
  const burstEntries = buildChunks(scenario.burstChunks, scenario.chunkSize, "b");
  const batches = buildBatches(burstEntries, scenario.batchSize);

  const baselineOut = runWorkload(
    baselineApplyProviderUpdateProgress,
    initialState,
    batches,
    scenario.outputLimit,
  );
  const optimizedOut = runWorkload(
    applyProviderUpdateProgress,
    initialState,
    batches,
    scenario.outputLimit,
  );
  assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

  const baseMs = benchSync(
    () =>
      runWorkload(baselineApplyProviderUpdateProgress, initialState, batches, scenario.outputLimit),
    scenario.warmup,
    scenario.runs,
  );
  const optMs = benchSync(
    () => runWorkload(applyProviderUpdateProgress, initialState, batches, scenario.outputLimit),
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
