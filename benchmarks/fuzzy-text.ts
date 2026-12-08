import assert from "node:assert/strict";
import {
  fuzzyPolicyForToken,
  scoreMatch,
} from "../paseo/packages/protocol/src/search/text-match.ts";

const count = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(count) && count > 0);
const baselinePath = process.argv.find((arg) => arg.startsWith("--baseline="))?.slice(11);
const baseline: typeof scoreMatch | undefined = baselinePath
  ? (await import(baselinePath)).scoreMatch
  : undefined;

const cases = [
  ["configurtaion", "configuration deployment reconciliation documentation"],
  ["zebraworktree", "checkout verification documentation and deployment"],
  ["reconcilation", "reconciliation configuration verification"],
  ["thraed", "threadsummary thread metadata"],
  ["mian", "configuration branch main maintenance"],
  ["abxcd", "abcd archive record"],
  ["aXbcd9456", "abckd9456 configuration longword"],
  ["examinatoin", "examnation investigation examination"],
].map(([query, title]) => ({ query, title, options: { fuzzy: fuzzyPolicyForToken(query) } }));

if (baseline) {
  let seed = 0x4321;
  const next = (max: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 8) % max;
  };
  const alphabet = "abcdeXYZżè0123";
  const generate = (length: number) =>
    Array.from({ length }, () => alphabet[next(alphabet.length)]).join("");
  for (let index = 0; index < 100_000; index++) {
    const query = generate(next(24) + 1);
    const edited = query.slice(0, next(query.length)) + generate(next(5));
    const title = [
      generate(next(12)),
      edited + query.slice(edited.length),
      generate(next(12)),
    ].join(" ");
    const options = {
      fuzzy: { maxEdits: next(6), transpositionsOnly: next(4) === 0 },
      subsequence: next(2) === 0,
    };
    assert.deepEqual(scoreMatch(query, title, options), baseline(query, title, options));
  }
}

function run(score: typeof scoreMatch) {
  let checksum = 0;
  const started = performance.now();
  for (let index = 0; index < count; index++) {
    const { query, title, options } = cases[index % cases.length];
    const match = score(query, title, options);
    checksum += match ? match.tier + match.offset + (match.spread ?? 0) + 1 : 0;
  }
  return { wallMs: performance.now() - started, checksum };
}
const before = baseline ? run(baseline) : undefined;
const after = run(scoreMatch);
if (before) assert.equal(after.checksum, before.checksum);
assert(after.checksum > 0);
console.log(JSON.stringify({ count, before, after }));
