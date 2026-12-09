import assert from "node:assert/strict";
import type { PluginListItem } from "../paseo/packages/protocol/src/messages";
import type { PluginListingIndex } from "../paseo/packages/protocol/src/plugin-registry";
import {
  ALL_CATEGORIES,
  categoryLabel,
  createDirectorySearchPreparation,
  createInstalledSearchPreparation,
  filterDirectory,
  filterInstalledPlugins,
  installedPluginsById,
  listingAuthor,
  listingText,
} from "../paseo/packages/app/src/plugins/gallery/listing";

function buildDirectory(size: number, categoryCount: number): PluginListingIndex {
  const categories = Array.from({ length: categoryCount }, (_, index) => ({
    slug: `cat-${index}`,
    label: `Category ${index}`,
  }));
  const plugins = Array.from({ length: size }, (_, index) => ({
    id: `bench/plugin-${index}`,
    name: `Plugin ${index}`,
    description: `Workflow ${index % 4}`,
    categories: [`cat-${index % categoryCount}`],
    author: { github: "bench" },
    installs: (index * 8191) % size,
    updatedAt: `2026-01-${String((index % 28) + 1).padStart(2, "0")}T00:00:00Z`,
  })) as PluginListingIndex["plugins"];
  return {
    schemaVersion: 1,
    registry: { name: "Bench", url: "https://plugins.paseo.sh" },
    categories,
    plugins,
    featured: [],
    generatedAt: "2026-01-01T00:00:00Z",
  };
}

function buildInstalled(size: number): PluginListItem[] {
  return Array.from({ length: size }, (_, index) => ({
    id: `bench/installed-${index}`,
    name: `Installed Plugin ${index}`,
    description: `Automation helper ${index % 4}`,
    path: `/plugins/installed-${index}`,
    enabled: index % 2 === 0,
    status: "running",
  }));
}

function formatRatio(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "∞x";
  return `${(beforeMs / afterMs).toFixed(1)}x`;
}

