import assert from "node:assert/strict";
import { reconcilePromptWindowItems } from "../paseo/packages/app/src/timeline/session-stream-reducers.ts";
import {
  advanceTimelinePosition,
  isAgentToolCallItem,
  mergeAgentToolCallItem,
  replaceWithCanonicalStream,
  streamTimelineItemIdentity,
  upsertUserMessageAcrossStream,
  type AgentToolCallItem,
  type AssistantMessageItem,
  type CanonicalStreamReplacementInput,
  type CanonicalStreamReplacementResult,
  type CompactionItem,
  type PluginTimelineStreamItem,
  type StreamItem,
  type ThoughtItem,
  type TodoListItem,
  type UserMessageItem,
} from "../paseo/packages/app/src/types/stream.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline: reconcilePromptWindowItems
// ---------------------------------------------------------------------------

function baselineMatchesProjectedRow(existing: StreamItem, incoming: StreamItem): boolean {
  const incomingIdentity = streamTimelineItemIdentity(incoming);
  if (incomingIdentity !== null) {
    return streamTimelineItemIdentity(existing) === incomingIdentity;
  }
  if (existing.kind === "assistant_message" && incoming.kind === "assistant_message") {
    return (
      existing.messageId === incoming.messageId &&
      existing.text === incoming.text &&
      existing.timestamp.getTime() === incoming.timestamp.getTime()
    );
  }
  return (
    existing.kind === "thought" &&
    incoming.kind === "thought" &&
    existing.text === incoming.text &&
    existing.timestamp.getTime() === incoming.timestamp.getTime()
  );
}

function baselineReconcilePromptWindowItems(input: {
  hydrated: StreamItem[];
  tail: StreamItem[];
  head: StreamItem[];
}): {
  page: StreamItem[];
  tail: StreamItem[];
  head: StreamItem[];
  acknowledgedClientMessageIds: string[];
} {
  let tail = input.tail;
  let head = input.head;
  const page: StreamItem[] = [];
  const acknowledgedClientMessageIds: string[] = [];
  for (const item of input.hydrated) {
    if (item.kind !== "user_message") {
      const tailIndex = tail.findIndex((candidate) => baselineMatchesProjectedRow(candidate, item));
      const headIndex =
        tailIndex < 0
          ? head.findIndex((candidate) => baselineMatchesProjectedRow(candidate, item))
          : -1;
      const lane = tailIndex >= 0 ? tail : head;
      const index = tailIndex >= 0 ? tailIndex : headIndex;
      const existing = lane[index];
      if (index >= 0 && existing) {
        const next = [...lane];
        next[index] =
          isAgentToolCallItem(existing) && isAgentToolCallItem(item)
            ? mergeAgentToolCallItem(
                existing,
                item.payload.data,
                item.timestamp,
                item.timelineCursor,
              )
            : { ...item, id: existing.id };
        if (tailIndex >= 0) tail = next;
        else head = next;
        continue;
      }
      page.push(item);
      continue;
    }
    const reconciled = upsertUserMessageAcrossStream({
      tail,
      head,
      message: item,
      insert: "none",
      presentation: "existing",
    });
    const location = reconciled.location;
    if (!location?.matched) {
      page.push(item);
      continue;
    }
    page.push(location.message);
    if (item.clientMessageId !== undefined) {
      acknowledgedClientMessageIds.push(item.clientMessageId);
    }
    tail = reconciled.tail;
    head = reconciled.head;
    if (location.lane === "tail") {
      tail = [...tail.slice(0, location.index), ...tail.slice(location.index + 1)];
    } else {
      head = [...head.slice(0, location.index), ...head.slice(location.index + 1)];
    }
  }
  return { page, tail, head, acknowledgedClientMessageIds };
}

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline: replaceWithCanonicalStream
// ---------------------------------------------------------------------------

function baselineFindExistingAgentToolCallIndex(
  state: StreamItem[],
  callId: string,
  turnId: string | undefined,
): number {
  const normalizedTurnId = turnId || undefined;
  for (let i = 0; i < state.length; i += 1) {
    const entry = state[i]!;
    if (
      isAgentToolCallItem(entry) &&
      entry.payload.data.callId === callId &&
      (entry.turnId || undefined) === normalizedTurnId
    ) {
      return i;
    }
  }
  return -1;
}

