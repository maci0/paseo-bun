import assert from "node:assert/strict";
import type { ProviderSubagentDescriptorPayload } from "@getpaseo/protocol/messages";
import {
  inheritProviderSubagentIndex,
  providerSubagentKeysForParent,
} from "../paseo/packages/app/src/subagents/provider-index.ts";

const count = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(count) && count > 1);
const map = new Map<string, ProviderSubagentDescriptorPayload>();
const descriptor = {} as ProviderSubagentDescriptorPayload;
const prefix = "host\0selected\0";
for (let index = 0; index < count - 1; index++) map.set(`host\0other\0${index}`, descriptor);
const selected = `${prefix}child`;
map.set(selected, descriptor);
const indexStarted = performance.now();
assert.deepEqual(providerSubagentKeysForParent(map, prefix), [selected]);
const buildMs = performance.now() - indexStarted;
for (const indexed of [false, true, true, false]) {
  const started = performance.now();
  let result: readonly string[] = [];
  if (indexed) result = providerSubagentKeysForParent(map, prefix);
  else {
    const keys: string[] = [];
    for (const key of map.keys()) if (key.startsWith(prefix)) keys.push(key);
    result = keys;
  }
  const elapsedMs = performance.now() - started;
  assert.deepEqual(result, [selected]);
  console.log(JSON.stringify({ count, indexed, elapsedMs, buildMs }));
}
const replacement = new Map(map);
inheritProviderSubagentIndex(map, replacement);
replacement.keys = () => {
  throw new Error("A status-only replacement rebuilt parent membership");
};
assert.deepEqual(providerSubagentKeysForParent(replacement, prefix), [selected]);
