import assert from "node:assert/strict";
import {
  collectStreamItemIds,
  mergeTimelineItemsBySeq,
} from "../paseo/packages/app/src/timeline/session-stream-reducers.ts";
import type { StreamItem } from "../paseo/packages/app/src/types/stream.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementations from session-stream-reducers.ts
// ---------------------------------------------------------------------------

function baselineCollectReservedItemIds(
  retainedTail: readonly StreamItem[],
  retainedHead: readonly StreamItem[],
): Set<string> {
  return new Set([...retainedTail, ...retainedHead].map((item) => item.id));
}

function baselineMergeTimelineItemsBySeq(
  tail: readonly StreamItem[],
  page: readonly StreamItem[],
): StreamItem[] {
  return [...tail, ...page]
    .map((item, order) => ({ item, order }))
    .sort((left, right) => {
      const leftSeq = left.item.timelineCursor?.seq ?? Number.POSITIVE_INFINITY;
      const rightSeq = right.item.timelineCursor?.seq ?? Number.POSITIVE_INFINITY;
      return leftSeq - rightSeq || left.order - right.order;
    })
    .map(({ item }) => item);
}

// ---------------------------------------------------------------------------
// Synthetic workload builders
// ---------------------------------------------------------------------------

function makeItem(id: string, seq?: number): StreamItem {
  return {
    kind: "user_message",
    id,
    text: id,
    timestamp: new Date(1_700_000_000_000 + (seq ?? 0) * 1000),
    ...(seq !== undefined ? { timelineCursor: { epoch: "epoch-1", seq, anchorSeq: seq } } : {}),
  };
}

function buildInitialTail(count: number, startSeq: number, step: number): StreamItem[] {
  const items: StreamItem[] = [];
  for (let i = 0; i < count; i += 1) {
    const seq = startSeq + i * step;
    items.push(makeItem(`tail-${i}`, seq));
  }
  return items;
}

function buildHead(count: number, startSeq: number): StreamItem[] {
  const items: StreamItem[] = [];
  for (let i = 0; i < count; i += 1) {
    items.push(makeItem(`head-${i}`, startSeq + i));
  }
  return items;
}

function buildNonOverlappingPrependPages(
  pageCount: number,
  pageSize: number,
  tailStartSeq: number,
): StreamItem[][] {
  const pages: StreamItem[][] = [];
  for (let p = 0; p < pageCount; p += 1) {
    const pageEnd = tailStartSeq - p * pageSize - 1;
    const pageStart = pageEnd - pageSize + 1;
    const page: StreamItem[] = [];
    for (let i = 0; i < pageSize; i += 1) {
      const seq = pageStart + i;
      page.push(makeItem(`prepend-p${p}-${i}`, seq));
    }
    pages.push(page);
  }
  return pages;
}

function buildOverlappingPages(
  pageCount: number,
  pageSize: number,
  tailCount: number,
  tailStartSeq: number,
  tailStep: number,
): StreamItem[][] {
  const pages: StreamItem[][] = [];
  const tailSpan = tailCount * tailStep;
  for (let p = 0; p < pageCount; p += 1) {
    const page: StreamItem[] = [];
    // Spread each page monotonically across a window that overlaps the tail,
    // including both interleaved gaps and occasional equal-seq ties.
    const windowStart =
      tailStartSeq + Math.floor(((p * 7) % pageCount) * (tailSpan / pageCount) * 0.5);
    const step = Math.max(1, Math.floor((tailSpan * 0.5) / pageSize));
    for (let i = 0; i < pageSize; i += 1) {
      const seq = windowStart + i * step + (i % 5 === 0 ? 0 : 1);
      page.push(makeItem(`overlap-p${p}-${i}`, seq));
    }
    pages.push(page);
  }
  return pages;
}

// ---------------------------------------------------------------------------
// Runner & verification
// ---------------------------------------------------------------------------

interface RunResult {
  ms: number;
  finalTail: StreamItem[];
  totalReservedIds: number;
}

function runMergePages(
  initialTail: readonly StreamItem[],
  head: readonly StreamItem[],
  pages: readonly StreamItem[][],
  collectIds: (tail: readonly StreamItem[], head: readonly StreamItem[]) => Set<string>,
  mergeItems: (tail: readonly StreamItem[], page: readonly StreamItem[]) => StreamItem[],
): RunResult {
  let tail: StreamItem[] = initialTail.slice();
  let totalReservedIds = 0;
  const start = performance.now();
  for (let i = 0; i < pages.length; i += 1) {
    const reserved = collectIds(tail, head);
    totalReservedIds += reserved.size;
    tail = mergeItems(tail, pages[i]!);
  }
  const ms = performance.now() - start;
  return { ms, finalTail: tail, totalReservedIds };
}

