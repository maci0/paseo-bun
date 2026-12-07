import assert from "node:assert/strict";
import { DiffStream } from "../paseo/packages/client/src/diff/stream.ts";
import type { DiffState } from "../paseo/packages/client/src/diff/index.ts";
import { DiffOpcode, type DiffBegin } from "../paseo/packages/protocol/src/binary-frames/diff.ts";

const count = Number(process.argv[2] ?? 100_000);
const rounds = Number(process.argv[3] ?? 1);
assert(Number.isSafeInteger(count) && count > 1);
assert(Number.isSafeInteger(rounds) && rounds > 0);
const baseline = process.argv[4];
const chunked = process.argv[5] === "--chunks";
const Stream = baseline ? ((await import(baseline)).DiffStream as typeof DiffStream) : DiffStream;
const entries: DiffBegin["entries"] = Array.from({ length: count }, (_, index) => ({
  path: `src/${index}.ts`,
  oldPath: null,
  change: "modified",
  content: "text",
  additions: 1,
  deletions: 0,
  body: false,
}));
const begin: DiffBegin = {
  opcode: DiffOpcode.Begin,
  slot: 0,
  revision: 1,
  baseRevision: 0,
  baseSha: "",
  headSha: "head",
  mergeBaseSha: "",
  entries,
};
const changedIndex = Math.floor(count / 2);
const refreshes = [2, 3].map((additions) => {
  const refresh = entries.slice();
  refresh[changedIndex] = { ...entries[changedIndex]!, additions, body: true };
  return refresh;
});

const manifests = refreshes.map((entries) =>
  chunked ? [entries.slice(0, changedIndex), entries.slice(changedIndex)] : [entries],
);

let ready: Extract<DiffState, { phase: "ready" }> | undefined;
const stream = new Stream((state) => {
  if (state.phase === "ready") ready = state;
});
stream.receive(begin);
stream.receive({
  opcode: DiffOpcode.End,
  slot: 0,
  revision: 1,
  diffTooLarge: true,
  omitted: entries.map((entry) => entry.path),
  error: null,
});
assert(ready);
const unchanged = ready.files[0];
const start = performance.now();
for (let round = 0; round < rounds; round++) {
  const revision = round + 2;
  const refresh = refreshes[round % 2]!;
  const [first, remaining] = manifests[round % 2]!;
  stream.receive({ ...begin, revision, baseRevision: revision - 1, entries: first! });
  if (remaining)
    stream.receive({
      opcode: DiffOpcode.Manifest,
      slot: 0,
      revision,
      entries: remaining,
      omitted: [],
    });
  stream.receive({
    opcode: DiffOpcode.Bodies,
    slot: 0,
    revision,
    files: [{ path: refresh[changedIndex]!.path, hunks: [] }],
  });
  stream.receive({
    opcode: DiffOpcode.End,
    slot: 0,
    revision,
    diffTooLarge: true,
    omitted: [],
    error: null,
  });
  assert.equal(ready.files.length, count);
  assert.equal(ready.files[0], unchanged);
  assert.equal(ready.files[changedIndex]!.additions, refresh[changedIndex]!.additions);
}
console.log({ count, rounds, wallMs: performance.now() - start });
