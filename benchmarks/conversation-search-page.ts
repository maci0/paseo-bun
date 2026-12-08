import assert from "node:assert/strict";
import {
  cacheAgentPagePlacements,
  collectAgentDirectoryPage,
  collectAgentDirectorySearchPage,
} from "../paseo/packages/server/src/server/agent/directory-page.ts";
import { buildStoredAgentPayload } from "../paseo/packages/server/src/server/agent/agent-projections.ts";
import type { StoredAgentRecord } from "../paseo/packages/server/src/server/agent/agent-storage.ts";
import type { AgentDirectoryCandidate } from "../paseo/packages/server/src/server/agent/directory.ts";
import type {
  AgentSnapshotPayload,
  ProjectPlacementPayload,
} from "../paseo/packages/server/src/server/messages.ts";
import { SortablePager } from "../paseo/packages/server/src/server/pagination/sortable-pager.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const baseline = process.argv.includes("--baseline");
const storedTail = process.argv.includes("--stored-tail");
const previousModule = process.argv.find((arg) => arg.startsWith("--previous="))?.slice(11);
const collectSearch = previousModule
  ? ((await import(previousModule))
      .collectAgentDirectorySearchPage as typeof collectAgentDirectorySearchPage)
  : collectAgentDirectorySearchPage;
const matchEvery = process.argv.includes("--dense") ? 1 : 10_003;
assert(Number.isSafeInteger(count) && count > 0);
const limit = 200;
const batchSize = 1_000_000;
const placement = {
  projectName: "Billing",
  workspaceName: "Stripe",
  checkout: { currentBranch: "main" },
} as ProjectPlacementPayload;
const rank = (id: number) => (storedTail ? id : Math.imul(id, 2_654_435_761) >>> 0);
const agent = (row: AgentDirectoryCandidate) => ("stored" in row ? row.stored : row);
const pager = new SortablePager<AgentDirectoryCandidate, "updated_at">({
  validKeys: ["updated_at"],
  defaultSort: [{ key: "updated_at", direction: "desc" }],
  label: "history",
  getId: (row) => agent(row).id,
  getSortValue: (row) => rank(Number(agent(row).id)),
});
const sort = pager.normalizeSort(undefined);
const expected: AgentDirectoryCandidate[] = [];
const providers = new Set(["codex"]);
const timestamp = "2026-01-01T00:00:00.000Z";
let projections = 0;
class StoredSearchRow {
  private projected?: AgentSnapshotPayload;

  constructor(readonly stored: StoredAgentRecord) {}

  snapshot(): AgentSnapshotPayload {
    if (!this.projected) {
      projections++;
      this.projected = buildStoredAgentPayload(
        this.stored,
        providers,
        (_provider, own) => own ?? {},
      );
    }
    return this.projected;
  }
}

let best: AgentDirectoryCandidate[] = [];
let wallMs = 0;
for (let offset = 0; offset < count; offset += batchSize) {
  const size = Math.min(batchSize, count - offset);
  const rows = Array.from({ length: size }, (_, index): AgentDirectoryCandidate => {
    const id = String(offset + index);
    if (storedTail) {
      return new StoredSearchRow({
        id,
        provider: "codex",
        cwd: "/billing",
        workspaceId: "billing",
        createdAt: timestamp,
        updatedAt: timestamp,
        lastStatus: "idle",
        labels: {},
        title: index < size - 500 ? "Invoice" : null,
      });
    }
    return {
      id,
      workspaceId: "billing",
      title: (offset + index) % matchEvery === 0 ? "Invoice" : null,
    } as AgentSnapshotPayload;
  });
  const options = {
    getPlacement: cacheAgentPagePlacements(async () => placement),
    limit,
    search: "stripe invoice",
  };
  const start = performance.now();
  const result = baseline
    ? await collectAgentDirectoryPage({ ...options, candidates: pager.sorted(rows, sort) })
    : await collectSearch({ ...options, candidates: rows, pager, sort });
  wallMs += performance.now() - start;
  best = pager.take(best.concat(result.map(({ agent: snapshot }) => snapshot)), sort, limit);
  if (!storedTail && matchEvery > 1) {
    for (const row of rows) if (agent(row).title) expected.push(row);
  }
}
if (storedTail) {
  const lastBatch = ((count - 1) % batchSize) + 1;
  const matchingInLast = Math.max(0, lastBatch - 500);
  const completedBatches = Math.floor((count - 1) / batchSize);
  const expectedCount = Math.min(limit, matchingInLast + completedBatches * (batchSize - 500));
  const expectedIds = Array.from({ length: expectedCount }, (_, index) => {
    if (index < matchingInLast) return String(count - 501 - index);
    return String(count - lastBatch - 501 - (index - matchingInLast));
  });
  assert.deepEqual(
    best.map((row) => agent(row).id),
    expectedIds,
  );
  if (!previousModule && !baseline)
    assert(projections <= Math.ceil(count / batchSize) * (limit + 1));
} else if (matchEvery > 1) {
  assert.deepEqual(
    best.map((row) => agent(row).id),
    pager.take(expected, sort, limit).map((row) => agent(row).id),
  );
} else {
  assert.equal(best.length, Math.min(count, limit));
}
console.log({ count, baseline, storedTail, projections, wallMs });
