import assert from "node:assert/strict";
import { sortComparisonFiles, type ListedFile } from "../paseo/packages/server/src/server/diff/git";
import { HighlightSources } from "../paseo/packages/server/src/server/diff/sources";

function makeListedFile(path: string, oldPath: string | null = null): ListedFile {
  return {
    entry: {
      path,
      oldPath,
      change: oldPath !== null ? "renamed" : "modified",
      content: "text",
      additions: 1,
      deletions: 1,
      body: true,
    },
    identity: path,
    source: { kind: "tracked" },
  };
}

function baselineFindIndex(files: readonly ListedFile[], file: ListedFile): number {
  let low = 0;
  let high = files.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (files[middle]!.entry.path.localeCompare(file.entry.path) < 0) low = middle + 1;
    else high = middle;
  }
  for (let index = low; index < files.length; index++) {
    const path = files[index]!.entry.path;
    if (path === file.entry.path) return index;
    if (path.localeCompare(file.entry.path) !== 0) break;
  }
  return -1;
}

function createSources(files: ListedFile[]): HighlightSources {
  return new HighlightSources({
    cwd: "/tmp/bench-unused",
    baseSha: "0".repeat(40),
    headSha: "1".repeat(40),
    files,
  });
}

function buildSortedFiles(count: number): ListedFile[] {
  const dirs = [
    "packages/server/src/server/diff",
    "packages/app/src/components",
    "packages/client/src/stores",
    "packages/protocol/src/messages",
    "docs/guides/reference",
  ];
  const files: ListedFile[] = [];
  for (let i = 0; i < count; i++) {
    const dir = dirs[i % dirs.length]!;
    const mod = String((i >>> 3) % 100).padStart(2, "0");
    const num = String(i).padStart(7, "0");
    files.push(makeListedFile(`${dir}/mod-${mod}/file-${num}.ts`));
  }
  return sortComparisonFiles(files);
}

function buildSequentialQueries(files: readonly ListedFile[], count: number): ListedFile[] {
  const queries: ListedFile[] = [];
  for (let i = 0; i < count; i++) {
    queries.push(files[i % files.length]!);
  }
  return queries;
}

function buildRandomQueries(files: readonly ListedFile[], count: number): ListedFile[] {
  const queries: ListedFile[] = [];
  let state = 0x12345678;
  for (let i = 0; i < count; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    if (i % 10 === 9) {
      queries.push(makeListedFile(`packages/missing/src/absent-${i}.ts`));
    } else {
      queries.push(files[state % files.length]!);
    }
  }
  return queries;
}

function formatSpeedup(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "∞x";
  return `${(beforeMs / afterMs).toFixed(2)}x`;
}

