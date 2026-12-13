import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import type { ProviderSnapshotEntry } from "../paseo/packages/protocol/src/agent-types.ts";
import {
  compactProviderSnapshot,
  type CompactProviderSnapshot,
} from "../paseo/packages/protocol/src/provider-snapshot-codec.ts";
import { createProviderSnapshotCache } from "../paseo/packages/app/src/data/provider-snapshot-cache.ts";

const CACHE_VERSION = 2;
const CACHE_KEY_PREFIX = "@paseo/provider-snapshot/v2";
const CACHE_INDEX_VERSION = 3;
const CACHE_INDEX_KEY = "@paseo/provider-snapshot-index/v3";

interface ProviderSnapshotStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys(): Promise<readonly string[]>;
  multiGet(keys: readonly string[]): Promise<ReadonlyArray<readonly [string, string | null]>>;
  multiRemove(keys: readonly string[]): Promise<void>;
}

interface StoredProviderSnapshot {
  version: typeof CACHE_VERSION;
  hash: string;
  generatedAt: string;
  compactSnapshot?: CompactProviderSnapshot;
  fetchedAt?: Record<string, string>;
}

interface ProviderSnapshotIndexEntry {
  key: string;
  bytes: number;
  writtenAt: string;
  body?: string;
}

function cacheKey(serverId: string, cwd: string | null): string {
  return `${CACHE_KEY_PREFIX}:${JSON.stringify([serverId, "cwd", cwd])}`;
}

function bodyKey(serverId: string, hash: string): string {
  return `${CACHE_KEY_PREFIX}:${JSON.stringify([serverId, "hash", hash])}`;
}

function storedBytes(key: string, value: string): number {
  return Buffer.byteLength(key, "utf8") + Buffer.byteLength(value, "utf8");
}

function oldestFirst(left: ProviderSnapshotIndexEntry, right: ProviderSnapshotIndexEntry): number {
  if (left.writtenAt !== right.writtenAt) return left.writtenAt < right.writtenAt ? -1 : 1;
  const leftIsReference = left.body !== undefined;
  if (leftIsReference !== (right.body !== undefined)) return leftIsReference ? -1 : 1;
  if (left.key === right.key) return 0;
  return left.key < right.key ? -1 : 1;
}

