import assert from "node:assert/strict";
import {
  INITIAL_WORKSPACE_SELECTION_STATE,
  reconcileWorkspaceSelection,
  type WorkspaceSelectionState,
} from "../paseo/packages/app/src/sidebar-selection/internal/selection-state.ts";

/** Exact pre-optimization `reconcileWorkspaceSelection` from selection-state.ts. */
function baselineReconcileWorkspaceSelection(
  state: WorkspaceSelectionState,
  availableKeys: ReadonlySet<string>,
): WorkspaceSelectionState {
  if (!state.active) return state;

  const keepAvailableKeys = (keys: ReadonlySet<string>): ReadonlySet<string> => {
    for (const key of keys) {
      if (!availableKeys.has(key)) {
        return new Set([...keys].filter((candidate) => availableKeys.has(candidate)));
      }
    }
    return keys;
  };

  const selectedKeys = keepAvailableKeys(state.selectedKeys);
  const rangeBaseKeys = state.rangeBaseKeys ? keepAvailableKeys(state.rangeBaseKeys) : null;
  const anchorKey = state.anchorKey && availableKeys.has(state.anchorKey) ? state.anchorKey : null;
  if (
    selectedKeys === state.selectedKeys &&
    rangeBaseKeys === state.rangeBaseKeys &&
    anchorKey === state.anchorKey
  ) {
    return state;
  }

  return { active: true, selectedKeys, anchorKey, rangeBaseKeys };
}

/** Pre-optimization host reconcile: allocates `new Set(workspaceEntriesByKey.keys())`. */
function baselineHostReconcile(
  state: WorkspaceSelectionState,
  workspaceEntriesByKey: ReadonlyMap<string, number>,
): WorkspaceSelectionState {
  return baselineReconcileWorkspaceSelection(state, new Set(workspaceEntriesByKey.keys()));
}

/** Optimized host reconcile: skips inactive/empty and passes `ReadonlyMap` directly. */
function optimizedHostReconcile(
  state: WorkspaceSelectionState,
  workspaceEntriesByKey: ReadonlyMap<string, number>,
): WorkspaceSelectionState {
  if (
    !state.active ||
    (state.selectedKeys.size === 0 && state.rangeBaseKeys === null && state.anchorKey === null)
  ) {
    return state;
  }
  return reconcileWorkspaceSelection(state, workspaceEntriesByKey);
}

function buildWorkspaceMap(count: number): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < count; i += 1) {
    map.set(`srv:ws-${i}`, i);
  }
  return map;
}

function buildActiveState(
  totalWorkspaces: number,
  selectedCount: number,
  missingCount: number,
): WorkspaceSelectionState {
  const selectedKeys = new Set<string>();
  const rangeBaseKeys = new Set<string>();
  const step = Math.max(1, Math.floor(totalWorkspaces / Math.max(selectedCount, 1)));
  for (let i = 0; i < selectedCount; i += 1) {
    const key = i < missingCount ? `srv:removed-${i}` : `srv:ws-${(i * step) % totalWorkspaces}`;
    selectedKeys.add(key);
    if (i % 2 === 0) {
      rangeBaseKeys.add(key);
    }
  }
  const anchorKey =
    missingCount > 0 ? "srv:removed-0" : `srv:ws-${((selectedCount - 1) * step) % totalWorkspaces}`;
  return {
    active: true,
    selectedKeys,
    anchorKey,
    rangeBaseKeys,
  };
}

function assertStatesEqual(
  actual: WorkspaceSelectionState,
  expected: WorkspaceSelectionState,
  label: string,
): void {
  assert.equal(actual.active, expected.active, `${label}: active mismatch`);
  assert.equal(actual.anchorKey, expected.anchorKey, `${label}: anchorKey mismatch`);
  assert.deepEqual(
    [...actual.selectedKeys],
    [...expected.selectedKeys],
    `${label}: selectedKeys mismatch`,
  );
  assert.deepEqual(
    actual.rangeBaseKeys ? [...actual.rangeBaseKeys] : null,
    expected.rangeBaseKeys ? [...expected.rangeBaseKeys] : null,
    `${label}: rangeBaseKeys mismatch`,
  );
}

