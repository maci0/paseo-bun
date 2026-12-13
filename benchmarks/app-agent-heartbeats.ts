import assert from "node:assert/strict";
import { i18n } from "../paseo/packages/app/src/i18n/i18next.ts";
import {
  formatHeartbeatRunTime,
  selectAgentHeartbeats,
} from "../paseo/packages/app/src/schedules/agent-heartbeats.ts";
import type { AggregatedSchedule } from "../paseo/packages/app/src/schedules/aggregated-schedules.ts";
import { formatTimeOfDay, localCalendarDaysBetween } from "../paseo/packages/app/src/utils/time.ts";

/** Exact pre-optimization `nextRunTime` helper. */
function baselineNextRunTime(schedule: AggregatedSchedule): number {
  if (schedule.status !== "active" || !schedule.nextRunAt) return Number.POSITIVE_INFINITY;
  const time = Date.parse(schedule.nextRunAt);
  return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time;
}

/** Exact pre-optimization `compareByNextRun` comparator. */
function baselineCompareByNextRun(left: AggregatedSchedule, right: AggregatedSchedule): number {
  const leftNext = baselineNextRunTime(left);
  const rightNext = baselineNextRunTime(right);
  if (leftNext !== rightNext) return leftNext - rightNext;
  return left.createdAt.localeCompare(right.createdAt);
}

/** Exact pre-optimization `selectAgentHeartbeats` baseline. */
function baselineSelectAgentHeartbeats(
  schedules: readonly AggregatedSchedule[],
  target: { serverId: string; agentId: string },
): AggregatedSchedule[] {
  return schedules
    .filter(
      (schedule) =>
        schedule.serverId === target.serverId &&
        schedule.target.type === "agent" &&
        schedule.target.agentId === target.agentId &&
        schedule.status !== "completed",
    )
    .sort(baselineCompareByNextRun);
}

/** Exact pre-optimization `formatHeartbeatRunTime` baseline. */
function baselineFormatHeartbeatRunTime(date: Date, now: Date = new Date()): string {
  const time = formatTimeOfDay(date);
  const daysAhead = localCalendarDaysBetween(now, date);
  if (daysAhead <= 0) return time;
  const locale = i18n.resolvedLanguage;
  if (daysAhead < 7) {
    return `${date.toLocaleDateString(locale, { weekday: "short" })} ${time}`;
  }
  const day = date.toLocaleDateString(locale, { day: "numeric", month: "short" });
  return `${day}, ${time}`;
}

const TARGET = {
  serverId: "host-a",
  agentId: "11111111-1111-4111-8111-111111111111",
};

function buildSchedules(
  total: number,
  matchRate: number,
  tieBucketSize: number,
): AggregatedSchedule[] {
  const baseMs = Date.UTC(2026, 11, 9, 8, 0, 0);
  const createdBaseMs = Date.UTC(2026, 10, 1, 0, 0, 0);
  const schedules: AggregatedSchedule[] = [];
  for (let i = 0; i < total; i++) {
    const isMatch = i % matchRate === 0;
    const isPaused = i % 7 === 0;
    const isInvalidDate = !isPaused && i % 23 === 0;
    const isNullDate = !isPaused && !isInvalidDate && i % 19 === 0;
    const isCompleted = !isMatch && i % 5 === 0;
    const bucket = Math.floor(((total - i) % 97) / tieBucketSize);
    const nextRunAt = isNullDate
      ? null
      : isInvalidDate
        ? "not-a-valid-date"
        : new Date(baseMs + bucket * 60_000).toISOString();

    schedules.push({
      id: `schedule-${i}`,
      name: `Heartbeat ${i}`,
      prompt: "Check status",
      cadence: { type: "cron", expression: "0 8 * * *" },
      target: isMatch
        ? { type: "agent", agentId: TARGET.agentId }
        : i % 2 === 0
          ? { type: "agent", agentId: `other-agent-${i % 12}` }
          : { type: "new-agent", config: { provider: "codex", cwd: "/tmp" } },
      status: isCompleted ? "completed" : isPaused ? "paused" : "active",
      createdAt: new Date(createdBaseMs + ((i * 7919) % 10_000) * 1000).toISOString(),
      updatedAt: new Date(createdBaseMs + i * 1000).toISOString(),
      nextRunAt,
      lastRunAt: null,
      pausedAt: isPaused ? "2026-12-05T00:00:00.000Z" : null,
      expiresAt: null,
      maxRuns: null,
      serverId: isMatch || i % 3 !== 0 ? TARGET.serverId : "host-b",
      serverName: "Host A",
    });
  }
  return schedules;
}

const MIXED_SCHEDULES = buildSchedules(400, 4, 2); // 100 matched heartbeats
const TIE_HEAVY_SCHEDULES = buildSchedules(400, 2, 20); // 200 matched heartbeats with heavy ties

const NOW = new Date(2026, 11, 8, 10, 0);
const RUN_DATES = [
  new Date(2026, 11, 8, 16, 30), // today (daysAhead = 0)
  new Date(2026, 11, 9, 8, 0), // +1 day (weekday)
  new Date(2026, 11, 11, 14, 15), // +3 days (weekday)
  new Date(2026, 11, 14, 21, 0), // +6 days (weekday)
  new Date(2026, 11, 15, 8, 0), // +7 days (day + month)
  new Date(2027, 0, 5, 8, 0), // +28 days (day + month)
];
const FORMAT_CALLS = 10_000;
const SELECT_CALLS = 200;
const LOCALES = ["en", "fr", "ja"] as const;