function baselineFindExistingPluginTimelineIndex(
  state: StreamItem[],
  pluginId: string,
  pluginItemId: string,
): number {
  for (let i = 0; i < state.length; i += 1) {
    const entry = state[i]!;
    if (
      entry.kind === "plugin" &&
      entry.pluginId === pluginId &&
      entry.pluginItemId === pluginItemId
    ) {
      return i;
    }
  }
  return -1;
}

function baselineMergeRetainedLifecycleItem(
  tail: StreamItem[],
  retained: StreamItem,
): StreamItem[] | null {
  if (retained.kind === "plugin") {
    const index = baselineFindExistingPluginTimelineIndex(
      tail,
      retained.pluginId,
      retained.pluginItemId,
    );
    const existing = tail[index];
    if (index < 0 || !existing || existing.kind !== "plugin") return null;
    const next = [...tail];
    next[index] = {
      ...retained,
      ...advanceTimelinePosition(existing.timelineCursor, retained.timelineCursor),
    };
    return next;
  }
  if (!retained.timelineCursor) {
    return null;
  }
  if (isAgentToolCallItem(retained)) {
    const tailIndex = baselineFindExistingAgentToolCallIndex(
      tail,
      retained.payload.data.callId,
      retained.turnId,
    );
    const existing = tail[tailIndex];
    if (tailIndex < 0 || !existing || !isAgentToolCallItem(existing)) {
      return null;
    }
    const next = [...tail];
    next[tailIndex] = mergeAgentToolCallItem(
      existing,
      retained.payload.data,
      retained.timestamp,
      retained.timelineCursor,
    );
    return next;
  }
  if (retained.kind === "todo_list") {
    const tailIndex = tail.length - 1;
    const existing = tail[tailIndex];
    if (!existing || existing.kind !== "todo_list" || existing.provider !== retained.provider) {
      return null;
    }
    const next = [...tail];
    next[tailIndex] = {
      ...existing,
      ...advanceTimelinePosition(existing.timelineCursor, retained.timelineCursor),
      timestamp: retained.timestamp,
      items: retained.items,
    };
    return next;
  }
  if (retained.kind === "compaction" && retained.status === "completed") {
    const tailIndex = tail.findIndex(
      (item) => item.kind === "compaction" && item.status === "loading",
    );
    const existing = tail[tailIndex];
    if (tailIndex < 0 || !existing || existing.kind !== "compaction") {
      return null;
    }
    const next = [...tail];
    next[tailIndex] = {
      ...existing,
      ...advanceTimelinePosition(existing.timelineCursor, retained.timelineCursor),
      status: "completed",
      trigger: retained.trigger ?? existing.trigger,
      preTokens: retained.preTokens ?? existing.preTokens,
    };
    return next;
  }
  return null;
}

function baselineReconcileReplacementHeadAgainstTail(
  tail: StreamItem[],
  retainedHead: StreamItem[],
): { tail: StreamItem[]; head: StreamItem[] } {
  let reconciledTail = tail;
  const reconciledHeadIndexes = new Set<number>();
  for (const [headIndex, item] of retainedHead.entries()) {
    const nextTail = baselineMergeRetainedLifecycleItem(reconciledTail, item);
    if (!nextTail) {
      continue;
    }
    reconciledTail = nextTail;
    reconciledHeadIndexes.add(headIndex);
  }

  const tailIds = new Set(reconciledTail.map((item) => item.id));
  return {
    tail: reconciledTail,
    head: retainedHead.filter(
      (item, index) =>
        !reconciledHeadIndexes.has(index) &&
        (item.kind === "assistant_message" || !tailIds.has(item.id)),
    ),
  };
}

