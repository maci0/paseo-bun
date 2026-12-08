import assert from "node:assert/strict";
import {
  createWorkspaceLayoutSerializer,
  createWorkspaceLayoutWriteSchema,
  WorkspaceLayoutPersistedStateSchema,
} from "../paseo/packages/app/src/stores/workspace-layout-storage.ts";

const comparisonPath = process.env.PASEO_BENCH_LAYOUT_PERSISTENCE_COMPARE;
const comparison:
  | {
      createWorkspaceLayoutSerializer: typeof createWorkspaceLayoutSerializer;
      createWorkspaceLayoutWriteSchema: typeof createWorkspaceLayoutWriteSchema;
    }
  | undefined = comparisonPath ? await import(comparisonPath) : undefined;
const baselinePath = process.env.PASEO_BENCH_LAYOUT_PERSISTENCE_BASELINE;
const baseline: NonNullable<typeof comparison> = baselinePath
  ? await import(baselinePath)
  : { createWorkspaceLayoutSerializer, createWorkspaceLayoutWriteSchema };
const metadataOnly = process.env.PASEO_BENCH_LAYOUT_METADATA_ONLY === "1";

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
  for (const [mode, schema] of comparison
    ? ([
        ["cached validation and encoding", baseline.createWorkspaceLayoutWriteSchema()],
        ["comparison", comparison.createWorkspaceLayoutWriteSchema()],
      ] as const)
    : ([
        ["strict", WorkspaceLayoutPersistedStateSchema],
        ["cached validation", createWorkspaceLayoutWriteSchema()],
        ["cached validation and encoding", baseline.createWorkspaceLayoutWriteSchema()],
      ] as const)) {
    const serialize =
      mode === "comparison" && comparison
        ? comparison.createWorkspaceLayoutSerializer()
        : mode === "cached validation and encoding"
          ? baseline.createWorkspaceLayoutSerializer()
          : JSON.stringify;
    const samples: number[] = [];
    const roundTripSamples: number[] = [];
    for (let index = 0; index < 24; index++) {
      const original = layouts["0"];
      const focusedTabId = `agent_${index % 8}`;
      const updated = {
        ...original,
        root: { ...original.root, pane: { ...original.root.pane, focusedTabId } },
      };
      const next = metadataOnly
        ? { layoutByWorkspace: layouts, explorerSidebarWidthByWorkspace: { "0": index } }
        : { layoutByWorkspace: { ...layouts, "0": updated } };
      const start = performance.now();
      const json = serialize({ state: schema.parse(next), version: 2 });
      samples.push(performance.now() - start);
      const parsed = JSON.parse(json).state;
      roundTripSamples.push(performance.now() - start);
      if (metadataOnly) {
        assert.equal(parsed.explorerSidebarWidthByWorkspace["0"], index);
      }
      assert.equal(
        parsed.layoutByWorkspace["0"].root.pane.focusedTabId,
        metadataOnly ? "agent_0" : focusedTabId,
      );
    }
    const sorted = samples.slice(4).sort((a, b) => a - b);
    const roundTrip = roundTripSamples.slice(4).sort((a, b) => a - b);
    console.log(
      JSON.stringify({
        workspaces: count,
        mode,
        medianMs: (sorted[9] + sorted[10]) / 2,
        roundTripMedianMs: (roundTrip[9] + roundTrip[10]) / 2,
      }),
    );
  }
}
