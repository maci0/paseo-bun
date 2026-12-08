import assert from "node:assert/strict";
import { WorkspaceLabelService } from "../paseo/packages/server/src/server/workspace-labels/internal/service.ts";
import type { WorkspaceLabelCatalogStore } from "../paseo/packages/server/src/server/workspace-labels/internal/catalog-store.ts";
import {
  createPersistedWorkspaceRecord,
  type PersistedWorkspaceRecord,
} from "../paseo/packages/server/src/server/workspace-registry.ts";

const count = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(count) && count > 0);
const timestamp = "2026-01-01T00:00:00.000Z";
const unlabeled = createPersistedWorkspaceRecord({
  workspaceId: "unlabeled",
  projectId: "project",
  cwd: "/workspace",
  kind: "directory",
  displayName: "Workspace",
  createdAt: timestamp,
  updatedAt: timestamp,
});
const matching = {
  ...unlabeled,
  workspaceId: "matching",
  archivedAt: timestamp,
  labels: ["Blocked", "Other"],
};
let reads = 0;
const records = {
  *values() {
    for (let index = 0; index < count; index++) {
      reads++;
      yield unlabeled;
    }
    reads++;
    yield matching;
  },
};
const labels = [{ name: "Blocked", color: "red" }] as const;
const catalog = {
  async commit(planner: Parameters<WorkspaceLabelCatalogStore["commit"]>[0]) {
    const mutation = planner(
      labels,
      records as unknown as ReadonlyMap<string, PersistedWorkspaceRecord>,
    );
    if (mutation.workspaceUpdates.length > 0) {
      assert.equal(mutation.workspaceUpdates.length, 1);
      const [updated] = mutation.workspaceUpdates;
      assert(updated);
      assert.equal(updated.workspaceId, matching.workspaceId);
      assert.deepEqual(updated.labels, ["Other"]);
    }
    return mutation.result;
  },
};
const service = new WorkspaceLabelService(catalog as unknown as WorkspaceLabelCatalogStore);

const start = performance.now();
assert.equal(await service.countAffectedWorkspaces("blocked"), 1);
const countMs = performance.now() - start;
const deleting = performance.now();
assert.deepEqual(await service.delete("Blocked"), { affectedWorkspaceCount: 1 });
const deleteMs = performance.now() - deleting;
assert.equal(reads, (count + 1) * 2);
console.log(JSON.stringify({ count, reads, countMs, deleteMs }));
