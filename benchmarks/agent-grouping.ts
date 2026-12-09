import assert from "node:assert/strict";
import type { AggregatedAgent } from "../paseo/packages/app/src/hooks/use-aggregated-agents.ts";
import {
  deriveProjectKey,
  deriveProjectName,
  deriveRemoteProjectKey,
  groupAgents,
  type DateGroup,
  type GroupedAgents,
  type ProjectGroup,
} from "../paseo/packages/app/src/utils/agent-grouping.ts";
import { isSidebarActiveAgent } from "../paseo/packages/app/src/utils/sidebar-agent-state.ts";

const ACTIVE_GRACE_PERIOD_MS = 2 * 24 * 60 * 60 * 1000;
const MAX_INACTIVE_PER_PROJECT = 5;

/** Exact pre-optimization implementation from agent-grouping.ts. */
function baselineDeriveDateGroup(lastActivityAt: Date): string {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today.getTime() - 24 * 60 * 60 * 1000);
  const activityDate = new Date(
    lastActivityAt.getFullYear(),
    lastActivityAt.getMonth(),
    lastActivityAt.getDate(),
  );

  if (activityDate.getTime() >= today.getTime()) {
    return "Recent";
  }
  if (activityDate.getTime() >= yesterday.getTime()) {
    return "Yesterday";
  }

  const diffTime = today.getTime() - activityDate.getTime();
  const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

  if (diffDays <= 7) {
    return "This week";
  }
  if (diffDays <= 30) {
    return "This month";
  }
  return "Older";
}

function baselineActivityStatus(agent: AggregatedAgent): AggregatedAgent["status"] {
  if (agent.turn.phase === "open") return "running";
  return agent.status === "running" ? "idle" : agent.status;
}

function baselineIsAgentTrulyActive(agent: AggregatedAgent): boolean {
  return isSidebarActiveAgent({
    status: baselineActivityStatus(agent),
    backgroundWork: agent.backgroundWork,
    requiresAttention: agent.requiresAttention,
    attentionReason: agent.attentionReason,
    pendingPermissionCount: agent.pendingPermissionCount,
  });
}

function baselineByLastActivityDescending(a: AggregatedAgent, b: AggregatedAgent): number {
  return b.lastActivityAt.getTime() - a.lastActivityAt.getTime();
}

function baselineGroupAgents(
  agents: AggregatedAgent[],
  options?: { getRemoteUrl?: (agent: AggregatedAgent) => string | null },
): GroupedAgents {
  const now = Date.now();
  const activeAgents: AggregatedAgent[] = [];
  const inactiveAgents: AggregatedAgent[] = [];

  for (const agent of agents) {
    if (agent.archivedAt) {
      inactiveAgents.push(agent);
      continue;
    }

    const isRecentlyActive = now - agent.lastActivityAt.getTime() < ACTIVE_GRACE_PERIOD_MS;
    if (baselineIsAgentTrulyActive(agent) || isRecentlyActive) {
      activeAgents.push(agent);
    } else {
      inactiveAgents.push(agent);
    }
  }

  const projectMap = new Map<
    string,
    { trulyActive: AggregatedAgent[]; recentlyActive: AggregatedAgent[] }
  >();
  for (const agent of activeAgents) {
    const remoteKey = deriveRemoteProjectKey(options?.getRemoteUrl?.(agent) ?? null);
    const projectKey = remoteKey ?? deriveProjectKey(agent.cwd);
    const existing = projectMap.get(projectKey) || { trulyActive: [], recentlyActive: [] };

    if (baselineIsAgentTrulyActive(agent)) {
      existing.trulyActive.push(agent);
    } else {
      existing.recentlyActive.push(agent);
    }

    projectMap.set(projectKey, existing);
  }

  const activeGroups: ProjectGroup[] = [];
  for (const [projectKey, { trulyActive, recentlyActive }] of projectMap) {
    trulyActive.sort(baselineByLastActivityDescending);
    recentlyActive.sort(baselineByLastActivityDescending);

    const limitedRecentlyActive = recentlyActive.slice(0, MAX_INACTIVE_PER_PROJECT);
    const combinedAgents = [...trulyActive, ...limitedRecentlyActive];
    combinedAgents.sort(baselineByLastActivityDescending);

    activeGroups.push({
      projectKey,
      projectName: deriveProjectName(projectKey),
      agents: combinedAgents,
      activeCount: trulyActive.length,
      totalCount: trulyActive.length + recentlyActive.length,
    });
  }

  activeGroups.sort((a, b) => {
    const aRecent = a.agents[0]?.lastActivityAt.getTime() ?? 0;
    const bRecent = b.agents[0]?.lastActivityAt.getTime() ?? 0;
    return bRecent - aRecent;
  });

  const dateMap = new Map<string, AggregatedAgent[]>();
  for (const agent of inactiveAgents) {
    const dateLabel = baselineDeriveDateGroup(agent.lastActivityAt);
    const existing = dateMap.get(dateLabel) || [];
    existing.push(agent);
    dateMap.set(dateLabel, existing);
  }

  const dateOrder = ["Recent", "Yesterday", "This week", "This month", "Older"];
  const inactiveGroups: DateGroup[] = [];
  for (const label of dateOrder) {
    const dateAgents = dateMap.get(label);
    if (dateAgents && dateAgents.length > 0) {
      dateAgents.sort(baselineByLastActivityDescending);
      inactiveGroups.push({ label, agents: dateAgents });
    }
  }

  return { activeGroups, inactiveGroups };
}

