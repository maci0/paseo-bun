import assert from "node:assert/strict";
import { SortablePager } from "../paseo/packages/server/src/server/pagination/sortable-pager.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const incremental = process.argv.includes("--ordered");
const bounded = process.argv.includes("--bounded");
const cursorMode = process.argv.includes("--cursor");
const legacyCursor = process.argv.includes("--legacy-cursor");
const lazy = process.argv.includes("--lazy");
const tied = process.argv.includes("--tied");
const ascending = process.argv.includes("--ascending");
const cooperative = process.argv.includes("--cooperative");
const once = process.argv.includes("--once");
const prefix = process.argv.includes("--prefix") || cursorMode || legacyCursor;
if (!Number.isSafeInteger(count) || count < 201)
  throw new Error("Expected at least 201 conversations");
if (lazy && (count <= 804 || count > 2 ** 31 || legacyCursor || (!prefix && !bounded)))
  throw new Error("Lazy fixtures require a bounded mode and 805 to 2^31 rows");

if (cooperative && (!lazy || !prefix))
  throw new Error("Cooperative timing requires a lazy prefix or cursor");

if (ascending && !lazy) throw new Error("Oldest-first fixtures require --lazy");

if (tied && (!lazy || !cursorMode || ascending))
  throw new Error("Tied fixtures require lazy cursor mode without oldest-first ordering");

type ConversationRow = { id: string; updatedAt: string | number };

const base = Date.parse("2026-01-01T00:00:00.000Z");
const tiedId = (index: number) => String(index).padStart(10, "0");
function rowAt(index: number): ConversationRow {
  if (tied) return { id: tiedId(index), updatedAt: base };
  if (ascending) return { id: String(index), updatedAt: base + index };
  // A deterministic permutation avoids giving the ranking an already ordered page.
  const id = index ^ (index >>> 1);
  const timestamp = base + (Math.imul(id, 2654435761) >>> 0);
  return { id: String(id), updatedAt: lazy ? timestamp : new Date(timestamp).toISOString() };
}

const rows: readonly ConversationRow[] = lazy
  ? (new Proxy(
      { length: count },
      {
        get(target, key) {
          if (key === "length") return target.length;
          const index = Number(key);
          if (!Number.isInteger(index) || index < 0 || index >= count) {
            throw new Error("Lazy ranking must use bounded indexed reads");
          }
          return rowAt(index);
        },
      },
    ) as unknown as readonly ConversationRow[])
  : Array.from({ length: count }, (_, index) => rowAt(index));
const sortValue = (row: ConversationRow) =>
  typeof row.updatedAt === "number" ? row.updatedAt : Date.parse(row.updatedAt);

const pagerSource = process.env.PASEO_BENCH_CONVERSATION_PAGER;
const Pager: typeof SortablePager = pagerSource
  ? (await import(pagerSource)).SortablePager
  : SortablePager;
const pager = new Pager({
  validKeys: ["updated_at"],
  defaultSort: [{ key: "updated_at", direction: "desc" }],
  label: "fetch_agents",
  getId: (row: (typeof rows)[number]) => row.id,
  getSortValue: sortValue,
});
const sort = pager.normalizeSort(undefined);
const wall: number[] = [];
const cpu: number[] = [];
const tickLateness: number[] = [];
const cursorOffset = Number(
  process.argv.find((arg) => arg.startsWith("--cursor-offset="))?.split("=")[1] ?? 2 ** 31,
);
assert(Number.isSafeInteger(cursorOffset) && cursorOffset >= 0 && cursorOffset < 2 ** 32);
const cursorRow = tied
  ? rowAt(Math.floor(count / 2))
  : cursorMode || legacyCursor
    ? { id: "", updatedAt: new Date(base + cursorOffset).toISOString() }
    : undefined;
