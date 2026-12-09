import assert from "node:assert/strict";
import { PersistedDraftStoreSchema } from "../paseo/packages/app/src/stores/draft-store/migration.ts";
import {
  createDraftPersistSerializer,
  createDraftPersistWriteSchema,
} from "../paseo/packages/app/src/stores/draft-store/persistence.ts";
import {
  CanonicalDraftInputSchema,
  collectReferencedAttachmentIdsFromState,
  collectSessionsUserImageIds,
  DRAFT_STORE_VERSION,
  editDraftRecordText,
  FINALIZED_DRAFT_TTL_MS,
  pruneFinalizedDraftRecords,
  type DraftRecord,
  type DraftStoreState,
  type SessionStreamsLike,
  type StreamItemLike,
} from "../paseo/packages/app/src/stores/draft-store/state.ts";

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function measure(iterations: number, warmup: number, fn: (index: number) => void): number {
  const samples: number[] = [];
  for (let i = 0; i < iterations + warmup; i += 1) {
    const start = performance.now();
    fn(i);
    const elapsed = performance.now() - start;
    if (i >= warmup) {
      samples.push(elapsed);
    }
  }
  return median(samples);
}

function buildDrafts(count: number): Record<string, DraftRecord> {
  const drafts: Record<string, DraftRecord> = {};
  for (let i = 0; i < count; i += 1) {
    const hasImage = i % 20 === 0;
    drafts[`agent:${i}`] = {
      input: {
        text: `Draft message ${i}`,
        attachments: hasImage
          ? [
              {
                kind: "image",
                metadata: {
                  id: `img-${i}`,
                  mimeType: "image/png",
                  storageType: "desktop-file",
                  storageKey: `/tmp/img-${i}.png`,
                  fileName: `shot-${i}.png`,
                  byteSize: 1024,
                  createdAt: 1_000 + i,
                },
              },
            ]
          : [],
      },
      lifecycle: i % 50 === 0 ? "sent" : "active",
      updatedAt: 100_000 + i,
      version: 1,
    };
  }
  return drafts;
}

function baselineCollectReferencedAttachmentIds(state: DraftStoreState): Set<string> {
  const referencedIds = new Set<string>();
  for (const draftRecord of Object.values(state.drafts)) {
    if (draftRecord.lifecycle !== "active") continue;
    if (!CanonicalDraftInputSchema.safeParse(draftRecord.input).success) continue;
    for (const attachment of draftRecord.input.attachments) {
      if (attachment.kind === "image") {
        referencedIds.add(attachment.metadata.id);
      }
    }
  }
  const modalRecord = state.createModalDraft;
  if (modalRecord?.lifecycle === "active" && CanonicalDraftInputSchema.safeParse(modalRecord.input).success) {
    for (const attachment of modalRecord.input.attachments) {
      if (attachment.kind === "image") {
        referencedIds.add(attachment.metadata.id);
      }
    }
  }
  return referencedIds;
}

function baselinePruneFinalizedDraftRecords(input: {
  drafts: Record<string, DraftRecord>;
  nowMs: number;
}): Record<string, DraftRecord> {
  let changed = false;
  const next: Record<string, DraftRecord> = {};
  for (const [draftKey, record] of Object.entries(input.drafts)) {
    if (record.lifecycle !== "active" && input.nowMs - record.updatedAt >= FINALIZED_DRAFT_TTL_MS) {
      changed = true;
      continue;
    }
    next[draftKey] = record;
  }
  return changed ? next : input.drafts;
}

function baselineCollectSessionsUserImageIds(
  sessions: Record<string, SessionStreamsLike>,
  referencedIds: Set<string>,
): void {
  for (const session of Object.values(sessions)) {
    for (const streams of [session.agentStreamTail, session.agentStreamHead]) {
      for (const stream of streams.values()) {
        for (const item of stream) {
          if (item.kind !== "user_message") continue;
          for (const image of item.images ?? []) {
            referencedIds.add(image.id);
          }
        }
      }
    }
  }
}

