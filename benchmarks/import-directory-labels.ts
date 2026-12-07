import assert from "node:assert/strict";
import { prepareDirectoryLabel } from "../paseo/packages/app/src/components/import-session-sheet-view-model.ts";

const count = Number(process.argv[2] ?? 100_000);
assert(Number.isSafeInteger(count) && count > 0);
const projects = Array.from({ length: count }, (_, index) => ({
  iconWorkingDir: `/projects/${index}`,
  projectName: `Project ${index}`,
}));
const directories = Array.from({ length: 200 }, (_, index) => {
  const project = projects[count - 1 - (index % count)]!;
  return `${project.iconWorkingDir}/worktrees/${index}`;
});
const expected = directories.map((_, index) => ({
  name: `Project ${count - 1 - (index % count)}`,
  detail: `worktrees/${index}`,
}));
const baseline = process.argv[3] ? (await import(process.argv[3])).resolveDirectoryLabel : null;
const oldProjects = baseline
  ? projects.map(({ iconWorkingDir, projectName }) => ({
      rootPath: iconWorkingDir,
      name: projectName,
    }))
  : [];
const before: number[] = [];
const after: number[] = [];
for (let index = 0; index < 6; index++) {
  if (baseline) {
    const start = performance.now();
    const results = directories.map((directory) => baseline(directory, oldProjects));
    if (index > 0) before.push(performance.now() - start);
    assert.deepEqual(results, expected);
  }
  const start = performance.now();
  const resolve = prepareDirectoryLabel(projects);
  const results = directories.map(resolve);
  if (index > 0) after.push(performance.now() - start);
  assert.deepEqual(results, expected);
}
const median = (times: number[]) => times.sort((left, right) => left - right)[2];
console.log(
  JSON.stringify({
    projects: count,
    entries: directories.length,
    beforeMedianMs: median(before),
    afterMedianMs: median(after),
  }),
);
