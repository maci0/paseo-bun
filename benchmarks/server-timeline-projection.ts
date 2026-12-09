import assert from "node:assert/strict";
import {
  TimelineProjection,
  selectProjectedEntriesAfter,
  type TimelineProjectionEntry,
  type TimelineSeqRange,
} from "../paseo/packages/server/src/server/agent/timeline-projection.ts";
import type { AgentTimelineRow } from "../paseo/packages/server/src/server/agent/agent-timeline-store-types.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementations from timeline-projection.ts
// ---------------------------------------------------------------------------

function baselineFirstSourceSeqInRange(
  entry: TimelineProjectionEntry,
  startSeq: number,
  endSeq: number,
): number | null {
  for (const range of entry.sourceSeqRanges) {
    const firstSeq = Math.max(range.startSeq, startSeq);
    if (firstSeq <= Math.min(range.endSeq, endSeq)) return firstSeq;
  }
  return null;
}

interface BaselineCandidate {
  entry: TimelineProjectionEntry;
  index: number;
  firstSourceSeq: number;
}

function baselineSelectProjectedEntriesAfter(input: {
  entries: readonly TimelineProjectionEntry[];
  covered?: readonly TimelineSeqRange[];
  startSeq: number;
  maxSeq: number;
  limit: number;
}): { entries: TimelineProjectionEntry[]; endSeq: number | null } {
  const eligible = input.entries
    .map((entry, index) => ({
      entry,
      index,
      firstSourceSeq: baselineFirstSourceSeqInRange(entry, input.startSeq, input.maxSeq),
    }))
    .filter((candidate): candidate is BaselineCandidate => candidate.firstSourceSeq !== null)
    .sort((left, right) => left.firstSourceSeq - right.firstSourceSeq || left.index - right.index);
  const selected = input.limit === 0 ? eligible : eligible.slice(0, input.limit);
  const selectedEntries = selected
    .sort((left, right) => left.index - right.index)
    .map((candidate) => candidate.entry);
  const covered = input.covered ?? [];
  if (selectedEntries.length === 0 && covered.length === 0) return { entries: [], endSeq: null };

  const selectedRanges = [
    ...selectedEntries.flatMap((entry) => entry.sourceSeqRanges),
    ...covered,
  ].sort((left, right) => left.startSeq - right.startSeq || left.endSeq - right.endSeq);
  let endSeq = input.startSeq - 1;
  for (const range of selectedRanges) {
    if (range.endSeq <= endSeq) continue;
    if (range.startSeq > endSeq + 1) break;
    endSeq = Math.min(range.endSeq, input.maxSeq);
  }

  return {
    entries: selectedEntries,
    endSeq: endSeq >= input.startSeq ? endSeq : null,
  };
}

function baselineBuildSourceRanges(
  rows: readonly TimelineProjectionEntry[],
): { startSeq: number; endSeq: number; rowIndex: number }[] {
  const sourceRanges: { startSeq: number; endSeq: number; rowIndex: number }[] = [];
  for (const [rowIndex, row] of rows.entries()) {
    for (const range of row.sourceSeqRanges) sourceRanges.push({ ...range, rowIndex });
  }
  sourceRanges.sort((a, b) => a.startSeq - b.startSeq);
  return sourceRanges;
}

function optimizedBuildSourceRanges(
  rows: readonly TimelineProjectionEntry[],
): { startSeq: number; endSeq: number; rowIndex: number }[] {
  const sourceRanges: { startSeq: number; endSeq: number; rowIndex: number }[] = [];
  let prevStartSeq = Number.NEGATIVE_INFINITY;
  let needsSort = false;
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const ranges = rows[rowIndex].sourceSeqRanges;
    for (let j = 0; j < ranges.length; j++) {
      const range = ranges[j];
      if (range.startSeq < prevStartSeq) needsSort = true;
      prevStartSeq = range.startSeq;
      sourceRanges.push({
        startSeq: range.startSeq,
        endSeq: range.endSeq,
        rowIndex,
      });
    }
  }
  if (needsSort) {
    sourceRanges.sort((a, b) => a.startSeq - b.startSeq);
  }
  return sourceRanges;
}

