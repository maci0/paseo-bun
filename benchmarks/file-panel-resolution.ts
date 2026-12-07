import assert from "node:assert/strict";
import {
  resolveFilePanel,
  type FilePanelCandidate,
} from "../paseo/packages/app/src/file-panels/resolve.ts";

const count = Number(process.argv[2] ?? 128);
const iterations = Number(process.argv[3] ?? 1000);
assert(Number.isSafeInteger(count) && count > 1);
assert(Number.isSafeInteger(iterations) && iterations > 0);
const baseline = process.argv[4]
  ? ((await import(process.argv[4])).resolveFilePanel as typeof resolveFilePanel)
  : null;
const candidates: FilePanelCandidate[] = Array.from({ length: count }, (_, index) => ({
  id: `plugin:${index}`,
  builtin: false,
  files: { extensions: [`ext-${index}`] },
}));
const target = candidates.at(-1)!;
const inputs = [
  { path: `/workspaces/example/packages/app/docs/file.EXT-${count - 1}`, kind: "text" },
  { path: ` C:\\workspace\\example/docs/file.ext-${count - 1} `, kind: "text" },
] as const;

function measure(resolve: typeof resolveFilePanel) {
  const started = performance.now();
  for (let index = 0; index < iterations; index++) {
    const file = inputs[index % inputs.length]!;
    const result = resolve({ file, candidates, associations: {} });
    assert.equal(result.panel, target);
    assert.equal(result.candidates.length, 1);
    assert.equal(result.selectorKey, `ext:ext-${count - 1}`);
  }
  return performance.now() - started;
}

const before: number[] = [];
const after: number[] = [];
for (let sample = 0; sample < 5; sample++) {
  if (baseline) before.push(measure(baseline));
  after.push(measure(resolveFilePanel));
}
const median = (values: number[]) => values.sort((left, right) => left - right)[2] ?? null;
console.log({ count, iterations, beforeMs: median(before), afterMs: median(after) });
