import assert from "node:assert/strict";
import { buildProjects } from "../paseo/packages/app/src/utils/projects.ts";

const count = Number(process.argv[2] ?? 20_000);
const hostCount = Number(process.argv[3] ?? 1);
const shared = process.argv.includes("--shared");
assert(Number.isSafeInteger(count) && count > 0);
assert(Number.isSafeInteger(hostCount) && hostCount > 0 && count % hostCount === 0);
const perHost = count / hostCount;
const projects = Array.from({ length: count }, (_, index) => ({
  projectId: String(index),
  projectKey: `local:${shared ? index % perHost : index}`,
  projectKind: "directory" as const,
  projectRootPath: `/bench/${index}`,
  projectDisplayName: `Project ${shared ? index % perHost : index}`,
  projectCustomName: null,
}));
const input = {
  hosts: Array.from({ length: hostCount }, (_, index) => ({
    serverId: `host-${index}`,
    serverName: `Host ${index}`,
    isOnline: true,
    projects: projects.slice(index * perHost, (index + 1) * perHost),
    workspaces: [],
  })),
};
for (let run = 0; run < 3; run++) {
  const start = performance.now();
  const result = buildProjects(input).projects;
  const elapsedMs = performance.now() - start;
  assert.equal(result.length, shared ? perHost : count);
  for (const project of result) {
    assert.equal(project.hosts.length, shared ? hostCount : 1);
    for (const host of project.hosts) {
      const descriptor = projects[Number(host.projectId)]!;
      assert.equal(project.projectName, descriptor.projectDisplayName);
      assert.equal(host.repoRoot, descriptor.projectRootPath);
    }
  }
  console.log(JSON.stringify({ count, hostCount, shared, elapsedMs }));
}
