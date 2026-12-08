import assert from "node:assert/strict";

const counts = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [256, 2_048, 8_192];
for (const count of counts) {
  assert(Number.isSafeInteger(count) && count > 0);
  const batch = new Map(Array.from({ length: count }, (_, index) => [String(index), index]));

  function median(run: () => Map<string, number>) {
    const timings: number[] = [];
    for (let iteration = 0; iteration < 7; iteration++) {
      const start = performance.now();
      const result = run();
      if (iteration >= 2) timings.push(performance.now() - start);
      assert.equal(result.size, count);
      assert.equal(result.get(String(count - 1)), count - 1);
    }
    return timings.sort((left, right) => left - right)[2];
  }

  const beforeMs = median(() => {
    let presentations = new Map<string, number>();
    for (const [key, value] of batch) {
      presentations = new Map(presentations);
      presentations.set(key, value);
    }
    return presentations;
  });

  const afterMs = median(() => {
    const current = new Map<string, number>();
    let next = current;
    for (const [key, value] of batch) {
      if (current.get(key) === value) continue;
      if (next === current) next = new Map(current);
      next.set(key, value);
    }
    return next;
  });

  console.log(JSON.stringify({ count, beforeMs, afterMs }));
}
