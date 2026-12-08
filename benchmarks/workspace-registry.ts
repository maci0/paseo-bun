import assert from "node:assert/strict";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "../paseo/node_modules/pino/pino.js";
import { openDaemonDatabase } from "../paseo/packages/server/src/server/database/index.ts";
import { workspaceRegistrySchema } from "../paseo/packages/server/src/server/workspace-registry-storage.ts";
import { writeFileAtomic } from "../paseo/packages/server/src/server/atomic-file.ts";
import { createWorkspaceLabelService } from "../paseo/packages/server/src/server/workspace-labels/index.ts";
import { resolveRegisteredWorkspaceIdForPath } from "../paseo/packages/server/src/server/resolve-workspace-id-for-path.ts";
import {
  createPersistedWorkspaceRecord,
  FileBackedWorkspaceRegistry,
} from "../paseo/packages/server/src/server/workspace-registry.ts";

const count = Number(process.argv[2] ?? 100_000);
const sqlite = process.argv.includes("--sqlite");
const labelRewrite = process.argv.includes("--label-rewrite");
if (labelRewrite && !sqlite) throw new Error("--label-rewrite requires --sqlite");
if (!Number.isSafeInteger(count) || count < 1)
  throw new Error("Expected a positive workspace count");
const directory = await mkdtemp(join(tmpdir(), "paseo-workspace-registry-"));
const file = join(directory, "workspaces.json");
const timestamp = "2026-01-01T00:00:00.000Z";
const template = createPersistedWorkspaceRecord({
  workspaceId: "example",
  projectId: "project",
  cwd: "/workspace",
  kind: "directory",
  displayName: "Workspace",
  createdAt: timestamp,
  updatedAt: timestamp,
});
function* fixture(): Iterable<string> {
  let chunk = "[";
  for (let i = 0; i < count; i++) {
    chunk +=
      (i ? "," : "") +
      JSON.stringify({
        ...template,
        workspaceId: `workspace-${i}`,
        cwd: `/workspace/${i}`,
        archivedAt: i % 4 === 0 ? null : timestamp,
      });
    if (chunk.length >= 64 * 1024) {
      yield chunk;
      chunk = "";
    }
  }
  yield chunk + "]";
}

const elapsedCpu = (used: ReturnType<typeof process.cpuUsage>) => {
  const consumed = process.cpuUsage(used);
  return (consumed.user + consumed.system) / 1000;
};

const logger = pino({ level: "silent" });
const databasePath = join(directory, "workspaces.sqlite");
const openDatabase = () =>
  openDaemonDatabase({ path: databasePath, modules: [workspaceRegistrySchema], logger });
