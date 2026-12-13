import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  selectTopKEntries,
  selectWorkspaceMarkUnreadCandidate,
} from "../paseo/packages/server/src/server/session.ts";
import { resolveWorkspaceRootAgent } from "../paseo/packages/server/src/server/workspace-directory.ts";
import type { AgentSnapshotPayload } from "../paseo/packages/protocol/src/messages.ts";

// ---------------------------------------------------------------------------
// Harness helpers
// ---------------------------------------------------------------------------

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

function report(label: string, baseMs: number, optMs: number): void {
  const speedup = baseMs / Math.max(optMs, 0.0001);
  console.log(
    `${label.padEnd(44)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(7)}ms | ${speedup.toFixed(1).padStart(7)}x`,
  );
}

// ---------------------------------------------------------------------------
// 1. forwardAgentStream fan-out: O(S + C*S) vs O(S_agent + C)
// ---------------------------------------------------------------------------

interface BenchSubscription {
  id: string;
  source: object;
  agentIds: Set<string>;
}

interface BenchClientSource {
  source: object;
  modern: boolean;
  selective: boolean;
}

function setupFanoutScenario(subCount: number, clientCount: number, agentCount: number) {
  const clients: BenchClientSource[] = [];
  const clientSources = new Map<object, { modern: boolean; selective: boolean }>();
  for (let i = 0; i < clientCount; i++) {
    const source = { id: i };
    // Mix of modern, selective, and legacy clients (25% legacy)
    const modern = i % 4 === 0 || i % 4 === 1;
    const selective = i % 4 === 2;
    clients.push({ source, modern, selective });
    clientSources.set(source, { modern, selective });
  }

  const timelineSubscriptions = new Map<string, BenchSubscription>();
  const timelineSubscriptionsByAgentId = new Map<string, Set<BenchSubscription>>();
  for (let i = 0; i < subCount; i++) {
    const client = clients[i % clientCount]!;
    const agentIds = new Set<string>([
      `agent-${i % agentCount}`,
      `agent-${(i * 7 + 3) % agentCount}`,
    ]);
    const entry: BenchSubscription = { id: `sub-${i}`, source: client.source, agentIds };
    timelineSubscriptions.set(entry.id, entry);
    for (const agentId of agentIds) {
      let bucket = timelineSubscriptionsByAgentId.get(agentId);
      if (!bucket) {
        bucket = new Set();
        timelineSubscriptionsByAgentId.set(agentId, bucket);
      }
      bucket.add(entry);
    }
  }

  const eventAgentIds = Array.from({ length: 200 }, (_, i) => `agent-${(i * 13) % agentCount}`);
  return { clientSources, timelineSubscriptions, timelineSubscriptionsByAgentId, eventAgentIds };
}

function baselineForwardAgentStreamBatch(
  scenario: ReturnType<typeof setupFanoutScenario>,
): number[] {
  const delivered: number[] = [];
  for (let e = 0; e < scenario.eventAgentIds.length; e++) {
    const agentId = scenario.eventAgentIds[e]!;
    for (const subscription of scenario.timelineSubscriptions.values()) {
      if (!subscription.agentIds.has(agentId)) continue;
      delivered.push((subscription.source as { id: number }).id);
    }
    for (const [source, { modern, selective }] of scenario.clientSources) {
      if (modern || selective) continue;
      const alreadyDelivered = [...scenario.timelineSubscriptions.values()].some(
        (subscription) => subscription.source === source && subscription.agentIds.has(agentId),
      );
      if (!alreadyDelivered) {
        delivered.push((source as { id: number }).id);
      }
    }
  }
  return delivered;
}

function optimizedForwardAgentStreamBatch(
  scenario: ReturnType<typeof setupFanoutScenario>,
): number[] {
  const delivered: number[] = [];
  for (let e = 0; e < scenario.eventAgentIds.length; e++) {
    const agentId = scenario.eventAgentIds[e]!;
    const matchingSubscriptions = scenario.timelineSubscriptionsByAgentId.get(agentId);
    let subscribedSources: Set<object> | undefined;
    if (matchingSubscriptions) {
      for (const subscription of matchingSubscriptions) {
        if (scenario.clientSources.size > 0) {
          subscribedSources ??= new Set();
          subscribedSources.add(subscription.source);
        }
        delivered.push((subscription.source as { id: number }).id);
      }
    }
    for (const [source, { modern, selective }] of scenario.clientSources) {
      if (modern || selective) continue;
      if (!subscribedSources?.has(source)) {
        delivered.push((source as { id: number }).id);
      }
    }
  }
  return delivered;
}

// ---------------------------------------------------------------------------
// 2. listSortedFetchAgentsEntries: O(M log M) full sort vs O(M log K) top-K heap
// ---------------------------------------------------------------------------

interface BenchAgentEntry {
  id: string;
  updatedAt: string;
  updatedAtMs: number;
}

