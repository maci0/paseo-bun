import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { searchDirectoryEntries } from "../paseo/packages/server/src/utils/directory-suggestions.ts";

const count = Number(process.argv[2] ?? 20_000);
assert(Number.isSafeInteger(count) && count > 5_000);
const baselinePath = process.argv[3];
const baseline = baselinePath
  ? ((await import(baselinePath)).searchDirectoryEntries as typeof searchDirectoryEntries)
  : null;
const root = mkdtempSync(join(tmpdir(), "paseo-directory-suggestions-"));
try {
  for (let index = 0; index < count; index++) {
    writeFileSync(join(root, `a-${String(index).padStart(8, "0")}-project-search-output`), "");
  }
  writeFileSync(join(root, "pso"), "");
  const options = {
    root,
    query: "pso",
    pathFormat: "relative",
    includeFiles: true,
    includeDirectories: false,
    confidentResultScanThreshold: 5_000,
    maxEntriesScanned: count + 1,
    limit: 30,
  } as const;
  const expected = await (baseline ?? searchDirectoryEntries)(options);
  assert.equal(expected.length, options.limit);
  assert.deepEqual(expected[0], { path: "pso", kind: "file" });
  const before: number[] = [];
  const after: number[] = [];
  for (let index = 0; index < 5; index++) {
    if (baseline) before.push(await measure(baseline));
    after.push(await measure(searchDirectoryEntries));
  }
  console.log(
    JSON.stringify({
      count,
      beforeMedianMs: before.sort((left, right) => left - right)[2],
      afterMedianMs: after.sort((left, right) => left - right)[2],
    }),
  );

  async function measure(search: typeof searchDirectoryEntries) {
    const start = performance.now();
    const entries = await search(options);
    const elapsed = performance.now() - start;
    assert.deepEqual(entries, expected);
    return elapsed;
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