function buildSessions(agentCount: number, itemsPerAgent: number): Record<string, SessionStreamsLike> {
  const tail = new Map<string, StreamItemLike[]>();
  const head = new Map<string, StreamItemLike[]>();
  for (let a = 0; a < agentCount; a += 1) {
    const items: StreamItemLike[] = [];
    for (let i = 0; i < itemsPerAgent; i += 1) {
      if (i % 10 === 0) {
        items.push({
          kind: "user_message",
          images: i % 100 === 0 ? [{ id: `stream-img-${a}-${i}` }] : undefined,
        });
      } else {
        items.push({ kind: "assistant_message" });
      }
    }
    tail.set(`agent-${a}`, items);
    head.set(`agent-${a}`, [{ kind: "assistant_message" }]);
  }
  return { server1: { agentStreamTail: tail, agentStreamHead: head } };
}

function measureWithSetup<T>(
  iterations: number,
  warmup: number,
  setup: (index: number) => T,
  fn: (input: T, index: number) => void,
): number {
  const samples: number[] = [];
  for (let i = 0; i < iterations + warmup; i += 1) {
    const input = setup(i);
    const start = performance.now();
    fn(input, i);
    const elapsed = performance.now() - start;
    if (i >= warmup) {
      samples.push(elapsed);
    }
  }
  return median(samples);
}

const counts = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [10_000, 100_000];

for (const count of counts) {
  assert(Number.isSafeInteger(count) && count > 0);
  const drafts = buildDrafts(count);
  const state: DraftStoreState = { drafts, createModalDraft: null };
  const iterations = count >= 100_000 ? 7 : 15;
  const warmup = count >= 100_000 ? 2 : 4;

  // 1. Persist flush (validate + serialize after single draft edit)
  const writeSchema = createDraftPersistWriteSchema();
  const serialize = createDraftPersistSerializer();
  // Prime caches once with initial state (simulates steady-state typing flush)
  const initialParsed = writeSchema.parse(state);
  serialize({ state: initialParsed, version: DRAFT_STORE_VERSION });

  const makeEditedState = (i: number): DraftStoreState => ({
    drafts: {
      ...drafts,
      "agent:1": editDraftRecordText(drafts["agent:1"], `Draft edited ${i}`, 200_000 + i),
    },
    createModalDraft: null,
  });

  let baseJson = "";
  const persistBaselineMs = measureWithSetup(
    iterations,
    warmup,
    makeEditedState,
    (nextState) => {
      const parsed = PersistedDraftStoreSchema.parse(nextState);
      baseJson = JSON.stringify({ state: parsed, version: DRAFT_STORE_VERSION });
    },
  );

  let optJson = "";
  const persistOptimizedMs = measureWithSetup(
    iterations,
    warmup,
    makeEditedState,
    (nextState) => {
      const parsed = writeSchema.parse(nextState);
      optJson = serialize({ state: parsed, version: DRAFT_STORE_VERSION });
    },
  );
  assert.equal(optJson, baseJson, "Persist JSON output must match baseline exactly");

  console.log(
    JSON.stringify({
      benchmark: "persist-flush-single-edit",
      drafts: count,
      baselineMs: Number(persistBaselineMs.toFixed(3)),
      optimizedMs: Number(persistOptimizedMs.toFixed(3)),
      speedup: Number((persistBaselineMs / Math.max(persistOptimizedMs, 1e-6)).toFixed(1)),
    }),
  );

  // 2. collectReferencedAttachmentIdsFromState
  let baseRefs = new Set<string>();
  const collectBaselineMs = measure(iterations, warmup, () => {
    baseRefs = baselineCollectReferencedAttachmentIds(state);
  });

  let optRefsWarm = new Set<string>();
  const collectOptimizedWarmMs = measure(iterations, warmup, () => {
    optRefsWarm = collectReferencedAttachmentIdsFromState(state);
  });
  assert.deepEqual([...optRefsWarm].sort(), [...baseRefs].sort());

  let optRefsEdited = new Set<string>();
  const collectOptimizedEditedMs = measureWithSetup(
    iterations,
    warmup,
    makeEditedState,
    (nextState) => {
      optRefsEdited = collectReferencedAttachmentIdsFromState(nextState);
    },
  );
  assert.deepEqual([...optRefsEdited].sort(), [...baseRefs].sort());

  console.log(
    JSON.stringify({
      benchmark: "collect-referenced-attachments",
      drafts: count,
      baselineMs: Number(collectBaselineMs.toFixed(3)),
      optimizedAfterEditMs: Number(collectOptimizedEditedMs.toFixed(3)),
      optimizedWarmMs: Number(collectOptimizedWarmMs.toFixed(4)),
      speedupAfterEdit: Number(
        (collectBaselineMs / Math.max(collectOptimizedEditedMs, 1e-6)).toFixed(1),
      ),
      speedupWarm: Number((collectBaselineMs / Math.max(collectOptimizedWarmMs, 1e-6)).toFixed(1)),
    }),
  );

  // 3. pruneFinalizedDraftRecords (no-op when nothing expired)
  const nowMs = 150_000;
  const pruneBaselineMs = measure(iterations, warmup, () => {
    const res = baselinePruneFinalizedDraftRecords({ drafts, nowMs });
    assert.equal(res, drafts);
  });

  const pruneOptimizedWarmMs = measure(iterations, warmup, () => {
    const res = pruneFinalizedDraftRecords({ drafts, nowMs });
    assert.equal(res, drafts);
  });

  const pruneOptimizedColdMs = measureWithSetup(
    iterations,
    warmup,
    () => ({ ...drafts }),
    (freshDrafts, i) => {
      const res = pruneFinalizedDraftRecords({ drafts: freshDrafts, nowMs: nowMs + i });
      assert.equal(res, freshDrafts);
    },
  );

  console.log(
    JSON.stringify({
      benchmark: "prune-finalized-noop",
      drafts: count,
      baselineMs: Number(pruneBaselineMs.toFixed(3)),
      optimizedColdMs: Number(pruneOptimizedColdMs.toFixed(3)),
      optimizedWarmMs: Number(pruneOptimizedWarmMs.toFixed(4)),
      speedupCold: Number((pruneBaselineMs / Math.max(pruneOptimizedColdMs, 1e-6)).toFixed(1)),
      speedupWarm: Number((pruneBaselineMs / Math.max(pruneOptimizedWarmMs, 1e-6)).toFixed(1)),
    }),
  );
}

