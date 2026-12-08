import assert from "node:assert/strict";
import { selectHostProfiles } from "../paseo/packages/app/src/types/host-connection.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const logical = process.argv.includes("--logical");
assert(Number.isSafeInteger(count) && count >= 5);
const ids = new Set(Array.from({ length: 5 }, (_, index) => String(count - 5 + index)));
let reads = 0;
const registry = logical
  ? []
  : Array.from({ length: count }, (_, index) => ({ serverId: String(index) }));
const byId = logical
  ? {
      get(serverId: string) {
        reads++;
        return { serverId };
      },
    }
  : new Map(registry.map((host) => [host.serverId, host]));

for (const indexed of logical ? [true] : [false, true, true, false]) {
  const started = performance.now();
  const selected = indexed
    ? selectHostProfiles(byId, ids)
    : registry.filter((host) => ids.has(host.serverId));
  const elapsedMs = performance.now() - started;
  assert.deepEqual(
    selected.map((host) => host.serverId),
    [...ids],
  );
  if (logical) assert.equal(reads, 5);
  console.log(
    JSON.stringify({
      count,
      indexed,
      logical,
      elapsedMs,
      reads: logical ? reads : indexed ? 5 : count,
    }),
  );
}
