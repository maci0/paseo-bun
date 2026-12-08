import assert from "node:assert/strict";
import { panelResourceKey } from "../paseo/packages/app/src/panels/panel-manifest.ts";
import { deriveWorkspacePaneState } from "../paseo/packages/app/src/screens/workspace/workspace-pane-state.ts";
import {
  syncPaneTabFocusHistory,
  type PaneTabFocusHistory,
} from "../paseo/packages/app/src/stores/workspace-tab-focus-policy.ts";
import {
  collectAllTabs,
  createTabInLayout,
  findPaneById,
  findPaneContainingTab,
  findTabById,
  findTabMatching,
  focusTabInLayout,
  normalizeLayout,
} from "../paseo/packages/app/src/stores/workspace-layout-actions.ts";

const counts =
  process.argv.length > 2 ? process.argv.slice(2).map(Number) : [1_000, 10_000, 100_000];
if (process.env.PASEO_BENCH_FOCUS_HISTORY === "1") {
  for (const count of counts) {
    assert(Number.isSafeInteger(count) && count >= 3, "Expected at least three tabs");
    const tabIds = Array.from({ length: count }, (_, index) => `chat-${index}`);
    for (const reuseMembership of [false, true]) {
      let pane = { id: "main", tabIds, focusedTabId: tabIds[0] };
      let history: PaneTabFocusHistory = { main: [pane.focusedTabId] };
      const timings: number[] = [];
      for (let iteration = 0; iteration < 16; iteration++) {
        const focusedTabId = tabIds[count - 1 - (iteration % 2)];
        const next = { id: pane.id, tabIds: reuseMembership ? tabIds : [...tabIds], focusedTabId };
        const start = performance.now();
        history = syncPaneTabFocusHistory({
          previousHistory: history,
          previousPanes: [pane],
          nextPanes: [next],
        });
        timings.push(performance.now() - start);
        assert.equal(history.main[0], focusedTabId);
        pane = next;
      }
      const sorted = timings.slice(2).sort((a, b) => a - b);
      console.log(
        JSON.stringify({ tabs: count, reuseMembership, medianMs: (sorted[6] + sorted[7]) / 2 }),
      );
    }
  }
  process.exit(0);
}

