import assert from "node:assert/strict";
import type {
  AgentSnapshotPayload,
  SessionOutboundMessage,
} from "../paseo/packages/protocol/src/messages";
import {
  deriveAgentStateBucket,
  getWorkspaceStateBucketPriority,
} from "../paseo/packages/protocol/src/agent-state-bucket";
import { LegacyWorkspaces } from "../paseo/packages/client/src/connection/legacy-workspaces";

type AgentEntry = Extract<
  SessionOutboundMessage,
  { type: "fetch_agents_response" }
>["payload"]["entries"][number];
type Workspace = Extract<
  SessionOutboundMessage,
  { type: "fetch_workspaces_response" }
>["payload"]["entries"][number];
type WorkspaceUpdate = Extract<SessionOutboundMessage, { type: "workspace_update" }>;

function legacyWorkspaceId(value: string): string {
  return value.trim().replace(/\\/g, "/").replace(/\/+$/, "") || "/";
}

function baselineWorkspaceId(entry: AgentEntry): string {
  return entry.agent.workspaceId ?? legacyWorkspaceId(entry.project.checkout.cwd);
}

function baselineWorkspaceKind(
  checkout: AgentEntry["project"]["checkout"],
): Workspace["workspaceKind"] {
  if (!checkout.isGit) return "directory";
  if (checkout.isPaseoOwnedWorktree) return "worktree";
  return "checkout";
}

function baselineWorkspaceName(entry: AgentEntry, id: string): string {
  const name = entry.project.workspaceName?.trim();
  if (name) return name;
  const branch = entry.project.checkout.currentBranch?.trim();
  if (branch && branch !== "HEAD") return branch;
  return id.slice(id.lastIndexOf("/") + 1);
}

function baselineGitRuntime(checkout: AgentEntry["project"]["checkout"]): Workspace["gitRuntime"] {
  if (!checkout.isGit) return null;
  return {
    currentBranch: checkout.currentBranch,
    remoteUrl: checkout.remoteUrl,
    isPaseoOwnedWorktree: checkout.isPaseoOwnedWorktree,
    isDirty: null,
    aheadBehind: null,
    aheadOfOrigin: null,
    behindOfOrigin: null,
  };
}

class BaselineLegacyWorkspaces {
  private readonly agents = new Map<string, AgentEntry>();

  read(entries: AgentEntry[], reset: boolean): Workspace[] {
    if (reset) this.agents.clear();
    for (const entry of entries) this.agents.set(entry.agent.id, entry);
    const pageIds = new Set(entries.map(baselineWorkspaceId));
    return [...this.workspaces().values()].filter((workspace) => pageIds.has(workspace.id));
  }

  update(message: SessionOutboundMessage): WorkspaceUpdate[] {
    if (message.type !== "agent_update") return [];
    const before = this.workspaces();
    const update = message.payload;
    if (update.kind === "remove") this.agents.delete(update.agentId);
    else {
      const project = update.project ?? this.agents.get(update.agent.id)?.project;
      if (update.agent.archivedAt) this.agents.delete(update.agent.id);
      else if (project) this.agents.set(update.agent.id, { agent: update.agent, project });
    }
    const after = this.workspaces();
    const changes: WorkspaceUpdate[] = [];
    for (const [id, workspace] of after) {
      if (JSON.stringify(before.get(id)) !== JSON.stringify(workspace))
        changes.push({ type: "workspace_update", payload: { kind: "upsert", workspace } });
    }
    for (const id of before.keys())
      if (!after.has(id))
        changes.push({ type: "workspace_update", payload: { kind: "remove", id } });
    return changes;
  }

