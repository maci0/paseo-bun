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
  project: { viewKey: "payments", name: "Payments", iconTarget: null },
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
const refineAgents = process.argv[4] === "--refine-agents";
const weakWorkspaceMatch = process.argv[4] === "--weak-workspace-match";
const searchAgents = refineAgents || weakWorkspaceMatch || process.argv[4] === "--search-agents";
const before = baselinePath
  ? ((await import(baselinePath)).createWorkspaceRanker as typeof createWorkspaceRanker)
  : null;
const baseline: number[] = [];
const current: number[] = [];
for (let index = 0; index < 6; index++) {
  const oldMs = before ? timeSearch(before()) : null;
  const newMs = timeSearch(createWorkspaceRanker());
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
  const agentNumber = String(count - 1);
  if (refineAgents) rank(rows, `pay ${agentNumber.slice(0, -1)}`);
  const started = performance.now();
  const workspaceToken = weakWorkspaceMatch ? "ments" : "pay";
  const result = rank(rows, searchAgents ? `${workspaceToken} ${agentNumber}` : "pay ref");
  const elapsed = performance.now() - started;
  assert.equal(result.length, 1);
  assert.equal(result[0]!.id, workspace.id);
  if (searchAgents) assert.equal(result[0]!.matchedAgent?.id, `agent-${count - 1}`);
  else assert.equal(result[0], workspace);
  return elapsed;
}
