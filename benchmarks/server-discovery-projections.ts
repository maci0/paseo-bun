import assert from "node:assert/strict";
import { posix, win32 } from "node:path";
import {
  compareMatchClasses,
  textFieldsMatchClass,
  type MatchClass,
} from "../paseo/packages/protocol/src/search/text-match.ts";
import {
  compareAgentListItems,
  resolveAgentListActivityTime,
} from "../paseo/packages/server/src/server/agent/agent-projections.ts";
import {
  agentQueryMatchClass,
  matchesAgentSnapshotFilters,
} from "../paseo/packages/server/src/server/agent/directory.ts";
import {
  selectCompatAgentMcpList,
  selectCompatWorkspaceMcpList,
  toAgentMcpListItem,
  toWorkspaceMcpListItem,
  type AgentDiscoveryItem,
  type WorkspaceDiscoveryItem,
} from "../paseo/packages/server/src/server/agent/discovery-projections.ts";
import type {
  AgentSnapshotPayload,
  ProjectPlacementPayload,
  WorkspaceDescriptorPayload,
} from "../paseo/packages/server/src/server/messages.ts";
import {
  expandUserPath,
  isSameOrDescendantPath,
} from "../paseo/packages/server/src/server/path-utils.ts";
import {
  extractMetadataSearchFields,
  matchesWorkspaceFilterFields,
  resolveWorkspaceRecencyMs,
} from "../paseo/packages/server/src/server/workspace-directory.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementations
// ---------------------------------------------------------------------------

function baselineInferCompatTargetPlatform(
  candidatePaths: readonly string[],
  filterCwd?: string,
): NodeJS.Platform | undefined {
  for (const candidate of candidatePaths) {
    const trimmed = candidate.trim();
    if (/^[a-zA-Z]:[\\/]|^\\\\[^\\]+[\\/]/.test(trimmed)) return "win32";
    if (/^\/(?!\/)/.test(trimmed)) return "linux";
  }
  if (filterCwd) {
    const trimmed = filterCwd.trim();
    if (/^[a-zA-Z]:[\\/]|^\\\\[^\\]+[\\/]/.test(trimmed)) return "win32";
    if (/^\/(?!\/)/.test(trimmed)) return "linux";
  }
  return undefined;
}

function baselineNormalizeCompatPath(
  value: string,
  targetPlatform: NodeJS.Platform | undefined,
): string {
  const trimmed = value.trim();
  if (targetPlatform === "win32") return win32.normalize(trimmed);
  if (targetPlatform === "linux") return posix.normalize(trimmed);
  return expandUserPath(trimmed);
}

function baselineMatchesCompatDirectoryCwd(
  filterCwd: string | undefined,
  candidateCwd: string,
  targetPlatform: NodeJS.Platform | undefined,
): boolean {
  const trimmed = filterCwd?.trim();
  if (!trimmed) return true;
  return isSameOrDescendantPath(
    baselineNormalizeCompatPath(trimmed, targetPlatform),
    baselineNormalizeCompatPath(candidateCwd, targetPlatform),
    targetPlatform ? { platform: targetPlatform } : undefined,
  );
}

function baselineSelectCompatWorkspaceMcpList(
  entries: readonly WorkspaceDescriptorPayload[],
  input: {
    query?: string;
    projectId?: string;
    cwd?: string;
    includeBackground?: boolean;
    limit: number;
  },
): {
  workspaces: WorkspaceDiscoveryItem[];
  totalCount: number;
  hasMore: boolean;
} {
  const targetPlatform = baselineInferCompatTargetPlatform(
    entries.map((workspace) => workspace.workspaceDirectory ?? workspace.projectRootPath),
    input.cwd,
  );
  const queryText = input.query?.trim() ?? "";
  const hasQuery = queryText.length > 0;
  const matched: Array<{
    workspace: WorkspaceDescriptorPayload;
    matchClass: MatchClass | null;
    recencyMs: number;
  }> = [];

  for (const workspace of entries) {
    const evaluation = matchesWorkspaceFilterFields({
      id: workspace.id,
      projectId: workspace.projectId,
      cwd: workspace.workspaceDirectory ?? workspace.projectRootPath,
      background: workspace.background === true,
      cwdMatcher: (filterCwd, candidateCwd) =>
        baselineMatchesCompatDirectoryCwd(filterCwd, candidateCwd, targetPlatform),
      searchFields: () => [
        workspace.name,
        workspace.title ?? "",
        workspace.gitRuntime?.currentBranch ?? workspace.branch ?? "",
        workspace.projectDisplayName,
        workspace.projectId,
        workspace.workspaceDirectory ?? workspace.projectRootPath,
        workspace.id,
        ...(workspace.labels ?? []),
        ...extractMetadataSearchFields(workspace.metadata),
      ],
      filter: {
        query: input.query,
        projectId: input.projectId,
        cwd: input.cwd,
        includeBackground: input.includeBackground,
      },
    });
    if (!evaluation.matched) continue;
    matched.push({
      workspace,
      matchClass: hasQuery ? (evaluation.matchClass ?? textFieldsMatchClass(queryText, [])) : null,
      recencyMs: resolveWorkspaceRecencyMs(workspace, workspace.lastUserMessageAt),
    });
  }

  matched.sort((left, right) => {
    if (hasQuery && left.matchClass && right.matchClass) {
      const classDelta = compareMatchClasses(left.matchClass, right.matchClass);
      if (classDelta !== 0) return classDelta;
    }
    if (right.recencyMs !== left.recencyMs) {
      return right.recencyMs - left.recencyMs;
    }
    return left.workspace.id.localeCompare(right.workspace.id);
  });

  const totalCount = matched.length;
  const sliced = matched.slice(0, input.limit);
  return {
    workspaces: sliced.map((item) => toWorkspaceMcpListItem(item.workspace)),
    totalCount,
    hasMore: sliced.length < totalCount,
  };
}

