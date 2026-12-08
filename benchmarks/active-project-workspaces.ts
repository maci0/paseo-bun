import assert from "node:assert/strict";
import {
  createPersistedProjectRecord,
  createPersistedWorkspaceRecord,
  resolveActiveProjectWorkspaces,
  type PersistedProjectRecord,
} from "../paseo/packages/server/src/server/workspace-registry.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const rounds = Number(process.argv[3] ?? 10);
const mode = process.argv[4];
assert(Number.isSafeInteger(count) && count >= 32);
assert(Number.isSafeInteger(rounds) && rounds > 0);
const time = "2026-01-01T00:00:00.000Z";
const project = (index: number) =>
  createPersistedProjectRecord({
    projectId: String(index),
    rootPath: `/project/${index}`,
    kind: "non_git",
    displayName: "project",
    createdAt: time,
    updatedAt: time,
    archivedAt: index < 32 ? undefined : time,
  });
const activeCount = 32;
const workspaces = Array.from({ length: activeCount * 2 }, (_, index) =>
  createPersistedWorkspaceRecord({
    workspaceId: `workspace-${index}`,
    projectId: String(index % activeCount),
    cwd: `/workspace/${index}`,
    kind: "directory",
    displayName: "workspace",
    createdAt: time,
    updatedAt: time,
  }),
);
const records =
  mode === "--logical"
    ? null
    : new Map(
        Array.from({ length: count }, (_, index) => [String(index), project(index)] as const),
      );
let reads = 0;
const registry = {
  async get(id: string): Promise<PersistedProjectRecord | null> {
    reads++;
    return records ? (records.get(id) ?? null) : Number(id) < count ? project(Number(id)) : null;
  },
  async list(): Promise<PersistedProjectRecord[]> {
    assert(records);
    reads += records.size;
    return Array.from(records.values());
  },
};
const start = performance.now();
for (let round = 0; round < rounds; round++) {
  if (mode === "--baseline") {
    const activeProjects = new Map(
      (await registry.list()).filter((row) => !row.archivedAt).map((row) => [row.projectId, row]),
    );
    const resolved = workspaces.filter((workspace) => activeProjects.has(workspace.projectId));
    assert.equal(resolved.length, activeCount * 2);
  } else {
    const resolved = await resolveActiveProjectWorkspaces(workspaces, registry);
    assert.equal(resolved.size, activeCount * 2);
    for (const [id, entry] of resolved) {
      assert.equal(id, entry.workspace.workspaceId);
      assert.equal(entry.project.projectId, entry.workspace.projectId);
    }
  }
}
assert.equal(reads, rounds * (mode === "--baseline" ? count : activeCount));
console.log({ count, rounds, reads, wallMs: performance.now() - start });
