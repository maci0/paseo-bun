import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { SortablePager } from "../paseo/packages/server/src/server/pagination/sortable-pager";

const count = Number(process.argv[2] ?? 1_000_000);
const limit = 200;
assert(Number.isSafeInteger(count) && count > limit * 4);
const rows = Array.from({ length: count }, (_, i) => ({ id: `workspace-${i}` }));
const sort = [{ key: "activity_at", direction: "desc" }] as const;
const pager = new SortablePager<(typeof rows)[number], "activity_at">({
  validKeys: ["activity_at"],
  defaultSort: sort,
  label: "workspace-rank-latency",
  getId: (row) => row.id,
  getSortValue: () => null,
});
const boundary = pager.take(rows, sort, limit).at(-1)!;
const cursor = pager.decode(pager.encode(boundary, sort), sort);
const synchronous = () => pager.take(pager.afterCursor(rows, sort, cursor), sort, limit);
const cooperative = async () => {
  const prefix = await pager.preparePrefix(rows, sort, limit + 1, cursor);
  assert(prefix && prefix.items.length > limit);
  return prefix.items.slice(0, limit);
};
const expected = synchronous();
assert.deepEqual(await cooperative(), expected);
for (const [strategy, read] of [
  ["synchronous", synchronous],
  ["cooperative", cooperative],
] as const) {
  const total: number[] = [];
  const service: number[] = [];
  for (let i = 0; i < 7; i++) {
    await setImmediate();
    const start = performance.now();
    const scheduled = setImmediate().then(() => performance.now() - start);
    const page = await read();
    total.push(performance.now() - start);
    service.push(await scheduled);
    assert.deepEqual(page, expected);
  }
  console.log(
    JSON.stringify({
      strategy,
      count,
      limit,
      medianReadMs: total.sort((a, b) => a - b)[3],
      medianServiceDelayMs: service.sort((a, b) => a - b)[3],
    }),
  );
}
