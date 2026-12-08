import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Agent } from "../paseo/packages/app/src/stores/session-store.ts";

const count = Number(process.argv[2] ?? 100_000_000);
assert(Number.isSafeInteger(count) && count >= 2, "Expected at least two agents");
const fork = process.env.PASEO_BENCH_FORK ?? fileURLToPath(new URL("../paseo/", import.meta.url));
const { buildWorkspaceAgentActivityIndex, updateWorkspaceAgentActivityIndex } = await import(
  resolve(fork, "packages/app/src/utils/workspace-agent-activity.ts")
);
assert.equal(
  typeof updateWorkspaceAgentActivityIndex,
  "function",
  "Set PASEO_BENCH_FORK to a checkout containing the incremental workspace activity change",
);

const root = {
  workspaceId: "workspace",
  status: "idle",
  turn: { phase: "idle", cancellationRequestId: null },
  pendingPermissions: [],
  updatedAt: new Date(0),
} as unknown as Agent;
const first = { ...root, id: "0", updatedAt: new Date(1) };
const second = { ...root, id: "1", updatedAt: new Date(2) };
let reads = 0;
const initial = {
  *values() {
    reads += 2;
    yield first;
    yield second;
    for (let index = 2; index < count; index++) {
      reads++;
      yield { ...root, id: String(index) };
    }
  },
  get: (id: string) => (id === first.id ? first : second),
} as unknown as ReadonlyMap<string, Agent>;

const started = performance.now();
let activity = buildWorkspaceAgentActivityIndex(initial);
const initialMs = performance.now() - started;
assert.equal(reads, count);
const enteredAt = activity.get("workspace")?.enteredAt;
assert.equal(enteredAt, second.updatedAt);

const updates = 1_000;
let previous = initial;
let winner = second;
const updating = performance.now();
for (let index = 0; index < updates; index++) {
  const oldWinner = winner;
  const updated = { ...root, id: String(index % 2), updatedAt: new Date(index + 3) };
  const next = {
    values() {
      throw new Error("An eligible single-agent update rescanned the agent directory");
    },
    get: (id: string) => (id === updated.id ? updated : oldWinner),
  } as unknown as ReadonlyMap<string, Agent>;
  activity = updateWorkspaceAgentActivityIndex(previous, next, activity, updated.id);
  assert.equal(activity.get("workspace")?.agentId, updated.id);
  assert.equal(activity.get("workspace")?.enteredAt, enteredAt);
  previous = next;
  winner = updated;
}
const indexedUpdatesMs = performance.now() - updating;
console.log(JSON.stringify({ count, reads, initialMs, updates, indexedUpdatesMs }));
