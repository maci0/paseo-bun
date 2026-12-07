import assert from "node:assert/strict";
import { isSameOrDescendantPath } from "../paseo/packages/server/src/server/path-utils.ts";
import { listAllTerminalSessions } from "../paseo/packages/server/src/terminal/terminal-manager.ts";
import type { TerminalSession } from "../paseo/packages/server/src/terminal/terminal.ts";

const count = Number(process.argv[2] ?? 2_000);
assert(Number.isSafeInteger(count) && count > 0);
const baseline = process.argv[3] === "--baseline";
// Inventory only reads IDs and paths. There are no PTYs in this fixture.
const terminals = Array.from({ length: count }, (_, index) => ({
  id: String(index),
  cwd: `/workspaces/${index}`,
})) as TerminalSession[];
const started = performance.now();
const result = await listAllTerminalSessions({
  listTerminalSessions: baseline ? undefined : () => [...terminals],
  listDirectories: () => terminals.map((terminal) => terminal.cwd),
  getTerminals: async (cwd) =>
    terminals.filter((terminal) => isSameOrDescendantPath(cwd, terminal.cwd)),
});
const wallMs = performance.now() - started;
assert.equal(result.length, count);
assert(result.every((terminal, index) => terminal === terminals[index]));
console.log({ count, wallMs });
