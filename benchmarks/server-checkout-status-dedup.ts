import assert from "node:assert/strict";
import {
  buildCheckoutPrStatusPayloadFromSnapshot,
  buildCheckoutStatusPayloadFromSnapshot,
} from "../paseo/packages/server/src/server/checkout/status-projection";
import { CheckoutSession } from "../paseo/packages/server/src/server/session/checkout/checkout-session";
import type { SessionOutboundMessage } from "../paseo/packages/server/src/server/messages";
import type { WorkspaceGitRuntimeSnapshot } from "../paseo/packages/server/src/server/workspace-git-service";

function createSnapshot(
  cwd: string,
  version: number,
  options?: { isDirty?: boolean; ahead?: number; checkStatus?: "success" | "pending" | "failure" },
): WorkspaceGitRuntimeSnapshot {
  const checkStatus = options?.checkStatus ?? "success";
  return {
    cwd,
    git: {
      isGit: true,
      repoRoot: cwd,
      mainRepoRoot: "/work/main-repo",
      currentBranch: `feat/workspace-${version}`,
      headSha: `abcdef0123456789abcdef0123456789abcdef${String(version % 100).padStart(2, "0")}`,
      remoteUrl: "https://github.com/acme/paseo.git",
      isPaseoOwnedWorktree: true,
      isDirty: options?.isDirty ?? false,
      baseRef: "origin/main",
      baseRefExact: "refs/remotes/origin/main",
      comparisonBaseRef: "refs/remotes/origin/main",
      defaultBaseRef: "refs/remotes/origin/main",
      baseRefBranch: { branch: "main", remote: "origin", isCurrent: false },
      aheadBehind: { ahead: options?.ahead ?? 2, behind: 1 },
      upstreamRef: `refs/remotes/origin/feat/workspace-${version}`,
      aheadOfOrigin: options?.ahead ?? 2,
      behindOfOrigin: 0,
      upstreamState: "tracked",
      hasRemote: true,
      pullRemote: "origin",
      pushRemote: "origin",
      firstPushRemote: "origin",
      diffStat: { additions: 42, deletions: 11 },
    },
    forge: {
      featuresEnabled: true,
      authState: "authenticated",
      forge: "github",
      pullRequest: {
        number: 100 + version,
        repoOwner: "acme",
        repoName: "paseo",
        projectPath: "acme/paseo",
        url: `https://github.com/acme/paseo/pull/${100 + version}`,
        title: `Feature worktree #${version}`,
        state: "OPEN",
        baseRefName: "main",
        headRefName: `feat/workspace-${version}`,
        headSha: `abcdef0123456789abcdef0123456789abcdef${String(version % 100).padStart(2, "0")}`,
        isMerged: false,
        isDraft: false,
        mergeable: "MERGEABLE",
        checks: [
          {
            name: "typecheck",
            status: "success",
            url: "https://github.com/acme/paseo/runs/1001",
            workflow: "CI",
            duration: "45s",
            checkRunId: 1001,
            workflowRunId: 5001,
            traits: ["required"],
          },
          {
            name: "unit-tests",
            status: checkStatus,
            url: "https://github.com/acme/paseo/runs/1002",
            workflow: "CI",
            duration: "1m 18s",
            checkRunId: 1002,
            workflowRunId: 5001,
            traits: ["required"],
          },
          {
            name: "lint",
            status: "success",
            url: "https://github.com/acme/paseo/runs/1003",
            workflow: "CI",
            duration: "22s",
            checkRunId: 1003,
            workflowRunId: 5001,
          },
        ],
        checksStatus: checkStatus === "success" ? "success" : checkStatus,
        reviewDecision: "approved",
        forgeSpecific: {
          forge: "github",
          mergeStateStatus: "CLEAN",
          autoMergeRequest: {
            enabledAt: "2026-01-01T00:00:00Z",
            mergeMethod: "SQUASH",
            enabledBy: "alice",
          },
          viewerCanEnableAutoMerge: true,
          viewerCanDisableAutoMerge: false,
          viewerCanMergeAsAdmin: true,
          viewerCanUpdateBranch: false,
          repository: {
            autoMergeAllowed: true,
            mergeCommitAllowed: false,
            squashMergeAllowed: true,
            rebaseMergeAllowed: false,
            viewerDefaultMergeMethod: "SQUASH",
          },
          isMergeQueueEnabled: false,
          isInMergeQueue: false,
        },
      },
      error: null,
    },
    forgeWeb: { host: "github.com", referenceRepository: "acme/paseo" },
  };
}

class BaselineStatusEmitter {
  private readonly statusUpdateFingerprints = new Map<string, string>();

  constructor(private readonly onEmit: (msg: SessionOutboundMessage) => void) {}

