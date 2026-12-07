import assert from "node:assert/strict";
import {
  prepareAgentHistoryQuery,
  type AgentHistorySearchCandidate,
} from "../paseo/packages/server/src/server/agent-history-search.ts";
import { scoreTextFields } from "../paseo/packages/protocol/src/search/text-match.ts";

const count = Number(process.argv[2] ?? 100_000);
assert(Number.isSafeInteger(count) && count > 0);
const candidates = [
  ["Stripe Billing", "Retry failed", "dev", "payments"],
  ["Roadmap", "Stripe billing retry", "main", "payments"],
  ["Web UI", "Mian branch conventions", "main", "docs"],
  ["Worktree", "Terminal size", "feature", "tools"],
].map(([workspaceName, title, currentBranch, projectName]) => ({
  agent: { title },
  project: { workspaceName, projectName, checkout: { currentBranch } },
})) as AgentHistorySearchCandidate[];
for (const query of ["stripe bulling", "missing result"]) {
  const before = (entry: AgentHistorySearchCandidate) =>
    scoreTextFields(
      query,
      [
        entry.project.workspaceName ?? "",
        entry.agent.title ?? "",
        entry.project.checkout.currentBranch ?? "",
        entry.project.projectName,
      ],
      { typoTolerant: true },
    ) !== null;
  const after = prepareAgentHistoryQuery(query);
  const expected = candidates.map(before);
  assert.deepEqual(candidates.map(after), expected);
  const beforeMs: number[] = [];
  const afterMs: number[] = [];
  for (let run = 0; run < 6; run++) {
    const oldMs = measure(before, expected);
    const newMs = measure(after, expected);
    if (run === 0) continue;
    beforeMs.push(oldMs);
    afterMs.push(newMs);
  }
  console.log(
    JSON.stringify({
      query,
      count,
      beforeMedianMs: beforeMs.sort((a, b) => a - b)[2],
      afterMedianMs: afterMs.sort((a, b) => a - b)[2],
    }),
  );
}

function measure(matches: ReturnType<typeof prepareAgentHistoryQuery>, expected: boolean[]) {
  let total = 0;
  const start = performance.now();
  for (let index = 0; index < count; index++) {
    if (matches(candidates[index % candidates.length]!)) total++;
  }
  const elapsed = performance.now() - start;
  assert.equal(
    total,
    expected.reduce(
      (sum, match, index) =>
        sum + (match ? Math.floor((count + expected.length - 1 - index) / expected.length) : 0),
      0,
    ),
  );
  return elapsed;
}
