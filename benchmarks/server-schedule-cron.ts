import assert from "node:assert/strict";
import {
  parseCronExpression,
  type ParsedCronExpression,
} from "../paseo/packages/protocol/src/schedule/cron-expression.ts";
import type { ScheduleCadence } from "../paseo/packages/protocol/src/schedule/types.ts";
import { computeNextRunAt } from "../paseo/packages/server/src/server/schedule/cron.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation of computeNextRunAt
// ---------------------------------------------------------------------------

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const GREGORIAN_CYCLE_DAYS = 146_097;

function baselineAssertValidTimeZone(timeZone: string): void {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date(0));
  } catch {
    throw new Error(`Invalid cron time zone: ${timeZone}`);
  }
}

function baselineCreateCronOffsetReader(timeZone: string): (time: number) => number {
  baselineAssertValidTimeZone(timeZone);

  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "longOffset",
  });

  return (time) => {
    const zone = formatter.formatToParts(time).find((part) => part.type === "timeZoneName")!.value;
    if (zone === "GMT") {
      return 0;
    }

    const [hours, minutes, seconds = 0] = zone.slice(4).split(":").map(Number);
    const sign = zone[3] === "-" ? -1 : 1;
    return Math.floor(sign * (hours * 60 + minutes + seconds / 60)) * MINUTE_MS;
  };
}

function baselineFindOffsetChange({
  start,
  end,
  offset,
  readOffset,
}: {
  start: number;
  end: number;
  offset: number;
  readOffset: (time: number) => number;
}): number {
  while (end - start > MINUTE_MS) {
    const middle = Math.floor((start + end) / (2 * MINUTE_MS)) * MINUTE_MS;
    if (readOffset(middle) === offset) {
      start = middle;
    } else {
      end = middle;
    }
  }
  return end;
}

function baselineGetMatchingMinutes(cron: ParsedCronExpression): number[] {
  const minutes: number[] = [];
  for (let hour = 0; hour < 24; hour += 1) {
    if (!cron.hour.matches(hour)) {
      continue;
    }
    for (let minute = 0; minute < 60; minute += 1) {
      if (cron.minute.matches(minute)) {
        minutes.push((hour * 60 + minute) * MINUTE_MS);
      }
    }
  }
  return minutes;
}

function baselineComputeNextRunAt(cadence: ScheduleCadence, after: Date): Date {
  if (cadence.type === "every") {
    return new Date(after.getTime() + cadence.everyMs);
  }

  const cron = parseCronExpression(cadence.expression);
  const hasWildcardDay = cron.dayOfMonth.isWildcard || cron.dayOfWeek.isWildcard;
  const matchesDate = (month: number, dayOfMonth: number, dayOfWeek: number): boolean => {
    const dayOfMonthMatches = cron.dayOfMonth.matches(dayOfMonth);
    const dayOfWeekMatches = cron.dayOfWeek.matches(dayOfWeek);
    const dayMatches = hasWildcardDay
      ? dayOfMonthMatches && dayOfWeekMatches
      : dayOfMonthMatches || dayOfWeekMatches;
    return cron.month.matches(month) && dayMatches;
  };

  const matchesUtcDate = (time: number): boolean => {
    const date = new Date(time);
    return matchesDate(date.getUTCMonth() + 1, date.getUTCDate(), date.getUTCDay());
  };

  const firstMinute = (Math.floor(after.getTime() / MINUTE_MS) + 1) * MINUTE_MS;
  const firstDay = Math.floor(firstMinute / DAY_MS) * DAY_MS;
  const limit = firstDay + (GREGORIAN_CYCLE_DAYS + 2) * DAY_MS;
  const readOffset =
    cadence.timezone === undefined || cadence.timezone === "UTC"
      ? undefined
      : baselineCreateCronOffsetReader(cadence.timezone);
  const matchingMinutes = baselineGetMatchingMinutes(cron);

  const findMatch = (start: number, end: number, offset: number): number | undefined => {
    const localStart = start + offset;
    const localEnd = end + offset;
    for (let day = Math.floor(localStart / DAY_MS) * DAY_MS; day < localEnd; day += DAY_MS) {
      if (matchesUtcDate(day)) {
        const minute = matchingMinutes.find((value) => day + value >= localStart);
        if (minute !== undefined && day + minute < localEnd) {
          return day + minute - offset;
        }
      }
    }
    return undefined;
  };

  for (let day = firstDay; day < limit; day += DAY_MS) {
    if (
      !matchesUtcDate(day) &&
      (!readOffset || (!matchesUtcDate(day - DAY_MS) && !matchesUtcDate(day + DAY_MS)))
    ) {
      continue;
    }

    const start = Math.max(day, firstMinute);
    const end = day + DAY_MS;
    const startOffset = readOffset?.(start) ?? 0;
    const endOffset = readOffset?.(end - MINUTE_MS) ?? 0;
    const change =
      readOffset && startOffset !== endOffset
        ? baselineFindOffsetChange({ start, end: end - MINUTE_MS, offset: startOffset, readOffset })
        : end;

    const first = findMatch(start, change, startOffset);
    if (first !== undefined) {
      return new Date(first);
    }
    if (change < end) {
      const second = findMatch(change, end, endOffset);
      if (second !== undefined) {
        return new Date(second);
      }
    }
  }

  throw new Error(`Unable to compute next run time for cron expression: ${cadence.expression}`);
}

