import assert from "node:assert/strict";
import { buildProjects } from "../paseo/packages/app/src/utils/projects.ts";

const count = Number(process.argv[2] ?? 20_000);
assert(Number.isSafeInteger(count) && count > 0);
const projects = Array.from({ length: count }, (_, index) => ({
  projectId: String(index),
  projectKey: `local:${index}`,
  projectKind: "directory" as const,
  projectRootPath: `/bench/${index}`,
  projectDisplayName: `Project ${index}`,
  projectCustomName: null,
}));
const input = {
  hosts: [{ serverId: "host", serverName: "Host", isOnline: true, projects, workspaces: [] }],
};
for (let run = 0; run < 3; run++) {
  const start = performance.now();
  const result = buildProjects(input).projects;
  const elapsedMs = performance.now() - start;
  assert.equal(result.length, count);
  for (const project of result) {
    const host = project.hosts[0]!;
    const descriptor = projects[Number(host.projectId)]!;
    assert.equal(project.projectName, descriptor.projectDisplayName);
    assert.equal(host.repoRoot, descriptor.projectRootPath);
  }
  console.log(JSON.stringify({ count, elapsedMs }));
}
