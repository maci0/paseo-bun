import assert from "node:assert/strict";
import type { TFunction } from "i18next";
import { i18n } from "../paseo/packages/app/src/i18n/i18next.ts";
import {
  clampPct,
  formatAgo,
  formatAmount,
  formatPct,
  formatResetLabel,
  formatResetTime,
  formatShortAmount,
} from "../paseo/packages/app/src/usage/format.ts";
import type { UsageBalanceUnit } from "../paseo/packages/app/src/usage/types.ts";
import { formatTimeOfDay, localCalendarDaysBetween } from "../paseo/packages/app/src/utils/time.ts";

/** Exact pre-optimization `formatPct` baseline. */
function baselineFormatPct(value: number, locale?: string): string {
  const resolvedLocale = locale ?? i18n.resolvedLanguage;
  return new Intl.NumberFormat(resolvedLocale, {
    style: "percent",
    maximumFractionDigits: 0,
  }).format(clampPct(value) / 100);
}

/** Exact pre-optimization `formatCount` baseline. */
function baselineFormatCount(value: number): string {
  return new Intl.NumberFormat(i18n.resolvedLanguage).format(value);
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Exact pre-optimization `formatResetLabel` baseline (exercising uncached `formatCount`). */
function baselineFormatResetLabel(
  iso: string | null | undefined,
  retained = false,
  now = Date.now(),
  t: TFunction = i18n.t,
): string | null {
  if (!iso) return null;
  const diffMs = new Date(iso).getTime() - now;
  if (!Number.isFinite(diffMs)) return null;
  if (diffMs <= 0) {
    return retained
      ? t("providerUsage.timing.resetTimePassed")
      : t("providerUsage.timing.resettingNow");
  }
  const days = Math.floor(diffMs / DAY_MS);
  const hours = Math.floor((diffMs % DAY_MS) / HOUR_MS);
  const minutes = Math.floor((diffMs % HOUR_MS) / MINUTE_MS);
  let parts: Array<{ unit: "days" | "hours" | "minutes"; count: number }>;
  if (days === 1 && hours === 0) {
    parts = [{ unit: "hours", count: 24 }];
  } else if (days > 0) {
    parts =
      hours > 0
        ? [
            { unit: "days", count: days },
            { unit: "hours", count: hours },
          ]
        : [{ unit: "days", count: days }];
  } else if (hours > 0) {
    parts =
      minutes > 0
        ? [
            { unit: "hours", count: hours },
            { unit: "minutes", count: minutes },
          ]
        : [{ unit: "hours", count: hours }];
  } else {
    parts = [{ unit: "minutes", count: minutes }];
  }
  const formatted = parts.map((part) =>
    t(`providerUsage.duration.${part.unit}`, {
      count: part.count,
      value: baselineFormatCount(part.count),
    }),
  );
  const duration = formatted[1]
    ? t("providerUsage.duration.pair", { first: formatted[0], second: formatted[1] })
    : formatted[0];
  return t("providerUsage.timing.resetsIn", { duration });
}

/** Exact pre-optimization `formatAgo` baseline (exercising uncached `formatCount`). */
function baselineFormatAgo(
  iso: string | null | undefined,
  now = Date.now(),
  t: TFunction = i18n.t,
): string | null {
  if (!iso) return null;
  const diffMs = now - new Date(iso).getTime();
  if (!Number.isFinite(diffMs)) return null;
  if (diffMs < 60_000) return t("providerUsage.timing.justNow");
  const diffMinutes = Math.floor(diffMs / 60_000);
  const diffHours = Math.floor(diffMinutes / 60);
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays > 0) {
    return t("providerUsage.timing.daysAgo", {
      count: diffDays,
      value: baselineFormatCount(diffDays),
    });
  }
  if (diffHours > 0) {
    return t("providerUsage.timing.hoursAgo", {
      count: diffHours,
      value: baselineFormatCount(diffHours),
    });
  }
  return t("providerUsage.timing.minutesAgo", {
    count: diffMinutes,
    value: baselineFormatCount(diffMinutes),
  });
}

