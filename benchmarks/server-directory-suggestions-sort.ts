import assert from "node:assert/strict";
import path from "node:path";
import {
  compareBrowseRank,
  compareRank,
  sortRawChildEntries,
  type DirectorySuggestionKind,
  type RankedEntry,
  type RawChildEntry,
} from "../paseo/packages/server/src/utils/directory-suggestions.ts";

function baselineCompareKinds(
  left: DirectorySuggestionKind,
  right: DirectorySuggestionKind,
): number {
  if (left === right) return 0;
  return left === "directory" ? -1 : 1;
}

/** Exact pre-optimization `readSortedChildren` sort. */
function baselineSortRawChildEntries(entries: RawChildEntry[]): RawChildEntry[] {
  entries.sort((left, right) => left.name.localeCompare(right.name));
  return entries;
}

/** Exact pre-optimization `compareRank` comparator. */
function baselineCompareRank(left: RankedEntry, right: RankedEntry): number {
  return (
    left.matchTier - right.matchTier ||
    left.segmentIndex - right.segmentIndex ||
    left.matchOffset - right.matchOffset ||
    left.fuzzyScore - right.fuzzyScore ||
    left.depth - right.depth ||
    baselineCompareKinds(left.kind, right.kind) ||
    left.path.localeCompare(right.path)
  );
}

/** Exact pre-optimization `compareBrowseRank` comparator. */
function baselineCompareBrowseRank(left: RankedEntry, right: RankedEntry): number {
  return (
    baselineCompareRank(left, right) ||
    path.basename(left.path).localeCompare(path.basename(right.path))
  );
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

const ASCII_PREFIXES = [
  "alpha",
  "beta",
  "component",
  "dashboard",
  "entry",
  "feature",
  "index",
  "module",
  "package",
  "readme",
  "service",
  "test",
  "util",
  "widget",
];

const MIXED_PREFIXES = [
  "alpha",
  "Beta",
  "component",
  "Dashboard",
  "entry",
  "feature",
  "index",
  "Module",
  "package",
  "README",
  "service",
  "test",
  "util",
  "Widget",
  "café",
  "naïve",
];

const EXTENSIONS = [".ts", ".tsx", ".js", ".json", ".md", ".css", ""];

function buildRawChildEntries(count: number, seed: number, simpleAscii: boolean): RawChildEntry[] {
  const rand = createMulberry32(seed);
  const prefixes = simpleAscii ? ASCII_PREFIXES : MIXED_PREFIXES;
  const entries: RawChildEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    const prefix = prefixes[Math.floor(rand() * prefixes.length)]!;
    const ext = EXTENSIONS[Math.floor(rand() * EXTENSIONS.length)]!;
    const suffix = Math.floor(rand() * count);
    const kind = ext === "" ? "directory" : "file";
    entries.push({
      name: `${prefix}-${suffix.toString(36)}-${i}${ext}`,
      kind,
    });
  }
  return entries;
}

function buildRankedEntries(
  count: number,
  seed: number,
  options: { precomputeBasename: boolean; duplicatePathBuckets?: number },
): RankedEntry[] {
  const rand = createMulberry32(seed);
  const entries: RankedEntry[] = [];
  const roots = [
    "apps/web",
    "docs/guides",
    "packages/app",
    "packages/protocol",
    "packages/server",
    "scripts/ci",
    "src/components",
    "src/utils",
  ];
  for (let i = 0; i < count; i += 1) {
    const prefix = MIXED_PREFIXES[Math.floor(rand() * MIXED_PREFIXES.length)]!;
    const ext = EXTENSIONS[Math.floor(rand() * EXTENSIONS.length)]!;
    const id = options.duplicatePathBuckets ? Math.floor(rand() * options.duplicatePathBuckets) : i;
    const name = `${prefix}-${id.toString(36)}${ext}`;
    const dir = roots[id % roots.length]!;
    const fullPath = `${dir}/${name}`;
    const kind: DirectorySuggestionKind = ext === "" ? "directory" : "file";
    const entry: RankedEntry = {
      path: fullPath,
      kind,
      matchTier: 5,
      segmentIndex: Number.MAX_SAFE_INTEGER,
      matchOffset: Number.MAX_SAFE_INTEGER,
      fuzzyScore: Number.MAX_SAFE_INTEGER,
      depth: 2,
    };
    if (options.precomputeBasename) {
      entry.basename = name;
    }
    entries.push(entry);
  }
  return entries;
}

