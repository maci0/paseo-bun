import assert from "node:assert/strict";
import { isSameOrDescendantPath } from "../paseo/packages/server/src/server/path-utils.ts";
import { SessionDelivery } from "../paseo/packages/server/src/server/session/owned-subscriptions/index.ts";
import type {
  TerminalManager,
  TerminalsChangedListener,
} from "../paseo/packages/server/src/terminal/terminal-manager.ts";
import {
  TerminalSessionController,
  type TerminalSessionControllerOptions,
} from "../paseo/packages/server/src/terminal/terminal-session-controller.ts";

const count = Number(process.argv[2] ?? 2_000);
assert(Number.isSafeInteger(count) && count > 0);
const broadcast = process.argv[3] === "--broadcast";
const cwd = "/workspace/shared";
let listener: TerminalsChangedListener | undefined;
let reads = 0;
const manager = {
  getTerminals: async () => {
    reads++;
    return [];
  },
  subscribeTerminalsChanged: (subscribe: TerminalsChangedListener) => {
    listener = subscribe;
    return () => {
      listener = undefined;
    };
  },
} as TerminalManager;
const source = {};
let markDelivered: (() => void) | undefined;
let delivered = 0;
const expected = broadcast ? count : 1;
const emit = () => {
  if (++delivered === expected) markDelivered?.();
};
const delivery = new SessionDelivery(emit, () => {});
delivery.attach(source, true);
const controller = new TerminalSessionController({
  terminalManager: manager,
  isPathWithinRoot: isSameOrDescendantPath,
  sessionLogger: { warn() {}, error() {} } as TerminalSessionControllerOptions["sessionLogger"],
  hasBinaryChannel: () => true,
  emit,
});
for (let workspace = 0; workspace < count; workspace++) {
  const request = {
    type: "subscribe_terminals_request" as const,
    cwd,
    workspaceId: String(workspace),
    requestId: String(workspace),
  };
  await delivery.request(source, request, async () => {
    await controller.dispatch(request, delivery);
  });
}
assert.equal(controller.getMetrics().directorySubscriptionCount, count);
assert(listener);
const samples = [];
for (let sample = 0; sample < 6; sample++) {
  reads = delivered = 0;
  const received = new Promise<void>((resolve) => {
    markDelivered = resolve;
  });
  const start = performance.now();
  listener({ cwd, ...(broadcast ? {} : { workspaceId: "0" }), terminals: [] });
  await received;
  if (sample > 0) samples.push(performance.now() - start);
  assert.equal(reads, expected);
}
samples.sort((left, right) => left - right);
console.log({ count, directoryReads: reads, medianMs: samples[2] });
controller.dispose();
