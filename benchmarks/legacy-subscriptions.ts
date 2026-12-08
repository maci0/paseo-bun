import assert from "node:assert/strict";
import { SessionDelivery } from "../paseo/packages/server/src/server/session/owned-subscriptions/index.ts";

const count = Number(process.argv[2] ?? 20_000);
assert(Number.isSafeInteger(count) && count > 0);
const baseline = process.argv[3];
const byAlias = process.argv[4] === "--alias";
const Delivery = baseline
  ? ((await import(baseline)).SessionDelivery as typeof SessionDelivery)
  : SessionDelivery;
const delivery = new Delivery(() => {});
const source = {};
delivery.attach(source, false);
let released = 0;
const start = performance.now();
await delivery.request(source, { type: "ping" }, async () => {
  for (let index = 0; index < count; index++) {
    delivery.begin(
      "terminal",
      byAlias ? String(index) : undefined,
      () => {
        released++;
      },
      String(index),
    );
  }
});
const registered = performance.now();
await delivery.request(source, { type: "ping" }, async () => {
  for (let index = count - 1; index >= 0; index--) {
    if (byAlias) await delivery.release(String(index));
    else await delivery.releaseLegacySlot(String(index));
  }
});
const releasedAt = performance.now();
assert.equal(released, count);
await delivery.close();
assert.equal(released, count);
console.log({ count, registerMs: registered - start, releaseMs: releasedAt - registered });
