import assert from "node:assert/strict";
import type {
  ExplorerDirectory,
  ExplorerEntry,
} from "../paseo/packages/app/src/stores/session-store";
import type { SortOption } from "../paseo/packages/app/src/stores/panel-store/state";
import { parentExplorerPath } from "../paseo/packages/app/src/utils/explorer-paths";
import { filterVisibleExplorerEntries } from "../paseo/packages/app/src/file-explorer/visibility";
import {
  EXPLORER_NAME_SORT_LOCALE,
  indexExplorerTree,
  type ExplorerTreeRow,
  type IndexedExplorerRows,
} from "../paseo/packages/app/src/file-explorer/tree";

interface BaselineDirectoryRows {
  entries: ExplorerEntry[];
  at(index: number): ExplorerTreeRow;
}

interface BaselineRowRange {
  rows: BaselineDirectoryRows;
  start: number;
  end: number;
  offset: number;
}

function baselineRowRangeAt(
  ranges: readonly BaselineRowRange[],
  index: number,
  key: "start" | "offset",
): BaselineRowRange {
  let low = 0;
  let high = ranges.length;
  while (low + 1 < high) {
    const middle = (low + high) >>> 1;
    if (ranges[middle]![key] <= index) low = middle;
    else high = middle;
  }
  return ranges[low]!;
}

/** Exact pre-optimization `findNameOrderedEntry` using uncached `localeCompare`. */
function baselineFindNameOrderedEntry(
  entries: readonly ExplorerEntry[],
  path: string,
  start: number,
  end: number,
  kind?: ExplorerEntry["kind"],
): number {
  const name = path.slice(path.lastIndexOf("/") + 1);
  for (const expectedKind of kind ? [kind] : (["directory", "file"] as const)) {
    let low = start;
    let high = end;
    while (low < high) {
      const middle = low + Math.floor((high - low) / 2);
      const entry = entries[middle]!;
      let order = entry.kind === "directory" ? -1 : 1;
      if (entry.kind === expectedKind) order = entry.name.localeCompare(name);
      if (order < 0) low = middle + 1;
      else high = middle;
    }
    for (let index = low; index < end; index++) {
      const entry = entries[index]!;
      if (entry.kind !== expectedKind || entry.name.localeCompare(name) !== 0) break;
      if (entry.path === path) return index;
    }
  }
  return -1;
}

function baselineFindSparseFolderPositions(
  entries: readonly ExplorerEntry[],
  paths: ReadonlySet<string>,
): number[] | null {
  if (paths.size > 16) return null;
  const positions: number[] = [];
  for (const path of paths) {
    if (path === ".") continue;
    const index = baselineFindNameOrderedEntry(entries, path, 0, entries.length, "directory");
    if (index < 0) return null;
    positions.push(index);
  }
  return positions.sort((left, right) => left - right);
}

/** Exact pre-optimization `sortExplorerEntries` using uncached `localeCompare`. */
function baselineSortExplorerEntries(
  entries: ExplorerEntry[],
  sortOption: SortOption,
  serverOrdered: boolean,
): ExplorerEntry[] {
  if (sortOption === "modified" && serverOrdered) {
    return entries.sort((left, right) => {
      if (left.kind !== right.kind) return left.kind === "directory" ? -1 : 1;
      if (
        left.modifiedAt.length !== 24 ||
        right.modifiedAt.length !== 24 ||
        !left.modifiedAt.endsWith("Z") ||
        !right.modifiedAt.endsWith("Z")
      ) {
        return Date.parse(right.modifiedAt) - Date.parse(left.modifiedAt);
      }
      if (left.modifiedAt === right.modifiedAt) return 0;
      return left.modifiedAt < right.modifiedAt ? 1 : -1;
    });
  }
  if (sortOption === "modified") {
    const dated = entries.map((entry) => ({ entry, modifiedAt: Date.parse(entry.modifiedAt) }));
    dated.sort((left, right) => {
      if (left.entry.kind !== right.entry.kind) {
        return left.entry.kind === "directory" ? -1 : 1;
      }
      return right.modifiedAt - left.modifiedAt;
    });
    return dated.map(({ entry }) => entry);
  }
  return entries.sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind === "directory" ? -1 : 1;
    }
    switch (sortOption) {
      case "name":
        return a.name.localeCompare(b.name);
      case "size":
        return b.size - a.size;
    }
  });
}

