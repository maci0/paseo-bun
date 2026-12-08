import assert from "node:assert/strict";

const count = Number(process.argv[2] ?? 512);
const samples = Number(process.argv[3] ?? 25);
assert(Number.isSafeInteger(count) && count > 0);
assert(Number.isSafeInteger(samples) && samples > 0);

const measurements = Array.from({ length: count }, (_, index) => {
  const key = String(index);
  return [key, { label: key, width: (index % 32) + 20 }] as const;
});

for (const batched of [false, true]) {
  const timings = [];
  for (let sample = 0; sample < samples; sample++) {
    let widths = new Map<string, (typeof measurements)[number][1]>();
    const start = performance.now();
    if (batched) {
      const pending = new Map(measurements);
      const next = new Map(widths);
      for (const [key, measurement] of pending) next.set(key, measurement);
      widths = next;
    } else {
      for (const [key, measurement] of measurements) {
        const next = new Map(widths);
        next.set(key, measurement);
        widths = next;
      }
    }
    timings.push(performance.now() - start);
    assert.equal(widths.size, count);
    assert.equal(widths.get(String(count - 1)), measurements.at(-1)?.[1]);
  }
  timings.sort((left, right) => left - right);
  console.log(JSON.stringify({ count, batched, medianMs: timings[Math.floor(samples / 2)] }));
}
