import assert from "node:assert/strict";
import {
  buildWorkspaceSwitcherCandidates,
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