function baselineReplaceWithCanonicalStream(
  input: CanonicalStreamReplacementInput,
): CanonicalStreamReplacementResult {
  const sendingClientMessageIds = new Set(input.sendingClientMessageIds);
  const unmatchedTailMessages: Array<UserMessageItem | undefined> = input.previousTail.filter(
    (item): item is UserMessageItem =>
      item.kind === "user_message" && item.clientMessageId !== undefined,
  );
  let nextHead = input.previousHead;
  const nextTail: StreamItem[] = [];
  const acknowledgedClientMessageIds = new Set<string>();

  for (const item of input.canonical) {
    if (item.kind !== "user_message") {
      nextTail.push(item);
      continue;
    }

    const tailUpsert = upsertUserMessageAcrossStream({
      tail: unmatchedTailMessages.filter((x): x is UserMessageItem => x !== undefined),
      head: [],
      message: item,
      insert: "none",
      presentation: "existing",
    });
    if (tailUpsert.location?.matched) {
      // Mark matched in unmatchedTailMessages
      let seen = 0;
      for (let i = 0; i < unmatchedTailMessages.length; i += 1) {
        if (unmatchedTailMessages[i] !== undefined) {
          if (seen === tailUpsert.location.index) {
            unmatchedTailMessages[i] = undefined;
            break;
          }
          seen += 1;
        }
      }
      nextTail.push(tailUpsert.location.message);
      if (tailUpsert.location.message.clientMessageId) {
        acknowledgedClientMessageIds.add(tailUpsert.location.message.clientMessageId);
      }
      continue;
    }

    const headUpsert = upsertUserMessageAcrossStream({
      tail: [],
      head: nextHead,
      message: item,
      insert: "none",
      presentation: "existing",
    });
    if (headUpsert.location?.matched) {
      nextHead = [
        ...headUpsert.head.slice(0, headUpsert.location.index),
        ...headUpsert.head.slice(headUpsert.location.index + 1),
      ];
      nextTail.push(headUpsert.location.message);
      if (headUpsert.location.message.clientMessageId) {
        acknowledgedClientMessageIds.add(headUpsert.location.message.clientMessageId);
      }
      continue;
    }

    nextTail.push(item);
  }

  const retainedTailMessages: UserMessageItem[] = [];
  for (const local of unmatchedTailMessages) {
    if (!local) continue;
    const isUnreconciledLocal =
      local.clientMessageId !== undefined &&
      local.messageId === undefined &&
      local.timelineCursor === undefined;
    const preserveLocal = input.preserveContinuity
      ? isUnreconciledLocal
      : local.clientMessageId !== undefined && sendingClientMessageIds.has(local.clientMessageId);
    if (preserveLocal) {
      nextTail.push(local);
    } else if (
      input.preserveContinuity &&
      local.timelineCursor &&
      local.timelineCursor.epoch === input.canonicalCoverage.epoch &&
      (input.canonicalCoverage.endSeq === null ||
        local.timelineCursor.seq > input.canonicalCoverage.endSeq)
    ) {
      retainedTailMessages.push(local);
    }
  }
  nextHead = [...retainedTailMessages, ...nextHead];

  const canonicalTailAssistant = nextTail.at(-1);
  const retainedHead = input.preserveContinuity
    ? nextHead.filter(
        (item) =>
          !item.timelineCursor ||
          (item.timelineCursor.epoch === input.canonicalCoverage.epoch &&
            (input.canonicalCoverage.endSeq === null ||
              item.timelineCursor.seq > input.canonicalCoverage.endSeq)) ||
          (item.kind === "assistant_message" &&
            canonicalTailAssistant?.kind === "assistant_message" &&
            item.text.startsWith(canonicalTailAssistant.text)),
      )
    : nextHead.filter(
        (item) =>
          item.kind === "user_message" &&
          item.clientMessageId !== undefined &&
          sendingClientMessageIds.has(item.clientMessageId),
      );
  const { tail: reconciledTail, head: unreconciledHead } =
    baselineReconcileReplacementHeadAgainstTail(nextTail, retainedHead);
  return {
    tail: reconciledTail,
    head: unreconciledHead,
    acknowledgedClientMessageIds: [...acknowledgedClientMessageIds],
  };
}

// ---------------------------------------------------------------------------
// Synthetic workload builders
// ---------------------------------------------------------------------------

