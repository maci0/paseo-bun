import assert from "node:assert/strict";
import {
  sumDiffHeaders,
  type DiffFileHeader,
} from "../paseo/packages/app/src/git/diff-snapshot.ts";
import { areAllDiffFilesCollapsed } from "../paseo/packages/app/src/git/diff-tree.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const rounds = Number(process.argv[3] ?? 20);
const baseline = process.argv[4] === "--baseline";
assert(Number.isSafeInteger(count) && count > 0);
assert(Number.isSafeInteger(rounds) && rounds > 0);
const headers: DiffFileHeader[] = Array.from({ length: count }, (_, i) => ({
  path: `src/file-${i}.ts`,
  isNew: false,
  isDeleted: false,
  additions: 1,
  deletions: 0,
}));
const collapsed = new Set(headers.map((file) => file.path));
const revisions = [headers.slice(), headers.slice()];
const start = performance.now();
let previous: DiffFileHeader[] | undefined;
let totals: ReturnType<typeof sumDiffHeaders> | undefined;
let allCollapsed = false;
let calculations = 0;
for (let round = 0; round < rounds; round++) {
  const input = baseline ? revisions[round % revisions.length]! : headers;
  if (previous !== input) {
    previous = input;
    totals = baseline
      ? input.reduce(
          (sum, file) => ({
            additions: sum.additions + file.additions,
            deletions: sum.deletions + file.deletions,
          }),
          { additions: 0, deletions: 0 },
        )
      : sumDiffHeaders(input);
    allCollapsed = areAllDiffFilesCollapsed(input, collapsed);
    calculations++;
  }
  assert(totals?.additions === count && totals.deletions === 0 && allCollapsed);
}
assert.equal(calculations, baseline ? rounds : 1);
console.log({ count, rounds, calculations, wallMs: performance.now() - start });
