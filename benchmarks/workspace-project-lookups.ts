import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "../paseo/node_modules/pino/pino.js";
import {
  createPersistedProjectRecord,
  createPersistedWorkspaceRecord,
  FileBackedProjectRegistry,
} from "../paseo/packages/server/src/server/workspace-registry";
import {
  WorkspaceDirectory,
  type WorkspaceDirectoryDeps,
} from "../paseo/packages/server/src/server/workspace-directory";

const count = Number(process.argv[2] ?? 100_000);
assert(Number.isSafeInteger(count) && count > 0);
const root = await mkdtemp(join(tmpdir(), "paseo-project-lookups-"));
const logger = pino({ level: "silent" });
const now = "2026-01-01T00:00:00.000Z";
try {
  const file = join(root, "projects.json");
  await writeFile(
    file,
    JSON.stringify(
      Array.from({ length: count }, (_, id) =>
        createPersistedProjectRecord({
          projectId: `project-${id}`,
          rootPath: join(root, String(id)),
          kind: "non_git",
          displayName: `Project ${id}`,
          createdAt: now,
          updatedAt: now,
        }),
      ),
    ),
  );
  const registry = new FileBackedProjectRegistry(file, logger);
  await registry.initialize();
  const workspace = createPersistedWorkspaceRecord({
    workspaceId: "workspace",
    projectId: `project-${count - 1}`,
    cwd: join(root, String(count - 1)),
    kind: "directory",
    displayName: "Workspace",
    createdAt: now,
    updatedAt: now,
  });
  const deps: Omit<WorkspaceDirectoryDeps, "projectRegistry"> = {
    logger,
    workspaceRegistry: {
      get: async (id) => (id === workspace.workspaceId ? workspace : null),
      listActive: async () => [workspace],
    },
    getArchivingAt: () => null,
    listAgentPayloads: async () => [],
    workspaceLastUserMessageTimes: async () => new Map(),
    listProviderSubagentActivity: async () => [],
    listTerminalActivityContributions: async () => [],
    isProviderVisibleToClient: () => true,
    resolveWorkspaceName: (row) => row.displayName,
    buildWorkspaceDescriptor: async ({ workspace: row, projectRecord }) => ({
      id: row.workspaceId,
      projectId: row.projectId,
      projectDisplayName: projectRecord?.displayName ?? row.projectId,
      projectRootPath: projectRecord?.rootPath ?? row.cwd,
      projectKind: "non_git",
      workspaceKind: row.kind,
      workspaceDirectory: row.cwd,
      name: row.displayName,
      status: "done",
      activityAt: null,
      diffStat: null,
      scripts: [],
      gitRuntime: null,
      githubRuntime: null,
    }),
  };
  const list = new WorkspaceDirectory({
    ...deps,
    projectRegistry: { list: () => registry.list() },
  });
  const point = new WorkspaceDirectory({ ...deps, projectRegistry: registry });
  const options = { includeGitData: false, workspaceIds: [workspace.workspaceId] };
  assert.deepEqual(await list.buildDescriptorMap(options), await point.buildDescriptorMap(options));
  const samples = { list: [] as number[], point: [] as number[] };
  for (let round = 0; round < 31; round++) {
    const order = round % 2 === 0 ? (["list", "point"] as const) : (["point", "list"] as const);
    for (const mode of order) {
      const start = performance.now();
      const result = await (mode === "list" ? list : point).buildDescriptorMap(options);
      samples[mode].push(performance.now() - start);
      assert.equal(result.size, 1);
    }
  }
  for (const mode of ["list", "point"] as const) {
    const medianMs = samples[mode].sort((left, right) => left - right)[15];
    console.log(JSON.stringify({ projects: count, mode, medianMs, repeats: samples[mode].length }));
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
