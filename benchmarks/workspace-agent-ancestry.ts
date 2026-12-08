import assert from "node:assert/strict";
import { resolveWorkspaceRootAgent } from "../paseo/packages/server/src/server/workspace-directory";

type Agent = Parameters<typeof resolveWorkspaceRootAgent>[0];

const count = Number(process.argv[2] ?? 10_000);
assert(Number.isSafeInteger(count) && count > 1);
const agents = Array.from({ length: count }, (_, index) => ({
  id: String(index),
  workspaceId: "workspace",
  labels: index > 0 ? { "paseo.parent-agent-id": String(index - 1) } : {},
})) as Agent[];
const index = new Map(agents.map((agent) => [agent.id, agent]));
for (const cached of process.argv.includes("--cached-only") ? [true] : [false, true]) {
  const roots = cached ? new Map<string, Agent | null>() : undefined;
  const started = performance.now();
  // Start at the deepest descendant to test path compression with reverse input order.
  for (let position = count - 1; position >= 0; position--) {
    assert.equal(resolveWorkspaceRootAgent(agents[position]!, index, roots), agents[0]);
  }
  console.log(JSON.stringify({ count, cached, elapsedMs: performance.now() - started }));
}
