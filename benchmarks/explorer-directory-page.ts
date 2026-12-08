import assert from "node:assert/strict";
import { DirectoryPage } from "../paseo/packages/server/src/server/file-explorer/directory-page.ts";

const count = Number(process.argv[2] ?? 100_000_000);
const limit = Number(process.argv[3] ?? 200);
assert(Number.isSafeInteger(count) && Number.isInteger(limit) && count > limit && limit > 0 && limit <= 1000);
const page = new DirectoryPage({ limit }, (left, right) => left.size - right.size);
const stride = count % 65_537 === 0 ? count - 1 : 65_537;
const started = performance.now();
let checksum = 0;
for (let index = 0; index < count; index++) {
  const size = (index * stride) % count;
  page.add({
    name: String(index),
    path: String(index),
    size,
    kind: "file",
    modifiedAt: "2026-01-01T00:00:00.000Z",
  });
  checksum += size;
}
const result = page.finish();
assert.equal(checksum, (count * (count - 1)) / 2);
assert.deepEqual(
  result.entries.map((entry) => entry.size),
  Array.from({ length: limit }, (_, index) => index),
);
assert.equal(result.next?.size, limit - 1);
console.log(
  JSON.stringify({
    count,
    limit,
    elapsedMs: performance.now() - started,
    peakRssKiB: process.resourceUsage().maxRSS,
    retained: result.entries.length,
  }),
);