// ---------------------------------------------------------------------------
// Synthetic workload builders
// ---------------------------------------------------------------------------

function buildOrderedEntries(count: number): TimelineProjectionEntry[] {
  const entries: TimelineProjectionEntry[] = [];
  for (let i = 0; i < count; i++) {
    const startSeq = i * 2 + 1;
    const endSeq = startSeq + 1;
    entries.push({
      item: { type: "user_message", text: `msg-${i}` },
      timestamp: "2026-02-13T00:00:00.000Z",
      seqStart: startSeq,
      seqEnd: endSeq,
      sourceSeqRanges: [{ startSeq, endSeq }],
      collapsed: [],
    });
  }
  return entries;
}

function buildInterleavedEntries(count: number): TimelineProjectionEntry[] {
  // Simulates wide tool-lifecycle entries with discontiguous source ranges
  // interleaved among regular messages, causing non-monotonic firstSourceSeq
  // when queried from a mid-timeline cursor.
  const entries: TimelineProjectionEntry[] = [];
  let seq = 1;
  for (let i = 0; i < count; i++) {
    if (i % 16 === 0 && i + 32 < count) {
      const s1 = seq;
      const s2 = seq + 40;
      entries.push({
        item: { type: "user_message", text: `wide-${i}` },
        timestamp: "2026-02-13T00:00:00.000Z",
        seqStart: s1,
        seqEnd: s2,
        sourceSeqRanges: [
          { startSeq: s1, endSeq: s1 },
          { startSeq: s2, endSeq: s2 },
        ],
        collapsed: ["tool_lifecycle"],
      });
      seq += 1;
    } else {
      const s = seq;
      entries.push({
        item: { type: "user_message", text: `msg-${i}` },
        timestamp: "2026-02-13T00:00:00.000Z",
        seqStart: s,
        seqEnd: s,
        sourceSeqRanges: [{ startSeq: s, endSeq: s }],
        collapsed: [],
      });
      seq += 1;
    }
  }
  // Also swap a few adjacent blocks so firstSourceSeq is genuinely out-of-order
  for (let i = 10; i + 5 < count; i += 25) {
    const tmp = entries[i];
    entries[i] = entries[i + 5];
    entries[i + 5] = tmp;
  }
  return entries;
}

function assertSelectionEquivalent(
  actual: { entries: TimelineProjectionEntry[]; endSeq: number | null },
  expected: { entries: TimelineProjectionEntry[]; endSeq: number | null },
  label: string,
): void {
  assert.equal(actual.endSeq, expected.endSeq, `${label}: endSeq mismatch`);
  assert.equal(actual.entries.length, expected.entries.length, `${label}: entries length mismatch`);
  for (let i = 0; i < expected.entries.length; i++) {
    assert.equal(
      actual.entries[i],
      expected.entries[i],
      `${label}: entry reference mismatch at index ${i}`,
    );
  }
}

function formatRatio(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "inf";
  return `${(beforeMs / afterMs).toFixed(1)}x`;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >>> 1];
}

// ---------------------------------------------------------------------------
// Warmup
// ---------------------------------------------------------------------------
{
  const warmOrdered = buildOrderedEntries(2_000);
  const warmInterleaved = buildInterleavedEntries(2_000);
  for (const entries of [warmOrdered, warmInterleaved]) {
    for (const limit of [40, 0]) {
      const input = { entries, startSeq: 1, maxSeq: 10_000, limit };
      const base = baselineSelectProjectedEntriesAfter(input);
      const opt = selectProjectedEntriesAfter(input);
      assertSelectionEquivalent(opt, base, `warmup limit=${limit}`);
    }
  }
  const warmRows: AgentTimelineRow[] = Array.from({ length: 1_000 }, (_, i) => ({
    seq: i + 1,
    timestamp: "2026-02-13T00:00:00.000Z",
    item: { type: "user_message", text: `row-${i}` },
  }));
  const proj = new TimelineProjection(warmRows);
  assert.equal(proj.size, 1_000);
}