/** Exact pre-optimization `formatResetTime` baseline. */
function baselineFormatResetTime(
  iso: string | null | undefined,
  now = Date.now(),
  t: TFunction = i18n.t,
): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  const diffMs = at.getTime() - now;
  if (!Number.isFinite(diffMs) || diffMs <= 0) return null;
  const time = formatTimeOfDay(at);
  const locale = i18n.resolvedLanguage;
  const dayDiff = localCalendarDaysBetween(new Date(now), at);
  if (dayDiff === 0) return time;
  if (dayDiff <= 6) {
    const weekday = at.toLocaleDateString(locale, { weekday: "short" });
    return t("providerUsage.timing.resetsAtWeekday", { weekday, time });
  }
  const date = at.toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric" });
  return t("providerUsage.timing.resetsAtDate", { date, time });
}

/** Exact pre-optimization `formatAmount` baseline. */
function baselineFormatAmount(
  value: number,
  unit: UsageBalanceUnit,
  locale: string | undefined = i18n.resolvedLanguage,
): string {
  if (!Number.isFinite(value)) value = 0;
  switch (unit) {
    case "usd":
      return new Intl.NumberFormat(locale, {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: value !== 0 && Math.abs(value) < 1 ? 4 : 2,
      }).format(value);
    case "tokens":
      return new Intl.NumberFormat(locale, {
        notation: "compact",
        maximumFractionDigits: 1,
      }).format(value);
    default:
      return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
  }
}