let database = sqlite ? openDatabase() : undefined;
try {
  await writeFileAtomic(file, fixture());
  let registry = new FileBackedWorkspaceRegistry(file, logger, { database });
  const startLoad = performance.now();
  const loadUsage = process.cpuUsage();
  await registry.initialize();
  const loadWallMs = performance.now() - startLoad;
  const loadCpuMs = elapsedCpu(loadUsage);
  const id = `workspace-${count - 1}`;
  if (
    (await registry.get(id))?.cwd !== `/workspace/${count - 1}` ||
    (await registry.listActive()).length !== Math.ceil(count / 4)
  ) {
    throw new Error("Incomplete workspace registry");
  }

  const startWrite = performance.now();
  const writeUsage = process.cpuUsage();
  await registry.update(id, (workspace) => ({ ...workspace, title: "updated" }));
  const writeWallMs = performance.now() - startWrite;
  const writeCpuMs = elapsedCpu(writeUsage);
  if (database) {
    database.close();
    database = openDatabase();
    // Release the migrated in-memory catalog before measuring a fresh reopen.
    registry = new FileBackedWorkspaceRegistry(file, logger, { database });
    globalThis.Bun?.gc(true);
    const started = performance.now();
    const usage = process.cpuUsage();
    const reopened = await registry.get(id);
    const reopenWallMs = performance.now() - started;
    const reopenCpuMs = elapsedCpu(usage);
    if (reopened?.title !== "updated") throw new Error("SQLite workspace update was not persisted");
    const steadyWrites = [];
    for (let sample = 0; sample < 10; sample++) {
      const writeStarted = performance.now();
      await registry.update(id, (workspace) => ({ ...workspace, title: `sample-${sample}` }));
      if (sample > 0) steadyWrites.push(performance.now() - writeStarted);
    }
    steadyWrites.sort((left, right) => left - right);
    const lookupStarted = performance.now();
    if (
      (await resolveRegisteredWorkspaceIdForPath(registry, "/workspace/0/child")) !== "workspace-0"
    ) {
      throw new Error("Expected the closest active workspace path");
    }
    const lookupWallMs = performance.now() - lookupStarted;
    const labels = createWorkspaceLabelService({
      paseoHome: directory,
      workspaceRegistry: registry,
    });
    await labels.initialize();
    const labelStarted = performance.now();
    const assignment = await labels.setAssignment({
      workspaceId: "workspace-0",
      label: { name: "Benchmark", color: "sky" },
      assigned: true,
    });
    const labelWallMs = performance.now() - labelStarted;
    if (assignment.workspaceLabels[0] !== "Benchmark") throw new Error("Missing label assignment");
    const archiveStarted = performance.now();
    if (!(await registry.archive("workspace-0", timestamp))) {
      throw new Error("Expected to archive an active workspace");
    }
    const archiveWallMs = performance.now() - archiveStarted;
    let labelRewriteTimings;
    if (labelRewrite) {
      const coldCount = performance.now();
      assert.equal(await labels.countAffectedWorkspaces("benchmark"), 1);
      const coldCountMs = performance.now() - coldCount;

      const warmCount = performance.now();
      for (let sample = 0; sample < 10; sample++) {
        assert.equal(await labels.countAffectedWorkspaces("benchmark"), 1);
      }
      const tenWarmCountsMs = performance.now() - warmCount;

      const rename = performance.now();
      const renamed = await labels.update({ name: "Benchmark", newName: "Reviewed" });
      assert.equal(renamed.affectedWorkspaceCount, 1);
      const renameMs = performance.now() - rename;
      assert.deepEqual((await registry.get("workspace-0"))?.labels, ["Reviewed"]);

      const deletion = performance.now();
      assert.deepEqual(await labels.delete("Reviewed"), { affectedWorkspaceCount: 1 });
      const deleteMs = performance.now() - deletion;
      assert.equal(await labels.countAffectedWorkspaces("reviewed"), 0);

      database.close();
      database = openDatabase();
      registry = new FileBackedWorkspaceRegistry(file, logger, { database });
      globalThis.Bun?.gc(true);
      const reopenedWorkspace = await registry.get("workspace-0");
      assert(reopenedWorkspace?.archivedAt);
      assert.equal(reopenedWorkspace.labels, undefined);
      assert.equal(await registry.countLabelAssignments("reviewed"), 0);
      labelRewriteTimings = { coldCountMs, tenWarmCountsMs, renameMs, deleteMs };
    }
    console.log(
      JSON.stringify({
        count,
        sqlite,
        loadWallMs,
        loadCpuMs,
        writeWallMs,
        writeCpuMs,
        reopenWallMs,
        reopenCpuMs,
        steadyWriteMedianWallMs: steadyWrites[4],
        lookupWallMs,
        archiveWallMs,
        labelWallMs,
        labelRewriteTimings,
        peakRssKiB: process.resourceUsage().maxRSS,
      }),
    );
  } else {
    const snapshot = await open(file);
    try {
      const { size } = await snapshot.stat();
      const tail = Buffer.alloc(Math.min(size, 1024));
      await snapshot.read(tail, 0, tail.length, size - tail.length);
      if (!tail.includes('"title": "updated"'))
        throw new Error("Workspace update was not persisted");
      console.log(
        JSON.stringify({
          count,
          loadWallMs,
          loadCpuMs,
          writeWallMs,
          writeCpuMs,
          size,
          peakRssKiB: process.resourceUsage().maxRSS,
        }),
      );
    } finally {
      await snapshot.close();
    }
  }
} finally {
  database?.close();
  await rm(directory, { recursive: true, force: true });
}
