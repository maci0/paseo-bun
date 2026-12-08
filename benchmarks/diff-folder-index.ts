import assert from "node:assert/strict";
import {
  indexDiffFolderPaths,
  type DiffTreeDirNode,
} from "../paseo/packages/app/src/git/diff-tree.ts";

const count = Number(process.argv[2] ?? 100_000);
const lookups = Number(process.argv[3] ?? 2_000);
assert(Number.isSafeInteger(count) && count > 1);
assert(Number.isSafeInteger(lookups) && lookups > 0);
const scan = process.argv[4] === "--scan";
const children = Array.from(
  { length: count },
  (_, index): DiffTreeDirNode => ({
    kind: "dir",
    dirPath: `folder-${index}`,
    name: `folder-${index}`,
    children: [],
  }),
);
const nested = "folder-0/nested";
children[0]!.children.push({ kind: "dir", dirPath: nested, name: "nested", children: [] });
const root: DiffTreeDirNode = { kind: "dir", dirPath: "", name: "", children };
const prepareStart = performance.now();
const paths = scan ? children.map((child) => child.dirPath) : null;
paths?.splice(1, 0, nested);
const lookup = indexDiffFolderPathsForFixture();
const prepareMs = performance.now() - prepareStart;
const start = performance.now();
let countFound = 0;
for (let index = 0; index < lookups; index++) {
  const target = children[index % count]!.dirPath;
  const results = lookup(target);
  assert.equal(results[0], target);
  if (index % count === 0) assert.equal(results[1], nested);
  countFound += results.length;
}
const wallMs = performance.now() - start;
assert.equal(countFound, lookups + Math.ceil(lookups / count));
console.log({ count, lookups, prepareMs, wallMs });

function indexDiffFolderPathsForFixture() {
  if (!paths) return indexDiffFolderPaths(root);
  return (target: string) => {
    const prefix = `${target}/`;
    return paths.filter((path) => path === target || path.startsWith(prefix));
  };
}
