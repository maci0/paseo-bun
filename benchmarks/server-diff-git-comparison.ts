import assert from "node:assert/strict";
import {
  partitionWorktreeInputs,
  sortComparisonFiles,
  type WorktreeInput,
} from "../paseo/packages/server/src/server/diff/git";

interface BenchmarkFile {
  entry: { path: string };
  id: number;
}

function baselineSortComparisonFiles<T extends { entry: { path: string } }>(files: T[]): T[] {
  return files.sort((a, b) => a.entry.path.localeCompare(b.entry.path));
}

function baselinePartitionWorktreeInputs(
  interpretationPaths: ReadonlySet<string>,
  worktreeInputs: ReadonlyMap<string, WorktreeInput>,
) {
  const hashedPaths = new Set(
    [...worktreeInputs].filter(([, input]) => input.hashed).map(([path]) => path),
  );
  const literalContent = new Map(
    [...worktreeInputs].flatMap(([path, input]) =>
      input.literal === null ? [] : [[path, input.literal] as const],
    ),
  );
  const paths = [...interpretationPaths].sort();
  return { paths, hashedPaths, literalContent };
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

function buildFilesWorkload(count: number, preSorted: boolean): BenchmarkFile[] {
  const dirs = [
    "packages/server/src/server/diff",
    "packages/app/src/components",
    "packages/client/src/stores",
    "packages/protocol/src/messages",
    "docs/guides/reference",
  ];
  const files: BenchmarkFile[] = [];
  let state = 0x12345678;
  for (let i = 0; i < count; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const dir = dirs[state % dirs.length]!;
    const sub = String((state >>> 4) % 100).padStart(2, "0");
    const fileNum = String(i).padStart(6, "0");
    files.push({
      entry: { path: `${dir}/mod-${sub}/file-${fileNum}.ts` },
      id: i,
    });
  }
  if (preSorted) {
    files.sort((a, b) => a.entry.path.localeCompare(b.entry.path));
  }
  return files;
}

function buildWorktreeWorkload(count: number, sortedInterpretationPaths: boolean) {
  const rawPaths: string[] = [];
  for (let i = 0; i < count; i++) {
    const dir = String(i % 100).padStart(2, "0");
    const num = String(i).padStart(6, "0");
    rawPaths.push(`packages/server/src/mod-${dir}/file-${num}.ts`);
  }
  if (sortedInterpretationPaths) {
    rawPaths.sort();
  } else {
    rawPaths.reverse();
  }

  const interpretationPaths = new Set<string>(rawPaths);
  const worktreeInputs = new Map<string, WorktreeInput>();
  for (let i = 0; i < count; i++) {
    const path = rawPaths[i]!;
    const mod = i % 20;
    if (mod === 0) {
      worktreeInputs.set(path, {
        oldMode: "120000",
        oldBlob: "0123456789abcdef0123456789abcdef01234567",
        hashed: false,
        literal: `symlink:../target-${i}.ts`,
      });
    } else if (mod === 1) {
      worktreeInputs.set(path, {
        oldMode: "100644",
        oldBlob: "0123456789abcdef0123456789abcdef01234567",
        hashed: false,
        literal: null,
      });
    } else {
      worktreeInputs.set(path, {
        oldMode: "100644",
        oldBlob: "0123456789abcdef0123456789abcdef01234567",
        hashed: true,
        literal: null,
      });
    }
  }

  return { interpretationPaths, worktreeInputs };
}

console.log("=== sortComparisonFiles (readComparisonList) ===");
for (const { count, preSorted, label } of [
  { count: 50_000, preSorted: false, label: "50,000 changed files (unsorted)" },
  { count: 100_000, preSorted: false, label: "100,000 changed files (unsorted)" },
  { count: 250_000, preSorted: false, label: "250,000 changed files (unsorted)" },
  { count: 100_000, preSorted: true, label: "100,000 changed files (git-sorted)" },
  { count: 250_000, preSorted: true, label: "250,000 changed files (git-sorted)" },
]) {
  const source = buildFilesWorkload(count, preSorted);

  const expected = baselineSortComparisonFiles(source.slice());
  const actual = sortComparisonFiles(source.slice());
  assert.deepEqual(actual, expected, `sortComparisonFiles mismatch for ${label}`);

  const rounds = count >= 250_000 ? 3 : 5;
  const baseMs = measureMedian(rounds, () => baselineSortComparisonFiles(source.slice()));
  const optMs = measureMedian(rounds, () => sortComparisonFiles(source.slice()));
  console.log(
    `${label}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}

console.log("\n=== partitionWorktreeInputs (readComparisonInputs) ===");
for (const { count, sorted, label } of [
  { count: 50_000, sorted: true, label: "50,000 files (already-sorted paths)" },
  { count: 100_000, sorted: true, label: "100,000 files (already-sorted paths)" },
  { count: 250_000, sorted: true, label: "250,000 files (already-sorted paths)" },
  { count: 100_000, sorted: false, label: "100,000 files (unsorted paths)" },
  { count: 250_000, sorted: false, label: "250,000 files (unsorted paths)" },
]) {
  const { interpretationPaths, worktreeInputs } = buildWorktreeWorkload(count, sorted);

  const expected = baselinePartitionWorktreeInputs(interpretationPaths, worktreeInputs);
  const actual = partitionWorktreeInputs(interpretationPaths, worktreeInputs);
  assert.deepEqual(actual.paths, expected.paths, `paths mismatch for ${label}`);
  assert.deepEqual(
    [...actual.hashedPaths],
    [...expected.hashedPaths],
    `hashedPaths mismatch for ${label}`,
  );
  assert.deepEqual(
    [...actual.literalContent],
    [...expected.literalContent],
    `literalContent mismatch for ${label}`,
  );

  const rounds = count >= 250_000 ? 3 : 5;
  const baseMs = measureMedian(rounds, () =>
    baselinePartitionWorktreeInputs(interpretationPaths, worktreeInputs),
  );
  const optMs = measureMedian(rounds, () =>
    partitionWorktreeInputs(interpretationPaths, worktreeInputs),
  );
  console.log(
    `${label}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}
