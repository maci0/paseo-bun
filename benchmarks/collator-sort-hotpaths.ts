import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import type {
  FileExplorerEntry,
  FileExplorerPageCursor,
} from "../paseo/packages/protocol/src/messages.ts";
import type {
  PluginListing,
  PluginListingIndex,
} from "../paseo/packages/protocol/src/plugin-registry.ts";
import {
  compareMatchScores,
  type MatchScore,
  scoreMatch,
  tokenizeQuery,
} from "../paseo/packages/protocol/src/search/text-match.ts";
import { filterDirectory } from "../paseo/packages/app/src/plugins/gallery/listing.ts";
import { filterAndRankCommandAutocompleteEntries } from "../paseo/packages/app/src/utils/agent-command-autocomplete.ts";
import {
  buildWorkspaceSwitcherCandidates,
  type SwitcherWorkspaceCandidate,
} from "../paseo/packages/app/src/workspace-switcher/internal/candidates.ts";
import {
  resolveDirectoryOrder,
  sortDirectoryEntries,
} from "../paseo/packages/server/src/server/file-explorer/service.ts";

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function median(values: readonly number[]): number {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

async function runPairedAsync<T>(
  name: string,
  rounds: number,
  baselineFn: () => Promise<T> | T,
  optimizedFn: () => Promise<T> | T,
): Promise<{ name: string; baselineMs: number; optimizedMs: number; speedup: number }> {
  // Correctness check first
  const expected = await baselineFn();
  const actual = await optimizedFn();
  assert.deepEqual(actual, expected, `${name}: optimized output must equal baseline`);

  // Warmup
  for (let i = 0; i < 3; i += 1) {
    await baselineFn();
    await optimizedFn();
  }

  const baselineSamples: number[] = [];
  const optimizedSamples: number[] = [];

  for (let round = 0; round < rounds; round += 1) {
    const baselineFirst = round % 2 === 0;
    if (baselineFirst) {
      const t0 = performance.now();
      await baselineFn();
      baselineSamples.push(performance.now() - t0);

      const t1 = performance.now();
      await optimizedFn();
      optimizedSamples.push(performance.now() - t1);
    } else {
      const t1 = performance.now();
      await optimizedFn();
      optimizedSamples.push(performance.now() - t1);

      const t0 = performance.now();
      await baselineFn();
      baselineSamples.push(performance.now() - t0);
    }
  }

  const baselineMs = median(baselineSamples);
  const optimizedMs = median(optimizedSamples);
  const speedup = baselineMs / optimizedMs;
  return { name, baselineMs, optimizedMs, speedup };
}

// ---------------------------------------------------------------------------
// 1. file-explorer directory sorting (2,000 realistic mixed-case filenames)
// ---------------------------------------------------------------------------

function makeDirectoryEntries(count: number): FileExplorerEntry[] {
  const rng = mulberry32(42);
  const prefixes = [
    "README",
    "Makefile",
    "App",
    "Service",
    "Controller",
    "Component",
    "useHook",
    "index",
    "utils",
    "Schema",
    "Config",
    "Worker",
    "TestHelper",
    "Changelog",
    "License",
    "Dockerfile",
  ];
  const extensions = [".ts", ".tsx", ".json", ".md", ".css", ".test.ts", ".d.ts", ""];
  const entries: FileExplorerEntry[] = [];
  const baseTs = Date.UTC(2026, 0, 1, 0, 0, 0);

  for (let i = 0; i < count; i += 1) {
    const isDir = i % 10 === 0;
    const prefix = prefixes[Math.floor(rng() * prefixes.length)]!;
    const sep = i % 3 === 0 ? "_" : i % 3 === 1 ? "-" : "";
    const num = String(Math.floor(rng() * 9999)).padStart(4, "0");
    const ext = isDir ? "" : extensions[Math.floor(rng() * extensions.length)]!;
    const name = `${prefix}${sep}${num}${ext}`;
    // Group some timestamps to exercise tiebreakers
    const modifiedAt = new Date(baseTs + Math.floor(rng() * 200) * 60_000).toISOString();
    entries.push({
      name,
      path: name,
      kind: isDir ? "directory" : "file",
      size: isDir ? 0 : Math.floor(rng() * 50) * 1024,
      modifiedAt,
    });
  }
  return entries;
}

// ---------------------------------------------------------------------------
// 2. gallery/listing sorting (500 plugins)
// ---------------------------------------------------------------------------

function makePluginListings(count: number): PluginListing[] {
  const rng = mulberry32(1337);
  const adjectives = [
    "Fast",
    "Smart",
    "Turbo",
    "Auto",
    "Pro",
    "Super",
    "Minimal",
    "Cloud",
    "Local",
    "Git",
    "Code",
    "Test",
  ];
  const nouns = [
    "Runner",
    "Linter",
    "Viewer",
    "Explorer",
    "Helper",
    "Bridge",
    "Sync",
    "Theme",
    "Agent",
    "Tools",
  ];
  const baseTs = Date.UTC(2025, 0, 1, 0, 0, 0);
  const plugins: PluginListing[] = [];

  for (let i = 0; i < count; i += 1) {
    const adj = adjectives[Math.floor(rng() * adjectives.length)]!;
    const noun = nouns[Math.floor(rng() * nouns.length)]!;
    const id = `acme/plugin-${String(i).padStart(4, "0")}`;
    const updatedAt = new Date(baseTs + Math.floor(rng() * 500_000) * 60_000).toISOString();
    plugins.push({
      id,
      name: `${adj} ${noun} ${String(Math.floor(rng() * 1000)).padStart(3, "0")}`,
      description: `Description for ${id}`,
      categories: [i % 2 === 0 ? "git" : "productivity"],
      author: { github: "acme", name: "Acme" },
      repository: { url: `https://github.com/${id}` },
      artifact: { package: `@acme/plugin-${i}`, version: "1.0.0" },
      media: [],
      submittedAt: "2025-01-01T00:00:00.000Z",
      reviewedAt: "2025-01-02T00:00:00.000Z",
      updatedAt,
      publishedAt: updatedAt,
      installs: Math.floor(rng() * 50_000),
    });
  }
  return plugins;
}

// ---------------------------------------------------------------------------
// 3. agent-command-autocomplete sorting (1,000 items)
// ---------------------------------------------------------------------------

interface BenchCommandEntry {
  source: "provider" | "plugin" | "client";
  command: {
    name: string;
    aliases?: readonly string[];
    kind?: string;
  };
}

function makeCommandEntries(count: number): BenchCommandEntry[] {
  const rng = mulberry32(9001);
  const verbs = ["run", "review", "refactor", "reset", "reload", "report", "resolve", "release"];
  const domains = [
    "Build",
    "Tests",
    "Lint",
    "Deploy",
    "Server",
    "Client",
    "Schema",
    "Cache",
    "Docs",
    "Diff",
  ];
  const entries: BenchCommandEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    const verb = verbs[i % verbs.length]!;
    const domain = domains[Math.floor(rng() * domains.length)]!;
    const suffix = String(Math.floor(rng() * 10_000)).padStart(4, "0");
    entries.push({
      source: i % 3 === 0 ? "provider" : i % 3 === 1 ? "plugin" : "client",
      command: {
        name: `${verb}-${domain}-${suffix}`,
      },
    });
  }
  return entries;
}

