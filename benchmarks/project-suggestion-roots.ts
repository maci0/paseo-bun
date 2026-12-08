import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  listProjectSuggestions,
  type ListProjectSuggestionsInput,
} from "../paseo/packages/server/src/server/project-suggestions.ts";

const count = Number(process.argv[2] ?? 500);
assert(Number.isSafeInteger(count) && count > 0 && count <= 500);
const root = await mkdtemp(join(tmpdir(), "paseo-project-root-bench-"));
try {
  const now = new Date("2026-03-01T00:00:00Z");
  const sessions = [];
  for (let index = 0; index < count; index++) {
    const cwd = join(root, String(index));
    await mkdir(cwd);
    sessions.push({
      provider: "codex",
      providerHandleId: String(index),
      cwd,
      title: null,
      firstPromptPreview: "Inspect the project",
      lastPromptPreview: null,
      lastActivityAt: now,
    });
  }
  const input: ListProjectSuggestionsInput = {
    request: {},
    now,
    agentManager: { listImportableSessions: async () => ({ sessions, providerErrors: [] }) },
    projectRegistry: { list: async () => [] },
    workspaceGitService: {
      getCheckout: async (cwd) => ({
        cwd,
        isGit: true,
        currentBranch: null,
        remoteUrl: null,
        isPaseoOwnedWorktree: true,
        worktreeRoot: cwd,
        mainRepoRoot: root,
      }),
    },
  };
  const baseline = process.argv[3]
    ? ((await import(process.argv[3])).listProjectSuggestions as typeof listProjectSuggestions)
    : null;
  const expected = await listProjectSuggestions(input);
  assert.equal(expected.suggestions.length, 1);
  assert.equal(expected.suggestions[0]?.rootPath, root);
  assert.equal(expected.suggestions[0]?.sessionCount, count);
  const before: number[] = [];
  const after: number[] = [];
  async function measure(list: typeof listProjectSuggestions) {
    const start = performance.now();
    const result = await list(input);
    const elapsed = performance.now() - start;
    assert.deepEqual(result, expected);
    return elapsed;
  }
  for (let index = 0; index < 9; index++) {
    if (baseline) before.push(await measure(baseline));
    after.push(await measure(listProjectSuggestions));
  }
  const median = (times: number[]) => times.sort((left, right) => left - right)[4];
  console.log(
    JSON.stringify({
      directories: count,
      beforeMedianMs: median(before),
      afterMedianMs: median(after),
    }),
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
