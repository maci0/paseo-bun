import assert from "node:assert/strict";
import { scoreMatch } from "../paseo/packages/protocol/src/search/text-match.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const samples = Number(process.argv[4] ?? 5);
assert(Number.isSafeInteger(count) && count > 0);
assert(Number.isSafeInteger(samples) && samples > 0);

const fixtures = [
  ["build", "build build build build build build build build"],
  ["build", "building rebuild build building build"],
  ["build", "rebuild rebuild rebuild rebuild rebuild rebuild"],
  ["build", "deploy test lint"],
] as const;
const baseline = process.argv[3]
  ? ((await import(process.argv[3])).scoreMatch as typeof scoreMatch)
  : null;
const expected = fixtures.map(([query, title]) => scoreMatch(query, title));
if (baseline) {
  assert.deepEqual(
    fixtures.map(([query, title]) => baseline(query, title)),
    expected,
  );
}

function measure(score: typeof scoreMatch, evaluations: number) {
  let checksum = 0;
  const start = performance.now();
  for (let index = 0; index < evaluations; index++) {
    const [query, title] = fixtures[index % fixtures.length]!;
    const result = score(query, title);
    checksum += result ? 1 + result.tier + result.offset : 0;
  }
  const ms = performance.now() - start;
  assert.equal(
    checksum,
    expected.reduce((total, result, index) => {
      const occurrences = Math.floor((evaluations + fixtures.length - 1 - index) / fixtures.length);
      return total + (result ? occurrences * (1 + result.tier + result.offset) : 0);
    }, 0),
  );
  return ms;
}

const before: number[] = [];
const after: number[] = [];
if (baseline) measure(baseline, 10_000);
measure(scoreMatch, 10_000);
for (let index = 0; index < samples; index++) {
  if (baseline) before.push(measure(baseline, count));
  after.push(measure(scoreMatch, count));
}
const median = (values: number[]) =>
  values.sort((left, right) => left - right)[Math.floor(values.length / 2)];
console.log(
  JSON.stringify({
    evaluationsPerSample: count,
    samples,
    beforeMedianMs: median(before),
    afterMedianMs: median(after),
    peakRssKiB: process.resourceUsage().maxRSS,
  }),
);