function stripBasename(entries: readonly RankedEntry[]): Omit<RankedEntry, "basename">[] {
  return entries.map(({ basename: _basename, ...rest }) => rest);
}

function measureMedianMs<T>(runs: number, prepare: () => T, fn: (input: T) => unknown): number {
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const input = prepare();
    const start = performance.now();
    fn(input);
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

const SIZES = [
  { count: 50_000, runs: 5 },
  { count: 200_000, runs: 3 },
  { count: 500_000, runs: 3 },
];

console.log("Server directory-suggestions sort benchmark (baseline vs optimized)\n");

for (const { count, runs } of SIZES) {
  // 1a. sortRawChildEntries (simple ASCII directory listing)
  {
    const entries = buildRawChildEntries(count, 100 + count, true);
    const baselineResult = baselineSortRawChildEntries(entries.slice());
    const optimizedResult = sortRawChildEntries(entries.slice());
    assert.deepEqual(
      optimizedResult,
      baselineResult,
      `sortRawChildEntries (ascii) mismatch at ${count}`,
    );

    const baselineMs = measureMedianMs(
      runs,
      () => entries.slice(),
      (input) => baselineSortRawChildEntries(input),
    );
    const optimizedMs = measureMedianMs(
      runs,
      () => entries.slice(),
      (input) => sortRawChildEntries(input),
    );
    const speedup = baselineMs / Math.max(optimizedMs, 1e-6);
    console.log(
      `sortRawChildEntries simple-ascii (${count.toLocaleString()}): baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
    );
  }

  // 1b. sortRawChildEntries (mixed case + Unicode directory listing)
  {
    const entries = buildRawChildEntries(count, 150 + count, false);
    const baselineResult = baselineSortRawChildEntries(entries.slice());
    const optimizedResult = sortRawChildEntries(entries.slice());
    assert.deepEqual(
      optimizedResult,
      baselineResult,
      `sortRawChildEntries (mixed) mismatch at ${count}`,
    );

    const baselineMs = measureMedianMs(
      runs,
      () => entries.slice(),
      (input) => baselineSortRawChildEntries(input),
    );
    const optimizedMs = measureMedianMs(
      runs,
      () => entries.slice(),
      (input) => sortRawChildEntries(input),
    );
    const speedup = baselineMs / Math.max(optimizedMs, 1e-6);
    console.log(
      `sortRawChildEntries mixed-unicode (${count.toLocaleString()}): baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
    );
  }

  // 2. compareRank (tied-rank entries hitting path tie-breaker)
  {
    const entries = buildRankedEntries(count, 200 + count, {
      precomputeBasename: true,
    });
    const baselineResult = entries.slice().sort(baselineCompareRank);
    const optimizedResult = entries.slice().sort(compareRank);
    assert.deepEqual(optimizedResult, baselineResult, `compareRank mismatch at ${count}`);

    const baselineMs = measureMedianMs(
      runs,
      () => entries.slice(),
      (input) => input.sort(baselineCompareRank),
    );
    const optimizedMs = measureMedianMs(
      runs,
      () => entries.slice(),
      (input) => input.sort(compareRank),
    );
    const speedup = baselineMs / Math.max(optimizedMs, 1e-6);
    console.log(
      `compareRank tied (${count.toLocaleString()}): baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
    );
  }

  // 3. compareBrowseRank (browse listing with repeated path ties exercising basename tie-breaker)
  {
    const entries = buildRankedEntries(count, 300 + count, {
      precomputeBasename: true,
      duplicatePathBuckets: Math.max(64, Math.floor(count / 50)),
    });
    const baselineResult = entries.slice().sort(baselineCompareBrowseRank);
    const optimizedResult = entries.slice().sort(compareBrowseRank);
    assert.deepEqual(
      stripBasename(optimizedResult),
      stripBasename(baselineResult),
      `compareBrowseRank mismatch at ${count}`,
    );

    const baselineMs = measureMedianMs(
      runs,
      () => entries.slice(),
      (input) => input.sort(baselineCompareBrowseRank),
    );
    const optimizedMs = measureMedianMs(
      runs,
      () => entries.slice(),
      (input) => input.sort(compareBrowseRank),
    );
    const speedup = baselineMs / Math.max(optimizedMs, 1e-6);
    console.log(
      `compareBrowseRank (${count.toLocaleString()}): baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
    );
  }
}
