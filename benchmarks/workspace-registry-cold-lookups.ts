import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "../paseo/node_modules/pino/pino.js";
import { openDaemonDatabase } from "../paseo/packages/server/src/server/database";
import {
  createPersistedWorkspaceRecord,
  FileBackedWorkspaceRegistry,
} from "../paseo/packages/server/src/server/workspace-registry";
import { workspaceRegistrySchema } from "../paseo/packages/server/src/server/workspace-registry-storage";

const count = Number(process.argv[2] ?? 1_000_000);
const hydrate = process.argv.includes("--hydrate");
const active = process.argv.includes("--active");
const activeStride = 100_000;
assert(Number.isSafeInteger(count) && count > 1);
const home = await mkdtemp(join(tmpdir(), "paseo-registry-cold-"));
const file = join(home, "workspaces.sqlite");
const logger = pino({ level: "silent" });
const open = (beforeActiveIndex = false) =>
  openDaemonDatabase({
    path: file,
    modules: [
      beforeActiveIndex
        ? { ...workspaceRegistrySchema, migrations: workspaceRegistrySchema.migrations.slice(0, 1) }
        : workspaceRegistrySchema,
    ],
    logger,
  });
const timestamp = "2026-01-01T00:00:00.000Z";
const template = createPersistedWorkspaceRecord({
  workspaceId: "seed",
  projectId: "project",
  cwd: "/workspace",
  kind: "directory",
  displayName: "Workspace",
  createdAt: timestamp,
  updatedAt: timestamp,
  archivedAt: timestamp,
});
let database = open(active);
try {
  const seedStart = performance.now();
  for (let offset = 0; offset < count; offset += 50_000) {
    if (offset > 0 && offset % 10_000_000 === 0) {
      console.log(
        JSON.stringify({ seeded: offset, count, elapsedMs: performance.now() - seedStart }),
      );
    }
    database.write((sql) => {
      sql.run(
        `WITH RECURSIVE ids(n) AS (SELECT CAST(? AS INTEGER) UNION ALL SELECT n + 1 FROM ids WHERE n + 1 < ?)
         INSERT INTO workspace_registry_records (id, cwd, record)
         SELECT 'workspace-' || n, '/workspace/' || n,
           json_set(?, '$.workspaceId', 'workspace-' || n, '$.cwd', '/workspace/' || n,
             '$.archivedAt', CASE WHEN ? AND n % ${activeStride} = 0 THEN NULL ELSE ? END)
         FROM ids`,
        offset,
        Math.min(offset + 50_000, count),
        JSON.stringify(template),
        active ? 1 : 0,
        timestamp,
      );
      sql.run("INSERT OR IGNORE INTO workspace_registry_state VALUES (1)");
    });
  }
  database.close();
  const diskBytes = (await stat(file)).size;
  console.log(JSON.stringify({ count, diskBytes, seedMs: performance.now() - seedStart }));
  if (active) {
    const migrationStarted = performance.now();
    database = open();
    const indexBuildMs = performance.now() - migrationStarted;
    const registry = new FileBackedWorkspaceRegistry(join(home, "workspaces.json"), logger, {
      database,
    });
    const started = performance.now();
    if (hydrate) await registry.listAll();
    else await registry.initialize();
    const listed = await registry.listActive();
    const elapsedMs = performance.now() - started;
    assert.equal(listed.length, Math.ceil(count / activeStride));
    assert.equal(listed[0]?.workspaceId, "workspace-0");
    const updateStarted = performance.now();
    const updated = await registry.update("workspace-0", (record) => ({
      ...record,
      title: "updated",
    }));
    const updateMs = performance.now() - updateStarted;
    assert.equal(updated?.title, "updated");
    assert.equal((await registry.get("workspace-0"))?.title, "updated");
    console.log(
      JSON.stringify({
        action: "active",
        count,
        hydrate,
        indexBuildMs,
        elapsedMs,
        updateMs,
        rssBytes: process.memoryUsage.rss(),
      }),
    );
  }
  for (const action of active ? [] : (["id", "path"] as const)) {
    database = open();
    const registry = new FileBackedWorkspaceRegistry(join(home, "workspaces.json"), logger, {
      database,
    });
    const id = `workspace-${count - 1}`;
    const cwd = `/workspace/${count - 1}`;
    const time = performance.now();
    if (hydrate) await registry.listAll();
    const record = action === "id" ? await registry.get(id) : (await registry.listAtPath(cwd))[0];
    const elapsedMs = performance.now() - time;
    assert.equal(record?.workspaceId, id);
    assert.equal(record?.cwd, cwd);
    assert.equal(record?.archivedAt, timestamp);
    console.log(
      JSON.stringify({ action, count, hydrate, elapsedMs, rssBytes: process.memoryUsage.rss() }),
    );
    database.close();
  }
} finally {
  database.close();
  await rm(home, { recursive: true, force: true });
}
