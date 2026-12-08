import assert from "node:assert/strict";
import {
  compareWorkspaceObservationPriority,
  sortWorkspaceObservationTargets,
} from "../paseo/packages/server/src/server/workspace-directory.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const ordered = process.argv.includes("--ordered");
const cachedOnly = process.argv.includes("--cached-only");
assert(Number.isSafeInteger(count) && count >= 256);
const targets = Array.from({ length: count }, (_, index) => {
  const timestamp = new Date(
    1_700_000_000_000 + (ordered ? count - index : Math.imul(index, 2654435761) >>> 0),
  ).toISOString();
  return {
    id: index,
    activityAt: timestamp,
    updatedAt: timestamp,
    createdAt: timestamp,
  };
});
let expected: number[] | undefined;
for (const cached of cachedOnly ? [true] : [false, true, true, false]) {
  const entries = targets.slice();
  const started = performance.now();
  const result = cached
    ? sortWorkspaceObservationTargets(entries)
    : entries.sort(compareWorkspaceObservationPriority);
  const elapsedMs = performance.now() - started;
  if (cachedOnly) {
    for (let index = 1; index < result.length; index++) {
      assert(compareWorkspaceObservationPriority(result[index - 1]!, result[index]!) <= 0);
    }
  } else {
    const actual = result.map(({ id }) => id);
    if (expected) assert.deepEqual(actual, expected);
    else expected = actual;
  }
  console.log(JSON.stringify({ count, ordered, cached, elapsedMs }));
}
