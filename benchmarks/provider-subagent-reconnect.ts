import assert from "node:assert/strict";

const count = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(count) && count > 1);
const selected = new Set(["visible-parent"]);
const other = new Set<string>();
const hosts = new Map([
  ["selected", selected],
  ["other", other],
]);
const flat = new Set(["selected\0visible-parent\0"]);
for (let index = 0; index < count - 1; index++) {
  const parent = String(index);
  other.add(parent);
  flat.add(`other\0${parent}\0`);
}

for (let iteration = 0; iteration < 10; iteration++) {
  for (const indexed of [iteration % 2 === 0, iteration % 2 !== 0]) {
    const start = performance.now();
    const result = indexed
      ? hosts.get("selected")!.values().next().value
      : [...flat]
          .filter((key) => key.startsWith("selected\0"))
          .map((key) => key.slice("selected\0".length, -1))[0];
    const elapsedMs = performance.now() - start;
    assert.equal(result, "visible-parent");
    console.log(JSON.stringify({ count, indexed, elapsedMs }));
  }
}
