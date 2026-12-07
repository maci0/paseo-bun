import assert from "node:assert/strict";
import {
  resolveEquivalentHostProjectCandidate,
  type HostProjectListItem,
} from "../paseo/packages/app/src/projects/host-project-model.ts";

const count = Number(process.argv[2] ?? 100_000);
assert(Number.isSafeInteger(count) && count > 0 && count < 2 ** 32);
const candidate: HostProjectListItem = {
  viewKey: "original",
  projectKey: "remote:example/project",
  projectName: "Original",
  projectKind: "git",
  iconWorkingDir: "/synthetic",
  hosts: [],
  workspaceKeys: [],
};
const projects = Array.from({ length: count }, (_, index) => ({
  ...candidate,
  viewKey: String(index),
  projectName: `Project ${Math.imul(index + 1, 2654435761) >>> 0}`,
}));
const input = { candidate, projects, serverId: "host" };
const baseline = process.argv[3]
  ? ((await import(process.argv[3]))
      .resolveEquivalentHostProjectCandidate as typeof resolveEquivalentHostProjectCandidate)
  : null;
const expected = baseline ? baseline(input) : resolveEquivalentHostProjectCandidate(input);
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
  const newTime = measure(resolveEquivalentHostProjectCandidate);
  if (index === 0) continue;
  if (oldTime !== null) before.push(oldTime);
  after.push(newTime);
}
const median = (times: number[]) => times.sort((left, right) => left - right)[2];
console.log(
  JSON.stringify({ projects: count, beforeMedianMs: median(before), afterMedianMs: median(after) }),
);