function baselineSelectCompatAgentMcpList(
  entries: readonly { agent: AgentSnapshotPayload; project: ProjectPlacementPayload | null }[],
  input: {
    query?: string;
    workspaceId?: string;
    cwd?: string;
    statuses?: readonly AgentSnapshotPayload["status"][];
    labels?: Record<string, string>;
    includeArchived?: boolean;
    includeBackground?: boolean;
    limit: number;
  },
): {
  agents: AgentDiscoveryItem[];
  totalCount: number;
  hasMore: boolean;
} {
  const targetPlatform = baselineInferCompatTargetPlatform(
    entries.map((entry) => entry.agent.cwd),
    input.cwd,
  );
  const queryText = input.query?.trim() ?? "";
  const workspaceIdFilter = input.workspaceId?.trim() || undefined;
  const labelEntries = Object.entries(input.labels ?? {});

  const matched: Array<{
    agent: AgentSnapshotPayload;
    matchClass: MatchClass | null;
    recencyMs: number;
  }> = [];

  for (const entry of entries) {
    const { agent, project } = entry;
    if (!input.includeArchived && agent.archivedAt) continue;
    if (!input.includeBackground && agent.background) continue;
    if (workspaceIdFilter && agent.workspaceId !== workspaceIdFilter) continue;
    if (!labelEntries.every(([k, v]) => agent.labels?.[k] === v)) continue;
    if (
      !matchesAgentSnapshotFilters(agent, input, (filterCwd, candidateCwd) =>
        baselineMatchesCompatDirectoryCwd(filterCwd, candidateCwd, targetPlatform),
      )
    )
      continue;

    if (queryText.length > 0) {
      const matchClass = agentQueryMatchClass(queryText, agent, project);
      if (!matchClass) continue;
      matched.push({
        agent,
        matchClass,
        recencyMs: resolveAgentListActivityTime(agent),
      });
    } else {
      matched.push({
        agent,
        matchClass: null,
        recencyMs: resolveAgentListActivityTime(agent),
      });
    }
  }

  matched.sort((left, right) => {
    if (queryText.length > 0 && left.matchClass && right.matchClass) {
      const classDelta = compareMatchClasses(left.matchClass, right.matchClass);
      if (classDelta !== 0) return classDelta;
      if (right.recencyMs !== left.recencyMs) return right.recencyMs - left.recencyMs;
      return left.agent.id.localeCompare(right.agent.id);
    }
    return compareAgentListItems(left.agent, right.agent);
  });

  const totalCount = matched.length;
  const sliced = matched.slice(0, input.limit);
  return {
    agents: sliced.map((item) => toAgentMcpListItem(item.agent)),
    totalCount,
    hasMore: sliced.length < totalCount,
  };
}

// ---------------------------------------------------------------------------
// Synthetic dataset builders
// ---------------------------------------------------------------------------

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = [
  "relay",
  "worker",
  "search",
  "billing",
  "sync",
  "proxy",
  "daemon",
  "mcp",
  "gateway",
  "indexer",
  "timeline",
  "checkout",
];

