import assert from "node:assert/strict";
import {
  type CollectionChanges,
  type CollectionRead,
  type CollectionSnapshotReason,
  type PublishedChange,
  VersionedCollection,
  type VersionedRemoval,
  type VersionedValue,
} from "../paseo/packages/server/src/server/sync/versioned-collection";

interface BenchItem {
  id: string;
  title: string;
  provider: string;
  revision: number;
  tags: readonly string[];
}

const RECENT_SEQUENCE_LIMIT = 8_192;

interface BaselineStoredValue<T> extends VersionedValue<T> {
  fingerprint: string;
}

/** Pre-optimization VersionedCollection algorithm for head-to-head benchmarking. */
class BaselineVersionedCollection<T> {
  private readonly valuesById = new Map<string, BaselineStoredValue<T>>();
  private readonly tombstonesById = new Map<string, number>();
  private readonly recentIds: string[] = [];
  private readonly getId: (value: T) => string;
  private readonly fingerprint: (value: T) => string;
  private readonly maxTombstones: number;
  private expiredThroughSeq = 0;
  private nextSeq = 0;

  constructor(options: {
    getId(value: T): string;
    fingerprint?(value: T): string;
    maxTombstones?: number;
  }) {
    this.getId = options.getId;
    this.fingerprint = options.fingerprint ?? ((value) => JSON.stringify(value));
    this.maxTombstones = options.maxTombstones ?? 5_000;
  }

  get headSeq(): number {
    return this.nextSeq;
  }

  replace(value: T): Extract<PublishedChange<T>, { kind: "upsert" }> | null {
    const id = this.getId(value);
    const fingerprint = this.fingerprint(value);
    const previous = this.valuesById.get(id);
    if (previous?.fingerprint === fingerprint) return null;

    const seq = this.advance(id);
    this.valuesById.set(id, { seq, fingerprint, value });
    this.tombstonesById.delete(id);
    return { kind: "upsert", seq, value };
  }

  remove(id: string): Extract<PublishedChange<T>, { kind: "remove" }> | null {
    if (!this.valuesById.has(id) && this.tombstonesById.has(id)) return null;
    if (!this.valuesById.delete(id) && !this.tombstonesById.has(id)) return null;

    const seq = this.advance(id);
    this.tombstonesById.delete(id);
    this.tombstonesById.set(id, seq);
    this.trimTombstones();
    return { kind: "remove", seq, id };
  }

  replaceAll(values: Iterable<T>): CollectionChanges<T> {
    const retainedIds = new Set<string>();
    const upserts: VersionedValue<T>[] = [];
    const removals: VersionedRemoval[] = [];
    for (const value of values) {
      const id = this.getId(value);
      retainedIds.add(id);
      const change = this.replace(value);
      if (change) upserts.push({ seq: change.seq, value: change.value });
    }
    for (const id of this.valuesById.keys()) {
      if (retainedIds.has(id)) continue;
      const change = this.remove(id);
      if (change) removals.push({ id: change.id, seq: change.seq });
    }
    return { upserts, removals, headSeq: this.headSeq };
  }

  readSnapshot<TReason extends string = never>(
    reason: NoInfer<TReason> | CollectionSnapshotReason = "no_cursor",
  ): CollectionRead<T, TReason> {
    return {
      mode: "snapshot",
      reason,
      headSeq: this.headSeq,
      values: this.valuesAfter(0),
      removals: [],
    };
  }

  readAfter(afterSeq: number): CollectionRead<T> {
    if (afterSeq < this.expiredThroughSeq || afterSeq > this.headSeq) {
      return this.readSnapshot("cursor_expired");
    }
    if (this.headSeq - afterSeq <= RECENT_SEQUENCE_LIMIT) {
      const values: VersionedValue<T>[] = [];
      const removals: VersionedRemoval[] = [];
      for (let seq = Math.floor(afterSeq) + 1; seq <= this.headSeq; seq++) {
        const id = this.recentIds[seq % RECENT_SEQUENCE_LIMIT]!;
        const entry = this.valuesById.get(id);
        if (entry?.seq === seq) values.push({ seq, value: entry.value });
        else if (this.tombstonesById.get(id) === seq) removals.push({ id, seq });
      }
      return { mode: "changes", headSeq: this.headSeq, values, removals };
    }
    const removals: VersionedRemoval[] = [];
    for (const [id, seq] of this.tombstonesById) {
      if (seq > afterSeq) removals.push({ id, seq });
    }
    return {
      mode: "changes",
      headSeq: this.headSeq,
      values: this.valuesAfter(afterSeq),
      removals,
    };
  }

  private advance(id: string): number {
    this.nextSeq += 1;
    this.recentIds[this.nextSeq % RECENT_SEQUENCE_LIMIT] = id;
    return this.nextSeq;
  }

