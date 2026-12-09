import assert from "node:assert/strict";
import {
  type CollectionReducer,
  type CollectionState,
  createCollectionReducer,
} from "../paseo/packages/client/src/sync/collection-reducer";
import {
  defineSyncCollection,
  type SyncCollectionDelta,
  type SyncCollectionDescriptor,
  type SyncCollectionSnapshot,
  type SyncResponseMeta,
  type SyncUpdatePayload,
} from "../paseo/packages/protocol/src/sync/descriptor";

interface BenchItem {
  id: string;
  priority: number;
  updatedAt: number;
  label: string;
}

interface BenchMeta {
  revision: number;
  held: boolean;
}

const RESPONSE_META: SyncResponseMeta = {
  cursor: "1",
  mode: "snapshot",
  hasMore: false,
};

const LIVE_FRAME: SyncUpdatePayload<SyncCollectionDelta<BenchItem, BenchMeta>> = {
  cursor: "1",
  event: { upserts: [], removals: [] },
};

const BenchCollection = defineSyncCollection<"bench.items", undefined, BenchItem, BenchMeta>({
  prefix: "bench.items",
  key: () => "default",
  itemId: (item) => item.id,
  compare: (left, right) => {
    const priorityDiff = left.priority - right.priority;
    if (priorityDiff !== 0) return priorityDiff;
    if (left.id < right.id) return -1;
    if (left.id > right.id) return 1;
    return 0;
  },
});

/** Pre-optimization createCollectionReducer algorithm for head-to-head benchmarking. */
function createBaselineCollectionReducer<TItem, TMeta>(
  resource: SyncCollectionDescriptor<string, never, TItem, TMeta>,
): CollectionReducer<TItem, TMeta> {
  const versions = new WeakMap<CollectionState<TItem, TMeta>, ReadonlyMap<string, number>>();

  const build = (
    byId: Map<string, TItem>,
    seqById: Map<string, number>,
    meta: TMeta,
  ): CollectionState<TItem, TMeta> => {
    const items = Array.from(byId.values());
    if (resource.compare) items.sort(resource.compare);
    const state: CollectionState<TItem, TMeta> = { items, byId, meta };
    versions.set(state, seqById);
    return state;
  };

  const applyChanges = (
    state: CollectionState<TItem, TMeta>,
    delta: SyncCollectionDelta<TItem, TMeta>,
  ): CollectionState<TItem, TMeta> => {
    const byId = new Map(state.byId);
    const seqById = new Map(versions.get(state));
    let changed = false;
    const isNewer = (id: string, seq: number) => seq > (seqById.get(id) ?? 0);
    for (const removal of delta.removals) {
      if (!isNewer(removal.id, removal.seq)) continue;
      seqById.set(removal.id, removal.seq);
      changed = byId.delete(removal.id) || changed;
    }
    for (const { seq, value } of delta.upserts) {
      const id = resource.itemId(value);
      if (!isNewer(id, seq)) continue;
      seqById.set(id, seq);
      byId.set(id, value);
      changed = true;
    }
    const meta = delta.meta === undefined ? state.meta : delta.meta;
    if (!changed && meta === state.meta) return state;
    return build(byId, seqById, meta);
  };

  return {
    applySnapshot: (snapshot) =>
      build(
        new Map(snapshot.items.map(({ value }) => [resource.itemId(value), value])),
        new Map(snapshot.items.map(({ seq, value }) => [resource.itemId(value), seq])),
        snapshot.meta,
      ),
    applyDelta: (state, delta) => applyChanges(state, delta),
    applyLive: (state, event) => applyChanges(state, event),
  };
}

function createPrng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildSnapshot(count: number, seed: number): SyncCollectionSnapshot<BenchItem, BenchMeta> {
  const rng = createPrng(seed);
  const items: SyncCollectionSnapshot<BenchItem, BenchMeta>["items"] = [];
  for (let i = 0; i < count; i += 1) {
    const id = `item-${String(i).padStart(6, "0")}`;
    items.push({
      seq: i + 1,
      value: {
        id,
        priority: Math.floor(rng() * 1_000_000),
        updatedAt: i,
        label: `initial-${i}`,
      },
    });
  }
  return { meta: { revision: 0, held: false }, items };
}

