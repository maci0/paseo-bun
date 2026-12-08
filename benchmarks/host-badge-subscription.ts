import assert from "node:assert/strict";
import { readHostBadgeMachineKinds } from "../paseo/packages/app/src/hosts/appearance.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const disabledOnly = process.argv.includes("--disabled-only");
assert(Number.isSafeInteger(count) && count >= 5);
let reads = 0;
const hosts = {
  *[Symbol.iterator]() {
    for (let index = 0; index < count; index++) {
      reads++;
      yield { serverId: `host-${index}` };
    }
  },
};
const sessions = Object.create(null);
const selected = Array.from({ length: 5 }, (_, index) => ({ serverId: `host-${index}` }));
const variants = disabledOnly ? ["disabled"] : ["all", "visible", "disabled", "all"];
for (const variant of variants) {
  reads = 0;
  const started = performance.now();
  const kinds = readHostBadgeMachineKinds(
    variant === "visible" ? selected : hosts,
    sessions,
    variant !== "disabled",
  );
  const elapsedMs = performance.now() - started;
  const expected = variant === "all" ? count : variant === "visible" ? 5 : 0;
  assert.equal(Object.keys(kinds).length, expected);
  assert.equal(reads, variant === "all" ? count : 0);
  console.log(
    JSON.stringify({ count, variant, elapsedMs, fullRegistryReads: reads, kinds: expected }),
  );
}
