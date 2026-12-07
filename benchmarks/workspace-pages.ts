import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "../paseo/node_modules/pino/pino.js";
import { WorkspaceDirectory } from "../paseo/packages/server/src/server/workspace-directory.ts";
import type {
  PersistedProjectRecord,
  PersistedWorkspaceRecord,
} from "../paseo/packages/server/src/server/workspace-registry.ts";

const now = "2026-01-01T00:00:00.000Z";
const limit = 10;
const counts = process.argv
  .slice(2)
  .filter((arg) => arg !== "--synthetic" && arg !== "--full-descriptors")
  .map(Number);
const synthetic = process.argv.includes("--synthetic");
const preview = !process.argv.includes("--full-descriptors");
for (const count of counts.length > 0 ? counts : [12, 120, 480]) {
  if (!Number.isSafeInteger(count) || count <= limit) {
    throw new Error(`Expected more than ${limit} workspaces`);
  }
  const root = mkdtempSync(join(tmpdir(), "paseo-page-load-"));
  try {
    const project: PersistedProjectRecord = {
      projectId: "benchmark",
      rootPath: root,
      kind: "git",
      displayName: "benchmark",
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
    };
    const workspaces = Array.from({ length: count }, (_, i): PersistedWorkspaceRecord => {
      const workspaceId = `tree-${i}`;
      const cwd = join(root, workspaceId);
      if (!synthetic) {
        mkdirSync(cwd);
        writeFileSync(join(cwd, "paseo.json"), "{}");
      }
      return {
        workspaceId,
        projectId: project.projectId,
        cwd,
        displayName: workspaceId,
        kind: "worktree",
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      };
    });
    let reads = 0;
    let descriptors = 0;
    let nameLookups = 0;
    const readScripts = async (workspace: PersistedWorkspaceRecord) => {
      reads++;
      if (!synthetic) JSON.parse(await readFile(join(workspace.cwd, "paseo.json"), "utf8"));
      return [];
    };
    const directory = new WorkspaceDirectory({
      logger: pino({ level: "silent" }),
      getArchivingAt: () => null,
      projectRegistry: { list: async () => [project] },
      workspaceRegistry: { listActive: async () => workspaces, get: async () => null },
      listAgentPayloads: async () => [],
      workspaceLastUserMessageTimes: async () => new Map(),
      listProviderSubagentActivity: async () => [],
      listTerminalActivityContributions: async () => [],
      isProviderVisibleToClient: () => true,
      resolveWorkspaceName: (workspace) => {
        nameLookups++;
        return workspace.displayName;
      },
      workspaceScriptsSnapshot: readScripts,
      workspacePagePreview: preview,
      buildWorkspaceDescriptor: async ({ workspace, includeScripts = true }) => {
        descriptors++;
        return {
          id: workspace.workspaceId,
          projectId: workspace.projectId,
          projectDisplayName: project.displayName,
          projectRootPath: root,
          projectKind: "git",
          workspaceDirectory: workspace.cwd,
          workspaceKind: workspace.kind,
          name: workspace.displayName,
          status: "done",
          activityAt: null,
          diffStat: null,
          scripts: includeScripts ? await readScripts(workspace) : [],
        };
      },
    });
    const times: number[] = [];
    const cpu: number[] = [];
    let readsPerPage = 0;
    const samples = synthetic ? 3 : 9;
    for (let run = 0; run <= samples; run++) {
      reads = 0;
      descriptors = 0;
      nameLookups = 0;
      const used = process.cpuUsage();
      const started = performance.now();
      const page = await directory.listFetchEntries({
        type: "fetch_workspaces_request",
        requestId: "benchmark",
        page: { limit },
      });
      const elapsed = performance.now() - started;
      const consumed = process.cpuUsage(used);
      if (
        page.entries.length !== limit ||
        page.entries[0]?.id !== "tree-0" ||
        page.entries[0]?.name !== "tree-0" ||
        !page.pageInfo.hasMore ||
        descriptors !== (preview ? limit : count) ||
        reads !== limit
      ) {
        throw new Error("Incomplete workspace page");
      }
      if (run === 0) continue;
      times.push(elapsed);
      cpu.push((consumed.user + consumed.system) / 1000);
      readsPerPage = reads;
    }
    console.log(
      JSON.stringify({
        workspaces: count,
        synthetic,
        preview,
        pageSize: limit,
        readsPerPage,
        descriptorsPerPage: descriptors,
        nameLookupsPerPage: nameLookups,
        wallMs: times.sort((a, b) => a - b)[Math.floor(samples / 2)],
        processCpuMs: cpu.sort((a, b) => a - b)[Math.floor(samples / 2)],
        peakRssKiB: process.resourceUsage().maxRSS,
      }),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