type WorkloadProfile = "mixed" | "recent-heavy" | "inactive-heavy" | "tied";

interface DatasetResult {
  agents: AggregatedAgent[];
  getRemoteUrl?: (agent: AggregatedAgent) => string | null;
}

function sampleAgentActivity(
  profile: WorkloadProfile,
  bucketRoll: number,
  r: number,
  now: number,
  hourMs: number,
  dayMs: number,
): { isOpen: boolean; archivedAt: Date | null; ageMs: number } {
  if (profile === "recent-heavy") {
    if (bucketRoll < 10) return { isOpen: true, archivedAt: null, ageMs: (r % 40) * hourMs };
    if (bucketRoll < 95) {
      return { isOpen: false, archivedAt: null, ageMs: (r % 42) * hourMs + 60_000 };
    }
    return { isOpen: false, archivedAt: null, ageMs: (3 + (r % 60)) * dayMs };
  }
  if (profile === "inactive-heavy") {
    if (bucketRoll < 5) return { isOpen: true, archivedAt: null, ageMs: (r % 36) * hourMs };
    if (bucketRoll < 15) {
      return { isOpen: false, archivedAt: null, ageMs: (r % 42) * hourMs + 60_000 };
    }
    if (bucketRoll < 25) {
      return { isOpen: false, archivedAt: new Date(now - hourMs), ageMs: (r % 2) * dayMs + hourMs };
    }
    if (bucketRoll < 45) return { isOpen: false, archivedAt: null, ageMs: (3 + (r % 4)) * dayMs };
    if (bucketRoll < 70) return { isOpen: false, archivedAt: null, ageMs: (8 + (r % 20)) * dayMs };
    return { isOpen: false, archivedAt: null, ageMs: (35 + (r % 120)) * dayMs };
  }
  if (profile === "tied") {
    if (bucketRoll < 30) return { isOpen: true, archivedAt: null, ageMs: (r % 8) * hourMs };
    if (bucketRoll < 80) return { isOpen: false, archivedAt: null, ageMs: (r % 8) * hourMs };
    return { isOpen: false, archivedAt: null, ageMs: (5 + (r % 5)) * dayMs };
  }
  if (bucketRoll < 10) return { isOpen: true, archivedAt: null, ageMs: (r % 40) * hourMs };
  if (bucketRoll < 50) {
    return { isOpen: false, archivedAt: null, ageMs: (r % 42) * hourMs + 60_000 };
  }
  if (bucketRoll < 58) return { isOpen: false, archivedAt: new Date(now - hourMs), ageMs: hourMs };
  if (bucketRoll < 70) return { isOpen: false, archivedAt: null, ageMs: (3 + (r % 4)) * dayMs };
  if (bucketRoll < 85) return { isOpen: false, archivedAt: null, ageMs: (9 + (r % 18)) * dayMs };
  return { isOpen: false, archivedAt: null, ageMs: (35 + (r % 120)) * dayMs };
}

