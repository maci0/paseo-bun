import {
  AgentDirectory,
  candidateSnapshot,
} from "../paseo/packages/server/src/server/agent/directory.ts";
import { buildStoredAgentPayload } from "../paseo/packages/server/src/server/agent/agent-projections.ts";
import type { StoredAgentRecord } from "../paseo/packages/server/src/server/agent/agent-storage.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const workspaceCount = Number(process.argv[3] ?? count);
if (![count, workspaceCount].every((value) => Number.isSafeInteger(value) && value > 0)) {
  throw new Error("Expected positive conversation and workspace counts");
}
if (workspaceCount > count) throw new Error("Workspace count cannot exceed conversation count");

const now = "2026-01-01T00:00:00.000Z";
const base = { provider: "codex", cwd: "/synthetic", createdAt: now, updatedAt: now };
const records: StoredAgentRecord[] = Array.from({ length: count }, (_, index) => ({
  ...base,
  id: String(index),
  workspaceId: String(index % workspaceCount),
}));
let pending = 0;
let peakPending = 0;
let lookups = 0;
let projections = 0;
const directory = new AgentDirectory({
  manager: { listAgents: () => [] },
  storage: {
    listActive: async () => records,
    listByWorkspaces: async () => [],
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
const candidates = await directory.listCandidates();
const elapsed = performance.now() - started;
const cpu = process.cpuUsage(used);
if (candidates.length !== count || lookups !== workspaceCount || projections !== 0) {
  throw new Error("Discovery returned incorrect candidates or projected a snapshot");
}
const last = candidates[candidates.length - 1]!;
if (candidateSnapshot(last).id !== String(count - 1)) throw new Error("Incorrect candidate order");
if (candidateSnapshot(last).id !== String(count - 1) || Number(projections) !== 1) {
  throw new Error("Selected snapshot was not cached");
}
console.log(
  JSON.stringify({
    count,
    workspaceCount,
    lookups,
    peakPending,
    wallMs: elapsed,
    processCpuMs: (cpu.user + cpu.system) / 1000,
    peakRssKiB: process.resourceUsage().maxRSS,
  }),
);
