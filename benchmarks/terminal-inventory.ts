import assert from "node:assert/strict";
import { isSameOrDescendantPath } from "../paseo/packages/server/src/server/path-utils.ts";
import { listAllTerminalSessions } from "../paseo/packages/server/src/terminal/terminal-manager.ts";
import { TerminalWorkspaceIndex } from "../paseo/packages/server/src/terminal/terminal-workspace-index.ts";
import type { TerminalSession } from "../paseo/packages/server/src/terminal/terminal.ts";

const count = Number(process.argv[2] ?? 2_000);
assert(Number.isSafeInteger(count) && count > 0);
const baseline = process.argv[3] === "--baseline";
// Inventory only reads IDs and paths. There are no PTYs in this fixture.
const terminals = Array.from({ length: count }, (_, index) => ({
  id: String(index),
  cwd: `/workspaces/${index}`,
  workspaceId: String(index),
})) as TerminalSession[];
const lookupMode = process.argv[3];
if (lookupMode?.startsWith("--owned") || lookupMode?.startsWith("--scoped")) {
  const scoped = lookupMode.startsWith("--scoped");
  const scan = lookupMode.endsWith("-baseline");
  const lookups = Number(process.argv[4] ?? count);
  assert(Number.isSafeInteger(lookups) && lookups > 0);
  const index = new TerminalWorkspaceIndex();
  if (!scan) {
    for (const terminal of terminals) index.add(terminal);
  }
  const start = performance.now();
  let matches = 0;
  for (let i = 0; i < lookups; i++) {
    const expected = terminals[i % count]!;
    const results = scan
      ? terminals.filter(
          (terminal) =>
            (!scoped || isSameOrDescendantPath(expected.cwd, terminal.cwd)) &&
            terminal.workspaceId === expected.workspaceId,
        )
      : scoped
        ? index
            .list(expected.workspaceId)
            .filter((terminal) => isSameOrDescendantPath(expected.cwd, terminal.cwd))
        : index.list(expected.workspaceId);
    if (results.length === 1 && results[0] === expected) matches++;
  }
  assert.equal(matches, lookups);
  console.log({ count, lookups, wallMs: performance.now() - start });
  process.exit(0);
}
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
