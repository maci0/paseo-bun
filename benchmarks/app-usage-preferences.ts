import assert from "node:assert/strict";
import { displayPercent, resolveUsageSnapshot } from "../paseo/packages/app/src/usage/model.ts";
import {
  arrangeUsageReports,
  DEFAULT_USAGE_PREFERENCES,
  effectiveUsagePins,
  type UsagePin,
  type UsagePreferences,
} from "../paseo/packages/app/src/usage/preferences.ts";
import type { UsageReportEntry } from "../paseo/packages/app/src/usage/types.ts";

/** Exact pre-optimization `usagePinKey` baseline. */
function baselineUsagePinKey(sourceId: string, windowId: string): string {
  return JSON.stringify([sourceId, windowId]);
}

/** Exact pre-optimization `effectiveUsagePins` baseline. */
function baselineEffectiveUsagePins(
  preferences: UsagePreferences,
  reports: readonly UsageReportEntry[],
): UsagePin[] {
  if (preferences.pins !== null) return preferences.pins;
  const pins = new Map<string, UsagePin>();
  for (const entry of reports) {
    const snapshot = resolveUsageSnapshot(entry);
    if (!snapshot) continue;
    const withPercent = snapshot.report.windows.filter(
      (window) => displayPercent(window, preferences.displayAs) !== null,
    );
    const marked = withPercent.filter((window) => window.summary);
    for (const window of marked.length > 0 ? marked : withPercent.slice(0, 1)) {
      pins.set(baselineUsagePinKey(entry.sourceId, window.id), {
        sourceId: entry.sourceId,
        windowId: window.id,
      });
    }
  }
  return [...pins.values()];
}

/** Exact pre-optimization `compareByDefaultOrder` baseline. */
function baselineCompareByDefaultOrder(a: UsageReportEntry, b: UsageReportEntry): number {
  return (
    a.sourceLabel.localeCompare(b.sourceLabel) ||
    (a.account.label ?? "").localeCompare(b.account.label ?? "") ||
    a.id.localeCompare(b.id)
  );
}

/** Exact pre-optimization `arrangeUsageReports` baseline. */
function baselineArrangeUsageReports(
  reports: readonly UsageReportEntry[],
  preferences: UsagePreferences,
): UsageReportEntry[] {
  const rank = new Map(preferences.cardOrder.map((id, index) => [id, index]));
  return [...reports].sort((a, b) => {
    const rankA = rank.get(a.id);
    const rankB = rank.get(b.id);
    if (rankA !== undefined && rankB !== undefined) return rankA - rankB;
    if (rankA !== undefined) return -1;
    if (rankB !== undefined) return 1;
    return baselineCompareByDefaultOrder(a, b);
  });
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SOURCES = [
  { id: "claude", label: "Claude" },
  { id: "codex", label: "Codex" },
  { id: "copilot", label: "Copilot" },
  { id: "gemini", label: "Gemini" },
  { id: "cursor", label: "Cursor" },
  { id: "anthropic:api", label: "Anthropic API" },
  { id: 'openai","org', label: "OpenAI Org" },
] as const;

const ACCOUNTS = [undefined, "", "Personal", "Work", "Team Alpha", "Team Beta", "Prod"] as const;
const WINDOW_IDS = ["five_hour", "weekly", "monthly", "daily:burst", 'tier","pro'] as const;

function buildReports(count: number, seed: number): UsageReportEntry[] {
  const rand = createMulberry32(seed);
  const reports: UsageReportEntry[] = [];
  for (let i = 0; i < count; i++) {
    const source = SOURCES[Math.floor(rand() * SOURCES.length)]!;
    const accountLabel = ACCOUNTS[Math.floor(rand() * ACCOUNTS.length)];
    const hasSummary = rand() < 0.75;
    const isError = rand() < 0.05;
    const id = `${source.id}:acct-${String(Math.floor(rand() * count)).padStart(5, "0")}-${i}`;
    if (isError) {
      reports.push({
        id,
        sourceId: source.id,
        sourceLabel: source.label,
        account: accountLabel === undefined ? {} : { label: accountLabel },
        fetchedAt: "2026-10-02T00:00:00Z",
        report: { status: "error", error: "timeout" },
      });
      continue;
    }
    const winCount = 2 + Math.floor(rand() * 3);
    const windows = [];
    for (let w = 0; w < winCount; w++) {
      const winId = WINDOW_IDS[(i + w) % WINDOW_IDS.length]!;
      const usedPct = Math.floor(rand() * 100);
      windows.push({
        id: winId,
        label: `Window ${winId}`,
        summary: hasSummary && w < 2,
        usedPct,
      });
    }
    reports.push({
      id,
      sourceId: source.id,
      sourceLabel: source.label,
      account: accountLabel === undefined ? {} : { label: accountLabel },
      fetchedAt: "2026-10-02T00:00:00Z",
      report: {
        status: "available",
        windows,
      },
    });
  }
  return reports;
}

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
  count: number;
  seed: number;
  warmupRuns: number;
  runs: number;
  runBaseline: (reports: readonly UsageReportEntry[], prefs: UsagePreferences) => unknown;
  runOptimized: (reports: readonly UsageReportEntry[], prefs: UsagePreferences) => unknown;
  buildPrefs: (reports: readonly UsageReportEntry[]) => UsagePreferences;
}

