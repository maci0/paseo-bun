import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { WorkspaceLabelPickerModel } from "../paseo/packages/app/src/workspace-labels/internal/workflow-model";
import type { WorkspaceLabelDefinition } from "../paseo/packages/protocol/src/workspace-labels";

const [baselinePath, countArg = "50000", togglesArg = "1000"] = process.argv.slice(2);
const count = Number(countArg);
const toggles = Number(togglesArg);
assert(baselinePath, "Pass the baseline workflow-model.ts from a checkout with dependencies");
assert([count, toggles].every((value) => Number.isSafeInteger(value) && value > 0));

const { WorkspaceLabelPickerModel: Baseline } = (await import(
  pathToFileURL(baselinePath).href
)) as { WorkspaceLabelPickerModel: typeof WorkspaceLabelPickerModel };
const labels = Array.from(
  { length: count },
  (_, index): WorkspaceLabelDefinition => ({ name: `Label ${index}`, color: "red" }),
);

for (const [version, Model] of [
  ["baseline", Baseline],
  ["candidate", WorkspaceLabelPickerModel],
] as const) {
  const model = new Model({ mutate: async () => undefined });
  model.sync({ labels, assigned: [], online: true });
  let previous = model.snapshot().rows;
  let rebuilt = 0;
  model.subscribe(() => {
    const { rows } = model.snapshot();
    rebuilt += Number(previous !== rows);
    previous = rows;
  });
  const start = performance.now();
  for (let index = 0; index < toggles; index++) {
    const operation = model.toggle(labels[index % count]!, true);
    assert.equal(model.snapshot().pendingNames.length, 1);
    assert.equal(await operation, true);
    assert.equal(model.snapshot().pendingNames.length, 0);
  }
  const elapsedMs = performance.now() - start;
  assert.equal(model.snapshot().rows.length, count);
  assert.equal(rebuilt, version === "baseline" ? toggles * 2 : 0);
  console.log(JSON.stringify({ version, count, toggles, rebuilt, elapsedMs }));
}
