import assert from "node:assert/strict";
import {
  createDateSectionClassifier,
  DATE_SECTION_ORDER,
  getHistoryDateRow,
  indexHistoryDateRows,
} from "../paseo/packages/app/src/components/agent-list-date-sections.ts";

const count = Number(process.argv[2] ?? 100_000_000);
assert(Number.isSafeInteger(count) && count >= 5 && count % 5 === 0);
const now = new Date(2026, 6, 20, 15);
const olderOnly = process.argv.includes("--older");
const sections = olderOnly ? ["older"] : DATE_SECTION_ORDER;
const dates = (olderOnly ? [-25] : [20, 19, 17, 4, -25]).map((day) => new Date(2026, 6, day));
const perSection = count / dates.length;
let reads = 0;
const rows = new Proxy({ length: count } as ArrayLike<{ lastActivityAt: Date; id: number }>, {
  get(target, key, receiver) {
    if (key === "length") return Reflect.get(target, key, receiver);
    const index = Number(key);
    assert(Number.isSafeInteger(index) && index >= 0 && index < count);
    reads++;
    return { lastActivityAt: dates[Math.floor(index / perSection)], id: index };
  },
});

const start = performance.now();
const index = indexHistoryDateRows({ length: rows.length, getRow: (row) => rows[row] }, now);
const wallMs = performance.now() - start;
const boundaryReads = reads;
if (olderOnly) assert.equal(boundaryReads, 1);
assert.equal(index.length, count + dates.length);
for (let section = 0; section < dates.length; section++) {
  const offset = section * (perSection + 1);
  assert.deepEqual(getHistoryDateRow(index, offset), { section: sections[section] });
  assert.deepEqual(getHistoryDateRow(index, offset + perSection), {
    lastActivityAt: dates[section],
    id: (section + 1) * perSection - 1,
  });
}
let baseline = null;
if (process.argv.includes("--baseline")) {
  const classify = createDateSectionClassifier(now);
  const counts = new Map<string, number>();
  reads = 0;
  const before = performance.now();
  for (let row = 0; row < count; row++) {
    const section = classify(rows[row].lastActivityAt);
    counts.set(section, (counts.get(section) ?? 0) + 1);
  }
  baseline = { reads, wallMs: performance.now() - before };
  assert.deepEqual(
    [...counts],
    sections.map((section) => [section, perSection]),
  );
}
console.log(JSON.stringify({ count, boundaryReads, wallMs, baseline }));
