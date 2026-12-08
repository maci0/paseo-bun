import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { WorkspaceTabSnapshot } from "../paseo/packages/app/src/stores/workspace-layout-actions.ts";

const count = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(count) && count >= 1, "Expected a positive agent count");
const canonical = process.argv.includes("--canonical");
const fork = process.env.PASEO_BENCH_FORK ?? fileURLToPath(new URL("../paseo/", import.meta.url));
const { createDefaultLayout, reconcileWorkspaceTabs, collectAllTabs } = await import(
  resolve(fork, "packages/app/src/stores/workspace-layout-actions.ts")
);
const emptySnapshot: WorkspaceTabSnapshot = {
  agentsHydrated: true,
  terminalsHydrated: true,
  activeAgentIds: [],
  autoOpenAgentIds: [],
  standaloneTerminalIds: [],
};
const initial = reconcileWorkspaceTabs(
  { layout: createDefaultLayout(), explorerSidebarPaneId: null },
  {
    ...emptySnapshot,
    activeAgentIds: ["visible", "stale"],
    autoOpenAgentIds: ["visible", "stale"],
  },
);
let reads = 0;
let membershipChecks = 0;
const agents = {
  size: count,
  has(id: string) {
    membershipChecks++;
    if (id === "visible") return true;
    const index = Number(id.slice("active-".length));
    return id.startsWith("active-") && Number.isInteger(index) && index > 0 && index < count;
  },
  *[Symbol.iterator]() {
    assert(!canonical, "Canonical reconciliation scanned the full active-agent set");
    reads++;
    yield "visible";
    for (let index = 1; index < count; index++) {
      reads++;
      yield `active-${index}`;
    }
  },
} as unknown as ReadonlySet<string>;

const started = performance.now();
const next = reconcileWorkspaceTabs(initial, {
  ...emptySnapshot,
  activeAgentIds: agents,
  canonicalActiveAgentIds: canonical ? agents : undefined,
});
const ms = performance.now() - started;
assert.deepEqual(
  collectAllTabs(next.layout.root).flatMap(({ target }) =>
    target.kind === "agent" ? [target.agentId] : [],
  ),
  ["visible"],
);
assert.equal(reads, canonical ? 0 : count);
console.log(JSON.stringify({ count, canonical, reads, membershipChecks, ms }));
