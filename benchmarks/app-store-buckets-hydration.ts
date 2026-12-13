import assert from "node:assert/strict";
import { z } from "../paseo/node_modules/zod/index.js";
import {
  normalizePersistedState,
  SerializedReviewDraftStateSchema,
  type ReviewDraftComment,
  type ReviewDraftStoreState,
} from "../paseo/packages/app/src/review/state.ts";
import { encodeBucket } from "../paseo/packages/app/src/stores/panel-store/path-catalog.ts";
import { migrateSidebarOrderState } from "../paseo/packages/app/src/stores/sidebar-order-store.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization Zod baselines
// ---------------------------------------------------------------------------

const baselinePathBucketSchema = z.record(z.string(), z.array(z.string()));

function baselineEncodeBucket(bucket: Record<string, string[]>): string | null {
  const result = baselinePathBucketSchema.safeParse(bucket);
  return result.success ? JSON.stringify(result.data).slice(1, -1) : null;
}

function baselineNormalizePersistedState(state: unknown): ReviewDraftStoreState {
  const result = SerializedReviewDraftStateSchema.safeParse(state);
  return {
    drafts: result.success ? result.data.drafts : {},
  };
}

const baselineStringArrayRecordSchema = z.record(z.string(), z.array(z.string()));
const baselineSidebarOrderPersistedStateSchema = z.strictObject({
  projectOrder: z.array(z.string()).optional(),
  pinnedWorkspaceOrder: z.array(z.string()).optional(),
  workspaceOrderByProject: baselineStringArrayRecordSchema.optional(),
  projectOrderByServerId: baselineStringArrayRecordSchema.optional(),
  workspaceOrderByServerAndProject: baselineStringArrayRecordSchema.optional(),
});

function baselineNormalizeKeys(keys: string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const rawKey of keys) {
    const key = rawKey.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    normalized.push(key);
  }
  return normalized;
}

function baselineDedupeKeys(keys: string[]): string[] {
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const key of keys) {
    if (!key.trim() || seen.has(key)) continue;
    seen.add(key);
    deduped.push(key);
  }
  return deduped;
}

function baselineMigrateSidebarOrderState(persistedState: unknown): {
  projectOrder: string[];
  pinnedWorkspaceOrder: string[];
  workspaceOrderByProject: Record<string, string[]>;
} {
  const result = baselineSidebarOrderPersistedStateSchema.safeParse(persistedState);
  if (!result.success) {
    return { projectOrder: [], pinnedWorkspaceOrder: [], workspaceOrderByProject: {} };
  }
  const state = result.data;

  const projectOrder = baselineDedupeKeys(state.projectOrder ?? []);
  const seenProjects = new Set(projectOrder);
  for (const keys of Object.values(state.projectOrderByServerId ?? {})) {
    for (const key of baselineNormalizeKeys(keys)) {
      if (seenProjects.has(key)) continue;
      seenProjects.add(key);
      projectOrder.push(key);
    }
  }

  const workspaceOrderByProject: Record<string, string[]> = {};
  for (const [projectViewKey, order] of Object.entries(state.workspaceOrderByProject ?? {})) {
    if (!projectViewKey.trim()) continue;
    workspaceOrderByProject[projectViewKey] = baselineDedupeKeys(order);
  }

  for (const [scopeKey, order] of Object.entries(state.workspaceOrderByServerAndProject ?? {})) {
    const separatorIndex = scopeKey.indexOf("::");
    if (separatorIndex < 0) continue;
    const serverId = scopeKey.slice(0, separatorIndex).trim();
    const projectViewKey = scopeKey.slice(separatorIndex + 2).trim();
    if (!serverId || !projectViewKey) continue;
    const existing = workspaceOrderByProject[projectViewKey] ?? [];
    const merged = [...existing];
    const seen = new Set(merged);
    const serverPrefix = `${serverId}:`;
    for (const rawKey of order) {
      const trimmed = rawKey.trim();
      if (!trimmed) continue;
      const workspaceKey = trimmed.startsWith(serverPrefix) ? trimmed : `${serverPrefix}${trimmed}`;
      if (seen.has(workspaceKey)) continue;
      seen.add(workspaceKey);
      merged.push(workspaceKey);
    }
    workspaceOrderByProject[projectViewKey] = merged;
  }

  return {
    projectOrder,
    pinnedWorkspaceOrder: baselineDedupeKeys(state.pinnedWorkspaceOrder ?? []),
    workspaceOrderByProject,
  };
}

// ---------------------------------------------------------------------------
// Synthetic datasets
// ---------------------------------------------------------------------------

function buildBucketsDataset(
  bucketCount: number,
  pathsPerBucket: number,
): Record<string, string[]>[] {
  const buckets: Record<string, string[]>[] = [];
  for (let b = 0; b < bucketCount; b += 1) {
    const bucket: Record<string, string[]> = {};
    const paths: string[] = [];
    for (let p = 0; p < pathsPerBucket; p += 1) {
      paths.push(`packages/app/src/feature-${b % 20}/module-${p}/index.ts`);
    }
    bucket[`host-${b % 4}:ws-${b}`] = paths;
    buckets.push(bucket);
  }
  return buckets;
}

