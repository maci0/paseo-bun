import assert from "node:assert/strict";
import { canCreateWorkspaceForHostProject } from "../paseo/packages/app/src/projects/host-projects.ts";
import type { WorkspaceStructureProject } from "../paseo/packages/app/src/projects/workspace-structure.ts";
import type { ActiveWorkspaceSelection } from "../paseo/packages/app/src/stores/last-workspace-selection.ts";
import { compareNames, compareText } from "../paseo/packages/app/src/utils/collation.ts";
import {
  MAX_RECENT_PROJECT_COMBOS,
  selectRecentProjectCombos,
  type RecentProjectCombo,
  type RecentProjectHostSummary,
  type RecentProjectWorkspaceRecord,
} from "../paseo/packages/app/src/components/sidebar/phone/internal/recent-project-combos.ts";

function placementKey(serverId: string, projectId: string): string {
  return `${serverId}\u0000${projectId}`;
}

function workspaceLookupKey(serverId: string, workspaceId: string): string {
  return `${serverId}\u0000${workspaceId.trim()}`;
}

function compareCombosAlphabetically(left: RecentProjectCombo, right: RecentProjectCombo): number {
  return (
    compareNames(left.projectName, right.projectName) ||
    compareNames(left.hostLabel, right.hostLabel) ||
    compareText(left.serverId, right.serverId) ||
    compareText(left.projectId, right.projectId)
  );
}

/** Exact pre-optimization `collectEligiblePlacements` baseline. */
function baselineCollectEligiblePlacements(input: {
  projects: readonly WorkspaceStructureProject[];
  hosts: readonly RecentProjectHostSummary[];
  supportsWorkspaceMultiplicityByServerId: ReadonlyMap<string, boolean>;
}): Map<string, RecentProjectCombo> {
  const hostLabelByServerId = new Map<string, string>();
  for (const host of input.hosts) {
    hostLabelByServerId.set(host.serverId, host.label.trim() || host.serverId);
  }

  const eligibleByPlacement = new Map<string, RecentProjectCombo>();
  for (const project of input.projects) {
    for (const host of project.hosts) {
      const hostLabel = hostLabelByServerId.get(host.serverId);
      const sourceDirectory = host.iconWorkingDir.trim();
      if (!hostLabel || !sourceDirectory) continue;

      const allowAllProjects =
        input.supportsWorkspaceMultiplicityByServerId.get(host.serverId) === true;
      if (
        !canCreateWorkspaceForHostProject({ project, serverId: host.serverId, allowAllProjects })
      ) {
        continue;
      }

      const key = placementKey(host.serverId, host.projectId);
      if (eligibleByPlacement.has(key)) continue;
      eligibleByPlacement.set(key, {
        key: `${host.serverId}:${host.projectId}`,
        serverId: host.serverId,
        hostLabel,
        projectId: host.projectId,
        projectViewKey: project.viewKey,
        projectName: project.projectName,
        sourceDirectory,
        customIconRevision: host.customIconRevision,
        iconRevision: host.iconRevision,
      });
    }
  }
  return eligibleByPlacement;
}

/** Exact pre-optimization `indexWorkspaces` baseline. */
function baselineIndexWorkspaces(workspaces: readonly RecentProjectWorkspaceRecord[]): {
  workspaceByKey: Map<string, RecentProjectWorkspaceRecord>;
  latestActivityByPlacement: Map<string, number>;
} {
  const workspaceByKey = new Map<string, RecentProjectWorkspaceRecord>();
  const latestActivityByPlacement = new Map<string, number>();

  for (const workspace of workspaces) {
    const trimmedId = workspace.workspaceId.trim();
    if (!trimmedId) continue;
    workspaceByKey.set(workspaceLookupKey(workspace.serverId, trimmedId), workspace);

    if (workspace.background || workspace.archivingAt) continue;
    const pKey = placementKey(workspace.serverId, workspace.projectId);
    const prev = latestActivityByPlacement.get(pKey) ?? -1;
    if (workspace.activityAtMs > prev) {
      latestActivityByPlacement.set(pKey, workspace.activityAtMs);
    }
  }

  return { workspaceByKey, latestActivityByPlacement };
}

