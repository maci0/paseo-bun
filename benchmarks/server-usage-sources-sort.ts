import assert from "node:assert/strict";
import {
  compareTargetReports,
  type TargetUsageReport,
} from "../paseo/packages/server/src/server/plugins/usage-sources/index.ts";

/** Exact pre-optimization `canonicalJson` and `compareTargetReports` baseline. */
function baselineCanonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, nested) =>
    nested !== null && typeof nested === "object" && !Array.isArray(nested)
      ? Object.fromEntries(Object.entries(nested).sort(([a], [b]) => a.localeCompare(b)))
      : nested,
  );
}

function baselineCompareTargetReports(a: TargetUsageReport, b: TargetUsageReport): number {
  const rank = (report: TargetUsageReport): number => {
    if (report.status === "pending") return 0;
    switch (report.entry.report.status) {
      case "available":
        return report.stale ? 4 : 5;
      case "error":
        return report.entry.lastSuccessful ? 3 : 1;
      case "unavailable":
        return 2;
      case "not_fetched":
        return 1;
    }
  };
  const difference = rank(a) - rank(b);
  if (difference) return difference;
  const timeA = a.status === "ready" ? (a.entry.successfulAt ?? a.entry.fetchedAt) : "";
  const timeB = b.status === "ready" ? (b.entry.successfulAt ?? b.entry.fetchedAt) : "";
  return (
    timeA.localeCompare(timeB) || baselineCanonicalJson(a).localeCompare(baselineCanonicalJson(b))
  );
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

type Distribution = "all-tied" | "mixed-tied-buckets";

function buildReports(
  count: number,
  distribution: Distribution,
  timestampBuckets: number,
  seed: number,
): TargetUsageReport[] {
  const rand = createMulberry32(seed);
  const baseMs = Date.parse("2026-04-01T12:00:00.000Z");
  const timestamps: string[] = [];
  for (let i = 0; i < timestampBuckets; i += 1) {
    timestamps.push(new Date(baseMs + i * 60_000).toISOString());
  }

  const reports: TargetUsageReport[] = [];
  for (let i = 0; i < count; i += 1) {
    const id = `claude:acct-${i}`;
    const ts = timestamps[Math.floor(rand() * timestamps.length)]!;
    const usedA = Math.floor(rand() * 100);
    const usedB = Math.floor(rand() * 100);

    if (distribution === "all-tied") {
      reports.push({
        id,
        status: "ready",
        stale: false,
        entry: {
          id,
          sourceId: "claude",
          sourceLabel: "Claude",
          account: { label: `user-${i}@example.com` },
          fetchedAt: ts,
          successfulAt: ts,
          report: {
            status: "available",
            planLabel: i % 2 === 0 ? "Pro" : "Max",
            windows: [
              { id: "five_hour", label: "5h", usedPct: usedA },
              { id: "seven_day", label: "7d", usedPct: usedB },
            ],
          },
        },
      });
      continue;
    }

    const kind = Math.floor(rand() * 6);
    if (kind === 0) {
      reports.push({
        id,
        status: "pending",
        sourceId: "claude",
        sourceLabel: "Claude",
        account: `user-${i}@example.com`,
      });
    } else if (kind === 1) {
      reports.push({
        id,
        status: "ready",
        stale: false,
        entry: {
          id,
          sourceId: "claude",
          sourceLabel: "Claude",
          account: { label: `user-${i}@example.com` },
          fetchedAt: ts,
          report: { status: "error", error: `timeout-${i % 16}` },
        },
      });
    } else if (kind === 2) {
      reports.push({
        id,
        status: "ready",
        stale: false,
        entry: {
          id,
          sourceId: "claude",
          sourceLabel: "Claude",
          account: { label: `user-${i}@example.com` },
          fetchedAt: ts,
          report: {
            status: "unavailable",
            problem: { kind: "no_quota", detail: `quota-${i % 8}` },
          },
        },
      });
    } else if (kind === 3) {
      reports.push({
        id,
        status: "ready",
        stale: false,
        entry: {
          id,
          sourceId: "claude",
          sourceLabel: "Claude",
          account: { label: `user-${i}@example.com` },
          fetchedAt: ts,
          successfulAt: ts,
          report: { status: "error", error: `rate-limit-${i % 16}` },
          lastSuccessful: {
            fetchedAt: timestamps[0]!,
            report: {
              status: "available",
              windows: [{ id: "five_hour", label: "5h", usedPct: usedA }],
            },
          },
        },
      });
    } else {
      reports.push({
        id,
        status: "ready",
        stale: kind === 4,
        entry: {
          id,
          sourceId: "claude",
          sourceLabel: "Claude",
          account: { label: `user-${i}@example.com` },
          fetchedAt: ts,
          successfulAt: ts,
          report: {
            status: "available",
            planLabel: i % 2 === 0 ? "Pro" : "Max",
            windows: [
              { id: "five_hour", label: "5h", usedPct: usedA },
              { id: "seven_day", label: "7d", usedPct: usedB },
            ],
          },
        },
      });
    }
  }
  return reports;
}

function shallowCloneReports(reports: readonly TargetUsageReport[]): TargetUsageReport[] {
  return reports.map((report) => ({ ...report }));
}

function measureMedianMs(
  runs: number,
  prepare: () => TargetUsageReport[],
  fn: (input: TargetUsageReport[]) => unknown,
): number {
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const input = prepare();
    const start = performance.now();
    fn(input);
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

interface Scenario {
  name: string;
  count: number;
  distribution: Distribution;
  timestampBuckets: number;
  coldCache: boolean;
  seed: number;
  runs: number;
}

const scenarios: Scenario[] = [
  {
    name: "10k tied-rank/timestamp reports (cold WeakMap)",
    count: 10_000,
    distribution: "all-tied",
    timestampBuckets: 1,
    coldCache: true,
    seed: 101,
    runs: 5,
  },
  {
    name: "10k tied-rank/timestamp reports (warm WeakMap)",
    count: 10_000,
    distribution: "all-tied",
    timestampBuckets: 1,
    coldCache: false,
    seed: 102,
    runs: 5,
  },
  {
    name: "25k mixed-rank with 8 timestamp buckets (cold WeakMap)",
    count: 25_000,
    distribution: "mixed-tied-buckets",
    timestampBuckets: 8,
    coldCache: true,
    seed: 201,
    runs: 3,
  },
  {
    name: "50k mixed-rank with 64 timestamp buckets (cold WeakMap)",
    count: 50_000,
    distribution: "mixed-tied-buckets",
    timestampBuckets: 64,
    coldCache: true,
    seed: 301,
    runs: 3,
  },
  {
    name: "100k mixed-rank with 512 timestamp buckets (cold WeakMap)",
    count: 100_000,
    distribution: "mixed-tied-buckets",
    timestampBuckets: 512,
    coldCache: true,
    seed: 401,
    runs: 3,
  },
];

console.log("Server usage-sources compareTargetReports benchmark (baseline vs optimized)\n");

for (const scenario of scenarios) {
  const reports = buildReports(
    scenario.count,
    scenario.distribution,
    scenario.timestampBuckets,
    scenario.seed,
  );

  const baselineResult = reports.slice().sort(baselineCompareTargetReports);
  const optimizedResult = shallowCloneReports(reports).sort(compareTargetReports);
  assert.deepEqual(
    optimizedResult,
    baselineResult,
    `Equivalence mismatch for scenario: ${scenario.name}`,
  );

  const prepare = scenario.coldCache ? () => shallowCloneReports(reports) : () => reports.slice();

  const baselineMs = measureMedianMs(scenario.runs, prepare, (input) =>
    input.sort(baselineCompareTargetReports),
  );
  const optimizedMs = measureMedianMs(scenario.runs, prepare, (input) =>
    input.sort(compareTargetReports),
  );
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);

  console.log(
    `${scenario.name}: baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
  );
}