function makeToolCall(
  id: string,
  callId: string,
  seq: number,
  status: "running" | "completed" = "running",
  turnId?: string,
): AgentToolCallItem {
  return {
    kind: "tool_call",
    id,
    ...(turnId ? { turnId } : {}),
    timelineCursor: { epoch: "epoch-1", seq, anchorSeq: seq },
    timestamp: new Date(1_700_000_000_000 + seq * 1000),
    payload: {
      source: "agent",
      data: {
        provider: "claude",
        callId,
        name: "read_file",
        status,
        error: null,
        detail: { type: "unknown", input: { path: `/tmp/${callId}` }, output: null },
      },
    },
  };
}

function makePluginItem(
  id: string,
  pluginId: string,
  pluginItemId: string,
  seq: number,
): PluginTimelineStreamItem {
  return {
    kind: "plugin",
    id,
    pluginId,
    pluginItemId,
    itemKind: "card",
    version: 1,
    data: { seq },
    timelineCursor: { epoch: "epoch-1", seq, anchorSeq: seq },
    timestamp: new Date(1_700_000_000_000 + seq * 1000),
  };
}

function makeAssistantItem(
  id: string,
  seq: number,
  text: string,
  messageId?: string,
): AssistantMessageItem {
  return {
    kind: "assistant_message",
    id,
    ...(messageId ? { messageId } : {}),
    timelineCursor: { epoch: "epoch-1", seq, anchorSeq: seq },
    text,
    timestamp: new Date(1_700_000_000_000 + seq * 1000),
  };
}

function makeThoughtItem(id: string, seq: number, text: string): ThoughtItem {
  return {
    kind: "thought",
    id,
    timelineCursor: { epoch: "epoch-1", seq, anchorSeq: seq },
    text,
    timestamp: new Date(1_700_000_000_000 + seq * 1000),
    status: "ready",
  };
}

function makeUserItem(
  id: string,
  seq: number | undefined,
  text: string,
  opts?: { clientMessageId?: string; messageId?: string },
): UserMessageItem {
  return {
    kind: "user_message",
    id,
    ...(opts?.clientMessageId !== undefined ? { clientMessageId: opts.clientMessageId } : {}),
    ...(opts?.messageId !== undefined ? { messageId: opts.messageId } : {}),
    ...(seq !== undefined ? { timelineCursor: { epoch: "epoch-1", seq, anchorSeq: seq } } : {}),
    text,
    timestamp: new Date(1_700_000_000_000 + (seq ?? 0) * 1000),
  };
}

function makeCompactionItem(
  id: string,
  seq: number,
  status: "loading" | "completed",
): CompactionItem {
  return {
    kind: "compaction",
    id,
    timelineCursor: { epoch: "epoch-1", seq, anchorSeq: seq },
    status,
    timestamp: new Date(1_700_000_000_000 + seq * 1000),
  };
}

function makeTodoListItem(id: string, seq: number, label: string): TodoListItem {
  return {
    kind: "todo_list",
    id,
    provider: "claude",
    timelineCursor: { epoch: "epoch-1", seq, anchorSeq: seq },
    timestamp: new Date(1_700_000_000_000 + seq * 1000),
    items: [{ text: label, completed: false }],
    activity: { type: "created", count: 1 },
  };
}

