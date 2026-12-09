import assert from "node:assert/strict";
import equal from "../paseo/node_modules/fast-deep-equal/index.js";
import type { HostProjectListItem } from "../paseo/packages/app/src/projects/host-project-model.ts";
import {
  buildSidebarWorkspacePlacementModel,
  createSidebarWorkspacePlacementSelector,
  type SidebarProjectEntry,
  type SidebarWorkspacePlacement,
  type SidebarWorkspacePlacementModel,
} from "../paseo/packages/app/src/hooks/sidebar-workspaces-view-model.ts";

/** Exact pre-optimization implementation from sidebar-workspaces-view-model.ts. */
function baselineResolveStructuralWorkspaceIdentity(input: {
  project: HostProjectListItem;
  workspaceKey: string;
}): {
  workspaceKey: string;
  serverId: string;
  workspaceId: string;
} {
  const hostsByLongestPrefix = [...input.project.hosts].sort(
    (left, right) => right.serverId.length - left.serverId.length,
  );

  for (const host of hostsByLongestPrefix) {
    const prefix = `${host.serverId}:`;
    if (!input.workspaceKey.startsWith(prefix)) continue;
    const workspaceId = input.workspaceKey.slice(prefix.length);
    if (!workspaceId) continue;
    return {
      workspaceKey: input.workspaceKey,
      serverId: host.serverId,
      workspaceId,
    };
  }

  const separatorIndex = input.workspaceKey.indexOf(":");
  if (separatorIndex > 0) {
    return {
      workspaceKey: input.workspaceKey,
      serverId: input.workspaceKey.slice(0, separatorIndex),
      workspaceId: input.workspaceKey.slice(separatorIndex + 1),
    };
  }

  const serverId = input.project.hosts[0]?.serverId ?? input.workspaceKey;
  return {
    workspaceKey: `${serverId}:${input.workspaceKey}`,
    serverId,
    workspaceId: input.workspaceKey,
  };
}

function baselineCreateStructuralWorkspaceEntry(input: {
  project: HostProjectListItem;
  workspaceKey: string;
}): SidebarWorkspacePlacement {
  const identity = baselineResolveStructuralWorkspaceIdentity({
    project: input.project,
    workspaceKey: input.workspaceKey,
  });

  return {
    workspaceKey: identity.workspaceKey,
    serverId: identity.serverId,
    workspaceId: identity.workspaceId,
    projectViewKey: input.project.viewKey,
    projectName: input.project.projectName,
    projectRootPath: input.project.iconWorkingDir,
    workspaceDirectory: undefined,
    projectKind: input.project.projectKind,
    workspaceKind: "checkout",
    name: identity.workspaceId,
  };
}

function baselineBuildSidebarProjectsFromHostProjects(input: {
  projects: readonly HostProjectListItem[];
}): SidebarProjectEntry[] {
  if (input.projects.length === 0) {
    return [];
  }

  return input.projects.map((project) => ({
    viewKey: project.viewKey,
    projectName: project.projectName,
    projectKind: project.projectKind,
    iconWorkingDir: project.iconWorkingDir,
    hosts: project.hosts,
    workspaces: project.workspaceKeys.map((workspaceKey) =>
      baselineCreateStructuralWorkspaceEntry({
        project,
        workspaceKey,
      }),
    ),
  }));
}

function baselineBuildSidebarWorkspacePlacementModel(input: {
  projects: readonly HostProjectListItem[];
}): SidebarWorkspacePlacementModel {
  const projects = baselineBuildSidebarProjectsFromHostProjects({ projects: input.projects });
  return {
    projects,
    workspaces: projects.flatMap((project) => project.workspaces),
    projectNamesByViewKey: new Map(
      projects.map((project) => [project.viewKey, project.projectName]),
    ),
  };
}

