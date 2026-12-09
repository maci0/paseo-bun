import assert from "node:assert/strict";
import type { TFunction } from "i18next";
import {
  buildStatusGroups,
  getStatusBucketLabel,
  STATUS_BUCKET_ORDER,
  type StatusBucket,
  type StatusGroup,
} from "../paseo/packages/app/src/hooks/sidebar-status-view-model.ts";
import type { SidebarWorkspaceEntry } from "../paseo/packages/app/src/hooks/sidebar-workspaces-view-model.ts";

/** Exact pre-optimization implementation from sidebar-status-view-model.ts. */
function baselineBuildStatusGroups(
  workspaces: SidebarWorkspaceEntry[],
  projectNamesByViewKey: Map<string, string>,
  t: TFunction,
): StatusGroup[] {
  const bucketRows = new Map<StatusBucket, SidebarWorkspaceEntry[]>();

  for (const ws of workspaces) {
    const bucket: StatusBucket = ws.statusBucket;
    let rows = bucketRows.get(bucket);
    if (!rows) {
      rows = [];
      bucketRows.set(bucket, rows);
    }
    rows.push(ws);
  }

  const groups: StatusGroup[] = [];

  for (const bucket of STATUS_BUCKET_ORDER) {
    const rows = bucketRows.get(bucket);
    if (!rows || rows.length === 0) continue;

    rows.sort((a, b) => baselineCompareStatusRows(a, b, projectNamesByViewKey));
    groups.push({ bucket, label: getStatusBucketLabel(bucket, t), rows });
  }

  return groups;
}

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

const fakeT = ((key: string) => key) as unknown as TFunction;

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

type TimestampMode = "distinct" | "tied" | "all-null" | "mixed";

function buildDataset(
  count: number,
  mode: TimestampMode,
): {
  workspaces: SidebarWorkspaceEntry[];
  projectNamesByViewKey: Map<string, string>;
} {
  const projectNamesByViewKey = new Map<string, string>();
  for (let p = 0; p < PROJECT_NAMES.length; p++) {
    // Intentionally omit project 0 to exercise missing projectNamesByViewKey entries
    if (p > 0) {
      projectNamesByViewKey.set(`proj-${p}`, PROJECT_NAMES[p]!);
    }
  }

  const baseEpoch = Date.UTC(2026, 0, 1);
  const workspaces: SidebarWorkspaceEntry[] = [];

  // Deterministic pseudo-random permutation using LCG
  let seed = 0x12345678;
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };

  for (let i = 0; i < count; i++) {
    const r = nextRand();
    const bucket = STATUS_BUCKET_ORDER[r % STATUS_BUCKET_ORDER.length]!;
    const projIdx = (r >>> 4) % PROJECT_NAMES.length;
    const projectViewKey = `proj-${projIdx}`;
    const name = WORKSPACE_NAMES[(r >>> 10) % WORKSPACE_NAMES.length]!;

    let statusEnteredAt: Date | null;
    if (mode === "distinct") {
      statusEnteredAt = new Date(baseEpoch + (r % (count * 10)) * 1000);
    } else if (mode === "tied") {
      // Heavy timestamp ties: only 16 distinct timestamps + 20% null
      statusEnteredAt = r % 5 === 0 ? null : new Date(baseEpoch + (r % 16) * 60_000);
    } else if (mode === "all-null") {
      statusEnteredAt = null;
    } else {
      // Mixed: 40% distinct, 40% tied buckets, 20% null
      const kind = i % 5;
      if (kind === 0) {
        statusEnteredAt = null;
      } else if (kind <= 2) {
        statusEnteredAt = new Date(baseEpoch + (r % 32) * 60_000);
      } else {
        statusEnteredAt = new Date(baseEpoch + (r % 1_000_000) * 1000);
      }
    }

    workspaces.push({
      workspaceKey: `host-${r % 3}:ws-${i}`,
      serverId: `host-${r % 3}`,
      workspaceId: `ws-${i}`,
      projectViewKey,
      projectName: PROJECT_NAMES[projIdx]!,
      projectRootPath: `/repo/${projectViewKey}`,
      workspaceDirectory: `/repo/${projectViewKey}/ws-${i}`,
      workspaceDirectoryLabel: `ws-${i}`,
      projectKind: "git",
      workspaceKind: "worktree",
      name,
      title: null,
      pinnedAt: null,
      labels: [],
      currentBranch: name,
      statusBucket: bucket,
      statusEnteredAt,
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

function measureMedian(runs: number, fn: () => unknown): number {
  fn(); // warmup
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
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
  count: number;
  mode: TimestampMode;
  runs: number;
}

const scenarios: Scenario[] = [
  { name: "10k workspaces, mixed timestamps", count: 10_000, mode: "mixed", runs: 7 },
  { name: "10k workspaces, heavy timestamp ties", count: 10_000, mode: "tied", runs: 7 },
  {
    name: "10k workspaces, all null timestamps (tiebreakers)",
    count: 10_000,
    mode: "all-null",
    runs: 7,
  },
  { name: "50k workspaces, mixed timestamps", count: 50_000, mode: "mixed", runs: 5 },
  { name: "50k workspaces, heavy timestamp ties", count: 50_000, mode: "tied", runs: 5 },
  { name: "100k workspaces, distinct timestamps", count: 100_000, mode: "distinct", runs: 3 },
  { name: "100k workspaces, mixed timestamps", count: 100_000, mode: "mixed", runs: 3 },
  { name: "100k workspaces, heavy timestamp ties", count: 100_000, mode: "tied", runs: 3 },
  {
    name: "100k workspaces, all null timestamps (tiebreakers)",
    count: 100_000,
    mode: "all-null",
    runs: 3,
  },
];

console.log("=== Sidebar Status Groups Benchmark ===");
for (const scenario of scenarios) {
  const { workspaces, projectNamesByViewKey } = buildDataset(scenario.count, scenario.mode);

  const expected = baselineBuildStatusGroups(workspaces, projectNamesByViewKey, fakeT);
  const actual = buildStatusGroups(workspaces, projectNamesByViewKey, fakeT);
  assert.deepEqual(actual, expected, `Result mismatch for scenario: ${scenario.name}`);

  const baseMs = measureMedian(scenario.runs, () =>
    baselineBuildStatusGroups(workspaces, projectNamesByViewKey, fakeT),
  );
  const optMs = measureMedian(scenario.runs, () =>
    buildStatusGroups(workspaces, projectNamesByViewKey, fakeT),
  );

  console.log(
    `${scenario.name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}
