import assert from "node:assert/strict";
import { workspaceLabelKey } from "../paseo/packages/protocol/src/workspace-labels.ts";
import { filterWorkspacesByLabels } from "../paseo/packages/app/src/components/sidebar/sidebar-labels.ts";
import type { SidebarWorkspaceEntry } from "../paseo/packages/app/src/hooks/use-sidebar-workspaces-list.ts";
import {
  SIDEBAR_UNLABELLED_LABEL_KEY,
  type SidebarLabelFilter,
} from "../paseo/packages/app/src/stores/sidebar-view-store.ts";

/** Exact pre-optimization implementation from sidebar-labels.ts. */
function baselineFilterWorkspacesByLabels(
  input: { workspaces: readonly SidebarWorkspaceEntry[] } & SidebarLabelFilter,
): SidebarWorkspaceEntry[] {
  const { workspaces, labels } = input;
  if (labels.length === 0) return [...workspaces];
  return workspaces.filter((workspace) => {
    const keys = new Set((workspace.labels ?? []).map(workspaceLabelKey).filter(Boolean));
    const matches = (key: string) =>
      key === SIDEBAR_UNLABELLED_LABEL_KEY ? keys.size === 0 : keys.has(key);
    return labels.some(matches);
  });
}

const LABEL_POOL = [
  "Backend",
  "Frontend",
  "Urgent",
  "Needs   Review",
  "Bug",
  "Feature",
  "Infra",
  "Docs",
  "Refactor",
  "Security",
  "Mobile",
  "Performance",
  "Design",
  "QA",
  "Release",
  "Ops",
  "  Tech   Debt  ",
  "Analytics",
  "Billing",
  "Auth",
];

function buildWorkspaces(count: number): SidebarWorkspaceEntry[] {
  const workspaces: SidebarWorkspaceEntry[] = [];
  for (let i = 0; i < count; i++) {
    let labels: string[];
    const mod = i % 11;
    if (mod === 0) {
      labels = [];
    } else if (mod === 1) {
      labels = ["   ", "\t"];
    } else if (mod < 5) {
      labels = [LABEL_POOL[i % LABEL_POOL.length]];
    } else if (mod < 8) {
      labels = [LABEL_POOL[i % LABEL_POOL.length], LABEL_POOL[(i * 7 + 3) % LABEL_POOL.length]];
    } else {
      labels = [
        LABEL_POOL[i % LABEL_POOL.length],
        LABEL_POOL[(i * 7 + 3) % LABEL_POOL.length],
        LABEL_POOL[(i * 13 + 5) % LABEL_POOL.length],
      ];
    }
    workspaces.push({
      workspaceKey: `host:ws-${i}`,
      serverId: "host",
      workspaceId: `ws-${i}`,
      projectViewKey: "project",
      projectName: "Project",
      projectRootPath: "/repo",
      workspaceDirectory: `/repo/ws-${i}`,
      workspaceDirectoryLabel: `ws-${i}`,
      projectKind: "git",
      workspaceKind: "worktree",
      name: `ws-${i}`,
      title: null,
      pinnedAt: null,
      labels,
      currentBranch: "main",
      statusBucket: "done",
      statusEnteredAt: null,
      archivingAt: null,
      diffStat: null,
      prHint: null,
      archiveHasUncommittedChanges: null,
      archiveUnpushedCommitCount: null,
      scripts: [],
      hasRunningScripts: false,
    });
  }
  return workspaces;
}

function measureMedian(runs: number, fn: () => unknown): number {
  // Warmup
  fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)];
}

function formatSpeedup(baseMs: number, optMs: number): string {
  const ratio = baseMs / Math.max(optMs, 1e-6);
  return `${ratio.toFixed(2)}x`;
}

interface Scenario {
  name: string;
  count: number;
  labels: string[];
  runs: number;
}

const scenarios: Scenario[] = [
  {
    name: "100k workspaces, 1 label (single-label fast path)",
    count: 100_000,
    labels: ["backend"],
    runs: 5,
  },
  {
    name: "100k workspaces, Unlabelled only",
    count: 100_000,
    labels: [SIDEBAR_UNLABELLED_LABEL_KEY],
    runs: 5,
  },
  {
    name: "100k workspaces, 10 selected labels (incl. Unlabelled)",
    count: 100_000,
    labels: [
      SIDEBAR_UNLABELLED_LABEL_KEY,
      "backend",
      "frontend",
      "urgent",
      "needs review",
      "bug",
      "infra",
      "docs",
      "security",
      "tech debt",
    ],
    runs: 5,
  },
  {
    name: "1M workspaces, 1 label",
    count: 1_000_000,
    labels: ["urgent"],
    runs: 3,
  },
  {
    name: "1M workspaces, Unlabelled only",
    count: 1_000_000,
    labels: [SIDEBAR_UNLABELLED_LABEL_KEY],
    runs: 3,
  },
  {
    name: "1M workspaces, 10 selected labels",
    count: 1_000_000,
    labels: [
      "backend",
      "frontend",
      "urgent",
      "needs review",
      "bug",
      "feature",
      "infra",
      "docs",
      "security",
      "auth",
    ],
    runs: 3,
  },
];

const cacheByCount = new Map<number, SidebarWorkspaceEntry[]>();

console.log("=== Sidebar Label Filter Benchmark ===");
for (const scenario of scenarios) {
  let workspaces = cacheByCount.get(scenario.count);
  if (!workspaces) {
    workspaces = buildWorkspaces(scenario.count);
    cacheByCount.set(scenario.count, workspaces);
  }

  const expected = baselineFilterWorkspacesByLabels({ workspaces, labels: scenario.labels });
  const actual = filterWorkspacesByLabels({ workspaces, labels: scenario.labels });
  assert.deepEqual(actual, expected, `Result mismatch for scenario: ${scenario.name}`);

  const baseMs = measureMedian(scenario.runs, () =>
    baselineFilterWorkspacesByLabels({ workspaces, labels: scenario.labels }),
  );
  const optMs = measureMedian(scenario.runs, () =>
    filterWorkspacesByLabels({ workspaces, labels: scenario.labels }),
  );

  console.log(
    `${scenario.name} (matched ${actual.length}): baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}
