import assert from "node:assert/strict";
import {
  restoreWorkspaceLayout,
  type SplitNode,
  type SplitPane,
  type WorkspaceLayout,
} from "../paseo/packages/app/src/stores/workspace-layout-actions.ts";

const count = Number(process.argv[2] ?? 10_000);
const rounds = Number(process.argv[3] ?? 9);
assert(Number.isSafeInteger(count) && count > 0);
assert(Number.isSafeInteger(rounds) && rounds > 0);

function createTree(depth: number, id: string): SplitNode {
  if (depth === 0) {
    const pane = {
      id,
      tabIds: [id],
      focusedTabId: id,
      tabs: [{ tabId: id, target: { kind: "agent", agentId: id }, createdAt: 0 }],
    };
    return { kind: "pane", pane: pane satisfies SplitPane };
  }
  return {
    kind: "group",
    group: {
      id,
      direction: depth % 2 ? "horizontal" : "vertical",
      sizes: [0.3, 0.7],
      children: [createTree(depth - 1, id + "L"), createTree(depth - 1, id + "R")],
    },
  };
}

const layout: WorkspaceLayout = { root: createTree(3, "split"), focusedPaneId: null };
const samplesMs: number[] = [];
for (let round = 0; round < rounds; round++) {
  const start = performance.now();
  let focused = 0;
  for (let index = 0; index < count; index++) {
    if (restoreWorkspaceLayout(layout, null).focusedPaneId === "splitLLL") focused++;
  }
  samplesMs.push(performance.now() - start);
  assert.equal(focused, count);
}
console.log(JSON.stringify({ count, rounds, samplesMs }));
