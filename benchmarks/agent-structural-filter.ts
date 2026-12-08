import assert from "node:assert/strict";
import { matchesAgentUpdatesFilter } from "../paseo/packages/server/src/server/session/agent-updates/agent-updates-service.ts";
import type { ProjectPlacementPayload } from "../paseo/packages/server/src/server/messages.ts";

const count = Number(process.argv[2] ?? 100_000_000);
const baselinePath = process.argv[3];
assert(Number.isSafeInteger(count) && count > 0);

type FilterInput = Parameters<typeof matchesAgentUpdatesFilter>[0];
const active: FilterInput["agent"] = {
  status: "running",
  labels: { origin: "desktop" },
  requiresAttention: true,
};
const project = { projectKey: "payments" } as ProjectPlacementPayload;
const fixtures: { input: FilterInput; expected: boolean }[] = [
  { input: { agent: active, project, filter: { labels: { origin: "desktop" } } }, expected: true },
  { input: { agent: active, project, filter: { labels: { origin: "phone" } } }, expected: false },

  {
    input: { agent: active, project, filter: { statuses: ["running"], projectKeys: ["payments"] } },
    expected: true,
  },
  {
    input: { agent: active, project, filter: { statuses: ["closed"], projectKeys: ["payments"] } },
    expected: false,
  },
  {
    input: { agent: active, project, filter: { projectKeys: ["", "operations", "payments"] } },
    expected: true,
  },
  {
    input: { agent: active, project, filter: { projectKeys: [" ", "operations"] } },
    expected: false,
  },
  { input: { agent: active, project, filter: { projectKeys: [" ", ""] } }, expected: true },
];

function measure(matches: typeof matchesAgentUpdatesFilter, evaluations: number) {
  let result = 0;
  const start = performance.now();
  for (let i = 0; i < evaluations; i++) {
    if (matches(fixtures[i % fixtures.length]!.input)) result++;
  }
  const ms = performance.now() - start;
  assert.equal(
    result,
    fixtures.reduce(
      (total, { expected }, i) =>
        total +
        (expected ? Math.floor((evaluations + fixtures.length - 1 - i) / fixtures.length) : 0),
      0,
    ),
  );
  return ms;
}

const before: typeof matchesAgentUpdatesFilter | undefined = baselinePath
  ? (await import(baselinePath)).matchesAgentUpdatesFilter
  : undefined;
for (const { input, expected } of fixtures) {
  if (before) assert.equal(before(input), expected);
  assert.equal(matchesAgentUpdatesFilter(input), expected);
}
if (before) measure(before, 50_000);
measure(matchesAgentUpdatesFilter, 50_000);
console.log(
  JSON.stringify({
    count,
    beforeMs: before && measure(before, count),
    afterMs: measure(matchesAgentUpdatesFilter, count),
  }),
);
