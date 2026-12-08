import assert from "node:assert/strict";
import { resolveWorkspaceIdForPath } from "../paseo/packages/server/src/server/resolve-workspace-id-for-path.ts";
import { createPersistedWorkspaceRecord } from "../paseo/packages/server/src/server/workspace-registry.ts";

const count = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(count) && count > 0);
const exactOnly = process.argv.includes("--exact-only");
const timestamp = "2026-01-01T00:00:00.000Z";
function workspace(workspaceId: string, cwd: string) {
  return createPersistedWorkspaceRecord({
    workspaceId,
    projectId: "project",
    cwd,
    kind: "directory",
    displayName: workspaceId,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

const target = "/registry/project/package";
const unrelated = workspace("unrelated", "/registry/project-old");
const exact = workspace("exact", target);
const archived = { ...exact, workspaceId: "archived", archivedAt: timestamp };
const ancestor = workspace("ancestor", "/registry/project");

for (const mode of exactOnly ? ["exact"] : ["exact", "ancestor"]) {
  let reads = 0;
  function* catalog() {
    if (mode === "exact") {
      reads += 2;
      yield archived;
      yield exact;
    }
    for (let index = 0; index < count; index++) {
      reads++;
      yield unrelated;
    }
    if (mode === "ancestor") {
      reads++;
      yield ancestor;
    }
  }
  const start = performance.now();
  assert.equal(resolveWorkspaceIdForPath(target, catalog()), mode);
  console.log(JSON.stringify({ mode, count, reads, ms: performance.now() - start }));
}
