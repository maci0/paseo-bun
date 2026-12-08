import assert from "node:assert/strict";
import { WorkspaceLabelService } from "../paseo/packages/server/src/server/workspace-labels/internal/service.ts";
import type { WorkspaceLabelCatalogStore } from "../paseo/packages/server/src/server/workspace-labels/internal/catalog-store.ts";
import pino from "../paseo/node_modules/pino/pino.js";
import {
  FileBackedWorkspaceRegistry,
  createPersistedWorkspaceRecord,
  type PersistedWorkspaceRecord,
} from "../paseo/packages/server/src/server/workspace-registry.ts";

const count = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(count) && count > 0);
const repeats = Number(process.argv[3] ?? 0);
assert(Number.isSafeInteger(repeats) && repeats >= 0);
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
  get(id: string) {
    return id === matching.workspaceId ? matching : undefined;
  },
  *values() {
    for (let index = 0; index < count; index++) {
      reads++;
      yield unlabeled;
    }
    reads++;
    yield matching;
  },
};
const generatedRecords = records as unknown as ReadonlyMap<string, PersistedWorkspaceRecord>;
class SyntheticRegistry extends FileBackedWorkspaceRegistry {
  protected override async readCommittedRecords<T>(
    read: (snapshot: ReadonlyMap<string, PersistedWorkspaceRecord>) => T,
  ): Promise<T> {
    return read(generatedRecords);
  }

  protected override async applyUpdates<T>(input: {
    stage: (snapshot: ReadonlyMap<string, PersistedWorkspaceRecord>) => { result: T };
  }): Promise<T> {
    return input.stage(generatedRecords).result;
  }
}
const registry = new SyntheticRegistry("unused.json", pino({ level: "silent" }));
const labels = [{ name: "Blocked", color: "red" }] as const;
const catalog = {
  countAssignments: (key: string) => registry.countLabelAssignments(key),
  commit(planner: Parameters<WorkspaceLabelCatalogStore["commit"]>[0], labelKey?: string) {
    return registry.commitWorkspaceLabelMutation({
      labelKey,
      stage(selected) {
        const mutation = planner(labels, selected);
        if (mutation.workspaceUpdates.length > 0) {
          assert.equal(mutation.workspaceUpdates.length, 1);
          const [updated] = mutation.workspaceUpdates;
          assert(updated);
          assert.equal(updated.workspaceId, matching.workspaceId);
          assert.deepEqual(updated.labels, ["Other"]);
        }
        return { updates: mutation.workspaceUpdates, result: mutation.result, forcePersist: false };
      },
      beforeWorkspaceWrite: async () => {},
      afterWorkspaceWrite: async () => {},
      afterCommit: () => {},
      publish: false,
    });
  },
};
const service = new WorkspaceLabelService(catalog as unknown as WorkspaceLabelCatalogStore);

const start = performance.now();
assert.equal(await service.countAffectedWorkspaces("blocked"), 1);
const countMs = performance.now() - start;
const repeated = performance.now();
for (let index = 0; index < repeats; index++) {
  assert.equal(await service.countAffectedWorkspaces("blocked"), 1);
}
const repeatMs = performance.now() - repeated;
const deleting = performance.now();
assert.deepEqual(await service.delete("Blocked"), { affectedWorkspaceCount: 1 });
const deleteMs = performance.now() - deleting;
assert([1, 2, repeats + 2].includes(reads / (count + 1)));
console.log(JSON.stringify({ count, repeats, reads, countMs, repeatMs, deleteMs }));