/** Exact pre-optimization `createProviderSnapshotCache` baseline (reconcileCache + writeRecord). */
function createBaselineProviderSnapshotCache(
  storage: ProviderSnapshotStorage,
  options: { maxBytes: number },
) {
  const maxBytes = options.maxBytes;
  let index: ProviderSnapshotIndexEntry[] | null = null;
  let storedIndex: string | null = null;

  async function commitIndex(entries: ProviderSnapshotIndexEntry[]): Promise<void> {
    const serialized = JSON.stringify({ version: CACHE_INDEX_VERSION, entries });
    if (serialized !== storedIndex) {
      await storage.setItem(CACHE_INDEX_KEY, serialized);
      storedIndex = serialized;
    }
    index = entries;
  }

  async function reconcileCache(): Promise<void> {
    const allKeys = await storage.getAllKeys();
    const legacyKeys = allKeys.filter(
      (key) =>
        key.startsWith("@paseo/provider-snapshot/v1:") ||
        key === "@paseo/provider-snapshot-index/v1" ||
        key === "@paseo/provider-snapshot-index/v2",
    );
    if (legacyKeys.length) await storage.multiRemove(legacyKeys);
    const keys = allKeys.filter((key) => key.startsWith(`${CACHE_KEY_PREFIX}:`));
    storedIndex = allKeys.includes(CACHE_INDEX_KEY) ? await storage.getItem(CACHE_INDEX_KEY) : null;
    const storedKeys = new Set(keys);
    const parsedEntries: ProviderSnapshotIndexEntry[] = storedIndex
      ? ((JSON.parse(storedIndex) as { version: number; entries: ProviderSnapshotIndexEntry[] })
          .entries ?? [])
      : [];
    const entries = parsedEntries.filter((entry) => storedKeys.has(entry.key));
    const indexedKeys = new Set(entries.map((entry) => entry.key));
    const unindexedKeys = keys.filter((key) => !indexedKeys.has(key));
    const values = unindexedKeys.length > 0 ? await storage.multiGet(unindexedKeys) : [];
    const keysToRemove: string[] = [];
    for (const [key, value] of values) {
      if (value === null) continue;
      try {
        const stored = JSON.parse(value) as StoredProviderSnapshot;
        const [serverId, kind] = JSON.parse(key.slice(CACHE_KEY_PREFIX.length + 1)) as [
          string,
          "cwd" | "hash",
          string | null,
        ];
        entries.push({
          key,
          bytes: storedBytes(key, value),
          writtenAt: stored.generatedAt,
          ...(kind === "cwd" ? { body: bodyKey(serverId, stored.hash) } : {}),
        });
      } catch {
        keysToRemove.push(key);
      }
    }

    for (const reference of entries) {
      if (reference.body === undefined) continue;
      const body = entries.find((entry) => entry.key === reference.body);
      if (!body) keysToRemove.push(reference.key);
      else if (body.writtenAt < reference.writtenAt) body.writtenAt = reference.writtenAt;
    }
    const retainedEntries = entries
      .filter((entry) => !keysToRemove.includes(entry.key))
      .sort(oldestFirst);
    let totalBytes = retainedEntries.reduce((total, entry) => total + entry.bytes, 0);
    while (totalBytes > maxBytes) {
      const evicted = retainedEntries.shift();
      if (!evicted) break;
      totalBytes -= evicted.bytes;
      keysToRemove.push(evicted.key);
    }
    if (keysToRemove.length > 0) {
      await storage.multiRemove(keysToRemove);
    }
    await commitIndex(retainedEntries);
  }

  async function writeRecord(
    key: string,
    input: StoredProviderSnapshot,
    requiredBody?: { key: string; input: StoredProviderSnapshot },
  ): Promise<void> {
    if (index === null) await reconcileCache();
    const currentIndex = index!;
    function prepare(recordKey: string, record: StoredProviderSnapshot) {
      const value = JSON.stringify(record);
      return {
        key: recordKey,
        bytes: storedBytes(recordKey, value),
        writtenAt: record.generatedAt,
        value,
      };
    }
    const incoming = { ...prepare(key, input), body: requiredBody?.key };
    const body = requiredBody
      ? (currentIndex.find((entry) => entry.key === requiredBody.key) ??
        prepare(requiredBody.key, requiredBody.input))
      : undefined;
    let admitted: Array<ProviderSnapshotIndexEntry & { value?: string }> = body
      ? [body, incoming]
      : [incoming];
    if (admitted.reduce((bytes, entry) => bytes + entry.bytes, 0) > maxBytes) {
      admitted = body && body.bytes <= maxBytes ? [body] : [];
    } else if (body) {
      admitted = [
        {
          ...body,
          writtenAt: body.writtenAt > input.generatedAt ? body.writtenAt : input.generatedAt,
        },
        incoming,
      ];
    }
    const replacedKeys = new Set([key, ...(requiredBody ? [requiredBody.key] : [])]);
    const retainedEntries = currentIndex.filter((entry) => !replacedKeys.has(entry.key));
    let projectedBytes = [...retainedEntries, ...admitted].reduce(
      (total, entry) => total + entry.bytes,
      0,
    );
    const keysToRemove = [...replacedKeys].filter(
      (replaced) => !admitted.some((entry) => entry.key === replaced),
    );
    if (projectedBytes > maxBytes) {
      for (const candidate of [...retainedEntries].sort(oldestFirst)) {
        if (projectedBytes <= maxBytes) break;
        projectedBytes -= candidate.bytes;
        keysToRemove.push(candidate.key);
      }
    }
    const removedKeys = new Set(keysToRemove);
    if (keysToRemove.length > 0) {
      await storage.multiRemove(keysToRemove);
    }
    for (const entry of admitted) {
      if (entry.value !== undefined) await storage.setItem(entry.key, entry.value);
    }
    await commitIndex([
      ...retainedEntries.filter((entry) => !removedKeys.has(entry.key)),
      ...admitted.map(({ value: _value, ...entry }) => entry),
    ]);
  }

  return {
    reconcile: reconcileCache,
    write(input: {
      serverId: string;
      cwd: string | null;
      hash: string;
      generatedAt: string;
      compactSnapshot: CompactProviderSnapshot;
    }) {
      return writeRecord(
        cacheKey(input.serverId, input.cwd),
        {
          version: CACHE_VERSION,
          hash: input.hash,
          generatedAt: input.generatedAt,
        },
        {
          key: bodyKey(input.serverId, input.hash),
          input: {
            version: CACHE_VERSION,
            hash: input.hash,
            generatedAt: input.generatedAt,
            compactSnapshot: input.compactSnapshot,
          },
        },
      );
    },
  };
}

