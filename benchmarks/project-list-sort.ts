import assert from "node:assert/strict";
import { buildWorkspaceStructureProjects } from "../paseo/packages/app/src/projects/workspace-structure.ts";
import type {
  ProjectDescriptor,
  WorkspaceDescriptor,
} from "../paseo/packages/app/src/stores/session-store.ts";
import {
  buildProjects,
  compareHosts,
  sortProjects,
  type BuildProjectsInput,
  type BuildProjectsResult,
  type ProjectHostEntry,
  type ProjectSummary,
} from "../paseo/packages/app/src/utils/projects.ts";

/** Exact pre-optimization host comparator from projects.ts. */
function baselineCompareHosts(left: ProjectHostEntry, right: ProjectHostEntry): number {
  const name = left.serverName.localeCompare(right.serverName);
  if (name !== 0) {
    return name;
  }
  return left.serverId.localeCompare(right.serverId);
}

/** Exact pre-optimization project comparator from projects.ts. */
function baselineCompareProjects(left: ProjectSummary, right: ProjectSummary): number {
  const name = left.projectName.localeCompare(right.projectName);
  if (name !== 0) {
    return name;
  }
  return left.viewKey.localeCompare(right.viewKey);
}

interface BaselineHostGroup {
  serverId: string;
  projectId: string;
  projectName: string;
  projectCustomName: string | null;
  serverName: string;
  isOnline: boolean;
  workspaces: WorkspaceDescriptor[];
  customIconRevision?: string | null;
  iconRevision?: string;
  projectRoot: string;
}

function baselineToHostEntry(group: BaselineHostGroup): ProjectHostEntry {
  const repoRoot = group.workspaces[0]?.projectRootPath || group.projectRoot;
  const canonical =
    group.workspaces.find((ws) => ws.projectRootPath === repoRoot) ?? group.workspaces[0];
  return {
    serverId: group.serverId,
    projectId: group.projectId,
    projectName: group.projectName,
    projectCustomName: group.projectCustomName,
    serverName: group.serverName,
    isOnline: group.isOnline,
    repoRoot,
    workspaceCount: group.workspaces.length,
    workspaces: group.workspaces.map((ws) => {
      const currentBranch = ws.gitRuntime?.currentBranch?.trim();
      return {
        id: ws.id,
        name: ws.name,
        ...(ws.title ? { title: ws.title } : {}),
        workspaceKind: ws.workspaceKind,
        background: ws.background ?? false,
        status: ws.status,
        currentBranch: currentBranch && currentBranch !== "HEAD" ? currentBranch : null,
        ...(ws.archivingAt ? { archivingAt: ws.archivingAt } : {}),
        changeRequestNumber: ws.githubRuntime?.pullRequest?.number ?? null,
        statusEnteredAt: ws.statusEnteredAt,
      };
    }),
    gitRuntime: canonical?.gitRuntime,
    githubRuntime: canonical?.githubRuntime,
    customIconRevision: canonical?.projectCustomIconRevision ?? group.customIconRevision,
    iconRevision: group.iconRevision,
  };
}

function baselineIndexPlacements(
  structureProjects: ReturnType<typeof buildWorkspaceStructureProjects>,
) {
  const placementsByHost = new Map<
    string,
    Array<{
      project: (typeof structureProjects)[number];
      placement: (typeof structureProjects)[number]["hosts"][number];
    }>
  >();
  for (const project of structureProjects) {
    for (const placement of project.hosts) {
      let placements = placementsByHost.get(placement.serverId);
      if (!placements) {
        placements = [];
        placementsByHost.set(placement.serverId, placements);
      }
      placements.push({ project, placement });
    }
  }
  return placementsByHost;
}