function median(values: number[]): number {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function bench<T>(fn: () => T, runs: number): { ms: number; result: T } {
  const samples: number[] = [];
  let result!: T;
  for (let i = 0; i < runs; i += 1) {
    const t0 = performance.now();
    result = fn();
    samples.push(performance.now() - t0);
  }
  return { ms: median(samples), result };
}

function formatMs(ms: number): string {
  return ms < 1 ? `${(ms * 1000).toFixed(1)} µs` : `${ms.toFixed(2)} ms`;
}

function report(name: string, baseMs: number, optMs: number): void {
  const speedup = baseMs / optMs;
  console.log(
    `${name}\n  baseline:  ${formatMs(baseMs)}\n  optimized: ${formatMs(optMs)}\n  speedup:   ${speedup.toFixed(2)}x`,
  );
}

function buildStaleDeltas(
  snapshot: SyncCollectionSnapshot<BenchItem, BenchMeta>,
  count: number,
): SyncCollectionDelta<BenchItem, BenchMeta>[] {
  const deltas: SyncCollectionDelta<BenchItem, BenchMeta>[] = [];
  const size = snapshot.items.length;
  for (let i = 0; i < count; i += 1) {
    const existing = snapshot.items[(i * 97) % size]!;
    deltas.push({
      upserts: [{ seq: existing.seq, value: existing.value }],
      removals: [{ id: existing.value.id, seq: Math.max(1, existing.seq - 1) }],
    });
  }
  return deltas;
}

function buildMetaDeltas(count: number): SyncCollectionDelta<BenchItem, BenchMeta>[] {
  const deltas: SyncCollectionDelta<BenchItem, BenchMeta>[] = [];
  for (let i = 0; i < count; i += 1) {
    deltas.push({
      upserts: [],
      removals: [],
      meta: { revision: i + 1, held: i % 2 === 0 },
    });
  }
  return deltas;
}

function buildLiveDeltas(
  snapshot: SyncCollectionSnapshot<BenchItem, BenchMeta>,
  count: number,
  seed: number,
): SyncCollectionDelta<BenchItem, BenchMeta>[] {
  const rng = createPrng(seed);
  const size = snapshot.items.length;
  let seq = size + 1;
  const deltas: SyncCollectionDelta<BenchItem, BenchMeta>[] = [];
  for (let i = 0; i < count; i += 1) {
    const mode = i % 4;
    if (mode === 0) {
      const id = `live-${String(i).padStart(6, "0")}`;
      deltas.push({
        upserts: [
          {
            seq: seq++,
            value: {
              id,
              priority: Math.floor(rng() * 1_000_000),
              updatedAt: seq,
              label: `new-${i}`,
            },
          },
        ],
        removals: [],
      });
    } else if (mode === 1) {
      const idx = Math.floor(rng() * size);
      const id = `item-${String(idx).padStart(6, "0")}`;
      deltas.push({
        upserts: [
          {
            seq: seq++,
            value: {
              id,
              priority: Math.floor(rng() * 1_000_000),
              updatedAt: seq,
              label: `upd-${i}`,
            },
          },
        ],
        removals: [],
      });
    } else if (mode === 2) {
      const idx = Math.floor(rng() * size);
      const existing = snapshot.items[idx]!.value;
      deltas.push({
        upserts: [{ seq: seq++, value: { ...existing, updatedAt: seq, label: `inplace-${i}` } }],
        removals: [],
      });
    } else {
      const idx = Math.floor(rng() * size);
      const id = `item-${String(idx).padStart(6, "0")}`;
      deltas.push({ upserts: [], removals: [{ id, seq: seq++ }] });
    }
  }
  return deltas;
}

function buildMultiDeltas(
  snapshot: SyncCollectionSnapshot<BenchItem, BenchMeta>,
  count: number,
  opsPerDelta: number,
  seed: number,
): SyncCollectionDelta<BenchItem, BenchMeta>[] {
  const rng = createPrng(seed);
  const size = snapshot.items.length;
  let seq = size + 1;
  const deltas: SyncCollectionDelta<BenchItem, BenchMeta>[] = [];
  for (let i = 0; i < count; i += 1) {
    const upserts: SyncCollectionDelta<BenchItem, BenchMeta>["upserts"] = [];
    const removals: SyncCollectionDelta<BenchItem, BenchMeta>["removals"] = [];
    for (let k = 0; k < opsPerDelta; k += 1) {
      const roll = rng();
      if (roll < 0.25) {
        const idx = Math.floor(rng() * size);
        removals.push({ id: `item-${String(idx).padStart(6, "0")}`, seq: seq++ });
      } else if (roll < 0.5) {
        upserts.push({
          seq: seq++,
          value: {
            id: `multi-${i}-${k}`,
            priority: Math.floor(rng() * 1_000_000),
            updatedAt: seq,
            label: `mnew-${i}-${k}`,
          },
        });
      } else {
        const idx = Math.floor(rng() * size);
        upserts.push({
          seq: seq++,
          value: {
            id: `item-${String(idx).padStart(6, "0")}`,
            priority: Math.floor(rng() * 1_000_000),
            updatedAt: seq,
            label: `mupd-${i}-${k}`,
          },
        });
      }
    }
    deltas.push({ upserts, removals });
  }
  return deltas;
}

function runDeltaLoop(
  reducer: CollectionReducer<BenchItem, BenchMeta>,
  initial: CollectionState<BenchItem, BenchMeta>,
  deltas: readonly SyncCollectionDelta<BenchItem, BenchMeta>[],
  live: boolean,
): CollectionState<BenchItem, BenchMeta> {
  let state = initial;
  for (let i = 0; i < deltas.length; i += 1) {
    state = live
      ? reducer.applyLive(state, deltas[i]!, LIVE_FRAME)
      : reducer.applyDelta(state, deltas[i]!, RESPONSE_META);
  }
  return state;
}

const snap10k = buildSnapshot(10_000, 0x11111111);
const snap100k = buildSnapshot(100_000, 0x12345678);

// 1. applySnapshot (100k items)
{
  const baseReducer = createBaselineCollectionReducer(BenchCollection);
  const optReducer = createCollectionReducer(BenchCollection);
  assert.deepEqual(
    optReducer.applySnapshot(snap100k, RESPONSE_META),
    baseReducer.applySnapshot(snap100k, RESPONSE_META),
  );
  const baseRun = bench(() => baseReducer.applySnapshot(snap100k, RESPONSE_META), 3);
  const optRun = bench(() => optReducer.applySnapshot(snap100k, RESPONSE_META), 3);
  assert.deepEqual(optRun.result, baseRun.result);
  report("1. applySnapshot (100k sorted items)", baseRun.ms, optRun.ms);
}

// 2. 1k stale/no-op replay deltas (10k items) + 100 stale/no-op deltas (100k items)
for (const { label, snap, count } of [
  { label: "2a. 1k stale/no-op replay deltas (10k items)", snap: snap10k, count: 1_000 },
  { label: "2b. 100 stale/no-op replay deltas (100k items)", snap: snap100k, count: 100 },
]) {
  const baseReducer = createBaselineCollectionReducer(BenchCollection);
  const optReducer = createCollectionReducer(BenchCollection);
  const baseInitial = baseReducer.applySnapshot(snap, RESPONSE_META);
  const optInitial = optReducer.applySnapshot(snap, RESPONSE_META);
  const deltas = buildStaleDeltas(snap, count);

  const baseRun = bench(() => runDeltaLoop(baseReducer, baseInitial, deltas, false), 1);
  const optRun = bench(() => runDeltaLoop(optReducer, optInitial, deltas, false), 3);
  assert.equal(optRun.result, optInitial);
  assert.deepEqual(optRun.result, baseRun.result);
  report(label, baseRun.ms, optRun.ms);
}

// 3. 1k meta-only deltas (10k items) + 100 meta-only deltas (100k items)
for (const { label, snap, count } of [
  { label: "3a. 1k meta-only deltas (10k items)", snap: snap10k, count: 1_000 },
  { label: "3b. 100 meta-only deltas (100k items)", snap: snap100k, count: 100 },
]) {
  const baseReducer = createBaselineCollectionReducer(BenchCollection);
  const optReducer = createCollectionReducer(BenchCollection);
  const baseInitial = baseReducer.applySnapshot(snap, RESPONSE_META);
  const optInitial = optReducer.applySnapshot(snap, RESPONSE_META);
  const deltas = buildMetaDeltas(count);

  const baseRun = bench(() => runDeltaLoop(baseReducer, baseInitial, deltas, false), 1);
  const optRun = bench(() => runDeltaLoop(optReducer, optInitial, deltas, false), 3);
  assert.equal(optRun.result.items, optInitial.items);
  assert.equal(optRun.result.byId, optInitial.byId);
  assert.deepEqual(optRun.result, baseRun.result);
  report(label, baseRun.ms, optRun.ms);
}

// 4. 1k single-item live upserts/removals (10k items) + 100 single-item live (100k items)
for (const { label, snap, count } of [
  { label: "4a. 1k single-item live upserts/removals (10k items)", snap: snap10k, count: 1_000 },
  { label: "4b. 100 single-item live upserts/removals (100k items)", snap: snap100k, count: 100 },
]) {
  const baseReducer = createBaselineCollectionReducer(BenchCollection);
  const optReducer = createCollectionReducer(BenchCollection);
  const baseInitial = baseReducer.applySnapshot(snap, RESPONSE_META);
  const optInitial = optReducer.applySnapshot(snap, RESPONSE_META);
  const deltas = buildLiveDeltas(snap, count, 0xabcdef01 + count);

  const baseRun = bench(() => runDeltaLoop(baseReducer, baseInitial, deltas, true), 1);
  const optRun = bench(() => runDeltaLoop(optReducer, optInitial, deltas, true), 1);
  assert.deepEqual(optRun.result, baseRun.result);
  report(label, baseRun.ms, optRun.ms);
}

// 5. 200 small multi-item deltas (8 ops each, 10k sorted items)
{
  const baseReducer = createBaselineCollectionReducer(BenchCollection);
  const optReducer = createCollectionReducer(BenchCollection);
  const baseInitial = baseReducer.applySnapshot(snap10k, RESPONSE_META);
  const optInitial = optReducer.applySnapshot(snap10k, RESPONSE_META);
  const deltas = buildMultiDeltas(snap10k, 200, 8, 0x55aa55aa);

  const baseRun = bench(() => runDeltaLoop(baseReducer, baseInitial, deltas, false), 1);
  const optRun = bench(() => runDeltaLoop(optReducer, optInitial, deltas, false), 1);
  assert.deepEqual(optRun.result, baseRun.result);
  report("5. 200 small multi-item deltas (8 ops each, 10k items)", baseRun.ms, optRun.ms);
}
