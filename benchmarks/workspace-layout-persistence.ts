import assert from "node:assert/strict";
import {
  createWorkspaceLayoutSerializer,
  createWorkspaceLayoutWriteSchema,
  WorkspaceLayoutPersistedStateSchema,
} from "../paseo/packages/app/src/stores/workspace-layout-storage.ts";

const counts = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [1_000, 10_000];
for (const count of counts) {
  assert(Number.isSafeInteger(count) && count > 0);
  const layouts = Object.fromEntries(
    Array.from({ length: count }, (_, index) => {
      const tabs = Array.from({ length: 8 }, (_, tab) => ({
        tabId: `agent_${tab}`,
        target: { kind: "agent", agentId: String(tab) },
        createdAt: 1,
      }));
      const pane = {
        id: "main",
        tabs,
        tabIds: tabs.map((tab) => tab.tabId),
        focusedTabId: "agent_0",
      };
      return [String(index), { root: { kind: "pane", pane }, focusedPaneId: "main" }];
    }),
  );
  for (const [mode, schema] of [
    ["strict", WorkspaceLayoutPersistedStateSchema],
    ["cached validation", createWorkspaceLayoutWriteSchema()],
    ["cached validation and encoding", createWorkspaceLayoutWriteSchema()],
  ] as const) {
    const serialize =
      mode === "cached validation and encoding"
        ? createWorkspaceLayoutSerializer()
        : JSON.stringify;
    const samples: number[] = [];
    for (let index = 0; index < 24; index++) {
      const original = layouts["0"];
      const focusedTabId = `agent_${index % 8}`;
      const updated = {
        ...original,
        root: { ...original.root, pane: { ...original.root.pane, focusedTabId } },
      };
      const next = { layoutByWorkspace: { ...layouts, "0": updated } };
      const start = performance.now();
      const json = serialize({ state: schema.parse(next), version: 2 });
      samples.push(performance.now() - start);
      assert.equal(
        JSON.parse(json).state.layoutByWorkspace["0"].root.pane.focusedTabId,
        focusedTabId,
      );
    }
    const sorted = samples.slice(4).sort((a, b) => a - b);
    console.log(
      JSON.stringify({ workspaces: count, mode, medianMs: (sorted[9] + sorted[10]) / 2 }),
    );
  }
}
