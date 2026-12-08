import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "../paseo/node_modules/pino/pino.js";
import { openDaemonDatabase } from "../paseo/packages/server/src/server/database";
import { WorkspaceDirectory } from "../paseo/packages/server/src/server/workspace-directory";
import {
  createPersistedProjectRecord,
  createPersistedWorkspaceRecord,
  FileBackedWorkspaceRegistry,
} from "../paseo/packages/server/src/server/workspace-registry";
import type { Migration } from "../paseo/packages/server/src/server/database";
import { workspaceRegistrySchema } from "../paseo/packages/server/src/server/workspace-registry-storage";

const count = Number(process.argv[2] ?? 1_000_000);
const hydrate = process.argv.includes("--hydrate");
const active = process.argv.includes("--active");
const observation = process.argv.includes("--observation");
const backgroundProject = process.argv.includes("--background-project");
const emptyProject = process.argv.includes("--empty-project");
const indexedOnly = process.argv.includes("--indexed-only");
const projectPage = process.argv.includes("--project-page");
const compareProjectionWrites = process.argv.includes("--compare-projection-writes");
const compactProjectionIndex = process.argv.includes("--compact-projection-index");
const compareProjection =
  compactProjectionIndex ||
  compareProjectionWrites ||
  process.argv.includes("--compare-projection-index");
const project =
  observation ||
  backgroundProject ||
  emptyProject ||
  projectPage ||
  compareProjection ||
  process.argv.includes("--project");
const batch = process.argv.includes("--batch");
const warm = process.argv.includes("--warm");
const activeStride =
  project && (backgroundProject || process.argv.includes("--single-project")) ? 1 : 100_000;
