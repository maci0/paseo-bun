import assert from "node:assert/strict";
import {
  reconcileOverlappingProjectedStreamItems,
  retireForPage,
  type TimelineRetirement,
  type TimelineUnit,
} from "../paseo/packages/app/src/timeline/session-stream-reducers.ts";
import type { AssistantMessageItem, StreamItem } from "../paseo/packages/app/src/types/stream.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementations from session-stream-reducers.ts
// ---------------------------------------------------------------------------

function baselineRetireRewoundStreamItems(input: {
  tail: StreamItem[];
  head: StreamItem[];
  epoch: string;
  retirement: TimelineRetirement;
}): { tail: StreamItem[]; head: StreamItem[] } {
  const { tail, head, epoch, retirement } = input;
  const isRetired = (item: StreamItem) => {
    const position = item.timelineCursor;
    return (
      position?.epoch === epoch &&
      position.anchorSeq >= retirement.retireFromSeq &&
      position.anchorSeq < retirement.seq
    );
  };
  const nextTail = tail.filter((item) => !isRetired(item));
  const nextHead = head.filter((item) => !isRetired(item));
  return {
    tail: nextTail.length === tail.length ? tail : nextTail,
    head: nextHead.length === head.length ? head : nextHead,
  };
}

function baselineRetireForPage(input: {
  payload: { epoch: string; retirements?: TimelineRetirement[] };
  tail: StreamItem[];
  head: StreamItem[];
}): { tail: StreamItem[]; head: StreamItem[] } {
  const { payload } = input;
  let held = { tail: input.tail, head: input.head };
  for (const retirement of payload.retirements ?? []) {
    held = baselineRetireRewoundStreamItems({ ...held, epoch: payload.epoch, retirement });
  }
  return held;
}

function baselineReconcileOverlappingProjectedAssistant(params: {
  tail: StreamItem[];
  head: StreamItem[];
  unit: TimelineUnit;
  epoch: string;
  currentEndSeq: number;
}): { tail: StreamItem[]; head: StreamItem[]; reconciled: boolean } {
  const { unit, currentEndSeq, epoch } = params;
  const unchanged = { tail: params.tail, head: params.head, reconciled: false };
  if (unit.event.type !== "timeline" || unit.event.item.type !== "assistant_message") {
    return unchanged;
  }

  const projectedText = unit.event.item.text;
  const projectedMessageId = unit.event.item.messageId;
  const crossesCursor = unit.sourceSeqRanges.some(
    (range) => range.startSeq <= currentEndSeq && range.endSeq > currentEndSeq,
  );
  const coversItem = (item: AssistantMessageItem) => {
    const cursor = item.timelineCursor;
    return (
      cursor?.epoch === epoch &&
      unit.sourceSeqRanges.some(
        (range) => range.startSeq <= cursor.seq && cursor.seq <= range.endSeq,
      )
    );
  };
  const bridgesSteer =
    unit.sourceSeqRanges.length > 1 &&
    projectedMessageId !== undefined &&
    unit.seqEnd > currentEndSeq &&
    unit.sourceSeqRanges.some((range) => range.endSeq <= currentEndSeq);
  if (!crossesCursor && !bridgesSteer) return unchanged;

  const matches = (item: StreamItem) => {
    if (item.kind !== "assistant_message") return false;
    if (bridgesSteer) return item.messageId === projectedMessageId && coversItem(item);
    if (projectedMessageId && item.messageId) return item.messageId === projectedMessageId;
    return projectedText.startsWith(item.text);
  };
  const findMatch = (items: StreamItem[]) => {
    const index = items.findLastIndex(matches);
    const current = items[index];
    return current?.kind === "assistant_message" ? { current, index } : null;
  };

  const headMatch = findMatch(params.head);
  const tailMatch = findMatch(params.tail);
  const match = bridgesSteer ? (tailMatch ?? headMatch) : (headMatch ?? tailMatch);
  if (!match) return unchanged;

  const messageId = projectedMessageId ?? match.current.messageId;
  const replacement: AssistantMessageItem = {
    ...match.current,
    ...(messageId !== undefined ? { messageId } : {}),
    text: projectedText,
    timestamp: unit.timestamp,
    timelineCursor: { epoch: params.epoch, seq: unit.seqEnd, anchorSeq: unit.seq },
  };
  const replaceMatch = (items: StreamItem[], index: number) => {
    const next = [...items];
    next[index] = replacement;
    return next;
  };
  const removeMatch = (items: StreamItem[], index: number) => [
    ...items.slice(0, index),
    ...items.slice(index + 1),
  ];
  if (bridgesSteer && tailMatch) {
    return {
      tail: replaceMatch(params.tail, tailMatch.index),
      head: headMatch ? removeMatch(params.head, headMatch.index) : params.head,
      reconciled: true,
    };
  }
  if (headMatch) {
    return {
      tail:
        tailMatch && coversItem(tailMatch.current)
          ? removeMatch(params.tail, tailMatch.index)
          : params.tail,
      head: replaceMatch(params.head, headMatch.index),
      reconciled: true,
    };
  }
  return {
    tail: replaceMatch(params.tail, match.index),
    head: params.head,
    reconciled: true,
  };
}

