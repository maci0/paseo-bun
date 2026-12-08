import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import type { ExplorerDirectory } from "../paseo/packages/app/src/stores/session-store.ts";
import {
  indexExplorerTree,
  type ExplorerTreeRow,
  revealExplorerEntry,
  restoreExpandedDirectories,
} from "../paseo/packages/app/src/file-explorer/tree.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const sortOption = process.argv[3] === "modified" ? "modified" : "name";
assert(Number.isSafeInteger(count) && count > 1);
const previous = process.env.PASEO_BENCH_FILE_EXPLORER_BASELINE;
if (process.argv.includes("--logical-folder-expansion")) {
  const baseline = previous ? (await import(previous)).indexExplorerTree : undefined;
  const width = String(count - 1).length;
  const folderName = (index: number) => `folder-${String(index).padStart(width, "0")}`;
  const target = folderName(count - 1);
  for (const indexTree of baseline ? [baseline, indexExplorerTree] : [indexExplorerTree]) {
    let reads = 0;
    const entries = new Proxy([], {
      get(array, key, receiver) {
        if (key === "length") return count;
        if (typeof key !== "string" || !/^\d+$/.test(key)) return Reflect.get(array, key, receiver);
        reads++;
        const name = folderName(Number(key));
        return { name, path: name, kind: "directory", size: 0, modifiedAt: "" };
      },
    }) as ExplorerDirectory["entries"];
    const sort = { by: "name", locale: new Intl.Collator().resolvedOptions().locale } as const;
    const directories = new Map<string, ExplorerDirectory>([
      [".", { path: ".", entries, hasHiddenEntries: false, sort }],
      [
        target,
        {
          path: target,
          entries: [
            { name: "child", path: `${target}/child`, kind: "file", size: 0, modifiedAt: "" },
          ],
          hasHiddenEntries: false,
          sort,
        },
      ],
    ]);
    const input = { directories, sortOption: "name", showHiddenFiles: true } as const;
    if (process.argv.includes("--warm-folder-rows")) {
      indexTree({ ...input, expandedPaths: new Set(["."]) });
      reads = 0;
    }
    const started = performance.now();
    const rows = indexTree({ ...input, expandedPaths: new Set([".", target]) });
    const elapsedMs = performance.now() - started;
    const expansionReads = reads;
    assert.equal(rows.length, count + 1);
    assert.equal(rows.at(count).entry.path, `${target}/child`);
    if (indexTree !== baseline) assert(expansionReads < 40);
    console.log(
      JSON.stringify({ count, baseline: indexTree === baseline, expansionReads, elapsedMs }),
    );
  }
  process.exit(0);
}

if (process.argv.includes("--logical-scoped-reveal")) {
  const baseline = previous ? (await import(previous)).indexExplorerTree : undefined;
  for (const indexTree of baseline ? [baseline, indexExplorerTree] : [indexExplorerTree]) {
    const entry = (path: string, kind: "directory" | "file") => ({
      name: path.slice(path.lastIndexOf("/") + 1),
      path,
      kind,
      size: 0,
      modifiedAt: "",
    });
    let reads = 0;
    const entries = new Proxy([], {
      get(array, key, receiver) {
        if (key === "length") return count;
        if (typeof key !== "string" || !/^\d+$/.test(key)) return Reflect.get(array, key, receiver);
        reads++;
        return entry(`large/file-${key}`, "file");
      },
    }) as ExplorerDirectory["entries"];
    const sort = { by: "size" } as const;
    const directories = new Map<string, ExplorerDirectory>([
      [
        ".",
        { path: ".", entries: [entry("large", "directory"), entry("target", "directory")], sort },
      ],
      ["large", { path: "large", entries, hasHiddenEntries: false, sort }],
      ["target", { path: "target", entries: [entry("target/file", "file")], sort }],
    ]);
    const rows = indexTree({
      directories,
      expandedPaths: new Set([".", "large", "target"]),
      sortOption: "size",
      showHiddenFiles: true,
    });
    const started = performance.now();
    reads = 0;
    assert.equal(rows.indexOfPath("target/file"), count + 2);
    const elapsedMs = performance.now() - started;
    if (indexTree !== baseline) assert.equal(reads, 0);
    console.log(
      JSON.stringify({ count, baseline: indexTree === baseline, unrelatedReads: reads, elapsedMs }),
    );
  }
  process.exit(0);
}