const cursor = cursorRow && pager.decode(pager.encode(cursorRow, sort), sort);
let newest: ConversationRow | undefined;
const expectedIds: string[] = [];
if (tied) {
  for (let offset = 1; offset <= 201; offset++)
    expectedIds.push(tiedId(Math.floor(count / 2) + offset));
} else if (ascending) {
  const newestIndex = cursor ? Math.min(count - 1, cursorOffset) : count - 1;
  assert(newestIndex >= 200, "The cursor must leave at least 201 eligible rows");
  for (let index = newestIndex; index > newestIndex - 201; index--) expectedIds.push(String(index));
} else if (lazy) {
  // Invert the fixture permutation to verify the exact page without a second full scan.
  for (
    let value = cursor ? cursorOffset : 2 ** 32 - 1;
    value >= 0 && expectedIds.length < 201;
    value--
  ) {
    const id = Math.imul(value, 244002641) >>> 0;
    let position = id;
    for (const shift of [1, 2, 4, 8, 16]) position ^= position >>> shift;
    if (position >>> 0 < count) expectedIds.push(String(id));
  }
  assert.equal(expectedIds.length, 201);
} else {
  for (const row of rows) {
    if (cursorRow && sortValue(row) > sortValue(cursorRow)) continue;
    if (!newest || sortValue(row) > sortValue(newest)) newest = row;
  }
}
for (let run = 0; run < (once ? 1 : 4); run++) {
  const used = process.cpuUsage();
  const started = performance.now();
  const firstPage = [];
  let lastTick = started;
  const timer = cooperative
    ? setInterval(() => {
        const now = performance.now();
        if (once || run > 0) tickLateness.push(Math.max(0, now - lastTick - 5));
        lastTick = now;
      }, 5)
    : undefined;
  const ranked = cooperative
    ? await pager.prepareOrdered(rows, sort, 402, cursor)
    : cursor && legacyCursor
      ? pager.ordered(
          rows.filter((row) => pager.compareWithCursor(row, cursor, sort) > 0),
          sort,
          402,
        )
      : cursor && cursorMode
        ? pager.ordered(rows, sort, 402, cursor)
        : bounded
          ? pager.take(rows, sort, 201)
          : incremental || prefix
            ? pager.ordered(rows, sort, prefix ? 402 : 0)
            : pager.sorted(rows, sort);
  for (const row of ranked) {
    firstPage.push(row);
    if (firstPage.length === 201) break;
  }
  if (timer !== undefined) clearInterval(timer);
  const elapsed = performance.now() - started;
  const consumed = process.cpuUsage(used);
  if (lazy) {
    assert.deepEqual(
      firstPage.map((row) => row.id),
      expectedIds,
    );
  } else if (
    firstPage[0] !== newest ||
    firstPage.length !== 201 ||
    firstPage.some((row, index) => index > 0 && sortValue(row) > sortValue(firstPage[index - 1]!))
  ) {
    throw new Error("Unexpected conversation page");
  }
  if (once || run > 0) {
    wall.push(elapsed);
    cpu.push((consumed.user + consumed.system) / 1000);
  }
}
tickLateness.sort((a, b) => a - b);
console.log(
  JSON.stringify({
    count,
    pageSize: 200,
    incremental,
    bounded,
    prefix,
    cursorMode,
    cursorOffset: cursor && !tied ? cursorOffset : undefined,
    cursorId: tied ? cursorRow?.id : undefined,
    legacyCursor,
    lazy,
    ascending,
    tied,
    cooperative,
    tickSamples: tickLateness.length,
    tickLatenessP95Ms: tickLateness[Math.ceil(tickLateness.length * 0.95) - 1],
    tickLatenessMaxMs: tickLateness.at(-1),
    samples: wall.length,
    wallMs: wall.sort((a, b) => a - b)[Math.floor(wall.length / 2)],
    processCpuMs: cpu.sort((a, b) => a - b)[Math.floor(wall.length / 2)],
    processPeakRssKiB: process.resourceUsage().maxRSS,
  }),
);