  private workspaces(): Map<string, Workspace> {
    const workspaces = new Map<string, Workspace>();
    for (const entry of this.agents.values()) {
      const { agent, project } = entry;
      const { checkout } = project;
      const id = baselineWorkspaceId(entry);
      const status = deriveAgentStateBucket({
        status: agent.status,
        pendingPermissionCount: agent.pendingPermissions.length,
        requiresAttention: agent.requiresAttention,
        attentionReason: agent.attentionReason,
        backgroundWork: agent.backgroundWork,
      });
      const existing = workspaces.get(id);
      if (
        existing &&
        getWorkspaceStateBucketPriority(existing.status) <= getWorkspaceStateBucketPriority(status)
      )
        continue;
      workspaces.set(id, {
        id,
        projectId: project.projectKey,
        projectDisplayName: project.projectName,
        projectCustomName: null,
        projectRootPath: checkout.mainRepoRoot ?? checkout.worktreeRoot ?? checkout.cwd,
        workspaceDirectory: checkout.cwd,
        projectKind: checkout.isGit ? "git" : "non_git",
        workspaceKind: baselineWorkspaceKind(checkout),
        name: baselineWorkspaceName(entry, id),
        title: null,
        status,
        statusEnteredAt: agent.attentionTimestamp ?? agent.updatedAt,
        activityAt: agent.updatedAt,
        archivingAt: null,
        diffStat: null,
        scripts: [],
        gitRuntime: baselineGitRuntime(checkout),
        githubRuntime: null,
        project,
      });
    }
    return workspaces;
  }
}

const CAPABILITIES: AgentSnapshotPayload["capabilities"] = {
  supportsStreaming: true,
  supportsSessionPersistence: true,
  supportsDynamicModes: true,
  supportsMcpServers: true,
  supportsReasoningStream: true,
  supportsToolInvocations: true,
};

function buildCatalog(
  agentCount: number,
  workspaceCount: number,
): {
  entries: AgentEntry[];
  projects: AgentEntry["project"][];
} {
  const projects: AgentEntry["project"][] = [];
  for (let w = 0; w < workspaceCount; w++) {
    const cwd = `/repo/proj-${w % 50}/ws-${w}`;
    projects.push({
      projectKey: `/repo/proj-${w % 50}`,
      projectName: `proj-${w % 50}`,
      workspaceName: w % 3 === 0 ? `ws-${w}` : null,
      checkout: {
        cwd,
        isGit: true,
        currentBranch: `branch-${w % 10}`,
        remoteUrl: `git@example.com:org/proj-${w % 50}.git`,
        worktreeRoot: cwd,
        isPaseoOwnedWorktree: w % 4 === 0,
        mainRepoRoot: `/repo/proj-${w % 50}`,
      },
    });
  }

  const statuses: AgentSnapshotPayload["status"][] = ["idle", "running", "error"];
  const entries: AgentEntry[] = [];
  for (let i = 0; i < agentCount; i++) {
    const wsIdx = i % workspaceCount;
    const project = projects[wsIdx]!;
    const cwd = project.checkout.cwd;
    const status = statuses[i % 3]!;
    const requiresAttention = i % 17 === 0;
    const updatedAt = `2026-06-18T10:${String(Math.floor(i / 60) % 60).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`;
    entries.push({
      agent: {
        id: `agent-${i}`,
        provider: "claude",
        cwd,
        workspaceId: cwd,
        model: null,
        createdAt: updatedAt,
        updatedAt,
        lastUserMessageAt: null,
        status,
        capabilities: CAPABILITIES,
        currentModeId: null,
        availableModes: [],
        pendingPermissions: [],
        persistence: null,
        title: null,
        labels: {},
        requiresAttention,
        attentionReason: requiresAttention ? "finished" : null,
        attentionTimestamp: requiresAttention ? updatedAt : null,
      },
      project,
    });
  }
  return { entries, projects };
}