for (const count of counts) {
  assert(Number.isSafeInteger(count) && count >= 3, "Expected at least three tabs");
  const tabs = Array.from({ length: count }, (_, index) => ({
    tabId: `agent_${index}`,
    target: { kind: "agent" as const, agentId: String(index) },
    createdAt: 1,
  }));
  if (process.env.PASEO_BENCH_PANE_DERIVATION === "1") {
    const tabIds = tabs.map(({ tabId }) => tabId);
    for (const reused of [false, true]) {
      const timings: number[] = [];
      for (let iteration = 0; iteration < 20; iteration++) {
        const focusedTabId = tabIds[count - 1 - (iteration % 2)];
        const inputTabs = reused ? tabs : tabs.slice();
        const start = performance.now();
        const result = deriveWorkspacePaneState({
          pane: { id: "main", tabIds, focusedTabId },
          tabs: inputTabs,
        });
        timings.push(performance.now() - start);
        assert.equal(result.activeTabId, focusedTabId);
      }
      const sorted = timings.slice(4).sort((a, b) => a - b);
      console.log(JSON.stringify({ tabs: count, reused, medianMs: (sorted[7] + sorted[8]) / 2 }));
    }
    continue;
  }

  const parentLinks = process.env.PASEO_BENCH_PARENT_LINKS === "1";
  const initialInput = {
    root: { kind: "pane", pane: { id: "main", tabs, focusedTabId: tabs[0].tabId } },
    focusedPaneId: "main",
    parentTabIdByTabId: parentLinks
      ? Object.fromEntries(tabs.slice(1).map(({ tabId }) => [tabId, tabs[0].tabId]))
      : undefined,
  };

  if (parentLinks) {
    const otherPath = process.env.PASEO_BENCH_PARENT_LINKS_COMPARE;
    const other:
      | { normalizeLayout: typeof normalizeLayout; focusTabInLayout: typeof focusTabInLayout }
      | undefined = otherPath ? await import(otherPath) : undefined;
    for (const [build, actions] of [
      ["checkout", { normalizeLayout, focusTabInLayout }],
      ...(other ? [["compare", other] as const] : []),
    ] as const) {
      if (process.env.PASEO_BENCH_PARENT_LINKS_RESTORE === "1") {
        const restoreTimings = [];
        for (let iteration = 0; iteration < 5; iteration++) {
          const start = performance.now();
          const restored = actions.normalizeLayout(initialInput);
          restoreTimings.push(performance.now() - start);
          assert.equal(Object.keys(restored.parentTabIdByTabId ?? {}).length, count - 1);
        }
        console.log(
          JSON.stringify({
            tabs: count,
            build,
            restoreMedianMs: restoreTimings.sort((a, b) => a - b)[2],
          }),
        );
        continue;
      }
      let layout = actions.normalizeLayout(initialInput);
      const timings: number[] = [];
      for (let iteration = 0; iteration < 15; iteration++) {
        const tabId = tabs[count - 1 - (iteration % 2)].tabId;
        const start = performance.now();
        const next = actions.focusTabInLayout({ layout, tabId });
        timings.push(performance.now() - start);
        assert(next && findPaneById(next.root, "main")?.focusedTabId === tabId);
        assert.equal(next.parentTabIdByTabId?.[tabId], tabs[0].tabId);
        layout = next;
      }
      assert.equal(Object.keys(layout.parentTabIdByTabId ?? {}).length, count - 1);
      console.log(
        JSON.stringify({ tabs: count, build, medianMs: timings.sort((a, b) => a - b)[7] }),
      );
    }
    continue;
  }

  const initial = normalizeLayout(initialInput);

  if (process.env.PASEO_BENCH_TAB_LOOKUP === "1") {
    const tabId = tabs.at(-1)!.tabId;
    const flatten = () => collectAllTabs(initial.root).find((tab) => tab.tabId === tabId);
    const lookup = () => findTabById(initial.root, tabId);
    const baseline = flatten();
    assert(baseline);
    const coldStart = performance.now();
    assert.equal(lookup(), baseline);
    const coldLookupMs = performance.now() - coldStart;
    const measurements = [flatten, lookup].map((find) => {
      const samples = Array.from({ length: 12 }, () => {
        const start = performance.now();
        assert.equal(find(), baseline);
        return performance.now() - start;
      }).sort((left, right) => left - right);
      return (samples[5]! + samples[6]!) / 2;
    });
    assert.equal(findTabById(initial.root, "missing-tab"), undefined);
    const predicateMeasurements = [tabs[0]!.tabId, tabId].map((id) => {
      const matches: Parameters<typeof findTabMatching>[1] = (tab) => tab.tabId === id;
      const expected = collectAllTabs(initial.root).find(matches);
      return [
        () => collectAllTabs(initial.root).find(matches),
        () => findTabMatching(initial.root, matches),
      ].map((find) => {
        const samples = Array.from({ length: 12 }, () => {
          const start = performance.now();
          assert.equal(find(), expected);
          return performance.now() - start;
        }).sort((left, right) => left - right);
        return (samples[5]! + samples[6]!) / 2;
      });
    });
    const absentTarget = { kind: "file", path: "absent.ts" } as const;
    const resourceKey = panelResourceKey(absentTarget);
    const absentResourceMs = [false, true].map((skipOtherKinds) => {
      const samples = Array.from({ length: 12 }, () => {
        const start = performance.now();
        const match = findTabMatching(
          initial.root,
          (tab) =>
            (!skipOtherKinds || tab.target.kind === absentTarget.kind) &&
            panelResourceKey(tab.target) === resourceKey,
        );
        assert.equal(match, undefined);
        return performance.now() - start;
      }).sort((left, right) => left - right);
      return (samples[5]! + samples[6]!) / 2;
    });
    console.log(
      JSON.stringify({
        tabs: count,
        coldLookupMs,
        flattenMedianMs: measurements[0],
        lookupMedianMs: measurements[1],
        predicateFirstMs: predicateMeasurements[0],
        predicateLastMs: predicateMeasurements[1],
        absentResourceMs,
      }),
    );
    continue;
  }

  if (process.env.PASEO_BENCH_TAB_CREATE === "1") {
    const baseline = process.env.PASEO_BENCH_TAB_CREATE_BASELINE;
    const variants: [string, typeof createTabInLayout][] = baseline
      ? [
          ["before", (await import(baseline)).createTabInLayout],
          ["after", createTabInLayout],
        ]
      : [["after", createTabInLayout]];
    const creation = {
      layout: initial,
      placement: { mode: "pane" as const, paneId: "main" },
      explorerSidebarPaneId: null,
      target: { kind: "draft" as const, draftId: "benchmark-draft" },
      now: 1,
    };
    const collision = createTabInLayout({
      ...creation,
      reservedTabIds: new Set(["agent_0:2"]),
      createTabId: () => "agent_0",
    });
    assert.equal(collision?.tabId, "agent_0:3");
    const timings = new Map(variants.map(([name]) => [name, [] as number[]]));
    for (let iteration = 0; iteration < 9; iteration++) {
      for (const [name, create] of iteration % 2 === 0 ? variants : [...variants].reverse()) {
        Bun.gc(true);
        const start = performance.now();
        const result = create({ ...creation, createTabId: () => "benchmark-tab" });
        const elapsed = performance.now() - start;
        assert.equal(result?.tabId, "benchmark-tab");
        const pane = findPaneById(result!.layout.root, "main");
        assert.equal(pane?.focusedTabId, result?.tabId);
        assert.equal(pane?.tabIds.length, count + 1);
        if (iteration > 1) timings.get(name)!.push(elapsed);
      }
    }
    for (const [name, times] of timings) {
      times.sort((a, b) => a - b);
      console.log(JSON.stringify({ name, tabs: count, medianMs: times[3], samples: times }));
    }
    continue;
  }

  if (process.env.PASEO_BENCH_TAB_LOOKUP === "1") {
    const pane = findPaneById(initial.root, "main");
    assert(pane);
    for (const indexed of [false, true]) {
      const targets = tabs.slice(-35);
      const start = performance.now();
      if (indexed) {
        syncPaneTabFocusHistory({
          previousHistory: undefined,
          previousPanes: [pane],
          nextPanes: [{ ...pane, focusedTabId: targets[targets.length - 1].tabId }],
        });
      }
      const firstFocusMs = indexed ? performance.now() - start : 0;
      if (indexed) {
        for (const { tabId } of targets)
          assert.equal(findPaneContainingTab(initial.root, tabId), pane);
      }
      const times = targets.map(({ tabId }) => {
        const lookupStart = performance.now();
        // Use a direct array scan for the uncached comparison.
        const owner = indexed
          ? findPaneContainingTab(initial.root, tabId)
          : pane.tabIds.includes(tabId) && pane;
        const elapsed = performance.now() - lookupStart;
        assert.equal(owner, pane);
        return elapsed;
      });
      const sorted = times.slice(Math.min(5, times.length - 1)).sort((a, b) => a - b);
      const medianMs =
        (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
      console.log(JSON.stringify({ tabs: count, indexed, firstFocusMs, medianMs }));
    }
    continue;
  }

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
