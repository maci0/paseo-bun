import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  compareMatchClasses,
  type MatchClass,
} from "../paseo/packages/protocol/src/search/text-match.ts";
import {
  AGENT_STATUS_SORT_ORDER,
  compareAgentListItems,
  resolveAgentListActivityTime,
} from "../paseo/packages/server/src/server/agent/agent-projections.ts";
import {
  AgentDirectory,
  agentQueryMatchClass,
  createFetchAgentsPager,
  matchesAgentSnapshotFilters,
  type QueryAgentsInput,
  type QueryAgentsResult,
} from "../paseo/packages/server/src/server/agent/directory.ts";
import type {
  AgentSnapshotPayload,
  ProjectPlacementPayload,
} from "../paseo/packages/server/src/server/messages.ts";
import type { PersistedWorkspaceRecord } from "../paseo/packages/server/src/server/workspace-registry.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation of AgentDirectory.queryAgents
// ---------------------------------------------------------------------------

const BASELINE_MATCH_CLASS_ORDER: Record<MatchClass, number> = {
  word: 0,
  "inside-word": 1,
  scattered: 2,
};

async function baselineQueryAgents(
  candidatesInput: readonly AgentSnapshotPayload[],
  input: QueryAgentsInput,
  placementsByWorkspaceId: ReadonlyMap<string, ProjectPlacementPayload>,
  workspacesById: ReadonlyMap<string, PersistedWorkspaceRecord>,
): Promise<QueryAgentsResult> {
  const pager = createFetchAgentsPager();
  const queryText = input.query?.trim() ?? "";
  const workspaceIdFilter = input.workspaceId?.trim() || undefined;
  const activePlacements = input.activePlacementsByWorkspaceId ?? null;
  let candidates = [...candidatesInput];
  if (workspaceIdFilter) {
    candidates = candidates.filter((agent) => agent.workspaceId === workspaceIdFilter);
  }
  if (activePlacements) {
    candidates = candidates.filter(
      (agent) =>
        !agent.archivedAt && agent.workspaceId != null && activePlacements.has(agent.workspaceId),
    );
  }
  candidates = candidates.filter((agent) => matchesAgentSnapshotFilters(agent, input));

  const projectKeys =
    input.projectKeys && input.projectKeys.length > 0
      ? new Set(input.projectKeys.filter((item) => item.trim().length > 0))
      : null;

  const placementCache = new Map<string, Promise<ProjectPlacementPayload | null>>();
  const getPlacement = (
    workspaceId: string | undefined,
  ): Promise<ProjectPlacementPayload | null> => {
    if (!workspaceId) return Promise.resolve(null);
    if (activePlacements) return Promise.resolve(activePlacements.get(workspaceId) ?? null);
    const cached = placementCache.get(workspaceId);
    if (cached) return cached;
    const promise = Promise.resolve(placementsByWorkspaceId.get(workspaceId) ?? null);
    placementCache.set(workspaceId, promise);
    return promise;
  };

  const workspaceCache = new Map<string, Promise<PersistedWorkspaceRecord | null>>();
  const getWorkspaceRecord = (
    workspaceId: string | undefined,
  ): Promise<PersistedWorkspaceRecord | null> => {
    if (!workspaceId) return Promise.resolve(null);
    const cached = workspaceCache.get(workspaceId);
    if (cached) return cached;
    const promise = Promise.resolve(workspacesById.get(workspaceId) ?? null);
    workspaceCache.set(workspaceId, promise);
    return promise;
  };

  if (queryText.length > 0) {
    const decodedCursor = input.cursor
      ? (JSON.parse(Buffer.from(input.cursor, "base64url").toString("utf8")) as {
          matchClassRank: number;
          recencyMs: number;
          id: string;
        })
      : null;
    const hydrated = await Promise.all(
      candidates.map(async (agent) => {
        const project = await getPlacement(agent.workspaceId);
        if (input.requireProjectPlacement && !project) return null;
        if (projectKeys?.size && (!project || !projectKeys.has(project.projectKey))) return null;
        const recencyMs = resolveAgentListActivityTime(agent);
        const workspace =
          !project && agent.workspaceId ? await getWorkspaceRecord(agent.workspaceId) : null;
        const matchClass = agentQueryMatchClass(queryText, agent, project, workspace);
        return matchClass ? { entry: { agent, project }, matchClass, recencyMs } : null;
      }),
    );
    const matched = hydrated.filter((item): item is NonNullable<typeof item> => item !== null);
    matched.sort((left, right) => {
      const classDelta = compareMatchClasses(left.matchClass, right.matchClass);
      if (classDelta !== 0) return classDelta;
      if (right.recencyMs !== left.recencyMs) return right.recencyMs - left.recencyMs;
      return left.entry.agent.id.localeCompare(right.entry.agent.id);
    });
    const totalCount = matched.length;
    const afterCursor = decodedCursor
      ? matched.filter((item) => {
          const itemRank = BASELINE_MATCH_CLASS_ORDER[item.matchClass];
          if (itemRank !== decodedCursor.matchClassRank) {
            return itemRank > decodedCursor.matchClassRank;
          }
          if (item.recencyMs !== decodedCursor.recencyMs) {
            return item.recencyMs < decodedCursor.recencyMs;
          }
          return item.entry.agent.id.localeCompare(decodedCursor.id) > 0;
        })
      : matched;
    const sliced = input.limit !== undefined ? afterCursor.slice(0, input.limit) : afterCursor;
    const entries = sliced.map((item) => item.entry);
    const hasMore = sliced.length < afterCursor.length;
    const lastSelected = sliced.at(-1);
    const nextCursor =
      hasMore && lastSelected
        ? Buffer.from(
            JSON.stringify({
              mode: "agent_query",
              query: queryText,
              matchClassRank: BASELINE_MATCH_CLASS_ORDER[lastSelected.matchClass],
              recencyMs: lastSelected.recencyMs,
              id: lastSelected.entry.agent.id,
            }),
            "utf8",
          ).toString("base64url")
        : null;
    return { entries, totalCount, hasMore, nextCursor };
  }

  const attentionOrder = input.order === "attention";
  const sort = pager.normalizeSort(undefined);
  const decodedAttentionCursor =
    attentionOrder && input.cursor
      ? (JSON.parse(Buffer.from(input.cursor, "base64url").toString("utf8")) as {
          requiresAttention: boolean;
          statusRank: number;
          recencyMs: number;
          id: string;
        })
      : null;
  const decodedDefaultCursor =
    !attentionOrder && input.cursor ? pager.decode(input.cursor, sort) : null;

  let eligible = candidates;
  if (activePlacements) {
    if (projectKeys?.size) {
      eligible = candidates.filter((agent) => {
        const placement = agent.workspaceId ? activePlacements.get(agent.workspaceId) : undefined;
        return Boolean(placement && projectKeys.has(placement.projectKey));
      });
    }
  } else if (input.requireProjectPlacement || projectKeys?.size) {
    const placements = await Promise.all(
      candidates.map((agent) => getPlacement(agent.workspaceId)),
    );
    eligible = candidates.filter((_, index) => {
      const placement = placements[index];
      if (!placement) return false;
      return !projectKeys?.size || projectKeys.has(placement.projectKey);
    });
  }

  eligible.sort((left, right) =>
    attentionOrder ? compareAgentListItems(left, right) : pager.compare(left, right, sort),
  );
  const totalCount = eligible.length;
  let afterCursor = eligible;
  if (decodedAttentionCursor) {
    afterCursor = eligible.filter((agent) => {
      const attentionDelta =
        Number(decodedAttentionCursor.requiresAttention) - Number(agent.requiresAttention ?? false);
      if (attentionDelta !== 0) return attentionDelta > 0;
      const statusRank = AGENT_STATUS_SORT_ORDER[agent.status] ?? 999;
      if (statusRank !== decodedAttentionCursor.statusRank) {
        return statusRank > decodedAttentionCursor.statusRank;
      }
      const recencyMs = resolveAgentListActivityTime(agent);
      if (recencyMs !== decodedAttentionCursor.recencyMs) {
        return recencyMs < decodedAttentionCursor.recencyMs;
      }
      return agent.id.localeCompare(decodedAttentionCursor.id) > 0;
    });
  } else if (decodedDefaultCursor) {
    afterCursor = eligible.filter(
      (agent) => pager.compareWithCursor(agent, decodedDefaultCursor, sort) > 0,
    );
  }

  const sliced = input.limit !== undefined ? afterCursor.slice(0, input.limit) : afterCursor;
  const entries = await Promise.all(
    sliced.map(async (agent) => ({
      agent,
      project: await getPlacement(agent.workspaceId),
    })),
  );
  const hasMore = sliced.length < afterCursor.length;
  const lastSelected = sliced.at(-1);
  let nextCursor: string | null = null;
  if (hasMore && lastSelected) {
    nextCursor = attentionOrder
      ? Buffer.from(
          JSON.stringify({
            mode: "agent_attention",
            requiresAttention: lastSelected.requiresAttention ?? false,
            statusRank: AGENT_STATUS_SORT_ORDER[lastSelected.status] ?? 999,
            recencyMs: resolveAgentListActivityTime(lastSelected),
            id: lastSelected.id,
          }),
          "utf8",
        ).toString("base64url")
      : pager.encode(lastSelected, sort);
  }
  return { entries, totalCount, hasMore, nextCursor };
}