// ---------------------------------------------------------------------------
// Dataset & benchmark harness
// ---------------------------------------------------------------------------

interface WorkloadItem {
  cadence: ScheduleCadence;
  after: Date;
}

function createRng(seedInit: number): () => number {
  let seed = seedInit | 0;
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildWorkload(
  count: number,
  expressions: readonly string[],
  timezones: readonly (string | undefined)[],
  seed: number,
): WorkloadItem[] {
  const rand = createRng(seed);
  const anchors = [
    Date.UTC(2026, 0, 5, 13, 30, 0),
    Date.UTC(2026, 2, 8, 6, 30, 0), // US spring-forward
    Date.UTC(2026, 6, 6, 12, 0, 0),
    Date.UTC(2026, 9, 25, 0, 30, 0), // EU fall-back
    Date.UTC(2026, 10, 1, 5, 30, 0), // US fall-back
    Date.UTC(2028, 1, 28, 22, 0, 0), // Leap day
  ];

  const items: WorkloadItem[] = [];
  for (let i = 0; i < count; i += 1) {
    const expression = expressions[Math.floor(rand() * expressions.length)]!;
    const timezone = timezones[Math.floor(rand() * timezones.length)];
    const anchor = anchors[Math.floor(rand() * anchors.length)]!;
    const jitterMs = Math.floor((rand() - 0.5) * 6 * DAY_MS);
    items.push({
      cadence:
        timezone === undefined
          ? { type: "cron", expression }
          : { type: "cron", expression, timezone },
      after: new Date(anchor + jitterMs),
    });
  }
  return items;
}

function runWorkload(
  fn: (cadence: ScheduleCadence, after: Date) => Date,
  items: readonly WorkloadItem[],
): number[] {
  const out: number[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    out.push(fn(item.cadence, item.after).getTime());
  }
  return out;
}

function benchSync(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i += 1) {
    fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

const STANDARD_EXPRESSIONS = [
  "* * * * *",
  "*/5 * * * *",
  "0,15,30,45 9-17 * * 1-5",
  "0 9 * * 1-5",
  "30 1 * * *",
  "30 2 * * *",
  "0 9 1 * 1",
  "59 23 * * 0,6",
];

const SPARSE_EXPRESSIONS = ["0 0 29 2 *", "0 0 31 12 *", "30 2 14 3 *", "0 9 1,15 1,6,12 1"];

const IANA_TIMEZONES: readonly string[] = [
  "America/New_York",
  "Europe/London",
  "Asia/Tokyo",
  "Asia/Kolkata",
  "Australia/Sydney",
  "Pacific/Chatham",
  "Pacific/Kiritimati",
];

const MIXED_TIMEZONES: readonly (string | undefined)[] = [undefined, "UTC", ...IANA_TIMEZONES];

interface Scenario {
  name: string;
  items: WorkloadItem[];
  warmup: number;
  runs: number;
}

const scenarios: Scenario[] = [
  {
    name: "1k mixed UTC + IANA",
    items: buildWorkload(1_000, STANDARD_EXPRESSIONS, MIXED_TIMEZONES, 101),
    warmup: 1,
    runs: 5,
  },
  {
    name: "5k mixed UTC + IANA",
    items: buildWorkload(5_000, STANDARD_EXPRESSIONS, MIXED_TIMEZONES, 202),
    warmup: 1,
    runs: 5,
  },
  {
    name: "10k UTC dense & weekday",
    items: buildWorkload(10_000, STANDARD_EXPRESSIONS, [undefined, "UTC"], 303),
    warmup: 1,
    runs: 5,
  },
  {
    name: "10k IANA timezones",
    items: buildWorkload(10_000, STANDARD_EXPRESSIONS, IANA_TIMEZONES, 404),
    warmup: 1,
    runs: 5,
  },
  {
    name: "1k sparse & leap-day",
    items: buildWorkload(
      1_000,
      SPARSE_EXPRESSIONS,
      [undefined, "America/New_York", "Pacific/Kiritimati"],
      505,
    ),
    warmup: 1,
    runs: 5,
  },
];

console.log("Server Schedule Cron computeNextRunAt Benchmark (median ms)");
console.log("=".repeat(84));

for (const scenario of scenarios) {
  const baselineOut = runWorkload(baselineComputeNextRunAt, scenario.items);
  const optimizedOut = runWorkload(computeNextRunAt, scenario.items);
  assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

  const baseMs = benchSync(
    () => runWorkload(baselineComputeNextRunAt, scenario.items),
    scenario.warmup,
    scenario.runs,
  );
  const optMs = benchSync(
    () => runWorkload(computeNextRunAt, scenario.items),
    scenario.warmup,
    scenario.runs,
  );
  const speedup = baseMs / optMs;

  console.log(
    `${scenario.name.padEnd(32)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
  );
}