if (process.argv.includes("--logical-visible")) {
  let reads = 0;
  const width = String(count - 1).length;
  const fileName = (index: string | number) => `file-${String(index).padStart(width, "0")}`;
  const entries = new Proxy([], {
    get(_target, key) {
      if (key === "length") return count;
      assert(
        typeof key === "string" && /^\d+$/.test(key),
        `Unexpected array access: ${String(key)}`,
      );
      reads++;
      const name = fileName(key);
      return { name, path: name, kind: "file", size: 0, modifiedAt: "" };
    },
  }) as ExplorerDirectory["entries"];
  const started = performance.now();
  const rows = indexExplorerTree({
    directories: new Map([
      [
        ".",
        {
          path: ".",
          entries,
          hasHiddenEntries: false,
          sort: { by: "name", locale: new Intl.Collator().resolvedOptions().locale },
        },
      ],
    ]),
    expandedPaths: new Set(["."]),
    sortOption: "name",
    showHiddenFiles: false,
  });
  const constructionMs = performance.now() - started;
  assert.equal(reads, 0);
  assert.equal(rows.length, count);
  assert.equal(rows.at(0).entry.path, fileName(0));
  assert.equal(rows.at(count - 1).entry.path, fileName(count - 1));
  assert.equal(reads, 2);
  reads = 0;
  const lookupStarted = performance.now();
  assert.equal(rows.indexOfPath(fileName(count - 1)), count - 1);
  const lookupMs = performance.now() - lookupStarted;
  assert(reads <= 60);
  const lookupReads = reads;
  reads = 0;
  assert(
    await revealExplorerEntry({
      entryPath: fileName(count - 1),
      requestDirectoryListing: async () => ({
        path: ".",
        entries,
        sort: { by: "name", locale: new Intl.Collator().resolvedOptions().locale },
      }),
      expandPaths: (paths) => assert.deepEqual(paths, ["."]),
      showHiddenFiles: () => {},
    }),
  );
  assert(reads <= 60);
  console.log(JSON.stringify({ count, constructionMs, lookupMs, lookupReads, revealReads: reads }));
  process.exit(0);
}
if (process.argv.includes("--reveal-cached")) {
  const variants: [string, typeof revealExplorerEntry][] = previous
    ? [
        ["baseline", (await import(previous)).revealExplorerEntry],
        ["candidate", revealExplorerEntry],
      ]
    : [["candidate", revealExplorerEntry]];
  const paths = Array.from({ length: count }, (_, index) =>
    index === 0 ? "." : Array(index).fill("folder").join("/"),
  );
  const file = `${paths.at(-1)}/file`;
  const cached = new Map(
    paths.map((path, index) => {
      const child = paths[index + 1] ?? file;
      return [
        path,
        {
          path,
          entries: [
            {
              name: child.split("/").at(-1)!,
              path: child,
              kind: index < count - 1 ? ("directory" as const) : ("file" as const),
              size: 0,
              modifiedAt: "",
            },
          ],
        },
      ];
    }),
  );
  for (const [variant, reveal] of variants) {
    let requests = 0;
    const started = performance.now();
    const found = await reveal({
      entryPath: file,
      getCachedDirectory: (path) => cached.get(path),
      requestDirectoryListing: async (path) => {
        requests++;
        await setTimeout(10);
        return cached.get(path) ?? null;
      },
      expandPaths: (expanded) => assert.deepEqual(expanded, paths),
      showHiddenFiles: () => {},
    });
    const elapsedMs = performance.now() - started;
    assert(found);
    assert.equal(requests, variant === "candidate" ? 1 : count);
    console.log(JSON.stringify({ variant, count, requests, elapsedMs }));
  }
  process.exit(0);
}
if (process.argv.includes("--restore")) {
  type Entries = Parameters<typeof restoreExpandedDirectories>[0]["rootDirectory"]["entries"];
  const variants: [string, typeof restoreExpandedDirectories][] = previous
    ? [
        ["baseline", (await import(previous)).restoreExpandedDirectories],
        ["candidate", restoreExpandedDirectories],
      ]
    : [["candidate", restoreExpandedDirectories]];
  if (process.argv.includes("--last-name-ordered")) {
    const width = String(count - 1).length;
    const nameAt = (index: number) => `folder-${String(index).padStart(width, "0")}`;
    const target = nameAt(count - 1);
    const expected = [".", target];
    const sort = { by: "name", locale: new Intl.Collator().resolvedOptions().locale } as const;
    for (const [variant, restore] of variants) {
      let reads = 0;
      const entries = new Proxy([], {
        get(array, key, receiver) {
          if (key === "length") return count;
          if (typeof key !== "string" || !/^\d+$/.test(key))
            return Reflect.get(array, key, receiver);
          reads++;
          const name = nameAt(Number(key));
          return { name, path: name, kind: "directory", size: 0, modifiedAt: "" };
        },
      }) as Entries;
      const started = performance.now();
      const result = await restore({
        rootDirectory: { path: ".", entries, sort },
        persistedExpandedPaths: new Set(expected),
        showHiddenFiles: true,
        requestDirectoryListing: async (path) => ({ path, entries: [] }),
      });
      const elapsedMs = performance.now() - started;
      assert.deepEqual(result, expected);
      if (variant === "candidate") assert(reads < 40);
      console.log(JSON.stringify({ variant, count, reads, elapsedMs }));
    }
    process.exit(0);
  }
  const file = { name: "file", path: "file", kind: "file", size: 0, modifiedAt: "" } as const;
  const folder = { ...file, name: "src", path: "src", kind: "directory" } as const;
  for (const [variant, restore] of variants) {
    for (const expanded of [false, true]) {
      let reads = 0;
      const entries = {
        *[Symbol.iterator]() {
          reads++;
          yield folder;
          for (let index = 1; index < count; index++) {
            reads++;
            yield file;
          }
        },
      } as unknown as Entries;
      const expected = expanded ? [".", "src"] : ["."];
      const started = performance.now();
      const result = await restore({
        rootDirectory: { path: ".", entries },
        persistedExpandedPaths: new Set(expected),
        showHiddenFiles: true,
        requestDirectoryListing: async (path) => ({ path, entries: [] }),
      });
      const elapsedMs = performance.now() - started;
      assert.deepEqual(result, expected);
      if (variant === "candidate") assert.equal(reads, Number(expanded));
      console.log(JSON.stringify({ variant, count, expanded, reads, elapsedMs }));
    }
  }
  process.exit(0);
}
const entries = Array.from({ length: count }, (_, index) => {
  const value = (index * 65_537) % count;
  return {
    name: `file-${value}`,
    path: `file-${value}`,
    kind: "file" as const,
    size: value,
    modifiedAt: new Date(Date.UTC(2026, 0, 1) + value).toISOString(),
  };
});
const directory = { ...entries[0]!, name: "src", path: "src", kind: "directory" as const };
const directories = new Map<string, ExplorerDirectory>([
  [".", { path: ".", entries: [directory, ...entries] }],
  ["src", { path: "src", entries: [{ ...entries[0]!, path: "src/child" }] }],
]);
if (process.argv.includes("--reveal")) {
  const listRows = entries.map((entry) => ({ type: "entry" as const, row: { entry, depth: 0 } }));
  const rowPath = (row: (typeof listRows)[number]) => row.row.entry.path;
  for (const requestedPath of [null, entries.at(-1)!.path]) {
    for (const eager of [true, false]) {
      const samples = Array.from({ length: 8 }, () => {
        const started = performance.now();
        const rowPaths = eager ? listRows.map(rowPath) : undefined;
        const index =
          requestedPath === null
            ? -1
            : (rowPaths?.indexOf(requestedPath) ??
              listRows.findIndex((row) => rowPath(row) === requestedPath));
        assert.equal(index, requestedPath === null ? -1 : count - 1);
        return performance.now() - started;
      }).sort((left, right) => left - right);
      console.log(
        JSON.stringify({
          count,
          reveal: requestedPath !== null,
          eager,
          medianMs: (samples[3]! + samples[4]!) / 2,
        }),
      );
    }
  }
  process.exit(0);
}
type BuildRows = (input: Parameters<typeof indexExplorerTree>[0]) => {
  length: number;
  at(index: number): ExplorerTreeRow | undefined;
  indexOfPath?(path: string): number;
};
const serverVisible = process.argv.includes("--server-visible");
const switchModified = process.argv.includes("--switch-modified");
const serverSorted = serverVisible || switchModified || process.argv.includes("--server-sorted");
assert(!serverVisible || sortOption === "name", "--server-visible uses the name order fixture");
assert(!switchModified || sortOption === "modified");
const sortedDirectories = serverSorted
  ? new Map(directories).set(".", {
      path: ".",
      entries: [
        directory,
        ...entries.toSorted((left, right) => left.name.localeCompare(right.name)),
      ],
      sort: { by: "name", locale: new Intl.Collator().resolvedOptions().locale },
    })
  : directories;
