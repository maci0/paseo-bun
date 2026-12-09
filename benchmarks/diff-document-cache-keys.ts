import assert from "node:assert/strict";
import type { ParsedDiffFile } from "../paseo/packages/protocol/src/messages";
import type { InlineReviewActions, ReviewDraftComment } from "../paseo/packages/app/src/review";
import {
  buildDiffDocumentModel,
  retainReusableModels,
  reviewGeometryKey,
} from "../paseo/packages/app/src/git/diff-document/model";
import type {
  BuildDiffDocumentModelInput,
  DiffDocumentModel,
  DiffPalette,
  DiffTypography,
  TextMeasurer,
} from "../paseo/packages/app/src/git/diff-document/types";
import { createDiffDocumentWorkspaceCache } from "../paseo/packages/app/src/git/diff-document/workspace-cache";

// ---------------------------------------------------------------------------
// Baseline (pre-optimization) implementations for apples-to-apples comparison
// ---------------------------------------------------------------------------

const MAX_MODEL_VARIANTS = 4;

interface BaselineModelVariant {
  measureText: TextMeasurer;
  key: string;
  windowKey: string;
  model: DiffDocumentModel;
  files: BuildDiffDocumentModelInput["files"];
  collapsedFilePaths: ReadonlySet<string>;
  models: DiffDocumentModel[];
}

function baselineReviewGeometryKey(
  reviewActions: BuildDiffDocumentModelInput["reviewActions"],
): string {
  if (!reviewActions) return "";
  const comments = [...reviewActions.commentsByTarget.entries()]
    .map(([target, targetComments]) => [target, targetComments.map((comment) => comment.id).sort()])
    .sort(([left], [right]) => String(left).localeCompare(String(right)));
  const editor = reviewActions.editor
    ? [reviewActions.editor.target.key, reviewActions.editor.commentId]
    : null;
  return JSON.stringify([comments, editor]);
}

function baselineTypographyKey(typography: DiffTypography): string {
  return JSON.stringify([typography.family, typography.size, typography.lineHeight]);
}

function baselinePaletteKey(palette: DiffPalette): string {
  const syntax = Object.keys(palette.syntax)
    .sort()
    .map((name) => [name, palette.syntax[name]]);
  return JSON.stringify([
    palette.surface,
    palette.headerSurface,
    palette.border,
    palette.foreground,
    palette.foregroundMuted,
    palette.addition,
    palette.deletion,
    palette.additionBackground,
    palette.deletionBackground,
    palette.emptyBackground,
    palette.selection,
    palette.headerActiveSurface,
    palette.headerBorder,
    palette.statusSuccess,
    palette.statusDanger,
    palette.statusWarning,
    syntax,
  ]);
}

function baselineModelVariantKey(input: Omit<BuildDiffDocumentModelInput, "reuseFrom">): string {
  return JSON.stringify([
    input.layout,
    input.wrapLines,
    input.viewportWidth,
    baselineTypographyKey(input.typography),
    baselinePaletteKey(input.palette),
    input.labels.binary,
    input.labels.tooLarge,
  ]);
}

function baselineMaterializationKey(input: Omit<BuildDiffDocumentModelInput, "reuseFrom">): string {
  const materializationWindow = input.materializationWindow
    ? [input.materializationWindow.top, input.materializationWindow.height]
    : null;
  const anchor = input.materializationAnchor;
  const anchoredRow = anchor?.kind === "text" ? [anchor.path, anchor.sourceIdentity] : null;
  return JSON.stringify([materializationWindow, anchoredRow]);
}

function samePaths(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left === right) return true;
  if (left.size !== right.size) return false;
  for (const path of left) {
    if (!right.has(path)) return false;
  }
  return true;
}

