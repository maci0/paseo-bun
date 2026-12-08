import assert from "node:assert/strict";
import type { PendingCreateAttempt } from "../paseo/packages/app/src/stores/create-flow-store.ts";
import type { WorkspaceTab } from "../paseo/packages/app/src/workspace-tabs/model.ts";
import { createWorkspacePendingDraftSelector } from "../paseo/packages/app/src/workspace-tabs/agent-visibility.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const notifications = Number(process.argv[3] ?? 100);
assert(Number.isSafeInteger(count) && count > 0);
assert(Number.isSafeInteger(notifications) && notifications > 0);

const agent: Pick<WorkspaceTab, "target"> = { target: { kind: "agent", agentId: "agent" } };
const draft: Pick<WorkspaceTab, "target"> = { target: { kind: "draft", draftId: "draft" } };
const tabs = {
  *[Symbol.iterator]() {
    for (let index = 1; index < count; index++) yield agent;
    yield draft;
  },
};
const pending: PendingCreateAttempt = {
  draftId: "unrelated",
  serverId: "host",
  agentId: null,
  clientMessageId: "message",
  text: "",
  timestamp: 0,
  lifecycle: "active",
};
const states: { pendingByDraftId: Record<string, PendingCreateAttempt> }[] = Array.from(
  { length: notifications },
  (_, index) => ({
    pendingByDraftId: { unrelated: { ...pending, timestamp: index } },
  }),
);
const setup = performance.now();
const select = createWorkspacePendingDraftSelector(tabs, "host");
const setupMs = performance.now() - setup;
const started = performance.now();
for (const state of states) assert.equal(select(state), false);
console.log(
  JSON.stringify({
    count,
    notifications,
    setupMs,
    selectedChanges: 0,
    wallMs: performance.now() - started,
  }),
);

if (process.argv.includes("--compare")) {
  let visited = 0;
  const before = performance.now();
  for (const state of states) {
    let active = false;
    for (const { target } of tabs) {
      visited++;
      if (target.kind !== "draft") continue;
      const entry = state.pendingByDraftId[target.draftId];
      if (entry?.serverId === "host" && entry.lifecycle === "active") {
        active = true;
        break;
      }
    }
    assert.equal(active, false);
  }
  console.log(
    JSON.stringify({
      count,
      notifications,
      visited,
      selectedChanges: notifications,
      baselineWallMs: performance.now() - before,
    }),
  );
}
