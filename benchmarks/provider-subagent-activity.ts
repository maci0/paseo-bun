import assert from "node:assert/strict";
import { AgentManager } from "../paseo/packages/server/src/server/agent/agent-manager.ts";

const idleCount = Number(process.argv[2] ?? 100_000);
const repeats = Number(process.argv[3] ?? 10);
assert(Number.isSafeInteger(idleCount) && idleCount > 0);
assert(Number.isSafeInteger(repeats) && repeats > 0);
const scoped = process.argv.includes("--scoped");

if (process.argv.includes("--inactive-scope")) {
  const runningProviderSubagents = new Map();
  const manager = { runningProviderSubagents } as unknown as AgentManager;
  for (const eager of idleCount > 10_000_000 ? [false] : [true, false, false, true]) {
    let parentReads = 0;
    function* parents() {
      for (let index = 0; index < idleCount; index++) {
        parentReads++;
        yield String(index);
      }
    }
    const start = performance.now();
    if (eager) for (const id of parents()) runningProviderSubagents.get(id);
    else
      assert.deepEqual(
        await AgentManager.prototype.listProviderSubagentActivity.call(manager, parents()),
        [],
      );
    const elapsedMs = performance.now() - start;
    assert.equal(parentReads, eager ? idleCount : 0);
    console.log(JSON.stringify({ idleCount, eager, parentReads, elapsedMs }));
  }
  process.exit(0);
}

if (process.argv.includes("--active-parents")) {
  const parents = Array.from({ length: idleCount }, (_, index) => String(index));
  const running = new Set(["child"]);
  for (const eager of [true, false, false, true]) {
    let inFlight = 0;
    let peakInFlight = 0;
    const store = {
      async list(parentAgentId: string) {
        peakInFlight = Math.max(peakInFlight, ++inFlight);
        await Promise.resolve();
        inFlight--;
        return [{ id: "child", parentAgentId }];
      },
    };
    const manager = {
      agents: { get: () => ({ internal: false }) },
      runningProviderSubagents: { get: () => running, size: idleCount },
      providerSubagents: store,
    } as unknown as AgentManager;
    const start = performance.now();
    const result = eager
      ? (
          await Promise.all(
            parents.map((id) =>
              store.list(id).then((listed) => listed.filter((child) => running.has(child.id))),
            ),
          )
        ).flat()
      : await AgentManager.prototype.listProviderSubagentActivity.call(manager, parents);
    const elapsedMs = performance.now() - start;
    assert.equal(result.length, idleCount);
    for (let index = 0; index < result.length; index++)
      assert.equal(result[index]!.parentAgentId, parents[index]);
    assert.equal(peakInFlight, eager ? idleCount : Math.min(idleCount, 128));
    console.log(JSON.stringify({ idleCount, eager, peakInFlight, elapsedMs }));
  }
  process.exit(0);
}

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
  size: indexedParents.size,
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
