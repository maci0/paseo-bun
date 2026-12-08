import assert from "node:assert/strict";
import {
  getFocusedBrowserId,
  type SplitPane,
  type WorkspaceLayout,
} from "../paseo/packages/app/src/stores/workspace-layout-actions.ts";
import * as focusPolicy from "../paseo/packages/app/src/stores/workspace-tab-focus-policy.ts";
import type { WorkspaceTab } from "../paseo/packages/app/src/workspace-tabs/model.ts";

assert.equal(typeof focusPolicy.findPaneTabIndex, "function", "Requires pane tab position caching");
const { hasPaneTab } = focusPolicy;

const count = Number(process.argv[2] ?? 1_000_000);
const lookups = Number(process.argv[3] ?? 30);
assert(Number.isSafeInteger(count) && count >= 2);
assert(Number.isSafeInteger(lookups) && lookups >= 2);

const agent: WorkspaceTab = {
  tabId: "agent",
  target: { kind: "agent", agentId: "agent" },
  createdAt: 0,
};
const tabs = Array<WorkspaceTab>(count).fill(agent);
const tabIds = Array<string>(count).fill(agent.tabId);
const browserIds = ["browser-a", "browser-b"];
for (const [offset, id] of browserIds.entries()) {
  const index = count - browserIds.length + offset;
  tabIds[index] = id;
  tabs[index] = { tabId: id, target: { kind: "browser", browserId: id }, createdAt: 0 };
}
const layouts: WorkspaceLayout[] = browserIds.map((focusedTabId) => ({
  focusedPaneId: "main",
  root: { kind: "pane", pane: { id: "main", tabIds, focusedTabId, tabs } as SplitPane },
}));

const started = performance.now();
for (const id of browserIds) assert(hasPaneTab(tabIds, id));
const membershipMs = performance.now() - started;
const warm = performance.now();
for (let index = 0; index < lookups; index++) {
  assert.equal(getFocusedBrowserId(layouts[index % 2]), browserIds[index % 2]);
}
console.log(JSON.stringify({ count, lookups, membershipMs, warmMs: performance.now() - warm }));

if (process.argv.includes("--compare")) {
  const before = performance.now();
  for (let index = 0; index < lookups; index++) {
    const found = tabs.find((tab) => tab.tabId === browserIds[index % 2]);
    assert.equal(found?.target.kind === "browser" && found.target.browserId, browserIds[index % 2]);
  }
  console.log(JSON.stringify({ count, lookups, baselineWarmMs: performance.now() - before }));
}
