import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as current from "../paseo/packages/server/src/server/sync/versioned-collection.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const source = process.argv[3];
assert(Number.isSafeInteger(count) && count > 0);
const implementation: typeof current = source
  ? await import(pathToFileURL(resolve(source)).href)
  : current;
const collection = new implementation.VersionedCollection<{ id: string; revision: number }>({
  getId: (value) => value.id,
});
const seedStart = performance.now();
for (let id = 0; id < count; id++) collection.replace({ id: String(id), revision: 0 });
const seedMs = performance.now() - seedStart;
const cursor = collection.headSeq;
const changed = { id: "0", revision: 1 };
collection.replace(changed);
const timing: number[] = [];
for (let trial = 0; trial < 11; trial++) {
  const start = performance.now();
  const result = collection.readAfter(cursor);
  timing.push(performance.now() - start);
  assert.equal(result.mode, "changes");
  assert.deepEqual(result.values, [{ seq: cursor + 1, value: changed }]);
  assert.deepEqual(result.removals, []);
}
timing.sort((left, right) => left - right);
console.log(
  JSON.stringify({ count, seedMs, medianMs: timing[5], rssBytes: process.memoryUsage.rss() }),
);
