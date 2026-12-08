import assert from "node:assert/strict";
import { collectAgentDirectoryBatches } from "../paseo/packages/server/src/server/agent/directory-page.ts";
import type {
  AgentSnapshotPayload,
  ProjectPlacementPayload,
} from "../paseo/packages/server/src/server/messages.ts";
import { SortablePager } from "../paseo/packages/server/src/server/pagination/sortable-pager.ts";

const count = Number(process.argv[2] ?? 100_000_000);
const baselinePath = process.argv[3];
const batchSize = Number(process.argv[4] ?? 2048);
const placementCount = Number(process.argv[5] ?? 256);
assert(Number.isSafeInteger(placementCount) && placementCount > 0);
assert(Number.isSafeInteger(batchSize) && batchSize >= placementCount);
assert(Number.isSafeInteger(count) && count > 0);

const placements = Array.from(
  { length: placementCount },
  (_, index) =>
    ({
      workspaceName: "Stripe",
      projectName: "Payments",
      checkout: { currentBranch: "main" },
      projectKey: String(index),
    }) as ProjectPlacementPayload,
);
const rows = Array.from(
  { length: batchSize },
  (_, index) =>
    ({
      id: String(index),
      workspaceId: String(index % placementCount),
      title: "Lint cleanup",
    }) as AgentSnapshotPayload,
);
const match = { ...rows[0]!, id: "needle", title: "Retry invoice" };
const finalRows = [match, ...rows.slice(1)];
const pager = new SortablePager<AgentSnapshotPayload, "updated_at">({
  label: "history",
  validKeys: ["updated_at"],
  defaultSort: [{ key: "updated_at", direction: "desc" }],
  getId: (record) => record.id,
  getSortValue: () => 0,
});
const sort = pager.normalizeSort(undefined);

async function measure(collect: typeof collectAgentDirectoryBatches, count: number) {
  async function* batches() {
    const finalSize = ((count - 1) % batchSize) + 1;
    for (let offset = 0; offset < count - finalSize; offset += batchSize) yield rows;
    yield finalSize === batchSize ? finalRows : finalRows.slice(0, finalSize);
  }
  const start = performance.now();
  const results = await collect({
    batches: batches(),
    pager,
    sort,
    getPlacement: (id) => placements[Number(id)] ?? null,
    limit: 200,
    search: "stripe invoice",
  });
  const elapsed = performance.now() - start;
  assert.deepEqual(results, [{ agent: match, project: placements[0] }]);
  return elapsed;
}

const before: typeof collectAgentDirectoryBatches | undefined = baselinePath
  ? (await import(baselinePath)).collectAgentDirectoryBatches
  : undefined;
if (before) await measure(before, batchSize * 32);
await measure(collectAgentDirectoryBatches, batchSize * 32);
console.log(
  JSON.stringify({
    candidates: count,
    batchSize,
    placements: placementCount,
    beforeMs: before && (await measure(before, count)),
    afterMs: await measure(collectAgentDirectoryBatches, count),
  }),
);
