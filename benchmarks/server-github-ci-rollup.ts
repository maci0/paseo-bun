import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import type { z } from "zod";
import { parseOptionalTime } from "../paseo/packages/server/src/services/forge-service.ts";
import {
  BatchCheckRunContextSchema,
  BatchChecksRepositorySchema,
  BatchPollRepositorySchema,
  LegacyPullRequestStatusCheckRollupSchema,
  PullRequestStatusCheckRollupArraySchema,
  PullRequestStatusCheckRollupNodeSchema,
  parseBatchChecksRepository,
  parseBatchPollRepository,
  parseStatusCheckRollup,
  toBatchStatusCheckRollupNode,
  type PullRequestCheck,
  type PullRequestCheckStatus,
} from "../paseo/packages/server/src/services/github-service.ts";

const PR_COUNT = 50;
const NODES_PER_PR = 60;
const CYCLES = 200;
const FIXED_NOW_MS = Date.parse("2026-06-01T12:00:00Z");

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function benchPaired(
  runBase: () => unknown,
  runOpt: () => unknown,
  samples = 7,
  warmup = 2,
): { baseMs: number; optMs: number } {
  for (let i = 0; i < warmup; i++) {
    if (i % 2 === 0) {
      runBase();
      runOpt();
    } else {
      runOpt();
      runBase();
    }
  }

  const baseSamples: number[] = [];
  const optSamples: number[] = [];

  for (let s = 0; s < samples; s++) {
    if (s % 2 === 0) {
      const t0 = performance.now();
      runBase();
      baseSamples.push(performance.now() - t0);

      const t1 = performance.now();
      runOpt();
      optSamples.push(performance.now() - t1);
    } else {
      const t1 = performance.now();
      runOpt();
      optSamples.push(performance.now() - t1);

      const t0 = performance.now();
      runBase();
      baseSamples.push(performance.now() - t0);
    }
  }

  return { baseMs: median(baseSamples), optMs: median(optSamples) };
}

// Baseline Zod-based implementations matching pre-optimization github-service.ts
function baselineMapCheckRunStatus(status: unknown, conclusion: unknown): PullRequestCheckStatus {
  if (status !== "COMPLETED") {
    return "pending";
  }
  switch (conclusion) {
    case "SUCCESS":
      return "success";
    case "FAILURE":
    case "TIMED_OUT":
    case "ACTION_REQUIRED":
      return "failure";
    case "CANCELLED":
      return "cancelled";
    case "SKIPPED":
    case "NEUTRAL":
      return "skipped";
    default:
      return "pending";
  }
}

function baselineMapStatusContextState(state: unknown): PullRequestCheckStatus {
  switch (state) {
    case "SUCCESS":
      return "success";
    case "FAILURE":
    case "ERROR":
      return "failure";
    case "EXPECTED":
    case "PENDING":
      return "pending";
    default:
      return "pending";
  }
}

