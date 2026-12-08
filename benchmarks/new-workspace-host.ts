import assert from "node:assert/strict";
import {
  resolveNewWorkspaceInitialServerId,
  type NewWorkspaceInitialServerInput,
} from "../paseo/packages/app/src/screens/new-workspace-initial-context.ts";
import type { HostProjectListItem } from "../paseo/packages/app/src/projects/host-project-model.ts";

const count = Number(process.argv[2] ?? 5_000);
const remembered = process.argv[4] === "--remembered";
assert(Number.isSafeInteger(count) && count > 0);
const project: HostProjectListItem = {
  viewKey: "synthetic",
  projectKey: "synthetic",
  projectName: "Project",
  projectKind: "git",
  iconWorkingDir: "/synthetic",
  hosts: [
    {
      serverId: "ready",
      projectId: "synthetic",
      iconWorkingDir: "/synthetic",
      worktreeSupport: "supported",
    },
  ],
  workspaceKeys: [],
};
const input: NewWorkspaceInitialServerInput = {
  allServerIds: ["empty", "ready"],
  routeServerId: null,
  lastActiveProject: remembered ? project : null,
  projects: Array.from({ length: count }, (_, index) => ({
    ...project,
    viewKey: String(index),
    projectKey: String(index),
  })),
  hostConnectionStatusByServerId: new Map([
    ["empty", "online"],
    ["ready", "online"],
  ]),
  workspaceMultiplicityByServerId: new Map(),
};
const baseline = process.argv[3]
  ? ((await import(process.argv[3]))
      .resolveNewWorkspaceInitialServerId as typeof resolveNewWorkspaceInitialServerId)
  : null;

function measure(resolve: typeof resolveNewWorkspaceInitialServerId) {
  const start = performance.now();
  const result = resolve(input);
  const elapsed = performance.now() - start;
  assert.equal(result, "ready");
  return elapsed;
}

const before: number[] = [];
const after: number[] = [];
for (let index = 0; index < 6; index++) {
  const oldTime = baseline ? measure(baseline) : null;
  const newTime = measure(resolveNewWorkspaceInitialServerId);
  if (index === 0) continue;
  if (oldTime !== null) before.push(oldTime);
  after.push(newTime);
}
const median = (times: number[]) => times.sort((left, right) => left - right)[2];
console.log(
  JSON.stringify({ projects: count, beforeMedianMs: median(before), afterMedianMs: median(after) }),
);
