import assert from "node:assert/strict";
import {
  prepareWorkspaceObservationTargets,
  WorkspaceDirectory,
} from "../paseo/packages/server/src/server/workspace-directory.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const eager = process.argv.includes("--eager");
assert(Number.isSafeInteger(count) && count > 0);
const workspaces = Array.from({ length: count }, (_, index) => ({
  workspaceId: String(index),
  cwd: "/bench/checkout",
  kind: "local_checkout" as const,
  projectId: index % 7 === 0 ? "archived" : "active",
  background: false,
  pinned: false,
  observationActivityMs: index,
}));
const projects = [{ projectId: "archived", archivedAt: "2026-01-01T00:00:00Z" }];
const directory = new WorkspaceDirectory({
  workspaceRegistry: { listColdObservationRecords: async () => workspaces },
  projectRegistry: { list: async () => projects },
} as ConstructorParameters<typeof WorkspaceDirectory>[0]);

const started = performance.now();
let previous = started;
let maxGapMs = 0;
const tick = () => {
  const now = performance.now();
  maxGapMs = Math.max(maxGapMs, now - previous);
  previous = now;
};
const heartbeat = setInterval(tick, 10);
const targets = eager
  ? (
      await prepareWorkspaceObservationTargets(
        workspaces.filter((row) => row.projectId !== "archived").filter(() => true),
      )
    ).map((row) => ({ id: row.workspaceId, workspaceDirectory: row.cwd, workspaceKind: row.kind }))
  : await directory.listObservationTargets();
tick();
clearInterval(heartbeat);
const prepareMs = performance.now() - started;
let expected = count - 1;
let retained = 0;
for (const target of targets) {
  if (expected % 7 === 0) expected--;
  assert.equal(Number(target.id), expected--);
  assert.equal(target.workspaceDirectory, "/bench/checkout");
  assert.equal(target.workspaceKind, "local_checkout");
  retained++;
}
assert.equal(retained, count - Math.ceil(count / 7));
console.log(
  JSON.stringify({
    count,
    eager,
    retained,
    prepareMs,
    maxGapMs,
    totalMs: performance.now() - started,
  }),
);