function measureMedian(rounds: number, fn: () => unknown): number {
  fn(); // warmup
  const samples: number[] = [];
  for (let i = 0; i < rounds; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

// ---------------------------------------------------------------------------
// 0. Edge-case equivalence verification (duplicates, NFC/NFD, missing, renames)
// ---------------------------------------------------------------------------
{
  const nfc = "caf\u00e9.ts";
  const nfd = "cafe\u0301.ts";
  const edgeFiles = [
    makeListedFile("a.ts"),
    makeListedFile("a.ts"),
    makeListedFile(nfc),
    makeListedFile(nfd),
    makeListedFile(nfc),
    makeListedFile("src/renamed.ts", "src/old.ts"),
    makeListedFile("z.ts"),
  ];
  const edgeQueries = [
    makeListedFile(nfd),
    makeListedFile(nfc),
    makeListedFile("a.ts"),
    makeListedFile("src/old.ts"),
    makeListedFile("src/renamed.ts"),
    makeListedFile("missing.ts"),
    makeListedFile("z.ts"),
  ];
  const expected: number[] = [];
  const actual: number[] = [];
  const sources = createSources(edgeFiles);
  for (let round = 0; round < 5; round++) {
    for (const q of edgeQueries) {
      expected.push(baselineFindIndex(edgeFiles, q));
      actual.push(sources.findIndex(q));
    }
  }
  assert.deepEqual(actual, expected, "edge-case findIndex equivalence mismatch");
}

const files100k = buildSortedFiles(100_000);
const files1m = buildSortedFiles(1_000_000);

// ---------------------------------------------------------------------------
// 1. Sequential streaming lookups (common HighlightSources.read pattern)
// ---------------------------------------------------------------------------
console.log("=== HighlightSources.findIndex (sequential streaming) ===");
for (const { files, lookups, label } of [
  { files: files100k, lookups: 10_000, label: "100,000 files / 10,000 sequential lookups" },
  { files: files100k, lookups: 100_000, label: "100,000 files / 100,000 sequential lookups" },
  { files: files1m, lookups: 10_000, label: "1,000,000 files / 10,000 sequential lookups" },
  { files: files1m, lookups: 100_000, label: "1,000,000 files / 100,000 sequential lookups" },
]) {
  const queries = buildSequentialQueries(files, lookups);
  const expected = queries.map((q) => baselineFindIndex(files, q));
  const checkSources = createSources(files);
  const actual = queries.map((q) => checkSources.findIndex(q));
  assert.deepEqual(actual, expected, `sequential mismatch for ${label}`);

  const rounds = lookups >= 100_000 ? 3 : 5;
  const baseMs = measureMedian(rounds, () => {
    let sum = 0;
    for (let i = 0; i < queries.length; i++) sum += baselineFindIndex(files, queries[i]!);
    return sum;
  });
  const optMs = measureMedian(rounds, () => {
    const sources = createSources(files);
    let sum = 0;
    for (let i = 0; i < queries.length; i++) sum += sources.findIndex(queries[i]!);
    return sum;
  });
  console.log(
    `${label}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}

// ---------------------------------------------------------------------------
// 2. Random lookups (steady-state reused HighlightSources instance, 10% missing)
// ---------------------------------------------------------------------------
console.log("\n=== HighlightSources.findIndex (random lookups, steady-state instance) ===");
for (const { files, lookups, label } of [
  { files: files100k, lookups: 10_000, label: "100,000 files / 10,000 random lookups" },
  { files: files100k, lookups: 100_000, label: "100,000 files / 100,000 random lookups" },
  { files: files1m, lookups: 10_000, label: "1,000,000 files / 10,000 random lookups" },
  { files: files1m, lookups: 100_000, label: "1,000,000 files / 100,000 random lookups" },
]) {
  const queries = buildRandomQueries(files, lookups);
  const expected = queries.map((q) => baselineFindIndex(files, q));
  const sources = createSources(files);
  const actual = queries.map((q) => sources.findIndex(q));
  assert.deepEqual(actual, expected, `random mismatch for ${label}`);

  const rounds = lookups >= 100_000 ? 3 : 5;
  const baseMs = measureMedian(rounds, () => {
    let sum = 0;
    for (let i = 0; i < queries.length; i++) sum += baselineFindIndex(files, queries[i]!);
    return sum;
  });
  const optMs = measureMedian(rounds, () => {
    let sum = 0;
    for (let i = 0; i < queries.length; i++) sum += sources.findIndex(queries[i]!);
    return sum;
  });
  console.log(
    `${label}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}

// ---------------------------------------------------------------------------
// 3. Cold instance including lazy index build (100k files / 100k random lookups)
// ---------------------------------------------------------------------------
console.log("\n=== HighlightSources.findIndex (cold instance incl. lazy Map build) ===");
{
  const queries = buildRandomQueries(files100k, 100_000);
  const expected = queries.map((q) => baselineFindIndex(files100k, q));
  const checkSources = createSources(files100k);
  const actual = queries.map((q) => checkSources.findIndex(q));
  assert.deepEqual(actual, expected, "cold random mismatch");

  const baseMs = measureMedian(3, () => {
    let sum = 0;
    for (let i = 0; i < queries.length; i++) sum += baselineFindIndex(files100k, queries[i]!);
    return sum;
  });
  const optMs = measureMedian(3, () => {
    const sources = createSources(files100k);
    let sum = 0;
    for (let i = 0; i < queries.length; i++) sum += sources.findIndex(queries[i]!);
    return sum;
  });
  console.log(
    `100,000 files / 100,000 random lookups (cold): baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}
