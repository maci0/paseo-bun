import assert from "node:assert/strict";
import {
  createEntityMutationQueue,
  type EntityMutationQueue,
  type EntityOverlayAdapter,
  type EntitySlotPatch,
  type EntityWrite,
  type EntityWriteOutcome,
} from "../paseo/packages/app/src/runtime/entity-mutation-queue.ts";

interface BenchEntity {
  id: number;
  v0: number;
  v1: number;
  v2: number;
  v3: number;
  v4: number;
  order: string;
}

const DEFAULT_SYNC_TIMEOUT_MS = 1000;

/**
 * Exact pre-optimization `createEntityMutationQueue` from
 * `paseo/packages/app/src/runtime/entity-mutation-queue.ts`.
 */
function createBaselineEntityMutationQueue<TEntity>(
  adapter: EntityOverlayAdapter<TEntity>,
): EntityMutationQueue<TEntity> {
  interface SlotState {
    version: number;
    apply: (entity: TEntity) => TEntity;
    phase: "pending" | "awaiting-sync";
    isSynced?: (base: TEntity) => boolean;
    timer?: ReturnType<typeof setTimeout>;
  }
  interface QueuedWrite {
    patches: readonly EntitySlotPatch<TEntity>[];
    versions: readonly number[];
    barrier: boolean;
    send: () => Promise<unknown>;
    resolve: (outcome: EntityWriteOutcome<unknown>) => void;
    reject: (error: unknown) => void;
  }
  interface EntityQueueState {
    epoch: unknown;
    slots: Map<string, SlotState>;
    queue: QueuedWrite[];
    running: boolean;
  }

  const syncTimeoutMs = adapter.syncTimeoutMs ?? DEFAULT_SYNC_TIMEOUT_MS;
  const entities = new Map<string, EntityQueueState>();
  let nextVersion = 0;
  let stopWatchingBase: (() => void) | null = null;

  function clearTimer(slot: SlotState | undefined): void {
    if (slot?.timer !== undefined) {
      clearTimeout(slot.timer);
      slot.timer = undefined;
    }
  }

  function syncWatcher(): void {
    if (!adapter.subscribeBase) return;
    if (entities.size > 0) {
      stopWatchingBase ??= adapter.subscribeBase(reconcile);
    } else if (stopWatchingBase) {
      stopWatchingBase();
      stopWatchingBase = null;
    }
  }

  function publish(entityKey: string): void {
    const entry = entities.get(entityKey);
    if (!entry || entry.slots.size === 0) {
      adapter.setOverlay(entityKey, null);
      if (entry && !entry.running && entry.queue.length === 0) entities.delete(entityKey);
      syncWatcher();
      return;
    }
    const ordered = Array.from(entry.slots.values()).sort((a, b) => a.version - b.version);
    const apply = (base: TEntity) => ordered.reduce((acc, slot) => slot.apply(acc), base);
    adapter.setOverlay(entityKey, apply);
    syncWatcher();
  }

  function dropEntity(entityKey: string): void {
    const entry = entities.get(entityKey);
    if (!entry) return;
    for (const slot of entry.slots.values()) clearTimer(slot);
    entry.slots.clear();
    for (const queued of entry.queue) queued.resolve({ status: "superseded" });
    entry.queue.length = 0;
    entities.delete(entityKey);
    adapter.setOverlay(entityKey, null);
    syncWatcher();
  }

  function reconcile(): void {
    for (const [entityKey, entry] of Array.from(entities.entries())) {
      const base = adapter.getBase(entityKey);
      const epoch = adapter.getEpoch?.(entityKey);
      if (!base || !Object.is(epoch, entry.epoch)) {
        dropEntity(entityKey);
        continue;
      }
      let changed = false;
      for (const [slotKey, slot] of Array.from(entry.slots.entries())) {
        if (slot.phase !== "awaiting-sync") continue;
        if (slot.isSynced && !slot.isSynced(base)) continue;
        clearTimer(slot);
        entry.slots.delete(slotKey);
        changed = true;
      }
      if (changed) publish(entityKey);
    }
  }

  function settleSuccess(
    entityKey: string,
    entry: EntityQueueState,
    slotKey: string,
    version: number,
    isSynced: ((base: TEntity) => boolean) | undefined,
  ): void {
    const slot = entry.slots.get(slotKey);
    if (!slot || slot.version !== version) return;
    const base = adapter.getBase(entityKey);
    if (!base || !isSynced || isSynced(base)) {
      clearTimer(slot);
      entry.slots.delete(slotKey);
      return;
    }
    slot.phase = "awaiting-sync";
    slot.isSynced = isSynced;
    clearTimer(slot);
    slot.timer = setTimeout(() => {
      const currentEntry = entities.get(entityKey);
      const currentSlot = currentEntry?.slots.get(slotKey);
      if (!currentEntry || !currentSlot || currentSlot.version !== version) return;
      currentSlot.timer = undefined;
      currentEntry.slots.delete(slotKey);
      publish(entityKey);
    }, syncTimeoutMs);
  }

  function settleFailure(entry: EntityQueueState, slotKey: string, version: number): void {
    const slot = entry.slots.get(slotKey);
    if (!slot || slot.version !== version) return;
    clearTimer(slot);
    entry.slots.delete(slotKey);
  }

  function hasCurrentSlot(entry: EntityQueueState, item: QueuedWrite): boolean {
    if (item.patches.length === 0) return true;
    return item.patches.some(
      (patch, index) => entry.slots.get(patch.slot)?.version === item.versions[index],
    );
  }

  function enqueue(entry: EntityQueueState, item: QueuedWrite): void {
    if (item.patches.length === 1 && !item.barrier) {
      const targetSlot = item.patches[0].slot;
      for (let i = entry.queue.length - 1; i >= 0; i -= 1) {
        const existing = entry.queue[i];
        if (
          existing.patches.length === 1 &&
          existing.patches[0].slot === targetSlot &&
          !existing.barrier
        ) {
          existing.resolve({ status: "superseded" });
          entry.queue[i] = item;
          return;
        }
        if (existing.barrier || existing.patches.some((patch) => patch.slot === targetSlot)) break;
      }
    }
    entry.queue.push(item);
  }

  async function runOne(
    entityKey: string,
    entry: EntityQueueState,
    item: QueuedWrite,
  ): Promise<void> {
    try {
      const result = await item.send();
      if (entities.get(entityKey) !== entry) {
        item.resolve({ status: "superseded" });
        return;
      }
      const current = hasCurrentSlot(entry, item);
      for (let i = 0; i < item.patches.length; i += 1) {
        const patch = item.patches[i];
        settleSuccess(entityKey, entry, patch.slot, item.versions[i], patch.isSynced);
      }
      publish(entityKey);
      item.resolve(current ? { status: "applied", result } : { status: "superseded" });
    } catch (error) {
      if (entities.get(entityKey) !== entry) {
        item.resolve({ status: "superseded" });
        return;
      }
      const current = hasCurrentSlot(entry, item);
      for (let i = 0; i < item.patches.length; i += 1) {
        settleFailure(entry, item.patches[i].slot, item.versions[i]);
      }
      publish(entityKey);
      if (current) item.reject(error);
      else item.resolve({ status: "superseded" });
    }
  }

  function startIfIdle(entityKey: string, entry: EntityQueueState): void {
    if (entry.running) return;
    entry.running = true;
    void (async () => {
      try {
        while (entities.get(entityKey) === entry && entry.queue.length > 0) {
          await runOne(entityKey, entry, entry.queue.shift()!);
        }
      } finally {
        entry.running = false;
        if (entities.get(entityKey) === entry) {
          if (entry.queue.length > 0) startIfIdle(entityKey, entry);
          else publish(entityKey);
        }
      }
    })();
  }

  return {
    write<TResult>(input: EntityWrite<TEntity, TResult>): Promise<EntityWriteOutcome<TResult>> {
      const epoch = adapter.getEpoch?.(input.entityKey);
      let entry = entities.get(input.entityKey);
      if (entry && !Object.is(entry.epoch, epoch)) {
        dropEntity(input.entityKey);
        entry = undefined;
      }
      if (!entry) {
        entry = { epoch, slots: new Map(), queue: [], running: false };
        entities.set(input.entityKey, entry);
      }

      const versions = input.patches.map((patch) => {
        const version = ++nextVersion;
        clearTimer(entry.slots.get(patch.slot));
        entry.slots.set(patch.slot, { version, apply: patch.apply, phase: "pending" });
        return version;
      });

      return new Promise<EntityWriteOutcome<TResult>>((resolve, reject) => {
        enqueue(entry, {
          patches: input.patches,
          versions,
          barrier: input.barrier === true,
          send: input.send,
          resolve: resolve as (outcome: EntityWriteOutcome<unknown>) => void,
          reject,
        });
        publish(input.entityKey);
        startIfIdle(input.entityKey, entry);
      });
    },

    clearEntity: dropEntity,

    clearPrefix(prefix: string): void {
      for (const entityKey of Array.from(entities.keys())) {
        if (entityKey.startsWith(prefix)) dropEntity(entityKey);
      }
    },
  };
}

