import assert from "node:assert/strict";
import { flattenExplorerTree } from "../paseo/packages/app/src/file-explorer/tree.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const sortOption = process.argv[3] === "modified" ? "modified" : "name";
assert(Number.isSafeInteger(count) && count > 1);
const entries = Array.from({ length: count }, (_, index) => {
  const value = (index * 65_537) % count;
  return {
    name: `file-${value}`,
    path: `file-${value}`,
    kind: "file" as const,
    size: value,
    modifiedAt: new Date(Date.UTC(2026, 0, 1) + value).toISOString(),
  };
});
const directory = { ...entries[0]!, name: "src", path: "src", kind: "directory" as const };
const directories = new Map([
  [".", { path: ".", entries: [directory, ...entries] }],
  ["src", { path: "src", entries: [{ ...entries[0]!, path: "src/child" }] }],
]);
const previous = process.env.PASEO_BENCH_FILE_EXPLORER_BASELINE;
const variants: [string, typeof flattenExplorerTree][] = previous
  ? [
      ["baseline", (await import(previous)).flattenExplorerTree],
      ["candidate", flattenExplorerTree],
    ]
  : [["candidate", flattenExplorerTree]];

for (const [variant, flatten] of variants) {
  let reference: ReturnType<typeof flatten>[number] | undefined;
  const samples = Array.from({ length: 7 }, (_, index) => {
    const expanded = index % 2 === 1;
    const started = performance.now();
    const rows = flatten({
      directories,
      expandedPaths: new Set(expanded ? ["src"] : []),
      sortOption,
      showHiddenFiles: false,
    });
    const ms = performance.now() - started;
    assert.equal(rows.length, count + (expanded ? 2 : 1));
    assert.equal(rows[0]?.entry, directory);
    if (expanded) assert.equal(rows[1]?.entry.path, "src/child");
    if (variant === "candidate" && reference) assert.equal(rows[0], reference);
    reference = rows[0];
    return ms;
  });
  const sorted = samples.slice(1).sort((left, right) => left - right);
  console.log(
    JSON.stringify({
      variant,
      count,
      sortOption,
      firstMs: samples[0],
      medianMs: (sorted[2]! + sorted[3]!) / 2,
    }),
  );
}
