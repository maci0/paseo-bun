import assert from "node:assert/strict";
import {
  applyStoredOrdering,
  type SidebarProjectEntry,
  type SidebarWorkspacePlacement,
} from "../paseo/packages/app/src/hooks/sidebar-workspaces-view-model.ts";
import {
  collectSidebarPinServerIds,
  splitPinnedSidebarGroups,
  type PinnedSidebarGroups,
  type PinnedSidebarKeys,
} from "../paseo/packages/app/src/hooks/use-sidebar-pins.ts";

/** Exact pre-optimization implementation from use-sidebar-pins.ts. */
function baselineCollectSidebarPinServerIds(projects: readonly SidebarProjectEntry[]): string[] {
  return Array.from(
    new Set(
      projects.flatMap((project) => project.workspaces.map((workspace) => workspace.serverId)),
    ),
  );
}

/** Exact pre-optimization implementation from use-sidebar-pins.ts. */
function baselineSplitPinnedSidebarGroups(input: {
  projects: SidebarProjectEntry[];
  keys: PinnedSidebarKeys;
  pinnedWorkspaceOrder: string[];
}): PinnedSidebarGroups {
  const { projects, keys, pinnedWorkspaceOrder } = input;
  if (keys.pinnedWorkspaceKeys.length === 0) {
    return { pinnedChats: [], unpinnedProjects: projects };
  }
  const pinnedWorkspaceKeySet = new Set(keys.pinnedWorkspaceKeys);
  const pinnedChats: SidebarWorkspacePlacement[] = [];
  const unpinnedProjects: SidebarProjectEntry[] = [];

  for (const project of projects) {
    for (const workspace of project.workspaces) {
      if (pinnedWorkspaceKeySet.has(workspace.workspaceKey)) {
        pinnedChats.push(workspace);
      }
    }
    const workspaces = project.workspaces.filter(
      (workspace) => !pinnedWorkspaceKeySet.has(workspace.workspaceKey),
    );
    unpinnedProjects.push(
      workspaces.length === project.workspaces.length ? project : { ...project, workspaces },
    );
  }

  pinnedChats.sort((a, b) =>
    (keys.pinnedAtByKey[b.workspaceKey] ?? "").localeCompare(
      keys.pinnedAtByKey[a.workspaceKey] ?? "",
    ),
  );

  return {
    pinnedChats: applyStoredOrdering({
      items: pinnedChats,
      storedOrder: pinnedWorkspaceOrder,
      getKey: (workspace) => workspace.workspaceKey,
    }),
    unpinnedProjects,
  };
}

interface Dataset {
  projects: SidebarProjectEntry[];
  keys: PinnedSidebarKeys;
  pinnedWorkspaceOrder: string[];
}

function buildDataset(
  totalWorkspaces: number,
  pinnedCount: number,
  workspacesPerProject = 20,
  hostCount = 4,
): Dataset {
  const projectCount = Math.ceil(totalWorkspaces / workspacesPerProject);
  const projects: SidebarProjectEntry[] = [];
  const pinnedWorkspaceKeys: string[] = [];
  const pinnedAtByKey: Record<string, string> = {};
  const pinnedWorkspaceOrder: string[] = [];

  const stride = Math.max(1, Math.floor(totalWorkspaces / Math.max(1, pinnedCount)));
  const baseEpochMs = Date.UTC(2026, 0, 1, 0, 0, 0, 0);
  let wsGlobalIndex = 0;

  for (let p = 0; p < projectCount; p += 1) {
    const serverId = `host-${p % hostCount}`;
    const projectViewKey = `proj-${p}`;
    const workspaces: SidebarWorkspacePlacement[] = [];
    const remaining = totalWorkspaces - wsGlobalIndex;
    const count = Math.min(workspacesPerProject, remaining);

    for (let w = 0; w < count; w += 1) {
      const workspaceId = `ws-${wsGlobalIndex}`;
      const workspaceKey = `${serverId}:${workspaceId}`;
      workspaces.push({
        workspaceKey,
        serverId,
        workspaceId,
        projectViewKey,
        projectName: `Project ${p}`,
        projectKind: "git",
        workspaceKind: "worktree",
        name: workspaceId,
      });

      if (pinnedWorkspaceKeys.length < pinnedCount && wsGlobalIndex % stride === 0) {
        pinnedWorkspaceKeys.push(workspaceKey);
        // Mix ascending/descending pseudo-random timestamps with occasional ties
        const offsetMs = ((wsGlobalIndex * 2654435761) >>> 0) % 10_000_000;
        const iso = new Date(baseEpochMs + offsetMs).toISOString();
        pinnedAtByKey[workspaceKey] = wsGlobalIndex % 5 === 0 ? iso.replace(".000Z", "Z") : iso;
        if (pinnedWorkspaceOrder.length < Math.min(200, Math.floor(pinnedCount / 2))) {
          pinnedWorkspaceOrder.push(workspaceKey);
        }
      }

      wsGlobalIndex += 1;
    }

    projects.push({
      viewKey: projectViewKey,
      projectName: `Project ${p}`,
      projectKind: "git",
      iconWorkingDir: `/repo/${projectViewKey}`,
      hosts: [],
      workspaces,
    });
  }

  return {
    projects,
    keys: { pinnedWorkspaceKeys, pinnedAtByKey },
    pinnedWorkspaceOrder,
  };
}