function buildUpdateStream(
  agentCount: number,
  workspaceCount: number,
  updateCount: number,
  projects: AgentEntry["project"][],
): SessionOutboundMessage[] {
  let seed = 0x12345678;
  const nextInt = (max: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % max;
  };
  const statuses: AgentSnapshotPayload["status"][] = ["idle", "running", "error"];
  const messages: SessionOutboundMessage[] = [];
  for (let i = 0; i < updateCount; i++) {
    const op = nextInt(100);
    const agentIdx = nextInt(agentCount);
    const agentId = `agent-${agentIdx}`;
    if (op < 10) {
      messages.push({ type: "agent_update", payload: { kind: "remove", agentId } });
      continue;
    }
    const wsIdx = op < 20 ? nextInt(workspaceCount) : agentIdx % workspaceCount;
    const project = projects[wsIdx]!;
    const cwd = project.checkout.cwd;
    const status = statuses[nextInt(statuses.length)]!;
    const requiresAttention = nextInt(8) === 0;
    const updatedAt = `2026-06-18T11:${String(Math.floor(i / 60) % 60).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`;
    messages.push({
      type: "agent_update",
      payload: {
        kind: "upsert",
        agent: {
          id: agentId,
          provider: "claude",
          cwd,
          workspaceId: cwd,
          model: null,
          createdAt: updatedAt,
          updatedAt,
          lastUserMessageAt: null,
          status,
          capabilities: CAPABILITIES,
          currentModeId: null,
          availableModes: [],
          pendingPermissions: [],
          persistence: null,
          title: null,
          labels: {},
          requiresAttention,
          attentionReason: requiresAttention ? "finished" : null,
          attentionTimestamp: requiresAttention ? updatedAt : null,
          ...(op >= 10 && op < 14 ? { archivedAt: updatedAt } : {}),
        },
        ...(op % 3 === 0 ? {} : { project }),
      },
    });
  }
  return messages;
}

function formatSpeedup(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "∞x";
  return `${(beforeMs / afterMs).toFixed(2)}x`;
}