function buildWorkspaces(count: number, seed: number): WorkspaceDescriptorPayload[] {
  const rng = createMulberry32(seed);
  const projects = ["paseo", "billing", "infra", "docs"];
  const baseMs = Date.parse("2026-06-01T00:00:00.000Z");
  const out: WorkspaceDescriptorPayload[] = [];

  for (let i = 0; i < count; i += 1) {
    const project = projects[i % projects.length];
    const w1 = WORDS[Math.floor(rng() * WORDS.length)];
    const w2 = WORDS[Math.floor(rng() * WORDS.length)];
    const recencyOffset = Math.floor(rng() * 10_000) * 1_000;
    const updatedAt = new Date(baseMs + recencyOffset).toISOString();
    out.push({
      id: `ws-${String(i).padStart(6, "0")}`,
      projectId: `proj-${project}`,
      projectDisplayName: project.toUpperCase(),
      projectRootPath: `/Users/dev/${project}`,
      workspaceDirectory: `/Users/dev/${project}/wt-${w1}-${i}`,
      workspaceKind: i % 3 === 0 ? "checkout" : "worktree",
      name: i % 7 === 0 ? `pre${w1}${w2}` : `${w1}-${w2}-${i}`,
      title: i % 2 === 0 ? `${w1} ${w2} workspace` : null,
      branch: `feat/${w1}-${i % 100}`,
      baseBranch: "main",
      background: i % 16 === 0,
      labels: i % 4 === 0 ? [w1, `tier-${i % 3}`] : [],
      metadata: i % 5 === 0 ? { issues: [`ENG-${i % 500}`], team: w2 } : {},
      status: "done",
      activityAt: updatedAt,
      createdAt: "2026-06-01T00:00:00.000Z",
      updatedAt,
      lastUserMessageAt:
        i % 6 === 0 ? new Date(baseMs + recencyOffset + 30_000).toISOString() : null,
    } as WorkspaceDescriptorPayload);
  }

  return out;
}

function buildAgents(
  count: number,
  seed: number,
): Array<{ agent: AgentSnapshotPayload; project: ProjectPlacementPayload | null }> {
  const rng = createMulberry32(seed);
  const statuses: AgentSnapshotPayload["status"][] = [
    "running",
    "initializing",
    "idle",
    "error",
    "closed",
  ];
  const providers = ["claude", "codex", "opencode"];
  const models = ["opus-4", "sonnet-4", "gpt-5"];
  const projects = ["paseo", "billing", "infra"];
  const baseMs = Date.parse("2026-06-01T00:00:00.000Z");
  const out: Array<{ agent: AgentSnapshotPayload; project: ProjectPlacementPayload | null }> = [];

  for (let i = 0; i < count; i += 1) {
    const project = projects[i % projects.length];
    const status = statuses[Math.floor(rng() * statuses.length)];
    const provider = providers[i % providers.length];
    const model = models[i % models.length];
    const w1 = WORDS[Math.floor(rng() * WORDS.length)];
    const w2 = WORDS[Math.floor(rng() * WORDS.length)];
    const wsIdx = i % 200;
    const recencyOffset = Math.floor(rng() * 10_000) * 1_000;
    const updatedAt = new Date(baseMs + recencyOffset).toISOString();
    const requiresAttention = i % 25 === 0;

    const agent = {
      id: `ag-${String(i).padStart(6, "0")}`,
      provider,
      model,
      cwd: `/Users/dev/${project}/wt-${wsIdx}`,
      workspaceId: `ws-${wsIdx}`,
      title: i % 6 === 0 ? `pre${w1}${w2}` : `${w1} ${w2} agent #${i}`,
      status,
      createdAt: "2026-06-01T00:00:00.000Z",
      updatedAt,
      lastUserMessageAt:
        i % 5 === 0 ? new Date(baseMs + recencyOffset + 60_000).toISOString() : null,
      attentionTimestamp: requiresAttention
        ? new Date(baseMs + recencyOffset + 15_000).toISOString()
        : null,
      requiresAttention,
      attentionReason: requiresAttention ? "approval" : null,
      background: i % 20 === 0,
      archivedAt: i % 15 === 0 ? updatedAt : null,
      labels: i % 3 === 0 ? { env: i % 2 === 0 ? "prod" : "staging", role: w1 } : {},
    } as AgentSnapshotPayload;

    const placement: ProjectPlacementPayload | null =
      i % 8 === 0
        ? null
        : ({
            projectKey: project,
            projectName: project.toUpperCase(),
            workspaceName: `${w1}-wt-${wsIdx}`,
            checkout: { currentBranch: `feat/${w2}-${wsIdx}` },
          } as ProjectPlacementPayload);

    out.push({ agent, project: placement });
  }

  return out;
}

// ---------------------------------------------------------------------------
// Benchmark runner
// ---------------------------------------------------------------------------

function benchSync(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i += 1) fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

const workspaceDatasets = new Map<number, WorkspaceDescriptorPayload[]>([
  [5_000, buildWorkspaces(5_000, 101)],
  [10_000, buildWorkspaces(10_000, 202)],
  [20_000, buildWorkspaces(20_000, 303)],
]);

const agentDatasets = new Map<
  number,
  Array<{ agent: AgentSnapshotPayload; project: ProjectPlacementPayload | null }>
>([
  [5_000, buildAgents(5_000, 404)],
  [10_000, buildAgents(10_000, 505)],
  [20_000, buildAgents(20_000, 606)],
]);