assert(Number.isSafeInteger(count) && count > 1);
const reusedFixture = process.env.PASEO_BENCH_REGISTRY_FIXTURE;
assert(!reusedFixture || compareProjection, "Only the projection experiment can resume a fixture");
const home = reusedFixture ?? (await mkdtemp(join(tmpdir(), "paseo-registry-cold-")));
const file = join(home, "workspaces.sqlite");
if (reusedFixture) assert((await stat(file)).isFile());
const logger = pino({ level: "silent" });
const open = (version = workspaceRegistrySchema.migrations.length, experiment?: Migration) =>
  openDaemonDatabase({
    path: file,
    modules: [
      {
        ...workspaceRegistrySchema,
        migrations: [
          ...workspaceRegistrySchema.migrations.slice(0, version),
          ...(experiment ? [experiment] : []),
        ],
      },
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
  background: backgroundProject,
  createdAt: timestamp,
  updatedAt: timestamp,
  archivedAt: timestamp,
});
let database = reusedFixture ? open() : project ? open(2) : active ? open(1) : open();
try {
  const seedStart = performance.now();
  for (let offset = 0; !reusedFixture && offset < count; offset += 50_000) {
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
             '$.archivedAt', CASE WHEN ? OR (? AND n % ${activeStride} = 0) THEN NULL ELSE ? END,
             '$.projectId', CASE WHEN ? THEN 'project-' || (n % ${activeStride}) ELSE 'project' END)
         FROM ids`,
        offset,
        Math.min(offset + 50_000, count),
        JSON.stringify(template),
        project ? 1 : 0,
        active ? 1 : 0,
        timestamp,
        project ? 1 : 0,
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
  if (observation) {
    database = open();
    const registry = new FileBackedWorkspaceRegistry(join(home, "workspaces.json"), logger, {
      database,
    });
    for (const projected of indexedOnly ? [true] : [false, true, true, false]) {
      const started = performance.now();
      let lastTick = started;
      let maxGapMs = 0;
      let ticks = 0;
      const tick = () => {
        const now = performance.now();
        maxGapMs = Math.max(maxGapMs, now - lastTick);
        lastTick = now;
        ticks++;
      };
      const heartbeat = setInterval(tick, 10);
      const records = projected
        ? await registry.listColdObservationRecords()
        : await registry.listActive();
      const elapsedMs = performance.now() - started;
      tick();
      clearInterval(heartbeat);
      assert.equal(records?.length, count);
      assert.equal(records?.[0]?.workspaceId, "workspace-0");
      assert.equal(records?.at(-1)?.workspaceId, `workspace-${count - 1}`);
      console.log(JSON.stringify({ count, projected, elapsedMs, maxGapMs, ticks }));
    }
  }
  if (backgroundProject) {
    for (const visibleIndex of [false, true, true]) {
      const migrationStarted = performance.now();
      database = open(visibleIndex ? workspaceRegistrySchema.migrations.length : 3);
      const migrationMs = performance.now() - migrationStarted;
      const registry = new FileBackedWorkspaceRegistry(join(home, "workspaces.json"), logger, {
        database,
      });
      const before = performance.now();
      assert.equal(await registry.hasVisibleWorkspaceForProject("project-0"), false);
      const firstMs = performance.now() - before;
      const timings = [];
      const sampleCount = count >= 10_000_000 ? 3 : 11;
      for (let sample = 0; sample < sampleCount; sample++) {
        const started = performance.now();
        assert.equal(await registry.hasVisibleWorkspaceForProject("project-0"), false);
        timings.push(performance.now() - started);
      }
      timings.sort((a, b) => a - b);
      const changedRows = Math.min(count, 10_000);
      const updateStarted = performance.now();
      assert.equal(
        database.write(
          (sql) =>
            sql.run(
              "UPDATE workspace_registry_records SET record = json_set(record, '$.background', json('false')) WHERE position <= ?",
              changedRows,
            ).changes,
        ),
        changedRows,
      );
      const foregroundUpdateMs = performance.now() - updateStarted;
      assert.equal(await registry.hasVisibleWorkspaceForProject("project-0"), true);
      database.write((sql) =>
        sql.run(
          "UPDATE workspace_registry_records SET record = json_set(record, '$.background', json('true')) WHERE position <= ?",
          changedRows,
        ),
      );
      console.log(
        JSON.stringify({
          count,
          visibleIndex,
          firstMs,
          medianMs: timings[Math.floor(sampleCount / 2)],
          migrationMs,
          changedRows,
          foregroundUpdateMs,
        }),
      );
      database.close();
    }
  }
  if (emptyProject) {
    const migrationStarted = performance.now();
    database = open();
    const indexBuildMs = performance.now() - migrationStarted;
    const registry = new FileBackedWorkspaceRegistry(join(home, "workspaces.json"), logger, {
      database,
    });
    const projectId = "project-0";
    const legacyProjectId = "empty-project";
    const timings = [];
    for (let sample = 0; sample < 31; sample++) {
      const started = performance.now();
      assert.equal(await registry.hasVisibleWorkspaceForProject(legacyProjectId), false);
      timings.push(performance.now() - started);
    }
    timings.sort((a, b) => a - b);
    let baselineMs: number | undefined;
    if (!indexedOnly) {
      const started = performance.now();
      const visible = (await registry.listActive()).some(
        (record) => record.projectId === legacyProjectId && !record.background,
      );
      baselineMs = performance.now() - started;
      assert.equal(visible, false);
    }
    assert.equal(await registry.hasVisibleWorkspaceForProject(projectId), true);
    console.log(
      JSON.stringify({
        action: "empty-project",
        count,
        baselineMs,
        indexedMs: timings[15],
        indexBuildMs,
      }),
    );
  }
  if (project && !emptyProject && !backgroundProject && !observation) {
    const migrationStarted = performance.now();
    database = open();
    const indexBuildMs = performance.now() - migrationStarted;
    const registry = new FileBackedWorkspaceRegistry(join(home, "workspaces.json"), logger, {
      database,
    });
    const projectId = "project-0";
    if (warm) await registry.listAll();
    if (compareProjection) {
      const workspaceIdProjection = compactProjectionIndex
        ? "(json_extract(record, '$.workspaceId') IS +id)"
        : "json_extract(record, '$.workspaceId')";
      const before = database.read((sql) => sql.get<{ page_count: number }>("PRAGMA page_count"));
      if (compareProjectionWrites) measureProjectionWrites("shipped-index", database);
      const indexStarted = performance.now();
      database.close();
      // Migrations spill SQLite's index sort to disk.
      database = open(workspaceRegistrySchema.migrations.length, {
        up: (sql) =>
          sql.exec(`CREATE INDEX benchmark_workspace_projection ON workspace_registry_records(
            json_extract(record, '$.projectId'), position, id, ${workspaceIdProjection},
            json_extract(record, '$.createdAt'), json_type(record, '$.background')
          ) WHERE coalesce(json_extract(record, '$.archivedAt'), '') = ''`),
      });
      const indexMs = performance.now() - indexStarted;
      const after = database.read((sql) => sql.get<{ page_count: number }>("PRAGMA page_count"));
      assert(before && after);
      console.log(
        JSON.stringify({
          compactProjectionIndex,
          indexMs,
          additionalPages: after.page_count - before.page_count,
        }),
      );
      for (const index of [
        "workspace_registry_active_project",
        "benchmark_workspace_projection",
        "benchmark_workspace_projection",
        "workspace_registry_active_project",
      ]) {
        const started = performance.now();
        let scanned = 0;
        database.read((sql) => {
          for (const row of sql.iterate<{
            id: string;
            identity: string | number;
            createdAt: string;
          }>(
            `SELECT id, ${workspaceIdProjection} AS identity,
              json_extract(record, '$.createdAt') AS createdAt,
              json_type(record, '$.background') AS backgroundType
            FROM workspace_registry_records INDEXED BY ${index}
            WHERE coalesce(json_extract(record, '$.archivedAt'), '') = ''
              AND json_extract(record, '$.projectId') = ? ORDER BY position`,
            projectId,
          )) {
            if (
              row.identity !== (compactProjectionIndex ? 1 : row.id) ||
              row.createdAt !== timestamp
            ) {
              throw new Error("Unexpected workspace projection");
            }
            scanned++;
          }
        });
        assert.equal(scanned, Math.ceil(count / activeStride));
        console.log(JSON.stringify({ index, scanned, elapsedMs: performance.now() - started }));
      }
      if (compareProjectionWrites) {
        measureProjectionWrites("both-indexes", database);
        database.write((sql) => sql.exec("DROP INDEX benchmark_workspace_projection"));
        measureProjectionWrites("shipped-index", database);
      }
    } else if (projectPage) {
      const matching = Math.ceil(count / activeStride);
      // Keep the reference sort bounded while asserting exact pages on sparse registries.
      const expectedIds =
        matching <= 10_000
          ? Array.from(
              { length: matching },
              (_, index) => `workspace-${index * activeStride}`,
            ).sort((left, right) => left.localeCompare(right))
          : null;
      let promptWorkspaceIds = 0;
      let archiveStateReads = 0;
      let projectedRecords = 0;
      let hydratedRecords = 0;
      let registryReadMs = 0;
      const readWorkspaces = async (read: () => Promise<(typeof template)[]>) => {
        const started = performance.now();
        try {
          return await read();
        } finally {
          registryReadMs += performance.now() - started;
        }
      };
      const projectRecord = createPersistedProjectRecord({
        projectId,
        rootPath: "/workspace",
        kind: "non_git",
        displayName: "Project",
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      const directory = new WorkspaceDirectory({
        logger,
        workspaceRegistry: {
          listActive: () => readWorkspaces(() => registry.listActive()),
          listActiveForProject: hydrate
            ? undefined
            : (id) => readWorkspaces(() => registry.listActiveForProject(id)),
          listColdProjectActivity: hydrate
            ? undefined
            : async (id, limit) => {
                const started = performance.now();
                const records = await registry.listColdProjectActivity(id, limit);
                registryReadMs += performance.now() - started;
                projectedRecords += records?.length ?? 0;
                return records;
              },
          getMany: async (ids) => {
            const rows = await readWorkspaces(() => registry.getMany(ids));
            hydratedRecords += rows.length;
            return rows;
          },
          get: (id) => registry.get(id),
        },
        projectRegistry: {
          list: async () => [projectRecord],
          get: async (id) => (id === projectId ? projectRecord : null),
        },
        getArchivingAt: () => {
          archiveStateReads++;
          return null;
        },
        listAgentPayloads: async () => [],
        workspaceLastUserMessageTimes: async (ids) => {
          promptWorkspaceIds +=
            ids instanceof Set ? ids.size : Array.isArray(ids) ? ids.length : count;
          return new Map();
        },
        listProviderSubagentActivity: async () => [],
        listTerminalActivityContributions: async () => [],
        isProviderVisibleToClient: () => true,
        workspacePagePreview: true,
        resolveWorkspaceName: (row) => row.displayName,
        buildWorkspaceDescriptor: async ({ workspace }) => ({
          id: workspace.workspaceId,
          projectId,
          projectDisplayName: projectRecord.displayName,
          projectRootPath: projectRecord.rootPath,
          projectKind: "non_git",
          workspaceKind: workspace.kind,
          workspaceDirectory: workspace.cwd,
          name: workspace.displayName,
          status: "done",
          activityAt: null,
          diffStat: null,
          scripts: [],
          gitRuntime: null,
          githubRuntime: null,
        }),
      });
      const heap = process.argv.includes("--retained-heap") ? await import("bun:jsc") : undefined;
      if (heap) Bun.gc(true);
      const heapBefore = heap?.heapStats().heapSize;
      const { result, elapsedMs, queuedCallbackMs, maxCallbackGapMs, callbackSamples } =
        await measurePage(() =>
          directory.listFetchEntries({
            type: "fetch_workspaces_request",
            requestId: "project-page",
            filter: { projectId },
            page: { limit: 200 },
          }),
        );
      assert.equal(result.entries.length, Math.min(200, matching));
      assert.equal(result.pageInfo.hasMore, matching > 200);
      if (expectedIds)
        assert.deepEqual(
          result.entries.map(({ id }) => id),
          expectedIds.slice(0, 200),
        );
      assert(result.entries.every((entry) => entry.projectId === projectId));
      assert.deepEqual(result.emptyProjects, []);
      const history = (
        directory as unknown as {
          bucketHistoryByWorkspaceId: ReadonlyMap<string, unknown>;
        }
      ).bucketHistoryByWorkspaceId;
      let historyObjects = 0;
      for (const value of history.values()) if (typeof value === "object") historyObjects++;
      if (heap) Bun.gc(true);
      const heapAfter = heap?.heapStats().heapSize;
      console.log(
        JSON.stringify({
          action: "project-page",
          count,
          matching,
          hydrate,
          warm,
          resultCount: result.entries.length,
          promptWorkspaceIds,
          archiveStateReads,
          projectedRecords,
          hydratedRecords,
          historyEntries: history.size,
          historyObjects,
          retainedHeapGrowthBytes:
            heapBefore !== undefined && heapAfter !== undefined
              ? heapAfter - heapBefore
              : undefined,
          registryReadMs,
          queuedCallbackMs,
          maxCallbackGapMs,
          callbackSamples,
          elapsedMs,
          indexBuildMs,
          rssBytes: process.memoryUsage.rss(),
        }),
      );
      if (process.argv.includes("--second-page")) {
        const cursor = result.pageInfo.nextCursor;
        assert(cursor);
        registryReadMs = 0;
        projectedRecords = 0;
        hydratedRecords = 0;
        promptWorkspaceIds = 0;
        archiveStateReads = 0;
        const { result: second, ...timing } = await measurePage(() =>
          directory.listFetchEntries({
            type: "fetch_workspaces_request",
            requestId: "project-page-2",
            filter: { projectId },
            page: { limit: 200, cursor },
          }),
        );
        assert.equal(second.entries.length, Math.min(200, matching - 200));
        assert.equal(second.pageInfo.prevCursor, cursor);
        assert.equal(second.pageInfo.hasMore, matching > 400);
        if (expectedIds) {
          assert.deepEqual(
            second.entries.map(({ id }) => id),
            expectedIds.slice(200, 400),
          );
        }
        assert(result.entries.at(-1)!.id.localeCompare(second.entries[0]!.id) < 0);
        console.log(
          JSON.stringify({
            action: "project-page-2",
            count,
            matching,
            resultCount: second.entries.length,
            projectedRecords,
            hydratedRecords,
            promptWorkspaceIds,
            archiveStateReads,
            ...timing,
            registryReadMs,
            rssBytes: process.memoryUsage.rss(),
          }),
        );
      }
    } else {
      const started = performance.now();
      const listed = hydrate
        ? (await registry.listActive()).filter((record) => record.projectId === projectId)
        : await registry.listActiveForProject(projectId);
      const elapsedMs = performance.now() - started;
      assert.equal(listed.length, Math.ceil(count / activeStride));
      assert.equal(listed[0]?.workspaceId, "workspace-0");
      assert(
        listed.every((record, index) => record.workspaceId === `workspace-${index * activeStride}`),
      );
      console.log(
        JSON.stringify({
          action: "project",
          count,
          hydrate,
          warm,
          elapsedMs,
          indexBuildMs,
          rssBytes: process.memoryUsage.rss(),
        }),
      );
    }
  }
  if (batch) {
    const requested = Math.min(count, 10_000);
    const ids = Array.from(
      { length: requested },
      (_, index) => `workspace-${Math.floor((index * count) / requested)}`,
    );
    // Run both orders so the comparison shows any effect from filesystem caching.
    for (const strategy of ["individual", "batch", "batch", "individual"] as const) {
      database = open();
      const registry = new FileBackedWorkspaceRegistry(join(home, "workspaces.json"), logger, {
        database,
      });
      await registry.initialize();
      if (warm) await registry.listAll();
      const started = performance.now();
      const records =
        strategy === "batch"
          ? await registry.getMany(ids)
          : await Promise.all(ids.map((id) => registry.get(id)));
      const elapsedMs = performance.now() - started;
      assert.deepEqual(
        records.map((record) => record?.workspaceId),
        ids,
      );
      console.log(
        JSON.stringify({
          action: "batch",
          strategy,
          count,
          requested,
          warm,
          elapsedMs,
          rssBytes: process.memoryUsage.rss(),
        }),
      );
      database.close();
    }
  }
  for (const action of active || project || batch ? [] : (["id", "path"] as const)) {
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
  if (!reusedFixture) await rm(home, { recursive: true, force: true });
}

async function measurePage<T>(read: () => Promise<T>) {
  const started = performance.now();
  let previous = started;
  let finished = false;
  let queuedCallbackMs = 0;
  let maxCallbackGapMs = 0;
  let callbackSamples = 0;
  const sampled = new Promise<void>((resolve) => {
    const sample = () => {
      const now = performance.now();
      const gap = now - previous;
      if (callbackSamples++ === 0) queuedCallbackMs = gap;
      maxCallbackGapMs = Math.max(maxCallbackGapMs, gap);
      previous = now;
      if (finished) resolve();
      else setImmediate(sample);
    };
    setImmediate(sample);
  });
  try {
    const result = await read();
    const elapsedMs = performance.now() - started;
    finished = true;
    await sampled;
    return { result, elapsedMs, queuedCallbackMs, maxCallbackGapMs, callbackSamples };
  } finally {
    finished = true;
  }
}

function measureProjectionWrites(indexes: string, database: ReturnType<typeof open>) {
  const batches = 5;
  const rows = Math.min(10_000, count);
  for (const operation of ["title", "archive"] as const) {
    const samples: number[] = [];
    for (let batch = 0; batch < batches; batch++) {
      const started = performance.now();
      database.write((sql) => {
        sql.run(
          "UPDATE workspace_registry_records SET record = json_set(record, ?, ?) WHERE position <= ?",
          operation === "title" ? "$.title" : "$.archivedAt",
          operation === "title" ? `benchmark-${batch}` : batch % 2 === 0 ? timestamp : null,
          rows,
        );
        assert.equal(sql.get<{ changed: number }>("SELECT changes() AS changed")?.changed, rows);
      });
      samples.push(performance.now() - started);
    }
    if (operation === "archive") {
      database.write((sql) =>
        sql.run(
          "UPDATE workspace_registry_records SET record = json_set(record, '$.archivedAt', NULL) WHERE position <= ?",
          rows,
        ),
      );
    }
    console.log(JSON.stringify({ indexes, operation, rows, samples }));
  }
}