function measureMedian(rounds: number, fn: () => unknown): number {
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
// 1. Exact equivalence verification
// ---------------------------------------------------------------------------
{
  const { entries, projects } = buildCatalog(2_000, 200);
  const updates = buildUpdateStream(2_000, 200, 500, projects);
  const base = new BaselineLegacyWorkspaces();
  const opt = new LegacyWorkspaces((v) => v as AgentSnapshotPayload);

  assert.deepEqual(opt.read(entries, true), base.read(entries, true));
  for (let i = 0; i < updates.length; i++) {
    assert.deepEqual(opt.update(updates[i]!), base.update(updates[i]!), `update mismatch at ${i}`);
  }
  const page = entries.slice(100, 150);
  assert.deepEqual(opt.read(page, false), base.read(page, false));
  console.log(
    "Equivalence check passed (2,000 agents, 200 workspaces, 500 updates + paginated read).",
  );
}

// ---------------------------------------------------------------------------
// 2. update() benchmark: 10k agents / 1k workspaces / 1k updates
// ---------------------------------------------------------------------------
console.log("\n=== LegacyWorkspaces.update() ===");
{
  const { entries, projects } = buildCatalog(10_000, 1_000);
  const updates = buildUpdateStream(10_000, 1_000, 1_000, projects);

  // Measure only the update() loop cleanly without read() setup
  const runUpdateLoop = (useBaseline: boolean) => {
    const ws = useBaseline
      ? new BaselineLegacyWorkspaces()
      : new LegacyWorkspaces((v) => v as AgentSnapshotPayload);
    ws.read(entries, true);
    const start = performance.now();
    let emitted = 0;
    for (let i = 0; i < updates.length; i++) emitted += ws.update(updates[i]!).length;
    return { elapsed: performance.now() - start, emitted };
  };

  // Warmup
  runUpdateLoop(true);
  runUpdateLoop(false);

  const baseSamples: number[] = [];
  const optSamples: number[] = [];
  let baseEmitted = 0;
  let optEmitted = 0;
  for (let r = 0; r < 3; r++) {
    const b = runUpdateLoop(true);
    const o = runUpdateLoop(false);
    baseSamples.push(b.elapsed);
    optSamples.push(o.elapsed);
    baseEmitted = b.emitted;
    optEmitted = o.emitted;
  }
  assert.equal(optEmitted, baseEmitted);
  baseSamples.sort((a, b) => a - b);
  optSamples.sort((a, b) => a - b);
  const bMed = baseSamples[1]!;
  const oMed = optSamples[1]!;
  console.log(
    `10k agents / 1k workspaces / 1,000 updates: baseline ${bMed.toFixed(2)} ms -> optimized ${oMed.toFixed(2)} ms (${formatSpeedup(bMed, oMed)})`,
  );
}

// ---------------------------------------------------------------------------
// 3. update() benchmark: 100k agents / 10k workspaces
// ---------------------------------------------------------------------------
{
  const { entries, projects } = buildCatalog(100_000, 10_000);
  const updates50 = buildUpdateStream(100_000, 10_000, 50, projects);
  const updates10k = buildUpdateStream(100_000, 10_000, 10_000, projects);

  const baseWs = new BaselineLegacyWorkspaces();
  baseWs.read(entries, true);
  const baseStart = performance.now();
  let baseEmitted = 0;
  for (let i = 0; i < updates50.length; i++) baseEmitted += baseWs.update(updates50[i]!).length;
  const base50Ms = performance.now() - baseStart;

  const optWs50 = new LegacyWorkspaces((v) => v as AgentSnapshotPayload);
  optWs50.read(entries, true);
  const opt50Start = performance.now();
  let optEmitted = 0;
  for (let i = 0; i < updates50.length; i++) optEmitted += optWs50.update(updates50[i]!).length;
  const opt50Ms = performance.now() - opt50Start;
  assert.equal(optEmitted, baseEmitted);

  const optWs10k = new LegacyWorkspaces((v) => v as AgentSnapshotPayload);
  optWs10k.read(entries, true);
  const opt10kStart = performance.now();
  let opt10kEmitted = 0;
  for (let i = 0; i < updates10k.length; i++)
    opt10kEmitted += optWs10k.update(updates10k[i]!).length;
  const opt10kMs = performance.now() - opt10kStart;

  console.log(
    `100k agents / 10k workspaces / 50 updates: baseline ${base50Ms.toFixed(2)} ms -> optimized ${opt50Ms.toFixed(2)} ms (${formatSpeedup(base50Ms, opt50Ms)})`,
  );
  console.log(
    `100k agents / 10k workspaces / 10,000 updates (optimized): ${opt10kMs.toFixed(2)} ms (${opt10kEmitted} events; projected baseline ~${((base50Ms / 50) * 10_000).toFixed(0)} ms)`,
  );
}

// ---------------------------------------------------------------------------
// 4. read() paginated benchmark: 10k & 100k agents, 100 paginated reads (50 entries/page)
// ---------------------------------------------------------------------------
console.log("\n=== LegacyWorkspaces.read(page, false) ===");
for (const [agentCount, workspaceCount, pages] of [
  [10_000, 1_000, 100],
  [100_000, 10_000, 20],
] as const) {
  const { entries } = buildCatalog(agentCount, workspaceCount);
  const pageSlices = Array.from({ length: pages }, (_, p) =>
    entries.slice((p * 50) % (agentCount - 50), ((p * 50) % (agentCount - 50)) + 50),
  );

  const baseWs = new BaselineLegacyWorkspaces();
  baseWs.read(entries, true);
  const optWs = new LegacyWorkspaces((v) => v as AgentSnapshotPayload);
  optWs.read(entries, true);

  const baseMs = measureMedian(3, () => {
    let total = 0;
    for (let p = 0; p < pageSlices.length; p++) total += baseWs.read(pageSlices[p]!, false).length;
    return total;
  });
  const optMs = measureMedian(3, () => {
    let total = 0;
    for (let p = 0; p < pageSlices.length; p++) total += optWs.read(pageSlices[p]!, false).length;
    return total;
  });
  console.log(
    `${agentCount.toLocaleString()} agents / ${workspaceCount.toLocaleString()} workspaces / ${pages} paginated reads (50 entries): baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}
