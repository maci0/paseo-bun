import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { writeJsonFileAtomic } from "../paseo/packages/server/src/server/atomic-file";
import { createWorkspaceLabelService } from "../paseo/packages/server/src/server/workspace-labels";
import {
  createPersistedWorkspaceRecord,
  FileBackedWorkspaceRegistry,
} from "../paseo/packages/server/src/server/workspace-registry";
import pino from "../paseo/node_modules/pino/pino.js";

const [baselinePath, countArg = "10000", requestsArg = "10000", mode = "noop"] =
  process.argv.slice(2);
const count = Number(countArg);
const requests = Number(requestsArg);
assert(
  baselinePath,
  "Pass the baseline workspace-labels/index.ts from a checkout with dependencies",
);
assert([count, requests].every((value) => Number.isSafeInteger(value) && value > 0));
assert(mode === "noop" || (mode === "toggle" && requests % 2 === 0));
const toggles = mode === "toggle";

const { createWorkspaceLabelService: baseline } = (await import(
  pathToFileURL(baselinePath).href
)) as { createWorkspaceLabelService: typeof createWorkspaceLabelService };
const catalog = Array.from({ length: count }, (_, index) => ({
  name: `Label ${index}`,
  color: "red",
}));
const assignment = {
  workspaceId: "wks_existing",
  label: { name: `label ${count - 1}`, color: "sky" },
  assigned: true,
} as const;
const timestamp = "2026-01-01T00:00:00.000Z";
const home = await mkdtemp(join(tmpdir(), "paseo-label-noop-"));
try {
  const projects = join(home, "projects");
  await mkdir(projects);
  await writeFile(join(projects, "workspace-labels.json"), JSON.stringify(catalog));
  const registry = new FileBackedWorkspaceRegistry(
    join(projects, "workspaces.json"),
    pino({ level: "silent" }),
  );
  await registry.upsert({
    ...createPersistedWorkspaceRecord({
      workspaceId: assignment.workspaceId,
      projectId: "project",
      cwd: "/workspace",
      kind: "directory",
      displayName: "Workspace",
      createdAt: timestamp,
      updatedAt: timestamp,
    }),
    labels: [`Label ${count - 1}`],
  });
  const unexpectedWrite = async () => {
    throw new Error("An unchanged assignment attempted a write");
  };
  for (const [version, create] of [
    ["baseline", baseline],
    ["candidate", createWorkspaceLabelService],
  ] as const) {
    let catalogWrites = 0;
    let lastTransaction: unknown;
    const service = create({
      paseoHome: home,
      workspaceRegistry: registry,
      writeCatalog: toggles
        ? async (filePath, definitions) => {
            catalogWrites++;
            await writeJsonFileAtomic(filePath, definitions);
          }
        : unexpectedWrite,
      writeTransaction: toggles
        ? async (filePath, transaction) => {
            lastTransaction = transaction;
            await writeJsonFileAtomic(filePath, transaction);
          }
        : unexpectedWrite,
      removeTransaction: toggles ? undefined : async () => {},
    });
    await service.initialize();
    const coldStart = performance.now();
    await service.setAssignment(assignment);
    const firstLookupMs = performance.now() - coldStart;
    const started = performance.now();
    for (let index = 0; index < requests; index++) {
      const assigned = !toggles || index % 2 !== 0;
      const result = await service.setAssignment({ ...assignment, assigned });
      assert.equal(result.label.color, "red");
      assert.deepEqual(result.workspaceLabels, assigned ? [`Label ${count - 1}`] : []);
    }
    const elapsedMs = performance.now() - started;
    const markerBytes = toggles ? Buffer.byteLength(JSON.stringify(lastTransaction, null, 2)) : 0;
    console.log(
      JSON.stringify({
        version,
        mode,
        count,
        requests,
        firstLookupMs,
        elapsedMs,
        catalogWrites,
        markerBytes,
      }),
    );
  }
  if (!toggles) assert.equal((await registry.get(assignment.workspaceId))?.updatedAt, timestamp);
} finally {
  await rm(home, { recursive: true, force: true });
}
