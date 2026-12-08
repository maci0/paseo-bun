import assert from "node:assert/strict";
import { filterAndRankComboboxOptions } from "../paseo/packages/app/src/components/ui/combobox-options.ts";

const count = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(count) && count >= 10_000);
const options = Array.from({ length: count }, (_, index) => ({
  id: `project-${index}`,
  label: index % 100 === 0 ? `Release ${index / 100}` : `Workspace ${index}`,
}));
const queries = ["release", "release 4", "release 41", "release 415"];
const variants: [string, typeof filterAndRankComboboxOptions][] = [];
const baseline = process.argv[3];
if (baseline) variants.push(["before", (await import(baseline)).filterAndRankComboboxOptions]);
variants.push(["after", filterAndRankComboboxOptions]);

let expected: string[][] | undefined;
for (const [name, rank] of variants) {
  const samples = queries.map(() => [] as number[]);
  let ids: string[][] = [];
  for (let run = 0; run < 5; run++) {
    const catalog = options.slice();
    Bun.gc(true);
    ids = queries.map((query, index) => {
      const start = performance.now();
      const matches = rank(catalog, query);
      const elapsed = performance.now() - start;
      if (run > 0) samples[index]!.push(elapsed);
      return matches.map(({ id }) => id);
    });
    if (expected) assert.deepEqual(ids, expected);
    else expected = ids;
  }
  const timings = samples.map((times, index) => {
    times.sort((left, right) => left - right);
    return {
      query: queries[index],
      matches: ids[index]!.length,
      medianMs: (times[1]! + times[2]!) / 2,
    };
  });
  console.log(JSON.stringify({ name, options: count, timings }));
}
