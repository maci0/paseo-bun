import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "../paseo/node_modules/pino/pino.js";
import { AgentStorage } from "../paseo/packages/server/src/server/agent/agent-storage.ts";
import {
  agentCatalogSchema,
  SqliteAgentCatalog,
} from "../paseo/packages/server/src/server/agent/agent-catalog-storage.ts";
import { createRestartRecovery } from "../paseo/packages/server/src/server/agent/restart-recovery/index.ts";
import { timelineSchema } from "../paseo/packages/server/src/server/agent/timeline/internal/sqlite-backend.ts";
import {
  openDaemonDatabase,
  type DaemonDatabase,
} from "../paseo/packages/server/src/server/database/index.ts";

const count = Number(process.argv[2] ?? 100_000);
const perWorkspace = Number(process.argv[3] ?? 1_000);
const migrate = process.argv.includes("--migrate");
if (![count, perWorkspace].every((n) => Number.isSafeInteger(n) && n > 0)) {
  throw new Error("Expected positive conversation and workspace sizes");
}
const root = await mkdtemp(join(tmpdir(), "paseo-conversations-"));
const timestamp = "2026-01-01T00:00:00.000Z";
let database: DaemonDatabase | undefined;
try {
  for (let start = 0; start < count; start += perWorkspace) {
    const workspaceId = String(start / perWorkspace);
    const directory = join(root, workspaceId);
    await mkdir(directory);
    for (let batch = start; batch < Math.min(count, start + perWorkspace); batch += 64) {
      await Promise.all(
        Array.from(
          { length: Math.min(64, count - batch, start + perWorkspace - batch) },
          (_, i) => {
            const id = String(batch + i);
            return writeFile(
              join(directory, `${id}.json`),
              JSON.stringify({
                id,
                provider: "codex",
                cwd: directory,
                workspaceId,
                createdAt: timestamp,
                updatedAt: timestamp,
                lastUserMessageAt: timestamp,
                ...(Number(id) % 4 === 0 ? {} : { archivedAt: timestamp }),
              }),
            );
          },
        ),
      );
    }
  }

  const logger = pino({ level: "silent" });
  database = migrate
    ? openDaemonDatabase({
        path: join(root, "paseo.db"),
        modules: [timelineSchema, agentCatalogSchema],
        logger,
      })
    : undefined;
  const catalog = database ? new SqliteAgentCatalog(database) : undefined;
  const storage = new AgentStorage(root, logger, catalog);
  const used = process.cpuUsage();
  const started = performance.now();
  await storage.initialize();
  const loadWallMs = performance.now() - started;
  const loadCpu = process.cpuUsage(used);
  const peakRssKiB = process.resourceUsage().maxRSS;
  if (catalog && !catalog.exists()) throw new Error("Migration did not activate the catalog");
  const recovery = createRestartRecovery({
    storage,
    settings: () => ({ enabled: false, prompt: "" }),
    eligible: async () => true,
    dispatch: async () => {
      throw new Error("Unexpected recovery dispatch");
    },
    report: () => {},
  });
  const recoveryStart = performance.now();
  await recovery.prepareStartup();
  const recoveryWallMs = performance.now() - recoveryStart;
  const target = String(count - 1);
  const workspace = String(Math.floor((count - 1) / perWorkspace));
  const active = await storage.listActive();
  if (active.length !== Math.ceil(count / 4)) throw new Error("Incomplete active catalog");
  if ((await storage.count()) !== count) throw new Error("Incomplete stored catalog");
  const startUnassigned = performance.now();
  if ((await storage.listWithoutWorkspace()).length !== 0) {
    throw new Error("Fixture unexpectedly contains unassigned conversations");
  }
  const unassignedWallMs = performance.now() - startUnassigned;
  const lookups: number[] = [];
  const workspaceReads: number[] = [];
  for (let sample = 0; sample <= 9; sample++) {
    const startLookup = performance.now();
    const found = await storage.get(target);
    const lookup = performance.now() - startLookup;
    const startWorkspace = performance.now();
    const records = await storage.listByWorkspaces([workspace], { includeArchived: true });
    const read = performance.now() - startWorkspace;
    if (found?.workspaceId !== workspace || records.length !== ((count - 1) % perWorkspace) + 1) {
      throw new Error("Incomplete conversation lookup");
    }
    if (sample > 0) {
      lookups.push(lookup);
      workspaceReads.push(read);
    }
  }
  const exclusionStart = performance.now();
  const withoutTarget = await storage.lastUserMessageAtByWorkspace([workspace], {
    excludeAgentIds: [target],
  });
  const exclusionWallMs = performance.now() - exclusionStart;
  const workspaceCount = ((count - 1) % perWorkspace) + 1;
  if (withoutTarget.get(workspace) !== (workspaceCount > 1 ? timestamp : undefined)) {
    throw new Error("Incorrect latest prompt with one conversation excluded");
  }
  const deletionStart = performance.now();
  const removals = Math.min(64, count, perWorkspace);
  for (let index = 0; index < removals; index++) await storage.remove(String(index));
  const deletionWallMs = performance.now() - deletionStart;
  if ((await storage.count()) !== count - removals) throw new Error("Incomplete deletion");
  if (
    (await storage.lastUserMessageAtByWorkspace(["0"])).get("0") !==
    (Math.min(count, perWorkspace) > removals ? timestamp : undefined)
  ) {
    throw new Error("Incorrect latest prompt after deletion");
  }
  console.log(
    JSON.stringify({
      count,
      migrated: migrate,
      loadWallMs,
      loadCpuMs: (loadCpu.user + loadCpu.system) / 1000,
      peakRssKiB,
      recoveryWallMs,
      unassignedWallMs,
      lookupWallMs: lookups.sort((a, b) => a - b)[4],
      workspaceWallMs: workspaceReads.sort((a, b) => a - b)[4],
      exclusionWallMs,
      removals,
      deletionWallMs,
    }),
  );
} finally {
  database?.close();
  await rm(root, { recursive: true, force: true });
}