function baselineCreateSidebarWorkspacePlacementSelector(): (
  projects: readonly HostProjectListItem[],
) => SidebarWorkspacePlacementModel {
  let previous: SidebarWorkspacePlacementModel | null = null;
  return (projects) => {
    const next = baselineBuildSidebarWorkspacePlacementModel({ projects });
    const previousProjects = new Map(
      previous?.projects.map((project) => [project.viewKey, project]),
    );
    const previousWorkspaces = new Map(
      previous?.workspaces.map((workspace) => [workspace.workspaceKey, workspace]),
    );
    next.projects = next.projects.map((project) => {
      const prior = previousProjects.get(project.viewKey);
      if (prior && equal(prior, project)) return prior;
      project.workspaces = project.workspaces.map((workspace) => {
        const priorWorkspace = previousWorkspaces.get(workspace.workspaceKey);
        return priorWorkspace && equal(priorWorkspace, workspace) ? priorWorkspace : workspace;
      });
      return project;
    });
    next.workspaces = next.projects.flatMap((project) => project.workspaces);
    previous = next;
    return next;
  };
}

const HOST_POOL = [
  "relay",
  "relay:us-east",
  "relay:us-east:gpu-1",
  "relay:eu-west",
  "relay:eu-west:arm",
  "local-dev",
  "ci:runner:01",
  "ci:runner",
];

function buildHostProjects(
  projectCount: number,
  workspacesPerProject: number,
  hostsPerProject: number,
): HostProjectListItem[] {
  const projects: HostProjectListItem[] = [];
  for (let p = 0; p < projectCount; p += 1) {
    const viewKey = `proj-${p}`;
    const iconWorkingDir = `/repo/${viewKey}`;
    const hosts = Array.from({ length: hostsPerProject }, (_, h) => ({
      serverId: HOST_POOL[(p + h) % HOST_POOL.length]!,
      projectId: viewKey,
      iconWorkingDir,
      worktreeSupport: "supported" as const,
    }));
    const workspaceKeys: string[] = [];
    for (let w = 0; w < workspacesPerProject; w += 1) {
      const host = hosts[w % hostsPerProject]!;
      workspaceKeys.push(`${host.serverId}:ws-${p}-${w}`);
    }
    projects.push({
      viewKey,
      projectKey: viewKey,
      projectName: `Project ${p}`,
      projectKind: "git",
      iconWorkingDir,
      hosts,
      workspaceKeys,
    });
  }
  return projects;
}

function createOneProjectUpdate(
  base: readonly HostProjectListItem[],
  targetIndex: number,
  revision: number,
): HostProjectListItem[] {
  const next = base.slice();
  const target = base[targetIndex]!;
  const keys = target.workspaceKeys.slice();
  // Swap first two workspaces and append a new revision workspace
  if (keys.length >= 2) {
    const first = keys[0]!;
    keys[0] = keys[1]!;
    keys[1] = first;
  }
  const hostId = target.hosts[0]?.serverId ?? "srv";
  keys.push(`${hostId}:ws-rev-${revision}`);
  next[targetIndex] = {
    ...target,
    workspaceKeys: keys,
  };
  return next;
}

