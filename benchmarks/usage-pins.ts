import assert from "node:assert/strict";
import { mergeStreamedReports, upsertReport } from "../paseo/packages/app/src/usage/model.ts";
import { resolvePinnedUsage } from "../paseo/packages/app/src/usage/pinned.ts";
import {
  DEFAULT_USAGE_PREFERENCES,
  indexUsagePins,
  isUsagePinned,
} from "../paseo/packages/app/src/usage/preferences.ts";
import type { UsageReportEntry } from "../paseo/packages/app/src/usage/types.ts";

const count = Number(process.argv[2] ?? 10_000);
assert(Number.isSafeInteger(count) && count > 0);
const mode = process.argv[3];
const sparse = process.argv[4] === "--sparse";
const reports = Array.from(
  { length: count },
  (_, index): UsageReportEntry => ({
    id: String(index),
    sourceId: String(index),
    sourceLabel: sparse ? String(Math.imul(index, 2654435761) >>> 0) : "Benchmark",
    account: {},
    fetchedAt: "2026-01-01T00:00:00.000Z",
    report: {
      status: "available",
      windows: [
        { id: "weekly", label: "Weekly", usedPct: 31, summary: true },
        { id: "monthly", label: "Monthly", usedPct: 25 },
      ],
    },
  }),
);

if (mode === "--merge" || mode === "--merge-baseline") {
  const start = performance.now();
  const merged =
    mode === "--merge"
      ? mergeStreamedReports(undefined, reports)
      : reports.reduce<UsageReportEntry[]>((current, report) => upsertReport(current, report), []);
  const wallMs = performance.now() - start;
  assert.equal(merged.length, reports.length);
  assert(merged.every((entry, index) => entry === reports[index]));
  console.log({ count, wallMs });
  process.exit(0);
}

if (mode === "--lookup" || mode === "--lookup-baseline") {
  const lookups = Number(process.argv[4] ?? count * 2);
  assert(Number.isSafeInteger(lookups) && lookups > 0 && lookups % 2 === 0);
  const start = performance.now();
  const index = mode === "--lookup" ? indexUsagePins(DEFAULT_USAGE_PREFERENCES, reports) : null;
  let matches = 0;
  for (let lookup = 0; lookup < lookups; lookup++) {
    const sourceId = reports[Math.floor(lookup / 2) % count]!.sourceId;
    const windowId = lookup % 2 === 0 ? "weekly" : "monthly";
    const pinned = index
      ? index.get(sourceId)?.has(windowId)
      : isUsagePinned(DEFAULT_USAGE_PREFERENCES, { sourceId, windowId }, reports);
    if (pinned) matches++;
  }
  assert.equal(matches, lookups / 2);
  console.log({
    count,
    lookups,
    wallMs: performance.now() - start,
    peakRssMiB: process.resourceUsage().maxRSS / 1024,
  });
  process.exit(0);
}

const baselinePath = mode;
const resolve = baselinePath
  ? ((await import(baselinePath)).resolvePinnedUsage as typeof resolvePinnedUsage)
  : resolvePinnedUsage;

const preferences = sparse
  ? { ...DEFAULT_USAGE_PREFERENCES, pins: [{ sourceId: "0", windowId: "weekly" }] }
  : DEFAULT_USAGE_PREFERENCES;
const samples = [];
for (let sample = 0; sample < 6; sample++) {
  const start = performance.now();
  const summary = resolve(reports, preferences);
  const wallMs = performance.now() - start;
  assert.equal(summary.length, sparse ? 1 : count);
  assert(summary.every((entry) => entry.windows.length === 1 && entry.windows[0]?.percent === 31));
  if (sample > 0) samples.push(wallMs);
}
samples.sort((a, b) => a - b);
console.log({ count, medianMs: samples[2], peakRssMiB: process.resourceUsage().maxRSS / 1024 });
