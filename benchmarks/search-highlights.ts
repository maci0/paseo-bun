import assert from "node:assert/strict";
import { findHighlightRanges } from "../paseo/packages/app/src/components/ui/highlighted-text-segments.ts";

const count = Number(process.argv[2] ?? 100_000);
assert(Number.isSafeInteger(count) && count > 0);
const baselinePath = process.argv[3];
const before = baselinePath
  ? ((await import(baselinePath)).findHighlightRanges as typeof findHighlightRanges)
  : null;
const query = "bulling retrie";
const options = { typoTolerant: true };
const fields = ["Billing retries", "billing logic", "retry", "no match here"];
const expected = fields.map((field) => (before ?? findHighlightRanges)(query, field, options));
for (const [index, field] of fields.entries()) {
  assert.deepEqual(findHighlightRanges(query, field, options), expected[index]);
}
const baseline: number[] = [];
const current: number[] = [];
for (let run = 0; run < 6; run++) {
  const oldMs = before ? measure(before) : null;
  const newMs = measure(findHighlightRanges);
  if (run === 0) continue;
  if (oldMs !== null) baseline.push(oldMs);
  current.push(newMs);
}
console.log(
  JSON.stringify({
    fields: count,
    beforeMedianMs: baseline.sort((a, b) => a - b)[2],
    afterMedianMs: current.sort((a, b) => a - b)[2],
  }),
);

function measure(highlight: typeof findHighlightRanges) {
  let spans = 0;
  const started = performance.now();
  for (let index = 0; index < count; index++) {
    spans += highlight(query, fields[index % fields.length]!, options).length;
  }
  const elapsed = performance.now() - started;
  const expectedSpans = expected.reduce(
    (total, ranges, index) =>
      total + ranges.length * Math.floor((count + fields.length - 1 - index) / fields.length),
    0,
  );
  assert.equal(spans, expectedSpans);
  return elapsed;
}