const baselineModule = previous ? await import(previous) : null;
const visibleDirectories = serverVisible
  ? new Map(sortedDirectories).set(".", { ...sortedDirectories.get(".")!, hasHiddenEntries: false })
  : sortedDirectories;
const variants: [string, BuildRows][] = baselineModule
  ? [
      ["baseline", baselineModule.indexExplorerTree ?? baselineModule.flattenExplorerTree],
      ["candidate", indexExplorerTree],
    ]
  : [["candidate", indexExplorerTree]];

const baselineOnly = process.argv.includes("--baseline-only");
const measureLookup = process.argv.includes("--lookup");
assert(!baselineOnly || previous, "Set PASEO_BENCH_FILE_EXPLORER_BASELINE for --baseline-only");
for (const [variant, flatten] of variants) {
  if (baselineOnly && variant !== "baseline") continue;
  let reference: ExplorerTreeRow | undefined;
  const lookupSamples: number[] = [];
  const samples = Array.from({ length: 7 }, (_, index) => {
    const expanded = index % 2 === 1;
    const started = performance.now();
    const rows = flatten({
      directories:
        variant === "candidate" || (measureLookup && serverVisible)
          ? visibleDirectories
          : serverVisible
            ? sortedDirectories
            : directories,
      expandedPaths: new Set(expanded ? ["src"] : []),
      sortOption,
      showHiddenFiles: false,
    });
    const ms = performance.now() - started;
    assert.equal(rows.length, count + (expanded ? 2 : 1));
    assert.equal(rows.at(0)?.entry, directory);
    if (expanded) assert.equal(rows.at(1)?.entry.path, "src/child");
    if (switchModified) {
      assert.equal(rows.at(expanded ? 2 : 1)?.entry.path, `file-${count - 1}`);
      assert.equal(rows.at(rows.length - 1)?.entry.path, "file-0");
    }
    if (variant === "candidate" && reference) assert.equal(rows.at(0), reference);
    reference = rows.at(0);
    if (measureLookup && rows.indexOfPath) {
      const target = rows.at(rows.length - 1)?.entry.path;
      assert(target);
      const lookupStarted = performance.now();
      const position = rows.indexOfPath(target);
      lookupSamples.push(performance.now() - lookupStarted);
      assert.equal(position, rows.length - 1);
    }
    return ms;
  });
  const sorted = samples.slice(1).sort((left, right) => left - right);
  console.log(
    JSON.stringify({
      variant,
      count,
      sortOption,
      serverSorted,
      firstMs: samples[0],
      medianMs: (sorted[2]! + sorted[3]!) / 2,
      lookupMedianMs: lookupSamples.sort((left, right) => left - right)[3],
      maxRssKiB: process.resourceUsage().maxRSS,
    }),
  );
}
