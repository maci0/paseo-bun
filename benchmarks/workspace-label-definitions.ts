import assert from "node:assert/strict";
import { resolveWorkspaceLabelDefinitions } from "../paseo/packages/app/src/workspace-labels/internal/definitions";
import {
  workspaceLabelKey,
  type WorkspaceLabelDefinition,
} from "../paseo/packages/protocol/src/workspace-labels";

const [count = 10_000, rows = 10_000, samples = 5] = process.argv.slice(2).map(Number);
assert([count, rows, samples].every((value) => Number.isSafeInteger(value) && value > 0));

const catalog = Array.from(
  { length: count },
  (_, index): WorkspaceLabelDefinition => ({ name: `Label ${index}`, color: "red" }),
);
const assignments = Array.from({ length: rows }, (_, index) => [
  `label ${index % count}`,
  "missing",
]);

function baseline(
  labels: readonly WorkspaceLabelDefinition[],
  names: readonly string[],
): readonly WorkspaceLabelDefinition[] {
  const byKey = new Map(labels.map((label) => [workspaceLabelKey(label.name), label]));
  return names.flatMap((name) => {
    const definition = byKey.get(workspaceLabelKey(name));
    return definition ? [definition] : [];
  });
}

function timeRows(resolve: typeof baseline, labels: readonly WorkspaceLabelDefinition[]) {
  const start = performance.now();
  for (const [index, names] of assignments.entries()) {
    const definitions = resolve(labels, names);
    assert.equal(definitions[0], labels[index % count]);
    assert.equal(definitions.length, 1);
  }
  return performance.now() - start;
}

const coldStart = performance.now();
assert.equal(resolveWorkspaceLabelDefinitions(catalog, assignments[0])[0], catalog[0]);
const firstLookupMs = performance.now() - coldStart;
const baselineMs: number[] = [];
const indexedMs: number[] = [];
timeRows(resolveWorkspaceLabelDefinitions, catalog);
assert.equal(baseline(catalog, assignments[0])[0], catalog[0]);
for (let sample = 0; sample < samples; sample++) {
  if (sample % 2 === 0) baselineMs.push(timeRows(baseline, catalog));
  indexedMs.push(timeRows(resolveWorkspaceLabelDefinitions, catalog));
  if (sample % 2 !== 0) baselineMs.push(timeRows(baseline, catalog));
}
console.log(JSON.stringify({ count, rows, firstLookupMs, baselineMs, indexedMs }));
