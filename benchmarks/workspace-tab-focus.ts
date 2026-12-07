import assert from "node:assert/strict";
import {
  findPaneById,
  focusTabInLayout,
  normalizeLayout,
} from "../paseo/packages/app/src/stores/workspace-layout-actions.ts";

const counts =
  process.argv.length > 2 ? process.argv.slice(2).map(Number) : [1_000, 10_000, 100_000];
for (const count of counts) {
  assert(Number.isSafeInteger(count) && count >= 3, "Expected at least three tabs");
  const tabs = Array.from({ length: count }, (_, index) => ({
    tabId: `agent_${index}`,
    target: { kind: "agent", agentId: String(index) },
    createdAt: 1,
  }));
  const initial = normalizeLayout({
    root: { kind: "pane", pane: { id: "main", tabs, focusedTabId: tabs[0].tabId } },
    focusedPaneId: "main",
  });

  // Include the former normalization step in the comparison, using the current focus action in both runs.
  for (const normalizeBeforeFocus of [true, false]) {
    let layout = initial;
    const timings: number[] = [];
    for (let iteration = 0; iteration < 35; iteration++) {
      const tabId = tabs[count - 1 - (iteration % 2)].tabId;
      const start = performance.now();
      const next = focusTabInLayout({
        layout: normalizeBeforeFocus ? normalizeLayout(layout) : layout,
        tabId,
      });
      timings.push(performance.now() - start);
      assert(next && findPaneById(next.root, "main")?.focusedTabId === tabId);
      layout = next;
    }
    const sorted = timings.slice(5).sort((a, b) => a - b);
    const medianMs = (sorted[14] + sorted[15]) / 2;
    console.log(JSON.stringify({ tabs: count, normalizeBeforeFocus, medianMs }));
  }
}
