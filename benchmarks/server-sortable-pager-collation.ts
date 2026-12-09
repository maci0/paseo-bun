import assert from "node:assert/strict";
import {
  type CursorSortValue,
  type DecodedCursor,
  decodeCursor,
  encodeCursor,
} from "../paseo/packages/server/src/server/pagination/cursor.ts";
import {
  SortablePager,
  type SortablePagerConfig,
  type SortSpec,
} from "../paseo/packages/server/src/server/pagination/sortable-pager.ts";

const KEYS = ["updated_at", "title"] as const;
type Key = (typeof KEYS)[number];

interface Row {
  id: string;
  updated_at: number;
  title: string | null;
}

/** Exact pre-optimization `compareValues` using uncached `String.prototype.localeCompare`. */
function baselineCompareValues(left: CursorSortValue, right: CursorSortValue): number {
  if (left === right) {
    return 0;
  }
  if (left === null) {
    return -1;
  }
  if (right === null) {
    return 1;
  }
  if (typeof left === "number" && typeof right === "number") {
    return left < right ? -1 : 1;
  }
  return String(left).localeCompare(String(right));
}

interface RankedPrefix<T> {
  complete: boolean;
  items: T[];
}

/** Exact pre-optimization `SortablePager` subset using uncached `localeCompare`. */
class BaselineSortablePager<TItem, K extends string> {
  constructor(private readonly config: SortablePagerConfig<TItem, K>) {}

  sorted(
    items: readonly TItem[],
    sort: readonly SortSpec<K>[],
    cursor?: DecodedCursor<K>,
  ): TItem[] {
    return this.rank(this.afterCursor(items, sort, cursor), sort);
  }

  private afterCursor(
    items: readonly TItem[],
    sort: readonly SortSpec<K>[],
    cursor?: DecodedCursor<K>,
  ): readonly TItem[] {
    return cursor ? items.filter((item) => this.compareWithCursor(item, cursor, sort) > 0) : items;
  }

  *ordered(
    items: readonly TItem[],
    sort: readonly SortSpec<K>[],
    prefixSize = 0,
    cursor?: DecodedCursor<K>,
  ): IterableIterator<TItem> {
    const prefix =
      prefixSize > 0 && sort.length === 1 && items.length > 2 * prefixSize
        ? this.takeSingleKey(items, sort[0]!, prefixSize, cursor)
        : null;
    if (!prefix) {
      yield* this.rank(this.afterCursor(items, sort, cursor), sort);
      return;
    }
    yield* prefix.items;
    if (prefix.complete) return;
    let skipped = 0;
    for (const item of this.rank(this.afterCursor(items, sort, cursor), sort)) {
      if (skipped < prefix.items.length) skipped++;
      else yield item;
    }
  }

  take(items: readonly TItem[], sort: readonly SortSpec<K>[], limit: number): TItem[] {
    if (limit <= 0) return [];
    if (sort.length === 1 && items.length > limit * 2) {
      const page = this.takeSingleKey(items, sort[0]!, limit);
      if (page) return page.items;
    }
    const page: TItem[] = [];
    for (const item of this.ordered(items, sort)) {
      page.push(item);
      if (page.length === limit) break;
    }
    return page;
  }

  private takeSingleKey(
    items: readonly TItem[],
    { key, direction }: SortSpec<K>,
    limit: number,
    cursor?: DecodedCursor<K>,
  ): RankedPrefix<TItem> | null {
    const scan = this.scanSingleKey(items, { key, direction }, limit, cursor, Infinity).next();
    return scan.done ? scan.value : null;
  }