// ---------------------------------------------------------------------------
// Synthetic workload builders (5k - 20k agents)
// ---------------------------------------------------------------------------

const FIXED_NOW_MS = Date.parse("2026-05-01T12:00:00.000Z");
const CREATED_AT = "2026-04-01T00:00:00.000Z";
const USER_HOME = homedir();

const CWDS = [
  join(USER_HOME, "dev", "paseo"),
  join(USER_HOME, "dev", "paseo", "packages", "server"),
  join(USER_HOME, "dev", "paseo", "packages", "app"),
  join(USER_HOME, "dev", "paseo", "packages", "protocol"),
  join(USER_HOME, "dev", "paseo-docs"),
  join(USER_HOME, "dev", "other-repo"),
];

const STATUSES: AgentSnapshotPayload["status"][] = [
  "running",
  "initializing",
  "idle",
  "error",
  "closed",
];

const TITLES = [
  "Relay worker pool",
  "Auth token refresh",
  "Unrelayed queue drain",
  "Build pipeline fixer",
  "Dashboard layout polish",
  "rxexlxaxy stress test",
  "Session history indexer",
  "Relay lead coordinator",
  "Workspace sync daemon",
  "Schema migration runner",
];

const PROVIDERS = ["codex", "claude"];
const MODELS = ["gpt-5.4", "claude-sonnet-4-6", "o3-mini"];

