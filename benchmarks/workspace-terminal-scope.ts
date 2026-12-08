import assert from "node:assert/strict";
import { Session } from "../paseo/packages/server/src/server/session";
import type { TerminalManager } from "../paseo/packages/server/src/terminal/terminal-manager";
import type { TerminalSession } from "../paseo/packages/server/src/terminal/terminal";
import { TerminalWorkspaceIndex } from "../paseo/packages/server/src/terminal/terminal-workspace-index";

type Inventory = Pick<
  TerminalManager,
  "listTerminalSessions" | "terminalSessionCount" | "listDirectories" | "getTerminals"
>;
const listContributions = (
  Session.prototype as unknown as {
    listTerminalActivityContributions(
      this: { terminalManager: Inventory },
      ids: ReadonlySet<string>,
    ): Promise<unknown[]>;
  }
).listTerminalActivityContributions;

const count = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(count) && count >= 4);
const ids = new Set<string>();
for (let i = 0; i < count; i++) ids.add(`ws-${i}`);
const terminals = Array.from({ length: 4 }, (_, i) => ({
  id: `terminal-${i}`,
  workspaceId: `ws-${i}`,
  cwd: "/workspace",
  getActivity: () => ({ state: "working", changedAt: 1 }),
})) as TerminalSession[];
const index = new TerminalWorkspaceIndex();
for (const terminal of terminals) index.add(terminal);
const expected = terminals.map(({ cwd, workspaceId, getActivity }) => ({
  cwd,
  workspaceId,
  activity: getActivity(),
}));

for (const strategy of ["indexed-per-workspace", "adaptive"] as const) {
  let listCalls = 0;
  const terminalManager: Inventory = {
    listTerminalSessions: (id) => {
      listCalls++;
      return id === undefined ? terminals : index.list(id);
    },
    terminalSessionCount: strategy === "adaptive" ? () => terminals.length : undefined,
    listDirectories: () => [],
    getTerminals: async () => [],
  };
  const samples: number[] = [];
  for (let trial = 0; trial < 11; trial++) {
    const start = performance.now();
    const rows = await listContributions.call({ terminalManager }, ids);
    samples.push(performance.now() - start);
    assert.deepEqual(rows, expected);
  }
  console.log(
    JSON.stringify({
      strategy,
      count,
      terminals: terminals.length,
      callsPerTrial: listCalls / 11,
      medianMs: samples.sort((left, right) => left - right)[5],
    }),
  );
}
