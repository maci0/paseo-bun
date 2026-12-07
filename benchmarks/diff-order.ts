import assert from "node:assert/strict";
import { orderCheckoutDiffFiles } from "../paseo/packages/app/src/git/diff-order.ts";
import { buildDiffTree } from "../paseo/packages/app/src/git/diff-tree.ts";

const count = Number(process.argv[2] ?? 100_000);
assert(Number.isSafeInteger(count) && count > 0 && count % 100 === 0);
const baseline = process.argv[3] === "-" ? undefined : process.argv[3];
const treeOnly = process.argv[4] === "--tree";
const rounds = Number(process.argv[5] ?? 1);
assert(Number.isSafeInteger(rounds) && rounds > 0);
const grouped = process.argv[6] === "--grouped";
const files = Array.from({ length: count }, (_, index) => ({
  path: `project-${String(grouped ? Math.floor(index / (count / 100)) : index % 100).padStart(3, "0")}/src/${String(grouped ? index : count - index).padStart(8, "0")}.ts`,
  isNew: false,
  isDeleted: false,
  additions: 1,
  deletions: 0,
  hunks: [],
}));

if (treeOnly) {
  const build = baseline
    ? ((await import(baseline)).buildDiffTree as typeof buildDiffTree)
    : buildDiffTree;
  const started = performance.now();
  const root = build(files);
  const wallMs = performance.now() - started;
  assert.equal(root.children.length, 100);
  console.log({ count, wallMs });
} else {
  const order = baseline
    ? ((await import(baseline)).orderCheckoutDiffFiles as typeof orderCheckoutDiffFiles)
    : orderCheckoutDiffFiles;
  const started = performance.now();
  let result = files;
  for (let round = 0; round < rounds; round++) result = order(files);
  const wallMs = performance.now() - started;
  assert.equal(result.length, count);
  for (let index = 1; index < result.length; index++) {
    assert(result[index - 1]!.path < result[index]!.path);
  }
  console.log({ count, rounds, wallMs });
}