  private *scanSingleKey(
    items: readonly TItem[],
    { key, direction }: SortSpec<K>,
    limit: number,
    cursor: DecodedCursor<K> | undefined,
    batchSize: number,
  ): Generator<void, RankedPrefix<TItem> | null> {
    const sign = direction === "asc" ? 1 : -1;
    interface ScanRow {
      value: CursorSortValue;
      id: string;
      item: TItem;
    }
    const rows: ScanRow[] = [];
    const compare = (left: ScanRow, right: ScanRow) =>
      sign * baselineCompareValues(left.value, right.value) || left.id.localeCompare(right.id);
    let boundary: ScanRow | undefined;
    const cursorValue = cursor?.values[key] ?? null;
    for (let start = 0; start < items.length; start += batchSize) {
      if (start > 0) yield;
      const end = Math.min(start + batchSize, items.length);
      for (let index = start; index < end; index++) {
        const item = items[index]!;
        const value = this.config.getSortValue(item, key);
        if (Number.isNaN(value)) return null;
        const cursorOrder = cursor ? sign * baselineCompareValues(value, cursorValue) : 1;
        if (cursorOrder < 0) continue;
        const boundaryOrder = boundary ? sign * baselineCompareValues(value, boundary.value) : -1;
        if (boundaryOrder > 0) continue;
        const id = this.config.getId(item);
        if (cursor && cursorOrder === 0 && id.localeCompare(cursor.id) <= 0) continue;
        if (boundary && boundaryOrder === 0 && id.localeCompare(boundary.id) >= 0) continue;
        rows.push({ value, id, item });
        if (rows.length === 2 * limit) {
          rows.sort(compare);
          rows.length = limit;
          boundary = rows[limit - 1];
        }
      }
    }
    return {
      complete: boundary === undefined && rows.length <= limit,
      items: rows
        .sort(compare)
        .slice(0, limit)
        .map(({ item }) => item),
    };
  }

  private rank(items: readonly TItem[], sort: readonly SortSpec<K>[]): TItem[] {
    const tieBreak = (left: TItem, right: TItem) =>
      this.config.getId(left).localeCompare(this.config.getId(right));
    if (sort.length === 1) {
      const { key, direction } = sort[0]!;
      const sign = direction === "asc" ? 1 : -1;
      const rows = items.map((item) => ({ item, value: this.config.getSortValue(item, key) }));
      return rows
        .sort(
          (left, right) =>
            sign * baselineCompareValues(left.value, right.value) ||
            tieBreak(left.item, right.item),
        )
        .map(({ item }) => item);
    }
    const rows = items.map((item) => ({
      item,
      values: sort.map(({ key }) => this.config.getSortValue(item, key)),
    }));
    return rows
      .sort((left, right) => {
        for (let i = 0; i < sort.length; i++) {
          const order = baselineCompareValues(left.values[i]!, right.values[i]!);
          if (order !== 0) return sort[i]!.direction === "asc" ? order : -order;
        }
        return tieBreak(left.item, right.item);
      })
      .map(({ item }) => item);
  }

  compareWithCursor(item: TItem, cursor: DecodedCursor<K>, sort: readonly SortSpec<K>[]): number {
    for (const spec of sort) {
      const leftValue = this.config.getSortValue(item, spec.key);
      const rightValue = cursor.values[spec.key] ?? null;
      const base = baselineCompareValues(leftValue, rightValue);
      if (base === 0) {
        continue;
      }
      return spec.direction === "asc" ? base : -base;
    }
    return this.config.getId(item).localeCompare(cursor.id);
  }

  encode(item: TItem, sort: readonly SortSpec<K>[]): string {
    return encodeCursor(item, sort, this.config.getId, this.config.getSortValue);
  }

