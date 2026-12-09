import assert from "node:assert/strict";
import {
  selectBranchSuggestionNames,
  selectExactBranchSuggestions,
  type BranchSuggestion,
  type BranchSuggestionMeta,
  type GitRef,
} from "../paseo/packages/server/src/utils/checkout-git.ts";

/** Exact pre-optimization `sortBranchSuggestions` from checkout-git.ts. */
function baselineSortBranchSuggestions(
  branchNames: string[],
  branchMeta: Map<string, BranchSuggestionMeta>,
  query: string,
): string[] {
  const normalizedQuery = query.trim().toLowerCase();
  const hasQuery = normalizedQuery.length > 0;
  return branchNames.sort((a, b) => {
    if (hasQuery) {
      const aPrefix = a.toLowerCase().startsWith(normalizedQuery);
      const bPrefix = b.toLowerCase().startsWith(normalizedQuery);
      if (aPrefix !== bPrefix) {
        return aPrefix ? -1 : 1;
      }
    }

    const aMeta = branchMeta.get(a);
    const bMeta = branchMeta.get(b);
    const aDate = aMeta?.committerDate ?? 0;
    const bDate = bMeta?.committerDate ?? 0;
    if (aDate !== bDate) {
      return bDate - aDate;
    }

    return a.localeCompare(b);
  });
}

/** Exact pre-optimization default-mode filter + sort + slice from `listBranchSuggestions`. */
function baselineDefaultBranchSuggestions(
  branchMeta: Map<string, BranchSuggestionMeta>,
  query: string,
  limit: number,
): string[] {
  const normalizedQuery = query.trim().toLowerCase();
  const filteredNames = Array.from(branchMeta.keys()).filter((name) =>
    normalizedQuery ? name.toLowerCase().includes(normalizedQuery) : true,
  );
  if (filteredNames.length === 0) {
    return [];
  }
  return baselineSortBranchSuggestions(filteredNames, branchMeta, normalizedQuery).slice(0, limit);
}

