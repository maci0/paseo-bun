import assert from "node:assert/strict";
import {
  buildWorkspaceSwitcherCandidates,
  indexWorkspaceSwitcherCandidates,
  selectWorkspaceSwitcherCandidates,
  type SwitcherWorkspaceCandidate,
} from "../paseo/packages/app/src/workspace-switcher/internal/candidates.ts";

const count = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(count) && count >= 5);
const template: SwitcherWorkspaceCandidate = {
  serverId: "host",
  workspaceId: "",
  workspaceKey: "",
  name: "Workspace",
  title: "Workspace",
  projectViewKey: "project",
  projectName: "Project",
  projectId: "project",
  repoRoot: "/workspace",
  currentBranch: null,
  prHint: null,
  changeRequestNumber: null,
  activityAt: null,
  background: false,
  archivingAt: null,
};
const availableWorkspaces = Array.from({ length: count }, (_, index) => ({
  ...template,
  workspaceId: String(index),
  workspaceKey: `host:${index}`,
  activityAt: new Date(Math.imul(index, 2_654_435_761) >>> 0),
}));
const input = { mru: [], currentWorkspace: null, availableWorkspaces };
const expected = buildWorkspaceSwitcherCandidates({ ...input, limit: 33 }).slice(0, 5);
for (const full of [true, false, false, true]) {
  const started = performance.now();
  const result = buildWorkspaceSwitcherCandidates({ ...input, limit: full ? 33 : 5 }).slice(0, 5);
  const elapsedMs = performance.now() - started;
  assert.deepEqual(result, expected);
  console.log(JSON.stringify({ count, full, elapsedMs }));
}

const mru = availableWorkspaces.slice(-5);
const warmInput = { ...input, mru };
const index = indexWorkspaceSwitcherCandidates(availableWorkspaces);
for (const reuse of [false, true, true, false]) {
  const start = performance.now();
  const result = reuse
    ? selectWorkspaceSwitcherCandidates(warmInput, index)
    : buildWorkspaceSwitcherCandidates(warmInput);
  const elapsedMs = performance.now() - start;
  assert.deepEqual(result, mru);
  console.log(JSON.stringify({ count, reuse, elapsedMs }));
}

const backfillInput = { mru: [], currentWorkspace: expected[1]! };
const expectedBackfill = [expected[1]!, expected[0]!, ...expected.slice(2)];
assert.deepEqual(selectWorkspaceSwitcherCandidates(backfillInput, index), expectedBackfill);
for (let run = 0; run < 5; run++) {
  const start = performance.now();
  const result = selectWorkspaceSwitcherCandidates(backfillInput, index);
  const elapsedMs = performance.now() - start;
  assert.deepEqual(result, expectedBackfill);
  console.log(JSON.stringify({ count, warmBackfill: true, elapsedMs }));
}
