import assert from "node:assert/strict";
import { resolveAgentLabel } from "../paseo/packages/app/src/panels/tab-labels.ts";
import {
  groupWorkspaceAgents,
  type GroupableWorkspaceAgent,
} from "../paseo/packages/app/src/command-center/group-workspace-agents.ts";
import type { CommandCenterWorkspaceAgent } from "../paseo/packages/app/src/command-center/results.ts";

/** Exact pre-optimization implementation from command-center.tsx. */
function baselineGroupWorkspaceAgents(
  agents: readonly GroupableWorkspaceAgent[],
): Map<string, CommandCenterWorkspaceAgent[]> {
  const byWorkspace = new Map<string, CommandCenterWorkspaceAgent[]>();
  const newestFirst = [...agents].sort(
    (left, right) => right.lastActivityAt.getTime() - left.lastActivityAt.getTime(),
  );
  for (const agent of newestFirst) {
    const title = resolveAgentLabel(agent.title);
    if (!agent.workspaceId || !title) continue;
    const key = `${agent.serverId}:${agent.workspaceId}`;
    const list = byWorkspace.get(key) ?? [];
    list.push({ id: agent.id, title, provider: agent.provider });
    byWorkspace.set(key, list);
  }
  return byWorkspace;
}

const VALID_TITLES = [
  "Fix auth redirect",
  "Refactor command center",
  "Optimize workspace grouping",
  "Investigate flaky test",
  "Add keyboard shortcut",
  "Review PR feedback",
  "  Trimmed title  ",
  "Migrate database schema",
];

const UNTITLE_POOL: (string | null)[] = [null, "", "   ", "New agent", "new agent"];
const PROVIDERS = ["codex", "claude", "gemini"];

interface DatasetSpec {
  name: string;
  agentCount: number;
  workspaceCount: number;
  untitledRatio: number;
  workspaceLessRatio: number;
  preSortedDescending?: boolean;
  runs: number;
}

function buildDataset(spec: DatasetSpec): GroupableWorkspaceAgent[] {
  let seed = 0x12345678 ^ spec.agentCount ^ (spec.workspaceCount << 3);
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };

  const baseEpoch = Date.UTC(2026, 0, 1);
  const agents: GroupableWorkspaceAgent[] = [];

  for (let i = 0; i < spec.agentCount; i++) {
    const r = nextRand();
    const frac = (r & 0xffff) / 0x10000;
    const workspaceId =
      frac < spec.workspaceLessRatio ? null : `ws-${(r >>> 8) % spec.workspaceCount}`;
    const titleFrac = ((r >>> 16) & 0xffff) / 0x10000;
    const title =
      titleFrac < spec.untitledRatio
        ? UNTITLE_POOL[i % UNTITLE_POOL.length]!
        : VALID_TITLES[i % VALID_TITLES.length]!;

    const ts = spec.preSortedDescending
      ? baseEpoch + (spec.agentCount - i) * 1000
      : baseEpoch + (nextRand() % 200_000) * 1000;

    agents.push({
      id: `agent-${i}`,
      serverId: `srv-${i & 3}`,
      workspaceId,
      title,
      provider: PROVIDERS[i % PROVIDERS.length]!,
      lastActivityAt: new Date(ts),
    });
  }

  return agents;
}

function measureMedian(runs: number, fn: () => unknown): number {
  fn(); // warmup
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

const SCENARIOS: DatasetSpec[] = [
  {
    name: "100k agents / 10k workspaces (50% untitled+ws-less, random)",
    agentCount: 100_000,
    workspaceCount: 10_000,
    untitledRatio: 0.35,
    workspaceLessRatio: 0.25,
    runs: 7,
  },
  {
    name: "100k agents / 50k workspaces (mostly 1-agent, 40% untitled, random)",
    agentCount: 100_000,
    workspaceCount: 50_000,
    untitledRatio: 0.3,
    workspaceLessRatio: 0.15,
    runs: 7,
  },
  {
    name: "100k agents / 10k workspaces (all titled, pre-sorted like useAggregatedAgents)",
    agentCount: 100_000,
    workspaceCount: 10_000,
    untitledRatio: 0,
    workspaceLessRatio: 0,
    preSortedDescending: true,
    runs: 7,
  },
  {
    name: "1M agents / 100k workspaces (50% untitled+ws-less, random)",
    agentCount: 1_000_000,
    workspaceCount: 100_000,
    untitledRatio: 0.35,
    workspaceLessRatio: 0.25,
    runs: 5,
  },
  {
    name: "1M agents / 100k workspaces (10% untitled, random)",
    agentCount: 1_000_000,
    workspaceCount: 100_000,
    untitledRatio: 0.1,
    workspaceLessRatio: 0.05,
    runs: 5,
  },
];

for (const spec of SCENARIOS) {
  const agents = buildDataset(spec);

  const baselineResult = baselineGroupWorkspaceAgents(agents);
  const optimizedResult = groupWorkspaceAgents(agents);
  assert.deepEqual(optimizedResult, baselineResult, `Mismatch in scenario: ${spec.name}`);

  const baselineMs = measureMedian(spec.runs, () => baselineGroupWorkspaceAgents(agents));
  const optimizedMs = measureMedian(spec.runs, () => groupWorkspaceAgents(agents));
  const speedup = baselineMs / optimizedMs;

  console.log(
    `${spec.name}\n` +
      `  workspaces=${optimizedResult.size} | baseline=${baselineMs.toFixed(2)}ms | optimized=${optimizedMs.toFixed(2)}ms | speedup=${speedup.toFixed(2)}x`,
  );
}
