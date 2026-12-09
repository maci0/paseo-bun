import assert from "node:assert/strict";
import equal from "../paseo/node_modules/fast-deep-equal/index.js";
import type {
  AggregatedAgent,
  AggregatedAgentHost,
} from "../paseo/packages/app/src/hooks/use-aggregated-agents.ts";
import type { Agent } from "../paseo/packages/app/src/stores/session-store.ts";

// `use-aggregated-agents.ts` imports React/runtime/store modules used only by the
// hook wrapper (which pull in platform-suffixed / React Native modules). Stub them
// so Bun can execute the pure `aggregateAgents` export directly.
Bun.plugin({
  name: "stub-hook-deps",
  setup(build) {
    build.onLoad({ filter: /\/packages\/app\/src\/stores\/session-store\.ts$/ }, () => ({
      contents: "export const useSessionStore = () => ({});",
      loader: "js",
    }));
    build.onLoad({ filter: /\/packages\/app\/src\/runtime\/host-runtime\.ts$/ }, () => ({
      contents: "export const getHostRuntimeStore = () => ({}); export const useHosts = () => [];",
      loader: "js",
    }));
    build.onLoad({ filter: /\/packages\/app\/src\/hooks\/use-directory-demand\.ts$/ }, () => ({
      contents: "export const useAllDirectoryDemand = () => {};",
      loader: "js",
    }));
  },
});

const { aggregateAgents, createAggregatedAgentsCache } =
  await import("../paseo/packages/app/src/hooks/use-aggregated-agents.ts");

/** Exact pre-optimization baseline implementation from use-aggregated-agents.ts. */
function createBaselineAggregator() {
  let prevAgents = new Map<string, AggregatedAgent>();
  let prevSorted: AggregatedAgent[] = [];

  return (input: {
    sessionAgents: Record<string, Map<string, Agent> | undefined>;
    daemons: readonly AggregatedAgentHost[];
    includeArchived: boolean;
  }): AggregatedAgent[] => {
    const allAgents: AggregatedAgent[] = [];
    const serverLabelById = new Map(
      input.daemons.map((daemon) => [daemon.serverId, daemon.label] as const),
    );

    for (const [serverId, agents] of Object.entries(input.sessionAgents)) {
      if (!agents || agents.size === 0) {
        continue;
      }
      const serverLabel = serverLabelById.get(serverId) ?? serverId;
      for (const agent of agents.values()) {
        if (agent.background || (!input.includeArchived && agent.archivedAt)) {
          continue;
        }
        const nextAgent: AggregatedAgent = {
          id: agent.id,
          serverId,
          serverLabel,
          title: agent.title ?? null,
          status: agent.status,
          backgroundWork: agent.backgroundWork,
          turn: agent.turn,
          lastActivityAt: agent.lastActivityAt,
          cwd: agent.cwd,
          workspaceId: agent.workspaceId,
          provider: agent.provider,
          pendingPermissionCount: agent.pendingPermissions.length,
          requiresAttention: agent.requiresAttention,
          attentionReason: agent.attentionReason,
          attentionTimestamp: agent.attentionTimestamp,
          archivedAt: agent.archivedAt,
          createdAt: agent.createdAt,
          labels: agent.labels,
          projectPlacement: agent.projectPlacement,
        };
        const cacheKey = `${serverId}:${agent.id}`;
        const prev = prevAgents.get(cacheKey);
        allAgents.push(prev !== undefined && equal(prev, nextAgent) ? prev : nextAgent);
      }
    }

    allAgents.sort((left, right) => {
      const leftRunning = left.turn.phase === "open";
      const rightRunning = right.turn.phase === "open";
      if (leftRunning && !rightRunning) {
        return -1;
      }
      if (!leftRunning && rightRunning) {
        return 1;
      }
      const leftTime = left.lastActivityAt.getTime();
      const rightTime = right.lastActivityAt.getTime();
      return rightTime - leftTime;
    });

    const nextCache = new Map<string, AggregatedAgent>();
    for (const agent of allAgents) {
      nextCache.set(`${agent.serverId}:${agent.id}`, agent);
    }
    prevAgents = nextCache;

    const stableAgents =
      allAgents.length === prevSorted.length &&
      allAgents.every((agent, i) => agent === prevSorted[i])
        ? prevSorted
        : allAgents;
    prevSorted = stableAgents;
    return stableAgents;
  };
}

interface TickInput {
  sessionAgents: Record<string, Map<string, Agent>>;
  daemons: readonly AggregatedAgentHost[];
  includeArchived: boolean;
  updatedKey: string;
}

const IDLE_TURN: Agent["turn"] = {
  phase: "idle",
  cancellationRequestId: null,
};

