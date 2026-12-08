import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

if (process.argv[2] === "--measure") {
  const [, , , modulePath, root, directoryCount, searchCount] = process.argv;
  const { searchDirectoryEntries } = await import(modulePath!);
  Bun.gc(true);
  const before = process.memoryUsage().heapUsed;
  const started = performance.now();
  for (let index = 0; index < Number(directoryCount); index++) {
    const options = {
      root: join(root!, String(index)),
      query: "entry",
      pathFormat: "relative",
      includeFiles: true,
      includeDirectories: false,
      maxEntriesScanned: 1,
      limit: 1,
    } as const;
    const results = await Promise.all(
      Array.from({ length: Number(searchCount) }, () => searchDirectoryEntries(options)),
    );
    for (const result of results) {
      assert.deepEqual(result, [{ path: "entry-00000000", kind: "file" }]);
    }
  }
  const elapsedMs = performance.now() - started;
  Bun.gc(true);
  console.log(
    JSON.stringify({
      elapsedMs,
      peakRssKiB: process.resourceUsage().maxRSS,
      retainedHeapBytes: process.memoryUsage().heapUsed - before,
    }),
  );
} else {
  const directoryCount = Number(process.argv[2] ?? 12);
  const filesPerDirectory = Number(process.argv[3] ?? 25_000);
  const baseline = process.argv[4];
  const searchCount = Number(process.argv[5] ?? 1);
  assert(Number.isSafeInteger(directoryCount) && directoryCount > 0);
  assert(Number.isSafeInteger(filesPerDirectory) && filesPerDirectory > 0);
  assert(Number.isSafeInteger(searchCount) && searchCount > 0);
  const root = await mkdtemp(join(tmpdir(), "paseo-directory-cache-"));
  try {
    for (let index = 0; index < directoryCount; index++) {
      const directory = join(root, String(index));
      await mkdir(directory);
      for (let start = 0; start < filesPerDirectory; start += 128) {
        const size = Math.min(128, filesPerDirectory - start);
        await Promise.all(
          Array.from({ length: size }, (_, offset) =>
            writeFile(join(directory, `entry-${String(start + offset).padStart(8, "0")}`), ""),
          ),
        );
      }
    }
    const candidate = fileURLToPath(
      new URL("../paseo/packages/server/src/utils/directory-suggestions.ts", import.meta.url),
    );
    const variants = baseline ? [resolve(baseline), candidate] : [candidate];
    for (const modulePath of variants) {
      const child = Bun.spawnSync([
        process.execPath,
        import.meta.path,
        "--measure",
        modulePath,
        root,
        String(directoryCount),
        String(searchCount),
      ]);
      assert.equal(child.exitCode, 0, child.stderr.toString());
      console.log(
        JSON.stringify({
          variant: modulePath === candidate ? "candidate" : "baseline",
          directoryCount,
          filesPerDirectory,
          searchCount,
          ...JSON.parse(child.stdout.toString()),
        }),
      );
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
