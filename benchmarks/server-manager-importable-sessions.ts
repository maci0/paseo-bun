import assert from "node:assert/strict";
import {
  mergeTopImportableProviderSessions,
  type ManagedImportableProviderSession,
} from "../paseo/packages/server/src/server/agent/agent-manager.ts";

/** Exact pre-optimization flatMap + sort + slice from `AgentManager.listImportableSessions`. */
function baselineMergeTopImportableProviderSessions(
  providerResults: readonly (readonly ManagedImportableProviderSession[])[],
  limit: number,
): ManagedImportableProviderSession[] {
  const sessions = providerResults.flatMap((list) => list);
  return sessions
    .sort((a, b) => b.lastActivityAt.getTime() - a.lastActivityAt.getTime())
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

const FIXED_NOW_MS = Date.parse("2026-05-01T12:00:00.000Z");
const PROVIDERS = ["codex", "claude", "pi", "omp"] as const;
const CWDS = [
  "/workspace/paseo",
  "/workspace/paseo/packages/server",
  "/workspace/other-repo",
  "/workspace/infra",
] as const;

function buildProviderResults(options: {
  totalCount: number;
  providerCount: number;
  seed: number;
  sortedPerProvider?: boolean;
  heavyTies?: boolean;
}): ManagedImportableProviderSession[][] {
  const rand = createMulberry32(options.seed);
  const perProvider = Math.floor(options.totalCount / options.providerCount);
  const remainder = options.totalCount % options.providerCount;
  const providerResults: ManagedImportableProviderSession[][] = [];

  for (let p = 0; p < options.providerCount; p += 1) {
    const provider = PROVIDERS[p % PROVIDERS.length]!;
    const count = perProvider + (p < remainder ? 1 : 0);
    const list: ManagedImportableProviderSession[] = [];
    list.length = count;

    for (let i = 0; i < count; i += 1) {
      const offsetSeconds = options.heavyTies
        ? Math.floor(rand() * 32) * 60
        : Math.floor(rand() * 30 * 24 * 3600);
      list[i] = {
        provider,
        providerHandleId: `p${p}-sess-${i}`,
        cwd: CWDS[(p + i) & 3]!,
        title: `Session ${p}:${i}`,
        lastActivityAt: new Date(FIXED_NOW_MS - offsetSeconds * 1000),
        firstPromptPreview: "Investigate server latency",
        lastPromptPreview: "Verify benchmark results",
      };
    }

    if (options.sortedPerProvider) {
      list.sort((a, b) => b.lastActivityAt.getTime() - a.lastActivityAt.getTime());
    }
    providerResults.push(list);
  }

  return providerResults;
}

function measureMedian(runs: number, fn: () => void): number {
  fn(); // warmup
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

function formatSpeedup(baseMs: number, optMs: number): string {
  if (optMs <= 0) {
    return "inf";
  }
  return `${(baseMs / optMs).toFixed(2)}x`;
}

interface Scenario {
  name: string;
  totalCount: number;
  providerCount: number;
  limit: number;
  sortedPerProvider?: boolean;
  heavyTies?: boolean;
  runs: number;
}

const scenarios: Scenario[] = [
  {
    name: "100k sessions / 4 providers (unsorted), limit=20",
    totalCount: 100_000,
    providerCount: 4,
    limit: 20,
    runs: 5,
  },
  {
    name: "100k sessions / 4 providers (sorted desc), limit=20",
    totalCount: 100_000,
    providerCount: 4,
    limit: 20,
    sortedPerProvider: true,
    runs: 5,
  },
  {
    name: "100k sessions / 8 providers (heavy ties), limit=20",
    totalCount: 100_000,
    providerCount: 8,
    limit: 20,
    heavyTies: true,
    runs: 5,
  },
  {
    name: "500k sessions / 8 providers (unsorted), limit=20",
    totalCount: 500_000,
    providerCount: 8,
    limit: 20,
    runs: 3,
  },
  {
    name: "1M sessions / 4 providers (unsorted), limit=20",
    totalCount: 1_000_000,
    providerCount: 4,
    limit: 20,
    runs: 3,
  },
  {
    name: "1M sessions / 8 providers (sorted desc), limit=20",
    totalCount: 1_000_000,
    providerCount: 8,
    limit: 20,
    sortedPerProvider: true,
    runs: 3,
  },
];

console.log("=== Server AgentManager Importable Sessions Top-K Merge Benchmark ===");
for (const scenario of scenarios) {
  const providerResults = buildProviderResults({
    totalCount: scenario.totalCount,
    providerCount: scenario.providerCount,
    seed: 0x2c4e6a8b + scenario.totalCount + scenario.providerCount,
    sortedPerProvider: scenario.sortedPerProvider,
    heavyTies: scenario.heavyTies,
  });

  const expected = baselineMergeTopImportableProviderSessions(providerResults, scenario.limit);
  const actual = mergeTopImportableProviderSessions(providerResults, scenario.limit);
  assert.deepEqual(actual, expected, `${scenario.name}: equivalence mismatch`);

  let sink: ManagedImportableProviderSession[] | null = null;
  const baseMs = measureMedian(scenario.runs, () => {
    sink = baselineMergeTopImportableProviderSessions(providerResults, scenario.limit);
  });
  const optMs = measureMedian(scenario.runs, () => {
    sink = mergeTopImportableProviderSessions(providerResults, scenario.limit);
  });
  void sink;

  console.log(
    `${scenario.name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}