const workspaceScenarios: Array<{
  name: string;
  count: number;
  input: Parameters<typeof selectCompatWorkspaceMcpList>[1];
  warmup: number;
  runs: number;
}> = [
  {
    name: "ws 5k default + cwd, limit=50",
    count: 5_000,
    input: { cwd: "/Users/dev/paseo", limit: 50 },
    warmup: 2,
    runs: 7,
  },
  {
    name: "ws 5k text query + cwd, limit=50",
    count: 5_000,
    input: { query: "relay worker", cwd: "/Users/dev/paseo", limit: 50 },
    warmup: 2,
    runs: 7,
  },
  {
    name: "ws 10k default + cwd, limit=50",
    count: 10_000,
    input: { cwd: "/Users/dev/paseo", limit: 50 },
    warmup: 2,
    runs: 7,
  },
  {
    name: "ws 10k text query, limit=50",
    count: 10_000,
    input: { query: "relay", limit: 50 },
    warmup: 2,
    runs: 7,
  },
  {
    name: "ws 20k default + cwd, limit=50",
    count: 20_000,
    input: { cwd: "/Users/dev/paseo", limit: 50 },
    warmup: 1,
    runs: 5,
  },
  {
    name: "ws 20k text query + cwd, limit=50",
    count: 20_000,
    input: { query: "relay worker", cwd: "/Users/dev/paseo", limit: 50 },
    warmup: 1,
    runs: 5,
  },
];

const agentScenarios: Array<{
  name: string;
  count: number;
  input: Parameters<typeof selectCompatAgentMcpList>[1];
  warmup: number;
  runs: number;
}> = [
  {
    name: "agent 5k default + cwd, limit=50",
    count: 5_000,
    input: { cwd: "/Users/dev/paseo", limit: 50 },
    warmup: 2,
    runs: 7,
  },
  {
    name: "agent 5k text query + cwd, limit=50",
    count: 5_000,
    input: { query: "relay worker", cwd: "/Users/dev/paseo", limit: 50 },
    warmup: 2,
    runs: 7,
  },
  {
    name: "agent 10k default + cwd, limit=50",
    count: 10_000,
    input: { cwd: "/Users/dev/paseo", limit: 50 },
    warmup: 2,
    runs: 7,
  },
  {
    name: "agent 10k text query + labels, limit=50",
    count: 10_000,
    input: { query: "relay", labels: { env: "prod" }, limit: 50 },
    warmup: 2,
    runs: 7,
  },
  {
    name: "agent 20k default + cwd, limit=50",
    count: 20_000,
    input: { cwd: "/Users/dev/paseo", limit: 50 },
    warmup: 1,
    runs: 5,
  },
  {
    name: "agent 20k text query + cwd + statuses, limit=50",
    count: 20_000,
    input: {
      query: "relay worker",
      cwd: "/Users/dev/paseo",
      statuses: ["running", "idle", "error"],
      limit: 50,
    },
    warmup: 1,
    runs: 5,
  },
];

console.log("Server discovery-projections Compat Selectors Benchmark (median ms)");
console.log("=".repeat(88));

for (const scenario of workspaceScenarios) {
  const entries = workspaceDatasets.get(scenario.count)!;
  const baselineOut = baselineSelectCompatWorkspaceMcpList(entries, scenario.input);
  const optimizedOut = selectCompatWorkspaceMcpList(entries, scenario.input);
  assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

  const baseMs = benchSync(
    () => baselineSelectCompatWorkspaceMcpList(entries, scenario.input),
    scenario.warmup,
    scenario.runs,
  );
  const optMs = benchSync(
    () => selectCompatWorkspaceMcpList(entries, scenario.input),
    scenario.warmup,
    scenario.runs,
  );
  const speedup = baseMs / optMs;

  console.log(
    `${scenario.name.padEnd(48)} | base: ${baseMs.toFixed(2).padStart(7)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(6)}ms | ${speedup.toFixed(1).padStart(6)}x`,
  );
}

console.log("-".repeat(88));

for (const scenario of agentScenarios) {
  const entries = agentDatasets.get(scenario.count)!;
  const baselineOut = baselineSelectCompatAgentMcpList(entries, scenario.input);
  const optimizedOut = selectCompatAgentMcpList(entries, scenario.input);
  assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

  const baseMs = benchSync(
    () => baselineSelectCompatAgentMcpList(entries, scenario.input),
    scenario.warmup,
    scenario.runs,
  );
  const optMs = benchSync(
    () => selectCompatAgentMcpList(entries, scenario.input),
    scenario.warmup,
    scenario.runs,
  );
  const speedup = baseMs / optMs;

  console.log(
    `${scenario.name.padEnd(48)} | base: ${baseMs.toFixed(2).padStart(7)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(6)}ms | ${speedup.toFixed(1).padStart(6)}x`,
  );
}
