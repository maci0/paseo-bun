import assert from "node:assert/strict";
import {
  cacheAgentPagePlacements,
  collectAgentDirectoryPage,
  collectAgentDirectorySearchPage,
} from "../paseo/packages/server/src/server/agent/directory-page.ts";
import type { AgentDirectoryCandidate } from "../paseo/packages/server/src/server/agent/directory.ts";
import type {
  AgentSnapshotPayload,
  ProjectPlacementPayload,
} from "../paseo/packages/server/src/server/messages.ts";
import { SortablePager } from "../paseo/packages/server/src/server/pagination/sortable-pager.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const baseline = process.argv.includes("--baseline");
const matchEvery = process.argv.includes("--dense") ? 1 : 10_003;
assert(Number.isSafeInteger(count) && count > 0);
const limit = 200;
const batchSize = 1_000_000;
const placement = {
  projectName: "Billing",
  workspaceName: "Stripe",
  checkout: { currentBranch: "main" },
} as ProjectPlacementPayload;
const rank = (id: number) => Math.imul(id, 2_654_435_761) >>> 0;
const agent = (row: AgentDirectoryCandidate) => ("stored" in row ? row.stored : row);
const pager = new SortablePager<AgentDirectoryCandidate, "updated_at">({
  validKeys: ["updated_at"],
  defaultSort: [{ key: "updated_at", direction: "desc" }],
  label: "history",
  getId: (row) => agent(row).id,
  getSortValue: (row) => rank(Number(agent(row).id)),
});
const sort = pager.normalizeSort(undefined);
const expected: AgentSnapshotPayload[] = [];
let best: AgentDirectoryCandidate[] = [];
let wallMs = 0;
for (let offset = 0; offset < count; offset += batchSize) {
  const rows = Array.from(
    { length: Math.min(batchSize, count - offset) },
    (_, index) =>
      ({
        id: String(offset + index),
        workspaceId: "billing",
        title: (offset + index) % matchEvery === 0 ? "Invoice" : null,
      }) as AgentSnapshotPayload,
  );
  const options = {
    getPlacement: cacheAgentPagePlacements(async () => placement),
    limit,
    search: "stripe invoice",
  };
  const start = performance.now();
  const result = baseline
    ? await collectAgentDirectoryPage({ ...options, candidates: pager.sorted(rows, sort) })
    : await collectAgentDirectorySearchPage({ ...options, candidates: rows, pager, sort });
  wallMs += performance.now() - start;
  best = pager.take(best.concat(result.map(({ agent: snapshot }) => snapshot)), sort, limit);
  if (matchEvery > 1) {
    for (const row of rows) if (row.title) expected.push(row);
  }
}
if (matchEvery > 1) {
  assert.deepEqual(
    best.map((row) => agent(row).id),
    pager.take(expected, sort, limit).map((row) => agent(row).id),
  );
} else {
  assert.equal(best.length, Math.min(count, limit));
}
console.log({ count, baseline, matchEvery, wallMs });
