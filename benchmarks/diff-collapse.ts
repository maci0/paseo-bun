import assert from "node:assert/strict";
import type { DiffFileHeader } from "../paseo/packages/app/src/git/diff-snapshot.ts";
import {
  areAllDiffFilesCollapsed,
  computeDirStats,
  flattenDiffTree,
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

if (mode === "--folders" || mode === "--folders-baseline") {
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
  const collapsed = new Set(["src"]);
  const stats = mode === "--folders" ? computeDirStats(root) : undefined;
  const start = performance.now();
  for (let round = 0; round < rounds; round++) {
    const rows = flattenDiffTree(root, collapsed, stats);
    assert(rows.length === 1 && rows[0].kind === "folder" && rows[0].additions === count);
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