// ---------------------------------------------------------------------------
// Benchmark 1: selectProjectedEntriesAfter (100k and 1M entries)
// ---------------------------------------------------------------------------

console.log("=== selectProjectedEntriesAfter ===");
const scenarios = [
  { label: "100k ordered, limit=40", count: 100_000, interleaved: false, limit: 40, runs: 5 },
  { label: "100k ordered, limit=0", count: 100_000, interleaved: false, limit: 0, runs: 5 },
  { label: "100k interleaved, limit=40", count: 100_000, interleaved: true, limit: 40, runs: 5 },
  { label: "100k interleaved, limit=0", count: 100_000, interleaved: true, limit: 0, runs: 5 },
  { label: "1M ordered, limit=40", count: 1_000_000, interleaved: false, limit: 40, runs: 3 },
  { label: "1M ordered, limit=0", count: 1_000_000, interleaved: false, limit: 0, runs: 3 },
  { label: "1M interleaved, limit=40", count: 1_000_000, interleaved: true, limit: 40, runs: 3 },
  { label: "1M interleaved, limit=0", count: 1_000_000, interleaved: true, limit: 0, runs: 3 },
] as const;

for (const { label, count, interleaved, limit, runs } of scenarios) {
  const entries = interleaved ? buildInterleavedEntries(count) : buildOrderedEntries(count);
  const maxSeq = count * 2 + 100;
  const startSeq = Math.floor(count * 0.25);
  const input = { entries, startSeq, maxSeq, limit };

  const baseTimes: number[] = [];
  const optTimes: number[] = [];
  let lastBase: { entries: TimelineProjectionEntry[]; endSeq: number | null } | null = null;
  let lastOpt: { entries: TimelineProjectionEntry[]; endSeq: number | null } | null = null;

  for (let r = 0; r < runs; r++) {
    const t0 = performance.now();
    lastBase = baselineSelectProjectedEntriesAfter(input);
    baseTimes.push(performance.now() - t0);

    const t1 = performance.now();
    lastOpt = selectProjectedEntriesAfter(input);
    optTimes.push(performance.now() - t1);
  }

  assertSelectionEquivalent(lastOpt!, lastBase!, label);

  const baseMed = median(baseTimes);
  const optMed = median(optTimes);
  console.log(
    `${label}: baseline=${baseMed.toFixed(2)}ms optimized=${optMed.toFixed(2)}ms (${formatRatio(baseMed, optMed)}) [selected=${lastOpt!.entries.length}, endSeq=${lastOpt!.endSeq}]`,
  );
}

// ---------------------------------------------------------------------------
// Benchmark 2: TimelineProjection constructor sourceRanges build/sort
// ---------------------------------------------------------------------------

console.log("\n=== TimelineProjection sourceRanges build (constructor tail) ===");
for (const count of [100_000, 1_000_000]) {
  const ordered = buildOrderedEntries(count);
  const runs = count === 1_000_000 ? 3 : 5;
  const baseTimes: number[] = [];
  const optTimes: number[] = [];

  for (let r = 0; r < runs; r++) {
    const t0 = performance.now();
    const baseRanges = baselineBuildSourceRanges(ordered);
    baseTimes.push(performance.now() - t0);

    const t1 = performance.now();
    const optRanges = optimizedBuildSourceRanges(ordered);
    optTimes.push(performance.now() - t1);

    if (r === 0) {
      assert.equal(optRanges.length, baseRanges.length);
      assert.deepEqual(optRanges[0], baseRanges[0]);
      assert.deepEqual(optRanges.at(-1), baseRanges.at(-1));
    }
  }

  const baseMed = median(baseTimes);
  const optMed = median(optTimes);
  console.log(
    `${count.toLocaleString()} ordered sourceRanges: baseline=${baseMed.toFixed(2)}ms optimized=${optMed.toFixed(2)}ms (${formatRatio(baseMed, optMed)})`,
  );
}
