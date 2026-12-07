import assert from "node:assert/strict";
import type { FetchRecentProviderSessionEntry } from "../paseo/packages/client/src/daemon-client.ts";
import { aggregateSessionEntries } from "../paseo/packages/app/src/components/import-session-sheet-view-model.ts";

const count = Number(process.argv[2] ?? 100_000);
assert(Number.isSafeInteger(count) && count > 0);
const pages: FetchRecentProviderSessionEntry[][] = [[], [], [], []];
for (let index = 0; index < count; index++) {
  pages[index % pages.length]!.push({
    providerId: "claude",
    providerLabel: "Claude Code",
    providerHandleId: String(index),
    cwd: "/work/demo",
    title: "Session",
    firstPromptPreview: null,
    lastPromptPreview: null,
    lastActivityAt: new Date(
      Date.UTC(2026, 0, 1) + (Math.imul(index, 2654435761) >>> 0),
    ).toISOString(),
  });
}
const oldQueries = pages.map((entries) => ({
  data: { response: { entries }, requestError: null },
  isLoading: false,
  isPending: false,
}));
const baseline = process.argv[3] ? (await import(process.argv[3])).aggregateSessionEntries : null;
const expected = baseline ? baseline(oldQueries) : aggregateSessionEntries(pages);
assert.equal(expected.length, count);
const before: number[] = [];
const after: number[] = [];

function time(run: () => FetchRecentProviderSessionEntry[]) {
  const start = performance.now();
  const output = run();
  const elapsed = performance.now() - start;
  assert.equal(output.length, expected.length);
  for (let index = 0; index < expected.length; index++)
    assert.equal(output[index], expected[index]);
  return elapsed;
}

for (let index = 0; index < 6; index++) {
  const oldTime = baseline ? time(() => baseline(oldQueries)) : null;
  const newTime = time(() => aggregateSessionEntries(pages));
  if (index === 0) continue;
  if (oldTime !== null) before.push(oldTime);
  after.push(newTime);
}
const median = (times: number[]) => times.sort((left, right) => left - right)[2];
console.log(
  JSON.stringify({ entries: count, beforeMedianMs: median(before), afterMedianMs: median(after) }),
);
