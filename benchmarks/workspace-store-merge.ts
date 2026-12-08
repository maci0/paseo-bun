import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type * as SessionStore from "../paseo/packages/app/src/stores/session-store.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const args = process.argv.slice(3);
const snapshot = args.includes("--snapshot");
const source =
  args.find((arg) => arg !== "--snapshot") ?? "paseo/packages/app/src/stores/session-store.ts";
assert(Number.isSafeInteger(count) && count > 0);
const module: typeof SessionStore = await import(pathToFileURL(resolve(source)).href);
const { useSessionStore } = module;
const serverId = "workspace-merge-benchmark";
const store = useSessionStore.getState();
store.initializeSession(serverId, null as unknown as Parameters<typeof store.initializeSession>[1]);
const template: SessionStore.WorkspaceDescriptor = {
  id: "seed",
  projectId: "project",
  projectDisplayName: "Project",
  projectCustomName: null,
  projectRootPath: "/repo",
  workspaceDirectory: "/repo",
  projectKind: "git",
  workspaceKind: "local_checkout",
  name: "main",
  status: "done",
  statusEnteredAt: null,
  createdAt: null,
  lastUserMessageAt: null,
  archivingAt: null,
  diffStat: null,
  scripts: [],
};
const workspaces = new Map<string, SessionStore.WorkspaceDescriptor>();
for (let i = 0; i < count; i++) {
  const id = String(i);
  workspaces.set(id, { ...template, id });
}
store.setWorkspaces(serverId, workspaces);
const baseline = useSessionStore.getState().sessions[serverId]!.workspaces;
const incoming = { ...workspaces.get("0")!, scripts: [] };
const fullSnapshot = snapshot ? new Map(baseline) : undefined;
const samples: number[] = [];
for (let trial = 0; trial < 11; trial++) {
  const start = performance.now();
  if (fullSnapshot) store.setWorkspaces(serverId, fullSnapshot);
  else store.mergeWorkspaces(serverId, [incoming]);
  samples.push(performance.now() - start);
  assert.strictEqual(useSessionStore.getState().sessions[serverId]!.workspaces, baseline);
}
samples.sort((left, right) => left - right);
console.log(
  JSON.stringify({ count, snapshot, medianMs: samples[5], rssBytes: process.memoryUsage.rss() }),
);
store.clearSession(serverId);