// 4. Attachment GC session stream scan (100 agents × 1,000 items = 100,000 StreamItems)
{
  const agentCount = 100;
  const itemsPerAgent = 1_000;
  const sessions = buildSessions(agentCount, itemsPerAgent);
  const totalItems = agentCount * (itemsPerAgent + 1);

  let baseStreamRefs = new Set<string>();
  const gcBaselineMs = measure(15, 4, () => {
    baseStreamRefs = new Set<string>();
    baselineCollectSessionsUserImageIds(sessions, baseStreamRefs);
  });

  let optStreamRefs = new Set<string>();
  const gcOptimizedWarmMs = measure(15, 4, () => {
    optStreamRefs = new Set<string>();
    collectSessionsUserImageIds(sessions, optStreamRefs);
  });
  assert.deepEqual([...optStreamRefs].sort(), [...baseStreamRefs].sort());

  // 1 agent appends a new message while 99 agents stay unchanged
  const gcOptimizedSingleAgentUpdateMs = measureWithSetup(
    15,
    4,
    (i) => {
      const baseTail = sessions.server1.agentStreamTail;
      const prevAgentStream = baseTail.get("agent-0")!;
      const nextTail = new Map(baseTail);
      nextTail.set("agent-0", [
        ...prevAgentStream,
        { kind: "user_message", images: [{ id: `new-img-${i}` }] },
      ]);
      return {
        server1: {
          agentStreamTail: nextTail,
          agentStreamHead: sessions.server1.agentStreamHead,
        },
      } satisfies Record<string, SessionStreamsLike>;
    },
    (nextSessions, i) => {
      const refs = new Set<string>();
      collectSessionsUserImageIds(nextSessions, refs);
      assert.equal(refs.has(`new-img-${i}`), true);
      assert.equal(refs.size, baseStreamRefs.size + 1);
    },
  );

  console.log(
    JSON.stringify({
      benchmark: "attachment-gc-stream-scan",
      streamItems: totalItems,
      baselineMs: Number(gcBaselineMs.toFixed(3)),
      optimizedSingleAgentUpdateMs: Number(gcOptimizedSingleAgentUpdateMs.toFixed(3)),
      optimizedWarmMs: Number(gcOptimizedWarmMs.toFixed(4)),
      speedupSingleAgentUpdate: Number(
        (gcBaselineMs / Math.max(gcOptimizedSingleAgentUpdateMs, 1e-6)).toFixed(1),
      ),
      speedupWarm: Number((gcBaselineMs / Math.max(gcOptimizedWarmMs, 1e-6)).toFixed(1)),
    }),
  );
}