function buildPromptWindowWorkload(size: number): {
  hydrated: StreamItem[];
  tail: StreamItem[];
  head: StreamItem[];
} {
  const tail: StreamItem[] = [];
  const head: StreamItem[] = [];
  const hydrated: StreamItem[] = [];

  for (let i = 0; i < size; i += 1) {
    const seq = i + 1;
    const mod = i % 5;
    if (mod === 0) {
      tail.push(makeToolCall(`tail-tool-${i}`, `call-${i}`, seq, "running", `turn-${i % 10}`));
    } else if (mod === 1) {
      tail.push(makePluginItem(`tail-plugin-${i}`, "p1", `item-${i}`, seq));
    } else if (mod === 2) {
      tail.push(makeAssistantItem(`tail-asst-${i}`, seq, `assistant-${i}`, `msg-${i}`));
    } else if (mod === 3) {
      tail.push(makeThoughtItem(`tail-thought-${i}`, seq, `thought-${i}`));
    } else {
      tail.push(
        makeUserItem(`tail-user-${i}`, seq, `prompt-${i}`, {
          clientMessageId: `client-${i}`,
        }),
      );
    }
  }

  const headCount = Math.max(20, Math.floor(size / 5));
  for (let i = 0; i < headCount; i += 1) {
    const seq = size + i + 1;
    if (i % 3 === 0) {
      head.push(makeToolCall(`head-tool-${i}`, `head-call-${i}`, seq, "running"));
    } else if (i % 3 === 1) {
      head.push(makePluginItem(`head-plugin-${i}`, "p2", `head-item-${i}`, seq));
    } else {
      head.push(
        makeUserItem(`head-user-${i}`, seq, `head-prompt-${i}`, {
          clientMessageId: `head-client-${i}`,
        }),
      );
    }
  }

  // Hydrated page matches ~60% tail, ~20% head, ~20% new items
  for (let i = 0; i < size; i += 1) {
    const seq = i + 1;
    const mod = i % 5;
    if (i % 5 === 4 && i < headCount) {
      hydrated.push(
        makeUserItem(`hyd-head-user-${i}`, size + i + 1, `head-prompt-${i}`, {
          clientMessageId: `head-client-${i}`,
          messageId: `server-head-${i}`,
        }),
      );
    } else if (i % 10 === 7) {
      hydrated.push(makeAssistantItem(`hyd-new-${i}`, size + headCount + i, `brand-new-${i}`));
    } else if (mod === 0) {
      hydrated.push(makeToolCall(`hyd-tool-${i}`, `call-${i}`, seq, "completed", `turn-${i % 10}`));
    } else if (mod === 1) {
      hydrated.push(makePluginItem(`hyd-plugin-${i}`, "p1", `item-${i}`, seq));
    } else if (mod === 2) {
      hydrated.push(makeAssistantItem(`hyd-asst-${i}`, seq, `assistant-${i}`, `msg-${i}`));
    } else if (mod === 3) {
      hydrated.push(makeThoughtItem(`hyd-thought-${i}`, seq, `thought-${i}`));
    } else {
      hydrated.push(
        makeUserItem(`hyd-user-${i}`, seq, `prompt-${i}`, {
          clientMessageId: `client-${i}`,
          messageId: `server-${i}`,
        }),
      );
    }
  }

  return { hydrated, tail, head };
}

function buildCanonicalReplacementWorkload(size: number): CanonicalStreamReplacementInput {
  const canonical: StreamItem[] = [];
  const previousTail: StreamItem[] = [];
  const previousHead: StreamItem[] = [];

  const canonicalEndSeq = size * 2;
  for (let i = 0; i < size; i += 1) {
    const seq = i + 1;
    const mod = i % 5;
    if (mod === 0) {
      canonical.push(makeToolCall(`canon-tool-${i}`, `call-${i}`, seq, "running", `turn-${i % 8}`));
    } else if (mod === 1) {
      canonical.push(makePluginItem(`canon-plugin-${i}`, "p1", `item-${i}`, seq));
    } else if (mod === 2) {
      canonical.push(
        makeUserItem(`canon-user-${i}`, seq, `prompt-${i}`, {
          clientMessageId: `client-${i}`,
          messageId: `msg-${i}`,
        }),
      );
      if (i % 2 === 0) {
        previousTail.push(
          makeUserItem(`prev-tail-user-${i}`, undefined, `prompt-${i}`, {
            clientMessageId: `client-${i}`,
          }),
        );
      } else {
        previousHead.push(
          makeUserItem(`prev-head-user-${i}`, undefined, `prompt-${i}`, {
            clientMessageId: `client-${i}`,
          }),
        );
      }
    } else if (mod === 3 && i % 50 === 3) {
      canonical.push(makeCompactionItem(`canon-compact-${i}`, seq, "loading"));
    } else {
      canonical.push(makeAssistantItem(`canon-asst-${i}`, seq, `reply-${i}`, `amsg-${i}`));
    }
  }
  canonical.push(makeTodoListItem("canon-todo-last", canonicalEndSeq, "step-1"));

  // Retained head lifecycle updates after canonicalEndSeq
  const headUpdates = Math.max(50, Math.floor(size / 2));
  for (let i = 0; i < headUpdates; i += 1) {
    const targetIdx = i * 2;
    const futureSeq = canonicalEndSeq + i + 1;
    if (targetIdx < size) {
      const mod = targetIdx % 5;
      if (mod === 0) {
        previousHead.push(
          makeToolCall(
            `head-tool-upd-${i}`,
            `call-${targetIdx}`,
            futureSeq,
            "completed",
            `turn-${targetIdx % 8}`,
          ),
        );
      } else if (mod === 1) {
        previousHead.push(
          makePluginItem(`head-plugin-upd-${i}`, "p1", `item-${targetIdx}`, futureSeq),
        );
      } else if (mod === 3 && targetIdx % 50 === 3) {
        previousHead.push(makeCompactionItem(`head-compact-done-${i}`, futureSeq, "completed"));
      }
    }
  }
  previousHead.push(makeTodoListItem("head-todo-upd", canonicalEndSeq + headUpdates + 1, "step-2"));

  return {
    canonical,
    previousTail,
    previousHead,
    sendingClientMessageIds: [],
    preserveContinuity: true,
    canonicalCoverage: { epoch: "epoch-1", endSeq: canonicalEndSeq },
  };
}