/** Exact pre-optimization `formatShortAmount` baseline. */
function baselineFormatShortAmount(
  value: number,
  unit: UsageBalanceUnit,
  locale: string | undefined = i18n.resolvedLanguage,
): string {
  const currency: Intl.NumberFormatOptions =
    unit === "usd" ? { style: "currency", currency: "USD" } : {};
  if (unit === "tokens" || Math.abs(value) >= 1000) {
    return new Intl.NumberFormat(locale, {
      ...currency,
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(value);
  }
  const fractionDigits = Number.isInteger(value) ? 0 : 2;
  return new Intl.NumberFormat(locale, {
    ...currency,
    minimumFractionDigits: unit === "usd" ? fractionDigits : 0,
    maximumFractionDigits: fractionDigits,
  }).format(value);
}

const CALLS = 10_000;
const LOCALES = ["en", "fr", "ja"] as const;
const UNITS: readonly UsageBalanceUnit[] = ["usd", "tokens", "credits", "requests"];
const AMOUNT_VALUES = [0, 0.0123, 0.5, 14, 12.5, 420, 999.95, 1234.5, 12_345, 1_234_567];
const PCT_VALUES = [0, 7, 25, 42, 68.4, 99.6, 100];

const NOW = new Date(2026, 9, 29, 12, 0).getTime();
const RESET_ISOS = [
  new Date(2026, 9, 29, 15, 0).toISOString(),
  new Date(2026, 9, 30, 11, 59).toISOString(),
  new Date(2026, 10, 2, 16, 30).toISOString(),
  new Date(2026, 10, 4, 15, 0).toISOString(),
  new Date(2026, 10, 5, 10, 0).toISOString(),
  new Date(2026, 10, 15, 18, 45).toISOString(),
];
const AGO_ISOS = [
  new Date(NOW - 5 * MINUTE_MS).toISOString(),
  new Date(NOW - 3 * HOUR_MS).toISOString(),
  new Date(NOW - 4 * DAY_MS).toISOString(),
  new Date(NOW - 1_234 * DAY_MS).toISOString(),
];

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
    name: `formatPct (${CALLS.toLocaleString()} calls, en/fr/ja)`,
    warmupRuns: 2,
    runs: 9,
    runBaseline: () => {
      const out = Array.from<string>({ length: CALLS });
      for (let i = 0; i < CALLS; i++) {
        out[i] = baselineFormatPct(PCT_VALUES[i % PCT_VALUES.length]!, LOCALES[i % LOCALES.length]);
      }
      return out;
    },
    runOptimized: () => {
      const out = Array.from<string>({ length: CALLS });
      for (let i = 0; i < CALLS; i++) {
        out[i] = formatPct(PCT_VALUES[i % PCT_VALUES.length]!, LOCALES[i % LOCALES.length]);
      }
      return out;
    },
  },
  {
    name: `formatAmount (${CALLS.toLocaleString()} calls, all units, en/fr/ja)`,
    warmupRuns: 2,
    runs: 9,
    runBaseline: () => {
      const out = Array.from<string>({ length: CALLS });
      for (let i = 0; i < CALLS; i++) {
        out[i] = baselineFormatAmount(
          AMOUNT_VALUES[i % AMOUNT_VALUES.length]!,
          UNITS[i % UNITS.length]!,
          LOCALES[i % LOCALES.length],
        );
      }
      return out;
    },
    runOptimized: () => {
      const out = Array.from<string>({ length: CALLS });
      for (let i = 0; i < CALLS; i++) {
        out[i] = formatAmount(
          AMOUNT_VALUES[i % AMOUNT_VALUES.length]!,
          UNITS[i % UNITS.length]!,
          LOCALES[i % LOCALES.length],
        );
      }
      return out;
    },
  },
  {
    name: `formatShortAmount (${CALLS.toLocaleString()} calls, all units, en/fr/ja)`,
    warmupRuns: 2,
    runs: 9,
    runBaseline: () => {
      const out = Array.from<string>({ length: CALLS });
      for (let i = 0; i < CALLS; i++) {
        out[i] = baselineFormatShortAmount(
          AMOUNT_VALUES[i % AMOUNT_VALUES.length]!,
          UNITS[i % UNITS.length]!,
          LOCALES[i % LOCALES.length],
        );
      }
      return out;
    },
    runOptimized: () => {
      const out = Array.from<string>({ length: CALLS });
      for (let i = 0; i < CALLS; i++) {
        out[i] = formatShortAmount(
          AMOUNT_VALUES[i % AMOUNT_VALUES.length]!,
          UNITS[i % UNITS.length]!,
          LOCALES[i % LOCALES.length],
        );
      }
      return out;
    },
  },
  {
    name: `formatResetTime (${CALLS.toLocaleString()} calls, today/weekday/date)`,
    warmupRuns: 2,
    runs: 9,
    runBaseline: () => {
      const out = Array.from<string | null>({ length: CALLS });
      for (let i = 0; i < CALLS; i++) {
        out[i] = baselineFormatResetTime(RESET_ISOS[i % RESET_ISOS.length], NOW);
      }
      return out;
    },
    runOptimized: () => {
      const out = Array.from<string | null>({ length: CALLS });
      for (let i = 0; i < CALLS; i++) {
        out[i] = formatResetTime(RESET_ISOS[i % RESET_ISOS.length], NOW);
      }
      return out;
    },
  },
  {
    name: `formatResetLabel + formatAgo (${CALLS.toLocaleString()} calls, formatCount)`,
    warmupRuns: 2,
    runs: 9,
    runBaseline: () => {
      const out = Array.from<string | null>({ length: CALLS });
      for (let i = 0; i < CALLS; i++) {
        out[i] =
          i % 2 === 0
            ? baselineFormatResetLabel(RESET_ISOS[i % RESET_ISOS.length], false, NOW)
            : baselineFormatAgo(AGO_ISOS[i % AGO_ISOS.length], NOW);
      }
      return out;
    },
    runOptimized: () => {
      const out = Array.from<string | null>({ length: CALLS });
      for (let i = 0; i < CALLS; i++) {
        out[i] =
          i % 2 === 0
            ? formatResetLabel(RESET_ISOS[i % RESET_ISOS.length], false, NOW)
            : formatAgo(AGO_ISOS[i % AGO_ISOS.length], NOW);
      }
      return out;
    },
  },
];

console.log(
  "App usage format benchmark (baseline vs optimized: cached Intl.NumberFormat & Intl.DateTimeFormat)\n",
);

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

console.log("\nAll assert.deepEqual equivalence checks passed.");
