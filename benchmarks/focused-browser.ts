import assert from "node:assert/strict";
import {
  collectAllTabs,
  getFocusedBrowserId,
  type SplitNode,
  type SplitPane,
  type WorkspaceLayout,
} from "../paseo/packages/app/src/stores/workspace-layout-actions.ts";
import type { WorkspaceTab } from "../paseo/packages/app/src/workspace-tabs/model.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const iterations = Number(process.argv[3] ?? 30);
const compare = process.argv.includes("--compare");
assert(Number.isSafeInteger(count) && count > 0);
assert(Number.isSafeInteger(iterations) && iterations > 0);

const browser: WorkspaceTab = {
  tabId: "browser",
  target: { kind: "browser", browserId: "fixture-browser" },
  createdAt: 0,
};
const agent: WorkspaceTab = {
  tabId: "unfocused-agent",
  target: { kind: "agent", agentId: "agent" },
  createdAt: 0,
};
let unfocusedReads = 0;
let allowUnfocusedRead = false;
const otherTabs = Array<WorkspaceTab>(count).fill(agent);
const children: SplitNode[] = [
  {
    kind: "pane",
    pane: {
      id: "other",
      tabIds: [],
      focusedTabId: null,
      get tabs() {
        assert(allowUnfocusedRead, "This run needs the pane-local browser focus change");
        unfocusedReads++;
        return otherTabs;
      },
    } as SplitPane,
  },
  {
    kind: "pane",
    pane: { id: "focused", tabIds: [browser.tabId], focusedTabId: browser.tabId, tabs: [browser] },
  } as SplitNode,
];
const layout: WorkspaceLayout = {
  focusedPaneId: "focused",
  root: {
    kind: "group",
    group: { id: "root", direction: "horizontal", sizes: [0.5, 0.5], children },
  },
};

function measure(resolve: () => string | null | undefined) {
  unfocusedReads = 0;
  const start = performance.now();
  for (let i = 0; i < iterations; i++) assert.equal(resolve(), "fixture-browser");
  return { wallMs: performance.now() - start, unfocusedReads };
}

console.log(JSON.stringify({ count, iterations, ...measure(() => getFocusedBrowserId(layout)) }));
if (compare) {
  allowUnfocusedRead = true;
  const baseline = measure(() => {
    const tab = collectAllTabs(layout.root).find(({ tabId }) => tabId === browser.tabId);
    return tab?.target.kind === "browser" ? tab.target.browserId : null;
  });
  console.log(JSON.stringify({ count, iterations, baseline }));
}
