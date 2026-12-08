import assert from "node:assert/strict";
import { mkdtemp, opendir, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listDirectoryEntries } from "../paseo/packages/server/src/server/file-explorer/service.ts";
import { DaemonStateGuard } from "../paseo/packages/server/src/server/daemon-state-guard.ts";

const count = Number(process.argv[2] ?? 100_000);
assert(Number.isSafeInteger(count) && count > 0);
const baseline = process.env.PASEO_BENCH_DIRECTORY_LISTING_BASELINE;
const compareProbe = process.argv.includes("--compare-probe");
const compareNameOrder = process.argv.includes("--compare-name-order");
const comparePage = process.argv.includes("--compare-page");
assert(!comparePage || count > 200);
const guard = new DaemonStateGuard({ paseoHome: tmpdir(), canAccessDaemonState: () => true });
const compareGuard = process.argv.includes("--compare-guard");
const variants: [string, typeof listDirectoryEntries][] = compareGuard
  ? [
      [
        "post-filter",
        async ({ root }) => {
          const result = await listDirectoryEntries({ root });
          return {
            ...result,
            entries: result.entries.filter(
              (entry) => !guard.reachesDaemonState({ cwd: root, relativePath: entry.path }),
            ),
          };
        },
      ],
      [
        "batched-filter",
        ({ root }) =>
          listDirectoryEntries({
            root,
            includeEntry: (entry) =>
              !guard.reachesDaemonState({ cwd: root, relativePath: entry.path }),
          }),
      ],
    ]
  : baseline
    ? [
        ["baseline", (await import(baseline)).listDirectoryEntries],
        ["candidate", listDirectoryEntries],
      ]
    : [["candidate", listDirectoryEntries]];
if (compareProbe) {
  variants.push(["probe", ({ root }) => listDirectoryEntries({ root, probeOnly: true })]);
}
if (compareNameOrder) {
  variants.splice(
    0,
    variants.length,
    [
      "default-order-then-name",
      async ({ root }) => {
        const directory = await listDirectoryEntries({ root });
        return {
          ...directory,
          entries: directory.entries.toSorted((left, right) => left.name.localeCompare(right.name)),
        };
      },
    ],
    ["requested-name-order", ({ root }) => listDirectoryEntries({ root, sort: { by: "name" } })],
  );
}
if (comparePage) {
  variants.splice(
    0,
    variants.length,
    ["full-name-order", ({ root }) => listDirectoryEntries({ root, sort: { by: "name" } })],
    [
      "first-page",
      ({ root }) =>
        listDirectoryEntries({
          root,
          sort: { by: "name" },
          page: { limit: 200 },
        }),
    ],
  );
}
if (baseline && process.argv.includes("--candidate-first")) variants.reverse();
const root = await mkdtemp(join(tmpdir(), "paseo-list-directory-"));
try {
  for (let start = 0; start < count; start += 128) {
    const length = Math.min(128, count - start);
    await Promise.all(
      Array.from({ length }, (_, index) => writeFile(join(root, `file-${start + index}.txt`), "")),
    );
  }
  let expectedFirstPage: string[] | undefined;
  for (const [variant, list] of variants) {
    if (typeof Bun !== "undefined") Bun.gc(true);
    else globalThis.gc?.();
    const started = performance.now();
    let previous = started;
    let maxCallbackGapMs = 0;
    let maxGapStartedAtMs = 0;
    const sample = () => {
      const now = performance.now();
      if (now - previous > maxCallbackGapMs) {
        maxCallbackGapMs = now - previous;
        maxGapStartedAtMs = previous - started;
      }
      previous = now;
    };
    const timer = setInterval(sample, 1);
    try {
      const result = await list({ root });
      const elapsedMs = performance.now() - started;
      sample();
      assert.equal(result.path, ".");
      const paged = variant === "first-page";
      const expectedCount = paged ? 200 : variant === "probe" ? 0 : count;
      assert.equal(result.entries.length, expectedCount);
      if (paged) {
        assert(result.page?.next);
        assert.deepEqual(
          result.entries.map((entry) => entry.path),
          expectedFirstPage,
        );
      } else if (comparePage) {
        expectedFirstPage = result.entries.slice(0, 200).map((entry) => entry.path);
      }
      if (variant !== "probe" && !paged) {
        assert(result.entries.some((entry) => entry.path === `file-${count - 1}.txt`));
      }
      for (let index = 1; index < result.entries.length; index++) {
        const previousEntry = result.entries[index - 1]!;
        const current = result.entries[index]!;
        assert(
          compareNameOrder || comparePage
            ? previousEntry.name.localeCompare(current.name) <= 0
            : previousEntry.modifiedAt > current.modifiedAt ||
                (previousEntry.modifiedAt === current.modifiedAt &&
                  previousEntry.name.localeCompare(current.name) <= 0),
        );
      }
      console.log(
        JSON.stringify({
          variant,
          count,
          elapsedMs,
          maxCallbackGapMs,
          maxGapStartedAtMs,
          rssBytes: process.memoryUsage.rss(),
          ...(comparePage
            ? {
                entries: result.entries.length,
                jsonBytes: Buffer.byteLength(JSON.stringify(result)),
              }
            : {}),
        }),
      );
    } finally {
      clearInterval(timer);
    }
  }
} finally {
  const pending: string[] = [];
  for await (const entry of await opendir(root, { bufferSize: 128 })) {
    pending.push(join(root, entry.name));
    if (pending.length === 128) {
      await Promise.all(pending.map((file) => unlink(file)));
      pending.length = 0;
    }
  }
  await Promise.all(pending.map((file) => unlink(file)));
  await rmdir(root);
}
