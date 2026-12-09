import assert from "node:assert/strict";
import {
  collectAgentWorkingDirectorySuggestions,
  type AgentWorkingDirectorySource,
} from "../paseo/packages/app/src/utils/agent-working-directory-suggestions.ts";

const BASELINE_WORKTREE_PATH_PATTERN = /(^|\/)\.paseo\/worktrees(\/|$)/;

/** Exact pre-optimization implementation from agent-working-directory-suggestions.ts. */
function baselineCollectAgentWorkingDirectorySuggestions(
  sources: Iterable<AgentWorkingDirectorySource>,
): string[] {
  const lastSeenByPath = new Map<string, number>();

  for (const source of sources) {
    const cwd = source.cwd?.trim();
    if (!cwd) {
      continue;
    }
    if (BASELINE_WORKTREE_PATH_PATTERN.test(cwd.replace(/\\/g, "/"))) {
      continue;
    }

    const timestamp = baselineToEpochMs(source.lastActivityAt ?? source.createdAt);
    const previous = lastSeenByPath.get(cwd);
    if (previous === undefined || timestamp > previous) {
      lastSeenByPath.set(cwd, timestamp);
    }
  }

  return Array.from(lastSeenByPath.entries())
    .sort((left, right) => {
      const timeDiff = right[1] - left[1];
      if (timeDiff !== 0) {
        return timeDiff;
      }
      return left[0].localeCompare(right[0]);
    })
    .map(([cwd]) => cwd);
}

function baselineToEpochMs(date: Date | null | undefined): number {
  if (!(date instanceof Date)) {
    return 0;
  }
  const value = date.getTime();
  return Number.isFinite(value) ? value : 0;
}

interface Scenario {
  name: string;
  agentCount: number;
  uniqueDirs: number;
  worktreeRatio: number;
  windowsRatio: number;
  tiedTimestamps: boolean;
  runs: number;
}

function buildSources(scenario: Scenario): AgentWorkingDirectorySource[] {
  const { agentCount, uniqueDirs, worktreeRatio, windowsRatio, tiedTimestamps } = scenario;
  const worktreeCount = Math.max(1, Math.floor(uniqueDirs * worktreeRatio));
  const regularCount = uniqueDirs - worktreeCount;
  const paths: string[] = [];

  for (let i = 0; i < regularCount; i += 1) {
    const isWindows = i / Math.max(1, regularCount) < windowsRatio;
    if (isWindows) {
      paths.push(`C:\\Users\\dev\\workspaces\\team-${i % 17}\\repo-${String(i).padStart(5, "0")}`);
    } else if (i % 50 === 0) {
      paths.push(`/Users/dev/workspaces/repo-${String(i).padStart(5, "0")}/.paseo/config`);
    } else {
      paths.push(`/Users/dev/workspaces/team-${i % 17}/repo-${String(i).padStart(5, "0")}`);
    }
  }

  for (let i = 0; i < worktreeCount; i += 1) {
    const isWindows = i / Math.max(1, worktreeCount) < windowsRatio;
    if (isWindows) {
      paths.push(
        `C:\\Users\\dev\\workspaces\\repo-${i % 20}\\.paseo\\worktrees\\feat-${String(i).padStart(4, "0")}`,
      );
    } else {
      paths.push(
        `/Users/dev/workspaces/repo-${i % 20}/.paseo/worktrees/feat-${String(i).padStart(4, "0")}`,
      );
    }
  }

  const baseMs = Date.UTC(2026, 0, 1);
  const timestampBuckets = tiedTimestamps ? 4 : Math.max(256, Math.floor(uniqueDirs / 2));
  const dates: Date[] = [];
  for (let i = 0; i < timestampBuckets; i += 1) {
    dates.push(new Date(baseMs + i * 60_000));
  }

  const sources: AgentWorkingDirectorySource[] = [];
  let state = 0x9e3779b9;
  for (let i = 0; i < agentCount; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const pathIndex = state % paths.length;
    const dateIndex = (state >>> 11) % dates.length;
    const useLastActivity = (state & 3) !== 0;
    const cwd = (state & 0x7f) === 0 ? ` ${paths[pathIndex]!} ` : paths[pathIndex]!;
    sources.push(
      useLastActivity
        ? { cwd, createdAt: dates[0], lastActivityAt: dates[dateIndex] }
        : { cwd, createdAt: dates[dateIndex], lastActivityAt: null },
    );
  }

  return sources;
}

function measureMedian(runs: number, fn: () => unknown): number {
  fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

function formatSpeedup(baseMs: number, optMs: number): string {
  return `${(baseMs / Math.max(optMs, 1e-6)).toFixed(2)}x`;
}

const scenarios: Scenario[] = [
  {
    name: "100k agents, 1k unique dirs (20% worktrees, 30% Windows)",
    agentCount: 100_000,
    uniqueDirs: 1_000,
    worktreeRatio: 0.2,
    windowsRatio: 0.3,
    tiedTimestamps: false,
    runs: 7,
  },
  {
    name: "100k agents, 10k unique dirs (20% worktrees, tied timestamps)",
    agentCount: 100_000,
    uniqueDirs: 10_000,
    worktreeRatio: 0.2,
    windowsRatio: 0.3,
    tiedTimestamps: true,
    runs: 5,
  },
  {
    name: "500k agents, 5k unique dirs (25% worktrees, 40% Windows)",
    agentCount: 500_000,
    uniqueDirs: 5_000,
    worktreeRatio: 0.25,
    windowsRatio: 0.4,
    tiedTimestamps: false,
    runs: 5,
  },
  {
    name: "1M agents, 1k unique dirs (20% worktrees, 30% Windows)",
    agentCount: 1_000_000,
    uniqueDirs: 1_000,
    worktreeRatio: 0.2,
    windowsRatio: 0.3,
    tiedTimestamps: false,
    runs: 3,
  },
  {
    name: "1M agents, 10k unique dirs (25% worktrees, tied timestamps)",
    agentCount: 1_000_000,
    uniqueDirs: 10_000,
    worktreeRatio: 0.25,
    windowsRatio: 0.35,
    tiedTimestamps: true,
    runs: 3,
  },
];

console.log("=== Working Directory Suggestions Benchmark ===");
for (const scenario of scenarios) {
  const sources = buildSources(scenario);
  const expected = baselineCollectAgentWorkingDirectorySuggestions(sources);
  const actual = collectAgentWorkingDirectorySuggestions(sources);
  assert.deepEqual(actual, expected, `Result mismatch: ${scenario.name}`);

  const baseMs = measureMedian(scenario.runs, () =>
    baselineCollectAgentWorkingDirectorySuggestions(sources),
  );
  const optMs = measureMedian(scenario.runs, () =>
    collectAgentWorkingDirectorySuggestions(sources),
  );
  console.log(
    `${scenario.name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)}) [unique=${actual.length}]`,
  );
}
