import assert from "node:assert/strict";
import { buildDiffDocumentModel } from "../paseo/packages/app/src/git/diff-document/model.ts";
import { createDiffDocumentWorkspaceCache } from "../paseo/packages/app/src/git/diff-document/workspace-cache.tsx";
import type { BuildDiffDocumentModelInput } from "../paseo/packages/app/src/git/diff-document/types.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const rounds = Number(process.argv[3] ?? 20);
const baseline = process.argv[4] === "-" ? undefined : process.argv[4];
const collapsedModel = process.argv[5] === "--collapsed-model";
const collapsedViewport = process.argv[5] === "--collapsed-viewport";
assert(Number.isSafeInteger(count) && count > 0);
assert(Number.isSafeInteger(rounds) && rounds > 0);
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
if (collapsedModel) {
  const build = baseline
    ? ((await import(baseline)).buildDiffDocumentModel as typeof buildDiffDocumentModel)
    : buildDiffDocumentModel;
  const hunks = Array<BuildDiffDocumentModelInput["files"][number]["hunks"][number]>(100).fill({
    oldStart: 1000,
    oldCount: 1,
    newStart: 1000,
    newCount: 1,
    lines: [],
  });
  const files = Array.from(paths, (path) => ({ ...input.files[0]!, path, hunks }));
  let previous = build({ ...input, files });
  const start = performance.now();
  for (let round = 0; round < rounds; round++) {
    previous = build({ ...input, files, reuseFrom: [previous] });
    assert.equal(previous.rows.length, 0);
    assert.equal(previous.files.length, count);
    assert.equal(previous.files.at(-1)?.isCollapsed, true);
  }
  const wallMs = performance.now() - start;
  if (collapsedViewport) assert.equal(reused, baseline ? 0 : rounds);
  console.log({ count, rounds, reused, wallMs });
} else {
  const createCache = baseline
    ? ((await import(baseline))
        .createDiffDocumentWorkspaceCache as typeof createDiffDocumentWorkspaceCache)
    : createDiffDocumentWorkspaceCache;
  const cache = createCache();
  if (collapsedViewport) input.files = Array.from(paths, (path) => ({ ...input.files[0]!, path }));
  const first = cache.buildModel(input);
  const start = performance.now();
  let reused = 0;
  for (let round = 0; round < rounds; round++) {
    const model = cache.buildModel({
      ...input,
      materializationWindow: { top: round * 100, height: 400 },
    });
    assert.equal(model.files[0]?.isCollapsed, true);
    if (model === first) reused++;
  }
  const wallMs = performance.now() - start;
  if (collapsedViewport) assert.equal(reused, baseline ? 0 : rounds);
  console.log({ count, rounds, reused, wallMs });
}
