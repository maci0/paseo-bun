import assert from "node:assert/strict";
import {
  type ClaudeSessionCandidate,
  selectRecentClaudeSessionCandidates,
} from "../paseo/packages/server/src/server/agent/providers/claude/agent.ts";

/** Exact pre-optimization sort + slice from `collectRecentClaudeSessions` in agent.ts. */
function baselineSelectRecentClaudeSessionCandidates(
  candidates: readonly ClaudeSessionCandidate[],
  limit: number,
): ClaudeSessionCandidate[] {
  return candidates
    .slice()
    .sort((a, b) => b.mtime.getTime() - a.mtime.getTime())
    .slice(0, limit);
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

function buildCandidates(
  count: number,
  distribution: Distribution,
  seed: number,
): ClaudeSessionCandidate[] {
  const rand = createMulberry32(seed);
  const baseMs = 1_730_000_000_000;
  const candidates: ClaudeSessionCandidate[] = [];
  for (let i = 0; i < count; i += 1) {
    let mtimeMs: number;
    if (distribution === "ascending") {
      mtimeMs = baseMs + i * 1000;
    } else if (distribution === "heavy-ties") {
      mtimeMs = baseMs + Math.floor(rand() * 32) * 60_000;
    } else {
      mtimeMs = baseMs + Math.floor(rand() * 365 * 24 * 3600 * 1000);
    }
    const path = `/home/user/.claude/projects/project-${i % 64}/session-${i}.jsonl`;
    candidates.push({
      path,
      mtime: new Date(mtimeMs),
      cacheKey: `${path}\u00001:${i}:4096:${mtimeMs}:${mtimeMs}`,
    });
  }
  return candidates;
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
    name: "100k random transcripts, limit=20",
    count: 100_000,
    limit: 20,
    distribution: "random",
    seed: 101,
    runs: 7,
  },
  {
    name: "100k random transcripts, limit=50",
    count: 100_000,
    limit: 50,
    distribution: "random",
    seed: 102,
    runs: 7,
  },
  {
    name: "100k heavy-ties transcripts, limit=50",
    count: 100_000,
    limit: 50,
    distribution: "heavy-ties",
    seed: 103,
    runs: 7,
  },
  {
    name: "100k ascending (worst-case heap) transcripts, limit=50",
    count: 100_000,
    limit: 50,
    distribution: "ascending",
    seed: 104,
    runs: 7,
  },
  {
    name: "500k random transcripts, limit=20",
    count: 500_000,
    limit: 20,
    distribution: "random",
    seed: 201,
    runs: 5,
  },
  {
    name: "1M random transcripts, limit=20",
    count: 1_000_000,
    limit: 20,
    distribution: "random",
    seed: 301,
    runs: 5,
  },
  {
    name: "1M random transcripts, limit=50",
    count: 1_000_000,
    limit: 50,
    distribution: "random",
    seed: 302,
    runs: 5,
  },
];

console.log("Server Claude session candidate selection benchmark (baseline vs optimized)\n");

for (const scenario of scenarios) {
  const candidates = buildCandidates(scenario.count, scenario.distribution, scenario.seed);

  const baselineResult = baselineSelectRecentClaudeSessionCandidates(candidates, scenario.limit);
  const optimizedResult = selectRecentClaudeSessionCandidates(candidates, scenario.limit);
  assert.deepEqual(
    optimizedResult,
    baselineResult,
    `Equivalence mismatch for scenario: ${scenario.name}`,
  );

  const baselineMs = measureMedianMs(scenario.runs, () =>
    baselineSelectRecentClaudeSessionCandidates(candidates, scenario.limit),
  );
  const optimizedMs = measureMedianMs(scenario.runs, () =>
    selectRecentClaudeSessionCandidates(candidates, scenario.limit),
  );
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);

  console.log(
    `${scenario.name}: baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
  );
}