const NEVER_PROMISE = new Promise<void>(() => {});
const NEVER_SEND = () => NEVER_PROMISE;
const RESOLVED_PROMISE = Promise.resolve();
const RESOLVED_SEND = () => RESOLVED_PROMISE;

function createEntities(count: number): { keys: string[]; bases: Map<string, BenchEntity> } {
  const keys: string[] = [];
  const bases = new Map<string, BenchEntity>();
  for (let i = 0; i < count; i += 1) {
    const key = `srv:agent-${i}`;
    keys.push(key);
    bases.set(key, { id: i, v0: 0, v1: 0, v2: 0, v3: 0, v4: 0, order: "" });
  }
  return { keys, bases };
}

function makePatch(
  slotIndex: number,
  value: number,
  trackOrder: boolean,
): EntitySlotPatch<BenchEntity> {
  const slot = `slot-${slotIndex}`;
  const apply = (entity: BenchEntity): BenchEntity => {
    const order = trackOrder ? `${entity.order},${slot}:${value}` : entity.order;
    switch (slotIndex) {
      case 0:
        return { ...entity, v0: value, order };
      case 1:
        return { ...entity, v1: value, order };
      case 2:
        return { ...entity, v2: value, order };
      case 3:
        return { ...entity, v3: value, order };
      default:
        return { ...entity, v4: value, order };
    }
  };
  return { slot, apply };
}

