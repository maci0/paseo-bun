import assert from "node:assert/strict";
import type {
  ProjectDescriptor,
  WorkspaceDescriptor,
} from "../paseo/packages/app/src/stores/session-store.ts";
import { compareNames, compareText } from "../paseo/packages/app/src/utils/collation.ts";
import { projectDisplayNameFromProjectId } from "../paseo/packages/app/src/utils/project-display-name.ts";
import {
  buildWorkspaceStructureProjects,
  createProjectViewKey,
  type WorkspaceSort,
  type WorkspaceStructureHostPlacement,
  type WorkspaceStructureProject,
} from "../paseo/packages/app/src/projects/workspace-structure.ts";

interface BenchSession {
  serverId: string;
  projects: ProjectDescriptor[];
  workspaces: WorkspaceDescriptor[];
}

interface BaselineWorkspaceSortItem {
  workspaceName: string;
  workspaceKey: string;
  sortTime: number;
}

interface BaselineProjectDraft {
  viewKey: string;
  projectKey: string | null;
  projectName: string;
  hasCustomName: boolean;
  projectKind: WorkspaceDescriptor["projectKind"];
  iconWorkingDir: string;
  hosts: Map<string, WorkspaceStructureHostPlacement>;
  workspaces: BaselineWorkspaceSortItem[];
}

/** Exact pre-optimization implementation from workspace-structure.ts. */
function baselineBuildWorkspaceStructureProjects(input: {
  sessions: BenchSession[];
  workspaceSort?: WorkspaceSort;
}): WorkspaceStructureProject[] {
  const byProject = new Map<string, BaselineProjectDraft>();
  const projectEntries: Array<{ serverId: string; project: ProjectDescriptor }> = [];
  const keyCountsByServer = new Map<string, Map<string, number>>();
  const viewKeyByServerProjectId = new Map<string, Map<string, string>>();

  for (const session of input.sessions) {
    for (const project of session.projects) {
      projectEntries.push({ serverId: session.serverId, project });
      const sharedKey = project.projectKey ?? null;
      if (sharedKey) {
        const counts = baselineGetOrCreate(keyCountsByServer, session.serverId, () => new Map());
        counts.set(sharedKey, (counts.get(sharedKey) ?? 0) + 1);
      }
    }
  }

  const allocatedViewKeys = new Set(
    projectEntries.flatMap(({ project }) => (project.projectKey ? [project.projectKey] : [])),
  );

  for (const { serverId, project } of projectEntries) {
    const viewKey = baselineAddProjectToView({
      byProject,
      keyCountsByServer,
      allocatedViewKeys,
      serverId,
      project,
    });
    baselineGetOrCreate(viewKeyByServerProjectId, serverId, () => new Map()).set(
      project.projectId,
      viewKey,
    );
  }

  for (const session of input.sessions) {
    for (const workspace of session.workspaces) {
      const viewKey = viewKeyByServerProjectId.get(session.serverId)?.get(workspace.projectId);
      if (!viewKey) continue;
      byProject.get(viewKey)?.workspaces.push({
        sortTime: baselineWorkspaceSortTime(workspace, input.workspaceSort),
        workspaceName: workspace.name,
        workspaceKey: `${session.serverId}:${workspace.id}`,
      });
    }
  }

  return Array.from(byProject.values())
    .map((draft) => ({
      viewKey: draft.viewKey,
      projectKey: draft.projectKey,
      projectName: draft.projectName,
      projectKind: draft.projectKind,
      iconWorkingDir: draft.iconWorkingDir,
      hosts: Array.from(draft.hosts.values()),
      workspaceKeys: draft.workspaces
        .sort(
          input.workspaceSort
            ? baselineCompareWorkspaceTimes
            : baselineCompareWorkspaceStructureItems,
        )
        .map((workspace) => workspace.workspaceKey),
    }))
    .sort(
      (left, right) =>
        compareNames(left.projectName, right.projectName) ||
        compareText(left.viewKey, right.viewKey),
    );
}

function baselineAllocatePlacementViewKey(
  allocatedViewKeys: Set<string>,
  serverId: string,
  projectId: string,
): string {
  const legacyKey = createProjectViewKey({ kind: "placement", serverId, projectId });
  if (!allocatedViewKeys.has(legacyKey)) {
    allocatedViewKeys.add(legacyKey);
    return legacyKey;
  }

  for (let suffix = 0; ; suffix += 1) {
    const collisionKey = JSON.stringify(["placement", serverId, projectId, suffix]);
    if (allocatedViewKeys.has(collisionKey)) continue;
    allocatedViewKeys.add(collisionKey);
    return collisionKey;
  }
}

