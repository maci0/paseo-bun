import assert from "node:assert/strict";
import {
  compressSingleChildChains,
  computeDirStats,
  indexVisibleDiffRows,
  type DiffTreeDirNode,
  type DiffTreeFileNode,
} from "../paseo/packages/app/src/git/diff-tree.ts";

const count = Number(process.argv[2] ?? 100_000_000);
const baseline = process.argv[3];
const compress = baseline
  ? ((await import(baseline)).compressSingleChildChains as typeof compressSingleChildChains)
  : compressSingleChildChains;
const chunkSize = 1_000_000;
assert(Number.isSafeInteger(count) && count > 0 && count % chunkSize === 0);
const leaf: DiffTreeFileNode = {
  kind: "file",
  name: "file.ts",
  fileIndex: 0,
  file: { path: "file.ts", isNew: false, isDeleted: false, additions: 1, deletions: 0 },
};
const root: DiffTreeDirNode = {
  kind: "dir",
  dirPath: "",
  name: "",
  children: Array.from({ length: count / chunkSize }, (_, index) => ({
    kind: "dir",
    dirPath: String(index),
    name: String(index),
    children: Array<DiffTreeFileNode>(chunkSize).fill(leaf),
  })),
};
const start = performance.now();
const tree = compress(root);
const ms = performance.now() - start;
let traversed = 0;
let copied = 0;
for (const [index, child] of tree.children.entries()) {
  const original = root.children[index];
  assert(child.kind === "dir" && original?.kind === "dir");
  assert.equal(child.children.at(-1), leaf);
  traversed += child.children.length;
  if (child.children !== original.children) copied += child.children.length;
}
assert.equal(traversed, count);
assert.equal(copied, baseline ? count : 0);
console.log({ count, copied, ms });

if (!baseline) {
  const stats = computeDirStats(tree);
  const collapsed = new Set(["0"]);
  const expanded = new Set<string>();
  const rounds = 100;
  const toggleStart = performance.now();
  for (let round = 0; round < rounds; round++) {
    const folds = round % 2 === 0 ? expanded : collapsed;
    const rows = indexVisibleDiffRows(tree, folds, stats);
    assert.equal(rows.length, count + tree.children.length - (folds === collapsed ? chunkSize : 0));
    assert.equal(rows.at(rows.length - 1).kind, "file");
  }
  console.log({ count, rounds, toggleMs: performance.now() - toggleStart });
}
