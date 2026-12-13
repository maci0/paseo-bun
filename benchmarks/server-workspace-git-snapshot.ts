import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  sameWorkspaceGitRuntimeSnapshot,
  type WorkspaceGitRuntimeSnapshot,
} from "../paseo/packages/server/src/server/workspace-git-service.ts";

const WORKFLOWS = ["CI / Tests", "CI / Lint", "CI / Build"] as const;

function buildSnapshot(checkCount: number, variant = 0): WorkspaceGitRuntimeSnapshot {
  const checks = Array.from({ length: checkCount }, (_, i) => {
    let status: "pending" | "success" | "failure" | "cancelled" | "skipped" = "success";
    if (i === checkCount - 1 && variant % 2 === 1) {
      status = "pending";
    } else if (i % 10 === 0) {
      status = "skipped";
    }
    return {
      name: `ci/check-${i + 1}`,
      status,
      url: `https://github.com/org/repo/actions/runs/900000/job/${10000 + i}`,
      workflow: WORKFLOWS[i % 3]!,
      duration: `${1 + (i % 5)}m ${10 + (i % 50)}s`,
      checkRunId: 500000 + i,
      workflowRunId: 900000 + (i % 3),
      traits: i % 4 === 0 ? ["required", "linux"] : ["linux"],
    };
  });

  return {
    cwd: "/workspace/org/repo",
    git: {
      isGit: true,
      repoRoot: "/workspace/org/repo",
      mainRepoRoot: "/workspace/org/repo",
      currentBranch: "feat/workspace-git-snapshot-dedup",
      headSha: "7a1f3e2c4b9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f",
      remoteUrl: "git@github.com:org/repo.git",
      isPaseoOwnedWorktree: false,
      isDirty: variant % 5 === 2,
      baseRef: "origin/main",
      baseRefExact: "refs/remotes/origin/main",
      comparisonBaseRef: "origin/main",
      defaultBaseRef: "origin/main",
      baseRefBranch: {
        remote: "origin",
        branch: "main",
        isCurrent: false,
      },
      aheadBehind: { ahead: 4 + (variant % 3), behind: 0 },
      upstreamRef: "origin/feat/workspace-git-snapshot-dedup",
      aheadOfOrigin: variant % 3,
      behindOfOrigin: 0,
      upstreamState: "tracked",
      hasRemote: true,
      pullRemote: "origin",
      pushRemote: "origin",
      firstPushRemote: "origin",
      diffStat: { additions: 128 + variant, deletions: 19 },
    },
    forge: {
      featuresEnabled: true,
      authState: "authenticated",
      forge: "github",
      pullRequest: {
        number: 4217,
        repoOwner: "org",
        repoName: "repo",
        projectPath: "org/repo",
        url: "https://github.com/org/repo/pull/4217",
        title: "Optimize workspace git snapshot deduplication",
        state: "OPEN",
        baseRefName: "main",
        headRefName: "feat/workspace-git-snapshot-dedup",
        headSha: "7a1f3e2c4b9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f",
        isMerged: false,
        isDraft: false,
        mergeable: "MERGEABLE",
        checks,
        checksStatus: variant % 2 === 1 ? "pending" : "success",
        reviewDecision: "approved",
        forgeSpecific: {
          forge: "github",
          mergeStateStatus: "CLEAN",
          autoMergeRequest: {
            enabledAt: "2026-12-01T10:00:00Z",
            mergeMethod: "SQUASH",
            enabledBy: "alice",
          },
          isInMergeQueue: false,
          labels: ["performance", "server"],
        },
      },
      error: null,
    },
    forgeWeb: {
      host: "github.com",
      referenceRepository: "org/repo",
    },
  };
}

interface RememberResult {
  emittedIndices: number[];
  revisionCount: number;
}

function runBaselineRememberSnapshots(
  snapshots: readonly WorkspaceGitRuntimeSnapshot[],
): RememberResult {
  let latestFingerprint: string | null = null;
  const emittedIndices: number[] = [];
  let revisionCount = 0;

  for (let i = 0; i < snapshots.length; i++) {
    const snapshot = snapshots[i]!;
    const fingerprint = JSON.stringify(snapshot);
    if (latestFingerprint === fingerprint) {
      continue;
    }
    latestFingerprint = fingerprint;
    revisionCount += 1;
    emittedIndices.push(i);
  }

  return { emittedIndices, revisionCount };
}