const TIMESTAMP_POOL = Array.from({ length: 512 }, (_, idx) =>
  new Date(FIXED_NOW_MS - idx * 60_000).toISOString(),
);

const SHARED_CAPABILITIES: AgentSnapshotPayload["capabilities"] = {
  supportsStreaming: true,
  supportsSessionPersistence: true,
  supportsDynamicModes: false,
  supportsMcpServers: false,
  supportsReasoningStream: false,
  supportsToolInvocations: true,
};

function createRng(seedValue: number): () => number {
  let seed = seedValue >>> 0;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

function buildDataset(count: number, seed: number) {
  const rand = createRng(seed);
  const workspaceCount = 64;
  const workspacesById = new Map<string, PersistedWorkspaceRecord>();
  const placementsByWorkspaceId = new Map<string, ProjectPlacementPayload>();

  for (let w = 0; w < workspaceCount; w++) {
    const workspaceId = `wks_${w}`;
    const cwd = CWDS[w % CWDS.length]!;
    const projectKey = `prj_${w % 6}`;
    workspacesById.set(workspaceId, {
      workspaceId,
      projectId: projectKey,
      cwd,
      kind: w % 2 === 0 ? "local_checkout" : "worktree",
      displayName: w % 5 === 0 ? `relay-ws-${w}` : `workspace-${w}`,
      branch: w % 4 === 0 ? "feat/relay-worker" : `main-${w}`,
      background: false,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
      archivedAt: null,
    });
    if (w < 56) {
      placementsByWorkspaceId.set(workspaceId, {
        projectKey,
        projectName: w % 3 === 0 ? "Paseo Core" : "Other Service",
        workspaceName: w % 5 === 0 ? `relay-ws-${w}` : `workspace-${w}`,
        checkout: {
          isGit: true,
          currentBranch: w % 4 === 0 ? "feat/relay-worker" : `main-${w}`,
          repoRoot: cwd,
          worktreeRoot: cwd,
          isPaseoWorktree: w % 2 === 1,
          remoteUrl: null,
        },
      });
    }
  }

  const agents: AgentSnapshotPayload[] = [];
  for (let i = 0; i < count; i++) {
    const wsIndex = Math.floor(rand() * workspaceCount);
    const workspaceId = `wks_${wsIndex}`;
    const cwd = CWDS[wsIndex % CWDS.length]!;
    const status = STATUSES[Math.floor(rand() * STATUSES.length)]!;
    const updatedAt = TIMESTAMP_POOL[Math.floor(rand() * TIMESTAMP_POOL.length)]!;
    const lastUserMessageAt =
      rand() < 0.4 ? TIMESTAMP_POOL[Math.floor(rand() * TIMESTAMP_POOL.length)]! : null;
    const requiresAttention = rand() < 0.12;
    const provider = PROVIDERS[i % PROVIDERS.length]!;
    const model = MODELS[i % MODELS.length]!;
    agents[i] = {
      serverId: "srv_bench",
      id: `ag-${String(Math.floor(rand() * count)).padStart(6, "0")}-${i}`,
      provider,
      model,
      cwd,
      workspaceId,
      title: TITLES[Math.floor(rand() * TITLES.length)]!,
      status,
      lifecycle: status,
      createdAt: CREATED_AT,
      updatedAt,
      lastActivityAt: updatedAt,
      lastUserMessageAt,
      archivedAt: null,
      requiresAttention,
      attentionReason: requiresAttention ? "finished" : null,
      attentionTimestamp: requiresAttention ? updatedAt : null,
      labels: {},
      capabilities: SHARED_CAPABILITIES,
      availableModes: [],
      controls: [],
      features: [],
      pendingPermissions: [],
    } as unknown as AgentSnapshotPayload;
  }

  const directory = new AgentDirectory({
    storage: {
      get: async () => null,
      listActive: async () => [],
      listByWorkspaces: async () => [],
      lastUserMessageAtByWorkspace: async () => new Map(),
    },
    manager: { listAgents: () => [] },
    workspaces: {
      get: async (id) => workspacesById.get(id) ?? null,
    },
    resolveProjectPlacement: async (workspaceId) =>
      placementsByWorkspaceId.get(workspaceId) ?? null,
    projectLive: () => {
      throw new Error("Unused");
    },
    projectStored: () => {
      throw new Error("Unused");
    },
    isProviderVisible: () => true,
    registeredProviders: () => ["codex", "claude"],
  });

  return { directory, agents, placementsByWorkspaceId, workspacesById };
}

async function benchAsync(
  fn: () => Promise<unknown>,
  warmup: number,
  runs: number,
): Promise<number> {
  for (let i = 0; i < warmup; i++) await fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    await fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

interface Scenario {
  name: string;
  count: number;
  input: QueryAgentsInput;
  usePage2Cursor?: boolean;
  warmup: number;
  runs: number;
}

const datasets = new Map<number, ReturnType<typeof buildDataset>>([
  [5_000, buildDataset(5_000, 101)],
  [10_000, buildDataset(10_000, 202)],
  [20_000, buildDataset(20_000, 303)],
]);

const scenarios: Scenario[] = [
  {
    name: "5k default sort + cwd, limit=50",
    count: 5_000,
    input: { cwd: "~/dev/paseo", limit: 50 },
    warmup: 2,
    runs: 7,
  },
  {
    name: "5k attention sort + cursor, limit=50",
    count: 5_000,
    input: { order: "attention", limit: 50 },
    usePage2Cursor: true,
    warmup: 2,
    runs: 7,
  },
  {
    name: "5k text query + cwd, limit=50",
    count: 5_000,
    input: { query: "relay worker", cwd: "~/dev/paseo", limit: 50 },
    warmup: 2,
    runs: 7,
  },
  {
    name: "10k default sort + cwd + cursor, limit=50",
    count: 10_000,
    input: { cwd: "~/dev/paseo", limit: 50 },
    usePage2Cursor: true,
    warmup: 2,
    runs: 7,
  },
  {
    name: "10k attention sort, limit=50",
    count: 10_000,
    input: { order: "attention", limit: 50 },
    warmup: 2,
    runs: 7,
  },
  {
    name: "10k text query + cursor, limit=50",
    count: 10_000,
    input: { query: "relay", limit: 50 },
    usePage2Cursor: true,
    warmup: 2,
    runs: 7,
  },
  {
    name: "20k default sort + cwd, limit=50",
    count: 20_000,
    input: { cwd: "~/dev/paseo", limit: 50 },
    warmup: 1,
    runs: 5,
  },
  {
    name: "20k attention sort + cursor, limit=50",
    count: 20_000,
    input: { order: "attention", limit: 50 },
    usePage2Cursor: true,
    warmup: 1,
    runs: 5,
  },
  {
    name: "20k text query + cwd + cursor, limit=50",
    count: 20_000,
    input: { query: "relay worker", cwd: "~/dev/paseo", limit: 50 },
    usePage2Cursor: true,
    warmup: 1,
    runs: 5,
  },
];

console.log("Server AgentDirectory.queryAgents Benchmark (median ms)");
console.log("=".repeat(88));

for (const scenario of scenarios) {
  const { directory, agents, placementsByWorkspaceId, workspacesById } = datasets.get(
    scenario.count,
  )!;
  const loadCandidates = async () => agents;

  let queryInput = scenario.input;
  if (scenario.usePage2Cursor) {
    const page1 = await directory.queryAgents(queryInput, loadCandidates);
    assert.ok(page1.nextCursor, `Expected page1 nextCursor for ${scenario.name}`);
    queryInput = { ...queryInput, cursor: page1.nextCursor };
  }

  const baselineOut = await baselineQueryAgents(
    agents,
    queryInput,
    placementsByWorkspaceId,
    workspacesById,
  );
  const optimizedOut = await directory.queryAgents(queryInput, loadCandidates);
  assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

  const baseMs = await benchAsync(
    () => baselineQueryAgents(agents, queryInput, placementsByWorkspaceId, workspacesById),
    scenario.warmup,
    scenario.runs,
  );
  const optMs = await benchAsync(
    () => directory.queryAgents(queryInput, loadCandidates),
    scenario.warmup,
    scenario.runs,
  );
  const speedup = baseMs / optMs;

  console.log(
    `${scenario.name.padEnd(46)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
  );
}