  private valuesAfter(afterSeq: number): VersionedValue<T>[] {
    const values: VersionedValue<T>[] = [];
    for (const { seq, value } of this.valuesById.values()) {
      if (seq > afterSeq) values.push({ seq, value });
    }
    return values.sort((left, right) => left.seq - right.seq);
  }

  private trimTombstones(): void {
    while (this.tombstonesById.size > this.maxTombstones) {
      const oldest = this.tombstonesById.entries().next().value;
      if (!oldest) return;
      const [id, seq] = oldest;
      this.tombstonesById.delete(id);
      this.expiredThroughSeq = Math.max(this.expiredThroughSeq, seq);
    }
  }
}

function makeItem(index: number, revision = 0): BenchItem {
  return {
    id: `item-${index}`,
    title: `Workspace item ${index}`,
    provider: index % 2 === 0 ? "claude" : "codex",
    revision,
    tags: ["sync", `bucket-${index % 16}`],
  };
}

interface ReadDigest {
  mode: CollectionRead<BenchItem>["mode"];
  reason: CollectionRead<BenchItem>["reason"];
  headSeq: number;
  valueCount: number;
  removalCount: number;
  valueChecksum: number;
  removalChecksum: number;
  firstSeq: number | null;
  lastSeq: number | null;
}

