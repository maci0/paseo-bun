import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import {
  WorkspaceLabelSequence,
  type WorkspaceLabelCursor,
  type WorkspaceLabelSync,
} from "../paseo/packages/server/src/server/workspace-labels/internal/sequence";
import type { WorkspaceLabelDefinition } from "../paseo/packages/protocol/src/workspace-labels";

const [baselinePath, countArg = "100000", requestsArg = "1000"] = process.argv.slice(2);
const count = Number(countArg);
const requests = Number(requestsArg);
assert(baselinePath, "Pass the baseline sequence.ts");
assert([count, requests].every((value) => Number.isSafeInteger(value) && value > 0));

const { WorkspaceLabelSequence: Baseline } = (await import(pathToFileURL(baselinePath).href)) as {
  WorkspaceLabelSequence: new () => {
    publish: WorkspaceLabelSequence["publish"];
    synchronize: (
      catalog: WorkspaceLabelDefinition[],
      cursor?: WorkspaceLabelCursor,
    ) => WorkspaceLabelSync;
  };
};
const labels = Array.from(
  { length: count },
  (_, index): WorkspaceLabelDefinition => ({ name: `Label ${index}`, color: "red" }),
);
const change = { kind: "upsert", label: { name: "New label", color: "red" } } as const;

for (const version of ["baseline", "candidate"] as const) {
  let copied = 0;
  async function readSnapshot() {
    copied += labels.length;
    return labels.map((label) => ({ ...label }));
  }
  const baseline = new Baseline();
  const candidate = new WorkspaceLabelSequence();
  const sync =
    version === "baseline"
      ? async (cursor?: WorkspaceLabelCursor) => baseline.synchronize(await readSnapshot(), cursor)
      : (cursor?: WorkspaceLabelCursor) => candidate.synchronize(readSnapshot, cursor);
  const initial = await sync();
  assert.equal(initial.labels.length, count);
  const cursor = { generation: initial.sync.generation, afterSeq: initial.sync.headSeq };
  baseline.publish(change);
  candidate.publish(change);
  copied = 0;
  const started = performance.now();
  for (let index = 0; index < requests; index++) {
    const delta = await sync(cursor);
    assert.equal(delta.sync.mode, "changes");
    assert.equal(delta.labels[0], change.label);
    assert.equal(delta.labels.length, 1);
  }
  const elapsedMs = performance.now() - started;
  assert.equal(copied, version === "baseline" ? count * requests : 0);
  console.log(JSON.stringify({ version, count, requests, copied, elapsedMs }));
}