/** Exact pre-optimization `fillRemainingByActivity` baseline. */
function baselineFillRemainingByActivity(input: {
  selected: RecentProjectCombo[];
  selectedPlacements: ReadonlySet<string>;
  eligibleByPlacement: ReadonlyMap<string, RecentProjectCombo>;
  latestActivityByPlacement: ReadonlyMap<string, number>;
  limit: number;
}): void {
  const remaining: Array<{ combo: RecentProjectCombo; activityAtMs: number }> = [];
  for (const [pKey, combo] of input.eligibleByPlacement) {
    if (input.selectedPlacements.has(pKey)) continue;
    remaining.push({
      combo,
      activityAtMs: input.latestActivityByPlacement.get(pKey) ?? -1,
    });
  }

  remaining.sort(
    (left, right) =>
      right.activityAtMs - left.activityAtMs ||
      compareCombosAlphabetically(left.combo, right.combo),
  );

  for (const candidate of remaining) {
    if (input.selected.length >= input.limit) break;
    input.selected.push(candidate.combo);
  }
}

/** Exact pre-optimization `selectRecentProjectCombos` baseline. */
function baselineSelectRecentProjectCombos(input: {
  mru: readonly ActiveWorkspaceSelection[];
  projects: readonly WorkspaceStructureProject[];
  workspaces: readonly RecentProjectWorkspaceRecord[];
  hosts: readonly RecentProjectHostSummary[];
  supportsWorkspaceMultiplicityByServerId: ReadonlyMap<string, boolean>;
  limit?: number;
}): RecentProjectCombo[] {
  const limit = Math.max(0, input.limit ?? MAX_RECENT_PROJECT_COMBOS);
  if (limit === 0) return [];

  const eligibleByPlacement = baselineCollectEligiblePlacements(input);
  if (eligibleByPlacement.size === 0) return [];

  const { workspaceByKey, latestActivityByPlacement } = baselineIndexWorkspaces(input.workspaces);
  const selected: RecentProjectCombo[] = [];
  const selectedPlacements = new Set<string>();

  for (const visit of input.mru) {
    if (selected.length >= limit) break;
    const workspace = workspaceByKey.get(workspaceLookupKey(visit.serverId, visit.workspaceId));
    if (!workspace) continue;
    const pKey = placementKey(visit.serverId, workspace.projectId);
    if (selectedPlacements.has(pKey)) continue;
    const combo = eligibleByPlacement.get(pKey);
    if (!combo) continue;
    selectedPlacements.add(pKey);
    selected.push(combo);
  }

  if (selected.length < limit) {
    baselineFillRemainingByActivity({
      selected,
      selectedPlacements,
      eligibleByPlacement,
      latestActivityByPlacement,
      limit,
    });
  }

  return selected.sort(compareCombosAlphabetically);
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Dataset {
  mru: ActiveWorkspaceSelection[];
  projects: WorkspaceStructureProject[];
  workspaces: RecentProjectWorkspaceRecord[];
  hosts: RecentProjectHostSummary[];
  supportsWorkspaceMultiplicityByServerId: Map<string, boolean>;
  limit: number;
}

function buildDataset(options: {
  placementCount: number;
  workspaceCount: number;
  hostCount: number;
  mruCount: number;
  limit: number;
  tieBuckets: number | null;
  seed: number;
}): Dataset {
  const rand = createMulberry32(options.seed);
  const hosts: RecentProjectHostSummary[] = [];
  const supportsWorkspaceMultiplicityByServerId = new Map<string, boolean>();
  for (let h = 0; h < options.hostCount; h++) {
    const serverId = `srv-${String(h).padStart(2, "0")}`;
    hosts.push({ serverId, label: `host-${h}` });
    supportsWorkspaceMultiplicityByServerId.set(serverId, h % 2 === 0);
  }

  const projects: WorkspaceStructureProject[] = [];
  const placements: Array<{ serverId: string; projectId: string }> = [];
  const projectsCount = Math.ceil(options.placementCount / 2);

  let created = 0;
  for (let p = 0; p < projectsCount && created < options.placementCount; p++) {
    const hostEntries: WorkspaceStructureProject["hosts"] = [];
    const perProject = Math.min(2, options.placementCount - created);
    const startHost = Math.floor(rand() * options.hostCount);
    for (let j = 0; j < perProject; j++) {
      const serverId = hosts[(startHost + j) % options.hostCount]!.serverId;
      const projectId = `proj-${p}-${j}`;
      hostEntries.push({
        serverId,
        projectId,
        iconWorkingDir: `/repos/${serverId}/${projectId}`,
        worktreeSupport: "supported",
      });
      placements.push({ serverId, projectId });
      created += 1;
    }

    const prefix = ["alpha", "Beta", "gamma", "Delta", "paseo", "zeta"][p % 6]!;
    projects.push({
      viewKey: `vk-${p}`,
      projectKey: null,
      projectName: `${prefix}-${Math.floor(rand() * 1000)}`,
      projectKind: "git",
      iconWorkingDir: hostEntries[0]!.iconWorkingDir,
      hosts: hostEntries,
      workspaceKeys: [],
    });
  }

  const baseTime = 1_760_000_000_000;
  const workspaces: RecentProjectWorkspaceRecord[] = [];
  for (let w = 0; w < options.workspaceCount; w++) {
    const placement = placements[Math.floor(rand() * placements.length)]!;
    const activityAtMs =
      options.tieBuckets !== null
        ? baseTime - Math.floor(rand() * options.tieBuckets) * 60_000
        : baseTime - Math.floor(rand() * 10_000_000) * 1_000;
    workspaces.push({
      serverId: placement.serverId,
      workspaceId: `ws-${w}`,
      projectId: placement.projectId,
      activityAtMs,
      background: w % 11 === 0,
      archivingAt: w % 17 === 0 ? "2026-12-01T00:00:00Z" : null,
    });
  }

  const mru: ActiveWorkspaceSelection[] = [];
  for (let m = 0; m < options.mruCount; m++) {
    const ws = workspaces[Math.floor(rand() * workspaces.length)]!;
    mru.push({ serverId: ws.serverId, workspaceId: ws.workspaceId });
  }

  return {
    mru,
    projects,
    workspaces,
    hosts,
    supportsWorkspaceMultiplicityByServerId,
    limit: options.limit,
  };
}

function measureMedianMs(runs: number, fn: () => unknown): number {
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

const scenarios = [
  {
    name: "2k placements / 2k ws (limit=3, no MRU)",
    placementCount: 2_000,
    workspaceCount: 2_000,
    hostCount: 6,
    mruCount: 0,
    limit: 3,
    tieBuckets: null,
    seed: 101,
    runs: 35,
  },
  {
    name: "5k placements / 5k ws (limit=3, no MRU)",
    placementCount: 5_000,
    workspaceCount: 5_000,
    hostCount: 8,
    mruCount: 0,
    limit: 3,
    tieBuckets: null,
    seed: 202,
    runs: 25,
  },
  {
    name: "10k placements / 10k ws (limit=3, no MRU)",
    placementCount: 10_000,
    workspaceCount: 10_000,
    hostCount: 10,
    mruCount: 0,
    limit: 3,
    tieBuckets: null,
    seed: 303,
    runs: 15,
  },
  {
    name: "10k placements / 10k ws (limit=3, 1 MRU)",
    placementCount: 10_000,
    workspaceCount: 10_000,
    hostCount: 10,
    mruCount: 1,
    limit: 3,
    tieBuckets: null,
    seed: 404,
    runs: 15,
  },
  {
    name: "10k placements / 10k ws (limit=3, heavy ties)",
    placementCount: 10_000,
    workspaceCount: 10_000,
    hostCount: 10,
    mruCount: 0,
    limit: 3,
    tieBuckets: 5,
    seed: 505,
    runs: 15,
  },
  {
    name: "10k placements / 10k ws (limit=20, linear)",
    placementCount: 10_000,
    workspaceCount: 10_000,
    hostCount: 10,
    mruCount: 0,
    limit: 20,
    tieBuckets: null,
    seed: 606,
    runs: 15,
  },
  {
    name: "10k placements / 10k ws (limit=50, heap)",
    placementCount: 10_000,
    workspaceCount: 10_000,
    hostCount: 10,
    mruCount: 0,
    limit: 50,
    tieBuckets: null,
    seed: 707,
    runs: 15,
  },
] as const;

console.log("recent-project-combos paired benchmark (median ms)");
console.log("=".repeat(82));

for (const scenario of scenarios) {
  const dataset = buildDataset(scenario);

  // Equivalence check before timing.
  const baselineResult = baselineSelectRecentProjectCombos(dataset);
  const optimizedResult = selectRecentProjectCombos(dataset);
  assert.deepEqual(optimizedResult, baselineResult, `Mismatch in scenario "${scenario.name}"`);

  // Warmup.
  for (let i = 0; i < 3; i++) {
    baselineSelectRecentProjectCombos(dataset);
    selectRecentProjectCombos(dataset);
  }

  const baselineMs = measureMedianMs(scenario.runs, () =>
    baselineSelectRecentProjectCombos(dataset),
  );
  const optimizedMs = measureMedianMs(scenario.runs, () => selectRecentProjectCombos(dataset));
  const speedup = baselineMs / optimizedMs;

  console.log(
    `${scenario.name.padEnd(48)} | base ${baselineMs.toFixed(2).padStart(7)}ms | opt ${optimizedMs.toFixed(2).padStart(7)}ms | ${speedup.toFixed(2)}x`,
  );
}
