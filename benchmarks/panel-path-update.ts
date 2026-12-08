import assert from "node:assert/strict";
import { PanelPathCatalog } from "../paseo/packages/app/src/stores/panel-store/path-catalog.ts";

const workspaces = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(workspaces) && workspaces > 0);
const paths = [".", "src", "src/components"];
const catalog: Record<string, string[]> = {};
for (let index = 0; index < workspaces; index++) {
  catalog[`workspace:${index}`] = paths;
}
const changed = process.argv.includes("--changed");
const bucketed = PanelPathCatalog.fromRecord(catalog);
const key = `workspace:${workspaces - 1}`;

for (let sample = 0; sample < 4; sample++) {
  const replayedPaths = changed ? [...paths, "docs"] : [...paths];
  const started = performance.now();
  const baseline = { ...catalog, [key]: replayedPaths };
  const baselineMs = performance.now() - started;
  assert.equal(baseline[key], replayedPaths);
  const repetitions = changed ? 1_000 : 10_000;
  const optimizedStarted = performance.now();
  for (let index = 0; index < repetitions; index++) {
    const next = bucketed.set(key, replayedPaths);
    if (changed) assert.equal(next.get(key), replayedPaths);
    else assert.equal(next, bucketed);
  }
  const optimizedMs = (performance.now() - optimizedStarted) / repetitions;
  console.log(JSON.stringify({ workspaces, changed, baselineMs, optimizedMs }));
}
