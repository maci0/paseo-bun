import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { HostWorkspaceLabelReplica } from "../paseo/packages/app/src/workspace-labels/internal/host-replica";
import type { WorkspaceLabelDefinition } from "../paseo/packages/protocol/src/workspace-labels";

const [baselinePath, countArg = "100000", requestsArg = "500", samplesArg = "5"] =
  process.argv.slice(2);
const count = Number(countArg);
const requests = Number(requestsArg);
const samples = Number(samplesArg);
assert(baselinePath, "Pass the baseline host-replica.ts");
assert([count, requests, samples].every((value) => Number.isSafeInteger(value) && value > 0));

type ListPayload = Parameters<HostWorkspaceLabelReplica["applyList"]>[0];
const { HostWorkspaceLabelReplica: Baseline } = (await import(
  pathToFileURL(baselinePath).href
)) as {
  HostWorkspaceLabelReplica: new () => {
    applyList: HostWorkspaceLabelReplica["applyList"];
    snapshot: () => {
      labels: readonly WorkspaceLabelDefinition[];
      cursor?: ReturnType<HostWorkspaceLabelReplica["readCursor"]>;
    };
  };
};
const metadata = { generation: "generation", headSeq: 0, removals: [] };
const full: ListPayload = {
  requestId: "snapshot",
  labels: Array.from({ length: count }, (_, i) => ({ name: `Label ${i}`, color: "red" })),
  sync: { ...metadata, mode: "snapshot" },
};
const delta: ListPayload = {
  requestId: "catchup",
  labels: [],
  sync: { ...metadata, mode: "changes" },
};

const baseline = new Baseline();
const candidate = new HostWorkspaceLabelReplica();
baseline.applyList(full);
candidate.applyList(full);

for (let sample = 0; sample < samples; sample++) {
  const order = sample % 2 === 0 ? ["baseline", "candidate"] : ["candidate", "baseline"];
  for (const version of order) {
    const previous = version === "baseline" ? baseline.snapshot().labels : candidate.readLabels();
    const started = performance.now();
    let copies = 0;
    for (let i = 0; i < requests; i++) {
      const cursor = version === "baseline" ? baseline.snapshot().cursor : candidate.readCursor();
      assert.equal(cursor?.afterSeq, 0);
      const replica = version === "baseline" ? baseline : candidate;
      replica.applyList(delta);
      const labels = version === "baseline" ? baseline.snapshot().labels : candidate.readLabels();
      assert.equal(labels.length, count);
      copies += Number(labels !== previous);
    }
    assert.equal(copies, version === "baseline" ? requests : 0);
    console.log(
      JSON.stringify({ version, count, requests, sample, elapsedMs: performance.now() - started }),
    );
  }
}
