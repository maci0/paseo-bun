import assert from "node:assert/strict";
import { scoreTextFields } from "../paseo/packages/protocol/src/search/text-match.ts";
import type { StoredAgentRecord } from "../paseo/packages/server/src/server/agent/agent-storage.ts";
import type { ArchivedWorkspacePayload } from "../paseo/packages/server/src/server/messages.ts";
import {
  listArchivedWorkspaces,
  type WorkspaceArchiveListDependencies,
  type WorkspaceArchiveListQuery,
} from "../paseo/packages/server/src/server/workspace-archive-list.ts";
import {
  resolveProjectDisplayName,
  resolveWorkspaceDisplayName,
  type PersistedProjectRecord,
  type PersistedWorkspaceRecord,
} from "../paseo/packages/server/src/server/workspace-registry.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation of listArchivedWorkspaces
// ---------------------------------------------------------------------------

const BASELINE_MATCHED_AGENT_LIMIT = 4;

type ArchivedRecord = PersistedWorkspaceRecord & { archivedAt: string };

function baselineIsArchived(workspace: PersistedWorkspaceRecord): workspace is ArchivedRecord {
  return workspace.archivedAt !== null;
}

function baselineLatestArchiveFirst(left: ArchivedRecord, right: ArchivedRecord): number {
  return (
    right.archivedAt.localeCompare(left.archivedAt) ||
    left.workspaceId.localeCompare(right.workspaceId)
  );
}

function baselineLastUsedAt(agent: StoredAgentRecord): string {
  return agent.lastUserMessageAt ?? agent.createdAt;
}

async function baselineListWorkspaceAgents(
  dependencies: WorkspaceArchiveListDependencies,
  workspace: PersistedWorkspaceRecord,
): Promise<StoredAgentRecord[]> {
  const records = await dependencies.agentStorage.listByWorkspaces([workspace.workspaceId], {
    includeArchived: true,
  });
  return records
    .filter((agent) => !agent.internal && (workspace.background || !agent.background))
    .sort((left, right) => baselineLastUsedAt(right).localeCompare(baselineLastUsedAt(left)));
}

function baselineMatchArchivedWorkspace(input: {
  query: string;
  names: string[];
  agents: readonly StoredAgentRecord[];
}): { agents: StoredAgentRecord[] } | null {
  const matches = (fields: string[]) =>
    scoreTextFields(input.query, fields, { typoTolerant: true }) !== null;
  if (matches(input.names)) return { agents: [] };
  const agents = input.agents.filter((agent) => matches([...input.names, agent.title ?? ""]));
  return agents.length > 0 ? { agents } : null;
}

function baselineToPayload(input: {
  workspace: ArchivedRecord;
  projectName: string;
  agents: readonly StoredAgentRecord[];
  matched: readonly StoredAgentRecord[];
}): ArchivedWorkspacePayload {
  const latest = input.agents.slice(0, 1);
  const matched = input.matched.filter((agent) => agent !== latest[0]);
  return {
    workspaceId: input.workspace.workspaceId,
    projectId: input.workspace.projectId,
    projectName: input.projectName,
    name: resolveWorkspaceDisplayName(input.workspace),
    branch: input.workspace.branch,
    archivedAt: input.workspace.archivedAt,
    agents: [...latest, ...matched.slice(0, BASELINE_MATCHED_AGENT_LIMIT)].map((agent) => ({
      id: agent.id,
      title: agent.title ?? null,
      provider: agent.provider,
    })),
  };
}

