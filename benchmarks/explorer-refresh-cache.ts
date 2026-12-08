import assert from "node:assert/strict";
import { invalidateExplorerDirectoryListings } from "../paseo/packages/app/src/file-explorer/directory-listings.ts";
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
