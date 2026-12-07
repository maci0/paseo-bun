import assert from "node:assert/strict";
import { createCachedHistoryPageIndex, indexSortedHistoryPages } from "../paseo/packages/app/src/hooks/history-page-rows.ts";

const count = Number(process.argv[2] ?? 100_000_000);
const pageSize = 200;
assert(Number.isSafeInteger(count) && count >= pageSize && count % pageSize === 0);
const overlap = process.argv.includes("--overlap");
const seam = Math.floor(count / pageSize / 2) * pageSize;
assert(!overlap || seam > 0);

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
    let id = page.start + offset;
    if (overlap && id === seam - 1) id = seam;
    else if (overlap && id === seam) id = seam - 1;
    reads++;
    return { id, lastActivityAt: count - id };
  },
};
const pages = Array.from(
  { length: count / pageSize },
  (_, index) => new Proxy({ start: index * pageSize, length: pageSize }, pageAccess),
) as unknown as ArrayLike<Row>[];
const compare = (a: Row, b: Row) => b.lastActivityAt - a.lastActivityAt;

const revisit = process.argv.includes("--revisit");
assert(!revisit || !overlap);
const getIndex = createCachedHistoryPageIndex((page: ArrayLike<Row>) => page, compare);
const start = performance.now();
const indexed = revisit ? getIndex(pages) : indexSortedHistoryPages(pages, compare);
const wallMs = performance.now() - start;
const indexReads = reads;
assert.equal(indexed.length, count);
for (const offset of [
  0,
  pageSize - 1,
  Math.min(pageSize, count - 1),
  Math.max(0, seam - 1),
  seam,
  count - 1,
]) {
  assert.equal(indexed.getRow(offset).id, offset);
}

let baseline = null;
if (process.argv.includes("--baseline")) {
  reads = 0;
  const before = performance.now();
  const rows = pages.flatMap((page) => Array.from(page)).sort(compare);
  baseline = { reads, wallMs: performance.now() - before };
  assert.equal(rows.length, count);
  assert.equal(rows[seam]?.id, seam);
  assert.equal(rows.at(-1)?.id, count - 1);
}
let revisitMs = null;
if (revisit) {
  const before = performance.now();
  for (let index = 0; index < 100; index++) assert.equal(getIndex(pages), indexed);
  revisitMs = (performance.now() - before) / 100;
  assert.equal(reads, indexReads + 6);
}
console.log(JSON.stringify({ count, pages: pages.length, overlap, indexReads, wallMs, baseline, revisitMs }));
