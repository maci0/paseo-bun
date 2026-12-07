import assert from "node:assert/strict";
import {
  ReplicaCache,
  type CachedTimeline,
} from "../paseo/packages/app/src/runtime/replica-cache/index.ts";
import type { ReplicaRowStore } from "../paseo/packages/app/src/runtime/replica-cache/row-store.ts";
import type { StreamItem } from "../paseo/packages/app/src/types/stream.ts";

const count = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(count) && count > 0);
const item: StreamItem = {
  kind: "assistant_message",
  id: "older",
  turnId: "old-turn",
  text: "Earlier answer",
  timestamp: new Date(0),
};
const recent = Array.from({ length: 60 }, (_, index) => ({
  ...item,
  id: `recent-${index}`,
  turnId: "recent-turn",
}));

// A dense logical history backed by one old item keeps fixture allocation out of the benchmark.
const sparseHistory: StreamItem[] = [];
sparseHistory.length = count + recent.length;
const items = new Proxy(sparseHistory, {
  has(target, key) {
    return typeof key === "string" && /^\d+$/.test(key) && Number(key) < target.length
      ? true
      : Reflect.has(target, key);
  },
  get(target, key, receiver) {
    if (typeof key !== "string" || !/^\d+$/.test(key)) return Reflect.get(target, key, receiver);
    const index = Number(key);
    return index < count ? item : recent[index - count];
  },
});
const timeline: CachedTimeline = { agentId: "agent", items, range: null, hasOlder: true };
const Cache = process.argv[3]
  ? ((await import(process.argv[3])).ReplicaCache as typeof ReplicaCache)
  : ReplicaCache;
const results = [];
for (let sample = 0; sample < 5; sample++) {
  let payload: string | undefined;
  const store: ReplicaRowStore = {
    async open() {},
    async read() {
      return [];
    },
    async readIndex() {
      return [];
    },
    async apply(changes) {
      payload = changes.upserts[0]?.payload;
    },
    async deleteHost() {},
    async renameHost() {},
    async clear() {},
  };
  const cache = new Cache(store, { clearLegacyCache: async () => undefined });
  cache.setHosts(["local"]);
  const start = performance.now();
  cache.commitTimeline("local", timeline.agentId, timeline);
  await cache.flush();
  results.push(performance.now() - start);
  assert(payload);
  const stored = JSON.parse(payload);
  assert.deepEqual(
    stored.items.map((entry: { id: string }) => entry.id),
    recent.map(({ id }) => id),
  );
  assert.equal(stored.range, null);
}
console.log({ items: items.length, medianMs: results.sort((a, b) => a - b)[2] });
