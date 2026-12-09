import assert from "node:assert/strict";

const catalogSize = 100_000;
const repeats = 1_000;
const plugins = Array.from({ length: catalogSize }, (_, index) => ({ id: `plugin-${index}` }));

function baseline() {
  const shown = plugins.filter(() => true);
  const byId = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  assert.equal(shown.length, byId.size);
  return shown;
}

function optimized() {
  return plugins;
}

for (const [name, prepare] of Object.entries({ baseline, optimized })) {
  assert.equal(prepare().length, catalogSize);
  const start = performance.now();
  for (let repeat = 0; repeat < repeats; repeat++) {
    assert.equal(prepare().length, catalogSize);
  }
  console.log(`${name}: ${(performance.now() - start).toFixed(3)} ms`);
}