  emitStatusUpdate(
    cwd: string,
    snapshot: WorkspaceGitRuntimeSnapshot,
    options?: { force: boolean },
  ): void {
    const requestId = `subscription:${cwd}`;
    const payload = {
      ...buildCheckoutStatusPayloadFromSnapshot({ cwd, requestId, snapshot }),
      prStatus: buildCheckoutPrStatusPayloadFromSnapshot({ cwd, requestId, snapshot }),
    };
    const fingerprint = JSON.stringify(payload);
    if (!options?.force && this.statusUpdateFingerprints.get(cwd) === fingerprint) return;
    this.statusUpdateFingerprints.set(cwd, fingerprint);
    this.onEmit({ type: "checkout_status_update", payload });
  }
}

function createOptimizedSession(onEmit: (msg: SessionOutboundMessage) => void): CheckoutSession {
  return new CheckoutSession({
    host: {
      emit: onEmit,
      emitWorkspaceUpdateForCwd: async () => {},
      handleWorkspaceGitBranchSnapshot: () => {},
      renameCurrentBranch: async (_cwd, branch) => ({
        previousBranch: null,
        currentBranch: branch,
      }),
    },
    gitMutation: {
      checkoutExistingBranch: async () => ({ source: "local" }),
      notifyGitMutation: async () => {},
    },
    workspaceGitService: {} as never,
    github: {} as never,
    checkoutDiffManager: {} as never,
    gitMetadataGenerator: {} as never,
    paseoHome: "/tmp/paseo",
    worktreesRoot: undefined,
    logger: { warn: () => {}, info: () => {}, debug: () => {}, error: () => {} } as never,
  });
}

function formatSpeedup(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "∞x";
  return `${(beforeMs / afterMs).toFixed(2)}x`;
}

