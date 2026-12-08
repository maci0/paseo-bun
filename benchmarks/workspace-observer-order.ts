import assert from "node:assert/strict";
import {
  compareWorkspaceObservationPriority,
  sortWorkspaceObservationTargets,
  prepareWorkspaceObservationTargets,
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
if (process.argv.includes("--cooperative")) {
  for (const cooperative of [false, true, true, false]) {
    const entries = targets.slice();
    const started = performance.now();
    let lastTick = started;
    let maxGapMs = 0;
    let ticks = 0;
    const tick = () => {
      const now = performance.now();
      maxGapMs = Math.max(maxGapMs, now - lastTick);
      lastTick = now;
      ticks++;
    };
    const heartbeat = setInterval(tick, 10);
    const result = cooperative
      ? await prepareWorkspaceObservationTargets(entries)
      : sortWorkspaceObservationTargets(entries);
    const elapsedMs = performance.now() - started;
    tick();
    clearInterval(heartbeat);
    for (let index = 1; index < result.length; index++) {
      assert(compareWorkspaceObservationPriority(result[index - 1]!, result[index]!) <= 0);
    }
    console.log(JSON.stringify({ count, cooperative, elapsedMs, maxGapMs, ticks }));
  }
  process.exit(0);
}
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
