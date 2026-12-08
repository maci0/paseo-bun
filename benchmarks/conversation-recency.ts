import assert from "node:assert/strict";
import { SortablePager } from "../paseo/packages/server/src/server/pagination/sortable-pager.ts";
import { resolveStoredAgentUpdatedAtMs } from "../paseo/packages/server/src/server/persistence-hooks.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const rounds = Number(process.argv[3] ?? 3);
const legacy = process.argv.includes("--baseline");
const cooperative = process.argv.includes("--cooperative");
assert(Number.isSafeInteger(count) && count > 200);
assert(Number.isSafeInteger(rounds) && rounds > 0);
const base = Date.parse("2026-01-01T00:00:00.000Z");
const limit = 200;
type Row = { id: string; updatedAt: string; lastActivityAt: string };
function previousSortKey(row: Row): number {
  const activity = row.lastActivityAt;
  if (!activity || activity === row.updatedAt) return Date.parse(row.updatedAt);
  const activityMs = Date.parse(activity);
  if (Number.isNaN(activityMs)) return Date.parse(row.updatedAt);
  const updatedMs = Date.parse(row.updatedAt);
  return Date.parse(Number.isNaN(updatedMs) || activityMs > updatedMs ? activity : row.updatedAt);
}
const pager = new SortablePager<Row, "updated_at">({
  validKeys: ["updated_at"],
  defaultSort: [{ key: "updated_at", direction: "desc" }],
  label: "fetch_agents",
  getId: (row) => row.id,
  getSortValue: legacy ? previousSortKey : resolveStoredAgentUpdatedAtMs,
});
const sort = pager.normalizeSort(undefined);
const chunkSize = 1_000_000;
let totalMs = 0;
let prefix: Row[] = [];
let firstOtherTaskMs = 0;
for (let offset = 0; offset < count; offset += chunkSize) {
  const rows = Array.from({ length: Math.min(chunkSize, count - offset) }, (_, index): Row => {
    const id = offset + index;
    const jitter = id % 2 === 0 ? 1 : -1;
    return {
      id: String(id),
      updatedAt: new Date(base + id * 2).toISOString(),
      lastActivityAt: new Date(base + id * 2 + jitter).toISOString(),
    };
  });
  const start = performance.now();
  const heartbeat =
    offset === 0
      ? new Promise<number>((resolve) => setImmediate(() => resolve(performance.now() - start)))
      : null;
  for (let round = 0; round < rounds; round++) {
    const page: Row[] = [];
    const ranked = cooperative
      ? await pager.prepareOrdered(rows, sort, limit)
      : pager.take(rows, sort, limit);
    for (const row of ranked) {
      page.push(row);
      if (page.length === limit) break;
    }
    assert.equal(page[0]?.id, rows.at(-1)?.id);
    if (round === rounds - 1) prefix = pager.take(prefix.concat(page), sort, limit);
  }
  totalMs += performance.now() - start;
  if (heartbeat) firstOtherTaskMs = await heartbeat;
}
assert.equal(prefix.length, limit);
for (let index = 0; index < limit; index++) {
  assert.equal(prefix[index]?.id, String(count - index - 1));
}
console.log({
  count,
  rounds,
  batchRows: Math.min(count, chunkSize),
  wallMs: totalMs,
  firstOtherTaskMs,
});
