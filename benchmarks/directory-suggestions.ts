import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { opendir, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { searchDirectoryEntries } from "../paseo/packages/server/src/utils/directory-suggestions.ts";

const count = Number(process.argv[2] ?? 20_000);
assert(Number.isSafeInteger(count) && count > 5_000);
const baselinePath = process.argv[3];
const baseline = baselinePath
  ? ((await import(baselinePath)).searchDirectoryEntries as typeof searchDirectoryEntries)
  : null;
const browse = process.argv.includes("--browse");
const workspace = process.argv.includes("--workspace");
const repetitions = browse ? 3 : 5;
const root = mkdtempSync(join(tmpdir(), "paseo-directory-suggestions-"));
try {
  for (let index = 0; index < count; index++) {
    writeFileSync(join(root, `a-${String(index).padStart(8, "0")}-project-search-output`), "");
  }
  writeFileSync(join(root, "pso"), "");
  const options = {
    root,
    query: browse ? "." : "pso",
    pathFormat: "relative",
    includeFiles: true,
    includeDirectories: false,
    confidentResultScanThreshold: workspace ? undefined : 5_000,
    maxEntriesScanned: workspace ? undefined : count + 1,
    respectGitIgnore: workspace,
    pathQueryPolicy: workspace ? "slashes" : undefined,
    limit: 30,
  } as const;
  const expected = await (baseline ?? searchDirectoryEntries)(options);
  assert.equal(expected.length, options.limit);
  assert.deepEqual(expected[0], {
    path: browse || (workspace && count >= 20_000) ? "a-00000000-project-search-output" : "pso",
    kind: "file",
  });
  const before: number[] = [];
  const after: number[] = [];
  for (let index = 0; index < repetitions; index++) {
    if (baseline && index % 2 === 0) before.push(await measure(baseline));
    after.push(await measure(searchDirectoryEntries));
    if (baseline && index % 2 !== 0) before.push(await measure(baseline));
  }
  console.log(
    JSON.stringify({
      count,
      browse,
      workspace,
      beforeMedianMs: before.sort((left, right) => left - right)[Math.floor(repetitions / 2)],
      afterMedianMs: after.sort((left, right) => left - right)[Math.floor(repetitions / 2)],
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
  const paths: string[] = [];
  for await (const entry of await opendir(root, { bufferSize: 128 })) {
    paths.push(join(root, entry.name));
    if (paths.length === 128) {
      await Promise.all(paths.map((file) => unlink(file)));
      paths.length = 0;
    }
  }
  await Promise.all(paths.map((file) => unlink(file)));
  await rmdir(root);
}
