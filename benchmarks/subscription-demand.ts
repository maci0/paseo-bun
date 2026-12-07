import assert from "node:assert/strict";
import { SessionDelivery } from "../paseo/packages/server/src/server/session/owned-subscriptions/index.ts";

const count = Number(process.argv[2] ?? 10_000);
const checks = Number(process.argv[3] ?? 20_000);
assert(Number.isSafeInteger(count) && count > 0);
assert(Number.isSafeInteger(checks) && checks > 0 && checks % 2 === 0);
const baseline = process.argv[4];
const listIds = process.argv[5] === "--ids";
const Delivery = baseline
  ? ((await import(baseline)).SessionDelivery as typeof SessionDelivery)
  : SessionDelivery;
const delivery = new Delivery(() => {});
const source = {};
delivery.attach(source, true);
await delivery.request(source, { type: "ping", requestId: "register" }, async () => {
  for (let index = 1; index < count; index++) {
    delivery.begin("terminal", undefined, () => {});
  }
  delivery.begin("workspaces", undefined, () => {});
});
const start = performance.now();
let matches = 0;
for (let check = 0; check < checks; check++) {
  const family = check % 2 === 0 ? "workspaces" : "agents";
  if (
    listIds ? delivery.subscriptionIds(source, family).length === 1 : delivery.hasDemand(family)
  ) {
    matches++;
  }
}
const wallMs = performance.now() - start;
assert.equal(matches, checks / 2);
await delivery.close();
assert.equal(delivery.hasDemand("workspaces"), false);
console.log({ count, checks, wallMs });