function buildReviewStateDataset(commentCount: number): unknown {
  const drafts: Record<string, ReviewDraftComment[]> = {};
  const activeModesByScope: Record<string, "uncommitted" | "base"> = {};
  const scopeCount = 25;
  for (let s = 0; s < scopeCount; s += 1) {
    const scopeKey = `review:server=local:workspace=ws-${s}:mode=base:base=main:ignoreWhitespace=false`;
    drafts[scopeKey] = [];
    activeModesByScope[scopeKey] = s % 2 === 0 ? "base" : "uncommitted";
  }
  for (let i = 0; i < commentCount; i += 1) {
    const scopeKey = `review:server=local:workspace=ws-${i % scopeCount}:mode=base:base=main:ignoreWhitespace=false`;
    const minute = String(i % 60).padStart(2, "0");
    const second = String((i * 7) % 60).padStart(2, "0");
    const tz = i % 3 === 0 ? "Z" : i % 3 === 1 ? "+08:00" : "-05:30";
    drafts[scopeKey]!.push({
      id: `comment-${i}`,
      filePath: `packages/app/src/components/panel-${i % 40}.tsx`,
      side: i % 2 === 0 ? "new" : "old",
      lineNumber: (i % 400) + 1,
      body: `Review note #${i}: please extract this helper for readability.`,
      createdAt: `2026-04-21T10:${minute}:${second}.123${tz}`,
      updatedAt: `2026-04-21T11:${minute}:${second}.456${tz}`,
    });
  }
  return { drafts, activeModesByScope };
}

function buildSidebarOrderDataset(workspaceCount: number): unknown {
  const projectCount = 50;
  const projectOrder: string[] = [];
  const pinnedWorkspaceOrder: string[] = [];
  const workspaceOrderByProject: Record<string, string[]> = {};
  const projectOrderByServerId: Record<string, string[]> = {
    "host-0": [],
    "host-1": [],
  };
  const workspaceOrderByServerAndProject: Record<string, string[]> = {};

  for (let p = 0; p < projectCount; p += 1) {
    const projKey = `proj-${p}`;
    projectOrder.push(projKey);
    workspaceOrderByProject[projKey] = [];
    projectOrderByServerId[p % 2 === 0 ? "host-0" : "host-1"]!.push(` ${projKey} `);
  }

  for (let w = 0; w < workspaceCount; w += 1) {
    const projIdx = w % projectCount;
    const projKey = `proj-${projIdx}`;
    const host = `host-${w % 2}`;
    const wsKey = `${host}:ws-${w}`;
    workspaceOrderByProject[projKey]!.push(wsKey);
    if (w % 10 === 0) {
      pinnedWorkspaceOrder.push(wsKey);
    }
    if (w % 5 === 0) {
      const legacyScope = `${host}::${projKey}`;
      (workspaceOrderByServerAndProject[legacyScope] ??= []).push(`ws-legacy-${w}`);
    }
  }

  return {
    projectOrder,
    pinnedWorkspaceOrder,
    workspaceOrderByProject,
    projectOrderByServerId,
    workspaceOrderByServerAndProject,
  };
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function runPairedBenchmark<T>(
  label: string,
  baselineFn: () => T,
  optimizedFn: () => T,
  iterations: number,
  samples: number,
): void {
  const baselineResult = baselineFn();
  const optimizedResult = optimizedFn();
  assert.deepEqual(optimizedResult, baselineResult, `Equivalence mismatch for ${label}`);

  const warmup = Math.max(3, Math.min(10, iterations));
  for (let i = 0; i < warmup; i += 1) {
    baselineFn();
    optimizedFn();
  }

  const gc = (globalThis as { Bun?: { gc?: (sync?: boolean) => void } }).Bun?.gc;

  const time = (fn: () => T): number => {
    gc?.(true);
    const start = performance.now();
    for (let i = 0; i < iterations; i += 1) {
      fn();
    }
    return (performance.now() - start) / iterations;
  };

  const baselineSamples: number[] = [];
  const optimizedSamples: number[] = [];
  for (let s = 0; s < samples; s += 1) {
    if (s % 2 === 0) {
      baselineSamples.push(time(baselineFn));
      optimizedSamples.push(time(optimizedFn));
    } else {
      optimizedSamples.push(time(optimizedFn));
      baselineSamples.push(time(baselineFn));
    }
  }

  const baseMs = median(baselineSamples);
  const optMs = median(optimizedSamples);
  const speedup = baseMs / Math.max(optMs, 1e-6);

  console.log(
    `${label.padEnd(46)} baseline=${baseMs.toFixed(3)}ms  optimized=${optMs.toFixed(3)}ms  speedup=${speedup.toFixed(2)}x`,
  );
}

console.log("App store buckets & hydration Zod-removal benchmark (baseline vs optimized)\n");

const buckets = buildBucketsDataset(500, 50);
runPairedBenchmark(
  "encodeBucket (500 buckets x 50 paths)",
  () => buckets.map((bucket) => baselineEncodeBucket(bucket)),
  () => buckets.map((bucket) => encodeBucket(bucket)),
  25,
  9,
);

const reviewState = buildReviewStateDataset(500);
runPairedBenchmark(
  "normalizePersistedState (500 review comments)",
  () => baselineNormalizePersistedState(reviewState),
  () => normalizePersistedState(reviewState),
  60,
  9,
);

const sidebarOrderState = buildSidebarOrderDataset(500);
runPairedBenchmark(
  "migrateSidebarOrderState (500 workspaces)",
  () => baselineMigrateSidebarOrderState(sidebarOrderState),
  () => migrateSidebarOrderState(sidebarOrderState),
  150,
  9,
);