function baselineReconcileOverlappingProjectedReasoning(params: {
  tail: StreamItem[];
  head: StreamItem[];
  unit: TimelineUnit;
  currentEndSeq: number;
}): { tail: StreamItem[]; head: StreamItem[]; reconciled: boolean } {
  const { unit } = params;
  if (
    unit.event.type !== "timeline" ||
    unit.event.item.type !== "reasoning" ||
    !unit.sourceSeqRanges.some(
      (range) => range.startSeq <= params.currentEndSeq && range.endSeq > params.currentEndSeq,
    )
  ) {
    return { tail: params.tail, head: params.head, reconciled: false };
  }

  const projectedText = unit.event.item.text;
  const replaceIn = (items: StreamItem[]): StreamItem[] | null => {
    const index = items.findLastIndex(
      (item) => item.kind === "thought" && projectedText.startsWith(item.text),
    );
    const current = items[index];
    if (!current || current.kind !== "thought") return null;
    const next = [...items];
    next[index] = {
      ...current,
      text: projectedText,
      timestamp: unit.timestamp,
      status: "loading",
    };
    return next;
  };

  const nextHead = replaceIn(params.head);
  if (nextHead) return { tail: params.tail, head: nextHead, reconciled: true };
  const nextTail = replaceIn(params.tail);
  return nextTail
    ? { tail: nextTail, head: params.head, reconciled: true }
    : { tail: params.tail, head: params.head, reconciled: false };
}

function baselineReconcileOverlappingProjectedStreamItems(params: {
  tail: StreamItem[];
  head: StreamItem[];
  units: TimelineUnit[];
  epoch: string;
  currentEndSeq: number | undefined;
}): { tail: StreamItem[]; head: StreamItem[]; reconciledUnits: Set<TimelineUnit> } {
  let tail = params.tail;
  let head = params.head;
  const reconciledUnits = new Set<TimelineUnit>();
  if (params.currentEndSeq === undefined) return { tail, head, reconciledUnits };

  for (const unit of params.units) {
    let reconciled = baselineReconcileOverlappingProjectedAssistant({
      tail,
      head,
      unit,
      epoch: params.epoch,
      currentEndSeq: params.currentEndSeq,
    });
    if (!reconciled.reconciled) {
      reconciled = baselineReconcileOverlappingProjectedReasoning({
        tail,
        head,
        unit,
        currentEndSeq: params.currentEndSeq,
      });
    }
    tail = reconciled.tail;
    head = reconciled.head;
    if (reconciled.reconciled) reconciledUnits.add(unit);
  }
  return { tail, head, reconciledUnits };
}

// ---------------------------------------------------------------------------
// Synthetic workload builders
// ---------------------------------------------------------------------------

const EPOCH = "epoch-bench-1";