function measureMedian(runs: number, fn: () => unknown): number {
  fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

function formatSpeedup(baseMs: number, optMs: number): string {
  const ratio = baseMs / Math.max(optMs, 1e-6);
  return `${ratio.toFixed(2)}x`;
}

interface HostScenario {
  name: string;
  workspaceCount: number;
  updates: number;
  active: boolean;
  selectedCount: number;
  missingCount: number;
  runs: number;
}

const hostScenarios: HostScenario[] = [
  {
    name: "1k keys x 10k updates (active, 20 selected, all retained)",
    workspaceCount: 1_000,
    updates: 10_000,
    active: true,
    selectedCount: 20,
    missingCount: 0,
    runs: 3,
  },
  {
    name: "100k keys x 50 updates (inactive selection)",
    workspaceCount: 100_000,
    updates: 50,
    active: false,
    selectedCount: 0,
    missingCount: 0,
    runs: 3,
  },
  {
    name: "100k keys x 50 updates (active, 20 selected, all retained)",
    workspaceCount: 100_000,
    updates: 50,
    active: true,
    selectedCount: 20,
    missingCount: 0,
    runs: 3,
  },
  {
    name: "100k keys x 50 updates (active, 50 selected, 5 removed)",
    workspaceCount: 100_000,
    updates: 50,
    active: true,
    selectedCount: 50,
    missingCount: 5,
    runs: 3,
  },
  {
    name: "1M keys x 5 updates (active, 25 selected, all retained)",
    workspaceCount: 1_000_000,
    updates: 5,
    active: true,
    selectedCount: 25,
    missingCount: 0,
    runs: 3,
  },
];

const mapCache = new Map<number, Map<string, number>>();

console.log("=== Sidebar Selection Reconcile Benchmark ===");
for (const scenario of hostScenarios) {
  let entries = mapCache.get(scenario.workspaceCount);
  if (!entries) {
    entries = buildWorkspaceMap(scenario.workspaceCount);
    mapCache.set(scenario.workspaceCount, entries);
  }
  const state = scenario.active
    ? buildActiveState(scenario.workspaceCount, scenario.selectedCount, scenario.missingCount)
    : INITIAL_WORKSPACE_SELECTION_STATE;

  const expected = baselineHostReconcile(state, entries);
  const actual = optimizedHostReconcile(state, entries);
  assertStatesEqual(actual, expected, scenario.name);

  let sink: WorkspaceSelectionState = state;
  const baseMs = measureMedian(scenario.runs, () => {
    for (let i = 0; i < scenario.updates; i += 1) {
      sink = baselineHostReconcile(state, entries);
    }
  });
  const optMs = measureMedian(scenario.runs, () => {
    for (let i = 0; i < scenario.updates; i += 1) {
      sink = optimizedHostReconcile(state, entries);
    }
  });
  void sink;

  console.log(
    `${scenario.name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}

// Direct keepAvailableKeys pruning micro-benchmark (no outer Set copy in baseline either).
{
  const workspaceCount = 100_000;
  const entries = mapCache.get(workspaceCount) ?? buildWorkspaceMap(workspaceCount);
  const availableSet = new Set(entries.keys());
  const state = buildActiveState(workspaceCount, 10_000, 1_000);
  const updates = 500;
  const name = "10k selected x 500 updates (keepAvailableKeys pruning 10% removed)";

  const expected = baselineReconcileWorkspaceSelection(state, availableSet);
  const actual = reconcileWorkspaceSelection(state, availableSet);
  assertStatesEqual(actual, expected, name);

  let sink: WorkspaceSelectionState = state;
  const baseMs = measureMedian(3, () => {
    for (let i = 0; i < updates; i += 1) {
      sink = baselineReconcileWorkspaceSelection(state, availableSet);
    }
  });
  const optMs = measureMedian(3, () => {
    for (let i = 0; i < updates; i += 1) {
      sink = reconcileWorkspaceSelection(state, availableSet);
    }
  });
  void sink;

  console.log(
    `${name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}
