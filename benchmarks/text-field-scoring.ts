import assert from "node:assert/strict";
import { prepareTextFieldsScorer } from "../paseo/packages/protocol/src/search/text-match.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const baselinePath = process.argv[3];
assert(Number.isSafeInteger(count) && count > 0);

const fixtures = [
  ["STRIPE", "workspaces/stripe-billing", "add stripe to billing", "stripe"],
  ["starlight", "stripe integrations", "billing/internal/fixtures", "billing"],
  ["stripe", "billing", "change summary", "worktree"],
  ["unrelated", "deploy", "quality checks", "lint"],
];

function measure(prepare: typeof prepareTextFieldsScorer, iterations: number) {
  const score = prepare("stripe billing");
  let checksum = 0;
  const start = performance.now();
  for (let index = 0; index < iterations; index++) {
    const match = score(fixtures[index % fixtures.length]!);
    checksum += match ? 1 + match.tier + match.offset : 0;
  }
  return { ms: performance.now() - start, checksum };
}

const candidate = prepareTextFieldsScorer;
const baseline: typeof candidate | undefined = baselinePath
  ? (await import(baselinePath)).prepareTextFieldsScorer
  : undefined;
if (baseline) {
  assert.deepEqual(
    fixtures.map(baseline("stripe billing")),
    fixtures.map(candidate("stripe billing")),
  );
  measure(baseline, 50_000);
}
measure(candidate, 50_000);
const before = baseline && measure(baseline, count);
const after = measure(candidate, count);
if (before) assert.equal(after.checksum, before.checksum);
console.log(
  JSON.stringify({ rows: count, before, after, peakRssKiB: process.resourceUsage().maxRSS }),
);
