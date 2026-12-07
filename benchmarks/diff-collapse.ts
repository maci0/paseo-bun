import assert from "node:assert/strict";
import type { DiffFileHeader } from "../paseo/packages/app/src/git/diff-snapshot.ts";
import {
  areAllDiffFilesCollapsed,
  computeDirStats,
  flattenDiffTree,
  indexVisibleDiffRows,
  type DiffTreeDirNode,
} from "../paseo/packages/app/src/git/diff-tree.ts";

const count = Number(process.argv[2] ?? 20_000);
const rounds = Number(process.argv[3] ?? 1);
const mode = process.argv[4] ?? "--files";
assert(Number.isSafeInteger(count) && count > 0);
assert(Number.isSafeInteger(rounds) && rounds > 0);
const files = Array.from(
  { length: count },
  (_, index): DiffFileHeader => ({
    path: `src/${index}.ts`,
    isNew: false,
    isDeleted: false,
    additions: 1,
    deletions: 0,
  }),
);

const indexed = mode === "--indexed-toggle";
const toggle = indexed || mode === "--flat-toggle";
if (toggle || mode === "--folders" || mode === "--folders-baseline") {
  const root: DiffTreeDirNode = {
    kind: "dir",
    dirPath: "",
    name: "",
    children: [
      {
        kind: "dir",
        dirPath: "src",
        name: "src",
        children: files.map((file, fileIndex) => ({
          kind: "file",
          file,
          fileIndex,
          name: file.path,
        })),
      },
    ],
  };
  if (toggle) {
    root.children.unshift({
      kind: "dir",
      dirPath: "other",
      name: "other",
      children: [{ kind: "file", file: files[0]!, fileIndex: 0, name: "extra.ts" }],
    });
  }
  const collapsed = new Set([toggle ? "other" : "src"]);
  const expanded = new Set<string>();
  const stats = computeDirStats(root);
  const start = performance.now();
  for (let round = 0; round < rounds; round++) {
    const active = toggle && round % 2 === 0 ? expanded : collapsed;
    if (indexed) {
      const rows = indexVisibleDiffRows(root, active, stats);
      assert.equal(rows.length, count + (active === expanded ? 3 : 2));
      assert.equal(rows.at(0).kind, "folder");
      assert.equal(rows.at(rows.length - 1).kind, "file");
    } else {
      const rows = flattenDiffTree(root, active, mode === "--folders-baseline" ? undefined : stats);
      if (toggle) assert.equal(rows.length, count + (active === expanded ? 3 : 2));
      else assert(rows.length === 1 && rows[0].kind === "folder" && rows[0].additions === count);
    }
  }
  console.log({ count, rounds, wallMs: performance.now() - start });
} else {
  const paths = files.map((file) => file.path);
  const start = performance.now();
  const collapsed = mode === "--files" ? new Set(paths) : null;
  for (let round = 0; round < rounds; round++) {
    assert(
      collapsed
        ? areAllDiffFilesCollapsed(files, collapsed)
        : files.every((file) => paths.includes(file.path)),
    );
  }
  console.log({ count, rounds, wallMs: performance.now() - start });
}
