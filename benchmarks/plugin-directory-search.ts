import assert from "node:assert/strict";
import type { PluginListingIndex } from "../paseo/packages/protocol/src/plugin-registry";
import {
  ALL_CATEGORIES,
  createDirectorySearchPreparation,
  filterDirectory,
  listingAuthor,
  listingText,
} from "../paseo/packages/app/src/plugins/gallery/listing";

const size = 100_000;
const repeats = 1_000;
const plugins = Array.from({ length: size }, (_, index) => ({
  id: `bench/plugin-${index}`,
  name: `Plugin ${index}`,
  description: `Workflow ${index % 2}`,
  author: { github: "bench" },
  installs: (index * 8191) % size,
})) as PluginListingIndex["plugins"];
const directory = { plugins } as PluginListingIndex;
const filter = { category: ALL_CATEGORIES, sort: "popular" } as const;

function baseline(query: string) {
  return plugins
    .filter((listing) => {
      if (!query) return true;
      const { name, description } = listingText(listing, "en");
      return [name, description, listing.id, listingAuthor(listing)]
        .join("\n")
        .toLowerCase()
        .includes(query);
    })
    .sort((left, right) => (right.installs ?? 0) - (left.installs ?? 0));
}

function updated(query: string, catalog = directory) {
  return filterDirectory(catalog, { ...filter, query }, "en");
}

if (process.argv[2] === "cold") {
  for (const query of ["", "workflow", "workflow 0", "plugin-99999"]) {
    const before: number[] = [];
    const after: number[] = [];
    for (let repeat = 0; repeat < 11; repeat++) {
      const fresh = { ...directory, plugins: plugins.slice() };
      if (query) updated("", fresh);
      let oldResults: readonly unknown[] = [];
      let newResults: readonly unknown[] = [];
      const measureBefore = () => {
        const start = performance.now();
        oldResults = baseline(query);
        before.push(performance.now() - start);
      };
      const measureAfter = () => {
        const start = performance.now();
        newResults = updated(query, fresh);
        after.push(performance.now() - start);
      };
      const operations =
        repeat % 2 === 0 ? [measureBefore, measureAfter] : [measureAfter, measureBefore];
      for (const measure of operations) measure();
      assert.deepEqual(newResults, oldResults);
    }
    const median = (times: number[]) => times.sort((a, b) => a - b)[5]!.toFixed(3);
    console.log(`${query || "browse"}: baseline ${median(before)} ms, updated ${median(after)} ms`);
  }
  process.exit(0);
}

updated("");
const prepare = createDirectorySearchPreparation(directory, filter.sort, "en");
assert(prepare);
while (!prepare()) {
  // Time only the resulting warm searches.
}
for (const query of ["workflow", "workflow 0"]) {
  assert.deepEqual(updated(query), baseline(query));
}
for (const [name, run] of Object.entries({ baseline, updated })) {
  const start = performance.now();
  for (let repeat = 0; repeat < repeats; repeat++) {
    const broad = repeat % 2 === 0;
    assert.equal(run(broad ? "workflow" : "workflow 0").length, broad ? size : size / 2);
  }
  console.log(`${name}: ${(performance.now() - start).toFixed(3)} ms`);
}