function buildOverlapWorkload(n: number): {
  tail: StreamItem[];
  head: StreamItem[];
  units: TimelineUnit[];
  currentEndSeq: number;
} {
  const tail: StreamItem[] = [];
  const head: StreamItem[] = [];
  const units: TimelineUnit[] = [];
  const currentEndSeq = n * 4;

  for (let i = 0; i < n; i += 1) {
    const seq = i * 2 + 1;
    const ts = new Date(1_700_000_000_000 + seq * 1000);
    const kindBucket = i % 5;

    if (kindBucket === 0) {
      // Assistant message with messageId in tail (and occasional duplicate messageId)
      const msgId = `msg-${i}`;
      tail.push({
        kind: "assistant_message",
        id: `a-tail-${i}`,
        messageId: msgId,
        text: `Prefix reply ${i}: initial chunk`,
        timestamp: ts,
        timelineCursor: { epoch: EPOCH, seq, anchorSeq: seq },
      });
      if (i % 10 === 0) {
        // Live suffix in head too so reconciliation updates head and removes covered tail copy
        head.push({
          kind: "assistant_message",
          id: `a-head-${i}`,
          messageId: msgId,
          text: `Prefix reply ${i}: initial chunk + live`,
          timestamp: new Date(ts.getTime() + 500),
          timelineCursor: { epoch: EPOCH, seq: currentEndSeq + 1, anchorSeq: seq },
        });
      }
      units.push({
        seq,
        seqEnd: currentEndSeq + i + 1,
        sourceSeqRanges: [{ startSeq: seq, endSeq: currentEndSeq + i + 1 }],
        event: {
          type: "timeline",
          provider: "claude",
          item: {
            type: "assistant_message",
            messageId: msgId,
            text: `Prefix reply ${i}: initial chunk + live + finalized projected text`,
          },
        },
        timestamp: new Date(ts.getTime() + 1000),
      });
    } else if (kindBucket === 1) {
      // Assistant message without messageId (prefix text match)
      const prefixText =
        i % 2 === 0
          ? `Short reply ${i}`
          : `Long streaming assistant prefix number ${i} with enough characters to exceed the 64-byte prefix bucket threshold`;
      tail.push({
        kind: "assistant_message",
        id: `anoid-tail-${i}`,
        text: prefixText,
        timestamp: ts,
        timelineCursor: { epoch: EPOCH, seq, anchorSeq: seq },
      });
      units.push({
        seq,
        seqEnd: currentEndSeq + i + 1,
        sourceSeqRanges: [{ startSeq: seq, endSeq: currentEndSeq + i + 1 }],
        event: {
          type: "timeline",
          provider: "claude",
          item: {
            type: "assistant_message",
            text: `${prefixText} -- extended projected continuation`,
          },
        },
        timestamp: new Date(ts.getTime() + 1000),
      });
    } else if (kindBucket === 2) {
      // Steer-bridging assistant message with multiple sourceSeqRanges
      const msgId = `steer-${i}`;
      tail.push({
        kind: "assistant_message",
        id: `steer-tail-${i}`,
        messageId: msgId,
        text: `Before steer ${i}`,
        timestamp: ts,
        timelineCursor: { epoch: EPOCH, seq, anchorSeq: seq },
      });
      head.push({
        kind: "assistant_message",
        id: `steer-head-${i}`,
        messageId: msgId,
        text: `After steer ${i}`,
        timestamp: new Date(ts.getTime() + 500),
        timelineCursor: { epoch: EPOCH, seq: currentEndSeq + i + 2, anchorSeq: seq },
      });
      units.push({
        seq,
        seqEnd: currentEndSeq + i + 2,
        sourceSeqRanges: [
          { startSeq: seq, endSeq: seq + 1 },
          { startSeq: currentEndSeq + i + 1, endSeq: currentEndSeq + i + 2 },
        ],
        event: {
          type: "timeline",
          provider: "claude",
          item: {
            type: "assistant_message",
            messageId: msgId,
            text: `Before steer ${i} + After steer ${i}`,
          },
        },
        timestamp: new Date(ts.getTime() + 1000),
      });
    } else if (kindBucket === 3) {
      // Reasoning / thought item (short and long)
      const thoughtPrefix =
        i % 2 === 0
          ? `Thinking step ${i}`
          : `Extended reasoning chain #${i} analyzing timeline reconciliation semantics across overlapping stream ranges`;
      tail.push({
        kind: "thought",
        id: `thought-tail-${i}`,
        text: thoughtPrefix,
        timestamp: ts,
        status: "loading",
        timelineCursor: { epoch: EPOCH, seq, anchorSeq: seq },
      });
      units.push({
        seq,
        seqEnd: currentEndSeq + i + 1,
        sourceSeqRanges: [{ startSeq: seq, endSeq: currentEndSeq + i + 1 }],
        event: {
          type: "timeline",
          provider: "claude",
          item: {
            type: "reasoning",
            text: `${thoughtPrefix} -> concluded`,
          },
        },
        timestamp: new Date(ts.getTime() + 1000),
      });
    } else {
      // Non-overlapping user_message filler
      tail.push({
        kind: "user_message",
        id: `u-tail-${i}`,
        text: `User prompt ${i}`,
        timestamp: ts,
        timelineCursor: { epoch: EPOCH, seq, anchorSeq: seq },
      });
    }
  }

  return { tail, head, units, currentEndSeq };
}

