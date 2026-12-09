import assert from "node:assert/strict";
import type { PluginListingIndex } from "../paseo/packages/protocol/src/plugin-registry";
import {
  ALL_CATEGORIES,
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
      const { name, description } = listingText(listing, "en");
      return [name, description, listing.id, listingAuthor(listing)]
        .join("\n")
        .toLowerCase()
        .includes(query);
    })
    .sort((left, right) => (right.installs ?? 0) - (left.installs ?? 0));
}

function updated(query: string) {
  return filterDirectory(directory, { ...filter, query }, "en");
}

updated("");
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
