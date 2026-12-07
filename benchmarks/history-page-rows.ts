import assert from "node:assert/strict";
import { indexSortedHistoryPages } from "../paseo/packages/app/src/hooks/history-page-rows.ts";

const count = Number(process.argv[2] ?? 100_000_000);
const pageSize = 200;
assert(Number.isSafeInteger(count) && count >= pageSize && count % pageSize === 0);

interface Row {
  id: number;
  lastActivityAt: number;
}
let reads = 0;
const pageAccess: ProxyHandler<{ start: number; length: number }> = {
  get(page, key, receiver) {
    if (key === "length" || typeof key === "symbol") return Reflect.get(page, key, receiver);
    const offset = Number(key);
    assert(Number.isSafeInteger(offset) && offset >= 0 && offset < page.length);
    const id = page.start + offset;
    reads++;
    return { id, lastActivityAt: count - id };
  },
};
const pages = Array.from(
  { length: count / pageSize },
  (_, index) => new Proxy({ start: index * pageSize, length: pageSize }, pageAccess),
) as unknown as ArrayLike<Row>[];
const compare = (a: Row, b: Row) => b.lastActivityAt - a.lastActivityAt;

const start = performance.now();
const indexed = indexSortedHistoryPages(pages, compare);
const wallMs = performance.now() - start;
const indexReads = reads;
assert.equal(indexed.length, count);
for (const offset of [0, pageSize - 1, pageSize, count - 1]) {
  assert.equal(indexed.getRow(offset).id, offset);
}

let baseline = null;
if (process.argv.includes("--baseline")) {
  reads = 0;
  const before = performance.now();
  const rows = pages.flatMap((page) => Array.from(page)).sort(compare);
  baseline = { reads, wallMs: performance.now() - before };
  assert.equal(rows.length, count);
  assert.equal(rows.at(-1)?.id, count - 1);
}
console.log(JSON.stringify({ count, pages: pages.length, indexReads, wallMs, baseline }));