const OPEN_TURN: Agent["turn"] = {
  phase: "open",
  turnId: null,
  startedAt: null,
  cancellationRequestId: null,
};

function buildScenario(totalAgents: number, hostCount: number, tickCount: number) {
  const daemons: AggregatedAgentHost[] = [];
  const baseSessionAgents: Record<string, Map<string, Agent>> = {};
  const agentsPerHost = Math.floor(totalAgents / hostCount);
  const hostIds: string[] = [];
  const baseTime = 1_700_000_000_000;

  for (let h = 0; h < hostCount; h++) {
    const serverId = `host-${h}`;
    hostIds.push(serverId);
    daemons.push({ serverId, label: `Host ${h}` });
    const map = new Map<string, Agent>();
    for (let i = 0; i < agentsPerHost; i++) {
      const id = `agent-${h}-${i}`;
      const isOpen = i % 10 === 0;
      const lastActivityAt = new Date(baseTime + ((i * 7919 + h * 104_729) % 100_000) * 1000);
      map.set(id, {
        id,
        serverId,
        provider: "codex",
        status: isOpen ? "running" : "idle",
        turn: isOpen ? OPEN_TURN : IDLE_TURN,
        createdAt: new Date(baseTime - i * 1000),
        updatedAt: lastActivityAt,
        lastUserMessageAt: null,
        lastActivityAt,
        capabilities: {
          supportsStreaming: true,
          supportsPersistence: true,
          supportsModes: false,
          supportsThinking: false,
          supportsPermissions: true,
          supportsInterrupt: true,
        },
        currentModeId: null,
        availableModes: [],
        pendingPermissions: [],
        persistence: null,
        title: `Agent ${h}-${i}`,
        cwd: `/repo/host-${h}/ws-${i % 50}`,
        workspaceId: `ws-${i % 50}`,
        model: "gpt-5",
        parentAgentId: null,
        labels: { host: serverId, tier: i % 3 === 0 ? "primary" : "secondary" },
        requiresAttention: false,
        attentionReason: null,
        attentionTimestamp: null,
        archivedAt: null,
        background: false,
        projectPlacement: null,
      } as Agent);
    }
    baseSessionAgents[serverId] = map;
  }

  // Pre-build tick snapshots (1 updated agent on 1 host per tick) so Map cloning
  // overhead is excluded from the measured aggregation time.
  const ticks: TickInput[] = [];
  let currentSessionAgents: Record<string, Map<string, Agent>> = baseSessionAgents;
  for (let t = 0; t < tickCount; t++) {
    const hostIdx = t % hostCount;
    const serverId = hostIds[hostIdx];
    const targetIdx = (t * 97 + 13) % agentsPerHost;
    const targetId = `agent-${hostIdx}-${targetIdx}`;
    const nextMap = new Map(currentSessionAgents[serverId]);
    const prev = nextMap.get(targetId)!;
    const toggleOpen = t % 5 === 0;
    let nextTurn = prev.turn;
    if (toggleOpen) {
      nextTurn = prev.turn.phase === "open" ? IDLE_TURN : OPEN_TURN;
    }
    const nextLastActivityAt = new Date(baseTime + (100_000 + t + 1) * 1000);
    nextMap.set(targetId, {
      ...prev,
      title: `Agent ${hostIdx}-${targetIdx} (tick ${t})`,
      turn: nextTurn,
      lastActivityAt: nextLastActivityAt,
      updatedAt: nextLastActivityAt,
    });
    currentSessionAgents = Object.assign({}, currentSessionAgents, {
      [serverId]: nextMap,
    });
    ticks.push({
      sessionAgents: currentSessionAgents,
      daemons,
      includeArchived: false,
      updatedKey: `${serverId}:${targetId}`,
    });
  }

  return {
    initial: {
      sessionAgents: baseSessionAgents,
      daemons,
      includeArchived: false,
    },
    ticks,
  };
}

function formatSpeedup(baseMs: number, optMs: number): string {
  const ratio = baseMs / Math.max(optMs, 1e-6);
  return `${ratio.toFixed(2)}x`;
}

