import { SortablePager } from "../paseo/packages/server/src/server/pagination/sortable-pager.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const incremental = process.argv.includes("--ordered");
const bounded = process.argv.includes("--bounded");
const cursorMode = process.argv.includes("--cursor");
const legacyCursor = process.argv.includes("--legacy-cursor");
const prefix = process.argv.includes("--prefix") || cursorMode || legacyCursor;
if (!Number.isSafeInteger(count) || count < 201)
  throw new Error("Expected at least 201 conversations");
const base = Date.parse("2026-01-01T00:00:00.000Z");
const rows = Array.from({ length: count }, (_, index) => {
  // Walk a deterministic permutation so sorting cannot rely on already sorted input.
  const id = index ^ (index >>> 1);
  return {
    id: String(id),
    updatedAt: new Date(base + ((id * 2654435761) >>> 0)).toISOString(),
  };
});
const pager = new SortablePager({
  validKeys: ["updated_at"],
  defaultSort: [{ key: "updated_at", direction: "desc" }],
  label: "fetch_agents",
  getId: (row: (typeof rows)[number]) => row.id,
  getSortValue: (row) => Date.parse(row.updatedAt),
});
const sort = pager.normalizeSort(undefined);
const wall: number[] = [];
const cpu: number[] = [];
const cursorRow =
  cursorMode || legacyCursor
    ? { id: "", updatedAt: new Date(base + 2 ** 31).toISOString() }
    : undefined;
const cursor = cursorRow && pager.decode(pager.encode(cursorRow, sort), sort);
let newest: (typeof rows)[number] | undefined;
for (const row of rows) {
  if (cursorRow && row.updatedAt > cursorRow.updatedAt) continue;
  if (!newest || row.updatedAt > newest.updatedAt) newest = row;
}
for (let run = 0; run <= 3; run++) {
  const used = process.cpuUsage();
  const started = performance.now();
  const firstPage = [];
  const ranked =
    cursor && legacyCursor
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
  const elapsed = performance.now() - started;
  const consumed = process.cpuUsage(used);
  if (
    firstPage[0] !== newest ||
    firstPage.length !== 201 ||
    firstPage.some((row, index) => index > 0 && row.updatedAt > firstPage[index - 1]!.updatedAt)
  )
    throw new Error("Unexpected conversation page");
  if (run > 0) {
    wall.push(elapsed);
    cpu.push((consumed.user + consumed.system) / 1000);
  }
}
console.log(
  JSON.stringify({
    count,
    pageSize: 200,
    incremental,
    bounded,
    prefix,
    cursorMode,
    legacyCursor,
    wallMs: wall.sort((a, b) => a - b)[1],
    processCpuMs: cpu.sort((a, b) => a - b)[1],
    processPeakRssKiB: process.resourceUsage().maxRSS,
  }),
);