function baselineAddProjectToView(input: {
  byProject: Map<string, BaselineProjectDraft>;
  keyCountsByServer: Map<string, Map<string, number>>;
  allocatedViewKeys: Set<string>;
  serverId: string;
  project: ProjectDescriptor;
}): string {
  const { byProject, keyCountsByServer, serverId, project } = input;
  const sharedKey = project.projectKey ?? null;
  const canUseSharedKey =
    sharedKey !== null && keyCountsByServer.get(serverId)?.get(sharedKey) === 1;
  const viewKey = canUseSharedKey
    ? createProjectViewKey({ kind: "equivalence", projectKey: sharedKey })
    : baselineAllocatePlacementViewKey(input.allocatedViewKeys, serverId, project.projectId);
  const placement: WorkspaceStructureHostPlacement = {
    serverId,
    projectId: project.projectId,
    iconWorkingDir: project.projectRootPath,
    worktreeSupport: project.projectKind === "git" ? "supported" : "unsupported",
    customIconRevision: project.projectCustomIconRevision,
    iconRevision: project.projectIconRevision,
  };
  const draft = byProject.get(viewKey);
  if (!draft) {
    byProject.set(viewKey, {
      viewKey,
      projectKey: sharedKey,
      projectName:
        project.projectCustomName ??
        project.projectDisplayName ??
        projectDisplayNameFromProjectId(project.projectId),
      hasCustomName: Boolean(project.projectCustomName),
      projectKind: project.projectKind,
      iconWorkingDir: project.projectRootPath,
      hosts: new Map([[serverId, placement]]),
      workspaces: [],
    });
  } else {
    if (project.projectCustomName && !draft.hasCustomName) {
      draft.projectName = project.projectCustomName;
      draft.hasCustomName = true;
    }
    draft.hosts.set(serverId, placement);
  }
  return viewKey;
}

function baselineGetOrCreate<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  const existing = map.get(key);
  if (existing !== undefined) return existing;
  const value = create();
  map.set(key, value);
  return value;
}

function baselineCompareWorkspaceStructureItems(
  left: BaselineWorkspaceSortItem,
  right: BaselineWorkspaceSortItem,
): number {
  return (
    compareNames(left.workspaceName, right.workspaceName) ||
    compareText(left.workspaceKey, right.workspaceKey)
  );
}

function baselineWorkspaceSortTime(
  workspace: WorkspaceDescriptor,
  sort: WorkspaceSort | undefined,
): number {
  if (!sort) return 0;
  const time =
    sort === "lastPrompt"
      ? (workspace.lastUserMessageAt ?? workspace.createdAt)
      : workspace.createdAt;
  return time?.getTime() ?? 0;
}

function baselineCompareWorkspaceTimes(
  left: BaselineWorkspaceSortItem,
  right: BaselineWorkspaceSortItem,
): number {
  return right.sortTime - left.sortTime || left.workspaceKey.localeCompare(right.workspaceKey);
}

const WORKSPACE_NAMES = [
  "main",
  "feat-auth",
  "fix-sidebar",
  "refactor-store",
  "perf-sort",
  "chore-deps",
  "docs-api",
  "test-e2e",
];

type TimeDistribution = "tied" | "all-null" | "mixed";

function buildDataset(
  projectCount: number,
  workspaceCount: number,
  hostCount: number,
  distribution: TimeDistribution,
): BenchSession[] {
  const baseEpoch = Date.UTC(2026, 0, 1);
  let seed = 0x12345678 ^ projectCount ^ (workspaceCount << 3);
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };

  const sessions: BenchSession[] = [];
  for (let h = 0; h < hostCount; h += 1) {
    sessions.push({ serverId: `host-${h}`, projects: [], workspaces: [] });
  }

  // Track (hostIdx, projectId) pairs so workspaces attach to valid projects
  const projectRefs: Array<{ hostIdx: number; projectId: string; root: string }> = [];

  for (let p = 0; p < projectCount; p += 1) {
    nextRand();
    const hostIdx = p % hostCount;
    const projectId = `prj-${p}`;
    const root = `/repos/host-${hostIdx}/${projectId}`;
    // 80% have a shared projectKey, 20% null; some shared keys span hosts
    const sharedKey =
      p % 5 === 0
        ? null
        : `remote:github.com/acme/repo-${p % Math.max(1, Math.floor(projectCount * 0.85))}`;
    sessions[hostIdx]!.projects.push({
      projectId,
      projectKey: sharedKey,
      projectDisplayName: `acme/repo-${p}`,
      projectCustomName: p % 17 === 0 ? `Custom Repo ${p}` : null,
      projectRootPath: root,
      projectKind: p % 10 === 0 ? "non_git" : "git",
    });
    projectRefs.push({ hostIdx, projectId, root });
  }

  for (let w = 0; w < workspaceCount; w += 1) {
    const r = nextRand();
    const ref = projectRefs[w % projectRefs.length]!;
    const name = WORKSPACE_NAMES[r % WORKSPACE_NAMES.length]!;

    let createdAt: Date | null;
    let lastUserMessageAt: Date | null;
    if (distribution === "all-null") {
      createdAt = null;
      lastUserMessageAt = null;
    } else if (distribution === "tied") {
      // Heavy timestamp ties: 8 distinct timestamps + 25% null
      createdAt = r % 4 === 0 ? null : new Date(baseEpoch + (r % 8) * 60_000);
      lastUserMessageAt = r % 3 === 0 ? null : new Date(baseEpoch + ((r >>> 4) % 8) * 60_000);
    } else {
      const kind = w % 4;
      if (kind === 0) {
        createdAt = null;
        lastUserMessageAt = null;
      } else if (kind === 1) {
        createdAt = new Date(baseEpoch + (r % 16) * 60_000);
        lastUserMessageAt = new Date(baseEpoch + ((r >>> 4) % 16) * 60_000);
      } else {
        createdAt = new Date(baseEpoch + (r % 1_000_000) * 1000);
        lastUserMessageAt =
          kind === 2 ? null : new Date(baseEpoch + ((r >>> 3) % 1_000_000) * 1000);
      }
    }

    sessions[ref.hostIdx]!.workspaces.push({
      createdAt,
      lastUserMessageAt,
      id: `ws-${w}`,
      projectId: ref.projectId,
      projectDisplayName: `acme/repo-${w % projectRefs.length}`,
      projectCustomName: null,
      projectRootPath: ref.root,
      workspaceDirectory: `${ref.root}/ws-${w}`,
      projectKind: "git",
      workspaceKind: "worktree",
      name,
      status: "done",
      statusEnteredAt: null,
      archivingAt: null,
      diffStat: null,
      scripts: [],
    });
  }

  return sessions;
}

