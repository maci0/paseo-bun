import assert from "node:assert/strict";
import {
  filterWorkspaceProjectsForHost,
  hostProjectFromRoute,
} from "../paseo/packages/app/src/projects/host-project-model.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const repeats = Number(process.argv[3] ?? 10);
assert(Number.isSafeInteger(count) && count >= 2);
assert(Number.isSafeInteger(repeats) && repeats > 0);

const localRoute = hostProjectFromRoute({
  serverId: "local",
  projectId: "local",
  sourceDirectory: "/local",
});
const remote = hostProjectFromRoute({
  serverId: "remote",
  projectId: "remote",
  sourceDirectory: "/remote",
});
assert(localRoute && remote);
const local = {
  ...localRoute,
  hosts: localRoute.hosts.map((host) => ({ ...host, worktreeSupport: "unsupported" as const })),
};
const projects = Array(count).fill(remote);
projects[count - 1] = local;
const input = { projects, serverId: "local", allowAllProjects: true };

const start = performance.now();
assert.deepEqual(filterWorkspaceProjectsForHost(input), [local]);
const coldMs = performance.now() - start;
const warm = performance.now();
for (let index = 0; index < repeats; index++) {
  assert.deepEqual(filterWorkspaceProjectsForHost(input), [local]);
}
const repeatMs = performance.now() - warm;
assert.deepEqual(filterWorkspaceProjectsForHost({ ...input, allowAllProjects: false }), []);
assert.deepEqual(filterWorkspaceProjectsForHost({ ...input, projects: [remote] }), []);
console.log(JSON.stringify({ count, repeats, coldMs, repeatMs }));