function baselineFormatDurationSeconds(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds}s`);
  return parts.join(" ");
}

function baselineBuildPullRequestCheck(
  context: z.infer<typeof PullRequestStatusCheckRollupNodeSchema>,
  nowMs: number,
): (PullRequestCheck & { recency: number }) | null {
  if (context.__typename === "CheckRun") {
    const startedAt = parseOptionalTime(context.startedAt ?? null);
    let durationObj: { duration?: string } = {};
    if (startedAt > 0) {
      const completedAt = parseOptionalTime(context.completedAt ?? null);
      const endedAt = completedAt > 0 ? completedAt : nowMs;
      if (endedAt >= startedAt) {
        durationObj = {
          duration: baselineFormatDurationSeconds(Math.floor((endedAt - startedAt) / 1_000)),
        };
      }
    }
    const workflowRunId = context.checkSuite?.workflowRun?.databaseId;
    const recency =
      typeof workflowRunId === "number"
        ? workflowRunId
        : parseOptionalTime(context.completedAt ?? context.startedAt ?? null);
    return {
      name: context.name,
      status: baselineMapCheckRunStatus(context.status, context.conclusion),
      url: typeof context.detailsUrl === "string" ? context.detailsUrl : null,
      ...(typeof context.workflowName === "string" && context.workflowName.trim().length > 0
        ? { workflow: context.workflowName }
        : {}),
      ...(typeof context.databaseId === "number" ? { checkRunId: context.databaseId } : {}),
      ...(typeof workflowRunId === "number" ? { workflowRunId } : {}),
      ...durationObj,
      recency,
    };
  }
  if (context.__typename === "StatusContext") {
    return {
      name: context.context,
      status: baselineMapStatusContextState(context.state),
      url: typeof context.targetUrl === "string" ? context.targetUrl : null,
      recency: parseOptionalTime(context.createdAt ?? null),
    };
  }
  return null;
}

function baselineParseStatusCheckRollup(value: unknown, nowMs: number): PullRequestCheck[] {
  const directContexts = PullRequestStatusCheckRollupArraySchema.safeParse(value);
  if (!directContexts.success) {
    const legacyContexts = LegacyPullRequestStatusCheckRollupSchema.safeParse(value);
    if (!legacyContexts.success) {
      return [];
    }
    return baselineParseStatusCheckRollup(legacyContexts.data.contexts, nowMs);
  }
  const dedupedChecks = new Map<string, PullRequestCheck & { recency: number }>();
  for (const entry of directContexts.data) {
    const parsed = PullRequestStatusCheckRollupNodeSchema.safeParse(entry);
    if (!parsed.success) {
      continue;
    }
    const check = baselineBuildPullRequestCheck(parsed.data, nowMs);
    if (!check) {
      continue;
    }
    const existing = dedupedChecks.get(check.name);
    if (!existing || check.recency > existing.recency) {
      dedupedChecks.set(check.name, check);
    }
  }
  return Array.from(dedupedChecks.values(), ({ recency: _recency, ...check }) => check);
}

function baselineToBatchStatusCheckRollupNode(node: unknown): unknown {
  const parsed = BatchCheckRunContextSchema.safeParse(node);
  if (!parsed.success) {
    return node;
  }
  const { checkSuite, ...rest } = parsed.data;
  return {
    ...rest,
    workflowName: checkSuite?.workflowRun?.workflow?.name ?? null,
    checkSuite: { workflowRun: { databaseId: checkSuite?.workflowRun?.databaseId ?? null } },
  };
}

// Deterministic fixture builders: 50 PRs x 60 check runs/status contexts = 3,000 nodes/cycle
function buildGraphqlCheckContexts(prIndex: number, count: number): unknown[] {
  const nodes: unknown[] = [];
  for (let i = 0; i < count; i++) {
    const mod = i % 12;
    if (mod === 11) {
      // Malformed / unknown node (~8%)
      nodes.push(
        i % 24 === 11
          ? { __typename: "UnknownContext", id: i }
          : { __typename: "CheckRun", name: 12345, status: "COMPLETED" },
      );
      continue;
    }
    if (mod >= 9) {
      // StatusContext (~17%)
      const states = ["SUCCESS", "PENDING", "FAILURE", "ERROR"];
      nodes.push({
        __typename: "StatusContext",
        context: `external/status-${i % 10}`,
        state: states[(prIndex + i) % states.length],
        targetUrl: `https://ci.example.com/pr/${prIndex}/status/${i}`,
        createdAt: `2026-06-01T11:${String(i % 60).padStart(2, "0")}:00Z`,
      });
      continue;
    }
    // CheckRun (~75%), including occasional duplicate check names for dedup
    const isCompleted = mod !== 7 && mod !== 8;
    let status = "COMPLETED";
    if (!isCompleted) {
      status = mod === 7 ? "IN_PROGRESS" : "QUEUED";
    }
    const conclusions = ["SUCCESS", "FAILURE", "SKIPPED", "CANCELLED", "NEUTRAL", "TIMED_OUT"];
    nodes.push({
      __typename: "CheckRun",
      databaseId: prIndex * 1000 + i + 1,
      name: `ci/job-${i % 40}`,
      status,
      conclusion: isCompleted ? conclusions[(prIndex + i) % conclusions.length] : null,
      detailsUrl: `https://github.com/acme/repo/actions/runs/${10000 + prIndex}/job/${i}`,
      startedAt: mod === 8 ? null : `2026-06-01T11:${String(i % 50).padStart(2, "0")}:00Z`,
      completedAt: isCompleted
        ? `2026-06-01T11:${String((i % 50) + 2).padStart(2, "0")}:35Z`
        : null,
      checkSuite: {
        workflowRun: {
          databaseId: 50000 + prIndex * 100 + Math.floor(i / 40),
          workflow: { name: i % 3 === 0 ? "CI" : "Build & Test" },
        },
      },
    });
  }
  return nodes;
}