function measureMedian(runs: number, fn: () => unknown): number {
  fn(); // warmup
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
  projects: number;
  workspaces: number;
  hosts: number;
  sort: WorkspaceSort | undefined;
  distribution: TimeDistribution;
  runs: number;
}

const scenarios: Scenario[] = [
  {
    name: "10k workspaces / 1k projects, lastPrompt (heavy ties)",
    projects: 1_000,
    workspaces: 10_000,
    hosts: 4,
    sort: "lastPrompt",
    distribution: "tied",
    runs: 7,
  },
  {
    name: "10k workspaces / 1k projects, created (all-null tiebreakers)",
    projects: 1_000,
    workspaces: 10_000,
    hosts: 4,
    sort: "created",
    distribution: "all-null",
    runs: 7,
  },
  {
    name: "10k workspaces / 1k projects, default name sort",
    projects: 1_000,
    workspaces: 10_000,
    hosts: 4,
    sort: undefined,
    distribution: "mixed",
    runs: 7,
  },
  {
    name: "10k workspaces / 10k projects (1-ws/project), lastPrompt",
    projects: 10_000,
    workspaces: 10_000,
    hosts: 4,
    sort: "lastPrompt",
    distribution: "tied",
    runs: 5,
  },
  {
    name: "50k workspaces / 5k projects, lastPrompt (heavy ties)",
    projects: 5_000,
    workspaces: 50_000,
    hosts: 4,
    sort: "lastPrompt",
    distribution: "tied",
    runs: 5,
  },
  {
    name: "50k workspaces / 5k projects, default name sort",
    projects: 5_000,
    workspaces: 50_000,
    hosts: 4,
    sort: undefined,
    distribution: "mixed",
    runs: 5,
  },
  {
    name: "100k workspaces / 1k projects, lastPrompt (heavy ties)",
    projects: 1_000,
    workspaces: 100_000,
    hosts: 4,
    sort: "lastPrompt",
    distribution: "tied",
    runs: 3,
  },
  {
    name: "100k workspaces / 10k projects, lastPrompt (heavy ties)",
    projects: 10_000,
    workspaces: 100_000,
    hosts: 4,
    sort: "lastPrompt",
    distribution: "tied",
    runs: 3,
  },
  {
    name: "100k workspaces / 10k projects, created (mixed)",
    projects: 10_000,
    workspaces: 100_000,
    hosts: 4,
    sort: "created",
    distribution: "mixed",
    runs: 3,
  },
  {
    name: "100k workspaces / 10k projects, default name sort",
    projects: 10_000,
    workspaces: 100_000,
    hosts: 4,
    sort: undefined,
    distribution: "mixed",
    runs: 3,
  },
];

console.log("=== Workspace Structure Build Benchmark ===");
for (const scenario of scenarios) {
  const sessions = buildDataset(
    scenario.projects,
    scenario.workspaces,
    scenario.hosts,
    scenario.distribution,
  );

  const expected = baselineBuildWorkspaceStructureProjects({
    sessions,
    workspaceSort: scenario.sort,
  });
  const actual = buildWorkspaceStructureProjects({
    sessions,
    workspaceSort: scenario.sort,
  });
  assert.deepEqual(actual, expected, `Result mismatch for scenario: ${scenario.name}`);

  const baseMs = measureMedian(scenario.runs, () =>
    baselineBuildWorkspaceStructureProjects({ sessions, workspaceSort: scenario.sort }),
  );
  const optMs = measureMedian(scenario.runs, () =>
    buildWorkspaceStructureProjects({ sessions, workspaceSort: scenario.sort }),
  );

  console.log(
    `${scenario.name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}
