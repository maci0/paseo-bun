import assert from "node:assert/strict";
import { AgentDirectory } from "../paseo/packages/server/src/server/agent/directory.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const logical = process.argv.includes("--logical");
assert(Number.isSafeInteger(count) && count > 0);
class LogicalScope extends Set<string> {
  override get size() {
    return count;
  }
  override has(id: string) {
    return id === "0";
  }
  override [Symbol.iterator](): SetIterator<string> {
    throw new Error("The directory copied the logical scope");
  }
}
const scope = logical
  ? new LogicalScope()
  : new Set(Array.from({ length: count }, (_, index) => String(index)));
let observed: Iterable<string> | undefined;
const directory = new AgentDirectory({
  manager: { listAgents: () => [] },
  storage: {
    get: async () => null,
    listActive: async () => [],
    listByWorkspaces: async (ids) => {
      observed = ids;
      return [];
    },
    lastUserMessageAtByWorkspace: async () => new Map(),
  },
  workspaces: { get: async () => null },
  projectLive: async () => {
    throw new Error("No live agents");
  },
  projectStored: () => {
    throw new Error("No stored agents");
  },
  isProviderVisible: () => true,
  registeredProviders: () => [],
});
for (const copied of logical ? [false] : [true, false, false, true]) {
  const start = performance.now();
  const workspaceIds = copied ? new Set(scope) : scope;
  const result = await directory.listCandidates({
    workspaceIds,
    includeAncestors: true,
    includeBackground: true,
  });
  const elapsedMs = performance.now() - start;
  assert.equal(observed, workspaceIds);
  assert.deepEqual(result, []);
  console.log(JSON.stringify({ count, logical, copied, elapsedMs }));
}