const scenarios: Scenario[] = [
  {
    name: "arrangeUsageReports (500 reports, empty cardOrder)",
    count: 500,
    seed: 101,
    warmupRuns: 3,
    runs: 15,
    buildPrefs: () => DEFAULT_USAGE_PREFERENCES,
    runBaseline: baselineArrangeUsageReports,
    runOptimized: arrangeUsageReports,
  },
  {
    name: "arrangeUsageReports (5,000 reports, empty cardOrder)",
    count: 5_000,
    seed: 202,
    warmupRuns: 2,
    runs: 11,
    buildPrefs: () => DEFAULT_USAGE_PREFERENCES,
    runBaseline: baselineArrangeUsageReports,
    runOptimized: arrangeUsageReports,
  },
  {
    name: "arrangeUsageReports (500 reports, 10% partial cardOrder)",
    count: 500,
    seed: 303,
    warmupRuns: 3,
    runs: 15,
    buildPrefs: (reports) => ({
      ...DEFAULT_USAGE_PREFERENCES,
      cardOrder: reports
        .filter((_, idx) => idx % 10 === 0)
        .map((r) => r.id)
        .toReversed(),
    }),
    runBaseline: baselineArrangeUsageReports,
    runOptimized: arrangeUsageReports,
  },
  {
    name: "arrangeUsageReports (5,000 reports, 10% partial cardOrder)",
    count: 5_000,
    seed: 404,
    warmupRuns: 2,
    runs: 11,
    buildPrefs: (reports) => ({
      ...DEFAULT_USAGE_PREFERENCES,
      cardOrder: reports
        .filter((_, idx) => idx % 10 === 0)
        .map((r) => r.id)
        .toReversed(),
    }),
    runBaseline: baselineArrangeUsageReports,
    runOptimized: arrangeUsageReports,
  },
  {
    name: "effectiveUsagePins (500 reports, default pins)",
    count: 500,
    seed: 505,
    warmupRuns: 5,
    runs: 25,
    buildPrefs: () => DEFAULT_USAGE_PREFERENCES,
    runBaseline: (reports, prefs) => baselineEffectiveUsagePins(prefs, reports),
    runOptimized: (reports, prefs) => effectiveUsagePins(prefs, reports),
  },
  {
    name: "effectiveUsagePins (5,000 reports, default pins)",
    count: 5_000,
    seed: 606,
    warmupRuns: 3,
    runs: 15,
    buildPrefs: () => DEFAULT_USAGE_PREFERENCES,
    runBaseline: (reports, prefs) => baselineEffectiveUsagePins(prefs, reports),
    runOptimized: (reports, prefs) => effectiveUsagePins(prefs, reports),
  },
];

console.log(
  "App usage preferences benchmark (baseline vs optimized: arrangeUsageReports & effectiveUsagePins)\n",
);

for (const scenario of scenarios) {
  const reports = buildReports(scenario.count, scenario.seed);
  const prefs = scenario.buildPrefs(reports);

  let baselineResult = scenario.runBaseline(reports, prefs);
  let optimizedResult = scenario.runOptimized(reports, prefs);
  assert.deepEqual(
    optimizedResult,
    baselineResult,
    `Equivalence mismatch for scenario: ${scenario.name}`,
  );
  for (let i = 1; i < scenario.warmupRuns; i++) {
    baselineResult = scenario.runBaseline(reports, prefs);
    optimizedResult = scenario.runOptimized(reports, prefs);
  }

  const baselineMs = measureMedianMs(scenario.runs, () => scenario.runBaseline(reports, prefs));
  const optimizedMs = measureMedianMs(scenario.runs, () => scenario.runOptimized(reports, prefs));
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);

  console.log(
    `${scenario.name}: baseline=${baselineMs.toFixed(3)}ms optimized=${optimizedMs.toFixed(3)}ms speedup=${speedup.toFixed(2)}x`,
  );
}

console.log("\nAll assert.deepEqual equivalence checks passed.");
