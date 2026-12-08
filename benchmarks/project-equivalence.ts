import assert from "node:assert/strict";
import {
  resolveEquivalentHostProjectCandidate,
  resolveExactHostProjectCandidate,
  type HostProjectListItem,
} from "../paseo/packages/app/src/projects/host-project-model.ts";

const count = Number(process.argv[2] ?? 100_000);
const exact = process.argv[4] === "--exact";
assert(Number.isSafeInteger(count) && count > 0 && count < 2 ** 32);
const candidate: HostProjectListItem = {
  viewKey: exact ? String(count - 1) : "original",
  projectKey: "remote:example/project",
  projectName: "Original",
  projectKind: "git",
  iconWorkingDir: "/synthetic",
  hosts: exact
    ? [
        {
          serverId: "host",
          projectId: "old-id",
          iconWorkingDir: "/synthetic",
          worktreeSupport: "supported",
        },
      ]
    : [],
  workspaceKeys: [],
};
const projects = Array.from({ length: count }, (_, index) => ({
  ...candidate,
  hosts: [],
  viewKey: String(index),
  projectName: `Project ${Math.imul(index + 1, 2654435761) >>> 0}`,
}));
const input = { candidate, projects, serverId: "host" };
const resolve = exact ? resolveExactHostProjectCandidate : resolveEquivalentHostProjectCandidate;
const baseline = process.argv[3]
  ? ((await import(process.argv[3]))[
      exact ? "resolveExactHostProjectCandidate" : "resolveEquivalentHostProjectCandidate"
    ] as typeof resolve)
  : null;
const expected = baseline ? baseline(input) : resolve(input);
assert(expected);

function measure(resolve: typeof resolveEquivalentHostProjectCandidate) {
  const start = performance.now();
  const found = resolve(input);
  const elapsed = performance.now() - start;
  assert.equal(found, expected);
  return elapsed;
}

const before: number[] = [];
const after: number[] = [];
for (let index = 0; index < 6; index++) {
  const oldTime = baseline ? measure(baseline) : null;
  const newTime = measure(resolve);
  if (index === 0) continue;
  if (oldTime !== null) before.push(oldTime);
  after.push(newTime);
}
const median = (times: number[]) => times.sort((left, right) => left - right)[2];
console.log(
  JSON.stringify({ projects: count, beforeMedianMs: median(before), afterMedianMs: median(after) }),
);