function measureMedian(runs: number, fn: () => unknown): number {
  // Warmup
  fn();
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

interface SplitScenario {
  name: string;
  totalWorkspaces: number;
  pinnedCount: number;
  runs: number;
}

const splitScenarios: SplitScenario[] = [
  { name: "10k workspaces, 10 pinned", totalWorkspaces: 10_000, pinnedCount: 10, runs: 15 },
  { name: "10k workspaces, 1k pinned", totalWorkspaces: 10_000, pinnedCount: 1_000, runs: 11 },
  { name: "10k workspaces, 10k pinned", totalWorkspaces: 10_000, pinnedCount: 10_000, runs: 7 },
  { name: "100k workspaces, 10 pinned", totalWorkspaces: 100_000, pinnedCount: 10, runs: 9 },
  { name: "100k workspaces, 1k pinned", totalWorkspaces: 100_000, pinnedCount: 1_000, runs: 7 },
  { name: "100k workspaces, 10k pinned", totalWorkspaces: 100_000, pinnedCount: 10_000, runs: 5 },
];

console.log("=== Sidebar Pinned Groups Benchmark (splitPinnedSidebarGroups) ===");
for (const scenario of splitScenarios) {
  const dataset = buildDataset(scenario.totalWorkspaces, scenario.pinnedCount);
  const expected = baselineSplitPinnedSidebarGroups(dataset);
  const actual = splitPinnedSidebarGroups(dataset);
  assert.deepEqual(actual, expected, `splitPinnedSidebarGroups mismatch: ${scenario.name}`);

  for (let i = 0; i < dataset.projects.length; i += 1) {
    if (expected.unpinnedProjects[i] === dataset.projects[i]) {
      assert.strictEqual(
        actual.unpinnedProjects[i],
        dataset.projects[i],
        `Project reference not preserved at index ${i} (${scenario.name})`,
      );
    }
  }

  const baseMs = measureMedian(scenario.runs, () => baselineSplitPinnedSidebarGroups(dataset));
  const optMs = measureMedian(scenario.runs, () => splitPinnedSidebarGroups(dataset));

  console.log(
    `${scenario.name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}

console.log("\n=== Sidebar Pin Server IDs Benchmark (collectSidebarPinServerIds) ===");
const serverIdScenarios = [
  { name: "10k workspaces (4 hosts)", totalWorkspaces: 10_000, hostCount: 4, runs: 15 },
  { name: "100k workspaces (1 host)", totalWorkspaces: 100_000, hostCount: 1, runs: 9 },
  { name: "100k workspaces (8 hosts)", totalWorkspaces: 100_000, hostCount: 8, runs: 9 },
];

for (const scenario of serverIdScenarios) {
  const dataset = buildDataset(scenario.totalWorkspaces, 0, 20, scenario.hostCount);
  const expected = baselineCollectSidebarPinServerIds(dataset.projects);
  const actual = collectSidebarPinServerIds(dataset.projects);
  assert.deepEqual(actual, expected, `collectSidebarPinServerIds mismatch: ${scenario.name}`);

  const baseMs = measureMedian(scenario.runs, () =>
    baselineCollectSidebarPinServerIds(dataset.projects),
  );
  const optMs = measureMedian(scenario.runs, () => collectSidebarPinServerIds(dataset.projects));

  console.log(
    `${scenario.name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}
