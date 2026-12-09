import assert from "node:assert/strict";
import type {
  PluginListing,
  PluginListingIndex,
} from "../paseo/packages/protocol/src/plugin-registry";
import { featuredListings } from "../paseo/packages/app/src/plugins/gallery/listing";

const count = 100_000;
const repeats = 1_000;
const plugins = Array.from({ length: count }, (_, index) => ({
  id: `bench/plugin-${index}`,
})) as PluginListing[];
const featured = [plugins[count - 1]!.id, "missing", plugins[0]!.id];
const directory = { plugins, featured } as PluginListingIndex;

function baseline() {
  const byId = new Map(plugins.map((listing) => [listing.id, listing]));
  return featured.flatMap((id) => byId.get(id) ?? []);
}

function updated() {
  return featuredListings(directory);
}

assert.deepEqual(baseline(), [plugins[count - 1], plugins[0]]);
assert.deepEqual(updated(), baseline());

for (const [name, run] of Object.entries({ baseline, updated })) {
  const start = performance.now();
  for (let repeat = 0; repeat < repeats; repeat++) {
    assert.equal(run().length, 2);
  }
  console.log(`${name}: ${(performance.now() - start).toFixed(3)} ms`);
}