function buildBatchPollRepos(prCount: number): unknown[] {
  const repos: unknown[] = [];
  for (let p = 0; p < prCount; p++) {
    repos.push({
      defaultBranchRef: { name: "main" },
      owner: { login: "acme" },
      isFork: false,
      parent: null,
      autoMergeAllowed: true,
      mergeCommitAllowed: true,
      squashMergeAllowed: true,
      rebaseMergeAllowed: false,
      viewerDefaultMergeMethod: "SQUASH",
      pullRequests: {
        nodes: [
          {
            number: 1000 + p,
            url: `https://github.com/acme/repo/pull/${1000 + p}`,
            title: `Feature PR #${1000 + p}`,
            state: "OPEN",
            isDraft: p % 5 === 0,
            baseRefName: "main",
            headRefName: `feat/branch-${p}`,
            headRefOid: `deadbeef${String(p).padStart(8, "0")}`,
            updatedAt: "2026-06-01T11:55:00Z",
            mergedAt: null,
            mergeable: p % 7 === 0 ? "CONFLICTING" : "MERGEABLE",
            reviewDecision: p % 3 === 0 ? "APPROVED" : "REVIEW_REQUIRED",
            headRepositoryOwner: { login: "acme" },
            mergeStateStatus: "CLEAN",
            autoMergeRequest:
              p % 4 === 0
                ? {
                    enabledAt: "2026-06-01T11:30:00Z",
                    mergeMethod: "SQUASH",
                    enabledBy: { login: "alice" },
                  }
                : null,
            viewerCanEnableAutoMerge: true,
            viewerCanDisableAutoMerge: p % 4 === 0,
            viewerCanMergeAsAdmin: false,
            viewerCanUpdateBranch: true,
            isMergeQueueEnabled: false,
            isInMergeQueue: false,
          },
        ],
      },
    });
  }
  return repos;
}

const rawBatchPollRepos = buildBatchPollRepos(PR_COUNT);
const rawGraphqlContextsPerPr = Array.from({ length: PR_COUNT }, (_, p) =>
  buildGraphqlCheckContexts(p, NODES_PER_PR),
);
const rawBatchChecksRepos = rawGraphqlContextsPerPr.map((nodes) => ({
  pullRequest: {
    commits: {
      nodes: [{ commit: { statusCheckRollup: { contexts: { nodes } } } }],
    },
  },
}));
const preMappedRollupsPerPr = rawGraphqlContextsPerPr.map((nodes) =>
  nodes.map(toBatchStatusCheckRollupNode),
);

function runRollupBaseline(): PullRequestCheck[][] {
  let last: PullRequestCheck[][] = [];
  for (let c = 0; c < CYCLES; c++) {
    const out: PullRequestCheck[][] = [];
    for (let p = 0; p < PR_COUNT; p++) {
      out.push(baselineParseStatusCheckRollup(preMappedRollupsPerPr[p], FIXED_NOW_MS));
    }
    last = out;
  }
  return last;
}

function runRollupOptimized(): PullRequestCheck[][] {
  let last: PullRequestCheck[][] = [];
  for (let c = 0; c < CYCLES; c++) {
    const out: PullRequestCheck[][] = [];
    for (let p = 0; p < PR_COUNT; p++) {
      out.push(parseStatusCheckRollup(preMappedRollupsPerPr[p], FIXED_NOW_MS));
    }
    last = out;
  }
  return last;
}