function measureMedian(runs: number, fn: () => unknown): number {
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

interface Scenario {
  name: string;
  projectCount: number;
  workspacesPerProject: number;
  hostsPerProject: number;
  coldRuns: number;
  incRuns: number;
}

const scenarios: Scenario[] = [
  {
    name: "1k projects / 10k workspaces (1 host)",
    projectCount: 1_000,
    workspacesPerProject: 10,
    hostsPerProject: 1,
    coldRuns: 11,
    incRuns: 11,
  },
  {
    name: "1k projects / 10k workspaces (4 hosts)",
    projectCount: 1_000,
    workspacesPerProject: 10,
    hostsPerProject: 4,
    coldRuns: 11,
    incRuns: 11,
  },
  {
    name: "5k projects / 50k workspaces (4 hosts)",
    projectCount: 5_000,
    workspacesPerProject: 10,
    hostsPerProject: 4,
    coldRuns: 7,
    incRuns: 7,
  },
  {
    name: "10k projects / 100k workspaces (4 hosts)",
    projectCount: 10_000,
    workspacesPerProject: 10,
    hostsPerProject: 4,
    coldRuns: 5,
    incRuns: 5,
  },
  {
    name: "10k projects / 100k workspaces (8 hosts)",
    projectCount: 10_000,
    workspacesPerProject: 10,
    hostsPerProject: 8,
    coldRuns: 5,
    incRuns: 5,
  },
];

console.log("=== Cold Build Benchmark (buildSidebarWorkspacePlacementModel) ===");
for (const scenario of scenarios) {
  const projects = buildHostProjects(
    scenario.projectCount,
    scenario.workspacesPerProject,
    scenario.hostsPerProject,
  );

  const expected = baselineBuildSidebarWorkspacePlacementModel({ projects });
  const actual = buildSidebarWorkspacePlacementModel({ projects });
  assert.deepEqual(actual, expected, `Cold build mismatch: ${scenario.name}`);

  const baseMs = measureMedian(scenario.coldRuns, () =>
    baselineBuildSidebarWorkspacePlacementModel({ projects }),
  );
  const optMs = measureMedian(scenario.coldRuns, () =>
    buildSidebarWorkspacePlacementModel({ projects }),
  );

  console.log(
    `${scenario.name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}

console.log(
  "\n=== Incremental 1-Project Update Benchmark (createSidebarWorkspacePlacementSelector) ===",
);
for (const scenario of scenarios) {
  const baseProjects = buildHostProjects(
    scenario.projectCount,
    scenario.workspacesPerProject,
    scenario.hostsPerProject,
  );
  const updatedProjects = createOneProjectUpdate(baseProjects, 0, 1);

  // Correctness & object-identity verification
  const baseSelector = baselineCreateSidebarWorkspacePlacementSelector();
  const optSelector = createSidebarWorkspacePlacementSelector();

  const baseBefore = baseSelector(baseProjects);
  const optBefore = optSelector(baseProjects);
  assert.deepEqual(optBefore, baseBefore, `Initial selector mismatch: ${scenario.name}`);

  const baseAfter = baseSelector(updatedProjects);
  const optAfter = optSelector(updatedProjects);
  assert.deepEqual(optAfter, baseAfter, `Incremental selector mismatch: ${scenario.name}`);

  // Untouched projects preserve exact object identity
  for (let i = 1; i < baseProjects.length; i += 1) {
    assert.strictEqual(
      optAfter.projects[i],
      optBefore.projects[i],
      `Untouched project identity lost at index ${i} (${scenario.name})`,
    );
  }
  // Swapped workspaces inside updated project 0 preserve exact object identity
  assert.strictEqual(
    optAfter.projects[0]!.workspaces[0],
    optBefore.projects[0]!.workspaces[1],
    `Reordered workspace[0] identity lost (${scenario.name})`,
  );
  assert.strictEqual(
    optAfter.projects[0]!.workspaces[1],
    optBefore.projects[0]!.workspaces[0],
    `Reordered workspace[1] identity lost (${scenario.name})`,
  );

  // Measure alternating 1-project updates against warmed selector
  const baseBenchSelector = baselineCreateSidebarWorkspacePlacementSelector();
  const optBenchSelector = createSidebarWorkspacePlacementSelector();
  baseBenchSelector(baseProjects);
  optBenchSelector(baseProjects);

  let baseRev = 0;
  const baseMs = measureMedian(scenario.incRuns, () => {
    baseRev += 1;
    const nextInput = createOneProjectUpdate(baseProjects, baseRev % baseProjects.length, baseRev);
    return baseBenchSelector(nextInput);
  });

  let optRev = 0;
  const optMs = measureMedian(scenario.incRuns, () => {
    optRev += 1;
    const nextInput = createOneProjectUpdate(baseProjects, optRev % baseProjects.length, optRev);
    return optBenchSelector(nextInput);
  });

  console.log(
    `${scenario.name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}