  decode(token: string, sort: readonly SortSpec<K>[]): DecodedCursor<K> {
    return decodeCursor(token, sort, this.config.validKeys, this.config.label);
  }
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TITLE_PREFIXES = [
  "alpha",
  "Alpha",
  "bravo",
  "cafe",
  "café",
  "delta",
  "echo",
  "foxtrot",
  "golf",
  "hotel",
  "resume",
  "résumé",
  "uber",
  "über",
  "zulu",
];

function buildTiedTimestampRows(count: number, seed: number): Row[] {
  const rand = createMulberry32(seed);
  const baseTs = 1_730_000_000_000;
  const rows: Row[] = [];
  for (let i = 0; i < count; i += 1) {
    const suffix = Math.floor(rand() * 0xffffffff)
      .toString(36)
      .padStart(7, "0");
    rows.push({
      id: `item-${suffix}-${i}`,
      // All rows share the same top timestamp bucket so tie-breaking hits ID collation on every row.
      updated_at: baseTs,
      title: `task-${i % 100}`,
    });
  }
  return rows;
}

function buildUuidTiedTimestampRows(count: number, seed: number): Row[] {
  const rand = createMulberry32(seed);
  const baseTs = 1_730_000_000_000;
  const rows: Row[] = [];
  for (let i = 0; i < count; i += 1) {
    const partA = Math.floor(rand() * 0xffffffff)
      .toString(16)
      .padStart(8, "0");
    const partB = Math.floor(rand() * 0xffff)
      .toString(16)
      .padStart(4, "0");
    rows.push({
      id: `${partA}-${partB}-${i}`,
      updated_at: baseTs,
      title: `task-${i % 100}`,
    });
  }
  return rows;
}

function buildStringSortedRows(count: number, seed: number): Row[] {
  const rand = createMulberry32(seed);
  const baseTs = 1_730_000_000_000;
  const rows: Row[] = [];
  for (let i = 0; i < count; i += 1) {
    const prefix = TITLE_PREFIXES[Math.floor(rand() * TITLE_PREFIXES.length)]!;
    const code = Math.floor(rand() * 1_000_000)
      .toString(36)
      .padStart(4, "0");
    rows.push({
      id: `row-${code}-${i}`,
      updated_at: baseTs + (i % 1024) * 1_000,
      title: `${prefix}-${code}`,
    });
  }
  return rows;
}

function takeFromOrdered<T>(iter: Iterable<T>, limit: number): T[] {
  const page: T[] = [];
  for (const item of iter) {
    page.push(item);
    if (page.length === limit) break;
  }
  return page;
}

function measureMedianMs(runs: number, fn: () => unknown): number {
  fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

const pagerConfig: SortablePagerConfig<Row, Key> = {
  validKeys: KEYS,
  defaultSort: [{ key: "updated_at", direction: "desc" }],
  label: "rows",
  getId: (row) => row.id,
  getSortValue: (row, key) => row[key],
};

const baselinePager = new BaselineSortablePager(pagerConfig);
const optimizedPager = new SortablePager(pagerConfig);

console.log("Server SortablePager collation benchmark (baseline vs optimized)\n");

// 1. 1M tied-timestamp rows: take(limit=50)
{
  const rows = buildTiedTimestampRows(1_000_000, 101);
  const sort: SortSpec<Key>[] = [{ key: "updated_at", direction: "desc" }];
  const limit = 50;

  const baselinePage = baselinePager.take(rows, sort, limit);
  const optimizedPage = optimizedPager.take(rows, sort, limit);
  assert.deepEqual(optimizedPage, baselinePage, "1M tied-timestamp take page mismatch");
  assert.deepEqual(
    optimizedPager.encode(optimizedPage[optimizedPage.length - 1]!, sort),
    baselinePager.encode(baselinePage[baselinePage.length - 1]!, sort),
    "1M tied-timestamp take cursor mismatch",
  );

  const baselineMs = measureMedianMs(5, () => baselinePager.take(rows, sort, limit));
  const optimizedMs = measureMedianMs(5, () => optimizedPager.take(rows, sort, limit));
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);
  console.log(
    `1M tied-timestamp rows, take(limit=50): baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
  );

  // 2. 1M tied-timestamp rows: ordered(prefixSize=50, cursor)
  const cursorToken = optimizedPager.encode(optimizedPage[optimizedPage.length - 1]!, sort);
  const baselineCursor = baselinePager.decode(cursorToken, sort);
  const optimizedCursor = optimizedPager.decode(cursorToken, sort);

  const baselineNextPage = takeFromOrdered(
    baselinePager.ordered(rows, sort, limit, baselineCursor),
    limit,
  );
  const optimizedNextPage = takeFromOrdered(
    optimizedPager.ordered(rows, sort, limit, optimizedCursor),
    limit,
  );
  assert.deepEqual(
    optimizedNextPage,
    baselineNextPage,
    "1M tied-timestamp ordered(cursor) page mismatch",
  );
  assert.deepEqual(
    optimizedPager.encode(optimizedNextPage[optimizedNextPage.length - 1]!, sort),
    baselinePager.encode(baselineNextPage[baselineNextPage.length - 1]!, sort),
    "1M tied-timestamp ordered(cursor) next cursor mismatch",
  );

  const baselineCursorMs = measureMedianMs(5, () =>
    takeFromOrdered(baselinePager.ordered(rows, sort, limit, baselineCursor), limit),
  );
  const optimizedCursorMs = measureMedianMs(5, () =>
    takeFromOrdered(optimizedPager.ordered(rows, sort, limit, optimizedCursor), limit),
  );
  const cursorSpeedup = baselineCursorMs / Math.max(optimizedCursorMs, 1e-6);
  console.log(
    `1M tied-timestamp rows, ordered(limit=50, cursor): baseline=${baselineCursorMs.toFixed(2)}ms optimized=${optimizedCursorMs.toFixed(2)}ms speedup=${cursorSpeedup.toFixed(2)}x`,
  );
}

// 3 & 4. 1M string-sorted rows: take(limit=50) & ordered(prefixSize=50, cursor)
{
  const rows = buildStringSortedRows(1_000_000, 202);
  const sort: SortSpec<Key>[] = [{ key: "title", direction: "asc" }];
  const limit = 50;

  const baselinePage = baselinePager.take(rows, sort, limit);
  const optimizedPage = optimizedPager.take(rows, sort, limit);
  assert.deepEqual(optimizedPage, baselinePage, "1M string-sorted take page mismatch");
  assert.deepEqual(
    optimizedPager.encode(optimizedPage[optimizedPage.length - 1]!, sort),
    baselinePager.encode(baselinePage[baselinePage.length - 1]!, sort),
    "1M string-sorted take cursor mismatch",
  );

  const baselineMs = measureMedianMs(5, () => baselinePager.take(rows, sort, limit));
  const optimizedMs = measureMedianMs(5, () => optimizedPager.take(rows, sort, limit));
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);
  console.log(
    `1M string-sorted rows (title asc), take(limit=50): baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
  );

  const cursorToken = optimizedPager.encode(optimizedPage[optimizedPage.length - 1]!, sort);
  const baselineCursor = baselinePager.decode(cursorToken, sort);
  const optimizedCursor = optimizedPager.decode(cursorToken, sort);

  const baselineNextPage = takeFromOrdered(
    baselinePager.ordered(rows, sort, limit, baselineCursor),
    limit,
  );
  const optimizedNextPage = takeFromOrdered(
    optimizedPager.ordered(rows, sort, limit, optimizedCursor),
    limit,
  );
  assert.deepEqual(
    optimizedNextPage,
    baselineNextPage,
    "1M string-sorted ordered(cursor) page mismatch",
  );
  assert.deepEqual(
    optimizedPager.encode(optimizedNextPage[optimizedNextPage.length - 1]!, sort),
    baselinePager.encode(baselineNextPage[baselineNextPage.length - 1]!, sort),
    "1M string-sorted ordered(cursor) next cursor mismatch",
  );

  const baselineCursorMs = measureMedianMs(5, () =>
    takeFromOrdered(baselinePager.ordered(rows, sort, limit, baselineCursor), limit),
  );
  const optimizedCursorMs = measureMedianMs(5, () =>
    takeFromOrdered(optimizedPager.ordered(rows, sort, limit, optimizedCursor), limit),
  );
  const cursorSpeedup = baselineCursorMs / Math.max(optimizedCursorMs, 1e-6);
  console.log(
    `1M string-sorted rows (title asc), ordered(limit=50, cursor): baseline=${baselineCursorMs.toFixed(2)}ms optimized=${optimizedCursorMs.toFixed(2)}ms speedup=${cursorSpeedup.toFixed(2)}x`,
  );
}

// 5. 100k tied-timestamp rows: full sorted()
{
  const rows = buildTiedTimestampRows(100_000, 303);
  const sort: SortSpec<Key>[] = [{ key: "updated_at", direction: "desc" }];

  const baselineSorted = baselinePager.sorted(rows, sort);
  const optimizedSorted = optimizedPager.sorted(rows, sort);
  assert.deepEqual(optimizedSorted, baselineSorted, "100k tied-timestamp sorted() mismatch");

  const baselineMs = measureMedianMs(5, () => baselinePager.sorted(rows, sort));
  const optimizedMs = measureMedianMs(5, () => optimizedPager.sorted(rows, sort));
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);
  console.log(
    `100k tied-timestamp rows, sorted(): baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
  );
}

// 6 & 7. 1M tied-timestamp rows (UUID-style IDs): take(limit=50) & ordered(prefixSize=50, cursor)
{
  const rows = buildUuidTiedTimestampRows(1_000_000, 404);
  const sort: SortSpec<Key>[] = [{ key: "updated_at", direction: "desc" }];
  const limit = 50;

  const baselinePage = baselinePager.take(rows, sort, limit);
  const optimizedPage = optimizedPager.take(rows, sort, limit);
  assert.deepEqual(optimizedPage, baselinePage, "1M UUID tied-timestamp take page mismatch");
  assert.deepEqual(
    optimizedPager.encode(optimizedPage[optimizedPage.length - 1]!, sort),
    baselinePager.encode(baselinePage[baselinePage.length - 1]!, sort),
    "1M UUID tied-timestamp take cursor mismatch",
  );

  const baselineMs = measureMedianMs(5, () => baselinePager.take(rows, sort, limit));
  const optimizedMs = measureMedianMs(5, () => optimizedPager.take(rows, sort, limit));
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);
  console.log(
    `1M tied-timestamp rows (UUID IDs), take(limit=50): baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
  );

