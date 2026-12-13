import assert from "node:assert/strict";
import type { UngroupedSort } from "../paseo/packages/app/src/components/sidebar/sidebar-sort.ts";
import { STATUS_BUCKET_ORDER } from "../paseo/packages/app/src/hooks/sidebar-status-view-model.ts";
import { sortUngroupedWorkspaces } from "../paseo/packages/app/src/hooks/sidebar-ungrouped-view-model.ts";
import type { SidebarWorkspaceEntry } from "../paseo/packages/app/src/hooks/sidebar-workspaces-view-model.ts";
import { workspaceSortTime } from "../paseo/packages/app/src/projects/workspace-structure.ts";
import { compareNames, compareText } from "../paseo/packages/app/src/utils/collation.ts";

const STATUS_BUCKET_RANK = new Map(STATUS_BUCKET_ORDER.map((bucket, index) => [bucket, index]));

/** Exact pre-optimization `compareStatusRows` baseline. */
function baselineCompareStatusRows(
  a: SidebarWorkspaceEntry,
  b: SidebarWorkspaceEntry,
  projectNamesByViewKey: Map<string, string>,
): number {
  const aTime = a.statusEnteredAt?.getTime() ?? null;
  const bTime = b.statusEnteredAt?.getTime() ?? null;

  if (aTime !== null && bTime !== null) {
    if (aTime !== bTime) return bTime - aTime;
  } else if (aTime !== null) {
    return -1;
  } else if (bTime !== null) {
    return 1;
  }

  const aProject = projectNamesByViewKey.get(a.projectViewKey) ?? "";
  const bProject = projectNamesByViewKey.get(b.projectViewKey) ?? "";
  const projectCmp = aProject.localeCompare(bProject);
  if (projectCmp !== 0) return projectCmp;

  const nameCmp = a.name.localeCompare(b.name);
  if (nameCmp !== 0) return nameCmp;

  return a.workspaceKey.localeCompare(b.workspaceKey);
}

/** Exact pre-optimization `compareWorkspacesByStatus` baseline. */
function baselineCompareWorkspacesByStatus(
  a: SidebarWorkspaceEntry,
  b: SidebarWorkspaceEntry,
  projectNamesByViewKey: Map<string, string>,
): number {
  const rankDiff =
    (STATUS_BUCKET_RANK.get(a.statusBucket) ?? STATUS_BUCKET_ORDER.length) -
    (STATUS_BUCKET_RANK.get(b.statusBucket) ?? STATUS_BUCKET_ORDER.length);
  if (rankDiff !== 0) return rankDiff;
  return baselineCompareStatusRows(a, b, projectNamesByViewKey);
}

/** Exact pre-optimization `sortUngroupedWorkspaces` baseline. */
function baselineSortUngroupedWorkspaces(
  workspaces: readonly SidebarWorkspaceEntry[],
  sort: UngroupedSort | undefined,
  projectNamesByViewKey: Map<string, string>,
): SidebarWorkspaceEntry[] {
  const rows = [...workspaces];
  if (sort === undefined) {
    return rows.sort(
      (a, b) => compareNames(a.name, b.name) || compareText(a.workspaceKey, b.workspaceKey),
    );
  }
  if (sort === "status") {
    return rows.sort((a, b) => baselineCompareWorkspacesByStatus(a, b, projectNamesByViewKey));
  }
  if (sort === "statusChange") {
    return rows.sort((a, b) => baselineCompareStatusRows(a, b, projectNamesByViewKey));
  }
  return rows.sort(
    (a, b) =>
      workspaceSortTime(b, sort) - workspaceSortTime(a, sort) ||
      a.workspaceKey.localeCompare(b.workspaceKey),
  );
}

const PROJECT_NAMES = [
  "Alpha",
  "Beta",
  "Gamma",
  "Delta",
  "Epsilon",
  "Zeta",
  "Eta",
  "Theta",
  "Iota",
  "Kappa",
  "Lambda",
  "Mu",
  "Nu",
  "Xi",
  "Omicron",
  "Pi",
  "Rho",
  "Sigma",
  "Tau",
  "Upsilon",
];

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