function measureMedian(rounds: number, fn: () => number): number {
  fn(); // warmup
  const samples: number[] = [];
  for (let i = 0; i < rounds; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

// ---------------------------------------------------------------------------
// Prebuild reusable snapshots so benchmarks measure emitStatusUpdate, not fixtures
// ---------------------------------------------------------------------------
const NUM_CWDS = 10;
const cwds = Array.from({ length: NUM_CWDS }, (_, i) => `/work/repo-${i}`);
const primarySnapshots = cwds.map((cwd, i) => createSnapshot(cwd, i));
const equalClonePool = cwds.map((cwd, i) => [createSnapshot(cwd, i), createSnapshot(cwd, i)]);
const mutatedPool = cwds.map((cwd, i) => [
  createSnapshot(cwd, i, { isDirty: false, ahead: 2, checkStatus: "success" }),
  createSnapshot(cwd, i, { isDirty: true, ahead: 2, checkStatus: "pending" }),
  createSnapshot(cwd, i, { isDirty: true, ahead: 3, checkStatus: "failure" }),
  createSnapshot(cwd, i, { isDirty: false, ahead: 3, checkStatus: "success" }),
]);

// ---------------------------------------------------------------------------
// Exact emitted frame verification (assert.deepEqual)
// ---------------------------------------------------------------------------
{
  const baselineFrames: SessionOutboundMessage[] = [];
  const optimizedFrames: SessionOutboundMessage[] = [];
  const baseline = new BaselineStatusEmitter((msg) => baselineFrames.push(msg));
  const optimized = createOptimizedSession((msg) => optimizedFrames.push(msg));

  for (let i = 0; i < 500; i++) {
    const idx = i % NUM_CWDS;
    const cwd = cwds[idx]!;
    let snapshot: WorkspaceGitRuntimeSnapshot;
    let options: { force: boolean } | undefined;
    if (i % 20 === 0) {
      snapshot = mutatedPool[idx]![(i / 20) % mutatedPool[idx]!.length]!;
    } else if (i % 2 === 0) {
      snapshot = equalClonePool[idx]![i & 1]!;
    } else {
      snapshot = primarySnapshots[idx]!;
    }
    if (i % 97 === 0) {
      options = { force: true };
    }
    baseline.emitStatusUpdate(cwd, snapshot, options);
    optimized.emitStatusUpdate(cwd, snapshot, options);
  }

  assert.deepEqual(optimizedFrames, baselineFrames, "emitted frames must match baseline exactly");
  console.log(`Verified exact emitted frames (${optimizedFrames.length} emitted over 500 calls).`);
}

// ---------------------------------------------------------------------------
// 1. Identical snapshot references (250,000 calls)
// ---------------------------------------------------------------------------
console.log("\n=== emitStatusUpdate: identical snapshot references ===");
{
  const total = 250_000;
  const baseMs = measureMedian(5, () => {
    let emitted = 0;
    const baseline = new BaselineStatusEmitter(() => {
      emitted++;
    });
    for (let i = 0; i < total; i++) {
      const idx = i % NUM_CWDS;
      baseline.emitStatusUpdate(cwds[idx]!, primarySnapshots[idx]!);
    }
    return emitted;
  });

  const optMs = measureMedian(5, () => {
    let emitted = 0;
    const optimized = createOptimizedSession(() => {
      emitted++;
    });
    for (let i = 0; i < total; i++) {
      const idx = i % NUM_CWDS;
      optimized.emitStatusUpdate(cwds[idx]!, primarySnapshots[idx]!);
    }
    return emitted;
  });

  console.log(
    `${total.toLocaleString()} calls (10 cwds, same ref): baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}

// ---------------------------------------------------------------------------
// 2. Structurally equal new snapshot objects (100,000 calls)
// ---------------------------------------------------------------------------
console.log("\n=== emitStatusUpdate: structurally equal new snapshot objects ===");
{
  const total = 100_000;
  const baseMs = measureMedian(5, () => {
    let emitted = 0;
    const baseline = new BaselineStatusEmitter(() => {
      emitted++;
    });
    for (let i = 0; i < total; i++) {
      const idx = i % NUM_CWDS;
      const alt = Math.floor(i / NUM_CWDS) & 1;
      baseline.emitStatusUpdate(cwds[idx]!, equalClonePool[idx]![alt]!);
    }
    return emitted;
  });

  const optMs = measureMedian(5, () => {
    let emitted = 0;
    const optimized = createOptimizedSession(() => {
      emitted++;
    });
    for (let i = 0; i < total; i++) {
      const idx = i % NUM_CWDS;
      const alt = Math.floor(i / NUM_CWDS) & 1;
      optimized.emitStatusUpdate(cwds[idx]!, equalClonePool[idx]![alt]!);
    }
    return emitted;
  });

  console.log(
    `${total.toLocaleString()} calls (alternating equal clones): baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}

// ---------------------------------------------------------------------------
// 3. Periodic mutations (100,000 calls: 5% mutations, 45% equal clones, 50% same ref)
// ---------------------------------------------------------------------------
console.log(
  "\n=== emitStatusUpdate: periodic mutations (5% change / 45% clone / 50% same ref) ===",
);
{
  const total = 100_000;
  // Pre-generate mutated clone variants outside timed loop so fixture allocation isn't timed
  const mutatedClones = cwds.map((cwd, i) => [
    createSnapshot(cwd, i, { isDirty: false, ahead: 2, checkStatus: "success" }),
    createSnapshot(cwd, i, { isDirty: true, ahead: 2, checkStatus: "pending" }),
    createSnapshot(cwd, i, { isDirty: true, ahead: 3, checkStatus: "failure" }),
    createSnapshot(cwd, i, { isDirty: false, ahead: 3, checkStatus: "success" }),
  ]);

  const runWorkloadPrebuilt = (
    emit: (cwd: string, snapshot: WorkspaceGitRuntimeSnapshot) => void,
  ) => {
    for (let i = 0; i < total; i++) {
      const idx = i % NUM_CWDS;
      const step = Math.floor(i / NUM_CWDS);
      const variantIdx = Math.floor(step / 20) % 4;
      const bucket = step % 20;
      if (bucket === 0 || bucket % 2 === 1) {
        emit(cwds[idx]!, mutatedPool[idx]![variantIdx]!);
      } else {
        emit(cwds[idx]!, mutatedClones[idx]![variantIdx]!);
      }
    }
  };

  // Verify exact equivalence on this workload too
  const baseCheck: SessionOutboundMessage[] = [];
  const optCheck: SessionOutboundMessage[] = [];
  const baseVerify = new BaselineStatusEmitter((m) => baseCheck.push(m));
  const optVerify = createOptimizedSession((m) => optCheck.push(m));
  for (let i = 0; i < 2_000; i++) {
    const idx = i % NUM_CWDS;
    const step = Math.floor(i / NUM_CWDS);
    const variantIdx = Math.floor(step / 20) % 4;
    const bucket = step % 20;
    const snap =
      bucket === 0 || bucket % 2 === 1
        ? mutatedPool[idx]![variantIdx]!
        : mutatedClones[idx]![variantIdx]!;
    baseVerify.emitStatusUpdate(cwds[idx]!, snap);
    optVerify.emitStatusUpdate(cwds[idx]!, snap);
  }
  assert.deepEqual(optCheck, baseCheck, "periodic mutation workload frames must match baseline");

  const baseMs = measureMedian(5, () => {
    let emitted = 0;
    const baseline = new BaselineStatusEmitter(() => {
      emitted++;
    });
    runWorkloadPrebuilt((cwd, snap) => baseline.emitStatusUpdate(cwd, snap));
    return emitted;
  });

  const optMs = measureMedian(5, () => {
    let emitted = 0;
    const optimized = createOptimizedSession(() => {
      emitted++;
    });
    runWorkloadPrebuilt((cwd, snap) => optimized.emitStatusUpdate(cwd, snap));
    return emitted;
  });

  console.log(
    `${total.toLocaleString()} calls (5% mutations, 45% equal clones, 50% same ref): baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}
