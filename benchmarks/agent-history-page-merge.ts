import assert from "node:assert/strict";
import type { AggregatedAgent } from "../paseo/packages/app/src/hooks/use-aggregated-agents.ts";

// `use-agent-history.ts` imports React/runtime/store modules used only by the
// hook wrapper (which pull in platform-suffixed / React Native modules). Stub
// them so Bun can execute the pure `mergeAgentHistoryPages` export directly.
Bun.plugin({
  name: "stub-agent-history-hook-deps",
  setup(build) {
    build.onLoad({ filter: /\/packages\/app\/src\/stores\/session-store\.ts$/ }, () => ({
      contents: "export const useSessionStore = () => ({});",
      loader: "js",
    }));
    build.onLoad({ filter: /\/packages\/app\/src\/runtime\/host-runtime\.ts$/ }, () => ({
      contents:
        "export const getHostRuntimeStore = () => ({}); export const useHostRuntimeConnectionStatuses = () => new Map(); export const useHosts = () => [];",
      loader: "js",
    }));
    build.onLoad({ filter: /\/packages\/app\/src\/utils\/agent-snapshots\.ts$/ }, () => ({
      contents: "export const normalizeAgentSnapshot = (agent) => agent;",
      loader: "js",
    }));
    build.onLoad({ filter: /\/packages\/app\/src\/utils\/project-placement\.ts$/ }, () => ({
      contents: "export const resolveProjectPlacement = () => undefined;",
      loader: "js",
    }));
  },
});

const { mergeAgentHistoryPages } =
  await import("../paseo/packages/app/src/hooks/use-agent-history.ts");

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline from use-agent-history.ts
// ---------------------------------------------------------------------------

function baselineCompareLatestActivity(a: AggregatedAgent, b: AggregatedAgent): number {
  const left = a.lastActivityAt.getTime();
  const right = b.lastActivityAt.getTime();
  return (Number.isNaN(right) ? -Infinity : right) - (Number.isNaN(left) ? -Infinity : left);
}

function baselineRelabelAgent(
  agent: AggregatedAgent,
  serverLabels: ReadonlyMap<string, string>,
): AggregatedAgent {
  const serverLabel = serverLabels.get(agent.serverId) ?? agent.serverLabel;
  return agent.serverLabel === serverLabel ? agent : { ...agent, serverLabel };
}

function baselineMergeAgentHistoryPages(
  pages: readonly { agents: AggregatedAgent[] }[],
  serverLabelById: ReadonlyMap<string, string>,
): AggregatedAgent[] {
  const rows = pages.flatMap((page) =>
    page.agents.map((agent) => baselineRelabelAgent(agent, serverLabelById)),
  );
  return pages.length > 1 ? rows.sort(baselineCompareLatestActivity) : rows;
}

// ---------------------------------------------------------------------------
// Synthetic workload builders
// ---------------------------------------------------------------------------

function makeAgent(
  id: string,
  serverId: string,
  serverLabel: string,
  lastActivityMs: number,
): AggregatedAgent {
  const date = new Date(lastActivityMs);
  return {
    id,
    serverId,
    serverLabel,
    title: id,
    status: "closed",
    turn: { phase: "idle", cancellationRequestId: null },
    lastActivityAt: date,
    cwd: `/repo/${serverId}`,
    provider: "codex",
    pendingPermissionCount: 0,
    requiresAttention: false,
    attentionReason: null,
    attentionTimestamp: null,
    archivedAt: null,
    createdAt: date,
    labels: {},
  };
}

function buildNonOverlappingPages(
  pageCount: number,
  pageSize: number,
  hostCount: number,
): { agents: AggregatedAgent[] }[] {
  const baseMs = 1_750_000_000_000;
  const pages: { agents: AggregatedAgent[] }[] = [];
  let cursorMs = baseMs;

  for (let p = 0; p < pageCount; p += 1) {
    const agents: AggregatedAgent[] = [];
    agents.length = pageSize;
    for (let i = 0; i < pageSize; i += 1) {
      const hostIdx = (p + i) % hostCount;
      agents[i] = makeAgent(`no-p${p}-r${i}`, `host-${hostIdx}`, `Host ${hostIdx}`, cursorMs);
      // Mostly descending with occasional ties
      cursorMs -= i % 7 === 0 ? 0 : 1_000;
    }
    pages.push({ agents });
  }
  return pages;
}

function buildInterleavedPages(
  pageCount: number,
  pageSize: number,
  hostCount: number,
): { agents: AggregatedAgent[] }[] {
  const baseMs = 1_750_000_000_000;
  const pages: { agents: AggregatedAgent[] }[] = [];

  for (let p = 0; p < pageCount; p += 1) {
    const agents: AggregatedAgent[] = [];
    agents.length = pageSize;
    // Overlapping windows across hosts/pages with frequent ties.
    const hostIdx = p % hostCount;
    const windowOffset = Math.floor(p / hostCount) * pageSize * 400 + hostIdx * 1_500;
    let cursorMs = baseMs - windowOffset;
    for (let i = 0; i < pageSize; i += 1) {
      agents[i] = makeAgent(`ov-p${p}-r${i}`, `host-${hostIdx}`, `Host ${hostIdx}`, cursorMs);
      cursorMs -= i % 5 === 0 ? 0 : 1_000 + ((p + i) % 3) * 500;
    }
    pages.push({ agents });
  }
  return pages;
}

