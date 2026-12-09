import assert from "node:assert/strict";
import { mkdtemp, opendir, realpath, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import type {
  FileExplorerDirectoryPageRequest,
  FileExplorerPageCursor,
  FileExplorerSort,
} from "../paseo/packages/protocol/src/messages.ts";
import { DirectoryPage } from "../paseo/packages/server/src/server/file-explorer/directory-page.ts";
import {
  compareDirectoryEntries,
  listDirectoryEntries,
  resolveDirectoryOrder,
  sortDirectoryEntries,
  type FileExplorerEntry,
} from "../paseo/packages/server/src/server/file-explorer/service.ts";

const DIRECTORY_ENTRY_BATCH_SIZE = 64;
const DIRECTORY_SORT_BATCH_SIZE = 8_192;
const BASELINE_DEFAULT_LOCALE = new Intl.Collator().resolvedOptions().locale;

/** Exact pre-optimization `compareDirectoryEntries` using uncached `localeCompare`. */
function baselineCompareDirectoryEntries(
  left: FileExplorerPageCursor,
  right: FileExplorerPageCursor,
): number {
  if (left.modifiedAt !== right.modifiedAt) {
    if (left.modifiedAt.length !== 24 || right.modifiedAt.length !== 24) {
      return Date.parse(right.modifiedAt) - Date.parse(left.modifiedAt);
    }
    return left.modifiedAt < right.modifiedAt ? 1 : -1;
  }
  return left.name.localeCompare(right.name);
}

/** Exact pre-optimization `resolveDirectoryOrder`. */
function baselineResolveDirectoryOrder(sort: FileExplorerSort): {
  sort: FileExplorerSort;
  compare: typeof baselineCompareDirectoryEntries;
} {
  let collator: Intl.Collator | undefined;
  if (sort.by === "name") collator = new Intl.Collator(sort.locale);
  const locale = collator?.resolvedOptions().locale;
  const compareName =
    collator && locale !== BASELINE_DEFAULT_LOCALE
      ? collator.compare
      : (left: string, right: string) => left.localeCompare(right);
  return {
    sort: { by: sort.by, ...(locale ? { locale } : {}) },
    compare(left, right) {
      if (left.kind !== right.kind) return left.kind === "directory" ? -1 : 1;
      if (sort.by === "name")
        return compareName(left.name, right.name) || baselineCompareDirectoryEntries(left, right);
      if (sort.by === "size")
        return right.size - left.size || baselineCompareDirectoryEntries(left, right);
      return baselineCompareDirectoryEntries(left, right);
    },
  };
}

/** Exact pre-optimization `sortDirectoryEntries`. */
async function baselineSortDirectoryEntries(
  entries: FileExplorerEntry[],
  compare: typeof baselineCompareDirectoryEntries,
): Promise<FileExplorerEntry[]> {
  if (entries.length <= DIRECTORY_SORT_BATCH_SIZE) return entries.sort(compare);

  for (let start = 0; start < entries.length; start += DIRECTORY_SORT_BATCH_SIZE) {
    const run = entries.slice(start, start + DIRECTORY_SORT_BATCH_SIZE).sort(compare);
    for (let index = 0; index < run.length; index++) entries[start + index] = run[index]!;
    await setImmediate();
  }

  let source = entries;
  let target: FileExplorerEntry[] = [];
  for (let size = DIRECTORY_SORT_BATCH_SIZE; size < entries.length; size *= 2) {
    for (let start = 0; start < entries.length; start += size * 2) {
      const middle = Math.min(start + size, entries.length);
      const end = Math.min(start + size * 2, entries.length);
      let left = start;
      let right = middle;
      for (let index = start; index < end; index++) {
        if (right >= end || (left < middle && compare(source[left]!, source[right]!) <= 0)) {
          target[index] = source[left++]!;
        } else {
          target[index] = source[right++]!;
        }
        if ((index + 1) % DIRECTORY_SORT_BATCH_SIZE === 0) await setImmediate();
      }
    }
    [source, target] = [target, source];
  }
  return source;
}

/** Exact pre-optimization `listDirectoryEntries` core for a real directory. */
async function baselineListDirectory(
  root: string,
  sort?: FileExplorerSort,
): Promise<FileExplorerEntry[]> {
  const canonicalRoot = await realpath(root);
  const canonicalPrefix = canonicalRoot.endsWith(path.sep)
    ? canonicalRoot
    : canonicalRoot + path.sep;
  const order = sort ? baselineResolveDirectoryOrder(sort) : undefined;
  const compare = order?.compare ?? baselineCompareDirectoryEntries;
  const entries: FileExplorerEntry[] = [];
  const batch: import("node:fs").Dirent[] = [];
  const appendBatch = async () => {
    const results = await Promise.all(
      batch.map(async (dirent) => {
        const targetPath = path.join(root, dirent.name);
        const kind = dirent.isDirectory() ? ("directory" as const) : ("file" as const);
        const resolvedPath = await realpath(targetPath);
        if (!resolvedPath.startsWith(canonicalPrefix)) {
          throw new Error("Access outside of workspace is not allowed");
        }
        const entryStats = await stat(resolvedPath);
        return {
          name: dirent.name,
          path: dirent.name,
          kind,
          size: entryStats.size,
          modifiedAt: entryStats.mtime.toISOString(),
        };
      }),
    );
    for (const entry of results) entries.push(entry);
    batch.length = 0;
  };
  const directory = await opendir(canonicalRoot, { bufferSize: DIRECTORY_ENTRY_BATCH_SIZE });
  for await (const dirent of directory) {
    batch.push(dirent);
    if (batch.length === DIRECTORY_ENTRY_BATCH_SIZE) await appendBatch();
  }
  if (batch.length > 0) await appendBatch();
  return baselineSortDirectoryEntries(entries, compare);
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
  "src",
  "component",
  "service",
  "index",
  "readme",
  "config",
  "utils",
  "test-case",
  "file-item",
  ".hidden",
  "alpha",
  "beta",
];
const UNICODE_PREFIXES = [
  ...ASCII_PREFIXES,
  "README",
  "Alpha",
  "test_case",
  "café",
  "cafe\u0301",
  "über",
  "ångström",
];
const EXTENSIONS = [".ts", ".tsx", ".json", ".md", ".css", ".txt", ""];

function buildDirectoryEntries(
  count: number,
  options: {
    timestampBuckets: number;
    sizeBuckets: number;
    seed: number;
    unicode?: boolean;
  },
): FileExplorerEntry[] {
  const rand = createMulberry32(options.seed);
  const baseMs = Date.parse("2026-04-01T12:00:00.000Z");
  const timestamps: string[] = [];
  for (let i = 0; i < options.timestampBuckets; i += 1) {
    timestamps.push(new Date(baseMs + i * 1_000).toISOString());
  }

  const prefixes = options.unicode ? UNICODE_PREFIXES : ASCII_PREFIXES;
  const sep = options.unicode ? "_" : "-";
  const entries: FileExplorerEntry[] = Array.from({ length: count });
  for (let i = 0; i < count; i += 1) {
    const prefix = prefixes[Math.floor(rand() * prefixes.length)]!;
    const ext = EXTENSIONS[Math.floor(rand() * EXTENSIONS.length)]!;
    const tag = Math.floor(rand() * 1_000_000)
      .toString(36)
      .padStart(4, "0");
    const kind = i % 10 === 0 ? "directory" : "file";
    const name = `${prefix}${sep}${tag}${sep}${i}${kind === "directory" ? "" : ext}`;
    entries[i] = {
      name,
      path: name,
      kind,
      size: kind === "directory" ? 0 : Math.floor(rand() * options.sizeBuckets) * 64,
      modifiedAt: timestamps[Math.floor(rand() * timestamps.length)]!,
    };
  }
  return entries;
}

function runPageSelection(
  entries: readonly FileExplorerEntry[],
  pageRequest: FileExplorerDirectoryPageRequest,
  compare: typeof compareDirectoryEntries,
): { entries: FileExplorerEntry[]; next: FileExplorerPageCursor | null } {
  const page = new DirectoryPage(pageRequest, compare);
  for (let i = 0; i < entries.length; i += 1) {
    page.add(entries[i]!);
  }
  return page.finish();
}

async function measureMedianMs(runs: number, fn: () => void | Promise<void>): Promise<number> {
  await fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

async function runSortScenario(
  label: string,
  entries: readonly FileExplorerEntry[],
  sort: FileExplorerSort | undefined,
  runs: number,
): Promise<void> {
  const baselineOrder = sort ? baselineResolveDirectoryOrder(sort) : undefined;
  const optimizedOrder = sort ? resolveDirectoryOrder(sort) : undefined;
  if (sort) {
    assert.deepEqual(optimizedOrder!.sort, baselineOrder!.sort, `${label}: resolved sort mismatch`);
  }

  const baselineCompare = baselineOrder?.compare ?? baselineCompareDirectoryEntries;
  const optimizedCompare = optimizedOrder?.compare ?? compareDirectoryEntries;

  const baselineSorted = await baselineSortDirectoryEntries([...entries], baselineCompare);
  const optimizedSorted = await sortDirectoryEntries([...entries], optimizedCompare);
  assert.deepEqual(optimizedSorted, baselineSorted, `${label}: sorted entries mismatch`);

  const baselineMs = await measureMedianMs(runs, async () => {
    const cmp = sort
      ? baselineResolveDirectoryOrder(sort).compare
      : baselineCompareDirectoryEntries;
    await baselineSortDirectoryEntries([...entries], cmp);
  });
  const optimizedMs = await measureMedianMs(runs, async () => {
    const cmp = sort ? resolveDirectoryOrder(sort).compare : compareDirectoryEntries;
    await sortDirectoryEntries([...entries], cmp);
  });
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);
  console.log(
    `${label}: baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
  );
}

async function runPagingScenario(
  label: string,
  entries: readonly FileExplorerEntry[],
  sort: FileExplorerSort | undefined,
  limit: number,
  runs: number,
): Promise<void> {
  const baselineCompare = sort
    ? baselineResolveDirectoryOrder(sort).compare
    : baselineCompareDirectoryEntries;
  const optimizedCompare = sort ? resolveDirectoryOrder(sort).compare : compareDirectoryEntries;

  const baselineFirst = runPageSelection(entries, { limit }, baselineCompare);
  const optimizedFirst = runPageSelection(entries, { limit }, optimizedCompare);
  assert.deepEqual(optimizedFirst, baselineFirst, `${label} (page 1): mismatch`);

  const after = optimizedFirst.next ?? undefined;
  const baselineSecond = runPageSelection(entries, { limit, after }, baselineCompare);
  const optimizedSecond = runPageSelection(entries, { limit, after }, optimizedCompare);
  assert.deepEqual(optimizedSecond, baselineSecond, `${label} (page 2): mismatch`);

  const baselineMs = await measureMedianMs(runs, () => {
    const cmp = sort
      ? baselineResolveDirectoryOrder(sort).compare
      : baselineCompareDirectoryEntries;
    const p1 = runPageSelection(entries, { limit }, cmp);
    runPageSelection(entries, { limit, after: p1.next ?? undefined }, cmp);
  });
  const optimizedMs = await measureMedianMs(runs, () => {
    const cmp = sort ? resolveDirectoryOrder(sort).compare : compareDirectoryEntries;
    const p1 = runPageSelection(entries, { limit }, cmp);
    runPageSelection(entries, { limit, after: p1.next ?? undefined }, cmp);
  });
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);
  console.log(
    `${label} (2x limit=${limit}): baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
  );
}

async function runResolveOrderScenario(iterations: number, runs: number): Promise<void> {
  const locales = [undefined, "en-US", "de-DE", "sv-SE", "fr-FR"];
  for (const locale of locales) {
    const sort: FileExplorerSort = locale ? { by: "name", locale } : { by: "name" };
    assert.deepEqual(
      resolveDirectoryOrder(sort).sort,
      baselineResolveDirectoryOrder(sort).sort,
      `resolveDirectoryOrder(${String(locale)}): sort metadata mismatch`,
    );
  }
  const baselineMs = await measureMedianMs(runs, () => {
    for (let i = 0; i < iterations; i += 1) {
      const locale = locales[i % locales.length];
      baselineResolveDirectoryOrder(locale ? { by: "name", locale } : { by: "name" });
    }
  });
  const optimizedMs = await measureMedianMs(runs, () => {
    for (let i = 0; i < iterations; i += 1) {
      const locale = locales[i % locales.length];
      resolveDirectoryOrder(locale ? { by: "name", locale } : { by: "name" });
    }
  });
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);
  console.log(
    `resolveDirectoryOrder (${iterations} calls across 5 locales): baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
  );
}

async function runRealDirectoryScenario(fileCount: number, runs: number): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "paseo-explorer-bench-"));
  try {
    for (let i = 0; i < fileCount; i += 200) {
      const end = Math.min(fileCount, i + 200);
      await Promise.all(
        Array.from({ length: end - i }, (_, offset) => {
          const id = i + offset;
          return writeFile(path.join(root, `entry-${String(id).padStart(5, "0")}.ts`), "");
        }),
      );
    }

    const sort: FileExplorerSort = { by: "name" };
    const baselineEntries = await baselineListDirectory(root, sort);
    const optimizedResult = await listDirectoryEntries({ root, sort });
    assert.deepEqual(
      optimizedResult.entries,
      baselineEntries,
      `listDirectoryEntries (${fileCount} files): mismatch`,
    );

    const baselineMs = await measureMedianMs(runs, async () => {
      await baselineListDirectory(root, sort);
    });
    const optimizedMs = await measureMedianMs(runs, async () => {
      await listDirectoryEntries({ root, sort });
    });
    const speedup = baselineMs / Math.max(optimizedMs, 1e-6);
    console.log(
      `listDirectoryEntries (${fileCount} real files, by=name): baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const ascii10k = buildDirectoryEntries(10_000, {
    timestampBuckets: 4,
    sizeBuckets: 16,
    seed: 101,
  });
  const ascii50k = buildDirectoryEntries(50_000, {
    timestampBuckets: 4,
    sizeBuckets: 16,
    seed: 202,
  });
  const ascii100k = buildDirectoryEntries(100_000, {
    timestampBuckets: 4,
    sizeBuckets: 16,
    seed: 303,
  });
  const unicode50k = buildDirectoryEntries(50_000, {
    timestampBuckets: 4,
    sizeBuckets: 16,
    seed: 404,
    unicode: true,
  });

  await runResolveOrderScenario(2_000, 5);
  await runSortScenario(
    "10k ASCII entries, full sort (by=name, default locale)",
    ascii10k,
    { by: "name" },
    5,
  );
  await runSortScenario(
    "10k ASCII entries, full sort (default modified desc + tied mtime)",
    ascii10k,
    undefined,
    5,
  );
  await runSortScenario(
    "10k ASCII entries, full sort (by=size + tied sizes/mtime)",
    ascii10k,
    { by: "size" },
    5,
  );
  await runSortScenario(
    "50k ASCII entries, full sort (by=name, default locale)",
    ascii50k,
    { by: "name" },
    3,
  );
  await runSortScenario(
    "50k ASCII entries, full sort (default modified desc + tied mtime)",
    ascii50k,
    undefined,
    3,
  );
  await runSortScenario(
    "50k mixed/Unicode entries, full sort (by=name, default locale)",
    unicode50k,
    { by: "name" },
    3,
  );
  await runSortScenario(
    "50k mixed/Unicode entries, full sort (by=name, locale=de-DE)",
    unicode50k,
    { by: "name", locale: "de-DE" },
    3,
  );
  await runPagingScenario(
    "100k ASCII entries, DirectoryPage (by=name, default locale)",
    ascii100k,
    { by: "name" },
    100,
    5,
  );
  await runPagingScenario(
    "100k ASCII entries, DirectoryPage (default modified desc + tied mtime)",
    ascii100k,
    undefined,
    100,
    5,
  );
  await runRealDirectoryScenario(5_000, 3);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
