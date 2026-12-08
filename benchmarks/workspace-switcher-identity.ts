import assert from "node:assert/strict";
import type { WorkspaceDescriptor } from "../paseo/packages/app/src/stores/session-store.ts";
import {
  createWorkspaceMapKeyResolver,
  resolveWorkspaceMapKeyByIdentity,
} from "../paseo/packages/app/src/utils/workspace-identity.ts";

const count = Number(process.argv[2] ?? 20_000);
const indexedOnly = process.argv.includes("--indexed-only");
assert(Number.isSafeInteger(count) && count > 0);
const workspaces = new Map<string, WorkspaceDescriptor>();
for (let index = 0; index < count; index++) {
  workspaces.set(`legacy:${index}`, { id: String(index) } as WorkspaceDescriptor);
}
for (const indexed of indexedOnly ? [true, true, true] : [false, true, true, false]) {
  const start = performance.now();
  const resolve = indexed
    ? createWorkspaceMapKeyResolver(workspaces)
    : (workspaceId: string) => resolveWorkspaceMapKeyByIdentity({ workspaces, workspaceId });
  for (const [key, workspace] of workspaces) assert.equal(resolve(workspace.id), key);
  console.log(JSON.stringify({ count, indexed, elapsedMs: performance.now() - start }));
}
