import assert from "node:assert/strict";
import {
  selectAgentListItems,
  toAgentListItemPayload,
} from "../paseo/packages/server/src/server/agent/agent-projections.ts";
import { isSameOrDescendantPath } from "../paseo/packages/server/src/server/path-utils.ts";
import type {
  AgentListItemPayload,
  AgentSnapshotPayload,
} from "../paseo/packages/server/src/server/messages.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation from agent-projections.ts
// ---------------------------------------------------------------------------

function baselineParseTimestamp(value: string | null | undefined): number {
  if (!value) {
    return 0;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function baselineResolveAgentListActivityTime(agent: AgentListItemPayload): number {
  return Math.max(
    baselineParseTimestamp(agent.updatedAt),
    baselineParseTimestamp(agent.lastUserMessageAt),
    baselineParseTimestamp(agent.attentionTimestamp),
    baselineParseTimestamp(agent.archivedAt),
    baselineParseTimestamp(agent.createdAt),
  );
}

function baselineCompareAgentListItems(a: AgentListItemPayload, b: AgentListItemPayload): number {
  const attentionDelta =
    Number(b.requiresAttention ?? false) - Number(a.requiresAttention ?? false);
  if (attentionDelta !== 0) {
    return attentionDelta;
  }

  const statusOrder = {
    running: 0,
    initializing: 1,
    idle: 2,
    error: 3,
    closed: 4,
  } as Record<string, number>;
  const statusDelta = (statusOrder[a.status] ?? 999) - (statusOrder[b.status] ?? 999);
  if (statusDelta !== 0) {
    return statusDelta;
  }

  return baselineResolveAgentListActivityTime(b) - baselineResolveAgentListActivityTime(a);
}

function baselineSelectAgentListItems(
  agents: readonly AgentSnapshotPayload[],
  options: {
    cwd?: string;
    statuses?: AgentSnapshotPayload["status"][];
    sinceHours?: number;
    limit?: number;
  } = {},
): AgentListItemPayload[] {
  const statusFilter = options.statuses?.length ? new Set(options.statuses) : null;
  const sinceMs = Date.now() - (options.sinceHours ?? 48) * 60 * 60 * 1000;
  return agents
    .map(toAgentListItemPayload)
    .filter((agent) => !options.cwd || isSameOrDescendantPath(options.cwd, agent.cwd))
    .filter((agent) => !statusFilter || statusFilter.has(agent.status))
    .filter((agent) => !agent.archivedAt || baselineResolveAgentListActivityTime(agent) >= sinceMs)
    .sort(baselineCompareAgentListItems)
    .slice(0, options.limit ?? 50);
}

// ---------------------------------------------------------------------------
// Synthetic workload builders
// ---------------------------------------------------------------------------

const FIXED_NOW_MS = Date.parse("2026-05-01T12:00:00.000Z");

const SHARED_CAPABILITIES: AgentSnapshotPayload["capabilities"] = {
  supportsStreaming: true,
  supportsSessionPersistence: true,
  supportsDynamicModes: false,
  supportsMcpServers: false,
  supportsReasoningStream: false,
  supportsToolInvocations: true,
};
const SHARED_AVAILABLE_MODES: AgentSnapshotPayload["availableModes"] = [];
const SHARED_CONTROLS: AgentSnapshotPayload["controls"] = [];
const SHARED_FEATURES: AgentSnapshotPayload["features"] = [];
const SHARED_PENDING_PERMISSIONS: AgentSnapshotPayload["pendingPermissions"] = [];
const SHARED_LABELS: Record<string, string> = {};

const CWDS = [
  "/workspace/paseo",
  "/workspace/paseo/packages/server",
  "/workspace/paseo/packages/app",
  "/workspace/other-repo",
  "/workspace/paseo-docs",
  "/workspace/infra/deploy",
];

// Precompute timestamp pool spanning 10 days before FIXED_NOW_MS
const TIMESTAMP_POOL_SIZE = 4096;
const TIMESTAMP_POOL: string[] = Array.from({ length: TIMESTAMP_POOL_SIZE }, (_, i) =>
  new Date(FIXED_NOW_MS - i * 210_000).toISOString(),
);

function createRng(seedValue: number): () => number {
  let seed = seedValue >>> 0;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

function buildMixedAgents(count: number, seed: number): AgentSnapshotPayload[] {
  const rand = createRng(seed);
  const agents: AgentSnapshotPayload[] = [];

  for (let i = 0; i < count; i++) {
    const r = rand();
    let status: AgentSnapshotPayload["status"];
    if (r < 0.01) {
      status = "running";
    } else if (r < 0.015) {
      status = "initializing";
    } else if (r < 0.12) {
      status = "idle";
    } else if (r < 0.16) {
      status = "error";
    } else {
      status = "closed";
    }

    const requiresAttention = rand() < 0.002;
    const isArchived = status === "closed" && rand() < 0.65;
    const updatedIdx = Math.floor(rand() * TIMESTAMP_POOL_SIZE);
    const createdIdx = Math.min(TIMESTAMP_POOL_SIZE - 1, updatedIdx + Math.floor(rand() * 128));
    const updatedAt = TIMESTAMP_POOL[updatedIdx];
    const createdAt = TIMESTAMP_POOL[createdIdx];
    const lastUserMessageAt = rand() < 0.7 ? updatedAt : null;
    const archivedAt = isArchived ? updatedAt : null;
    const attentionTimestamp = requiresAttention ? updatedAt : null;

    agents[i] = {
      id: `agent-${i}`,
      provider: i % 2 === 0 ? "claude" : "codex",
      cwd: CWDS[Math.floor(rand() * CWDS.length)],
      model: "claude-sonnet-4",
      thinkingOptionId: null,
      effectiveThinkingOptionId: null,
      createdAt,
      updatedAt,
      lastUserMessageAt,
      status,
      activeTurn: null,
      capabilities: SHARED_CAPABILITIES,
      currentModeId: "auto",
      availableModes: SHARED_AVAILABLE_MODES,
      features: SHARED_FEATURES,
      controls: SHARED_CONTROLS,
      pendingPermissions: SHARED_PENDING_PERMISSIONS,
      persistence: null,
      title: `Session ${i}`,
      labels: SHARED_LABELS,
      archivedAt,
      requiresAttention,
      attentionReason: requiresAttention ? "permission" : null,
      attentionTimestamp,
    };
  }

  return agents;
}

function buildUniformIdleAgents(count: number, seed: number): AgentSnapshotPayload[] {
  const rand = createRng(seed);
  const agents: AgentSnapshotPayload[] = [];

  for (let i = 0; i < count; i++) {
    const updatedIdx = Math.floor(rand() * TIMESTAMP_POOL_SIZE);
    const createdIdx = Math.min(TIMESTAMP_POOL_SIZE - 1, updatedIdx + Math.floor(rand() * 64));
    const updatedAt = TIMESTAMP_POOL[updatedIdx];
    const createdAt = TIMESTAMP_POOL[createdIdx];
    const lastUserMessageAt = TIMESTAMP_POOL[Math.floor(rand() * TIMESTAMP_POOL_SIZE)];

    agents[i] = {
      id: `idle-${i}`,
      provider: "claude",
      cwd: CWDS[Math.floor(rand() * CWDS.length)],
      model: "claude-sonnet-4",
      thinkingOptionId: null,
      effectiveThinkingOptionId: null,
      createdAt,
      updatedAt,
      lastUserMessageAt,
      status: "idle",
      activeTurn: null,
      capabilities: SHARED_CAPABILITIES,
      currentModeId: "auto",
      availableModes: SHARED_AVAILABLE_MODES,
      features: SHARED_FEATURES,
      controls: SHARED_CONTROLS,
      pendingPermissions: SHARED_PENDING_PERMISSIONS,
      persistence: null,
      title: `Idle ${i}`,
      labels: SHARED_LABELS,
      archivedAt: null,
      requiresAttention: false,
      attentionReason: null,
      attentionTimestamp: null,
    };
  }

  return agents;
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function bench(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i++) {
    fn();
  }
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  return median(times);
}

interface Scenario {
  name: string;
  agents: readonly AgentSnapshotPayload[];
  options: {
    cwd?: string;
    statuses?: AgentSnapshotPayload["status"][];
    sinceHours?: number;
    limit?: number;
  };
  warmup: number;
  runs: number;
}

const originalDateNow = Date.now;
Date.now = () => FIXED_NOW_MS;

try {
  const mixed100k = buildMixedAgents(100_000, 101);
  const uniform100k = buildUniformIdleAgents(100_000, 202);
  const mixed1M = buildMixedAgents(1_000_000, 303);
  const uniform1M = buildUniformIdleAgents(1_000_000, 404);

  const scenarios: Scenario[] = [
    {
      name: "100k mixed, unfiltered, limit=50",
      agents: mixed100k,
      options: { limit: 50 },
      warmup: 1,
      runs: 5,
    },
    {
      name: "100k mixed, cwd+status+sinceHours, limit=50",
      agents: mixed100k,
      options: {
        cwd: "/workspace/paseo",
        statuses: ["running", "idle", "closed"],
        sinceHours: 48,
        limit: 50,
      },
      warmup: 1,
      runs: 5,
    },
    {
      name: "100k uniform idle (worst-case ties/dates), limit=50",
      agents: uniform100k,
      options: { limit: 50 },
      warmup: 1,
      runs: 5,
    },
    {
      name: "1M mixed, unfiltered, limit=50",
      agents: mixed1M,
      options: { limit: 50 },
      warmup: 0,
      runs: 1,
    },
    {
      name: "1M mixed, cwd+status+sinceHours, limit=50",
      agents: mixed1M,
      options: {
        cwd: "/workspace/paseo",
        statuses: ["running", "idle", "closed"],
        sinceHours: 48,
        limit: 50,
      },
      warmup: 0,
      runs: 1,
    },
    {
      name: "1M uniform idle, cwd filter, limit=50",
      agents: uniform1M,
      options: {
        cwd: "/workspace/paseo",
        limit: 50,
      },
      warmup: 0,
      runs: 1,
    },
  ];

  console.log("Server selectAgentListItems Benchmark (median ms)");
  console.log("=".repeat(86));

  for (const scenario of scenarios) {
    let baselineOut: AgentListItemPayload[];
    let baseMs: number;
    if (scenario.warmup === 0 && scenario.runs === 1) {
      const start = performance.now();
      baselineOut = baselineSelectAgentListItems(scenario.agents, scenario.options);
      baseMs = performance.now() - start;
    } else {
      baselineOut = baselineSelectAgentListItems(scenario.agents, scenario.options);
      baseMs = bench(
        () => baselineSelectAgentListItems(scenario.agents, scenario.options),
        scenario.warmup,
        scenario.runs,
      );
    }

    const optimizedOut = selectAgentListItems(scenario.agents, scenario.options);
    assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

    const optMs = bench(
      () => selectAgentListItems(scenario.agents, scenario.options),
      Math.max(1, scenario.warmup),
      Math.max(3, scenario.runs),
    );
    const speedup = baseMs / optMs;

    console.log(
      `${scenario.name.padEnd(54)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
        .toFixed(2)
        .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
    );
  }
} finally {
  Date.now = originalDateNow;
}
