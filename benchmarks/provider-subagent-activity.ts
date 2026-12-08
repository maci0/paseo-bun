import assert from "node:assert/strict";
import { AgentManager } from "../paseo/packages/server/src/server/agent/agent-manager.ts";

const idleCount = Number(process.argv[2] ?? 100_000);
const repeats = Number(process.argv[3] ?? 10);
assert(Number.isSafeInteger(idleCount) && idleCount > 0);
assert(Number.isSafeInteger(repeats) && repeats > 0);
const scoped = process.argv.includes("--scoped");

let idleReads = 0;
const idle = { id: "idle", internal: false };
const parent = { id: "parent", internal: false };
const internal = { id: "internal", internal: true };
const loaded = new Map([parent, internal].map((agent) => [agent.id, agent]));
const indexedParents = new Map([
  [parent.id, new Set(["running"])],
  [internal.id, new Set(["private"])],
  ["unloaded", new Set(["stale"])],
]);
const otherRunning = new Set(["other-child"]);
const runningProviderSubagents = {
  get(id: string) {
    return indexedParents.get(id) ?? (scoped && id.startsWith("other-") ? otherRunning : undefined);
  },
  *keys() {
    yield* indexedParents.keys();
    if (scoped) {
      for (let index = 0; index < idleCount; index++) yield `other-${index}`;
    }
  },
  *[Symbol.iterator]() {
    for (const id of this.keys()) yield [id, this.get(id)] as const;
  },
};
let storeReads = 0;
const manager = {
  agents: {
    get: (id: string) => loaded.get(id) ?? (id.startsWith("other-") ? idle : undefined),
    *values() {
      yield* loaded.values();
      for (let index = 0; index < idleCount; index++) {
        idleReads++;
        yield idle;
      }
    },
  },
  runningProviderSubagents,
  providerSubagents: {
    async list(parentId: string, running: ReadonlySet<string>) {
      storeReads++;
      if (scoped && parentId.startsWith("other-")) return [];
      assert.equal(parentId, parent.id);
      assert(running.has("running"));
      return [{ id: "running" }, { id: "completed" }];
    },
  },
} as unknown as AgentManager;

const start = performance.now();
for (let index = 0; index < repeats; index++) {
  assert.deepEqual(
    await AgentManager.prototype.listProviderSubagentActivity.call(
      manager,
      scoped ? [parent.id] : undefined,
    ),
    [{ id: "running" }],
  );
}
const ms = performance.now() - start;
assert(storeReads === repeats || (scoped && storeReads === (idleCount + 1) * repeats));
console.log(JSON.stringify({ idleCount, repeats, scoped, idleReads, storeReads, ms }));