function buildDataset(count: number): {
  workspaces: SidebarWorkspaceEntry[];
  projectNamesByViewKey: Map<string, string>;
} {
  const projectNamesByViewKey = new Map<string, string>();
  for (let p = 1; p < PROJECT_NAMES.length; p += 1) {
    // Intentionally omit proj-0 to exercise missing projectNamesByViewKey entries.
    projectNamesByViewKey.set(`proj-${p}`, PROJECT_NAMES[p]!);
  }

  const baseEpoch = Date.UTC(2026, 0, 1);
  const workspaces: SidebarWorkspaceEntry[] = [];

  let seed = 0x12345678;
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };

  for (let i = 0; i < count; i += 1) {
    const r = nextRand();
    const bucket = STATUS_BUCKET_ORDER[r % STATUS_BUCKET_ORDER.length]!;
    const projIdx = (r >>> 4) % PROJECT_NAMES.length;
    const projectViewKey = `proj-${projIdx}`;
    const name = WORKSPACE_NAMES[(r >>> 10) % WORKSPACE_NAMES.length]!;

    const kind = i % 5;
    let statusEnteredAt: Date | null;
    if (kind === 0) {
      statusEnteredAt = null;
    } else if (kind <= 2) {
      statusEnteredAt = new Date(baseEpoch + (r % 24) * 60_000);
    } else {
      statusEnteredAt = new Date(baseEpoch + (r % 1_000_000) * 1000);
    }

    const createdAt =
      i % 7 === 0
        ? null
        : i % 3 === 0
          ? new Date(baseEpoch + (r % 32) * 3_600_000)
          : new Date(baseEpoch + (r % 500_000) * 1000);

    const lastUserMessageAt =
      i % 4 === 0
        ? null
        : i % 3 === 1
          ? new Date(baseEpoch + (r % 32) * 3_600_000)
          : new Date(baseEpoch + ((r >>> 2) % 500_000) * 1000);

    workspaces.push({
      workspaceKey: `host-${r % 3}:ws-${i}`,
      serverId: `host-${r % 3}`,
      workspaceId: `ws-${i}`,
      projectViewKey,
      projectName: PROJECT_NAMES[projIdx]!,
      workspaceDirectory: `/repo/${projectViewKey}/ws-${i}`,
      workspaceDirectoryLabel: `ws-${i}`,
      projectKind: "git",
      workspaceKind: "worktree",
      name,
      title: null,
      currentBranch: name,
      statusBucket: bucket,
      statusEnteredAt,
      waitingOn: 0,
      heartbeatCount: 0,
      createdAt,
      lastUserMessageAt,
      archivingAt: null,
      diffStat: null,
      prHint: null,
      archiveHasUncommittedChanges: null,
      archiveUnpushedCommitCount: null,
      scripts: [],
      hasRunningScripts: false,
    });
  }

  return { workspaces, projectNamesByViewKey };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

const SORT_MODES: ReadonlyArray<UngroupedSort | undefined> = [
  "status",
  "statusChange",
  "created",
  "lastPrompt",
  undefined,
];

const SIZES: ReadonlyArray<{ count: number; iterations: number; samples: number }> = [
  { count: 200, iterations: 40, samples: 7 },
  { count: 1_000, iterations: 12, samples: 7 },
  { count: 5_000, iterations: 3, samples: 7 },
];

console.log("App sidebar ungrouped sort benchmark (baseline vs optimized)\n");

for (const { count, iterations, samples } of SIZES) {
  const { workspaces, projectNamesByViewKey } = buildDataset(count);

  for (const sort of SORT_MODES) {
    const label = `${count} workspaces | sort=${String(sort)}`;
    const baseline = baselineSortUngroupedWorkspaces(workspaces, sort, projectNamesByViewKey);
    const optimized = sortUngroupedWorkspaces(workspaces, sort, projectNamesByViewKey);
    assert.deepEqual(optimized, baseline, `Equivalence mismatch for ${label}`);

    // Warmup
    const warmupRuns = Math.max(5, Math.min(20, iterations));
    for (let i = 0; i < warmupRuns; i += 1) {
      baselineSortUngroupedWorkspaces(workspaces, sort, projectNamesByViewKey);
      sortUngroupedWorkspaces(workspaces, sort, projectNamesByViewKey);
    }

    const baselineSamples: number[] = [];
    const optimizedSamples: number[] = [];

    const timeFn = (fn: typeof sortUngroupedWorkspaces): number => {
      const start = performance.now();
      let lenSum = 0;
      for (let i = 0; i < iterations; i += 1) {
        lenSum += fn(workspaces, sort, projectNamesByViewKey).length;
      }
      const elapsed = performance.now() - start;
      assert.equal(lenSum, count * iterations);
      return elapsed / iterations;
    };

    for (let s = 0; s < samples; s += 1) {
      if (s % 2 === 0) {
        baselineSamples.push(timeFn(baselineSortUngroupedWorkspaces));
        optimizedSamples.push(timeFn(sortUngroupedWorkspaces));
      } else {
        optimizedSamples.push(timeFn(sortUngroupedWorkspaces));
        baselineSamples.push(timeFn(baselineSortUngroupedWorkspaces));
      }
    }

    const baseMs = median(baselineSamples);
    const optMs = median(optimizedSamples);
    const speedup = baseMs / Math.max(optMs, 1e-6);

    console.log(
      `${label.padEnd(36)} baseline=${baseMs.toFixed(3)}ms  optimized=${optMs.toFixed(3)}ms  speedup=${speedup.toFixed(2)}x`,
    );
  }
}
