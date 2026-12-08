import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Agent } from "../paseo/packages/app/src/stores/session-store.ts";

const count = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(count) && count >= 2, "Expected at least two agents");
const fork = process.env.PASEO_BENCH_FORK ?? fileURLToPath(new URL("../paseo/", import.meta.url));
const {
  createWorkspaceAgentVisibilitySelector,
  inheritWorkspaceAgentVisibility,
  hasForeignWorkspaceOwner,
} = await import(resolve(fork, "packages/app/src/workspace-tabs/agent-visibility.ts"));
assert.equal(
  typeof inheritWorkspaceAgentVisibility,
  "function",
  "Set PASEO_BENCH_FORK to a checkout containing the visibility reuse change",
);

const lookupForeignAgents = process.argv.includes("--lookup-foreign");
if (lookupForeignAgents) {
  assert.equal(
    typeof hasForeignWorkspaceOwner,
    "function",
    "Set PASEO_BENCH_FORK to a checkout containing the foreign ownership lookup",
  );
}
const common = { createdAt: new Date(0), updatedAt: new Date(0), archivedAt: null };
const local = { ...common, id: "local", workspaceId: "open" } as Agent;
const foreign = { ...common, id: "000000000000", workspaceId: "other" } as Agent;
let reads = 0;
const initial = {
  *values() {
    reads++;
    yield local;
    for (let index = 0; index < count - 1; index++) {
      reads++;
      yield {
        ...foreign,
        id: String(index).padStart(12, "0"),
        createdAt: new Date((index * 104_729) % count),
      };
    }
  },
  get: (id: string) => (id === local.id ? local : foreign),
} as unknown as Map<string, Agent>;

const select = createWorkspaceAgentVisibilitySelector({
  serverId: "host",
  workspaceId: "open",
  lookupForeignAgents,
  foreignAgentCandidates: lookupForeignAgents ? new Set([local.id]) : undefined,
});
const stateFor = (agents: Map<string, Agent>) => ({
  sessions: { host: { agents, agentDetails: new Map<string, Agent>() } },
});
const state = stateFor(initial);
const started = performance.now();
const visible = select(state);
const initialMs = performance.now() - started;
assert.equal(reads, count);
assert.equal(visible.foreignAgentIds.size, lookupForeignAgents ? 0 : count - 1);
if (lookupForeignAgents) {
  assert.equal(hasForeignWorkspaceOwner(state.sessions.host, "open", foreign.id), true);
  assert.equal(hasForeignWorkspaceOwner(state.sessions.host, "open", local.id), false);
}
assert.deepEqual([...visible.autoOpenAgentIds], ["local"]);

let before = initial;
const updates = 1_000;
const updating = performance.now();
for (let index = 0; index < updates; index++) {
  const changed = { ...foreign, updatedAt: new Date(index + 1) };
  const after = {
    values() {
      throw new Error("A usage update rescanned the agent directory");
    },
    get: () => changed,
  } as unknown as Map<string, Agent>;
  inheritWorkspaceAgentVisibility(before, after, foreign.id);
  state.sessions.host.agents = after;
  assert.strictEqual(select(state), visible);
  before = after;
}
console.log(
  JSON.stringify({
    count,
    reads,
    initialMs,
    updates,
    indexedUpdatesMs: performance.now() - updating,
  }),
);
