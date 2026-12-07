import assert from "node:assert/strict";
import { resolvePinnedUsage } from "../paseo/packages/app/src/usage/pinned.ts";
import { DEFAULT_USAGE_PREFERENCES } from "../paseo/packages/app/src/usage/preferences.ts";
import type { UsageReportEntry } from "../paseo/packages/app/src/usage/types.ts";

const count = Number(process.argv[2] ?? 10_000);
assert(Number.isSafeInteger(count) && count > 0);
const reports = Array.from({ length: count }, (_, index): UsageReportEntry => ({
  id: String(index),
  sourceId: String(index),
  sourceLabel: "Benchmark",
  account: {},
  fetchedAt: "2026-01-01T00:00:00.000Z",
  report: {
    status: "available",
    windows: [
      { id: "weekly", label: "Weekly", usedPct: 31, summary: true },
      { id: "monthly", label: "Monthly", usedPct: 25 },
    ],
  },
}));

const baselinePath = process.argv[3];
const resolve = baselinePath
  ? ((await import(baselinePath)).resolvePinnedUsage as typeof resolvePinnedUsage)
  : resolvePinnedUsage;

const samples = [];
for (let sample = 0; sample < 6; sample++) {
  const start = performance.now();
  const summary = resolve(reports, DEFAULT_USAGE_PREFERENCES);
  const wallMs = performance.now() - start;
  assert.equal(summary.length, count);
  assert(summary.every((entry) => entry.windows.length === 1 && entry.windows[0]?.percent === 31));
  if (sample > 0) samples.push(wallMs);
}
samples.sort((a, b) => a - b);
console.log({ count, medianMs: samples[2], peakRssMiB: process.resourceUsage().maxRSS / 1024 });
