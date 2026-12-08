import assert from "node:assert/strict";
import type { ProviderSubagentDescriptorPayload } from "@getpaseo/protocol/messages";
import {
  getProviderSubagentDescriptor,
  updateProviderDescriptor,
  ProviderDescriptors,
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
if (process.argv.includes("--many-parents")) {
  const selectedBucket = new Map([[selected, descriptor]]);
  let directory = new ProviderDescriptors().withBucket(prefix, selectedBucket);
  const baseline = new Map<string, ReadonlyMap<string, ProviderSubagentDescriptorPayload>>([
    [prefix, selectedBucket],
  ]);
  for (let index = 1; index < count; index++) {
    const parent = `host\0parent-${index}\0`;
    baseline.set(parent, selectedBucket);
    directory = directory.withBucket(parent, selectedBucket);
  }
  const nextBucket = new Map([[selected, updated]]);
  for (let iteration = 0; iteration < 10; iteration++) {
    for (const indexed of [iteration % 2 === 0, iteration % 2 !== 0]) {
      const start = performance.now();
      const next = indexed
        ? updateProviderDescriptor(directory, prefix, selected, updated)
        : new Map(baseline).set(prefix, nextBucket);
      const elapsedMs = performance.now() - start;
      assert.equal(next.get(prefix)?.get(selected), updated);
      assert.equal(directory.get(prefix), selectedBucket);
      assert.equal(next.get(`host\0parent-${count - 1}\0`), selectedBucket);
      console.log(JSON.stringify({ count, indexed, elapsedMs }));
    }
  }
  process.exit(0);
}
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
const selectedBucket = new Map([[selected, descriptor]]);
const grouped = new ProviderDescriptors()
  .withBucket(otherPrefix, unrelated)
  .withBucket(prefix, selectedBucket);
const flat = logical ? undefined : new Map(unrelated).set(selected, descriptor);
for (const indexed of logical
  ? [true]
  : [false, true, true, false, false, true, true, false, false, true]) {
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
