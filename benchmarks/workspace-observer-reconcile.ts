import assert from "node:assert/strict";
import pino from "../paseo/node_modules/pino/pino.js";
import type { WorkspaceDescriptorPayload } from "../paseo/packages/server/src/server/messages.ts";
import { createWorkspaceGitObserverService } from "../paseo/packages/server/src/server/session/workspace-git-observer/workspace-git-observer-service.ts";

const count = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(count) && count > 256);
function* candidates() {
  for (let index = 0; index < count; index++) {
    yield {
      id: `workspace-${index}`,
      workspaceDirectory: "/benchmark/repo",
      workspaceKind: "local_checkout",
    } as WorkspaceDescriptorPayload;
  }
}

const batchedOnly = process.argv.includes("--batched-only");
for (const batched of batchedOnly ? [true] : [false, true, true, false]) {
  const service = createWorkspaceGitObserverService({
    workspaceGitService: { registerWorkspace: () => ({ unsubscribe() {} }) },
    emitWorkspaceUpdateForCwd: async () => {},
    emitStatusUpdate: () => {},
    configObserver: {
      async subscribe(input) {
        return { initial: { ...input, status: "missing" }, unsubscribe() {} };
      },
    },
    logger: pino({ level: "silent" }),
  });
  const start = performance.now();
  let lastTick = start;
  let maxGapMs = 0;
  let ticks = 0;
  const mark = () => {
    const now = performance.now();
    maxGapMs = Math.max(maxGapMs, now - lastTick);
    lastTick = now;
    ticks++;
  };
  const heartbeat = setInterval(mark, 10);
  try {
    if (batched) {
      await service.reconcileObservers(candidates());
    } else {
      const retained = new Map<string, WorkspaceDescriptorPayload>();
      for (const candidate of candidates()) retained.set(candidate.id, candidate);
      service.syncObservers(retained.values());
    }
    const elapsedMs = performance.now() - start;
    mark();
    assert.equal(service.getMetrics().workspaceRecordCount, count);
    assert.equal(service.getMetrics().subscriptionCount, 1);
    console.log(JSON.stringify({ count, batched, elapsedMs, maxGapMs, ticks }));
  } finally {
    clearInterval(heartbeat);
    service.dispose();
  }
}
