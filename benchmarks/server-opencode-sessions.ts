import assert from "node:assert/strict";
import {
  getOpenCodeSessionTimestamp,
  selectTopOpenCodeSessions,
  type OpenCodeSessionTimestampSource,
} from "../paseo/packages/server/src/server/agent/providers/opencode-agent.ts";

interface BenchOpenCodeSession extends OpenCodeSessionTimestampSource {
  id: string;
  directory: string;
  title: string;
}

/** Exact pre-optimization sort + slice from `collectOpenCodeImportableSessionsFromSdk` in opencode-agent.ts. */
function baselineSelectTopOpenCodeSessions(
  sessions: readonly BenchOpenCodeSession[],
  limit?: number,
): BenchOpenCodeSession[] {
  const sorted = sessions
    .slice()
    .sort((left, right) => getOpenCodeSessionTimestamp(right) - getOpenCodeSessionTimestamp(left));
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

function buildSessions(
  count: number,
  distribution: Distribution,
  seed: number,
): BenchOpenCodeSession[] {
  const rand = createMulberry32(seed);
  const baseMs = 1_730_000_000_000;
  const sessions: BenchOpenCodeSession[] = [];
  for (let i = 0; i < count; i += 1) {
    let updatedMs: number;
    if (distribution === "ascending") {
      updatedMs = baseMs + i * 1_000;
    } else if (distribution === "heavy-ties") {
      updatedMs = baseMs + Math.floor(rand() * 32) * 60_000;
    } else {
      updatedMs = baseMs + Math.floor(rand() * 365 * 24 * 3600 * 1_000);
    }
    const createdMs = updatedMs - 60_000;
    sessions.push({
      id: `ses_${i}`,
      directory: `/home/user/workspace/project-${i % 64}`,
      title: `Session ${i}`,
      time: i % 16 === 0 ? { created: createdMs } : { created: createdMs, updated: updatedMs },
    });
  }
  return sessions;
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
  limit: number;
  distribution: Distribution;
  seed: number;
  runs: number;
}

const scenarios: Scenario[] = [
  {
    name: "100k random OpenCode sessions, limit=20",
    count: 100_000,
    limit: 20,
    distribution: "random",
    seed: 101,
    runs: 7,
  },
  {
    name: "100k random OpenCode sessions, limit=50",
    count: 100_000,
    limit: 50,
    distribution: "random",
    seed: 102,
    runs: 7,
  },
  {
    name: "100k heavy-ties OpenCode sessions, limit=50",
    count: 100_000,
    limit: 50,
    distribution: "heavy-ties",
    seed: 103,
    runs: 7,
  },
  {
    name: "100k ascending (worst-case heap) OpenCode sessions, limit=50",
    count: 100_000,
    limit: 50,
    distribution: "ascending",
    seed: 104,
    runs: 7,
  },
  {
    name: "500k random OpenCode sessions, limit=20",
    count: 500_000,
    limit: 20,
    distribution: "random",
    seed: 201,
    runs: 5,
  },
  {
    name: "500k random OpenCode sessions, limit=50",
    count: 500_000,
    limit: 50,
    distribution: "random",
    seed: 202,
    runs: 5,
  },
  {
    name: "1M random OpenCode sessions, limit=20",
    count: 1_000_000,
    limit: 20,
    distribution: "random",
    seed: 301,
    runs: 5,
  },
  {
    name: "1M random OpenCode sessions, limit=50",
    count: 1_000_000,
    limit: 50,
    distribution: "random",
    seed: 302,
    runs: 5,
  },
];

console.log("Server OpenCode session selection benchmark (baseline vs optimized)\n");

for (const scenario of scenarios) {
  const sessions = buildSessions(scenario.count, scenario.distribution, scenario.seed);

  const baselineResult = baselineSelectTopOpenCodeSessions(sessions, scenario.limit);
  const optimizedResult = selectTopOpenCodeSessions(sessions, scenario.limit);
  assert.deepEqual(
    optimizedResult,
    baselineResult,
    `Equivalence mismatch for scenario: ${scenario.name}`,
  );

  const baselineMs = measureMedianMs(scenario.runs, () =>
    baselineSelectTopOpenCodeSessions(sessions, scenario.limit),
  );
  const optimizedMs = measureMedianMs(scenario.runs, () =>
    selectTopOpenCodeSessions(sessions, scenario.limit),
  );
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);

  console.log(
    `${scenario.name}: baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
  );
}
