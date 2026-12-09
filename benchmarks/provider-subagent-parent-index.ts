import assert from "node:assert/strict";
import type { ProviderSubagentDescriptorPayload } from "@getpaseo/protocol/messages";
import { ProviderChildIndex } from "../paseo/packages/app/src/subagents/provider-index.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const update = process.argv.includes("--update");
const logical = process.argv.includes("--logical");
assert(Number.isSafeInteger(count) && count > 1);
const descriptor = { status: "running" } as ProviderSubagentDescriptorPayload;
const updated = { ...descriptor, status: "completed" } as const;
const prefix = "host\0selected\0";
const otherPrefix = "host\0other\0";
const selected = `${prefix}child`;
if (process.argv.includes("--dismissed")) {
  const baseline = new Set([selected]);
  let indexed = new ProviderChildIndex<true>().withItem(selected, true);
  const other = (index: number) => `host\0parent-${index}\0child`;
  for (let index = 1; index < count; index++) {
    const key = other(index);
    baseline.add(key);
    indexed = indexed.withItem(key, true);
  }
  for (let iteration = 0; iteration < 10; iteration++) {
    for (const useIndex of [iteration % 2 === 0, iteration % 2 !== 0]) {
      const start = performance.now();
      if (useIndex) {
        const next = indexed.withItem(selected);
        const elapsedMs = performance.now() - start;
        assert.equal(next.getItem(selected), undefined);
        assert.equal(indexed.getItem(selected), true);
        assert.equal(next.getItem(other(count - 1)), true);
        console.log(JSON.stringify({ count, indexed: useIndex, elapsedMs }));
      } else {
        const next = new Set(baseline);
        next.delete(selected);
        const elapsedMs = performance.now() - start;
        assert(!next.has(selected) && baseline.has(selected) && next.has(other(count - 1)));
        console.log(JSON.stringify({ count, indexed: useIndex, elapsedMs }));
      }
    }
  }
  process.exit(0);
}
if (process.argv.includes("--many-parents")) {
  const refresh = process.argv.includes("--refresh");
  const selectedBucket = new Map([[selected, descriptor]]);
  let directory = new ProviderChildIndex<ProviderSubagentDescriptorPayload>().withBucket(
    prefix,
    selectedBucket,
  );
  const baseline = new Map<string, ReadonlyMap<string, ProviderSubagentDescriptorPayload>>([
    [refresh ? selected : prefix, selectedBucket],
  ]);
  for (let index = 1; index < count; index++) {
    const parent = `host\0parent-${index}\0`;
    baseline.set(refresh ? `${parent}child` : parent, selectedBucket);
    directory = directory.withBucket(parent, selectedBucket);
  }
  const nextBucket = new Map([[selected, updated]]);
  for (let iteration = 0; iteration < 10; iteration++) {
    for (const indexed of [iteration % 2 === 0, iteration % 2 !== 0]) {
      const start = performance.now();
      const next = refresh
        ? indexed
          ? directory.withBucket(prefix, new Map())
          : new Map([...baseline].filter(([key]) => !key.startsWith(prefix)))
        : indexed
          ? directory.withItem(selected, updated)
          : new Map(baseline).set(prefix, nextBucket);
      const elapsedMs = performance.now() - start;
      assert.equal(next.get(prefix)?.get(selected), refresh ? undefined : updated);
      assert.equal(directory.get(prefix), selectedBucket);
      const other = `host\0parent-${count - 1}\0`;
      assert.equal(next.get(refresh && !indexed ? `${other}child` : other), selectedBucket);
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
const grouped = new ProviderChildIndex<ProviderSubagentDescriptorPayload>()
  .withBucket(otherPrefix, unrelated)
  .withBucket(prefix, selectedBucket);
const flat = logical ? undefined : new Map(unrelated).set(selected, descriptor);
for (const indexed of logical
  ? [true]
  : [false, true, true, false, false, true, true, false, false, true]) {
  const start = performance.now();
  if (update) {
    if (indexed) {
      const next = grouped.withItem(selected, updated);
      const elapsedMs = performance.now() - start;
      assert.equal(next.getItem(selected), updated);
      assert.equal(grouped.getItem(selected), descriptor);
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