/** Exact pre-optimization buildProjects from projects.ts. */
function baselineBuildProjects(input: BuildProjectsInput): BuildProjectsResult {
  const structureProjects = buildWorkspaceStructureProjects({
    sessions: input.hosts.map((host) => ({
      serverId: host.serverId,
      projects: host.projects,
      workspaces: [],
    })),
  });
  const placementsByHost = baselineIndexPlacements(structureProjects);

  interface BaselineProjectGroup {
    viewKey: string;
    projectName: string;
    projectCustomName: string | null;
    hostsByServerId: Map<string, BaselineHostGroup>;
  }

  const groups = new Map<string, BaselineProjectGroup>();
  for (const host of input.hosts) {
    const firstProjectById = new Map<string, ProjectDescriptor>();
    const repoRootByProjectId = new Map<string, string>();
    for (const project of host.projects) {
      if (!firstProjectById.has(project.projectId))
        firstProjectById.set(project.projectId, project);
      repoRootByProjectId.set(project.projectId, project.projectRootPath);
    }

    const groupByProjectId = new Map<string, BaselineHostGroup>();
    for (const { project: hostProject, placement } of placementsByHost.get(host.serverId) ?? []) {
      const projectId = placement.projectId;
      const metadata = firstProjectById.get(projectId);
      const customName = metadata?.projectCustomName;
      const displayName = metadata?.projectDisplayName ?? hostProject.projectName;
      let group = groups.get(hostProject.viewKey);
      if (!group) {
        group = {
          viewKey: hostProject.viewKey,
          projectName: displayName,
          projectCustomName: customName ?? null,
          hostsByServerId: new Map(),
        };
        groups.set(hostProject.viewKey, group);
      } else if (customName && !group.projectCustomName) {
        group.projectCustomName = customName;
        group.projectName = displayName;
      }

      let hostGroup = group.hostsByServerId.get(host.serverId);
      if (!hostGroup) {
        hostGroup = {
          serverId: host.serverId,
          projectId,
          projectName: displayName,
          projectCustomName: customName ?? null,
          serverName: host.serverName,
          isOnline: host.isOnline,
          workspaces: [],
          customIconRevision: placement.customIconRevision,
          iconRevision: placement.iconRevision,
          projectRoot: repoRootByProjectId.get(projectId) ?? "",
        };
        group.hostsByServerId.set(host.serverId, hostGroup);
      }
      if (projectId) groupByProjectId.set(projectId, hostGroup);
    }

    for (const workspace of host.workspaces) {
      groupByProjectId.get(workspace.projectId)?.workspaces.push(workspace);
    }
  }

  const projects = Array.from(groups.values()).map((draft): ProjectSummary => {
    const hosts = Array.from(draft.hostsByServerId.values())
      .map(baselineToHostEntry)
      .sort(baselineCompareHosts);
    const totalWorkspaceCount = hosts.reduce((sum, host) => sum + host.workspaceCount, 0);
    const onlineHostCount = hosts.filter((host) => host.isOnline).length;
    return {
      viewKey: draft.viewKey,
      projectName: draft.projectName,
      projectCustomName: draft.projectCustomName,
      hosts,
      totalWorkspaceCount,
      hostCount: hosts.length,
      onlineHostCount,
    };
  });

  projects.sort(baselineCompareProjects);
  return { projects };
}

const UNICODE_PREFIXES = [
  "Alpha",
  "Beta",
  "Café",
  "Cafe",
  "Delta",
  "Éclair",
  "Eclair",
  "Gamma",
  "Omega",
  "Résumé",
  "Über",
  "Uber",
  "Zeta",
  "Ångström",
];

const HOST_NAME_BUCKETS = [
  "Build EU",
  "Build US",
  "Café Node",
  "Cafe Node",
  "Éclair Box",
  "Dev Local",
  "Prod East",
  "Prod West",
];

function makeRng(initialSeed: number): () => number {
  let seed = initialSeed >>> 0;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };
}

function buildProjectSummaries(count: number, tiedNames: boolean): ProjectSummary[] {
  const nextRand = makeRng(0x12345678 ^ count);
  const items: ProjectSummary[] = [];
  for (let i = 0; i < count; i += 1) {
    const r = nextRand();
    const prefix = UNICODE_PREFIXES[r % UNICODE_PREFIXES.length]!;
    const projectName = tiedNames ? `${prefix}-${(r >>> 4) % 32}` : `${prefix}-${r % count}`;
    items.push({
      viewKey: `local:srv-${r % 16}:prj-${i}`,
      projectName,
      projectCustomName: null,
      hosts: [],
      totalWorkspaceCount: 0,
      hostCount: 0,
      onlineHostCount: 0,
    });
  }
  return items;
}

function buildHostEntries(count: number, tiedNames: boolean): ProjectHostEntry[] {
  const nextRand = makeRng(0x87654321 ^ count);
  const items: ProjectHostEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    const r = nextRand();
    const bucket = HOST_NAME_BUCKETS[r % HOST_NAME_BUCKETS.length]!;
    const serverName = tiedNames ? bucket : `${bucket}-${r % count}`;
    items.push({
      serverId: `srv-${String(count - i).padStart(6, "0")}-${r % 97}`,
      projectId: `prj-${i}`,
      projectName: "app",
      projectCustomName: null,
      serverName,
      isOnline: (r & 1) === 0,
      repoRoot: `/repo/${i}`,
      workspaceCount: 0,
      workspaces: [],
    });
  }
  return items;
}

