import assert from "node:assert/strict";
import {
  pluginAuthorCount,
  selectRelatedPlugins,
} from "../paseo/packages/protocol/src/plugin-registry";

type BenchPlugin = {
  id: string;
  categories: readonly string[];
  installs: number;
};

function baselinePluginAuthorCount(plugins: readonly Pick<BenchPlugin, "id">[], owner: string) {
  let count = 0;
  for (const candidate of plugins) {
    if (candidate.id.split("/")[0] === owner) count += 1;
  }
  return Math.max(count, 1);
}

function baselineSelectRelatedPlugins<
  T extends { id: string; categories: readonly string[]; installs?: number },
>(plugins: readonly T[], current: T, limit = 6, installsById?: Record<string, number>): T[] {
  const currentCategories = new Set(current.categories);
  const currentOwner = current.id.split("/")[0];
  const scored = plugins
    .filter((candidate) => candidate.id !== current.id)
    .map((candidate, index) => {
      let sharedCategories = 0;
      for (const category of candidate.categories) {
        if (currentCategories.has(category)) sharedCategories += 1;
      }
      const sameOwner = candidate.id.split("/")[0] === currentOwner ? 1 : 0;
      const installs = installsById?.[candidate.id] ?? candidate.installs ?? 0;
      return {
        candidate,
        index,
        relevance: sharedCategories * 4 + sameOwner * 2,
        installs,
      };
    });
  scored.sort(
    (left, right) =>
      right.relevance - left.relevance ||
      right.installs - left.installs ||
      left.index - right.index,
  );
  return scored.slice(0, limit).map(({ candidate }) => candidate);
}

const OWNERS = [
  "acme",
  "acme-labs",
  "alice",
  "alice-dev",
  "bob",
  "carol",
  "dave",
  "eve",
  "paseo",
  "paseo-contrib",
  "zen",
  "nova",
  "orbit",
  "pulse",
  "spark",
  "forge",
];

const CATEGORIES = [
  "git",
  "themes",
  "sidebar",
  "ai",
  "terminal",
  "search",
  "notes",
  "lint",
  "testing",
  "docker",
  "cloud",
  "docs",
  "icons",
  "keymaps",
  "debug",
  "metrics",
];

function buildDataset(size: number) {
  const plugins: BenchPlugin[] = [];
  const installsById: Record<string, number> = {};
  for (let i = 0; i < size; i += 1) {
    const owner = OWNERS[i % OWNERS.length];
    const id = `${owner}/plugin-${i}`;
    const catCount = (i % 3) + 1;
    const categories: string[] = [];
    for (let j = 0; j < catCount; j += 1) {
      categories.push(CATEGORIES[(i * 7 + j * 5) % CATEGORIES.length]);
    }
    const installs = (i * 8191) % 100_000;
    plugins.push({ id, categories, installs });
    if (i % 4 === 0) {
      installsById[id] = (i * 4099) % 120_000;
    }
  }
  return { plugins, installsById };
}

function formatRatio(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "∞x";
  return `${(beforeMs / afterMs).toFixed(1)}x`;
}

for (const { size, relatedRepeats, authorRepeats } of [
  { size: 100_000, relatedRepeats: 10, authorRepeats: 20 },
  { size: 1_000_000, relatedRepeats: 3, authorRepeats: 5 },
]) {
  const { plugins, installsById } = buildDataset(size);
  const current = plugins[Math.floor(size / 2)];
  const owner = "acme";

  console.log(`\n=== Size: ${size.toLocaleString()} plugins ===`);

  // Equivalence checks before timing
  const baselineRelated = baselineSelectRelatedPlugins(plugins, current, 6);
  const optimizedRelated = selectRelatedPlugins(plugins, current, 6);
  assert.deepEqual(optimizedRelated, baselineRelated);

  const baselineRelatedMap = baselineSelectRelatedPlugins(plugins, current, 6, installsById);
  const optimizedRelatedMap = selectRelatedPlugins(plugins, current, 6, installsById);
  assert.deepEqual(optimizedRelatedMap, baselineRelatedMap);

  const baselineCount = baselinePluginAuthorCount(plugins, owner);
  const optimizedCount = pluginAuthorCount(plugins, owner);
  assert.equal(optimizedCount, baselineCount);

  // 1. selectRelatedPlugins (inline installs)
  let start = performance.now();
  for (let r = 0; r < relatedRepeats; r += 1) {
    const res = baselineSelectRelatedPlugins(plugins, plugins[(r * 997) % size], 6);
    assert.equal(res.length, 6);
  }
  const relBaselineMs = performance.now() - start;

  start = performance.now();
  for (let r = 0; r < relatedRepeats; r += 1) {
    const res = selectRelatedPlugins(plugins, plugins[(r * 997) % size], 6);
    assert.equal(res.length, 6);
  }
  const relOptimizedMs = performance.now() - start;
  console.log(
    `selectRelatedPlugins (${relatedRepeats}x, limit=6): baseline ${relBaselineMs.toFixed(2)} ms, optimized ${relOptimizedMs.toFixed(2)} ms (${formatRatio(relBaselineMs, relOptimizedMs)})`,
  );

  // 2. selectRelatedPlugins (with installsById)
  start = performance.now();
  for (let r = 0; r < relatedRepeats; r += 1) {
    const res = baselineSelectRelatedPlugins(plugins, plugins[(r * 997) % size], 6, installsById);
    assert.equal(res.length, 6);
  }
  const relMapBaselineMs = performance.now() - start;

  start = performance.now();
  for (let r = 0; r < relatedRepeats; r += 1) {
    const res = selectRelatedPlugins(plugins, plugins[(r * 997) % size], 6, installsById);
    assert.equal(res.length, 6);
  }
  const relMapOptimizedMs = performance.now() - start;
  console.log(
    `selectRelatedPlugins + installsById (${relatedRepeats}x, limit=6): baseline ${relMapBaselineMs.toFixed(2)} ms, optimized ${relMapOptimizedMs.toFixed(2)} ms (${formatRatio(relMapBaselineMs, relMapOptimizedMs)})`,
  );

  // 3. pluginAuthorCount
  start = performance.now();
  for (let r = 0; r < authorRepeats; r += 1) {
    const c = baselinePluginAuthorCount(plugins, OWNERS[r % OWNERS.length]);
    assert(c >= 1);
  }
  const authorBaselineMs = performance.now() - start;

  start = performance.now();
  for (let r = 0; r < authorRepeats; r += 1) {
    const c = pluginAuthorCount(plugins, OWNERS[r % OWNERS.length]);
    assert(c >= 1);
  }
  const authorOptimizedMs = performance.now() - start;
  console.log(
    `pluginAuthorCount (${authorRepeats}x): baseline ${authorBaselineMs.toFixed(2)} ms, optimized ${authorOptimizedMs.toFixed(2)} ms (${formatRatio(authorBaselineMs, authorOptimizedMs)})`,
  );
}