function runOptimizedRememberSnapshots(
  snapshots: readonly WorkspaceGitRuntimeSnapshot[],
): RememberResult {
  let lastEmittedSnapshot: WorkspaceGitRuntimeSnapshot | null = null;
  const emittedIndices: number[] = [];
  let revisionCount = 0;

  for (let i = 0; i < snapshots.length; i++) {
    const snapshot = snapshots[i]!;
    if (
      lastEmittedSnapshot !== null &&
      sameWorkspaceGitRuntimeSnapshot(lastEmittedSnapshot, snapshot)
    ) {
      continue;
    }
    lastEmittedSnapshot = snapshot;
    revisionCount += 1;
    emittedIndices.push(i);
  }

  return { emittedIndices, revisionCount };
}

function benchSync(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i++) {
    fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

const CALLS = 10_000;
const CHECK_COUNTS = [20, 50, 100] as const;

console.log(
  `Server WorkspaceGitService rememberSnapshot Benchmark (${CALLS.toLocaleString()} calls, median ms)`,
);
console.log("=".repeat(96));

for (const checkCount of CHECK_COUNTS) {
  // Build a pool of distinct deep-cloned snapshots to avoid reference-equality short-circuiting
  // in the deep-clone poll scenario, while keeping fixture memory modest.
  const unchangedPair = [buildSnapshot(checkCount, 0), buildSnapshot(checkCount, 0)] as const;
  const unchangedSnapshots: WorkspaceGitRuntimeSnapshot[] = [];
  for (let i = 0; i < CALLS; i++) {
    unchangedSnapshots.push(unchangedPair[i & 1]!);
  }

  // Mixed scenario: 90% unchanged deep-clones, 10% mutated snapshots
  const mutatedPool = Array.from({ length: 10 }, (_, k) => buildSnapshot(checkCount, k + 1));
  const mixedSnapshots: WorkspaceGitRuntimeSnapshot[] = [];
  for (let i = 0; i < CALLS; i++) {
    if (i % 10 === 9) {
      mixedSnapshots.push(mutatedPool[Math.floor(i / 10) % mutatedPool.length]!);
    } else {
      mixedSnapshots.push(unchangedPair[i & 1]!);
    }
  }

  // Git-only poll scenario: git object freshly constructed each tick, forge/forgeWeb shared
  const base = buildSnapshot(checkCount, 0);
  const sharedForgePair: WorkspaceGitRuntimeSnapshot[] = [
    {
      ...base,
      git: {
        ...base.git,
        baseRefBranch: { ...base.git.baseRefBranch! },
        aheadBehind: { ...base.git.aheadBehind! },
        diffStat: { ...base.git.diffStat! },
      },
    },
    {
      ...base,
      git: {
        ...base.git,
        baseRefBranch: { ...base.git.baseRefBranch! },
        aheadBehind: { ...base.git.aheadBehind! },
        diffStat: { ...base.git.diffStat! },
      },
    },
  ];
  const sharedForgeSnapshots: WorkspaceGitRuntimeSnapshot[] = [];
  for (let i = 0; i < CALLS; i++) {
    sharedForgeSnapshots.push(sharedForgePair[i & 1]!);
  }

  const scenarios: Array<[string, WorkspaceGitRuntimeSnapshot[]]> = [
    [`unchanged deep-clone (${checkCount} checks)`, unchangedSnapshots],
    [`mixed 10% changed (${checkCount} checks)`, mixedSnapshots],
    [`git-only shared forge (${checkCount} checks)`, sharedForgeSnapshots],
  ];

  for (const [label, snapshots] of scenarios) {
    const baseResult = runBaselineRememberSnapshots(snapshots);
    const optResult = runOptimizedRememberSnapshots(snapshots);
    assert.deepEqual(optResult, baseResult, `Result mismatch for ${label}`);

    const baseMs = benchSync(() => runBaselineRememberSnapshots(snapshots), 1, 5);
    const optMs = benchSync(() => runOptimizedRememberSnapshots(snapshots), 2, 7);
    const speedup = baseMs / optMs;

    console.log(
      `${label.padEnd(40)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
        .toFixed(2)
        .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
    );
  }
}