function measureMedianMs(runs: number, fn: () => unknown): number {
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

interface Scenario {
  name: string;
  warmupRuns: number;
  runs: number;
  runBaseline: () => unknown;
  runOptimized: () => unknown;
}

await i18n.changeLanguage("en");

const scenarios: Scenario[] = [
  {
    name: `selectAgentHeartbeats (${SELECT_CALLS} calls, 400 schedules -> 100 matches)`,
    warmupRuns: 2,
    runs: 9,
    runBaseline: () => {
      let last: AggregatedSchedule[] = [];
      for (let i = 0; i < SELECT_CALLS; i++) {
        last = baselineSelectAgentHeartbeats(MIXED_SCHEDULES, TARGET);
      }
      return last;
    },
    runOptimized: () => {
      let last: AggregatedSchedule[] = [];
      for (let i = 0; i < SELECT_CALLS; i++) {
        last = selectAgentHeartbeats(MIXED_SCHEDULES, TARGET);
      }
      return last;
    },
  },
  {
    name: `selectAgentHeartbeats tie-heavy (${SELECT_CALLS} calls, 400 schedules -> 200 matches)`,
    warmupRuns: 2,
    runs: 9,
    runBaseline: () => {
      let last: AggregatedSchedule[] = [];
      for (let i = 0; i < SELECT_CALLS; i++) {
        last = baselineSelectAgentHeartbeats(TIE_HEAVY_SCHEDULES, TARGET);
      }
      return last;
    },
    runOptimized: () => {
      let last: AggregatedSchedule[] = [];
      for (let i = 0; i < SELECT_CALLS; i++) {
        last = selectAgentHeartbeats(TIE_HEAVY_SCHEDULES, TARGET);
      }
      return last;
    },
  },
  {
    name: `formatHeartbeatRunTime (${FORMAT_CALLS.toLocaleString()} calls, single locale en)`,
    warmupRuns: 2,
    runs: 9,
    runBaseline: () => {
      const out = Array.from<string>({ length: FORMAT_CALLS });
      for (let i = 0; i < FORMAT_CALLS; i++) {
        out[i] = baselineFormatHeartbeatRunTime(RUN_DATES[i % RUN_DATES.length]!, NOW);
      }
      return out;
    },
    runOptimized: () => {
      const out = Array.from<string>({ length: FORMAT_CALLS });
      for (let i = 0; i < FORMAT_CALLS; i++) {
        out[i] = formatHeartbeatRunTime(RUN_DATES[i % RUN_DATES.length]!, NOW);
      }
      return out;
    },
  },
  {
    name: `formatHeartbeatRunTime (${FORMAT_CALLS.toLocaleString()} calls, rotating en/fr/ja)`,
    warmupRuns: 2,
    runs: 9,
    runBaseline: () => {
      const out = Array.from<string>({ length: FORMAT_CALLS });
      for (let i = 0; i < FORMAT_CALLS; i++) {
        Object.defineProperty(i18n, "resolvedLanguage", {
          value: LOCALES[i % LOCALES.length],
          configurable: true,
          writable: true,
        });
        out[i] = baselineFormatHeartbeatRunTime(RUN_DATES[i % RUN_DATES.length]!, NOW);
      }
      return out;
    },
    runOptimized: () => {
      const out = Array.from<string>({ length: FORMAT_CALLS });
      for (let i = 0; i < FORMAT_CALLS; i++) {
        Object.defineProperty(i18n, "resolvedLanguage", {
          value: LOCALES[i % LOCALES.length],
          configurable: true,
          writable: true,
        });
        out[i] = formatHeartbeatRunTime(RUN_DATES[i % RUN_DATES.length]!, NOW);
      }
      return out;
    },
  },
];

console.log(
  "App agent heartbeats benchmark (baseline vs optimized: O(M) Date.parse + cached Intl.Collator & Intl.DateTimeFormat)\n",
);

const originalResolvedLanguage = i18n.resolvedLanguage;
try {
  for (const scenario of scenarios) {
    let baselineResult = scenario.runBaseline();
    let optimizedResult = scenario.runOptimized();
    assert.deepEqual(
      optimizedResult,
      baselineResult,
      `Equivalence mismatch for scenario: ${scenario.name}`,
    );
    for (let i = 1; i < scenario.warmupRuns; i++) {
      baselineResult = scenario.runBaseline();
      optimizedResult = scenario.runOptimized();
    }

    const baselineMs = measureMedianMs(scenario.runs, () => scenario.runBaseline());
    const optimizedMs = measureMedianMs(scenario.runs, () => scenario.runOptimized());
    const speedup = baselineMs / Math.max(optimizedMs, 1e-6);

    console.log(
      `${scenario.name}: baseline=${baselineMs.toFixed(3)}ms optimized=${optimizedMs.toFixed(3)}ms speedup=${speedup.toFixed(2)}x`,
    );
  }
} finally {
  Object.defineProperty(i18n, "resolvedLanguage", {
    value: originalResolvedLanguage,
    configurable: true,
    writable: true,
  });
}

console.log("\nAll assert.deepEqual equivalence checks passed.");
