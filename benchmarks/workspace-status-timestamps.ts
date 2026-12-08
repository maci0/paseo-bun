import assert from "node:assert/strict";
import { WorkspaceDirectory } from "../paseo/packages/server/src/server/workspace-directory.ts";

const count = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(count) && count > 1);
const firstTimestamp = Date.UTC(2026, 0, 1);
const agents = Array.from({ length: count }, (_, index) => ({
  status: "running",
  updatedAt: new Date(firstTimestamp + ((index * 65_537) % count)).toISOString(),
}));
const terminal = {
  bucket: "running",
  changedAtIso: new Date(firstTimestamp + count).toISOString(),
};
const baseline = process.env.PASEO_BENCH_TIMESTAMP_BASELINE;
const before: typeof WorkspaceDirectory | undefined = baseline
  ? (await import(baseline)).WorkspaceDirectory
  : undefined;

type TimestampSelector = {
  findNewestTimestampInBucket(
    candidates: typeof agents,
    terminals: (typeof terminal)[],
    bucket: "running",
  ): string | null;
};

for (const program of before
  ? [before, WorkspaceDirectory, WorkspaceDirectory, before]
  : [WorkspaceDirectory]) {
  Bun.gc(true);
  const started = performance.now();
  const result = (program.prototype as unknown as TimestampSelector).findNewestTimestampInBucket(
    agents,
    [terminal],
    "running",
  );
  assert.equal(result, terminal.changedAtIso);
  console.log(
    JSON.stringify({
      count,
      baseline: program === before,
      elapsedMs: performance.now() - started,
      rssBytes: process.memoryUsage.rss(),
    }),
  );
}
