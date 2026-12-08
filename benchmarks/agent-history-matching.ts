import assert from "node:assert/strict";
import {
  prepareAgentHistoryQuery,
  type AgentHistorySearchCandidate,
} from "../paseo/packages/server/src/server/agent-history-search.ts";
import { scoreTextFields } from "../paseo/packages/protocol/src/search/text-match.ts";

const count = Number(process.argv[2] ?? 100_000);
assert(Number.isSafeInteger(count) && count > 0);
const baseline = process.argv.find((arg) => arg.startsWith("--baseline="))?.slice(11);
const queryFlag = process.argv.find((arg) => arg.startsWith("--query="))?.slice(8);
const distinct = process.argv.includes("--distinct");
const clustered = process.argv.includes("--clustered");
const uniqueTitles = process.argv.includes("--unique-titles");
const singleSample = process.argv.includes("--single-sample");
const stress = process.argv.includes("--stress");
const runs = Number(process.argv.find((arg) => arg.startsWith("--runs="))?.slice(7) ?? 6);
assert(Number.isSafeInteger(runs) && runs >= 2);
const templates = [
  ["Stripe Billing", "Retry failed", "dev", "payments"],
  ["Roadmap", "Stripe billing retry", "main", "payments"],
  ["Web UI", "Mian branch conventions", "main", "docs"],
  ["Worktree", "Terminal size", "feature", "tools"],
].map(([workspaceName, title, currentBranch, projectName]) => ({
  agent: { title },
  project: { workspaceName, projectName, checkout: { currentBranch } },
})) as AgentHistorySearchCandidate[];
const candidates = distinct
  ? Array.from({ length: count }, (_, index) => {
      const entry = templates[index % templates.length]!;
      return { agent: entry.agent, project: { ...entry.project } };
    })
  : uniqueTitles
    ? Array.from({ length: count }, (_, index) => ({
        agent: { title: templates[0]!.agent.title + " " + index },
        project: templates[0]!.project,
      }))
    : clustered
      ? templates.flatMap((entry) => Array.from({ length: 8 }, () => ({ ...entry })))
      : templates;
const previousPrepare = baseline
  ? ((await import(baseline)).prepareAgentHistoryQuery as typeof prepareAgentHistoryQuery)
  : undefined;
for (const query of queryFlag ? [queryFlag] : ["stripe bulling", "missing result"]) {
  const previous = (entry: AgentHistorySearchCandidate) =>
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
  const before = previousPrepare?.(query) ?? previous;
  const after = prepareAgentHistoryQuery(query);
  const expected = candidates.map(before);
  assert.deepEqual(candidates.map(after), expected);
  if (stress) {
    console.log(JSON.stringify({ query, count, afterMs: measure(after, expected) }));
    continue;
  }
  const beforeMs: number[] = [];
  const afterMs: number[] = [];
  if (singleSample) {
    const oldMs = measure(before, expected);
    const newMs = measure(after, expected);
    console.log(JSON.stringify({ query, count, beforeMs: oldMs, afterMs: newMs }));
    continue;
  }
  for (let run = 0; run < runs; run++) {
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
      beforeMedianMs: beforeMs.sort((a, b) => a - b)[Math.floor(beforeMs.length / 2)],
      afterMedianMs: afterMs.sort((a, b) => a - b)[Math.floor(afterMs.length / 2)],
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
