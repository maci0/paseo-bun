import assert from "node:assert/strict";
import {
  cacheAgentPagePlacements,
  collectAgentDirectoryPage,
} from "../paseo/packages/server/src/server/agent/directory-page.ts";
import { prepareAgentHistoryQuery } from "../paseo/packages/server/src/server/agent-history-search.ts";
import type {
  AgentSnapshotPayload,
  ProjectPlacementPayload,
} from "../paseo/packages/server/src/server/messages.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const legacy = process.argv.includes("--baseline");
const uniqueWorkspaces = process.argv.includes("--unique-workspaces");
assert(!uniqueWorkspaces || !legacy);
const distinct = process.argv.includes("--distinct");
assert(Number.isSafeInteger(count) && count > 0);
const candidate = { id: "miss", workspaceId: "billing", title: null } as AgentSnapshotPayload;
const match = { ...candidate, id: "match", title: "Invoice" };
const placement = {
  projectName: "Billing",
  workspaceName: "Stripe",
  checkout: { currentBranch: "main" },
} as ProjectPlacementPayload;
function* candidates() {
  for (let i = 0; i < count; i++) {
    if (uniqueWorkspaces) yield { ...candidate, workspaceId: String(i) };
    else yield distinct ? { ...candidate, id: String(i) } : candidate;
  }
  yield match;
}

async function previousPage() {
  const lookup = Promise.resolve(placement);
  const search = prepareAgentHistoryQuery("stripe invoice");
  const iterator = candidates();
  const entries: AgentSnapshotPayload[] = [];
  let done = false;
  while (!done) {
    const batch: AgentSnapshotPayload[] = [];
    while (batch.length < 25) {
      const next = iterator.next();
      if (next.done) {
        done = true;
        break;
      }
      batch.push(next.value);
    }
    const matches = await Promise.all(
      batch.map(async (agent) => {
        const project = await lookup;
        return search({ agent, project }) ? agent : null;
      }),
    );
    for (const agent of matches) if (agent) entries.push(agent);
  }
  return entries;
}

let loads = 0;
const lookup = cacheAgentPagePlacements(async (id) => {
  loads++;
  return uniqueWorkspaces && id !== match.workspaceId ? null : placement;
});
const start = performance.now();
const heartbeat = new Promise<number>((resolve) =>
  setImmediate(() => resolve(performance.now() - start)),
);
const entries = legacy
  ? await previousPage()
  : (
      await collectAgentDirectoryPage({
        candidates: candidates(),
        limit: 200,
        getPlacement: lookup,
        search: "stripe invoice",
      })
    ).map(({ agent }) => agent);
const wallMs = performance.now() - start;
assert.deepEqual(
  entries.map(({ id }) => id),
  ["match"],
);
assert.equal(loads, legacy ? 0 : uniqueWorkspaces ? count + 1 : 1);
console.log({ count, legacy, distinct, uniqueWorkspaces, wallMs, firstOtherTaskMs: await heartbeat });