function runFullBatchCycleBaseline(): unknown[] {
  let last: unknown[] = [];
  for (let c = 0; c < CYCLES; c++) {
    const out: unknown[] = [];
    for (let p = 0; p < PR_COUNT; p++) {
      const repo = BatchPollRepositorySchema.safeParse(rawBatchPollRepos[p]);
      const checksRepo = BatchChecksRepositorySchema.safeParse(rawBatchChecksRepos[p]);
      const contexts =
        checksRepo.success && checksRepo.data.pullRequest
          ? (checksRepo.data.pullRequest.commits.nodes[0]?.commit.statusCheckRollup?.contexts
              .nodes ?? [])
          : [];
      const mapped = contexts.map(baselineToBatchStatusCheckRollupNode);
      const checks = baselineParseStatusCheckRollup(mapped, FIXED_NOW_MS);
      out.push({
        repo: repo.success ? repo.data : null,
        checks,
      });
    }
    last = out;
  }
  return last;
}

function runFullBatchCycleOptimized(): unknown[] {
  let last: unknown[] = [];
  for (let c = 0; c < CYCLES; c++) {
    const out: unknown[] = [];
    for (let p = 0; p < PR_COUNT; p++) {
      const repo = parseBatchPollRepository(rawBatchPollRepos[p]);
      const checksRepo = parseBatchChecksRepository(rawBatchChecksRepos[p]);
      const contexts =
        checksRepo?.pullRequest?.commits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? [];
      const mapped = contexts.map(toBatchStatusCheckRollupNode);
      const checks = parseStatusCheckRollup(mapped, FIXED_NOW_MS);
      out.push({
        repo,
        checks,
      });
    }
    last = out;
  }
  return last;
}

// Verify exact output equivalence before benchmarking
assert.deepEqual(
  preMappedRollupsPerPr.map((r) => parseStatusCheckRollup(r, FIXED_NOW_MS)),
  preMappedRollupsPerPr.map((r) => baselineParseStatusCheckRollup(r, FIXED_NOW_MS)),
);
assert.deepEqual(
  rawGraphqlContextsPerPr.map((nodes) => nodes.map(toBatchStatusCheckRollupNode)),
  rawGraphqlContextsPerPr.map((nodes) => nodes.map(baselineToBatchStatusCheckRollupNode)),
);
assert.deepEqual(
  rawBatchPollRepos.map((repo) => parseBatchPollRepository(repo)),
  rawBatchPollRepos.map((repo) => {
    const parsed = BatchPollRepositorySchema.safeParse(repo);
    return parsed.success ? parsed.data : null;
  }),
);
assert.deepEqual(
  rawBatchChecksRepos.map((repo) => parseBatchChecksRepository(repo)),
  rawBatchChecksRepos.map((repo) => {
    const parsed = BatchChecksRepositorySchema.safeParse(repo);
    return parsed.success ? parsed.data : null;
  }),
);

const totalNodes = PR_COUNT * NODES_PER_PR * CYCLES;
console.log(
  `Benchmarking GitHub CI rollup + batch polling (${PR_COUNT} PRs x ${NODES_PER_PR} nodes = ${PR_COUNT * NODES_PER_PR} nodes/cycle, ${CYCLES} cycles = ${totalNodes.toLocaleString()} nodes)`,
);

const rollupResult = benchPaired(runRollupBaseline, runRollupOptimized);
const rollupSpeedup = rollupResult.baseMs / rollupResult.optMs;
console.log(
  `parseStatusCheckRollup: baseline=${rollupResult.baseMs.toFixed(2)}ms optimized=${rollupResult.optMs.toFixed(2)}ms speedup=${rollupSpeedup.toFixed(2)}x`,
);

const fullResult = benchPaired(runFullBatchCycleBaseline, runFullBatchCycleOptimized);
const fullSpeedup = fullResult.baseMs / fullResult.optMs;
console.log(
  `fullBatchPollCycle (pollRepo + checksRepo + mapNodes + rollup): baseline=${fullResult.baseMs.toFixed(2)}ms optimized=${fullResult.optMs.toFixed(2)}ms speedup=${fullSpeedup.toFixed(2)}x`,
);
