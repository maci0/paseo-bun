import {
  AgentDirectory,
  candidateSnapshot,
} from "../paseo/packages/server/src/server/agent/directory.ts";
import { buildStoredAgentPayload } from "../paseo/packages/server/src/server/agent/agent-projections.ts";
import type { StoredAgentRecord } from "../paseo/packages/server/src/server/agent/agent-storage.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const workspaceCount = Number(process.argv[3] ?? count);
const scoped = process.argv.includes("--scoped");
const workspaceOnly = process.argv.includes("--workspace-only");
if (![count, workspaceCount].every((value) => Number.isSafeInteger(value) && value > 0)) {
  throw new Error("Expected positive conversation and workspace counts");
}
if (workspaceCount > count) throw new Error("Workspace count cannot exceed conversation count");

const now = "2026-01-01T00:00:00.000Z";
const base = { provider: "codex", cwd: "/synthetic", createdAt: now, updatedAt: now };
const recordAt = (index: number): StoredAgentRecord => ({
  ...base,
  id: String(index),
  workspaceId: String(index % workspaceCount),
});
const selectedWorkspaceCount = scoped ? Math.min(100, workspaceCount) : workspaceCount;
const workspaceIds = scoped
  ? Array.from({ length: selectedWorkspaceCount }, (_, i) => String(i))
  : undefined;
const records = scoped ? null : Array.from({ length: count }, (_, index) => recordAt(index));
const expectedCount =
  Math.floor(count / workspaceCount) * selectedWorkspaceCount +
  Math.min(count % workspaceCount, selectedWorkspaceCount);
const lastScopedWorkspace = selectedWorkspaceCount - 1;
const expectedLastId = scoped
  ? lastScopedWorkspace +
    Math.floor((count - 1 - lastScopedWorkspace) / workspaceCount) * workspaceCount
  : count - 1;
let pending = 0;
let peakPending = 0;
let lookups = 0;
let projections = 0;
const directory = new AgentDirectory({
  manager: { listAgents: () => [] },
  storage: {
    listActive: async () => {
      if (!records) throw new Error("Scoped reads must use the workspace index");
      return records;
    },
    listByWorkspaces: async (ids) => {
      // Model the storage index by generating only rows under requested workspace IDs.
      const matches: StoredAgentRecord[] = [];
      for (const id of ids) {
        for (let index = Number(id); index < count; index += workspaceCount) {
          matches.push(recordAt(index));
        }
      }
      return matches;
    },
    get: async () => null,
    lastUserMessageAtByWorkspace: async () => new Map(),
  },
  workspaces: {
    get: async () => {
      lookups++;
      pending++;
      peakPending = Math.max(peakPending, pending);
      await Promise.resolve();
      pending--;
      return null;
    },
  },
  projectLive: async () => {
    throw new Error("No live conversations in this fixture");
  },
  projectStored: (record, providers) => {
    projections++;
    return buildStoredAgentPayload(record, providers, (_provider, own) => own ?? {});
  },
  isProviderVisible: () => true,
  registeredProviders: () => ["codex"],
});

const used = process.cpuUsage();
const started = performance.now();
const candidates = await directory.listCandidates({
  workspaceIds,
  includeBackground: workspaceOnly ? "workspaces" : false,
});
const elapsed = performance.now() - started;
const cpu = process.cpuUsage(used);
const expectedLookups = workspaceOnly
  ? Number(process.env.BASELINE_WORKSPACE_LOOKUPS ?? 0)
  : selectedWorkspaceCount;
if (
  candidates.length !== expectedCount ||
  lookups !== expectedLookups ||
  projections !== 0
) {
  throw new Error("Discovery returned incorrect candidates or projected a snapshot");
}
const last = candidates[candidates.length - 1]!;
if (candidateSnapshot(last).id !== String(expectedLastId))
  throw new Error("Incorrect candidate order");
if (candidateSnapshot(last).id !== String(expectedLastId) || Number(projections) !== 1) {
  throw new Error("Selected snapshot was not cached");
}
console.log(
  JSON.stringify({
    count,
    workspaceCount,
    scoped,
    workspaceOnly,
    returned: candidates.length,
    lookups,
    peakPending,
    wallMs: elapsed,
    processCpuMs: (cpu.user + cpu.system) / 1000,
    peakRssKiB: process.resourceUsage().maxRSS,
  }),
);
