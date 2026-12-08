import assert from "node:assert/strict";
import { deriveEffectiveWorkspaceStatus } from "../paseo/packages/app/src/workspace-status/index.ts";
import type { PendingCreateAttempt } from "../paseo/packages/app/src/stores/create-flow-store.ts";
import type { WorkspaceDescriptor } from "../paseo/packages/app/src/stores/session-store.ts";

const count = Number(process.argv[2] ?? 100_000);
const lookups = Number(process.argv[3] ?? 128);
assert(Number.isSafeInteger(count) && count > 0);
assert(Number.isSafeInteger(lookups) && lookups > 0);
const snapshot: Record<string, PendingCreateAttempt> = {};
for (let index = 0; index < count; index++) {
  const draftId = String(index);
  snapshot[draftId] = {
    draftId,
    serverId: "host",
    workspaceId: draftId,
    agentId: null,
    clientMessageId: draftId,
    text: "",
    timestamp: index,
    lifecycle: "active",
  };
}
const hit = { id: String(count - 1), status: "done", statusEnteredAt: null } as WorkspaceDescriptor;
const miss = { ...hit, id: "missing" };
const get = (workspace: WorkspaceDescriptor) =>
  deriveEffectiveWorkspaceStatus({ workspace, serverId: "host", pendingCreateAttempts: snapshot });

const first = performance.now();
assert.equal(get(hit).enteredAt?.getTime(), count - 1);
const coldMs = performance.now() - first;
const started = performance.now();
for (let index = 0; index < lookups; index++) {
  const found = index % 2 === 0;
  assert.equal(get(found ? hit : miss).status, found ? "running" : "done");
}
console.log(JSON.stringify({ count, lookups, coldMs, warmMs: performance.now() - started }));
