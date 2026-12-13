import assert from "node:assert/strict";
import {
  describeCompactTimeAgo,
  describeTimeAgo,
  formatMessageTimestamp,
  formatTimeOfDay,
  localCalendarDaysBetween,
  type RelativeTimeLabel,
} from "../paseo/packages/app/src/utils/time.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const ABSOLUTE_AFTER_MS = 7 * DAY_MS;

/** Exact pre-optimization `describeTimeAgo` baseline. */
function baselineDescribeTimeAgo(date: Date, now: Date): RelativeTimeLabel {
  const elapsedMs = now.getTime() - date.getTime();
  if (elapsedMs < MINUTE_MS) {
    return { label: "just now", resolution: "minute" };
  }
  if (elapsedMs < HOUR_MS) {
    return { label: `${Math.floor(elapsedMs / MINUTE_MS)}m ago`, resolution: "minute" };
  }
  if (elapsedMs < DAY_MS) {
    return { label: `${Math.floor(elapsedMs / HOUR_MS)}h ago`, resolution: "hour" };
  }
  if (elapsedMs < ABSOLUTE_AFTER_MS) {
    return { label: `${Math.floor(elapsedMs / DAY_MS)}d ago`, resolution: "day" };
  }
  const month = date.toLocaleDateString("en-US", { month: "short" });
  return { label: `${month} ${date.getDate()}`, resolution: "static" };
}

/** Exact pre-optimization `formatMessageTimestamp` baseline. */
function baselineFormatMessageTimestamp(date: Date, now: Date): string {
  const time = formatTimeOfDay(date);
  const daysAgo = localCalendarDaysBetween(date, now);

  if (daysAgo === 0) {
    return time;
  }

  if (daysAgo > 0 && daysAgo < 7) {
    const weekday = date.toLocaleDateString(undefined, { weekday: "long" });
    return `${weekday} ${time}`;
  }

  const dateLabel = date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  return `${dateLabel}, ${time}`;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

const NOW = new Date(2026, 6, 16, 12, 0, 0);
const COUNT = 10_000;

// Deterministic 10k mixed dates covering now, 5m, 3h, 3d, 30d, 400d, and all 12 months.
const mixedDates: Date[] = [];
const olderDates: Date[] = [];
const weekdayDates: Date[] = [];

for (let i = 0; i < COUNT; i += 1) {
  const bucket = i % 10;
  let offsetMs: number;
  if (bucket === 0) {
    offsetMs = (i % 55) * 1_000;
  } else if (bucket === 1) {
    offsetMs = (1 + (i % 58)) * MINUTE_MS;
  } else if (bucket === 2) {
    offsetMs = (1 + (i % 23)) * HOUR_MS;
  } else if (bucket === 3 || bucket === 4) {
    offsetMs = (1 + (i % 6)) * DAY_MS + (i % 23) * HOUR_MS;
  } else {
    offsetMs = (7 + (i % 400)) * DAY_MS + (i % 23) * HOUR_MS + (i % 59) * MINUTE_MS;
  }
  mixedDates.push(new Date(NOW.getTime() - offsetMs));
  olderDates.push(new Date(NOW.getTime() - ((8 + (i % 400)) * DAY_MS + (i % 23) * HOUR_MS)));
  weekdayDates.push(new Date(NOW.getTime() - ((1 + (i % 6)) * DAY_MS + (i % 12) * HOUR_MS)));
}

// Verify invalid Date equivalence up front.
const invalidDate = new Date(Number.NaN);
assert.deepEqual(describeTimeAgo(invalidDate, NOW), baselineDescribeTimeAgo(invalidDate, NOW));
assert.deepEqual(describeCompactTimeAgo(invalidDate, NOW), {
  label: "Invalid Date NaN",
  resolution: "static",
});
assert.throws(() => formatMessageTimestamp(invalidDate, NOW), RangeError);
assert.throws(() => baselineFormatMessageTimestamp(invalidDate, NOW), RangeError);

interface BenchCase<T> {
  name: string;
  dates: readonly Date[];
  baseline: (date: Date, now: Date) => T;
  optimized: (date: Date, now: Date) => T;
  samples: number;
}

function runBench<T>(bench: BenchCase<T>): void {
  const baselineOutputs = bench.dates.map((d) => bench.baseline(d, NOW));
  const optimizedOutputs = bench.dates.map((d) => bench.optimized(d, NOW));
  assert.deepEqual(optimizedOutputs, baselineOutputs, `Equivalence mismatch for ${bench.name}`);

  // Warmup
  for (let w = 0; w < 2; w += 1) {
    for (let i = 0; i < bench.dates.length; i += 1) {
      bench.baseline(bench.dates[i]!, NOW);
      bench.optimized(bench.dates[i]!, NOW);
    }
  }

  const timePass = (fn: (date: Date, now: Date) => T): number => {
    const start = performance.now();
    let checksum = 0;
    for (let i = 0; i < bench.dates.length; i += 1) {
      const res = fn(bench.dates[i]!, NOW);
      checksum += typeof res === "string" ? res.length : (res as RelativeTimeLabel).label.length;
    }
    const elapsed = performance.now() - start;
    assert.ok(checksum > 0);
    return elapsed;
  };

  const baselineSamples: number[] = [];
  const optimizedSamples: number[] = [];
  for (let s = 0; s < bench.samples; s += 1) {
    if (s % 2 === 0) {
      baselineSamples.push(timePass(bench.baseline));
      optimizedSamples.push(timePass(bench.optimized));
    } else {
      optimizedSamples.push(timePass(bench.optimized));
      baselineSamples.push(timePass(bench.baseline));
    }
  }

  const baselineMs = median(baselineSamples);
  const optimizedMs = median(optimizedSamples);
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);

  console.log(
    `${bench.name} (n=${bench.dates.length}): baseline=${baselineMs.toFixed(3)}ms optimized=${optimizedMs.toFixed(3)}ms speedup=${speedup.toFixed(2)}x`,
  );
}

console.log("App utils/time benchmark (baseline vs optimized, 10k dates)\n");

runBench({
  name: "describeTimeAgo (mixed 10k)",
  dates: mixedDates,
  baseline: baselineDescribeTimeAgo,
  optimized: describeTimeAgo,
  samples: 7,
});

runBench({
  name: "describeTimeAgo (>7d static dates 10k)",
  dates: olderDates,
  baseline: baselineDescribeTimeAgo,
  optimized: describeTimeAgo,
  samples: 7,
});

runBench({
  name: "formatMessageTimestamp (mixed 10k)",
  dates: mixedDates,
  baseline: baselineFormatMessageTimestamp,
  optimized: formatMessageTimestamp,
  samples: 7,
});

runBench({
  name: "formatMessageTimestamp (1-6d weekday 10k)",
  dates: weekdayDates,
  baseline: baselineFormatMessageTimestamp,
  optimized: formatMessageTimestamp,
  samples: 7,
});

runBench({
  name: "formatMessageTimestamp (>7d full date 10k)",
  dates: olderDates,
  baseline: baselineFormatMessageTimestamp,
  optimized: formatMessageTimestamp,
  samples: 7,
});