function createBaselineWorkspaceCache() {
  let variants: BaselineModelVariant[] = [];
  return {
    buildModel(input: Omit<BuildDiffDocumentModelInput, "reuseFrom">): DiffDocumentModel {
      const key = baselineModelVariantKey(input);
      const windowKey = baselineMaterializationKey(input);
      const reviewGeometry = baselineReviewGeometryKey(input.reviewActions);
      const variantIndex = variants.findIndex(
        (candidate) => candidate.key === key && candidate.measureText === input.measureText,
      );
      const variant = variantIndex === -1 ? undefined : variants[variantIndex];
      if (
        variant &&
        variant.model.reviewGeometryKey === reviewGeometry &&
        (variant.model.rows.length === 0 || variant.windowKey === windowKey) &&
        samePaths(variant.collapsedFilePaths, input.collapsedFilePaths) &&
        (variant.files === input.files ||
          (variant.files.length === input.files.length &&
            variant.files.every((file, index) => file === input.files[index])))
      ) {
        variant.files = input.files;
        variant.collapsedFilePaths = input.collapsedFilePaths;
        variants.splice(variantIndex, 1);
        variants.unshift(variant);
        return variant.model;
      }
      const model = buildDiffDocumentModel({ ...input, reuseFrom: variant?.models });
      const nextVariant: BaselineModelVariant = {
        measureText: input.measureText,
        key,
        windowKey,
        model,
        files: input.files,
        collapsedFilePaths: input.collapsedFilePaths,
        models: retainReusableModels(variant?.models, model),
      };
      if (variantIndex !== -1) variants.splice(variantIndex, 1);
      variants.unshift(nextVariant);
      variants = variants.slice(0, MAX_MODEL_VARIANTS);
      return model;
    },
  };
}

// ---------------------------------------------------------------------------
// Fixture builders
// ---------------------------------------------------------------------------

function makePalette(overrides: Partial<DiffPalette> = {}): DiffPalette {
  return {
    surface: "#0d1117",
    headerSurface: "#161b22",
    border: "#30363d",
    foreground: "#e6edf3",
    foregroundMuted: "#8b949e",
    addition: "#3fb950",
    deletion: "#f85149",
    additionBackground: "rgba(63, 185, 80, 0.15)",
    deletionBackground: "rgba(248, 81, 73, 0.10)",
    emptyBackground: "#0d1117",
    selection: "#264f78",
    headerActiveSurface: "#1f242c",
    headerBorder: "#388bfd",
    statusSuccess: "#3fb950",
    statusDanger: "#f85149",
    statusWarning: "#d29922",
    syntax: {
      keyword: "#ff7b72",
      string: "#a5d6ff",
      comment: "#8b949e",
      number: "#79c0ff",
      function: "#d2a8ff",
      type: "#ffa657",
      variable: "#e6edf3",
      operator: "#ff7b72",
      punctuation: "#c9d1d9",
      property: "#79c0ff",
      constant: "#79c0ff",
      tag: "#7ee787",
      attribute: "#79c0ff",
      regexp: "#7ee787",
      escape: "#79c0ff",
      meta: "#8b949e",
      builtin: "#ffa657",
      className: "#ffa657",
      namespace: "#ff7b72",
      decorator: "#d2a8ff",
    },
    ...overrides,
  };
}

function makeDiffFiles(): ParsedDiffFile[] {
  return [
    {
      path: "src/git/diff-document/workspace-cache.tsx",
      isNew: false,
      isDeleted: false,
      additions: 12,
      deletions: 4,
      hunks: [
        {
          oldStart: 1,
          oldCount: 4,
          newStart: 1,
          newCount: 12,
          lines: Array.from({ length: 16 }, (_, index) => ({
            type: index % 4 === 0 ? ("remove" as const) : ("add" as const),
            content: `const line_${index} = computeValue(${index});`,
          })),
        },
      ],
    },
  ];
}