function hashString(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function digestRead(read: CollectionRead<BenchItem>): ReadDigest {
  let valueChecksum = 0;
  for (let i = 0; i < read.values.length; i++) {
    const entry = read.values[i]!;
    valueChecksum =
      (Math.imul(valueChecksum ^ entry.seq, 16777619) ^ hashString(entry.value.id) ^ entry.value.revision) >>>
      0;
  }
  let removalChecksum = 0;
  for (let i = 0; i < read.removals.length; i++) {
    const entry = read.removals[i]!;
    removalChecksum =
      (Math.imul(removalChecksum ^ entry.seq, 16777619) ^ hashString(entry.id)) >>> 0;
  }
  return {
    mode: read.mode,
    reason: read.reason,
    headSeq: read.headSeq,
    valueCount: read.values.length,
    removalCount: read.removals.length,
    valueChecksum,
    removalChecksum,
    firstSeq: read.values[0]?.seq ?? null,
    lastSeq: read.values[read.values.length - 1]?.seq ?? null,
  };
}

function formatRow(name: string, scale: string, baseMs: number, optMs: number): string {
  const speedup = optMs > 0 ? `${(baseMs / optMs).toFixed(1)}x` : "inf";
  return `${name.padEnd(34)} ${scale.padEnd(10)} baseline=${baseMs.toFixed(2).padStart(9)} ms  optimized=${optMs.toFixed(2).padStart(8)} ms  speedup=${speedup}`;
}

function runSingleScale(
  create: () => BaselineVersionedCollection<BenchItem> | VersionedCollection<BenchItem>,
  items: readonly BenchItem[],
  refreshed: readonly BenchItem[],
  updates: readonly BenchItem[],
  snapshotRepeats: number,
  catchupRepeats: number,
) {
  const collection = create();

  // 1. Initial seed via replaceAll
  const seedStart = performance.now();
  const seed = collection.replaceAll(items);
  const seedMs = performance.now() - seedStart;

  // 2. replaceAll with unchanged refs (+ 10 modified items)
  const replaceAllStart = performance.now();
  const replaceAll = collection.replaceAll(refreshed);
  const replaceAllMs = performance.now() - replaceAllStart;

  // 3. Advance > RECENT_SEQUENCE_LIMIT (8,192) sequences behind cursor (10,000 updates on 500 keys + 50 removals)
  const cursor = collection.headSeq;
  for (let i = 0; i < updates.length; i++) {
    collection.replace(updates[i]!);
  }
  for (let r = 0; r < 50; r++) {
    collection.remove(`item-${1_000 + r}`);
  }
  assert(collection.headSeq - cursor > RECENT_SEQUENCE_LIMIT);

  // 4. readAfter (> 8,192 behind)
  let delta!: CollectionRead<BenchItem>;
  const readAfterStart = performance.now();
  for (let i = 0; i < catchupRepeats; i++) {
    delta = collection.readAfter(cursor);
  }
  const readAfterMs = (performance.now() - readAfterStart) / catchupRepeats;
  const deltaDigest = digestRead(delta);

  // 5. readSnapshot (after out-of-order updates)
  let snap!: CollectionRead<BenchItem>;
  const snapStart = performance.now();
  for (let i = 0; i < snapshotRepeats; i++) {
    snap = collection.readSnapshot();
  }
  const snapMs = (performance.now() - snapStart) / snapshotRepeats;
  const snapDigest = digestRead(snap);

  return {
    seedMs,
    seedSummary: {
      headSeq: seed.headSeq,
      upserts: seed.upserts.length,
      removals: seed.removals.length,
    },
    replaceAllMs,
    replaceAll,
    readAfterMs,
    deltaDigest,
    snapMs,
    snapDigest,
  };
}

function runScaleBench(count: number, snapshotRepeats: number, catchupRepeats: number): void {
  const items = Array.from({ length: count }, (_, i) => makeItem(i, 0));
  const refreshed = items.slice();
  for (let i = 0; i < 10; i++) {
    const idx = i * Math.floor(count / 10);
    refreshed[idx] = makeItem(idx, 1);
  }
  const updates = Array.from({ length: 10_000 }, (_, step) =>
    makeItem(((step + 1) * 17) % 500, step + 2),
  );
  const getId = (item: BenchItem) => item.id;

  const base = runSingleScale(
    () => new BaselineVersionedCollection<BenchItem>({ getId }),
    items,
    refreshed,
    updates,
    snapshotRepeats,
    catchupRepeats,
  );
  const opt = runSingleScale(
    () => new VersionedCollection<BenchItem>({ getId }),
    items,
    refreshed,
    updates,
    snapshotRepeats,
    catchupRepeats,
  );

  assert.deepEqual(opt.seedSummary, base.seedSummary);
  assert.deepEqual(opt.replaceAll, base.replaceAll);
  assert.deepEqual(opt.deltaDigest, base.deltaDigest);
  assert.deepEqual(opt.snapDigest, base.snapDigest);

  console.log(formatRow("seed replaceAll", `${count}`, base.seedMs, opt.seedMs));
  console.log(
    formatRow("replaceAll (unchanged refs)", `${count}`, base.replaceAllMs, opt.replaceAllMs),
  );
  console.log(
    formatRow("readAfter (>8,192 behind)", `${count}`, base.readAfterMs, opt.readAfterMs),
  );
  console.log(formatRow("readSnapshot (per call)", `${count}`, base.snapMs, opt.snapMs));
}

function runHighOpThroughput(ops: number): void {
  const poolSize = 20_000;
  const items = Array.from({ length: poolSize }, (_, i) => makeItem(i, 0));
  const getId = (item: BenchItem) => item.id;

  const itemsForBase = items.slice();
  const itemsForOpt = items.slice();
  const runDeterministic = (
    collection: BaselineVersionedCollection<BenchItem> | VersionedCollection<BenchItem>,
    backing: BenchItem[],
  ) => {
    const start = performance.now();
    for (let i = 0; i < poolSize; i++) {
      collection.replace(backing[i]!);
    }
    const cursor = collection.headSeq;
    let deltaCount = 0;
    for (let step = 0; step < ops; step++) {
      const mod = step % 10;
      const idx = (step * 31) % poolSize;
      if (mod < 5) {
        // 50% unchanged ref no-op replace
        collection.replace(backing[idx]!);
      } else if (mod < 8) {
        // 30% updated item
        const updated = makeItem(idx, step + 1);
        backing[idx] = updated;
        collection.replace(updated);
      } else if (mod === 8) {
        // 10% remove + re-insert
        collection.remove(`item-${idx}`);
        const reinserted = makeItem(idx, step + 1);
        backing[idx] = reinserted;
        collection.replace(reinserted);
      } else if (step % 500 === 9) {
        // Periodic catch-up read beyond 8,192 behind
        deltaCount += collection.readAfter(cursor).values.length;
      }
    }
    return { elapsedMs: performance.now() - start, deltaCount, snapshot: collection.readSnapshot() };
  };

  const base = runDeterministic(new BaselineVersionedCollection<BenchItem>({ getId }), itemsForBase);
  const opt = runDeterministic(new VersionedCollection<BenchItem>({ getId }), itemsForOpt);

  assert.equal(opt.deltaCount, base.deltaCount);
  assert.equal(opt.snapshot.headSeq, base.snapshot.headSeq);
  assert.equal(opt.snapshot.values.length, base.snapshot.values.length);
  for (let i = 0; i < base.snapshot.values.length; i++) {
    assert.equal(opt.snapshot.values[i]!.seq, base.snapshot.values[i]!.seq);
    assert.deepEqual(opt.snapshot.values[i]!.value, base.snapshot.values[i]!.value);
  }
  console.log(formatRow("high-op mixed throughput", `${ops} ops`, base.elapsedMs, opt.elapsedMs));
}

runScaleBench(100_000, 5, 20);
runScaleBench(1_000_000, 1, 3);
runHighOpThroughput(100_000);