// ---------------------------------------------------------------------------
// Runner & verification
// ---------------------------------------------------------------------------

function measure<T>(fn: () => T): { ms: number; result: T } {
  const start = performance.now();
  const result = fn();
  return { ms: performance.now() - start, result };
}

function formatRatio(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "inf";
  return `${(beforeMs / afterMs).toFixed(1)}x`;
}

// Warm up JIT
{
  const wPrompt = buildPromptWindowWorkload(200);
  const bPrompt = baselineReconcilePromptWindowItems(wPrompt);
  const oPrompt = reconcilePromptWindowItems(wPrompt);
  assert.deepEqual(oPrompt, bPrompt, "warmup prompt-window mismatch");

  const wCanon = buildCanonicalReplacementWorkload(200);
  const bCanon = baselineReplaceWithCanonicalStream(wCanon);
  const oCanon = replaceWithCanonicalStream(wCanon);
  assert.deepEqual(oCanon, bCanon, "warmup canonical-replacement mismatch");
}

const sizes = [500, 2_000, 5_000] as const;

console.log("=== Prompt-window merge (reconcilePromptWindowItems) ===");
for (const size of sizes) {
  const workload = buildPromptWindowWorkload(size);
  const tailSnapshot = workload.tail.slice();
  const headSnapshot = workload.head.slice();

  const baseline = measure(() => baselineReconcilePromptWindowItems(workload));
  const optimized = measure(() => reconcilePromptWindowItems(workload));

  assert.deepEqual(optimized.result, baseline.result, `prompt-window size=${size} mismatch`);
  assert.deepEqual(workload.tail, tailSnapshot, `prompt-window size=${size} mutated tail`);
  assert.deepEqual(workload.head, headSnapshot, `prompt-window size=${size} mutated head`);

  console.log(
    `N=${String(size).padStart(5)}: baseline=${baseline.ms.toFixed(2)}ms  optimized=${optimized.ms.toFixed(2)}ms  speedup=${formatRatio(baseline.ms, optimized.ms)}`,
  );
}

console.log("\n=== Canonical stream replacement (replaceWithCanonicalStream) ===");
for (const size of sizes) {
  const workload = buildCanonicalReplacementWorkload(size);
  const canonicalSnapshot = workload.canonical.slice();
  const prevTailSnapshot = workload.previousTail.slice();
  const prevHeadSnapshot = workload.previousHead.slice();

  const baseline = measure(() => baselineReplaceWithCanonicalStream(workload));
  const optimized = measure(() => replaceWithCanonicalStream(workload));

  assert.deepEqual(
    optimized.result,
    baseline.result,
    `canonical-replacement size=${size} mismatch`,
  );
  assert.deepEqual(workload.canonical, canonicalSnapshot, `canonical size=${size} mutated`);
  assert.deepEqual(workload.previousTail, prevTailSnapshot, `previousTail size=${size} mutated`);
  assert.deepEqual(workload.previousHead, prevHeadSnapshot, `previousHead size=${size} mutated`);

  console.log(
    `N=${String(size).padStart(5)}: baseline=${baseline.ms.toFixed(2)}ms  optimized=${optimized.ms.toFixed(2)}ms  speedup=${formatRatio(baseline.ms, optimized.ms)}`,
  );
}
