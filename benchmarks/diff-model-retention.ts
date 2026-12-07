import assert from "node:assert/strict";
import { retainReusableModels } from "../paseo/packages/app/src/git/diff-document/model.ts";
import type {
  DiffDocumentModel,
  DiffLineRow,
  DiffRow,
} from "../paseo/packages/app/src/git/diff-document/types.ts";

const count = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(count) && count > 0);
const path = "review.txt";
const placeholder: DiffLineRow = {
  kind: "line",
  index: 0,
  fileIndex: 0,
  path,
  top: 30,
  height: 18,
  cells: [null, null],
  reviewHeight: 0,
};
const rows = Array<DiffRow>(count).fill(placeholder);
rows[0] = { ...placeholder, kind: "status", label: "Materialized" };
const model: DiffDocumentModel = {
  rows,
  files: [
    {
      file: { path, isNew: false, isDeleted: false, additions: count, deletions: 0, hunks: [] },
      fileIndex: 0,
      path,
      top: 0,
      headerHeight: 30,
      bodyTop: 30,
      bodyHeight: count * 18,
      bottom: 30 + count * 18,
      gutterWidth: 20,
      contentWidth: 640,
      rowStart: 0,
      rowEnd: count,
      isCollapsed: false,
    },
  ],
  height: 30 + count * 18,
  lineHeight: 18,
  layout: "split",
  wrapLines: false,
  viewportWidth: 640,
  reviewGeometryKey: "",
};
const next = { ...model };
const baseline = process.argv[3]
  ? ((await import(process.argv[3])).retainReusableModels as typeof retainReusableModels)
  : null;

function measure(retain: typeof retainReusableModels) {
  const start = performance.now();
  const result = retain([model], next);
  const elapsed = performance.now() - start;
  assert.equal(result.length, 2);
  assert.equal(result[0], model);
  assert.equal(result[1], next);
  return elapsed;
}

const before: number[] = [];
const after: number[] = [];
for (let index = 0; index < 6; index++) {
  const oldTime = baseline ? measure(baseline) : null;
  const newTime = measure(retainReusableModels);
  if (index === 0) continue;
  if (oldTime !== null) before.push(oldTime);
  after.push(newTime);
}
const median = (times: number[]) => times.sort((left, right) => left - right)[2];
console.log(
  JSON.stringify({ rows: count, beforeMedianMs: median(before), afterMedianMs: median(after) }),
);