const EMPTY_MATCH_OPTIONS = {};

function baselineBestTokenScore(
  token: string,
  name: string,
  aliases: readonly string[] | undefined,
): MatchScore | null {
  let best = scoreMatch(token, name, EMPTY_MATCH_OPTIONS);
  if (best?.tier === 0) return best;
  if (aliases) {
    for (let i = 0; i < aliases.length; i += 1) {
      const score = scoreMatch(token, aliases[i]!, EMPTY_MATCH_OPTIONS);
      if (!score) continue;
      if (score.tier === 0) return score;
      if (!best || compareMatchScores(score, best) < 0) best = score;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// 4. workspace-switcher candidates sorting (1,000 items)
// ---------------------------------------------------------------------------

function makeWorkspaceCandidates(count: number): SwitcherWorkspaceCandidate[] {
  const rng = mulberry32(2026);
  const prefixes = ["Frontend", "Backend", "Infra", "Mobile", "Design", "Core", "Api", "Docs"];
  const baseTs = Date.UTC(2026, 5, 1, 0, 0, 0);
  const candidates: SwitcherWorkspaceCandidate[] = [];
  for (let i = 0; i < count; i += 1) {
    const prefix = prefixes[Math.floor(rng() * prefixes.length)]!;
    const num = String(Math.floor(rng() * 10_000)).padStart(4, "0");
    // Bucket timestamps into 10 groups + null so title tiebreaker runs heavily
    const bucket = i % 11;
    candidates.push({
      serverId: "srv-1",
      workspaceId: `ws-${i}`,
      workspaceKey: `srv-1:ws-${i}`,
      name: `${prefix}-${num}`,
      title: `${prefix} Workspace ${num}`,
      projectViewKey: "proj-1",
      projectName: "Project",
      projectId: "proj-1",
      repoRoot: "/repo",
      currentBranch: "main",
      prHint: null,
      changeRequestNumber: null,
      activityAt: bucket === 0 ? null : new Date(baseTs + bucket * 60_000),
      background: false,
      archivingAt: null,
    });
  }
  return candidates;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const CACHED_COLLATOR = new Intl.Collator();

function collatorCompareByDefaultName(
  left: FileExplorerPageCursor,
  right: FileExplorerPageCursor,
): number {
  if (left.kind !== right.kind) return left.kind === "directory" ? -1 : 1;
  if (left.name !== right.name) {
    const nameOrder = CACHED_COLLATOR.compare(left.name, right.name);
    if (nameOrder !== 0) return nameOrder;
  }
  if (left.modifiedAt !== right.modifiedAt) {
    if (left.modifiedAt.length !== 24 || right.modifiedAt.length !== 24) {
      return Date.parse(right.modifiedAt) - Date.parse(left.modifiedAt);
    }
    return left.modifiedAt < right.modifiedAt ? 1 : -1;
  }
  return 0;
}

function collatorCompareByModified(
  left: FileExplorerPageCursor,
  right: FileExplorerPageCursor,
): number {
  if (left.kind !== right.kind) return left.kind === "directory" ? -1 : 1;
  if (left.modifiedAt !== right.modifiedAt) {
    if (left.modifiedAt.length !== 24 || right.modifiedAt.length !== 24) {
      return Date.parse(right.modifiedAt) - Date.parse(left.modifiedAt);
    }
    return left.modifiedAt < right.modifiedAt ? 1 : -1;
  }
  return left.name === right.name ? 0 : CACHED_COLLATOR.compare(left.name, right.name);
}

function collatorFilterAndRankCommands(
  entries: readonly BenchCommandEntry[],
  query: string,
): BenchCommandEntry[] {
  const tokens = tokenizeQuery(query.trim());
  const token = tokens[0]!;
  const scored: Array<{ entry: BenchCommandEntry; tier: number; offset: number; spread: number }> =
    [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const score = baselineBestTokenScore(token, entry.command.name, entry.command.aliases);
    if (score) {
      scored.push({
        entry,
        tier: score.tier,
        offset: score.offset,
        spread: score.spread ?? token.length,
      });
    }
  }
  scored.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.offset !== b.offset) return a.offset - b.offset;
    if (a.spread !== b.spread) return a.spread - b.spread;
    return CACHED_COLLATOR.compare(a.entry.command.name, b.entry.command.name);
  });
  return scored.map((item) => item.entry);
}

function collatorBuildWorkspaceSwitcherCandidates(
  availableWorkspaces: readonly SwitcherWorkspaceCandidate[],
  limit: number,
): SwitcherWorkspaceCandidate[] {
  const eligible = availableWorkspaces.filter((w) => !w.background && w.archivingAt === null);
  return eligible
    .slice()
    .sort((left, right) => {
      const leftTime = left.activityAt?.getTime() ?? -1;
      const rightTime = right.activityAt?.getTime() ?? -1;
      if (leftTime !== rightTime) return rightTime - leftTime;
      return CACHED_COLLATOR.compare(left.title, right.title);
    })
    .slice(0, limit);
}

async function main() {
  const rounds = 15;
  const results = [];

  // 1a. file-explorer name sort (2,000 mixed-case filenames): Collator.compare vs kept zero-arg localeCompare
  const dirEntries = makeDirectoryEntries(2_000);
  const nameOrder = resolveDirectoryOrder({ by: "name" });
  results.push(
    await runPairedAsync(
      "file-explorer sortDirectoryEntries (by:name, 2000 mixed-case) [Collator.compare vs kept localeCompare]",
      rounds,
      () => sortDirectoryEntries(dirEntries.slice(), collatorCompareByDefaultName),
      () => sortDirectoryEntries(dirEntries.slice(), nameOrder.compare),
    ),
  );

  // 1b. file-explorer modified sort with ties (2,000 mixed-case filenames)
  const modifiedOrder = resolveDirectoryOrder({ by: "modified" });
  results.push(
    await runPairedAsync(
      "file-explorer sortDirectoryEntries (by:modified, 2000 mixed-case) [Collator.compare vs kept localeCompare]",
      rounds,
      () => sortDirectoryEntries(dirEntries.slice(), collatorCompareByModified),
      () => sortDirectoryEntries(dirEntries.slice(), modifiedOrder.compare),
    ),
  );

  // 2a. gallery/listing recent sort (500 plugins): uncached localeCompare vs optimized ISO < / >
  const plugins = makePluginListings(500);
  const makeIndex = (): PluginListingIndex => ({
    schemaVersion: 1,
    generatedAt: "2026-01-01T00:00:00.000Z",
    featured: [],
    categories: [],
    plugins: plugins.slice(),
  });
  results.push(
    await runPairedAsync(
      "gallery/listing filterDirectory (sort:recent, 500 plugins) [localeCompare vs optimized ISO </>]",
      rounds,
      () => plugins.slice().sort((l, r) => r.updatedAt.localeCompare(l.updatedAt)),
      () => filterDirectory(makeIndex(), { query: "", category: "all", sort: "recent" }, "en"),
    ),
  );

  // 2b. gallery/listing name sort (500 plugins): Collator.compare vs kept zero-arg localeCompare
  results.push(
    await runPairedAsync(
      "gallery/listing filterDirectory (sort:name, 500 plugins) [Collator.compare vs kept localeCompare]",
      rounds,
      () => plugins.slice().sort((l, r) => CACHED_COLLATOR.compare(l.name, r.name)),
      () => filterDirectory(makeIndex(), { query: "", category: "all", sort: "name" }, "en"),
    ),
  );

  // 3. agent-command-autocomplete (1,000 items, query="r"): Collator.compare vs kept zero-arg localeCompare
  const commands = makeCommandEntries(1_000);
  results.push(
    await runPairedAsync(
      "agent-command-autocomplete filterAndRank (1000 items) [Collator.compare vs kept localeCompare]",
      rounds,
      () => collatorFilterAndRankCommands(commands, "r"),
      () => filterAndRankCommandAutocompleteEntries(commands, "r"),
    ),
  );

  // 4. workspace-switcher candidates (1,000 items, limit:1000): Collator.compare vs kept zero-arg localeCompare
  const candidates = makeWorkspaceCandidates(1_000);
  results.push(
    await runPairedAsync(
      "workspace-switcher buildCandidates (1000 items, limit:1000) [Collator.compare vs kept localeCompare]",
      rounds,
      () => collatorBuildWorkspaceSwitcherCandidates(candidates, 1_000),
      () =>
        buildWorkspaceSwitcherCandidates({
          availableWorkspaces: candidates,
          currentWorkspace: null,
          mru: [],
          limit: 1_000,
        }),
    ),
  );

  console.log("\n=== Collator Sort Hotpaths Benchmark (median of 15 paired rounds) ===");
  for (const r of results) {
    console.log(
      `${r.name}\n  ref: ${r.baselineMs.toFixed(3)} ms | prod: ${r.optimizedMs.toFixed(3)} ms | prod speedup: ${r.speedup.toFixed(2)}x`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