  const cursorToken = optimizedPager.encode(optimizedPage[optimizedPage.length - 1]!, sort);
  const baselineCursor = baselinePager.decode(cursorToken, sort);
  const optimizedCursor = optimizedPager.decode(cursorToken, sort);

  const baselineNextPage = takeFromOrdered(
    baselinePager.ordered(rows, sort, limit, baselineCursor),
    limit,
  );
  const optimizedNextPage = takeFromOrdered(
    optimizedPager.ordered(rows, sort, limit, optimizedCursor),
    limit,
  );
  assert.deepEqual(
    optimizedNextPage,
    baselineNextPage,
    "1M UUID tied-timestamp ordered(cursor) page mismatch",
  );
  assert.deepEqual(
    optimizedPager.encode(optimizedNextPage[optimizedNextPage.length - 1]!, sort),
    baselinePager.encode(baselineNextPage[baselineNextPage.length - 1]!, sort),
    "1M UUID tied-timestamp ordered(cursor) next cursor mismatch",
  );

  const baselineCursorMs = measureMedianMs(5, () =>
    takeFromOrdered(baselinePager.ordered(rows, sort, limit, baselineCursor), limit),
  );
  const optimizedCursorMs = measureMedianMs(5, () =>
    takeFromOrdered(optimizedPager.ordered(rows, sort, limit, optimizedCursor), limit),
  );
  const cursorSpeedup = baselineCursorMs / Math.max(optimizedCursorMs, 1e-6);
  console.log(
    `1M tied-timestamp rows (UUID IDs), ordered(limit=50, cursor): baseline=${baselineCursorMs.toFixed(2)}ms optimized=${optimizedCursorMs.toFixed(2)}ms speedup=${cursorSpeedup.toFixed(2)}x`,
  );
}