function assertExactOrderEquality(
  actual: readonly StreamItem[],
  expected: readonly StreamItem[],
  label: string,
): void {
  assert.equal(actual.length, expected.length, `${label}: length mismatch`);
  for (let i = 0; i < expected.length; i += 1) {
    assert.equal(
      actual[i],
      expected[i],
      `${label}: item reference mismatch at index ${i} (${actual[i]?.id} !== ${expected[i]?.id})`,
    );
  }
}

function formatRatio(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "inf";
  return `${(beforeMs / afterMs).toFixed(1)}x`;
}

// Warm up JIT
{
  const warmTail = buildInitialTail(1_000, 50_000, 2);
  const warmHead = buildHead(20, 60_000);
  const warmPrepend = buildNonOverlappingPrependPages(5, 50, 50_000);
  const warmOverlap = buildOverlappingPages(5, 50, 1_000, 50_000, 2);

  const b1 = runMergePages(
    warmTail,
    warmHead,
    warmPrepend,
    baselineCollectReservedItemIds,
    baselineMergeTimelineItemsBySeq,
  );
  const o1 = runMergePages(
    warmTail,
    warmHead,
    warmPrepend,
    collectStreamItemIds,
    mergeTimelineItemsBySeq,
  );
  assertExactOrderEquality(o1.finalTail, b1.finalTail, "warmup-prepend");

  const b2 = runMergePages(
    warmTail,
    warmHead,
    warmOverlap,
    baselineCollectReservedItemIds,
    baselineMergeTimelineItemsBySeq,
  );
  const o2 = runMergePages(
    warmTail,
    warmHead,
    warmOverlap,
    collectStreamItemIds,
    mergeTimelineItemsBySeq,
  );
  assertExactOrderEquality(o2.finalTail, b2.finalTail, "warmup-overlap");
}

const PAGE_COUNT = 50;
const PAGE_SIZE = 200;
const HEAD_SIZE = 50;

const scenarios = [
  { label: "10k tail + 50 non-overlapping prepend pages", tailSize: 10_000, mode: "prepend" },
  { label: "100k tail + 50 non-overlapping prepend pages", tailSize: 100_000, mode: "prepend" },
  { label: "10k tail + 50 overlapping interleaved pages", tailSize: 10_000, mode: "overlap" },
  { label: "100k tail + 50 overlapping interleaved pages", tailSize: 100_000, mode: "overlap" },
] as const;

for (const { label, tailSize, mode } of scenarios) {
  const tailStartSeq = 1_000_000;
  const tailStep = 2;
  const initialTail = buildInitialTail(tailSize, tailStartSeq, tailStep);
  // Add a trailing pending local submission without a cursor (realistic live tail).
  initialTail.push(makeItem("pending-submission"));
  const head = buildHead(HEAD_SIZE, tailStartSeq + tailSize * tailStep + 100);
  const pages =
    mode === "prepend"
      ? buildNonOverlappingPrependPages(PAGE_COUNT, PAGE_SIZE, tailStartSeq)
      : buildOverlappingPages(PAGE_COUNT, PAGE_SIZE, tailSize, tailStartSeq, tailStep);

  const baseline = runMergePages(
    initialTail,
    head,
    pages,
    baselineCollectReservedItemIds,
    baselineMergeTimelineItemsBySeq,
  );
  const optimized = runMergePages(
    initialTail,
    head,
    pages,
    collectStreamItemIds,
    mergeTimelineItemsBySeq,
  );

  assert.equal(optimized.totalReservedIds, baseline.totalReservedIds);
  assertExactOrderEquality(optimized.finalTail, baseline.finalTail, label);

  // Also measure pure merge (excluding reservedItemIds Set construction)
  const noopIds = () => new Set<string>();
  const baseMergeOnly = runMergePages(
    initialTail,
    head,
    pages,
    noopIds,
    baselineMergeTimelineItemsBySeq,
  );
  const optMergeOnly = runMergePages(initialTail, head, pages, noopIds, mergeTimelineItemsBySeq);
  assertExactOrderEquality(
    optMergeOnly.finalTail,
    baseMergeOnly.finalTail,
    `${label} (merge-only)`,
  );

  console.log(
    `\n=== ${label} (final ${optimized.finalTail.length.toLocaleString()} items, ${PAGE_COUNT} pages x ${PAGE_SIZE}) ===`,
  );
  console.log(
    `full (reservedIds + merge): baseline ${baseline.ms.toFixed(2)} ms | optimized ${optimized.ms.toFixed(2)} ms | speedup ${formatRatio(baseline.ms, optimized.ms)}`,
  );
  console.log(
    `merge only:                 baseline ${baseMergeOnly.ms.toFixed(2)} ms | optimized ${optMergeOnly.ms.toFixed(2)} ms | speedup ${formatRatio(baseMergeOnly.ms, optMergeOnly.ms)}`,
  );
}