function createMemoryStorage(initial: Map<string, string>) {
  const values = new Map(initial);
  const removedBatches: string[][] = [];
  const storage: ProviderSnapshotStorage = {
    async getItem(key) {
      return values.get(key) ?? null;
    },
    async setItem(key, value) {
      values.set(key, value);
    },
    async removeItem(key) {
      values.delete(key);
    },
    async getAllKeys() {
      return [...values.keys()];
    },
    async multiGet(keys) {
      return keys.map((key) => [key, values.get(key) ?? null] as const);
    },
    async multiRemove(keys) {
      removedBatches.push([...keys]);
      for (const key of keys) values.delete(key);
    },
  };
  return { storage, values, removedBatches };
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

function makeCompact(label: string): CompactProviderSnapshot {
  const entries: ProviderSnapshotEntry[] = [
    {
      provider: "pi",
      status: "ready",
      enabled: true,
      models: [
        {
          provider: "pi",
          id: label,
          label: `${label}-model`,
          thinkingOptions: [],
        },
      ],
    },
  ];
  return compactProviderSnapshot(entries);
}

function buildSeed(
  entryCount: number,
  orphanFraction: number,
  seed: number,
): {
  initialMap: Map<string, string>;
  totalBytes: number;
  existingHashes: string[];
} {
  const rand = createMulberry32(seed);
  const initialMap = new Map<string, string>();
  const indexEntries: ProviderSnapshotIndexEntry[] = [];
  const serverId = "server-1";
  const sharedCompact = makeCompact("shared");

  const orphanCount = Math.floor(entryCount * orphanFraction);
  const liveCount = entryCount - orphanCount;
  const bodyCount = Math.max(1, Math.floor(liveCount * 0.4));
  const refCount = liveCount - bodyCount;
  const existingHashes: string[] = [];

  let totalBytes = 0;

  for (let i = 0; i < bodyCount; i++) {
    const hash = `h-${i}`;
    existingHashes.push(hash);
    const key = bodyKey(serverId, hash);
    const writtenAt = new Date(
      Date.UTC(2026, 7, 1, 0, 0, Math.floor(rand() * 100_000)),
    ).toISOString();
    const value = JSON.stringify({
      version: CACHE_VERSION,
      hash,
      generatedAt: writtenAt,
      compactSnapshot: sharedCompact,
    });
    const bytes = storedBytes(key, value);
    initialMap.set(key, value);
    indexEntries.push({ key, bytes, writtenAt });
    totalBytes += bytes;
  }

  for (let i = 0; i < refCount; i++) {
    const hash = existingHashes[Math.floor(rand() * bodyCount)]!;
    const key = cacheKey(serverId, `/repo/live-${i}`);
    const writtenAt = new Date(
      Date.UTC(2026, 7, 1, 0, 0, Math.floor(rand() * 100_000)),
    ).toISOString();
    const value = JSON.stringify({
      version: CACHE_VERSION,
      hash,
      generatedAt: writtenAt,
    });
    const bytes = storedBytes(key, value);
    initialMap.set(key, value);
    indexEntries.push({ key, bytes, writtenAt, body: bodyKey(serverId, hash) });
    totalBytes += bytes;
  }

  for (let i = 0; i < orphanCount; i++) {
    const missingHash = `missing-${i}`;
    const key = cacheKey(serverId, `/repo/orphan-${i}`);
    const writtenAt = new Date(
      Date.UTC(2026, 7, 1, 0, 0, Math.floor(rand() * 100_000)),
    ).toISOString();
    const value = JSON.stringify({
      version: CACHE_VERSION,
      hash: missingHash,
      generatedAt: writtenAt,
    });
    const bytes = storedBytes(key, value);
    initialMap.set(key, value);
    indexEntries.push({ key, bytes, writtenAt, body: bodyKey(serverId, missingHash) });
    totalBytes += bytes;
  }

  initialMap.set(
    CACHE_INDEX_KEY,
    JSON.stringify({ version: CACHE_INDEX_VERSION, entries: indexEntries }),
  );

  return { initialMap, totalBytes, existingHashes };
}

function median(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

async function measureAsync(
  runs: number,
  fn: () => Promise<void>,
): Promise<{ medianMs: number; minMs: number }> {
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  return { medianMs: median(samples), minMs: Math.min(...samples) };
}

function snapshotSortedEntries(map: Map<string, string>): Array<[string, string]> {
  return [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

async function benchReconcile(entryCount: number, runs: number) {
  const { initialMap, totalBytes } = buildSeed(entryCount, 0.15, 0x1000 + entryCount);
  const tightBudget = Math.floor(totalBytes * 0.45);

  // Equivalence check
  const baseEnv = createMemoryStorage(initialMap);
  const optEnv = createMemoryStorage(initialMap);
  const baseCache = createBaselineProviderSnapshotCache(baseEnv.storage, { maxBytes: tightBudget });
  const optCache = createProviderSnapshotCache(optEnv.storage, { maxBytes: tightBudget });
  await baseCache.reconcile();
  await optCache.read("server-1", "/__trigger_reconcile__");

  assert.equal(
    optEnv.values.get(CACHE_INDEX_KEY),
    baseEnv.values.get(CACHE_INDEX_KEY),
    `reconcileCache(${entryCount}): index JSON mismatch`,
  );
  assert.deepEqual(
    snapshotSortedEntries(optEnv.values),
    snapshotSortedEntries(baseEnv.values),
    `reconcileCache(${entryCount}): storage map mismatch`,
  );
  assert.deepEqual(
    optEnv.removedBatches,
    baseEnv.removedBatches,
    `reconcileCache(${entryCount}): multiRemove order mismatch`,
  );

  // Warmup
  {
    const env = createMemoryStorage(initialMap);
    await createProviderSnapshotCache(env.storage, { maxBytes: tightBudget }).read(
      "server-1",
      "/__warmup__",
    );
  }

  const baseStats = await measureAsync(runs, async () => {
    const env = createMemoryStorage(initialMap);
    await createBaselineProviderSnapshotCache(env.storage, { maxBytes: tightBudget }).reconcile();
  });
  const optStats = await measureAsync(runs, async () => {
    const env = createMemoryStorage(initialMap);
    await createProviderSnapshotCache(env.storage, { maxBytes: tightBudget }).read(
      "server-1",
      "/__trigger__",
    );
  });

  const speedup = baseStats.medianMs / optStats.medianMs;
  console.log(
    `reconcileCache  N=${String(entryCount).padStart(5)} | baseline=${baseStats.medianMs.toFixed(2).padStart(8)} ms | optimized=${optStats.medianMs.toFixed(2).padStart(7)} ms | speedup=${speedup.toFixed(2)}x`,
  );
}

async function benchWriteBurst(entryCount: number, writeCount: number, runs: number) {
  const { initialMap, totalBytes, existingHashes } = buildSeed(entryCount, 0, 0x2000 + entryCount);
  const maxBytes = totalBytes;
  const rand = createMulberry32(0x3000 + entryCount);
  const compact = makeCompact("burst");

  const writes = Array.from({ length: writeCount }, (_, i) => {
    const reuseBody = i % 2 === 0;
    const hash = reuseBody
      ? existingHashes[Math.floor(rand() * existingHashes.length)]!
      : `new-hash-${i}`;
    return {
      serverId: "server-1",
      cwd: `/repo/burst-${i}`,
      hash,
      generatedAt: new Date(Date.UTC(2026, 7, 3, 0, 0, i)).toISOString(),
      compactSnapshot: compact,
    };
  });

  // Equivalence check
  const baseEnv = createMemoryStorage(initialMap);
  const optEnv = createMemoryStorage(initialMap);
  const baseCache = createBaselineProviderSnapshotCache(baseEnv.storage, { maxBytes });
  const optCache = createProviderSnapshotCache(optEnv.storage, { maxBytes });
  await baseCache.reconcile();
  await optCache.read("server-1", "/__init__");
  for (const w of writes) {
    await baseCache.write(w);
    await optCache.write(w);
  }
  assert.equal(
    optEnv.values.get(CACHE_INDEX_KEY),
    baseEnv.values.get(CACHE_INDEX_KEY),
    `writeRecord(${entryCount}): index JSON mismatch`,
  );
  assert.deepEqual(
    snapshotSortedEntries(optEnv.values),
    snapshotSortedEntries(baseEnv.values),
    `writeRecord(${entryCount}): storage map mismatch`,
  );

  // Measure write burst excluding reconcile time for a clean writeRecord comparison
  const baseWriteSamples: number[] = [];
  const optWriteSamples: number[] = [];
  for (let r = 0; r < runs; r++) {
    const bEnv = createMemoryStorage(initialMap);
    const bCache = createBaselineProviderSnapshotCache(bEnv.storage, { maxBytes });
    await bCache.reconcile();
    const bStart = performance.now();
    for (const w of writes) await bCache.write(w);
    baseWriteSamples.push(performance.now() - bStart);

    const oEnv = createMemoryStorage(initialMap);
    const oCache = createProviderSnapshotCache(oEnv.storage, { maxBytes });
    await oCache.read("server-1", "/__init__");
    const oStart = performance.now();
    for (const w of writes) await oCache.write(w);
    optWriteSamples.push(performance.now() - oStart);
  }

  const baseMed = median(baseWriteSamples);
  const optMed = median(optWriteSamples);
  const speedup = baseMed / optMed;
  console.log(
    `writeRecord x${String(writeCount).padStart(2)} N=${String(entryCount).padStart(5)} | baseline=${baseMed.toFixed(2).padStart(8)} ms | optimized=${optMed.toFixed(2).padStart(7)} ms | speedup=${speedup.toFixed(2)}x`,
  );
}

console.log("=== Provider Snapshot Cache Benchmark (reconcileCache + writeRecord) ===");
for (const size of [1_000, 2_500, 5_000, 10_000]) {
  const runs = size <= 2_500 ? 7 : 3;
  await benchReconcile(size, runs);
}
console.log("");
for (const size of [1_000, 2_500, 5_000, 10_000]) {
  const runs = size <= 2_500 ? 5 : 3;
  await benchWriteBurst(size, 40, runs);
}
console.log("\nAll assert.deepEqual equivalence checks passed.");