function buildDataset(
  agentCount: number,
  projectCount: number,
  profile: WorkloadProfile,
  withRemoteUrl: boolean,
): DatasetResult {
  const now = Date.now();
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;

  let seed = 0x9e3779b9 ^ (agentCount * 31) ^ (projectCount * 17);
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };

  const remoteByCwd = new Map<string, string>();
  const cwds: string[] = [];
  for (let p = 0; p < projectCount; p++) {
    const cwd = `/Users/dev/repos/org-${p % 10}/project-${p}`;
    cwds.push(cwd);
    if (withRemoteUrl) {
      remoteByCwd.set(
        cwd,
        p % 2 === 0
          ? `git@github.com:org-${p % 10}/project-${p}.git`
          : `https://github.com/org-${p % 10}/project-${p}`,
      );
    }
  }

  const agents: AggregatedAgent[] = [];
  for (let i = 0; i < agentCount; i++) {
    const r = nextRand();
    const projectIdx = r % projectCount;
    const cwd = cwds[projectIdx]!;
    const bucketRoll = (r >>> 12) % 100;
    const { isOpen, archivedAt, ageMs } = sampleAgentActivity(
      profile,
      bucketRoll,
      r,
      now,
      HOUR,
      DAY,
    );

    agents.push({
      id: `agent-${i}`,
      serverId: `srv-${r % 3}`,
      title: null,
      status: isOpen ? "running" : "idle",
      turn: isOpen
        ? { phase: "open", turnId: null, startedAt: null, cancellationRequestId: null }
        : { phase: "idle", cancellationRequestId: null },
      lastActivityAt: new Date(now - ageMs),
      archivedAt,
      cwd,
      provider: "openai",
      requiresAttention: false,
      attentionReason: null,
      attentionTimestamp: null,
    } as AggregatedAgent);
  }

  return {
    agents,
    getRemoteUrl: withRemoteUrl ? (agent) => remoteByCwd.get(agent.cwd) ?? null : undefined,
  };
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

function formatSpeedup(baseMs: number, optMs: number): string {
  const ratio = baseMs / Math.max(optMs, 1e-6);
  return `${ratio.toFixed(2)}x`;
}

interface Scenario {
  name: string;
  agentCount: number;
  projectCount: number;
  profile: WorkloadProfile;
  withRemoteUrl: boolean;
  runs: number;
}

const scenarios: Scenario[] = [
  {
    name: "10k agents, 100 projects (mixed)",
    agentCount: 10_000,
    projectCount: 100,
    profile: "mixed",
    withRemoteUrl: false,
    runs: 9,
  },
  {
    name: "10k agents, 100 projects (mixed + getRemoteUrl)",
    agentCount: 10_000,
    projectCount: 100,
    profile: "mixed",
    withRemoteUrl: true,
    runs: 9,
  },
  {
    name: "10k agents, 100 projects (heavy timestamp ties)",
    agentCount: 10_000,
    projectCount: 100,
    profile: "tied",
    withRemoteUrl: false,
    runs: 9,
  },
  {
    name: "50k agents, 500 projects (mixed)",
    agentCount: 50_000,
    projectCount: 500,
    profile: "mixed",
    withRemoteUrl: false,
    runs: 5,
  },
  {
    name: "100k agents, 1,000 projects (mixed)",
    agentCount: 100_000,
    projectCount: 1_000,
    profile: "mixed",
    withRemoteUrl: false,
    runs: 5,
  },
  {
    name: "100k agents, 100 projects (recent-heavy, cap=5)",
    agentCount: 100_000,
    projectCount: 100,
    profile: "recent-heavy",
    withRemoteUrl: false,
    runs: 5,
  },
  {
    name: "100k agents, 500 projects (inactive-heavy)",
    agentCount: 100_000,
    projectCount: 500,
    profile: "inactive-heavy",
    withRemoteUrl: false,
    runs: 5,
  },
  {
    name: "100k agents, 1,000 projects (mixed + getRemoteUrl)",
    agentCount: 100_000,
    projectCount: 1_000,
    profile: "mixed",
    withRemoteUrl: true,
    runs: 5,
  },
];

console.log("=== Agent Grouping Benchmark ===");
for (const scenario of scenarios) {
  const { agents, getRemoteUrl } = buildDataset(
    scenario.agentCount,
    scenario.projectCount,
    scenario.profile,
    scenario.withRemoteUrl,
  );
  const options = getRemoteUrl ? { getRemoteUrl } : undefined;

  const expected = baselineGroupAgents(agents, options);
  const actual = groupAgents(agents, options);
  assert.deepEqual(actual, expected, `Result mismatch for scenario: ${scenario.name}`);

  const baseMs = measureMedian(scenario.runs, () => baselineGroupAgents(agents, options));
  const optMs = measureMedian(scenario.runs, () => groupAgents(agents, options));

  console.log(
    `${scenario.name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}