function makeCommentsMap(
  commentCount: number,
  targetCount: number,
  salt = 0,
): Map<string, ReviewDraftComment[]> {
  const map = new Map<string, ReviewDraftComment[]>();
  for (let i = 0; i < commentCount; i++) {
    const targetIdx = (i * 37 + salt) % targetCount;
    const fileIdx = targetIdx % 25;
    const lineNumber = Math.floor(targetIdx / 25) + 1;
    const side = targetIdx % 2 === 0 ? "new" : "old";
    const filePath = `src/module-${String(fileIdx).padStart(2, "0")}/file-${targetIdx}.ts`;
    const key = `${filePath}:${side}:${lineNumber}`;
    const comment: ReviewDraftComment = {
      id: `comment-${String((commentCount - i + salt) % (commentCount + 17)).padStart(6, "0")}`,
      filePath,
      side,
      lineNumber,
      body: `Review comment #${i}`,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const existing = map.get(key);
    if (existing) {
      existing.push(comment);
    } else {
      map.set(key, [comment]);
    }
  }
  return map;
}

function makeReviewActions(
  commentsByTarget: ReadonlyMap<string, ReviewDraftComment[]>,
  editor: InlineReviewActions["editor"] = null,
): InlineReviewActions {
  return {
    commentsByTarget,
    editor,
    onStartComment: () => {},
    onEditComment: () => {},
    onCancelEditor: () => {},
    onChangeEditorBody: () => {},
    onSaveEditor: () => {},
    onDeleteComment: () => {},
  };
}

const measureText: TextMeasurer = {
  measure(text) {
    return text.length * 8;
  },
};

function makeModelInput(
  files: readonly ParsedDiffFile[],
  palette: DiffPalette,
  typography: DiffTypography,
  reviewActions?: InlineReviewActions,
  overrides: Partial<Omit<BuildDiffDocumentModelInput, "reuseFrom">> = {},
): Omit<BuildDiffDocumentModelInput, "reuseFrom"> {
  return {
    files,
    collapsedFilePaths: new Set<string>(),
    layout: "unified",
    wrapLines: false,
    viewportWidth: 1200,
    typography,
    measureText,
    palette,
    reviewActions,
    labels: { binary: "Binary file", tooLarge: "Diff too large" },
    materializationWindow: { top: 0, height: 900 },
    materializationAnchor: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. Exact equivalence assertions
// ---------------------------------------------------------------------------

{
  // reviewGeometryKey equivalence
  assert.strictEqual(reviewGeometryKey(undefined), baselineReviewGeometryKey(undefined));

  const empty = makeReviewActions(new Map(), null);
  assert.strictEqual(reviewGeometryKey(empty), baselineReviewGeometryKey(empty));

  const map1k = makeCommentsMap(1_000, 250);
  const actions1k = makeReviewActions(map1k, null);
  const firstKey = reviewGeometryKey(actions1k);
  assert.strictEqual(firstKey, baselineReviewGeometryKey(actions1k));
  assert.strictEqual(reviewGeometryKey(actions1k), firstKey);

  const editorActions = makeReviewActions(map1k, {
    target: {
      key: "src/module-00/file-0.ts:new:1",
      filePath: "src/module-00/file-0.ts",
      side: "new",
      lineNumber: 1,
    },
    commentId: null,
    body: "draft",
  });
  assert.strictEqual(reviewGeometryKey(editorActions), baselineReviewGeometryKey(editorActions));

  // Mutated editor & map size equivalence
  editorActions.editor = {
    target: {
      key: "src/module-01/file-1.ts:old:1",
      filePath: "src/module-01/file-1.ts",
      side: "old",
      lineNumber: 1,
    },
    commentId: "comment-000042",
    body: "edit",
  };
  assert.strictEqual(reviewGeometryKey(editorActions), baselineReviewGeometryKey(editorActions));

  map1k.set("src/extra.ts:new:99", [
    {
      id: "extra-1",
      filePath: "src/extra.ts",
      side: "new",
      lineNumber: 99,
      body: "extra",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ]);
  assert.strictEqual(reviewGeometryKey(editorActions), baselineReviewGeometryKey(editorActions));

  // Workspace cache equivalence across hits and invalidations
  const files = makeDiffFiles();
  const palette = makePalette();
  const typography: DiffTypography = { family: "JetBrains Mono", size: 13, lineHeight: 20 };
  const collapsedFilePaths = new Set<string>();

  const baselineCache = createBaselineWorkspaceCache();
  const optimizedCache = createDiffDocumentWorkspaceCache();

  const stableMap = makeCommentsMap(200, 50);
  const stableReview = makeReviewActions(stableMap, null);
  const baseInput = makeModelInput(files, palette, typography, stableReview, {
    collapsedFilePaths,
  });

  const b1 = baselineCache.buildModel(baseInput);
  const o1 = optimizedCache.buildModel(baseInput);
  assert.strictEqual(o1.height, b1.height);
  assert.strictEqual(o1.rows.length, b1.rows.length);
  assert.strictEqual(o1.reviewGeometryKey, b1.reviewGeometryKey);

  // Cache hit identity
  assert.strictEqual(baselineCache.buildModel(baseInput), b1);
  assert.strictEqual(optimizedCache.buildModel(baseInput), o1);

  // Palette change invalidates both identically
  const altPalette = makePalette({ foreground: "#ffffff" });
  const altInput = { ...baseInput, palette: altPalette };
  const b2 = baselineCache.buildModel(altInput);
  const o2 = optimizedCache.buildModel(altInput);
  assert.notStrictEqual(b2, b1);
  assert.notStrictEqual(o2, o1);
  assert.strictEqual(o2.height, b2.height);

  // Editor open on same commentsByTarget invalidates both identically
  const withEditor = makeReviewActions(stableMap, {
    target: {
      key: "src/git/diff-document/workspace-cache.tsx:new:1",
      filePath: "src/git/diff-document/workspace-cache.tsx",
      side: "new",
      lineNumber: 1,
    },
    commentId: null,
    body: "hello",
  });
  const editorInput = { ...baseInput, reviewActions: withEditor };
  const b3 = baselineCache.buildModel(editorInput);
  const o3 = optimizedCache.buildModel(editorInput);
  assert.notStrictEqual(b3, b1);
  assert.notStrictEqual(o3, o1);
  assert.strictEqual(o3.height, b3.height);
  assert.strictEqual(o3.reviewGeometryKey, b3.reviewGeometryKey);

  // Editor body-only change hits cache on both
  const withEditorBody = makeReviewActions(stableMap, {
    target: {
      key: "src/git/diff-document/workspace-cache.tsx:new:1",
      filePath: "src/git/diff-document/workspace-cache.tsx",
      side: "new",
      lineNumber: 1,
    },
    commentId: null,
    body: "hello world",
  });
  assert.strictEqual(baselineCache.buildModel({ ...baseInput, reviewActions: withEditorBody }), b3);
  assert.strictEqual(
    optimizedCache.buildModel({ ...baseInput, reviewActions: withEditorBody }),
    o3,
  );
}

// ---------------------------------------------------------------------------
// 2. Timing helpers
// ---------------------------------------------------------------------------

function measureMs(fn: () => void): number {
  const start = performance.now();
  fn();
  return performance.now() - start;
}

function formatRatio(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "inf";
  return `${(beforeMs / afterMs).toFixed(1)}x`;
}

// ---------------------------------------------------------------------------
// 3. Benchmarks
// ---------------------------------------------------------------------------

console.log("=== Diff Document Workspace Cache & Review Geometry Key Benchmark ===\n");
console.log("Equivalence assertions: PASS\n");

// Benchmark 1: reviewGeometryKey — 10,000 frames × 1,000 comments (stable + occasional mutations)
{
  const frames = 10_000;
  const baselineSampleFrames = 500;
  const commentCount = 1_000;
  const targetCount = 250;
  const maps = Array.from({ length: 11 }, (_, i) => makeCommentsMap(commentCount, targetCount, i));
  const actionsList = maps.map((map) => makeReviewActions(map, null));

  // Warmup
  for (let i = 0; i < 10; i++) {
    baselineReviewGeometryKey(actionsList[0]);
    reviewGeometryKey(actionsList[0]);
  }

  let baselineSink = 0;
  const baselineSampleMs = measureMs(() => {
    for (let f = 0; f < baselineSampleFrames; f++) {
      const idx = Math.floor((f * 10) / baselineSampleFrames);
      baselineSink += baselineReviewGeometryKey(actionsList[idx]).length;
    }
  });
  const baselineProjectedMs = baselineSampleMs * (frames / baselineSampleFrames);

  let optimizedSink = 0;
  const optimizedMs = measureMs(() => {
    for (let f = 0; f < frames; f++) {
      const idx = Math.floor(f / 1_000);
      optimizedSink += reviewGeometryKey(actionsList[idx]).length;
    }
  });

  assert.ok(baselineSink > 0 && optimizedSink > 0);
  console.log(
    `1. reviewGeometryKey (10k frames, 1k comments, 10 mutations):\n` +
      `   baseline (projected from ${baselineSampleFrames} frames): ${baselineProjectedMs.toFixed(2)} ms (${(baselineSampleMs / baselineSampleFrames).toFixed(3)} ms/frame)\n` +
      `   optimized (${frames} frames):                   ${optimizedMs.toFixed(2)} ms (${(optimizedMs / frames).toFixed(6)} ms/frame)\n` +
      `   speedup: ${formatRatio(baselineProjectedMs, optimizedMs)}\n`,
  );
}

// Benchmark 2: reviewGeometryKey — 10,000 frames × 10,000 comments (stable + editor typing + 5 mutations)
{
  const frames = 10_000;
  const baselineSampleFrames = 100;
  const commentCount = 10_000;
  const targetCount = 2_000;
  const maps = Array.from({ length: 5 }, (_, i) => makeCommentsMap(commentCount, targetCount, i));
  const target = {
    key: "src/module-00/file-0.ts:new:1",
    filePath: "src/module-00/file-0.ts",
    side: "new" as const,
    lineNumber: 1,
  };

  // Pre-build editor-updated reviewActions sharing the same commentsByTarget Map
  const baseActions = maps.map((map) => makeReviewActions(map, null));
  const editorActions = maps.map((map, i) =>
    makeReviewActions(map, { target, commentId: null, body: `typing-${i}` }),
  );

  // Warmup
  baselineReviewGeometryKey(baseActions[0]);
  reviewGeometryKey(baseActions[0]);

  let baselineSink = 0;
  const baselineSampleMs = measureMs(() => {
    for (let f = 0; f < baselineSampleFrames; f++) {
      const idx = Math.floor((f * 5) / baselineSampleFrames);
      const act = f % 20 === 0 ? editorActions[idx]! : baseActions[idx]!;
      baselineSink += baselineReviewGeometryKey(act).length;
    }
  });
  const baselineProjectedMs = baselineSampleMs * (frames / baselineSampleFrames);

  let optimizedSink = 0;
  const optimizedMs = measureMs(() => {
    for (let f = 0; f < frames; f++) {
      const idx = Math.floor(f / 2_000);
      const act = f % 20 === 0 ? editorActions[idx]! : baseActions[idx]!;
      optimizedSink += reviewGeometryKey(act).length;
    }
  });

  assert.ok(baselineSink > 0 && optimizedSink > 0);
  console.log(
    `2. reviewGeometryKey (10k frames, 10k comments, 5 mutations + editor frames):\n` +
      `   baseline (projected from ${baselineSampleFrames} frames): ${baselineProjectedMs.toFixed(2)} ms (${(baselineSampleMs / baselineSampleFrames).toFixed(3)} ms/frame)\n` +
      `   optimized (${frames} frames):                   ${optimizedMs.toFixed(2)} ms (${(optimizedMs / frames).toFixed(6)} ms/frame)\n` +
      `   speedup: ${formatRatio(baselineProjectedMs, optimizedMs)}\n`,
  );
}

// Benchmark 3: workspaceCache.buildModel — 100k frames, 1k PR comments (stable references)
{
  const frames = 100_000;
  const baselineSampleFrames = 500;
  const files = makeDiffFiles();
  const palette = makePalette();
  const typography: DiffTypography = { family: "JetBrains Mono", size: 13, lineHeight: 20 };
  const collapsedFilePaths = new Set<string>();
  const commentsByTarget = makeCommentsMap(1_000, 250);
  const reviewActions = makeReviewActions(commentsByTarget, null);
  const input = makeModelInput(files, palette, typography, reviewActions, { collapsedFilePaths });

  const baselineCache = createBaselineWorkspaceCache();
  const optimizedCache = createDiffDocumentWorkspaceCache();

  // Warmup (prime cache)
  const expectedBaseline = baselineCache.buildModel(input);
  const expectedOptimized = optimizedCache.buildModel(input);
  assert.strictEqual(expectedOptimized.height, expectedBaseline.height);
  assert.strictEqual(expectedOptimized.reviewGeometryKey, expectedBaseline.reviewGeometryKey);

  let baselineHits = 0;
  const baselineSampleMs = measureMs(() => {
    for (let f = 0; f < baselineSampleFrames; f++) {
      if (baselineCache.buildModel(input) === expectedBaseline) baselineHits += 1;
    }
  });
  const baselineProjectedMs = baselineSampleMs * (frames / baselineSampleFrames);

  let optimizedHits = 0;
  const optimizedMs = measureMs(() => {
    for (let f = 0; f < frames; f++) {
      if (optimizedCache.buildModel(input) === expectedOptimized) optimizedHits += 1;
    }
  });

  assert.strictEqual(baselineHits, baselineSampleFrames);
  assert.strictEqual(optimizedHits, frames);
  console.log(
    `3. workspaceCache.buildModel hit path (100k frames, 1k comments):\n` +
      `   baseline (projected from ${baselineSampleFrames} frames): ${baselineProjectedMs.toFixed(2)} ms (${(baselineSampleMs / baselineSampleFrames).toFixed(3)} ms/frame)\n` +
      `   optimized (${frames} frames):                  ${optimizedMs.toFixed(2)} ms (${(optimizedMs / frames).toFixed(6)} ms/frame)\n` +
      `   speedup: ${formatRatio(baselineProjectedMs, optimizedMs)}\n`,
  );
}

// Benchmark 4: workspaceCache.buildModel — 100k frames, no reviewActions (isolating paletteKey + typographyKey + modelVariantKey + materializationKey)
{
  const frames = 100_000;
  const files = makeDiffFiles();
  const palette = makePalette();
  const typography: DiffTypography = { family: "JetBrains Mono", size: 13, lineHeight: 20 };
  const collapsedFilePaths = new Set<string>();
  const input = makeModelInput(files, palette, typography, undefined, { collapsedFilePaths });

  const baselineCache = createBaselineWorkspaceCache();
  const optimizedCache = createDiffDocumentWorkspaceCache();

  const expectedBaseline = baselineCache.buildModel(input);
  const expectedOptimized = optimizedCache.buildModel(input);
  assert.strictEqual(expectedOptimized.height, expectedBaseline.height);

  // Warmup
  for (let i = 0; i < 1_000; i++) {
    baselineCache.buildModel(input);
    optimizedCache.buildModel(input);
  }

  let baselineHits = 0;
  const baselineMs = measureMs(() => {
    for (let f = 0; f < frames; f++) {
      if (baselineCache.buildModel(input) === expectedBaseline) baselineHits += 1;
    }
  });

  let optimizedHits = 0;
  const optimizedMs = measureMs(() => {
    for (let f = 0; f < frames; f++) {
      if (optimizedCache.buildModel(input) === expectedOptimized) optimizedHits += 1;
    }
  });

  assert.strictEqual(baselineHits, frames);
  assert.strictEqual(optimizedHits, frames);
  console.log(
    `4. workspaceCache.buildModel hit path (100k frames, no reviewActions — palette/typography/variant keys):\n` +
      `   baseline (${frames} frames):                   ${baselineMs.toFixed(2)} ms (${((baselineMs / frames) * 1_000).toFixed(3)} us/frame)\n` +
      `   optimized (${frames} frames):                  ${optimizedMs.toFixed(2)} ms (${((optimizedMs / frames) * 1_000).toFixed(3)} us/frame)\n` +
      `   speedup: ${formatRatio(baselineMs, optimizedMs)}\n`,
  );
}