function makeAgentEntries(count: number): BenchAgentEntry[] {
  const baseMs = Date.parse("2026-01-01T00:00:00.000Z");
  return Array.from({ length: count }, (_, i) => {
    const ms = baseMs + ((i * 7919) % 100_000) * 1000;
    return {
      id: `agent-${String(i).padStart(5, "0")}`,
      updatedAt: new Date(ms).toISOString(),
      updatedAtMs: ms,
    };
  });
}

function compareAgentEntries(left: BenchAgentEntry, right: BenchAgentEntry): number {
  const diff = right.updatedAtMs - left.updatedAtMs;
  if (diff !== 0) return diff;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function baselineListSorted(entries: readonly BenchAgentEntry[], limit: number): BenchAgentEntry[] {
  const copy = [...entries];
  copy.sort(compareAgentEntries);
  return copy.slice(0, limit);
}

// ---------------------------------------------------------------------------
// 3. handleProjectMutationForSubscription: O(W^2) includes() vs O(W) Set
// ---------------------------------------------------------------------------

function setupProjectMutationScenario(workspaceCount: number) {
  const activeWorkspaces = Array.from({ length: workspaceCount }, (_, i) => ({
    workspaceId: `ws-${i}`,
    deferred: i % 10 === 0,
  }));
  const lastEmittedByWorkspaceId = new Map<
    string,
    | { kind: "upsert"; workspace: { projectId: string } }
    | { kind: "remove"; emptyProject?: { projectId: string } }
  >();
  for (let i = 0; i < workspaceCount; i++) {
    if (i % 2 === 0) {
      lastEmittedByWorkspaceId.set(`ws-${i}`, {
        kind: "upsert",
        workspace: { projectId: "proj-1" },
      });
    }
  }
  for (let i = 0; i < workspaceCount; i++) {
    lastEmittedByWorkspaceId.set(`ws-archived-${i}`, {
      kind: "remove",
      emptyProject: { projectId: "proj-1" },
    });
  }
  return { activeWorkspaces, lastEmittedByWorkspaceId };
}

function baselineProjectRemove(scenario: ReturnType<typeof setupProjectMutationScenario>) {
  const projectWorkspaceIds = scenario.activeWorkspaces
    .filter((w) => !w.deferred)
    .map((w) => w.workspaceId);
  for (const [workspaceId, update] of scenario.lastEmittedByWorkspaceId) {
    const projectId =
      update.kind === "upsert" ? update.workspace.projectId : update.emptyProject?.projectId;
    if (projectId === "proj-1" && !projectWorkspaceIds.includes(workspaceId)) {
      projectWorkspaceIds.push(workspaceId);
    }
  }
  const visibleWorkspaceIds = projectWorkspaceIds.filter((workspaceId) => {
    const lastEmitted = scenario.lastEmittedByWorkspaceId.get(workspaceId);
    return (
      lastEmitted?.kind === "upsert" ||
      (lastEmitted?.kind === "remove" && lastEmitted.emptyProject?.projectId === "proj-1")
    );
  });
  return {
    allIds: projectWorkspaceIds,
    updateIds: [...new Set(visibleWorkspaceIds)],
  };
}

function optimizedProjectRemove(scenario: ReturnType<typeof setupProjectMutationScenario>) {
  const projectWorkspaceIds = new Set<string>();
  for (const w of scenario.activeWorkspaces) {
    if (!w.deferred) {
      projectWorkspaceIds.add(w.workspaceId);
    }
  }
  for (const [workspaceId, update] of scenario.lastEmittedByWorkspaceId) {
    const projectId =
      update.kind === "upsert" ? update.workspace.projectId : update.emptyProject?.projectId;
    if (projectId === "proj-1") {
      projectWorkspaceIds.add(workspaceId);
    }
  }
  const updateIds = new Set<string>();
  for (const workspaceId of projectWorkspaceIds) {
    const lastEmitted = scenario.lastEmittedByWorkspaceId.get(workspaceId);
    if (
      lastEmitted?.kind === "upsert" ||
      (lastEmitted?.kind === "remove" && lastEmitted.emptyProject?.projectId === "proj-1")
    ) {
      updateIds.add(workspaceId);
    }
  }
  return {
    allIds: [...projectWorkspaceIds],
    updateIds: [...updateIds],
  };
}

// ---------------------------------------------------------------------------
// 4. workspace.mark_unread: 6 chained filters + sort vs single-pass max scan
// ---------------------------------------------------------------------------

function makeMarkUnreadAgents(count: number): AgentSnapshotPayload[] {
  const baseMs = Date.parse("2026-01-01T00:00:00.000Z");
  const statuses: AgentSnapshotPayload["status"][] = ["idle", "closed", "error", "running"];
  return Array.from({ length: count }, (_, i) => {
    const ts = new Date(baseMs + ((i * 997) % 10_000) * 1000).toISOString();
    return {
      id: `agent-${String(i).padStart(5, "0")}`,
      provider: "claude",
      cwd: "/tmp/ws",
      status: statuses[i % statuses.length]!,
      createdAt: ts,
      updatedAt: ts,
      lastActivityAt: ts,
      capabilities: {
        supportsStreaming: true,
        supportsSessionPersistence: true,
        supportsDynamicModes: false,
        supportsMcpServers: false,
        supportsReasoningStream: false,
        supportsToolInvocations: true,
      },
      currentModeId: null,
      availableModes: [],
      pendingPermissions: i % 11 === 0 ? [{ id: "p1", name: "Bash", kind: "tool" }] : [],
      persistence: null,
      runtimeInfo: { provider: "claude", sessionId: null, model: null, modeId: null },
      title: `Agent ${i}`,
      labels: {},
      workspaceId: i % 13 === 0 ? "ws-other" : "ws-1",
      requiresAttention: i % 7 === 0,
      archivedAt: i % 9 === 0 ? ts : undefined,
      background: i % 8 === 0,
    } as AgentSnapshotPayload;
  });
}

function baselineMarkUnreadCandidate(agents: readonly AgentSnapshotPayload[], workspaceId: string) {
  const agentsById = new Map(agents.map((agent) => [agent.id, agent] as const));
  const candidates = agents
    .filter((agent) => !agent.archivedAt && !agent.background)
    .filter((agent) => agent.workspaceId === workspaceId)
    .filter((agent) => resolveWorkspaceRootAgent(agent, agentsById)?.id === agent.id)
    .filter(
      (agent) => agent.status === "idle" || agent.status === "closed" || agent.status === "error",
    )
    .filter((agent) => agent.requiresAttention !== true)
    .filter((agent) => (agent.pendingPermissions?.length ?? 0) === 0)
    .sort(
      (left, right) =>
        right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id),
    );
  return candidates[0]?.id ?? null;
}