function buildRetirementWorkload(
  n: number,
  retirementCount: number,
): {
  tail: StreamItem[];
  head: StreamItem[];
  retirements: TimelineRetirement[];
} {
  const tail: StreamItem[] = [];
  const head: StreamItem[] = [];
  for (let i = 0; i < n; i += 1) {
    const seq = i * 2 + 1;
    tail.push({
      kind: "assistant_message",
      id: `ret-tail-${i}`,
      text: `Item ${i}`,
      timestamp: new Date(1_700_000_000_000 + seq * 1000),
      timelineCursor: { epoch: EPOCH, seq, anchorSeq: seq },
    });
  }
  const headCount = Math.max(10, Math.floor(n / 10));
  for (let i = 0; i < headCount; i += 1) {
    const seq = n * 2 + i * 2 + 1;
    head.push({
      kind: "assistant_message",
      id: `ret-head-${i}`,
      text: `Head item ${i}`,
      timestamp: new Date(1_700_000_000_000 + seq * 1000),
      timelineCursor: { epoch: EPOCH, seq, anchorSeq: seq },
    });
  }

  const retirements: TimelineRetirement[] = [];
  const span = Math.max(2, Math.floor((n * 2) / retirementCount));
  for (let r = 0; r < retirementCount; r += 1) {
    const retireFromSeq = r * span + 1;
    // Retire ~25% of each bucket, with occasional overlapping/out-of-order ranges
    const seq = retireFromSeq + Math.max(2, Math.floor(span * 0.25));
    retirements.push({ retireFromSeq, seq });
  }
  // Reverse to exercise unsorted input
  retirements.reverse();

  return { tail, head, retirements };
}

// ---------------------------------------------------------------------------
// Runner & verification
// ---------------------------------------------------------------------------

function measureMs(fn: () => void, iterations: number): number {
  const start = performance.now();
  for (let i = 0; i < iterations; i += 1) {
    fn();
  }
  return (performance.now() - start) / iterations;
}

function formatRatio(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "inf";
  return `${(beforeMs / afterMs).toFixed(2)}x`;
}

// Warm up JIT
{
  const w = buildOverlapWorkload(100);
  const b = baselineReconcileOverlappingProjectedStreamItems({
    tail: w.tail,
    head: w.head,
    units: w.units,
    epoch: EPOCH,
    currentEndSeq: w.currentEndSeq,
  });
  const o = reconcileOverlappingProjectedStreamItems({
    tail: w.tail,
    head: w.head,
    units: w.units,
    epoch: EPOCH,
    currentEndSeq: w.currentEndSeq,
  });
  assert.deepEqual(o.tail, b.tail, "warmup overlap tail mismatch");
  assert.deepEqual(o.head, b.head, "warmup overlap head mismatch");
  assert.deepEqual(o.reconciledUnits, b.reconciledUnits, "warmup overlap reconciledUnits mismatch");

  const rw = buildRetirementWorkload(100, 20);
  const rb = baselineRetireForPage({
    payload: { epoch: EPOCH, retirements: rw.retirements },
    tail: rw.tail,
    head: rw.head,
  });
  const ro = retireForPage({
    payload: { epoch: EPOCH, retirements: rw.retirements },
    tail: rw.tail,
    head: rw.head,
  });
  assert.deepEqual(ro, rb, "warmup retireForPage mismatch");
}

