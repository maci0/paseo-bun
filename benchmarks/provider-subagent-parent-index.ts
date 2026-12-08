import assert from "node:assert/strict";
import type { ProviderSubagentDescriptorPayload } from "@getpaseo/protocol/messages";
import {
  getProviderSubagentDescriptor,
  updateProviderDescriptor,
} from "../paseo/packages/app/src/subagents/provider-index.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const update = process.argv.includes("--update");
const logical = process.argv.includes("--logical");
assert(Number.isSafeInteger(count) && count > 1);
const descriptor = { status: "running" } as ProviderSubagentDescriptorPayload;
const updated = { ...descriptor, status: "completed" } as const;
const prefix = "host\0selected\0";
const otherPrefix = "host\0other\0";
const selected = `${prefix}child`;
class LogicalBucket extends Map<string, ProviderSubagentDescriptorPayload> {
  override get size() {
    return count - 1;
  }
  override [Symbol.iterator](): MapIterator<[string, ProviderSubagentDescriptorPayload]> {
    throw new Error("An unrelated parent was enumerated");
  }
}
const unrelated = logical
  ? new LogicalBucket()
  : new Map<string, ProviderSubagentDescriptorPayload>();
if (!logical) {
  for (let index = 0; index < count - 1; index++)
    unrelated.set(`${otherPrefix}${index}`, descriptor);
}
const grouped = new Map([
  [otherPrefix, unrelated],
  [prefix, new Map([[selected, descriptor]])],
]);
const flat = logical ? undefined : new Map(unrelated).set(selected, descriptor);
for (const indexed of logical ? [true] : [false, true, true, false, false, true, true, false, false, true]) {
  const start = performance.now();
  if (update) {
    if (indexed) {
      const next = updateProviderDescriptor(grouped, prefix, selected, updated);
      const elapsedMs = performance.now() - start;
      assert.equal(getProviderSubagentDescriptor(next, selected), updated);
      assert.equal(getProviderSubagentDescriptor(grouped, selected), descriptor);
      assert.equal(next.get(otherPrefix), unrelated);
      console.log(JSON.stringify({ count, indexed, logical, update, elapsedMs }));
    } else {
      const next = new Map(flat).set(selected, updated);
      const elapsedMs = performance.now() - start;
      assert.equal(next.get(selected), updated);
      console.log(JSON.stringify({ count, indexed, logical, update, elapsedMs }));
    }
  } else {
    const keys = indexed
      ? Array.from(grouped.get(prefix)!.keys())
      : Array.from(flat!.keys()).filter((key) => key.startsWith(prefix));
    const elapsedMs = performance.now() - start;
    assert.deepEqual(keys, [selected]);
    console.log(JSON.stringify({ count, indexed, logical, update, elapsedMs }));
  }
}
