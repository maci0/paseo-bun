import assert from "node:assert/strict";
import type { CommandCenterWorkspaceResult } from "../paseo/packages/app/src/command-center/results.ts";
import { createWorkspaceRanker } from "../paseo/packages/app/src/command-center/workspace-search.ts";

const count = Number(process.argv[2] ?? 100_000);
assert(Number.isSafeInteger(count) && count > 0);
const workspace: CommandCenterWorkspaceResult = {
  kind: "workspace",
  id: "workspace:payments",
  serverId: "host",
  workspaceId: "payments",
  title: "Payments refactor",
  subtitle: "Backend",
  changeRequestNumber: null,
  activityAt: null,
  project: { viewKey: "payments", name: "Payments", iconDataUri: null },
  agents: Array.from({ length: count }, (_, index) => ({
    id: `agent-${index}`,
    title: `Agent ${index}`,
    provider: "mock",
  })),
  matchedAgent: null,
  archived: false,
  background: false,
  run() {},
  openAgent() {},
};
const rows = [workspace];
const baselinePath = process.argv[3];
const before = baselinePath
  ? ((await import(baselinePath)).createWorkspaceRanker as typeof createWorkspaceRanker)()
  : null;
const after = createWorkspaceRanker();
const baseline: number[] = [];
const current: number[] = [];
for (let index = 0; index < 6; index++) {
  const oldMs = before ? timeSearch(before) : null;
  const newMs = timeSearch(after);
  if (index === 0) continue;
  if (oldMs !== null) baseline.push(oldMs);
  current.push(newMs);
}
console.log(
  JSON.stringify({
    agents: count,
    beforeMedianMs: baseline.sort((left, right) => left - right)[2],
    afterMedianMs: current.sort((left, right) => left - right)[2],
  }),
);

function timeSearch(rank: ReturnType<typeof createWorkspaceRanker>): number {
  const started = performance.now();
  const result = rank(rows, "pay ref");
  const elapsed = performance.now() - started;
  assert.deepEqual(result, rows);
  assert.equal(result[0], workspace);
  return elapsed;
}