function buildProjectsInput(
  totalProjects: number,
  hostCount: number,
  shared: boolean,
): BuildProjectsInput {
  assert(totalProjects % hostCount === 0);
  const perHost = totalProjects / hostCount;
  const nextRand = makeRng(0xdeadbeef ^ totalProjects ^ hostCount);

  const hosts: BuildProjectsInput["hosts"] = [];
  for (let h = 0; h < hostCount; h += 1) {
    const serverId = `host-${String(hostCount - h).padStart(4, "0")}`;
    const serverName = HOST_NAME_BUCKETS[h % HOST_NAME_BUCKETS.length]!;
    const projects: ProjectDescriptor[] = [];
    for (let i = 0; i < perHost; i += 1) {
      const idx = h * perHost + i;
      const r = nextRand();
      const keyIdx = shared ? i : idx;
      const prefix = UNICODE_PREFIXES[keyIdx % UNICODE_PREFIXES.length]!;
      projects.push({
        projectId: `prj-${idx}`,
        projectKey: shared ? `remote:github.com/acme/repo-${keyIdx}` : `local:${keyIdx}`,
        projectKind: "directory",
        projectRootPath: `/bench/${serverId}/${i}`,
        projectDisplayName: `${prefix}-${(r >>> 4) % Math.max(32, Math.floor(perHost / 4))}`,
        projectCustomName: null,
      });
    }
    hosts.push({
      serverId,
      serverName,
      isOnline: h % 2 === 0,
      projects,
      workspaces: [],
    });
  }

  return { hosts };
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
  return `${(baseMs / Math.max(optMs, 1e-6)).toFixed(2)}x`;
}

console.log("=== Project List & Host Sort Benchmark ===");

console.log("\n--- Host Sort (compareHosts) ---");
for (const scenario of [
  { name: "10k hosts, tied serverNames", count: 10_000, tied: true, runs: 7 },
  { name: "50k hosts, tied serverNames", count: 50_000, tied: true, runs: 5 },
  { name: "100k hosts, distinct serverNames", count: 100_000, tied: false, runs: 3 },
  { name: "100k hosts, tied serverNames", count: 100_000, tied: true, runs: 3 },
]) {
  const items = buildHostEntries(scenario.count, scenario.tied);
  const expected = [...items].sort(baselineCompareHosts);
  const actual = [...items].sort(compareHosts);
  assert.deepEqual(actual, expected, `Host sort mismatch: ${scenario.name}`);

  const baseMs = measureMedian(scenario.runs, () => [...items].sort(baselineCompareHosts));
  const optMs = measureMedian(scenario.runs, () => [...items].sort(compareHosts));
  console.log(
    `${scenario.name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}

console.log("\n--- Project Sort (sortProjects) ---");
for (const scenario of [
  { name: "10k projects, tied projectNames", count: 10_000, tied: true, runs: 7 },
  { name: "50k projects, tied projectNames", count: 50_000, tied: true, runs: 5 },
  { name: "100k projects, distinct projectNames", count: 100_000, tied: false, runs: 3 },
  { name: "100k projects, tied projectNames", count: 100_000, tied: true, runs: 3 },
]) {
  const items = buildProjectSummaries(scenario.count, scenario.tied);
  const expected = [...items].sort(baselineCompareProjects);
  const actual = sortProjects([...items]);
  assert.deepEqual(actual, expected, `Project sort mismatch: ${scenario.name}`);

  const baseMs = measureMedian(scenario.runs, () => [...items].sort(baselineCompareProjects));
  const optMs = measureMedian(scenario.runs, () => sortProjects([...items]));
  console.log(
    `${scenario.name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}

console.log("\n--- End-to-End buildProjects ---");
for (const scenario of [
  { name: "10k projects, 1 host (unique)", total: 10_000, hosts: 1, shared: false, runs: 5 },
  {
    name: "10k project-host pairs, 10 hosts (shared)",
    total: 10_000,
    hosts: 10,
    shared: true,
    runs: 5,
  },
  { name: "50k projects, 1 host (unique)", total: 50_000, hosts: 1, shared: false, runs: 3 },
  {
    name: "50k project-host pairs, 10 hosts (shared)",
    total: 50_000,
    hosts: 10,
    shared: true,
    runs: 3,
  },
  { name: "100k projects, 1 host (unique)", total: 100_000, hosts: 1, shared: false, runs: 3 },
  {
    name: "100k project-host pairs, 20 hosts (shared)",
    total: 100_000,
    hosts: 20,
    shared: true,
    runs: 3,
  },
]) {
  const input = buildProjectsInput(scenario.total, scenario.hosts, scenario.shared);
  const expected = baselineBuildProjects(input);
  const actual = buildProjects(input);
  assert.deepEqual(actual, expected, `buildProjects mismatch: ${scenario.name}`);

  const baseMs = measureMedian(scenario.runs, () => baselineBuildProjects(input));
  const optMs = measureMedian(scenario.runs, () => buildProjects(input));
  console.log(
    `${scenario.name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}
