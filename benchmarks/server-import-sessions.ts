import assert from "node:assert/strict";
import type { ManagedImportableProviderSession } from "../paseo/packages/server/src/server/agent/agent-manager.ts";
import {
  isMetadataGenerationSession,
  selectTopImportableSessions,
  type SelectTopImportableSessionsOptions,
  type SelectTopImportableSessionsResult,
} from "../paseo/packages/server/src/server/agent/import-sessions.ts";

/** Exact pre-optimization filter + sort + slice from `listImportableProviderSessions`. */
function baselineSelectTopImportableSessions(
  sessions: readonly ManagedImportableProviderSession[],
  options: SelectTopImportableSessionsOptions,
): SelectTopImportableSessionsResult {
  const sinceTimestamp = options.sinceTimestamp ?? null;
  const matchesRequestCwd = options.matchesRequestCwd ?? null;
  const importedHandles = options.importedHandles ?? new Set<string>();
  let filteredAlreadyImportedCount = 0;
  const candidates: ManagedImportableProviderSession[] = [];

  for (const session of sessions) {
    if (matchesRequestCwd && !matchesRequestCwd(session.cwd)) {
      continue;
    }
    if (sinceTimestamp !== null && session.lastActivityAt.getTime() < sinceTimestamp) {
      continue;
    }
    if (isMetadataGenerationSession(session)) {
      continue;
    }
    if (importedHandles.has(`${session.provider}\0${session.providerHandleId}`)) {
      filteredAlreadyImportedCount += 1;
      continue;
    }
    candidates.push(session);
  }

  return {
    sessions: candidates
      .sort((a, b) => b.lastActivityAt.getTime() - a.lastActivityAt.getTime())
      .slice(0, options.limit),
    filteredAlreadyImportedCount,
  };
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

function buildSessions(
  count: number,
  options: { seed: number; heavyTies?: boolean },
): {
  sessions: ManagedImportableProviderSession[];
  importedHandles: Set<string>;
} {
  const rand = createMulberry32(options.seed);
  const sessions: ManagedImportableProviderSession[] = [];
  const importedHandles = new Set<string>();

  for (let i = 0; i < count; i += 1) {
    const provider = PROVIDERS[i & 3]!;
    const providerHandleId = `sess-${i}`;
    const offsetSeconds = options.heavyTies
      ? Math.floor(rand() * 32) * 60
      : Math.floor(rand() * 14 * 24 * 3600);
    const isMeta = i % 50 === 0;

    sessions[i] = {
      provider,
      providerHandleId,
      cwd: CWDS[i & 3]!,
      title: isMeta ? "Generate metadata..." : `Session ${i}`,
      lastActivityAt: new Date(FIXED_NOW_MS - offsetSeconds * 1000),
      firstPromptPreview: isMeta
        ? "Generate metadata for a coding agent based on the user prompt.\nTitle:"
        : "Fix build failure in server tests",
      lastPromptPreview: "Follow up on test output",
    };

    // Mark ~5% as already imported
    if (i % 20 === 3) {
      importedHandles.add(`${provider}\0${providerHandleId}`);
    }
  }

  return { sessions, importedHandles };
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
  count: number;
  limit: number;
  useImported: boolean;
  useCwd: boolean;
  useSince: boolean;
  heavyTies?: boolean;
  runs: number;
}

const scenarios: Scenario[] = [
  {
    name: "100k sessions, unfiltered, limit=20",
    count: 100_000,
    limit: 20,
    useImported: false,
    useCwd: false,
    useSince: false,
    runs: 5,
  },
  {
    name: "100k sessions, imported(5%) + cwd + since, limit=20",
    count: 100_000,
    limit: 20,
    useImported: true,
    useCwd: true,
    useSince: true,
    runs: 5,
  },
  {
    name: "100k sessions, heavy timestamp ties, limit=20",
    count: 100_000,
    limit: 20,
    useImported: false,
    useCwd: false,
    useSince: false,
    heavyTies: true,
    runs: 5,
  },
  {
    name: "500k sessions, unfiltered, limit=20",
    count: 500_000,
    limit: 20,
    useImported: false,
    useCwd: false,
    useSince: false,
    runs: 3,
  },
  {
    name: "1M sessions, unfiltered, limit=20",
    count: 1_000_000,
    limit: 20,
    useImported: false,
    useCwd: false,
    useSince: false,
    runs: 3,
  },
  {
    name: "1M sessions, imported(5%) + since, limit=20",
    count: 1_000_000,
    limit: 20,
    useImported: true,
    useCwd: false,
    useSince: true,
    runs: 3,
  },
];

const datasetCache = new Map<string, ReturnType<typeof buildSessions>>();
const matchesCwd = (cwd: string) => cwd.startsWith("/workspace/paseo");
const sinceTimestamp = FIXED_NOW_MS - 7 * 24 * 3600 * 1000;

console.log("=== Server Import Sessions Top-K Selection Benchmark ===");
for (const scenario of scenarios) {
  const cacheKey = `${scenario.count}:${scenario.heavyTies ? 1 : 0}`;
  let dataset = datasetCache.get(cacheKey);
  if (!dataset) {
    dataset = buildSessions(scenario.count, {
      seed: 0x1a2b3c4d + scenario.count,
      heavyTies: scenario.heavyTies,
    });
    datasetCache.set(cacheKey, dataset);
  }

  const options: SelectTopImportableSessionsOptions = {
    limit: scenario.limit,
    ...(scenario.useSince ? { sinceTimestamp } : {}),
    ...(scenario.useCwd ? { matchesRequestCwd: matchesCwd } : {}),
    ...(scenario.useImported ? { importedHandles: dataset.importedHandles } : {}),
  };

  const expected = baselineSelectTopImportableSessions(dataset.sessions, options);
  const actual = selectTopImportableSessions(dataset.sessions, options);
  assert.deepEqual(actual, expected, `${scenario.name}: equivalence mismatch`);

  let sink: SelectTopImportableSessionsResult | null = null;
  const baseMs = measureMedian(scenario.runs, () => {
    sink = baselineSelectTopImportableSessions(dataset.sessions, options);
  });
  const optMs = measureMedian(scenario.runs, () => {
    sink = selectTopImportableSessions(dataset.sessions, options);
  });
  void sink;

  console.log(
    `${scenario.name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}