async function baselineListArchivedWorkspaces({
  dependencies,
  request,
}: {
  dependencies: WorkspaceArchiveListDependencies;
  request: WorkspaceArchiveListQuery;
}): Promise<{ workspaces: ArchivedWorkspacePayload[]; hasMore: boolean }> {
  const projectNames = new Map(
    (await dependencies.listProjects()).map((project) => [
      project.projectId,
      resolveProjectDisplayName(project),
    ]),
  );
  const candidates = (await dependencies.listWorkspaces())
    .filter(baselineIsArchived)
    .filter(
      (workspace) =>
        projectNames.has(workspace.projectId) &&
        (request.includeBackground || !workspace.background) &&
        (!request.workspaceId || workspace.workspaceId === request.workspaceId),
    )
    .sort(baselineLatestArchiveFirst);

  const query = request.query?.trim();
  const workspaces: ArchivedWorkspacePayload[] = [];
  for (const workspace of candidates) {
    const projectName = projectNames.get(workspace.projectId)!;
    if (!query && workspaces.length === request.limit) return { workspaces, hasMore: true };
    const agents = await baselineListWorkspaceAgents(dependencies, workspace);
    const match = query
      ? baselineMatchArchivedWorkspace({
          query,
          names: [resolveWorkspaceDisplayName(workspace), projectName, workspace.branch ?? ""],
          agents,
        })
      : { agents: [] };
    if (!match) continue;
    if (workspaces.length === request.limit) return { workspaces, hasMore: true };
    workspaces.push(baselineToPayload({ workspace, projectName, agents, matched: match.agents }));
  }
  return { workspaces, hasMore: false };
}

// ---------------------------------------------------------------------------
// Synthetic workload builders (5k - 20k archived workspaces)
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TOPIC_WORDS = [
  "billing",
  "invoice",
  "relay",
  "worker",
  "cache",
  "ledger",
  "export",
  "cleanup",
  "sync",
  "socket",
  "queue",
  "parser",
  "router",
  "metric",
  "session",
  "branch",
];

const BASE_MS = Date.parse("2026-05-01T00:00:00.000Z");

function buildDataset(count: number, seed: number) {
  const rand = mulberry32(seed);
  const projects: PersistedProjectRecord[] = Array.from({ length: 12 }, (_, index) => ({
    projectId: `proj-${index}`,
    rootPath: `/repo/project-${index}`,
    kind: "git",
    displayName: `Project ${index} ${TOPIC_WORDS[index % TOPIC_WORDS.length]}`,
    projectKey: null,
    customName: index % 4 === 0 ? `Custom Project ${index}` : null,
    customIconRevision: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    archivedAt: null,
  }));

  const workspaces: PersistedWorkspaceRecord[] = [];
  const agentsByWorkspace = new Map<string, StoredAgentRecord[]>();

  for (let i = 0; i < count; i += 1) {
    const workspaceId = `ws-${String(i).padStart(6, "0")}`;
    const projectId =
      i % 50 === 0 ? "proj-removed" : `proj-${Math.floor(rand() * projects.length)}`;
    // Mix unique timestamps and occasional ties
    const bucket = Math.floor(rand() * Math.max(100, count / 4));
    const archivedAt = i % 25 === 0 ? null : new Date(BASE_MS + bucket * 1_000).toISOString();
    const background = i % 20 === 0;
    const w1 = TOPIC_WORDS[Math.floor(rand() * TOPIC_WORDS.length)]!;
    const w2 = TOPIC_WORDS[Math.floor(rand() * TOPIC_WORDS.length)]!;
    const isRareName = i % 400 === 7;
    const title = isRareName ? `Quantum ${w1} audit` : `${w1} ${w2} ${i}`;

    workspaces.push({
      workspaceId,
      projectId,
      cwd: `/repo/${projectId}/${workspaceId}`,
      kind: "worktree",
      displayName: title,
      title,
      branch: i % 3 === 0 ? `feat/${w1}-${i}` : null,
      worktreeRoot: null,
      baseBranch: null,
      isPaseoOwnedWorktree: false,
      mainRepoRoot: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      archivedAt,
      autoArchivedChangeRequestUrl: null,
      pinnedAt: null,
      metadata: {},
      background,
    });

    const agentCount = 4 + (i % 7); // 4..10 agents per workspace
    const agents: StoredAgentRecord[] = [];
    for (let a = 0; a < agentCount; a += 1) {
      const aw1 = TOPIC_WORDS[Math.floor(rand() * TOPIC_WORDS.length)]!;
      const aw2 = TOPIC_WORDS[Math.floor(rand() * TOPIC_WORDS.length)]!;
      const isRareAgent = i % 500 === 13 && a === 2;
      const ts = new Date(BASE_MS - (a * 17 + (i % 5)) * 60_000).toISOString();
      agents.push({
        id: `${workspaceId}-ag-${a}`,
        provider: a % 2 === 0 ? "codex" : "claude",
        cwd: `/repo/${projectId}/${workspaceId}`,
        workspaceId,
        createdAt: ts,
        updatedAt: ts,
        lastUserMessageAt: a % 3 === 0 ? null : ts,
        title: isRareAgent ? "Forensic reconciliation pass" : `${aw1} ${aw2} chat ${a}`,
        labels: {},
        metadata: {},
        lastStatus: "closed",
        internal: a === 0 && i % 10 === 0,
        background: background || (a === 1 && i % 8 === 0),
        archivedAt,
      });
    }
    agentsByWorkspace.set(workspaceId, agents);
  }

  const dependencies: WorkspaceArchiveListDependencies = {
    listProjects: async () => projects,
    listWorkspaces: async () => workspaces,
    agentStorage: {
      listByWorkspaces: async (workspaceIds) => {
        const out: StoredAgentRecord[] = [];
        for (let i = 0; i < workspaceIds.length; i += 1) {
          const rows = agentsByWorkspace.get(workspaceIds[i]!);
          if (rows) out.push(...rows);
        }
        return out;
      },
    },
  };

  return { dependencies };
}

