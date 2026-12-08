import assert from "node:assert/strict";
import { ReplicaCache } from "../paseo/packages/app/src/runtime/replica-cache/index.ts";
import type {
  ReplicaRowSize,
  ReplicaRowStore,
} from "../paseo/packages/app/src/runtime/replica-cache/row-store.ts";

const count = Number(process.argv[2] ?? 100_000);
const iterations = Number(process.argv[3] ?? 1_000);
assert(Number.isSafeInteger(count) && count > 0);
assert(Number.isSafeInteger(iterations) && iterations > 0);
const Cache = process.argv[4]
  ? ((await import(process.argv[4])).ReplicaCache as typeof ReplicaCache)
  : ReplicaCache;
const rows: ReplicaRowSize[] = Array.from({ length: count }, (_, index) => ({
  serverId: "local",
  kind: "timeline",
  id: `history-${index}`,
  bytes: 64,
}));
let writes = 0;
let latestPayload: string | undefined;
const store: ReplicaRowStore = {
  async open() {},
  async read() {
    return [];
  },
  async readIndex() {
    return [{ serverId: "local", rows }];
  },
  async apply(changes) {
    assert.equal(changes.upserts.length, 1);
    assert.equal(changes.deletes.length, 0);
    latestPayload = changes.upserts[0]?.payload;
    writes++;
  },
  async deleteHost() {
    throw new Error("Unexpected eviction");
  },
  async renameHost() {},
  async clear() {},
};
const cache = new Cache(store, { clearLegacyCache: async () => undefined });
cache.setHosts(["local"]);

async function commit(index: number) {
  cache.commitTimeline("local", "active", {
    agentId: "active",
    range: null,
    hasOlder: false,
    items: [
      { kind: "assistant_message", id: "recent", text: String(index), timestamp: new Date(0) },
    ],
  });
  await cache.flush();
}

await commit(-1);
const start = performance.now();
for (let index = 0; index < iterations; index++) await commit(index);
const elapsedMs = performance.now() - start;
assert.equal(writes, iterations + 1);
assert(latestPayload);
assert.equal(JSON.parse(latestPayload).items[0].text, String(iterations - 1));
console.log({ count, iterations, elapsedMs });