const SIZES = [
  { n: 200, overlapIters: 30, retireIters: 100, retirements: 25 },
  { n: 1_000, overlapIters: 10, retireIters: 40, retirements: 50 },
  { n: 3_000, overlapIters: 3, retireIters: 20, retirements: 100 },
];

console.log("=== reconcileOverlappingProjectedStreamItems ===");
for (const { n, overlapIters } of SIZES) {
  const w = buildOverlapWorkload(n);
  const tailSnapshot = w.tail.slice();
  const headSnapshot = w.head.slice();

  let baseResult: ReturnType<typeof baselineReconcileOverlappingProjectedStreamItems> | undefined;
  let optResult: ReturnType<typeof reconcileOverlappingProjectedStreamItems> | undefined;

  const baseMs = measureMs(() => {
    baseResult = baselineReconcileOverlappingProjectedStreamItems({
      tail: w.tail,
      head: w.head,
      units: w.units,
      epoch: EPOCH,
      currentEndSeq: w.currentEndSeq,
    });
  }, overlapIters);

  const optMs = measureMs(() => {
    optResult = reconcileOverlappingProjectedStreamItems({
      tail: w.tail,
      head: w.head,
      units: w.units,
      epoch: EPOCH,
      currentEndSeq: w.currentEndSeq,
    });
  }, overlapIters);

  assert.deepEqual(w.tail, tailSnapshot, `N=${n}: input tail was mutated`);
  assert.deepEqual(w.head, headSnapshot, `N=${n}: input head was mutated`);
  assert.deepEqual(optResult!.tail, baseResult!.tail, `N=${n}: overlap tail mismatch`);
  assert.deepEqual(optResult!.head, baseResult!.head, `N=${n}: overlap head mismatch`);
  assert.deepEqual(
    optResult!.reconciledUnits,
    baseResult!.reconciledUnits,
    `N=${n}: overlap reconciledUnits mismatch`,
  );

  console.log(
    `N=${String(n).padStart(5)} (units=${String(w.units.length).padStart(4)}): ` +
      `baseline=${baseMs.toFixed(3)}ms  optimized=${optMs.toFixed(3)}ms  speedup=${formatRatio(baseMs, optMs)}`,
  );
}

console.log("\n=== retireForPage (multi-retirement) ===");
for (const { n, retireIters, retirements } of SIZES) {
  const rw = buildRetirementWorkload(n, retirements);

  let baseResult: ReturnType<typeof baselineRetireForPage> | undefined;
  let optResult: ReturnType<typeof retireForPage> | undefined;

  const baseMs = measureMs(() => {
    baseResult = baselineRetireForPage({
      payload: { epoch: EPOCH, retirements: rw.retirements },
      tail: rw.tail,
      head: rw.head,
    });
  }, retireIters);

  const optMs = measureMs(() => {
    optResult = retireForPage({
      payload: { epoch: EPOCH, retirements: rw.retirements },
      tail: rw.tail,
      head: rw.head,
    });
  }, retireIters);

  assert.deepEqual(optResult, baseResult, `N=${n}: retireForPage mismatch`);

  // Verify identity stability when nothing is retired
  const noopResult = retireForPage({
    payload: { epoch: "other-epoch", retirements: rw.retirements },
    tail: rw.tail,
    head: rw.head,
  });
  assert.equal(noopResult.tail, rw.tail, `N=${n}: noop tail identity not preserved`);
  assert.equal(noopResult.head, rw.head, `N=${n}: noop head identity not preserved`);

  console.log(
    `N=${String(n).padStart(5)} (retirements=${String(retirements).padStart(3)}): ` +
      `baseline=${baseMs.toFixed(3)}ms  optimized=${optMs.toFixed(3)}ms  speedup=${formatRatio(baseMs, optMs)}`,
  );
}