async function benchAsync(
  fn: () => Promise<unknown>,
  warmup: number,
  runs: number,
): Promise<number> {
  for (let i = 0; i < warmup; i += 1) await fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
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
  request: WorkspaceArchiveListQuery;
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
    name: "5k !query, limit=50",
    count: 5_000,
    request: { limit: 50 },
    warmup: 2,
    runs: 7,
  },
  {
    name: "5k query (workspace name), limit=20",
    count: 5_000,
    request: { limit: 20, query: "quantum audit" },
    warmup: 2,
    runs: 7,
  },
  {
    name: "5k query (rare agent title), limit=20",
    count: 5_000,
    request: { limit: 20, query: "forensic reconciliation" },
    warmup: 2,
    runs: 7,
  },
  {
    name: "10k !query, limit=50",
    count: 10_000,
    request: { limit: 50 },
    warmup: 2,
    runs: 7,
  },
  {
    name: "10k query (workspace name), limit=20",
    count: 10_000,
    request: { limit: 20, query: "quantum audit" },
    warmup: 1,
    runs: 5,
  },
  {
    name: "10k query (rare agent title), limit=20",
    count: 10_000,
    request: { limit: 20, query: "forensic reconciliation" },
    warmup: 1,
    runs: 5,
  },
  {
    name: "20k !query, limit=50",
    count: 20_000,
    request: { limit: 50 },
    warmup: 1,
    runs: 5,
  },
  {
    name: "20k query (workspace name), limit=20",
    count: 20_000,
    request: { limit: 20, query: "quantum audit" },
    warmup: 1,
    runs: 5,
  },
  {
    name: "20k query (rare agent title), limit=20",
    count: 20_000,
    request: { limit: 20, query: "forensic reconciliation" },
    warmup: 1,
    runs: 5,
  },
];

console.log("Server listArchivedWorkspaces Benchmark (median ms)");
console.log("=".repeat(88));

for (const scenario of scenarios) {
  const { dependencies } = datasets.get(scenario.count)!;
  const baselineOut = await baselineListArchivedWorkspaces({
    dependencies,
    request: scenario.request,
  });
  const optimizedOut = await listArchivedWorkspaces({
    dependencies,
    request: scenario.request,
  });
  assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

  const baseMs = await benchAsync(
    () => baselineListArchivedWorkspaces({ dependencies, request: scenario.request }),
    scenario.warmup,
    scenario.runs,
  );
  const optMs = await benchAsync(
    () => listArchivedWorkspaces({ dependencies, request: scenario.request }),
    scenario.warmup,
    scenario.runs,
  );
  const speedup = baseMs / optMs;

  console.log(
    `${scenario.name.padEnd(42)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
  );
}
