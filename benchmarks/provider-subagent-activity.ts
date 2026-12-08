import assert from "node:assert/strict";
import { AgentManager } from "../paseo/packages/server/src/server/agent/agent-manager.ts";

const idleCount = Number(process.argv[2] ?? 100_000);
const repeats = Number(process.argv[3] ?? 10);
assert(Number.isSafeInteger(idleCount) && idleCount > 0);
assert(Number.isSafeInteger(repeats) && repeats > 0);

let idleReads = 0;
const idle = { id: "idle", internal: false };
const parent = { id: "parent", internal: false };
const internal = { id: "internal", internal: true };
const loaded = new Map([parent, internal].map((agent) => [agent.id, agent]));
const runningProviderSubagents = new Map([
  [parent.id, new Set(["running"])],
  [internal.id, new Set(["private"])],
  ["unloaded", new Set(["stale"])],
]);
let storeReads = 0;
const manager = {
  agents: {
    get: (id: string) => loaded.get(id),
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
      assert.equal(parentId, parent.id);
      assert(running.has("running"));
      storeReads++;
      return [{ id: "running" }, { id: "completed" }];
    },
  },
} as unknown as AgentManager;

const start = performance.now();
for (let index = 0; index < repeats; index++) {
  assert.deepEqual(await AgentManager.prototype.listProviderSubagentActivity.call(manager), [
    { id: "running" },
  ]);
}
const ms = performance.now() - start;
assert.equal(storeReads, repeats);
console.log(JSON.stringify({ idleCount, repeats, idleReads, storeReads, ms }));