// ---------------------------------------------------------------------------
// Runner & verification
// ---------------------------------------------------------------------------

function measureMedianMs(
  fn: () => AggregatedAgent[],
  iterations: number,
): {
  medianMs: number;
  lastResult: AggregatedAgent[];
} {
  Bun.gc(true);
  const samples: number[] = [];
  let lastResult: AggregatedAgent[] = [];
  for (let i = 0; i < iterations; i += 1) {
    const start = performance.now();
    lastResult = fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return { medianMs: samples[Math.floor(samples.length / 2)]!, lastResult };
}

function formatRatio(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "inf";
  return `${(beforeMs / afterMs).toFixed(2)}x`;
}

// Steady-state map matching fetched host labels (common pagination/render path).
const steadyLabels = new Map<string, string>([
  ["host-0", "Host 0"],
  ["host-1", "Host 1"],
  ["host-2", "Host 2"],
  ["host-3", "Host 3"],
]);

// Renamed-host map (50% of rows require cloning with updated serverLabel).
const renamedLabels = new Map<string, string>([
  ["host-0", "Host 0"],
  ["host-1", "MacBook Pro"],
  ["host-2", "Host 2"],
  ["host-3", "Linux Workstation"],
]);

// Warm up JIT
{
  const warmNonOverlap = buildNonOverlappingPages(10, 200, 4);
  const warmOverlap = buildInterleavedPages(10, 200, 4);
  for (let i = 0; i < 5; i += 1) {
    for (const labels of [steadyLabels, renamedLabels]) {
      const b1 = baselineMergeAgentHistoryPages(warmNonOverlap, labels);
      const o1 = mergeAgentHistoryPages(warmNonOverlap, labels);
      assert.deepEqual(o1, b1);

      const b2 = baselineMergeAgentHistoryPages(warmOverlap, labels);
      const o2 = mergeAgentHistoryPages(warmOverlap, labels);
      assert.deepEqual(o2, b2);
    }
  }
}

interface Scenario {
  label: string;
  pageCount: number;
  pageSize: number;
  hostCount: number;
  mode: "non-overlapping" | "interleaved";
  labels: ReadonlyMap<string, string>;
  iterations: number;
}

const scenarios: readonly Scenario[] = [
  {
    label: "10k rows (20 pages x 500, non-overlapping, steady labels)",
    pageCount: 20,
    pageSize: 500,
    hostCount: 4,
    mode: "non-overlapping",
    labels: steadyLabels,
    iterations: 25,
  },
  {
    label: "100k rows (100 pages x 1,000, non-overlapping, steady labels)",
    pageCount: 100,
    pageSize: 1_000,
    hostCount: 4,
    mode: "non-overlapping",
    labels: steadyLabels,
    iterations: 15,
  },
  {
    label: "10k rows (4 pages x 2,500, interleaved K<=4 linear, steady labels)",
    pageCount: 4,
    pageSize: 2_500,
    hostCount: 4,
    mode: "interleaved",
    labels: steadyLabels,
    iterations: 25,
  },
  {
    label: "10k rows (20 pages x 500, interleaved K>4 loser tree, steady labels)",
    pageCount: 20,
    pageSize: 500,
    hostCount: 4,
    mode: "interleaved",
    labels: steadyLabels,
    iterations: 25,
  },
  {
    label: "50k rows (50 pages x 1,000, interleaved K>4 loser tree, steady labels)",
    pageCount: 50,
    pageSize: 1_000,
    hostCount: 4,
    mode: "interleaved",
    labels: steadyLabels,
    iterations: 15,
  },
  {
    label: "100k rows (100 pages x 1,000, interleaved K>4 loser tree, steady labels)",
    pageCount: 100,
    pageSize: 1_000,
    hostCount: 4,
    mode: "interleaved",
    labels: steadyLabels,
    iterations: 15,
  },
  {
    label: "50k rows (50 pages x 1,000, interleaved K>4 loser tree, 50% renamed labels)",
    pageCount: 50,
    pageSize: 1_000,
    hostCount: 4,
    mode: "interleaved",
    labels: renamedLabels,
    iterations: 15,
  },
];

for (const scenario of scenarios) {
  const pages =
    scenario.mode === "non-overlapping"
      ? buildNonOverlappingPages(scenario.pageCount, scenario.pageSize, scenario.hostCount)
      : buildInterleavedPages(scenario.pageCount, scenario.pageSize, scenario.hostCount);

  const baseline = measureMedianMs(
    () => baselineMergeAgentHistoryPages(pages, scenario.labels),
    scenario.iterations,
  );
  const optimized = measureMedianMs(
    () => mergeAgentHistoryPages(pages, scenario.labels),
    scenario.iterations,
  );

  assert.deepEqual(optimized.lastResult, baseline.lastResult);

  console.log(`\n=== ${scenario.label} ===`);
  console.log(
    `baseline ${baseline.medianMs.toFixed(2)} ms | optimized ${optimized.medianMs.toFixed(2)} ms | speedup ${formatRatio(baseline.medianMs, optimized.medianMs)}`,
  );
}