function optimizedMarkUnreadCandidate(
  agents: readonly AgentSnapshotPayload[],
  workspaceId: string,
) {
  const agentsById = new Map<string, AgentSnapshotPayload>();
  for (const agent of agents) {
    agentsById.set(agent.id, agent);
  }
  return selectWorkspaceMarkUnreadCandidate(agentsById, workspaceId)?.id ?? null;
}

// ---------------------------------------------------------------------------
// Run all benchmarks
// ---------------------------------------------------------------------------

function main(): void {
  console.log("Server Session Hot-Paths Benchmark (median ms)");
  console.log("=".repeat(90));

  // 1. forwardAgentStream fan-out
  for (const [subs, clients] of [
    [200, 80],
    [500, 200],
  ] as const) {
    const scenario = setupFanoutScenario(subs, clients, 100);
    const baseOut = baselineForwardAgentStreamBatch(scenario);
    const optOut = optimizedForwardAgentStreamBatch(scenario);
    assert.deepEqual(optOut, baseOut, `forwardAgentStream mismatch for S=${subs}, C=${clients}`);
    const baseMs = benchSync(() => baselineForwardAgentStreamBatch(scenario), 2, 7);
    const optMs = benchSync(() => optimizedForwardAgentStreamBatch(scenario), 2, 7);
    report(`forwardAgentStream (S=${subs}, C=${clients})`, baseMs, optMs);
  }

  // 2. listSortedFetchAgentsEntries top-K
  for (const [count, limit] of [
    [2_000, 20],
    [10_000, 50],
  ] as const) {
    const entries = makeAgentEntries(count);
    const baseOut = baselineListSorted(entries, limit);
    const optOut = selectTopKEntries(entries, limit, compareAgentEntries);
    assert.deepEqual(optOut, baseOut, `selectTopKEntries mismatch for M=${count}, K=${limit}`);
    const baseMs = benchSync(() => baselineListSorted(entries, limit), 2, 7);
    const optMs = benchSync(() => selectTopKEntries(entries, limit, compareAgentEntries), 2, 7);
    report(`listSortedFetchAgents (M=${count}, K=${limit})`, baseMs, optMs);
  }

  // 3. handleProjectMutationForSubscription
  for (const count of [500, 2_000] as const) {
    const scenario = setupProjectMutationScenario(count);
    const baseOut = baselineProjectRemove(scenario);
    const optOut = optimizedProjectRemove(scenario);
    assert.deepEqual(optOut, baseOut, `handleProjectMutation mismatch for W=${count}`);
    const baseMs = benchSync(() => baselineProjectRemove(scenario), 2, 7);
    const optMs = benchSync(() => optimizedProjectRemove(scenario), 2, 7);
    report(`handleProjectMutation (W=${count})`, baseMs, optMs);
  }

  // 4. workspace.mark_unread
  for (const count of [500, 2_000] as const) {
    const agents = makeMarkUnreadAgents(count);
    const baseOut = baselineMarkUnreadCandidate(agents, "ws-1");
    const optOut = optimizedMarkUnreadCandidate(agents, "ws-1");
    assert.deepEqual(optOut, baseOut, `workspace.mark_unread mismatch for N=${count}`);
    const baseMs = benchSync(() => baselineMarkUnreadCandidate(agents, "ws-1"), 2, 7);
    const optMs = benchSync(() => optimizedMarkUnreadCandidate(agents, "ws-1"), 2, 7);
    report(`workspace.mark_unread (N=${count})`, baseMs, optMs);
  }
}

main();