function verifyScenario(totalAgents: number, hostCount: number, tickCount: number) {
  const scenario = buildScenario(totalAgents, hostCount, tickCount);
  const baseline = createBaselineAggregator();
  const cache = createAggregatedAgentsCache();

  let prevOpt = aggregateAgents(scenario.initial, cache);
  const initBase = baseline(scenario.initial);
  assert.equal(prevOpt.length, initBase.length, "Initial length mismatch");
  for (let i = 0; i < prevOpt.length; i++) {
    assert.deepEqual(prevOpt[i], initBase[i], `Initial mismatch at index ${i}`);
  }

  for (let t = 0; t < scenario.ticks.length; t++) {
    const tick = scenario.ticks[t];
    const baseOut = baseline(tick);
    const optOut = aggregateAgents(tick, cache);

    assert.equal(optOut.length, baseOut.length, `Tick ${t} length mismatch`);
    const prevByKey = new Map<string, AggregatedAgent>();
    for (let i = 0; i < prevOpt.length; i++) {
      prevByKey.set(`${prevOpt[i].serverId}:${prevOpt[i].id}`, prevOpt[i]);
    }

    let preservedCount = 0;
    let changedCount = 0;
    for (let i = 0; i < optOut.length; i++) {
      const key = `${optOut[i].serverId}:${optOut[i].id}`;
      const baseKey = `${baseOut[i].serverId}:${baseOut[i].id}`;
      assert.equal(key, baseKey, `Tick ${t} sort order mismatch at index ${i}`);
      assert.deepEqual(optOut[i], baseOut[i], `Tick ${t} fields mismatch at index ${i}`);
      const prevObj = prevByKey.get(key);
      if (key === tick.updatedKey) {
        assert.notEqual(optOut[i], prevObj, `Tick ${t} updated agent must get new reference`);
        changedCount++;
      } else {
        assert.equal(optOut[i], prevObj, `Tick ${t} unchanged agent ${key} must keep identity`);
        preservedCount++;
      }
    }
    assert.equal(changedCount, 1);
    assert.equal(preservedCount, optOut.length - 1);
    prevOpt = optOut;
  }
}

interface BenchConfig {
  name: string;
  totalAgents: number;
  hostCount: number;
  ticks: number;
}

const configs: BenchConfig[] = [
  {
    name: "10k agents across 4 hosts, 1 update/tick x 100 ticks",
    totalAgents: 10_000,
    hostCount: 4,
    ticks: 100,
  },
  {
    name: "40k agents across 4 hosts, 1 update/tick x 50 ticks",
    totalAgents: 40_000,
    hostCount: 4,
    ticks: 50,
  },
  {
    name: "100k agents across 4 hosts, 1 update/tick x 50 ticks",
    totalAgents: 100_000,
    hostCount: 4,
    ticks: 50,
  },
];

// Correctness + reference identity verification on a representative workload
verifyScenario(2_000, 4, 25);

console.log("=== Multi-Host Aggregated Agents Benchmark ===");
for (const cfg of configs) {
  const scenario = buildScenario(cfg.totalAgents, cfg.hostCount, cfg.ticks);

  // Warmup + measure baseline
  const baseline = createBaselineAggregator();
  const baseColdStart = performance.now();
  let lastBase = baseline(scenario.initial);
  const baseColdMs = performance.now() - baseColdStart;

  const baseTicksStart = performance.now();
  for (let t = 0; t < scenario.ticks.length; t++) {
    lastBase = baseline(scenario.ticks[t]);
  }
  const baseTicksMs = performance.now() - baseTicksStart;

  // Warmup + measure optimized
  const cache = createAggregatedAgentsCache();
  const optColdStart = performance.now();
  let lastOpt = aggregateAgents(scenario.initial, cache);
  const optColdMs = performance.now() - optColdStart;

  const optTicksStart = performance.now();
  for (let t = 0; t < scenario.ticks.length; t++) {
    lastOpt = aggregateAgents(scenario.ticks[t], cache);
  }
  const optTicksMs = performance.now() - optTicksStart;

  // Verify final sorted output matches baseline exactly
  assert.equal(lastOpt.length, lastBase.length, `Final length mismatch for ${cfg.name}`);
  for (let i = 0; i < lastOpt.length; i++) {
    assert.equal(
      `${lastOpt[i].serverId}:${lastOpt[i].id}`,
      `${lastBase[i].serverId}:${lastBase[i].id}`,
      `Final order mismatch at ${i} for ${cfg.name}`,
    );
  }

  const basePerTick = baseTicksMs / cfg.ticks;
  const optPerTick = optTicksMs / cfg.ticks;
  console.log(`${cfg.name}:`);
  console.log(
    `  Cold load: baseline ${baseColdMs.toFixed(2)} ms -> optimized ${optColdMs.toFixed(2)} ms (${formatSpeedup(baseColdMs, optColdMs)})`,
  );
  console.log(
    `  Steady ticks (${cfg.ticks} ticks): baseline ${baseTicksMs.toFixed(2)} ms (${basePerTick.toFixed(2)} ms/tick) -> optimized ${optTicksMs.toFixed(2)} ms (${optPerTick.toFixed(2)} ms/tick) (${formatSpeedup(baseTicksMs, optTicksMs)})`,
  );
}
