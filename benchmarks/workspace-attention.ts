import assert from "node:assert/strict";
import { groupClearableAgentIds } from "../paseo/packages/server/src/server/agent-attention-policy.ts";

const count = Number(process.argv[2] ?? 10_000);
const lookups = Number(process.argv[3] ?? count);
assert(Number.isSafeInteger(count) && count > 0);
assert(Number.isSafeInteger(lookups) && lookups > 0);
const baseline = process.argv[4] === "--baseline";
const agents = Array.from({ length: count }, (_, i) => ({
  id: String(i),
  workspaceId: String(i),
  requiresAttention: true,
}));
const start = performance.now();
const index = baseline ? null : groupClearableAgentIds(agents);
let matches = 0;
for (let i = 0; i < lookups; i++) {
  const workspace = agents[i % count]!.workspaceId;
  const ids = index
    ? index.get(workspace)!
    : agents.filter((agent) => agent.workspaceId === workspace).map((agent) => agent.id);
  assert.equal(ids.length, 1);
  assert.equal(ids[0], workspace);
  matches += ids.length;
}
assert.equal(matches, lookups);
console.log({ count, lookups, wallMs: performance.now() - start });