for (const size of [10_000, 100_000]) {
  const categoryCount = 20;
  const directory = buildDirectory(size, categoryCount);
  const installed = buildInstalled(size);
  const repeats = size === 10_000 ? 200 : 50;

  console.log(`\n=== Size: ${size.toLocaleString()} (${repeats} repeats) ===`);

  // 1. Warm category selection (filterDirectory with category !== ALL_CATEGORIES)
  const orderedAll = filterDirectory(
    directory,
    { query: "", category: ALL_CATEGORIES, sort: "popular" },
    "en",
  );
  // Warm category buckets once
  filterDirectory(directory, { query: "", category: "cat-0", sort: "popular" }, "en");

  const baselineCategory = (category: string) =>
    orderedAll.filter((listing) => listing.categories.includes(category));
  const optimizedCategory = (category: string) =>
    filterDirectory(directory, { query: "", category, sort: "popular" }, "en");

  for (const cat of ["cat-0", "cat-19", "missing"]) {
    assert.deepEqual(optimizedCategory(cat), baselineCategory(cat));
  }

  let start = performance.now();
  for (let i = 0; i < repeats; i++) {
    assert.equal(baselineCategory(`cat-${i % categoryCount}`).length, size / categoryCount);
  }
  const catBaselineMs = performance.now() - start;

  start = performance.now();
  for (let i = 0; i < repeats; i++) {
    assert.equal(optimizedCategory(`cat-${i % categoryCount}`).length, size / categoryCount);
  }
  const catOptimizedMs = performance.now() - start;
  console.log(
    `category filter (warm): baseline ${catBaselineMs.toFixed(3)} ms, optimized ${catOptimizedMs.toFixed(3)} ms (${formatRatio(catBaselineMs, catOptimizedMs)})`,
  );

  // 2. Category + query search (warm prepared search text)
  const prepareDir = createDirectorySearchPreparation(directory, "popular", "en");
  assert(prepareDir);
  while (!prepareDir()) {
    // complete preparation
  }

  const baselineCatQuery = (category: string, query: string) =>
    orderedAll.filter((listing) => {
      if (!listing.categories.includes(category)) return false;
      const { name, description } = listingText(listing, "en");
      return [name, description, listing.id, listingAuthor(listing)]
        .join("\n")
        .toLowerCase()
        .includes(query);
    });
  const optimizedCatQuery = (category: string, query: string) =>
    filterDirectory(directory, { query, category, sort: "popular" }, "en");

  assert.deepEqual(optimizedCatQuery("cat-3", "workflow 3"), baselineCatQuery("cat-3", "workflow 3"));

  start = performance.now();
  for (let i = 0; i < repeats; i++) {
    const cat = `cat-${i % categoryCount}`;
    const q = `workflow ${i % 4}`;
    assert(baselineCatQuery(cat, q).length > 0);
  }
  const catQueryBaselineMs = performance.now() - start;

  start = performance.now();
  for (let i = 0; i < repeats; i++) {
    const cat = `cat-${i % categoryCount}`;
    const q = `workflow ${i % 4}`;
    assert(optimizedCatQuery(cat, q).length > 0);
  }
  const catQueryOptimizedMs = performance.now() - start;
  console.log(
    `category + query (warm): baseline ${catQueryBaselineMs.toFixed(3)} ms, optimized ${catQueryOptimizedMs.toFixed(3)} ms (${formatRatio(catQueryBaselineMs, catQueryOptimizedMs)})`,
  );

  // 3. categoryLabel lookup (linear find vs Map)
  const labelRepeats = 200_000;
  const baselineLabel = (slug: string) =>
    directory.categories.find((entry) => entry.slug === slug)?.label ?? slug;
  const optimizedLabel = (slug: string) => categoryLabel(directory, slug);

  for (const slug of ["cat-0", "cat-19", "missing"]) {
    assert.equal(optimizedLabel(slug), baselineLabel(slug));
  }

  start = performance.now();
  for (let i = 0; i < labelRepeats; i++) {
    baselineLabel(i % 2 === 0 ? "cat-19" : "missing");
  }
  const labelBaselineMs = performance.now() - start;

  start = performance.now();
  for (let i = 0; i < labelRepeats; i++) {
    optimizedLabel(i % 2 === 0 ? "cat-19" : "missing");
  }
  const labelOptimizedMs = performance.now() - start;
  console.log(
    `categoryLabel (${labelRepeats.toLocaleString()}x): baseline ${labelBaselineMs.toFixed(3)} ms, optimized ${labelOptimizedMs.toFixed(3)} ms (${formatRatio(labelBaselineMs, labelOptimizedMs)})`,
  );

  // 4. InstalledTab search (filterInstalledPlugins with prepared cache)
  const prepareInstalled = createInstalledSearchPreparation(installed);
  assert(prepareInstalled);
  while (!prepareInstalled()) {
    // complete preparation
  }

  const baselineInstalledSearch = (query: string) =>
    installed.filter((plugin) =>
      [plugin.id, plugin.name ?? "", plugin.description ?? ""]
        .join("\n")
        .toLowerCase()
        .includes(query),
    );
  const optimizedInstalledSearch = (query: string) => filterInstalledPlugins(installed, query);

  for (const q of ["helper 2", `installed-${size - 1}`, "missing"]) {
    assert.deepEqual(optimizedInstalledSearch(q), baselineInstalledSearch(q));
  }

  start = performance.now();
  for (let i = 0; i < repeats; i++) {
    const q = `helper ${i % 4}`;
    assert.equal(baselineInstalledSearch(q).length, size / 4);
  }
  const instSearchBaselineMs = performance.now() - start;

  start = performance.now();
  for (let i = 0; i < repeats; i++) {
    const q = `helper ${i % 4}`;
    assert.equal(optimizedInstalledSearch(q).length, size / 4);
  }
  const instSearchOptimizedMs = performance.now() - start;
  console.log(
    `installed search (warm): baseline ${instSearchBaselineMs.toFixed(3)} ms, optimized ${instSearchOptimizedMs.toFixed(3)} ms (${formatRatio(instSearchBaselineMs, instSearchOptimizedMs)})`,
  );

  // 5. InstalledTab byId map across showUpdates toggles
  const baselineById = () => new Map(installed.map((plugin) => [plugin.id, plugin]));
  const optimizedById = () => installedPluginsById(installed);
  // Warm once
  assert.equal(optimizedById().size, baselineById().size);
  assert.equal(
    optimizedById().get(`bench/installed-${size - 1}`),
    baselineById().get(`bench/installed-${size - 1}`),
  );

  const toggleRepeats = size === 10_000 ? 100 : 20;
  start = performance.now();
  for (let i = 0; i < toggleRepeats; i++) {
    assert.equal(baselineById().size, size);
  }
  const byIdBaselineMs = performance.now() - start;

  start = performance.now();
  for (let i = 0; i < toggleRepeats; i++) {
    assert.equal(optimizedById().size, size);
  }
  const byIdOptimizedMs = performance.now() - start;
  console.log(
    `installed byId toggle (${toggleRepeats}x): baseline ${byIdBaselineMs.toFixed(3)} ms, optimized ${byIdOptimizedMs.toFixed(3)} ms (${formatRatio(byIdBaselineMs, byIdOptimizedMs)})`,
  );
}
