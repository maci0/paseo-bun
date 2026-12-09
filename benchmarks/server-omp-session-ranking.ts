import assert from "node:assert/strict";
import {
  type RankedSessionFile,
  selectTopRankedOmpSessionFiles,
} from "../paseo/packages/server/src/server/agent/providers/omp/session-descriptor.ts";

/** Exact pre-optimization sort + slice from `rankSessionFilesByMtime` / `listOmpImportableSessions`. */
function baselineSelectTopRankedOmpSessionFiles(
  entries: readonly RankedSessionFile[],
  limit?: number,
): RankedSessionFile[] {
  const sorted = entries
    .slice()
    .sort((left, right) => right.mtime.getTime() - left.mtime.getTime());
  return limit === undefined ? sorted : sorted.slice(0, limit);
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Distribution = "random" | "ascending" | "heavy-ties";

function buildSessionFiles(
  count: number,
  distribution: Distribution,
  seed: number,
): RankedSessionFile[] {
  const rand = createMulberry32(seed);
  const baseMs = 1_730_000_000_000;
  const entries: RankedSessionFile[] = [];
  for (let i = 0; i < count; i += 1) {
    let mtimeMs: number;
    if (distribution === "ascending") {
      mtimeMs = baseMs + i * 1_000;
    } else if (distribution === "heavy-ties") {
      mtimeMs = baseMs + Math.floor(rand() * 32) * 60_000;
    } else {
      mtimeMs = baseMs + Math.floor(rand() * 365 * 24 * 3600 * 1_000);
    }
    entries.push({
      file: `/home/user/.omp/agent/sessions/project-${i % 64}/session-${i}.jsonl`,
      mtime: new Date(mtimeMs),
    });
  }
  return entries;
}

function measureMedianMs(runs: number, fn: () => unknown): number {
  fn();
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
  count: number;
  limit: number | undefined;
  distribution: Distribution;
  seed: number;
  runs: number;
}

const scenarios: Scenario[] = [
  {
    name: "100k random OMP sessions, limit=20",
    count: 100_000,
    limit: 20,
    distribution: "random",
    seed: 101,
    runs: 7,
  },
  {
    name: "100k random OMP sessions, limit=500",
    count: 100_000,
    limit: 500,
    distribution: "random",
    seed: 102,
    runs: 7,
  },
  {
    name: "100k heavy-ties OMP sessions, limit=500",
    count: 100_000,
    limit: 500,
    distribution: "heavy-ties",
    seed: 103,
    runs: 7,
  },
  {
    name: "100k ascending (worst-case heap) OMP sessions, limit=500",
    count: 100_000,
    limit: 500,
    distribution: "ascending",
    seed: 104,
    runs: 7,
  },
  {
    name: "100k random OMP sessions, limit=undefined (unbounded)",
    count: 100_000,
    limit: undefined,
    distribution: "random",
    seed: 105,
    runs: 5,
  },
  {
    name: "500k random OMP sessions, limit=20",
    count: 500_000,
    limit: 20,
    distribution: "random",
    seed: 201,
    runs: 5,
  },
  {
    name: "500k random OMP sessions, limit=500",
    count: 500_000,
    limit: 500,
    distribution: "random",
    seed: 202,
    runs: 5,
  },
  {
    name: "1M random OMP sessions, limit=20",
    count: 1_000_000,
    limit: 20,
    distribution: "random",
    seed: 301,
    runs: 5,
  },
  {
    name: "1M random OMP sessions, limit=500",
    count: 1_000_000,
    limit: 500,
    distribution: "random",
    seed: 302,
    runs: 5,
  },
];

console.log("Server OMP session ranking benchmark (baseline vs optimized)\n");

for (const scenario of scenarios) {
  const entries = buildSessionFiles(scenario.count, scenario.distribution, scenario.seed);

  const baselineResult = baselineSelectTopRankedOmpSessionFiles(entries, scenario.limit);
  const optimizedResult = selectTopRankedOmpSessionFiles(entries, scenario.limit);
  assert.deepEqual(
    optimizedResult,
    baselineResult,
    `Equivalence mismatch for scenario: ${scenario.name}`,
  );

  const baselineMs = measureMedianMs(scenario.runs, () =>
    baselineSelectTopRankedOmpSessionFiles(entries, scenario.limit),
  );
  const optimizedMs = measureMedianMs(scenario.runs, () =>
    selectTopRankedOmpSessionFiles(entries, scenario.limit),
  );
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);

  console.log(
    `${scenario.name}: baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
  );
}