/** Exact pre-optimization `indexExplorerTree` (without cross-run WeakMap cache for fair cold timings). */
function baselineIndexExplorerTree({
  directories,
  expandedPaths,
  sortOption,
  showHiddenFiles,
}: {
  directories: ReadonlyMap<string, ExplorerDirectory>;
  expandedPaths: ReadonlySet<string>;
  sortOption: SortOption;
  showHiddenFiles: boolean;
}): IndexedExplorerRows {
  const ranges: BaselineRowRange[] = [];
  const rangesByDirectory = new Map<string, BaselineRowRange[]>();
  let length = 0;
  const root = directories.get(".");
  const pending = root ? [frame(root, 0)] : [];

  while (pending.length > 0) {
    const current = pending.at(-1)!;
    const position = current.expanded[current.cursor++];
    const end = position === undefined ? current.rows.entries.length : position + 1;
    if (current.start < end) {
      const range = {
        rows: current.rows,
        start: current.start,
        end,
        offset: length,
      };
      ranges.push(range);
      current.directoryRanges.push(range);
      length += end - current.start;
    }
    current.start = end;
    if (position === undefined) {
      pending.pop();
      continue;
    }
    const child = directories.get(current.rows.entries[position]!.path);
    if (child) pending.push(frame(child, current.depth + 1));
  }

  return {
    length,
    at(index) {
      const range = baselineRowRangeAt(ranges, index, "offset");
      return range.rows.at(range.start + index - range.offset);
    },
    indexOfPath(path) {
      const hits = rangesByDirectory.get(parentExplorerPath(path));
      const entries = hits?.[0]?.rows.entries;
      if (entries && hits) {
        const index =
          sortOption === "name"
            ? baselineFindNameOrderedEntry(entries, path, 0, entries.length)
            : entries.findIndex((entry) => entry.path === path);
        if (index >= 0) {
          const range = baselineRowRangeAt(hits, index, "start");
          return range.offset + index - range.start;
        }
      }
      for (const range of ranges) {
        for (let index = range.start; index < range.end; index++) {
          if (range.rows.entries[index]!.path === path) return range.offset + index - range.start;
        }
      }
      return -1;
    },
  };

  function frame(directory: ExplorerDirectory, depth: number) {
    const visibleEntries =
      directory.hasHiddenEntries === false
        ? directory.entries
        : filterVisibleExplorerEntries(directory.entries, showHiddenFiles);
    const matchesServerOrder =
      directory.sort?.by === sortOption &&
      (sortOption !== "name" || directory.sort.locale === EXPLORER_NAME_SORT_LOCALE);
    const sortableEntries =
      !matchesServerOrder &&
      visibleEntries === directory.entries &&
      (sortOption !== "modified" || directory.sort !== undefined)
        ? visibleEntries.slice()
        : visibleEntries;
    const entries = matchesServerOrder
      ? visibleEntries
      : baselineSortExplorerEntries(sortableEntries, sortOption, directory.sort !== undefined);
    const rows: BaselineDirectoryRows = {
      entries,
      at(index) {
        return { entry: entries[index]!, depth };
      },
    };
    const directoryRanges: BaselineRowRange[] = [];
    if (!rangesByDirectory.has(directory.path)) {
      rangesByDirectory.set(directory.path, directoryRanges);
    }

    let expanded: number[] = [];
    if (
      entries.length > 0 &&
      expandedPaths.size > 0 &&
      !(expandedPaths.size === 1 && expandedPaths.has("."))
    ) {
      const found =
        sortOption === "name" ? baselineFindSparseFolderPositions(entries, expandedPaths) : null;
      if (found) {
        expanded = found;
      } else {
        const folders = new Map<string, number>();
        for (const [index, entry] of entries.entries()) {
          if (entry.kind !== "directory") break;
          folders.set(entry.path, index);
        }
        if (folders.size <= expandedPaths.size) {
          for (const [path, position] of folders) {
            if (expandedPaths.has(path)) expanded.push(position);
          }
        } else {
          for (const path of expandedPaths) {
            const position = folders.get(path);
            if (position !== undefined) expanded.push(position);
          }
          expanded.sort((left, right) => left - right);
        }
      }
    }

    return {
      rows,
      directoryRanges,
      depth,
      expanded,
      cursor: 0,
      start: 0,
    };
  }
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

const PREFIXES = [
  "App",
  "app",
  "component",
  "Component",
  "index",
  "Index",
  "utils",
  "Utils",
  "use",
  "service",
  "Worker",
  "README",
  "readme",
  ".config",
  "_internal",
  "test-case",
];
const EXTENSIONS = [".ts", ".tsx", ".js", ".json", ".md", ".css", ".test.ts"];

function buildUnsortedTree(
  totalNodes: number,
  folderCount: number,
  seed: number,
  includeUnicode = false,
): {
  directories: Map<string, ExplorerDirectory>;
  expandedPaths: Set<string>;
  samplePaths: string[];
} {
  const rand = createMulberry32(seed);
  const directories = new Map<string, ExplorerDirectory>();
  const expandedPaths = new Set<string>(["."]);
  const rootEntries: ExplorerEntry[] = [];
  const samplePaths: string[] = [];

  const filesPerFolder = Math.floor((totalNodes - folderCount) / Math.max(folderCount, 1));
  const rootFiles = totalNodes - folderCount - filesPerFolder * folderCount;

  for (let f = 0; f < folderCount; f++) {
    const hash = Math.floor(rand() * 0xffffffff).toString(36);
    const prefix = PREFIXES[Math.floor(rand() * PREFIXES.length)]!;
    const name =
      includeUnicode && f % 17 === 0 ? `${prefix}-café-${hash}-${f}` : `${prefix}-${hash}-${f}`;
    rootEntries.push({
      name,
      path: name,
      kind: "directory",
      size: 0,
      modifiedAt: "2026-01-01T00:00:00.000Z",
    });
    expandedPaths.add(name);
    if (samplePaths.length < 500) samplePaths.push(name);

    const children: ExplorerEntry[] = [];
    for (let i = 0; i < filesPerFolder; i++) {
      const childHash = Math.floor(rand() * 0xffffffff).toString(36);
      const childPrefix = PREFIXES[Math.floor(rand() * PREFIXES.length)]!;
      const ext = EXTENSIONS[Math.floor(rand() * EXTENSIONS.length)]!;
      const childName =
        includeUnicode && i % 29 === 0
          ? `${childPrefix}_résumé_${childHash}_${i}${ext}`
          : `${childPrefix}_${childHash}_${i}${ext}`;
      const childPath = `${name}/${childName}`;
      children.push({
        name: childName,
        path: childPath,
        kind: "file",
        size: i * 17,
        modifiedAt: "2026-01-01T00:00:00.000Z",
      });
      if (i % Math.max(1, Math.floor(filesPerFolder / 50)) === 0) {
        samplePaths.push(childPath);
      }
    }
    directories.set(name, { path: name, entries: children });
  }

  for (let i = 0; i < rootFiles; i++) {
    const hash = Math.floor(rand() * 0xffffffff).toString(36);
    const prefix = PREFIXES[Math.floor(rand() * PREFIXES.length)]!;
    const ext = EXTENSIONS[Math.floor(rand() * EXTENSIONS.length)]!;
    const name = `${prefix}_${hash}_${i}${ext}`;
    rootEntries.push({
      name,
      path: name,
      kind: "file",
      size: i * 13,
      modifiedAt: "2026-01-01T00:00:00.000Z",
    });
  }

  // Shuffle root entries so directories and files are interleaved.
  for (let i = rootEntries.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = rootEntries[i]!;
    rootEntries[i] = rootEntries[j]!;
    rootEntries[j] = tmp;
  }

  directories.set(".", { path: ".", entries: rootEntries });
  return { directories, expandedPaths, samplePaths };
}

function buildAlreadySortedTree(fileCount: number): {
  directories: Map<string, ExplorerDirectory>;
  expandedPaths: Set<string>;
  samplePaths: string[];
} {
  const files: ExplorerEntry[] = Array.from({ length: fileCount }, (_, index) => ({
    name: `file-${index.toString().padStart(6, "0")}.ts`,
    path: `generated/file-${index.toString().padStart(6, "0")}.ts`,
    kind: "file",
    size: index,
    modifiedAt: "2026-01-01T00:00:00.000Z",
  }));
  const child: ExplorerEntry = {
    name: "generated",
    path: "generated",
    kind: "directory",
    size: 0,
    modifiedAt: "2026-01-01T00:00:00.000Z",
  };
  const directories = new Map<string, ExplorerDirectory>([
    [".", { path: ".", entries: [child] }],
    ["generated", { path: "generated", entries: files }],
  ]);
  const samplePaths: string[] = ["generated"];
  for (let i = 0; i < fileCount; i += Math.max(1, Math.floor(fileCount / 200))) {
    samplePaths.push(files[i]!.path);
  }
  return { directories, expandedPaths: new Set([".", "generated"]), samplePaths };
}

function cloneDirectoriesForColdCache(
  directories: ReadonlyMap<string, ExplorerDirectory>,
): Map<string, ExplorerDirectory> {
  const cloned = new Map<string, ExplorerDirectory>();
  for (const [path, dir] of directories) {
    cloned.set(path, { ...dir, entries: dir.entries.slice() });
  }
  return cloned;
}

function collectRowPaths(rows: IndexedExplorerRows): string[] {
  const paths = Array.from<string>({ length: rows.length });
  for (let i = 0; i < rows.length; i++) {
    paths[i] = rows.at(i).entry.path;
  }
  return paths;
}

function measureMedianMs<T>(runs: number, prepare: () => T, fn: (input: T) => unknown): number {
  fn(prepare());
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const input = prepare();
    const start = performance.now();
    fn(input);
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

console.log("App file-explorer tree benchmark (baseline vs optimized)\n");

interface IndexScenario {
  name: string;
  build: () => {
    directories: Map<string, ExplorerDirectory>;
    expandedPaths: Set<string>;
    samplePaths: string[];
  };
  runs: number;
}

const indexScenarios: IndexScenario[] = [
  {
    name: "10k unsorted mixed dirs/files (cold indexExplorerTree name sort)",
    build: () => buildUnsortedTree(10_000, 12, 101),
    runs: 5,
  },
  {
    name: "50k unsorted mixed dirs/files (cold indexExplorerTree name sort)",
    build: () => buildUnsortedTree(50_000, 16, 202),
    runs: 3,
  },
  {
    name: "150k already-sorted files without sort metadata (cold indexExplorerTree)",
    build: () => buildAlreadySortedTree(150_000),
    runs: 3,
  },
  {
    name: "250k unsorted mixed dirs/files across 16 folders (cold indexExplorerTree)",
    build: () => buildUnsortedTree(250_000, 16, 303),
    runs: 3,
  },
  {
    name: "25k unsorted mixed Unicode + ASCII dirs/files (cold indexExplorerTree)",
    build: () => buildUnsortedTree(25_000, 8, 404, true),
    runs: 3,
  },
];

for (const scenario of indexScenarios) {
  const { directories, expandedPaths, samplePaths } = scenario.build();

  const baselineRows = baselineIndexExplorerTree({
    directories: cloneDirectoriesForColdCache(directories),
    expandedPaths,
    sortOption: "name",
    showHiddenFiles: true,
  });
  const optimizedRows = indexExplorerTree({
    directories: cloneDirectoriesForColdCache(directories),
    expandedPaths,
    sortOption: "name",
    showHiddenFiles: true,
  });

  assert.equal(optimizedRows.length, baselineRows.length, `Length mismatch: ${scenario.name}`);
  assert.deepEqual(
    collectRowPaths(optimizedRows),
    collectRowPaths(baselineRows),
    `Row order mismatch: ${scenario.name}`,
  );
  const queryPaths = [...samplePaths, "nonexistent/file.ts"];
  assert.deepEqual(
    queryPaths.map((p) => optimizedRows.indexOfPath(p)),
    queryPaths.map((p) => baselineRows.indexOfPath(p)),
    `indexOfPath mismatch: ${scenario.name}`,
  );

  const baselineMs = measureMedianMs(
    scenario.runs,
    () => cloneDirectoriesForColdCache(directories),
    (dirs) =>
      baselineIndexExplorerTree({
        directories: dirs,
        expandedPaths,
        sortOption: "name",
        showHiddenFiles: true,
      }),
  );
  const optimizedMs = measureMedianMs(
    scenario.runs,
    () => cloneDirectoriesForColdCache(directories),
    (dirs) =>
      indexExplorerTree({
        directories: dirs,
        expandedPaths,
        sortOption: "name",
        showHiddenFiles: true,
      }),
  );
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);

  console.log(
    `${scenario.name}: baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
  );
}

// Binary search (`indexOfPath`) hot-path benchmark on 250k-entry tree
{
  const { directories, expandedPaths } = buildUnsortedTree(250_000, 16, 505);
  const baselineRows = baselineIndexExplorerTree({
    directories: cloneDirectoriesForColdCache(directories),
    expandedPaths,
    sortOption: "name",
    showHiddenFiles: true,
  });
  const optimizedRows = indexExplorerTree({
    directories: cloneDirectoriesForColdCache(directories),
    expandedPaths,
    sortOption: "name",
    showHiddenFiles: true,
  });

  const queries: string[] = [];
  const step = Math.floor(baselineRows.length / 20_000);
  for (let i = 0; i < baselineRows.length && queries.length < 20_000; i += step) {
    queries.push(baselineRows.at(i).entry.path);
  }
  assert.deepEqual(
    queries.map((p) => optimizedRows.indexOfPath(p)),
    queries.map((p) => baselineRows.indexOfPath(p)),
    "Equivalence mismatch for 250k indexOfPath binary search",
  );

  const baselineMs = measureMedianMs(
    5,
    () => queries,
    (qs) => {
      let sum = 0;
      for (let i = 0; i < qs.length; i++) sum += baselineRows.indexOfPath(qs[i]!);
      return sum;
    },
  );
  const optimizedMs = measureMedianMs(
    5,
    () => queries,
    (qs) => {
      let sum = 0;
      for (let i = 0; i < qs.length; i++) sum += optimizedRows.indexOfPath(qs[i]!);
      return sum;
    },
  );
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);
  console.log(
    `250k tree 20k indexOfPath binary searches: baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
  );
}
