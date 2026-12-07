import assert from "node:assert/strict";
import { createDiffDocumentWorkspaceCache } from "../paseo/packages/app/src/git/diff-document/workspace-cache.tsx";
import type { BuildDiffDocumentModelInput } from "../paseo/packages/app/src/git/diff-document/types.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const rounds = Number(process.argv[3] ?? 20);
const baseline = process.argv[4];
assert(Number.isSafeInteger(count) && count > 0);
assert(Number.isSafeInteger(rounds) && rounds > 0);
const createCache = baseline
  ? ((await import(baseline))
      .createDiffDocumentWorkspaceCache as typeof createDiffDocumentWorkspaceCache)
  : createDiffDocumentWorkspaceCache;
const paths = new Set<string>();
for (let index = count - 1; index >= 0; index--) paths.add(`src/file-${index}.ts`);
const input: BuildDiffDocumentModelInput = {
  files: [
    {
      path: "src/file-0.ts",
      isNew: false,
      isDeleted: false,
      additions: 0,
      deletions: 0,
      hunks: [],
    },
  ],
  collapsedFilePaths: paths,
  layout: "unified",
  wrapLines: true,
  viewportWidth: 800,
  typography: { family: "monospace", size: 12, lineHeight: 18 },
  measureText: { measure: (text) => text.length * 8 },
  palette: {
    surface: "#000",
    headerSurface: "#111",
    border: "#222",
    foreground: "#fff",
    foregroundMuted: "#aaa",
    addition: "green",
    deletion: "red",
    additionBackground: "#010",
    deletionBackground: "#100",
    emptyBackground: "#111",
    selection: "blue",
    headerActiveSurface: "#222",
    headerBorder: "#333",
    statusSuccess: "green",
    statusDanger: "red",
    statusWarning: "orange",
    syntax: {},
  },
  labels: { binary: "Binary", tooLarge: "Too large" },
};
const cache = createCache();
const start = performance.now();
for (let round = 0; round < rounds; round++) {
  const model = cache.buildModel({
    ...input,
    materializationWindow: { top: round * 100, height: 400 },
  });
  assert.equal(model.files[0]?.isCollapsed, true);
}
console.log({ count, rounds, wallMs: performance.now() - start });
