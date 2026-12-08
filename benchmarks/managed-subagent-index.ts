import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Agent } from "../paseo/packages/app/src/stores/session-store.ts";

const count = Number(process.argv[2] ?? 100_000_000);
assert(Number.isSafeInteger(count) && count >= 2, "Expected at least two agents");
const fork = process.env.PASEO_BENCH_FORK ?? fileURLToPath(new URL("../paseo/", import.meta.url));
const { managedSubagentIds, inheritManagedSubagentIndex } = await import(
  resolve(fork, "packages/app/src/subagents/managed-index.ts")
);
const root = { labels: {} } as Agent;
const changedRoot = { ...root, title: "Updated" };
const child = { labels: { "paseo.parent-agent-id": "parent" } } as unknown as Agent;
const childId = String(count - 1);
let reads = 0;

const initial = {
  *[Symbol.iterator]() {
    for (let index = 0; index < count; index++) {
      reads++;
      yield [String(index), index === count - 1 ? child : root];
    }
  },
  get: (id: string) => (id === childId ? child : root),
} as unknown as ReadonlyMap<string, Agent>;

const started = performance.now();
const children = managedSubagentIds(initial, "host", "host", "parent");
const initialMs = performance.now() - started;
assert.deepEqual([...children], [childId]);
assert.equal(reads, count);

const updates = 1_000;
let previous = initial;
const updating = performance.now();
for (let update = 0; update < updates; update++) {
  const next = {
    *[Symbol.iterator]() {
      throw new Error("An unrelated update rescanned the agent map");
    },
    get: (id: string) => (id === childId ? child : changedRoot),
  } as unknown as ReadonlyMap<string, Agent>;
  inheritManagedSubagentIndex(previous, next, "host", "0");
  assert.strictEqual(managedSubagentIds(next, "host", "host", "parent"), children);
  previous = next;
}
const indexedUpdatesMs = performance.now() - updating;
console.log(JSON.stringify({ count, reads, initialMs, updates, indexedUpdatesMs }));
