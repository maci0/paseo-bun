import assert from "node:assert/strict";
import {
  closeTabInLayout,
  findPaneById,
  moveTabToPaneInLayout,
  splitPaneInLayout,
  type SplitNode,
  type WorkspaceLayout,
} from "../paseo/packages/app/src/stores/workspace-layout-actions.ts";
import type { WorkspaceTab } from "../paseo/packages/app/src/workspace-tabs/model.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const iterations = Number(process.argv[3] ?? 10);
const withParent = process.argv.includes("--parent");
assert(Number.isSafeInteger(count) && count > 0);
assert(Number.isSafeInteger(iterations) && iterations > 0);

const agentTab = (id: string): WorkspaceTab => ({
  tabId: id,
  target: { kind: "agent", agentId: id },
  createdAt: 0,
});

function pane(id: string, tabs: WorkspaceTab[], tabIds: string[]): SplitNode {
  const content = { id, tabs, tabIds, focusedTabId: tabIds[0] };
  return { kind: "pane", pane: content };
}

const unrelated = agentTab("unrelated");
const layout: WorkspaceLayout = {
  focusedPaneId: "source",
  ...(withParent ? { parentTabIdByTabId: { neighbor: "target-tab" } } : {}),
  root: {
    kind: "group",
    group: {
      id: "root",
      direction: "horizontal",
      sizes: [33, 33, 34],
      children: [
        pane("source", [agentTab("active"), agentTab("neighbor")], ["active", "neighbor"]),
        pane("target", [agentTab("target-tab")], ["target-tab"]),
        pane("unrelated", Array(count).fill(unrelated), Array(count).fill(unrelated.tabId)),
      ],
    },
  },
};

const departure = { layout, tabId: "active" };
for (const [name, change] of [
  ["close", () => closeTabInLayout({ ...departure, explorerSidebarPaneId: null })],
  ["move", () => moveTabToPaneInLayout({ ...departure, toPaneId: "target" })],
  ["split", () => splitPaneInLayout({
    ...departure,
    targetPaneId: "target",
    position: "bottom",
    createNodeId: (prefix) => prefix + "-new",
    maxTreeDepth: 10,
  })?.layout],
] as const) {
  const start = performance.now();
  for (let index = 0; index < iterations; index++) {
    const result = change();
    assert(result);
    assert.equal(findPaneById(result.root, "source")?.focusedTabId, "neighbor");
    assert.deepEqual(result.parentTabIdByTabId, layout.parentTabIdByTabId);
    assert.equal(findPaneById(result.root, "unrelated"), findPaneById(layout.root, "unrelated"));
  }
  console.log(JSON.stringify({ name, count, iterations, withParent, ms: performance.now() - start }));
}