/** Exact pre-optimization exact-mode filter + sort + slice + map from `listBranchSuggestions`. */
function baselineExactBranchSuggestions(
  refs: readonly GitRef[],
  query: string,
  limit: number,
): BranchSuggestion[] {
  const rawQuery = query.trim().toLowerCase();
  const branches = refs.filter((ref) => {
    const isBranch = ref.name.startsWith("refs/heads/") || ref.name.startsWith("refs/remotes/");
    return isBranch && !ref.name.endsWith("/HEAD") && ref.name.toLowerCase().includes(rawQuery);
  });
  branches.sort((a, b) => b.committerDate - a.committerDate || a.name.localeCompare(b.name));
  return branches.slice(0, limit).map((ref) => ({
    name: ref.name,
    committerDate: ref.committerDate,
    hasLocal: ref.name.startsWith("refs/heads/"),
    hasRemote: ref.name.startsWith("refs/remotes/"),
  }));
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

function buildDataset(
  count: number,
  options: { seed: number; tiedDates?: boolean; shuffled?: boolean },
): { branchMeta: Map<string, BranchSuggestionMeta>; refs: GitRef[] } {
  const rand = createMulberry32(options.seed);
  const prefixes = [
    "feat/",
    "feature/",
    "fix/",
    "chore/",
    "team/feat-",
    "users/alice/feat-",
    "release/",
    "hotfix/",
  ];

  const entries: Array<{
    name: string;
    committerDate: number;
    hasLocal: boolean;
    hasRemote: boolean;
  }> = [];

  const baseTimestamp = 1_730_000_000;
  for (let i = 0; i < count; i += 1) {
    const prefix = prefixes[i % prefixes.length]!;
    const id = String(i).padStart(6, "0");
    const name = `${prefix}branch-${id}-${Math.floor(rand() * 997)}`;
    const committerDate = options.tiedDates
      ? baseTimestamp - (i % 8) * 60
      : baseTimestamp - Math.floor(i * 3.7) - Math.floor(rand() * 120);
    entries.push({
      name,
      committerDate,
      hasLocal: i % 3 !== 0,
      hasRemote: i % 2 === 0,
    });
  }

  if (options.shuffled) {
    for (let i = entries.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = entries[i]!;
      entries[i] = entries[j]!;
      entries[j] = tmp;
    }
  }

  const branchMeta = new Map<string, BranchSuggestionMeta>();
  const refs: GitRef[] = [];
  for (let i = 0; i < count; i += 1) {
    const entry = entries[i]!;
    branchMeta.set(entry.name, {
      committerDate: entry.committerDate,
      hasLocal: entry.hasLocal,
      hasRemote: entry.hasRemote,
    });
    if (i % 20 === 0) {
      refs.push({
        name: `refs/tags/v0.0.${i}`,
        committerDate: entry.committerDate + 1000,
        oid: `tag-${i}`,
      });
    }
    const refName = entry.hasLocal
      ? `refs/heads/${entry.name}`
      : `refs/remotes/origin/${entry.name}`;
    refs.push({
      name: refName,
      committerDate: entry.committerDate,
      oid: `oid-${i}`,
    });
  }

  return { branchMeta, refs };
}

function measureMedian(runs: number, fn: () => unknown): number {
  fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

function formatSpeedup(baseMs: number, optMs: number): string {
  const ratio = baseMs / Math.max(optMs, 1e-6);
  return `${ratio.toFixed(2)}x`;
}

interface Scenario {
  name: string;
  mode: "default" | "exact";
  count: number;
  query: string;
  limit: number;
  tiedDates?: boolean;
  shuffled?: boolean;
  runs: number;
}

const scenarios: Scenario[] = [
  {
    name: "default mode, 10k branches, no query, limit=50",
    mode: "default",
    count: 10_000,
    query: "",
    limit: 50,
    shuffled: true,
    runs: 5,
  },
  {
    name: "default mode, 10k branches, query='feat', limit=50",
    mode: "default",
    count: 10_000,
    query: "feat",
    limit: 50,
    shuffled: true,
    runs: 5,
  },
  {
    name: "default mode, 100k branches, no query, limit=50",
    mode: "default",
    count: 100_000,
    query: "",
    limit: 50,
    shuffled: true,
    runs: 3,
  },
  {
    name: "default mode, 100k branches, query='feat', limit=50",
    mode: "default",
    count: 100_000,
    query: "feat",
    limit: 50,
    shuffled: true,
    runs: 3,
  },
  {
    name: "default mode, 50k branches (heavily tied dates), query='feat', limit=50",
    mode: "default",
    count: 50_000,
    query: "feat",
    limit: 50,
    tiedDates: true,
    shuffled: true,
    runs: 3,
  },
  {
    name: "exact mode, 10k refs, no query, limit=50",
    mode: "exact",
    count: 10_000,
    query: "",
    limit: 50,
    shuffled: true,
    runs: 5,
  },
  {
    name: "exact mode, 100k refs, no query, limit=50",
    mode: "exact",
    count: 100_000,
    query: "",
    limit: 50,
    shuffled: true,
    runs: 3,
  },
  {
    name: "exact mode, 100k refs, query='feat', limit=50",
    mode: "exact",
    count: 100_000,
    query: "feat",
    limit: 50,
    shuffled: true,
    runs: 3,
  },
  {
    name: "exact mode, 100k refs (for-each-ref date-sorted), query='feat', limit=50",
    mode: "exact",
    count: 100_000,
    query: "feat",
    limit: 50,
    shuffled: false,
    runs: 3,
  },
];

const datasetCache = new Map<string, ReturnType<typeof buildDataset>>();

console.log("=== Server Git Branch Suggestions Benchmark ===");
for (const scenario of scenarios) {
  const cacheKey = `${scenario.count}:${scenario.tiedDates ? 1 : 0}:${scenario.shuffled ? 1 : 0}`;
  let dataset = datasetCache.get(cacheKey);
  if (!dataset) {
    dataset = buildDataset(scenario.count, {
      seed: 0x51a7 + scenario.count,
      tiedDates: scenario.tiedDates,
      shuffled: scenario.shuffled,
    });
    datasetCache.set(cacheKey, dataset);
  }

  if (scenario.mode === "default") {
    const expected = baselineDefaultBranchSuggestions(
      dataset.branchMeta,
      scenario.query,
      scenario.limit,
    );
    const actual = selectBranchSuggestionNames(dataset.branchMeta, scenario.query, scenario.limit);
    assert.deepEqual(actual, expected, `${scenario.name}: equivalence mismatch`);

    let sink: string[] = [];
    const baseMs = measureMedian(scenario.runs, () => {
      sink = baselineDefaultBranchSuggestions(dataset.branchMeta, scenario.query, scenario.limit);
    });
    const optMs = measureMedian(scenario.runs, () => {
      sink = selectBranchSuggestionNames(dataset.branchMeta, scenario.query, scenario.limit);
    });
    void sink;

    console.log(
      `${scenario.name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
    );
  } else {
    const expected = baselineExactBranchSuggestions(dataset.refs, scenario.query, scenario.limit);
    const actual = selectExactBranchSuggestions(dataset.refs, scenario.query, scenario.limit);
    assert.deepEqual(actual, expected, `${scenario.name}: equivalence mismatch`);

    let sink: BranchSuggestion[] = [];
    const baseMs = measureMedian(scenario.runs, () => {
      sink = baselineExactBranchSuggestions(dataset.refs, scenario.query, scenario.limit);
    });
    const optMs = measureMedian(scenario.runs, () => {
      sink = selectExactBranchSuggestions(dataset.refs, scenario.query, scenario.limit);
    });
    void sink;

    console.log(
      `${scenario.name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
    );
  }
}
