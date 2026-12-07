import assert from "node:assert/strict";
import {
  compareByRecency,
  type CommandCenterWorkspaceResult,
} from "../paseo/packages/app/src/command-center/results.ts";
import {
  recentWorkspacesForCatalog,
  takeRecentWorkspaces,
} from "../paseo/packages/app/src/command-center/sections.ts";

const count = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(count) && count >= 1_000);
const dates = Array.from({ length: 1024 }, (_, index) => new Date(index + 1));
const openId = "workspace-0";
const template: CommandCenterWorkspaceResult = {
  kind: "workspace",
  id: "",
  serverId: "host",
  workspaceId: "",
  title: "Workspace",
  subtitle: "",
  changeRequestNumber: null,
  project: { viewKey: "project", name: "Project", iconDataUri: null },
  activityAt: null,
  agents: [],
  matchedAgent: null,
  archived: false,
  background: false,
  run() {},
  openAgent() {},
};

function* fixture(size: number) {
  for (let index = 0; index < size; index++) {
    yield {
      ...template,
      id: `workspace-${index}`,
      activityAt: dates[(index * 419 + 101) % dates.length]!,
      background: index % 7 === 0,
    };
  }
}

function previous(rows: readonly CommandCenterWorkspaceResult[], currentWorkspaceId = openId) {
  return [...rows]
    .sort(compareByRecency)
    .filter((row) => row.id !== currentWorkspaceId && !row.background)
    .slice(0, 3);
}

const ids = (rows: readonly CommandCenterWorkspaceResult[]) => rows.map((row) => row.id);
if (process.argv.includes("--stream")) {
  const expected = ids(previous([...fixture(8_192)]));
  const start = performance.now();
  assert.deepEqual(ids(takeRecentWorkspaces(fixture(count), openId)), expected);
  console.log(JSON.stringify({ count, streaming: true, wallMs: performance.now() - start }));
} else {
  const rows = [...fixture(count)];
  const startBefore = performance.now();
  const expected = previous(rows);
  const beforeMs = performance.now() - startBefore;
  const startAfter = performance.now();
  const result = takeRecentWorkspaces(rows, openId);
  const afterMs = performance.now() - startAfter;
  assert.deepEqual(ids(result), ids(expected));
  recentWorkspacesForCatalog(rows, openId);
  const activeId = result[0]!.id;
  const expectedAfterNavigation = previous(rows, activeId);
  const startWarm = performance.now();
  const warm = recentWorkspacesForCatalog(rows, activeId);
  const warmMs = performance.now() - startWarm;
  assert.deepEqual(ids(warm), ids(expectedAfterNavigation));
  console.log(JSON.stringify({ count, beforeMs, afterMs, warmMs }));
}
