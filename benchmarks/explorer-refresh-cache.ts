import { indexExplorerTree } from "../paseo/packages/app/src/file-explorer/tree.ts";
import assert from "node:assert/strict";
import { WorkspaceExplorerCache } from "../paseo/packages/app/src/file-explorer/workspace-cache.ts";
import { setTimeout } from "node:timers/promises";
import {
  invalidateExplorerDirectoryListings,
  loadExplorerDirectory,
  reloadExplorerDirectoryBatch,
  updateExplorerWorkspaceEntry,
} from "../paseo/packages/app/src/file-explorer/directory-listings.ts";
import type {
  AgentFileExplorerState,
  ExplorerDirectory,
} from "../paseo/packages/app/src/stores/session-store.ts";

const count = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(count) && count >= 2);
const logical = process.argv.includes("--logical");
const baseline = process.env.PASEO_BENCH_EXPLORER_REFRESH_BASELINE;
assert(!logical || !baseline, "Run the baseline with a real populated cache");
const retained = [".", "docs"];
const root = { path: ".", entries: [] };
const docs = { path: "docs", entries: [] };

class LogicalDirectoryCache extends Map<string, ExplorerDirectory> {
  reads = 0;

  override get size() {
    return count;
  }

  override get(path: string) {
    this.reads++;
    return super.get(path);
  }

  override [Symbol.iterator](): MapIterator<[string, ExplorerDirectory]> {
    throw new Error("Refresh enumerated the logical cache");
  }
}

if (process.argv.includes("--stale-workspace") || process.argv.includes("--changed-workspace")) {
  const changed = process.argv.includes("--changed-workspace");
  assert(!logical || !changed, "Populate real keys when measuring a changed workspace");
  let cache = updateExplorerWorkspaceEntry(new WorkspaceExplorerCache(), "focus", (state) => state);
  const snapshot = cache.get("focus")!;
  const map = new Map([["focus", snapshot]]);
  if (!logical) {
    for (let index = 1; index < count; index++) {
      const key = `workspace-${index}`;
      map.set(key, snapshot);
      cache = cache.with(key, snapshot);
    }
  } else {
    Object.defineProperty(cache, "with", {
      value() {
        throw new Error("The host cache was updated");
      },
    });
  }
  const value = changed ? { ...snapshot, selectedEntryPath: "docs/index.md" } : snapshot;
  for (const baseline of logical ? [false] : [true, false]) {
    const started = performance.now();
    const result = baseline
      ? new Map(map).set("focus", value)
      : updateExplorerWorkspaceEntry(cache, "focus", () => value);
    const elapsedMs = performance.now() - started;
    assert.equal(result.get("focus"), value);
    assert.equal(cache.get("focus"), snapshot);
    assert.equal(map.get("focus"), snapshot);
    if (!logical) assert.equal(result.get(`workspace-${count - 1}`), snapshot);
    if (!baseline) assert.equal(result === cache, !changed);
    console.log(JSON.stringify({ count, baseline, logical, changed, elapsedMs }));
  }
  process.exit(0);
}

