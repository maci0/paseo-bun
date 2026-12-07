import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "../paseo/node_modules/pino/pino.js";
import { writeFileAtomic } from "../paseo/packages/server/src/server/atomic-file.ts";
import {
  createPersistedWorkspaceRecord,
  FileBackedWorkspaceRegistry,
} from "../paseo/packages/server/src/server/workspace-registry.ts";

const count = Number(process.argv[2] ?? 100_000);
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

try {
  await writeFileAtomic(file, fixture());
  const registry = new FileBackedWorkspaceRegistry(file, pino({ level: "silent" }));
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
  const snapshot = await open(file);
  try {
    const { size } = await snapshot.stat();
    const tail = Buffer.alloc(Math.min(size, 1024));
    await snapshot.read(tail, 0, tail.length, size - tail.length);
    if (!tail.includes('"title": "updated"')) throw new Error("Workspace update was not persisted");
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
} finally {
  await rm(directory, { recursive: true, force: true });
}