function makeAwaitingPatch(
  slotIndex: number,
  value: number,
  isSynced: (base: BenchEntity) => boolean,
): EntitySlotPatch<BenchEntity> {
  const patch = makePatch(slotIndex, value, false);
  return { ...patch, isSynced };
}

async function measureMedianAsync(
  runs: number,
  fn: () => Promise<unknown> | unknown,
): Promise<number> {
  await fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    await fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

function formatSpeedup(baseMs: number, optMs: number): string {
  return `${(baseMs / Math.max(optMs, 1e-6)).toFixed(2)}x`;
}

type QueueFactory = (
  adapter: EntityOverlayAdapter<BenchEntity>,
) => EntityMutationQueue<BenchEntity>;

function runPublishWorkload(
  factory: QueueFactory,
  entityCount: number,
  slotsPerEntity: number,
  totalWrites: number,
  trackOrder: boolean,
): { checksum: number; overlayCalls: number; sampleOrders: string[] } {
  const { keys, bases } = createEntities(entityCount);
  const overlays = new Map<string, ((e: BenchEntity) => BenchEntity) | null>();
  let overlayCalls = 0;

  const queue = factory({
    setOverlay: (key, fn) => {
      overlays.set(key, fn);
      overlayCalls += 1;
    },
    getBase: (key) => bases.get(key) ?? null,
    getEpoch: () => "ep1",
    syncTimeoutMs: 60_000,
  });

  // Pre-build patch pool so the benchmark measures queue publish() + overlay apply, not closure allocs.
  const patchPool: EntitySlotPatch<BenchEntity>[] = [];
  for (let s = 0; s < slotsPerEntity; s += 1) {
    patchPool.push(makePatch(s, s + 1, trackOrder));
  }
  const bumpPool: EntitySlotPatch<BenchEntity>[] = [];
  for (let s = 0; s < slotsPerEntity; s += 1) {
    bumpPool.push(makePatch(s, s + 101, trackOrder));
  }

  // Seed initial slots on each entity.
  for (let i = 0; i < entityCount; i += 1) {
    const key = keys[i]!;
    for (let s = 0; s < slotsPerEntity; s += 1) {
      void queue.write({ entityKey: key, patches: [patchPool[s]!], send: NEVER_SEND });
    }
  }

  // Perform totalWrites coalesced version-bump writes and apply published overlay.
  let checksum = 0;
  for (let w = 0; w < totalWrites; w += 1) {
    const key = keys[w % entityCount]!;
    const slotIdx = w % slotsPerEntity;
    const patch = (w & 1) === 0 ? bumpPool[slotIdx]! : patchPool[slotIdx]!;
    void queue.write({ entityKey: key, patches: [patch], send: NEVER_SEND });
    const ov = overlays.get(key);
    if (ov) {
      const projected = ov(bases.get(key)!);
      checksum =
        (checksum + projected.v0 + projected.v1 + projected.v2 + projected.v3 + projected.v4) | 0;
    }
  }

  const sampleOrders: string[] = [];
  if (trackOrder) {
    for (let i = 0; i < Math.min(10, entityCount); i += 1) {
      const key = keys[i]!;
      const ov = overlays.get(key);
      sampleOrders.push(ov ? ov(bases.get(key)!).order : "");
    }
  }

  queue.clearPrefix("srv:");
  return { checksum, overlayCalls, sampleOrders };
}

async function runReconcileNoopWorkload(
  factory: QueueFactory,
  entityCount: number,
  slotsPerEntity: number,
  ticks: number,
  awaitingSync: boolean,
): Promise<{ overlayCalls: number; activeOverlays: number }> {
  const { keys, bases } = createEntities(entityCount);
  const overlays = new Map<string, ((e: BenchEntity) => BenchEntity) | null>();
  let listener: (() => void) | null = null;
  let overlayCalls = 0;

  const queue = factory({
    setOverlay: (key, fn) => {
      overlays.set(key, fn);
      overlayCalls += 1;
    },
    getBase: (key) => bases.get(key) ?? null,
    getEpoch: () => "ep1",
    subscribeBase: (fn) => {
      listener = fn;
      return () => {
        if (listener === fn) listener = null;
      };
    },
    syncTimeoutMs: 60_000,
  });

  const neverSynced = () => false;
  const patches: EntitySlotPatch<BenchEntity>[] = [];
  for (let s = 0; s < slotsPerEntity; s += 1) {
    patches.push(
      awaitingSync ? makeAwaitingPatch(s, s + 1, neverSynced) : makePatch(s, s + 1, false),
    );
  }

  const writePromises: Promise<unknown>[] = [];
  for (let i = 0; i < entityCount; i += 1) {
    writePromises.push(
      queue.write({
        entityKey: keys[i]!,
        patches,
        send: awaitingSync ? RESOLVED_SEND : NEVER_SEND,
      }),
    );
  }
  if (awaitingSync) {
    await Promise.all(writePromises);
  }

  const callsBeforeTicks = overlayCalls;
  for (let t = 0; t < ticks; t += 1) {
    listener!();
  }
  const tickOverlayCalls = overlayCalls - callsBeforeTicks;
  let activeOverlays = 0;
  for (const ov of overlays.values()) {
    if (ov !== null) activeOverlays += 1;
  }

  queue.clearPrefix("srv:");
  return { overlayCalls: tickOverlayCalls, activeOverlays };
}

async function runReconcileSettleWorkload(
  factory: QueueFactory,
  entityCount: number,
  waves: number,
): Promise<{ overlayCalls: number; remainingOverlays: number }> {
  const { keys, bases } = createEntities(entityCount);
  const overlays = new Map<string, ((e: BenchEntity) => BenchEntity) | null>();
  let listener: (() => void) | null = null;
  let overlayCalls = 0;

  const queue = factory({
    setOverlay: (key, fn) => {
      overlays.set(key, fn);
      overlayCalls += 1;
    },
    getBase: (key) => bases.get(key) ?? null,
    getEpoch: () => "ep1",
    subscribeBase: (fn) => {
      listener = fn;
      return () => {
        if (listener === fn) listener = null;
      };
    },
    syncTimeoutMs: 60_000,
  });

  const p0 = makeAwaitingPatch(0, 1, (b) => b.v0 === 1);
  const p1 = makeAwaitingPatch(1, 2, (b) => b.v1 === 2);
  const writePromises: Promise<unknown>[] = [];
  for (let i = 0; i < entityCount; i += 1) {
    writePromises.push(
      queue.write({ entityKey: keys[i]!, patches: [p0, p1], send: RESOLVED_SEND }),
    );
  }
  await Promise.all(writePromises);

  const callsBefore = overlayCalls;
  const batchSize = Math.floor(entityCount / waves);
  for (let wave = 0; wave < waves; wave += 1) {
    const start = wave * batchSize;
    const end = wave === waves - 1 ? entityCount : start + batchSize;
    // First settle slot 0, trigger reconcile, then settle slot 1, trigger reconcile.
    for (let i = start; i < end; i += 1) {
      const key = keys[i]!;
      bases.set(key, { ...bases.get(key)!, v0: 1 });
    }
    listener!();
    for (let i = start; i < end; i += 1) {
      const key = keys[i]!;
      bases.set(key, { ...bases.get(key)!, v1: 2 });
    }
    listener!();
  }

  let remainingOverlays = 0;
  for (const ov of overlays.values()) {
    if (ov !== null) remainingOverlays += 1;
  }
  const settleOverlayCalls = overlayCalls - callsBefore;
  queue.clearPrefix("srv:");
  return { overlayCalls: settleOverlayCalls, remainingOverlays };
}

console.log("=== EntityMutationQueue publish() & reconcile() Benchmark ===");

// 1. Verify exact equivalence first (including exact overlay application order).
{
  const bOrder = runPublishWorkload(createBaselineEntityMutationQueue, 100, 5, 5_000, true);
  const oOrder = runPublishWorkload(createEntityMutationQueue, 100, 5, 5_000, true);
  assert.deepEqual(oOrder, bOrder, "5-slot publish order mismatch");
}

const publishScenarios = [
  {
    name: "publish 1-slot (1k entities, 100k writes)",
    entities: 1_000,
    slots: 1,
    writes: 100_000,
    runs: 5,
  },
  {
    name: "publish 2-slot (1k entities, 100k writes)",
    entities: 1_000,
    slots: 2,
    writes: 100_000,
    runs: 5,
  },
  {
    name: "publish 5-slot (1k entities, 100k writes)",
    entities: 1_000,
    slots: 5,
    writes: 100_000,
    runs: 5,
  },
];

for (const s of publishScenarios) {
  const baseRes = runPublishWorkload(
    createBaselineEntityMutationQueue,
    s.entities,
    s.slots,
    s.writes,
    false,
  );
  const optRes = runPublishWorkload(
    createEntityMutationQueue,
    s.entities,
    s.slots,
    s.writes,
    false,
  );
  assert.deepEqual(optRes, baseRes, `Equivalence failed for ${s.name}`);

  const baseMs = await measureMedianAsync(s.runs, () =>
    runPublishWorkload(createBaselineEntityMutationQueue, s.entities, s.slots, s.writes, false),
  );
  const optMs = await measureMedianAsync(s.runs, () =>
    runPublishWorkload(createEntityMutationQueue, s.entities, s.slots, s.writes, false),
  );
  console.log(
    `${s.name}: baseline=${baseMs.toFixed(2)}ms | optimized=${optMs.toFixed(2)}ms | speedup=${formatSpeedup(baseMs, optMs)}`,
  );
}

const reconcileScenarios = [
  {
    name: "reconcile no-op pending (1k entities x 3 slots x 1k ticks = 1M checks)",
    entities: 1_000,
    slots: 3,
    ticks: 1_000,
    awaitingSync: false,
    runs: 5,
  },
  {
    name: "reconcile no-op awaiting-sync (1k entities x 2 slots x 1k ticks = 1M checks)",
    entities: 1_000,
    slots: 2,
    ticks: 1_000,
    awaitingSync: true,
    runs: 5,
  },
  {
    name: "reconcile no-op pending (10k entities x 2 slots x 100 ticks = 1M checks)",
    entities: 10_000,
    slots: 2,
    ticks: 100,
    awaitingSync: false,
    runs: 5,
  },
];

for (const s of reconcileScenarios) {
  const baseRes = await runReconcileNoopWorkload(
    createBaselineEntityMutationQueue,
    s.entities,
    s.slots,
    s.ticks,
    s.awaitingSync,
  );
  const optRes = await runReconcileNoopWorkload(
    createEntityMutationQueue,
    s.entities,
    s.slots,
    s.ticks,
    s.awaitingSync,
  );
  assert.deepEqual(optRes, baseRes, `Equivalence failed for ${s.name}`);

  const baseMs = await measureMedianAsync(s.runs, () =>
    runReconcileNoopWorkload(
      createBaselineEntityMutationQueue,
      s.entities,
      s.slots,
      s.ticks,
      s.awaitingSync,
    ),
  );
  const optMs = await measureMedianAsync(s.runs, () =>
    runReconcileNoopWorkload(
      createEntityMutationQueue,
      s.entities,
      s.slots,
      s.ticks,
      s.awaitingSync,
    ),
  );
  console.log(
    `${s.name}: baseline=${baseMs.toFixed(2)}ms | optimized=${optMs.toFixed(2)}ms | speedup=${formatSpeedup(baseMs, optMs)}`,
  );
}

{
  const name = "reconcile settle waves (1k entities x 2 slots, 10 waves)";
  const baseRes = await runReconcileSettleWorkload(createBaselineEntityMutationQueue, 1_000, 10);
  const optRes = await runReconcileSettleWorkload(createEntityMutationQueue, 1_000, 10);
  assert.deepEqual(optRes, baseRes, `Equivalence failed for ${name}`);

  const baseMs = await measureMedianAsync(5, () =>
    runReconcileSettleWorkload(createBaselineEntityMutationQueue, 1_000, 10),
  );
  const optMs = await measureMedianAsync(5, () =>
    runReconcileSettleWorkload(createEntityMutationQueue, 1_000, 10),
  );
  console.log(
    `${name}: baseline=${baseMs.toFixed(2)}ms | optimized=${optMs.toFixed(2)}ms | speedup=${formatSpeedup(baseMs, optMs)}`,
  );
}

console.log("All equivalence assertions passed.");