if (process.argv.includes("--unchanged-listing")) {
  const entries = Array.from({ length: count }, (_, index) => ({
    name: `file-${index}`,
    path: `file-${index}`,
    kind: "file" as const,
    size: (index * 65_537) % count,
    modifiedAt: "2026-01-01T00:00:00.000Z",
  }));
  const listing = { path: ".", entries, hasHiddenEntries: false, sort: { by: "name" as const } };
  const response = structuredClone(listing);
  const variants: [string, typeof loadExplorerDirectory][] = baseline
    ? [
        ["baseline", (await import(baseline)).loadExplorerDirectory],
        ["candidate", loadExplorerDirectory],
      ]
    : [["candidate", loadExplorerDirectory]];
  for (const [variant, load] of variants) {
    let state = updateExplorerWorkspaceEntry(new WorkspaceExplorerCache(), "focus", (initial) => ({
      ...initial,
      directories: new Map([[".", listing]]),
    })).get("focus")!;
    const build = () =>
      indexExplorerTree({
        directories: state.directories,
        expandedPaths: new Set(["."]),
        sortOption: "size",
        showHiddenFiles: true,
      });
    const before = build().at(0);
    const start = performance.now();
    await load({
      path: ".",
      updateState: (update) => (state = update(state)),
      listDirectory: async () => response,
      fallbackError: "Listing failed",
    });
    const after = build().at(0);
    const elapsedMs = performance.now() - start;
    assert.equal(after.entry.path, before.entry.path);
    assert.equal(after === before, variant === "candidate");
    console.log(JSON.stringify({ variant, count, elapsedMs, reusedRow: after === before }));
  }
  process.exit(0);
}
const directories = logical ? new LogicalDirectoryCache() : new Map<string, ExplorerDirectory>();
directories.set(".", root);
directories.set("docs", docs);
if (!logical) {
  for (let index = 2; index < count; index++) {
    const path = `collapsed-${index}`;
    directories.set(path, { path, entries: [] });
  }
}
const initial: AgentFileExplorerState = {
  listingGeneration: 0,
  directories,
  currentPath: ".",
  history: ["."],
  lastVisitedPath: ".",
  selectedEntryPath: null,
  isLoading: false,
  pendingRequest: null,
  lastError: null,
};
if (process.argv.includes("--staggered")) {
  const variants: [string, typeof reloadExplorerDirectoryBatch][] = baseline
    ? [
        ["baseline", (await import(baseline)).reloadExplorerDirectoryBatch],
        ["candidate", reloadExplorerDirectoryBatch],
      ]
    : [["candidate", reloadExplorerDirectoryBatch]];
  for (const [variant, reload] of variants) {
    const samples: number[] = [];
    for (let run = 0; run < 3; run++) {
      let state = initial;
      let publishedMs: number | undefined;
      const started = performance.now();
      await reload({
        paths: ["docs", "slow"],
        getState: () => state,
        updateState: (update) => {
          state = update(state);
          if (state.directories.get("docs") !== docs) publishedMs ??= performance.now() - started;
          return state;
        },
        listDirectory: async (path) => {
          if (path === "slow") await setTimeout(100);
          return { path, entries: [] };
        },
        fallbackError: "Directory listing failed",
      });
      assert(publishedMs !== undefined);
      assert(state.directories.has("slow"));
      samples.push(publishedMs);
    }
    samples.sort((left, right) => left - right);
    console.log(JSON.stringify({ variant, slowDelayMs: 100, readyFolderMedianMs: samples[1] }));
  }
  process.exit(0);
}
if (process.argv.includes("--batch")) {
  const paths = Array.from(directories.keys()).filter((path) => path !== ".");
  for (const batched of [false, true]) {
    let state = initial;
    let updates = 0;
    const updateState = (update: (previous: AgentFileExplorerState) => AgentFileExplorerState) => {
      updates++;
      state = update(state);
      return state;
    };
    const listDirectory = async (path: string) => ({ path, entries: [] });
    const fallbackError = "Directory listing failed";
    const started = performance.now();
    if (batched) {
      await reloadExplorerDirectoryBatch({
        paths,
        getState: () => state,
        updateState,
        listDirectory,
        fallbackError,
      });
    } else {
      await Promise.all(
        paths.map((path) =>
          loadExplorerDirectory({
            path,
            updateState,
            listDirectory: () => listDirectory(path),
            fallbackError,
            options: { recordHistory: false, setCurrentPath: false },
          }),
        ),
      );
    }
    const elapsedMs = performance.now() - started;
    assert.equal(updates, batched ? 1 : paths.length * 2);
    assert.equal(state.directories.size, count);
    assert(state.directories.get(paths.at(-1)!) !== initial.directories.get(paths.at(-1)!));
    console.log(JSON.stringify({ count, batched, updates, elapsedMs }));
  }
  process.exit(0);
}
const variants: [string, typeof invalidateExplorerDirectoryListings][] = baseline
  ? [
      ["baseline", (await import(baseline)).invalidateExplorerDirectoryListings],
      ["candidate", invalidateExplorerDirectoryListings],
    ]
  : [["candidate", invalidateExplorerDirectoryListings]];
for (const [variant, invalidate] of variants) {
  const samples = Array.from({ length: 5 }, () => {
    let state = initial;
    const started = performance.now();
    invalidate((update) => (state = update(state)), retained);
    const elapsedMs = performance.now() - started;
    assert.equal(state.listingGeneration, 1);
    assert.equal(state.directories.size, 2);
    assert.equal(state.directories.get("."), root);
    assert.equal(state.directories.get("docs"), docs);
    return elapsedMs;
  });
  if (directories instanceof LogicalDirectoryCache) assert.equal(directories.reads, 10);
  samples.sort((left, right) => left - right);
  console.log(JSON.stringify({ variant, count, logical, medianMs: samples[2] }));
}
