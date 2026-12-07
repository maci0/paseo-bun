import assert from "node:assert/strict";
import type { CheckoutDiffSnapshot } from "../paseo/packages/app/src/git/diff-snapshot.ts";
import { retainDiffFiles, shareCheckoutDiff } from "../paseo/packages/app/src/git/diff-sharing.ts";
import {
  buildDiffTree,
  compressSingleChildChains,
  computeDirStats,
  flattenDiffTree,
} from "../paseo/packages/app/src/git/diff-tree.ts";

const count = Number(process.argv[2] ?? 100_000);
const rounds = Number(process.argv[3] ?? 5);
const baseline = process.argv[4] === "--baseline";
assert(Number.isSafeInteger(count) && count > 0);
assert(Number.isSafeInteger(rounds) && rounds > 0);

const files: CheckoutDiffSnapshot["files"] = Array.from({ length: count }, (_, index) => ({
  path: `src/${Math.floor(index / 1000)}/${index}.ts`,
  status: "ok",
  isNew: false,
  isDeleted: false,
  additions: 1,
  deletions: 0,
  hunks: [],
}));
const changedIndex = Math.floor(count / 2);
const snapshots = ["a", "b"].map((content): CheckoutDiffSnapshot => {
  const revision = files.slice();
  revision[changedIndex] = {
    ...files[changedIndex]!,
    hunks: [
      { oldStart: 0, oldCount: 0, newStart: 1, newCount: 1, lines: [{ type: "add", content }] },
    ],
  };
  return { cwd: "/repo", requestId: content, files: revision, error: null };
});

let previous = baseline ? snapshots[0]! : shareCheckoutDiff(undefined, snapshots[0]!);
let headers = previous.treeFiles ?? previous.files;
let rebuilds = 0;
const start = performance.now();
for (let round = 1; round <= rounds; round++) {
  const incoming = snapshots[round % 2]!;
  previous = baseline
    ? { ...incoming, files: retainDiffFiles(previous.files, incoming.files) }
    : shareCheckoutDiff(previous, incoming);
  assert.equal(previous.files[changedIndex], incoming.files[changedIndex]);
  const nextHeaders = previous.treeFiles ?? previous.files;
  if (nextHeaders !== headers) {
    const tree = compressSingleChildChains(buildDiffTree(nextHeaders));
    const stats = computeDirStats(tree);
    assert.equal(stats.get(tree)?.additions, count);
    assert(flattenDiffTree(tree, new Set(), stats).length >= count);
    headers = nextHeaders;
    rebuilds++;
  }
}
assert.equal(rebuilds, baseline ? rounds : 0);
console.log(JSON.stringify({ count, rounds, rebuilds, ms: performance.now() - start }));
