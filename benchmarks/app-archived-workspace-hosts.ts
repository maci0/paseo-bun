import assert from "node:assert/strict";
import type { ArchivedWorkspacePayload } from "../paseo/packages/protocol/src/messages.ts";
import {
  latestArchiveFirst,
  mergeHostArchives,
  type ArchivedWorkspace,
  type HostArchive,
} from "../paseo/packages/app/src/archived-workspaces/internal/hosts.ts";

/** Exact pre-optimization `latestArchiveFirst` baseline. */
function baselineLatestArchiveFirst(left: ArchivedWorkspace, right: ArchivedWorkspace): number {
  return (
    right.archivedAt.getTime() - left.archivedAt.getTime() || left.key.localeCompare(right.key)
  );
}

/** Exact pre-optimization `fromPayload` baseline. */
function baselineFromPayload(
  serverId: string,
  payload: ArchivedWorkspacePayload,
): ArchivedWorkspace {
  return {
    key: `${serverId}:${payload.workspaceId}`,
    serverId,
    workspaceId: payload.workspaceId,
    name: payload.name,
    projectName: payload.projectName,
    projectKey: payload.projectId,
    branch: payload.branch,
    archivedAt: new Date(payload.archivedAt),
    agents: payload.agents,
  };
}

/** Exact pre-optimization `mergeHostArchives` baseline. */
function baselineMergeHostArchives(input: { hosts: readonly HostArchive[]; limit: number }): {
  workspaces: ArchivedWorkspace[];
  hasMore: boolean;
} {
  const all = input.hosts
    .flatMap((host) =>
      host.workspaces.map((payload) => baselineFromPayload(host.serverId, payload)),
    )
    .sort(baselineLatestArchiveFirst);
  return {
    workspaces: all.slice(0, input.limit),
    hasMore: all.length > input.limit || input.hosts.some((host) => host.hasMore),
  };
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

function buildPayload(hostIdx: number, idx: number, timestampMs: number): ArchivedWorkspacePayload {
  const workspaceId = `ws-${hostIdx}-${String(idx).padStart(5, "0")}`;
  return {
    workspaceId,
    projectId: `prj-${idx % 12}`,
    projectName: `project-${idx % 12}`,
    name: `Workspace ${workspaceId}`,
    branch: idx % 3 === 0 ? `feat/branch-${idx}` : null,
    archivedAt: new Date(timestampMs).toISOString(),
    agents: [],
  };
}

function buildHostsDataset(options: {
  hostCount: number;
  perHost: number;
  mode: "presorted" | "unsorted" | "tied";
  seed: number;
}): HostArchive[] {
  const rand = createMulberry32(options.seed);
  const baseTime = Date.UTC(2026, 10, 1, 12, 0, 0);
  const hosts: HostArchive[] = [];

  for (let h = 0; h < options.hostCount; h++) {
    const workspaces: ArchivedWorkspacePayload[] = [];
    for (let i = 0; i < options.perHost; i++) {
      let ts: number;
      if (options.mode === "tied") {
        // Bucket timestamps into 10 distinct values to heavily exercise key collation.
        ts = baseTime - Math.floor(rand() * 10) * 60_000;
      } else {
        ts = baseTime - Math.floor(rand() * 10_000_000) * 1_000;
      }
      workspaces.push(buildPayload(h, i, ts));
    }

    if (options.mode === "presorted") {
      workspaces.sort((a, b) => Date.parse(b.archivedAt) - Date.parse(a.archivedAt));
    }

    hosts.push({
      serverId: `host-${String(h).padStart(2, "0")}`,
      workspaces,
      hasMore: h === options.hostCount - 1,
    });
  }

  return hosts;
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

interface MergeScenario {
  name: string;
  hostCount: number;
  perHost: number;
  limit: number;
  mode: "presorted" | "unsorted" | "tied";
  seed: number;
  warmupRuns: number;
  runs: number;
}

const scenarios: MergeScenario[] = [
  {
    name: "8 hosts x 2,000 archives (presorted, limit=30)",
    hostCount: 8,
    perHost: 2_000,
    limit: 30,
    mode: "presorted",
    seed: 101,
    warmupRuns: 2,
    runs: 11,
  },
  {
    name: "8 hosts x 2,000 archives (unsorted, limit=30)",
    hostCount: 8,
    perHost: 2_000,
    limit: 30,
    mode: "unsorted",
    seed: 202,
    warmupRuns: 2,
    runs: 11,
  },
  {
    name: "8 hosts x 2,000 archives (tied timestamps, limit=30)",
    hostCount: 8,
    perHost: 2_000,
    limit: 30,
    mode: "tied",
    seed: 303,
    warmupRuns: 2,
    runs: 11,
  },
  {
    name: "8 hosts x 2,000 archives (presorted, limit=1)",
    hostCount: 8,
    perHost: 2_000,
    limit: 1,
    mode: "presorted",
    seed: 404,
    warmupRuns: 2,
    runs: 11,
  },
];

console.log(
  "App archived-workspaces mergeHostArchives / latestArchiveFirst benchmark (baseline vs optimized)\n",
);

for (const scenario of scenarios) {
  const hosts = buildHostsDataset({
    hostCount: scenario.hostCount,
    perHost: scenario.perHost,
    mode: scenario.mode,
    seed: scenario.seed,
  });
  const input = { hosts, limit: scenario.limit };

  // Warmup and equivalence verification.
  let baselineResult = baselineMergeHostArchives(input);
  let optimizedResult = mergeHostArchives(input);
  assert.deepEqual(
    optimizedResult,
    baselineResult,
    `Equivalence mismatch for scenario: ${scenario.name}`,
  );
  for (let i = 1; i < scenario.warmupRuns; i++) {
    baselineResult = baselineMergeHostArchives(input);
    optimizedResult = mergeHostArchives(input);
  }

  const baselineMs = measureMedianMs(scenario.runs, () => baselineMergeHostArchives(input));
  const optimizedMs = measureMedianMs(scenario.runs, () => mergeHostArchives(input));
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);

  console.log(
    `${scenario.name}: baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
  );
}

// Benchmark `latestArchiveFirst` directly on tied timestamps (cached Intl.Collator vs localeCompare).
const tiedHosts = buildHostsDataset({
  hostCount: 4,
  perHost: 1_000,
  mode: "tied",
  seed: 505,
});
const tiedWorkspaces = tiedHosts.flatMap((host) =>
  host.workspaces.map((payload) => baselineFromPayload(host.serverId, payload)),
);

const baselineSorted = [...tiedWorkspaces].sort(baselineLatestArchiveFirst);
const optimizedSorted = [...tiedWorkspaces].sort(latestArchiveFirst);
assert.deepEqual(
  optimizedSorted,
  baselineSorted,
  "Equivalence mismatch for latestArchiveFirst direct sort",
);

const baselineSortMs = measureMedianMs(9, () =>
  [...tiedWorkspaces].sort(baselineLatestArchiveFirst),
);
const optimizedSortMs = measureMedianMs(9, () => [...tiedWorkspaces].sort(latestArchiveFirst));
const sortSpeedup = baselineSortMs / Math.max(optimizedSortMs, 1e-6);

console.log(
  `latestArchiveFirst direct sort (4,000 tied workspaces): baseline=${baselineSortMs.toFixed(2)}ms optimized=${optimizedSortMs.toFixed(2)}ms speedup=${sortSpeedup.toFixed(2)}x`,
);

// Verify invalid / NaN date fallback equivalence.
const invalidHosts: HostArchive[] = [
  {
    serverId: "a",
    workspaces: [
      buildPayload(0, 1, Date.UTC(2026, 10, 1, 10, 0, 0)),
      { ...buildPayload(0, 2, 0), archivedAt: "not-a-date" },
      buildPayload(0, 3, Date.UTC(2026, 10, 1, 12, 0, 0)),
    ],
    hasMore: false,
  },
  {
    serverId: "b",
    workspaces: [
      { ...buildPayload(1, 1, 0), archivedAt: "" },
      buildPayload(1, 2, Date.UTC(2026, 10, 1, 11, 0, 0)),
    ],
    hasMore: false,
  },
];
function normalizeResult(res: { workspaces: ArchivedWorkspace[]; hasMore: boolean }) {
  return {
    hasMore: res.hasMore,
    workspaces: res.workspaces.map((w) => ({
      ...w,
      archivedAt: Number.isNaN(w.archivedAt.getTime()) ? "NaN" : w.archivedAt.getTime(),
    })),
  };
}

for (const limit of [0, 1, 2, 3, 5, 10]) {
  assert.deepEqual(
    normalizeResult(mergeHostArchives({ hosts: invalidHosts, limit })),
    normalizeResult(baselineMergeHostArchives({ hosts: invalidHosts, limit })),
    `Invalid-date equivalence mismatch for limit=${limit}`,
  );
}
console.log("\nAll assert.deepEqual equivalence checks passed.");
