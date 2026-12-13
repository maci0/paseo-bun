import assert from "node:assert/strict";
import type { ParsedDiffFile } from "../paseo/packages/protocol/src/messages";
import { lineNumberGutterWidth } from "../paseo/packages/app/src/components/code-insets";
import {
  buildDiffDocumentModel,
  DIFF_BODY_BORDER_HEIGHT,
  FILE_HEADER_HEIGHT,
  measureFragments,
  resolveScrollAnchor,
  reviewGeometryKey,
} from "../paseo/packages/app/src/git/diff-document/model";
import type {
  BuildDiffDocumentModelInput,
  DiffCell,
  DiffDocumentModel,
  DiffFileSection,
  DiffLineRow,
  DiffRow,
  DiffScrollAnchor,
  DiffSourceIdentity,
  DiffTokenRun,
  TextMeasurer,
} from "../paseo/packages/app/src/git/diff-document/types";
import {
  getInlineReviewThreadState,
  getSplitInlineReviewThreadState,
} from "../paseo/packages/app/src/review/geometry";
import {
  buildNumberedDiffHunks,
  buildReviewableDiffTargetKey,
  buildSplitDiffRows,
  buildUnifiedDiffLines,
  type NumberedDiffCell,
  type NumberedDiffHunk,
  type NumberedDiffLine,
  type ReviewableDiffTarget,
  type SplitDiffDisplayLine,
  type SplitDiffRow,
  type UnifiedDiffDisplayLine,
} from "../paseo/packages/app/src/utils/diff-layout";
import { compactHighlightTokens } from "../paseo/packages/app/src/utils/diff-rendering";

const CODE_HORIZONTAL_PADDING = 16;

// ---------------------------------------------------------------------------
// Exact pre-optimization baselines
// ---------------------------------------------------------------------------

function baselineToReviewTarget(cell: NumberedDiffCell): ReviewableDiffTarget {
  return {
    key: cell.key,
    filePath: cell.filePath,
    hunkHeader: cell.hunkHeader,
    hunkIndex: cell.hunkIndex,
    lineIndex: cell.lineIndex,
    oldLineNumber: cell.oldLineNumber,
    newLineNumber: cell.newLineNumber,
    side: cell.side,
    lineNumber: cell.lineNumber,
    lineType: cell.lineType,
    content: cell.content,
  };
}

function baselineToSplitDisplayLine(cell: NumberedDiffCell | null): SplitDiffDisplayLine | null {
  if (!cell) return null;
  return {
    type: cell.lineType,
    content: cell.content,
    ...(cell.line.tokens ? { tokens: cell.line.tokens } : {}),
    lineNumber: cell.lineNumber,
    reviewTarget: baselineToReviewTarget(cell),
    hunkIndex: cell.hunkIndex,
    lineIndex: cell.lineIndex,
    side: cell.side,
  };
}

function baselineGetHunkHeader(hunk: ParsedDiffFile["hunks"][number]): string {
  const headerLine = hunk.lines.find((line) => line.type === "header");
  return headerLine?.content ?? "@@";
}

function baselineBuildNumberedCell(input: {
  filePath: string;
  hunkHeader: string;
  hunkIndex: number;
  lineIndex: number;
  line: ParsedDiffFile["hunks"][number]["lines"][number];
  oldLineNumber: number | null;
  newLineNumber: number | null;
  side: "old" | "new";
}): NumberedDiffCell | null {
  if (input.line.type === "header") return null;
  if (input.line.type === "remove" && input.side !== "old") return null;
  if (input.line.type === "add" && input.side !== "new") return null;
  const lineNumber = input.side === "old" ? input.oldLineNumber : input.newLineNumber;
  if (lineNumber === null) return null;
  return {
    key: buildReviewableDiffTargetKey({
      filePath: input.filePath,
      side: input.side,
      lineNumber,
    }),
    filePath: input.filePath,
    hunkHeader: input.hunkHeader,
    hunkIndex: input.hunkIndex,
    lineIndex: input.lineIndex,
    oldLineNumber: input.oldLineNumber,
    newLineNumber: input.newLineNumber,
    side: input.side,
    lineNumber,
    lineType: input.line.type,
    content: input.line.content,
    line: input.line,
  };
}

function baselineBuildNumberedDiffHunks(file: ParsedDiffFile): NumberedDiffHunk[] {
  const numberedHunks: NumberedDiffHunk[] = [];
  for (const [hunkIndex, hunk] of file.hunks.entries()) {
    let oldLineNo = hunk.oldStart;
    let newLineNo = hunk.newStart;
    const hunkHeader = baselineGetHunkHeader(hunk);
    const lines: NumberedDiffLine[] = [];

    for (const [lineIndex, line] of hunk.lines.entries()) {
      let oldLineNumber: number | null = null;
      let newLineNumber: number | null = null;

      if (line.type === "remove") {
        oldLineNumber = oldLineNo;
        oldLineNo += 1;
      } else if (line.type === "add") {
        newLineNumber = newLineNo;
        newLineNo += 1;
      } else if (line.type === "context") {
        oldLineNumber = oldLineNo;
        newLineNumber = newLineNo;
        oldLineNo += 1;
        newLineNo += 1;
      }

      const oldCell = baselineBuildNumberedCell({
        filePath: file.path,
        hunkHeader,
        hunkIndex,
        lineIndex,
        line,
        oldLineNumber,
        newLineNumber,
        side: "old",
      });
      const newCell = baselineBuildNumberedCell({
        filePath: file.path,
        hunkHeader,
        hunkIndex,
        lineIndex,
        line,
        oldLineNumber,
        newLineNumber,
        side: "new",
      });

      lines.push({
        key: `${hunkIndex}-${lineIndex}`,
        filePath: file.path,
        hunkHeader,
        hunkIndex,
        lineIndex,
        line,
        oldLineNumber,
        newLineNumber,
        unifiedCell: line.type === "remove" ? oldCell : newCell,
        oldCell,
        newCell,
      });
    }

    numberedHunks.push({ hunkIndex, hunkHeader, lines });
  }
  return numberedHunks;
}

function baselineBuildUnifiedDiffLines(file: ParsedDiffFile): UnifiedDiffDisplayLine[] {
  return baselineBuildNumberedDiffHunks(file).flatMap((hunk) =>
    hunk.lines.map((numberedLine) => ({
      key: numberedLine.key,
      hunkIndex: numberedLine.hunkIndex,
      lineIndex: numberedLine.lineIndex,
      line: numberedLine.line,
      lineNumber: numberedLine.unifiedCell?.lineNumber ?? null,
      reviewTarget: numberedLine.unifiedCell
        ? baselineToReviewTarget(numberedLine.unifiedCell)
        : null,
    })),
  );
}

function baselineBuildSplitDiffRows(file: ParsedDiffFile): SplitDiffRow[] {
  const rows: SplitDiffRow[] = [];

  for (const hunk of baselineBuildNumberedDiffHunks(file)) {
    const headerLine = hunk.lines.find((line) => line.line.type === "header");
    rows.push({
      kind: "header",
      content: hunk.hunkHeader,
      hunkIndex: hunk.hunkIndex,
      lineIndex: headerLine?.lineIndex ?? 0,
    });

    let pendingRemovals: NumberedDiffCell[] = [];
    let pendingAdditions: NumberedDiffCell[] = [];

    const flushPendingRows = () => {
      const pairCount = Math.max(pendingRemovals.length, pendingAdditions.length);
      for (let index = 0; index < pairCount; index += 1) {
        const removal = pendingRemovals[index] ?? null;
        const addition = pendingAdditions[index] ?? null;
        rows.push({
          kind: "pair",
          left: baselineToSplitDisplayLine(removal),
          right: baselineToSplitDisplayLine(addition),
        });
      }
      pendingRemovals = [];
      pendingAdditions = [];
    };

    for (const numberedLine of hunk.lines) {
      if (numberedLine.line.type === "header") continue;
      if (numberedLine.line.type === "remove") {
        if (numberedLine.oldCell) pendingRemovals.push(numberedLine.oldCell);
        continue;
      }
      if (numberedLine.line.type === "add") {
        if (numberedLine.newCell) pendingAdditions.push(numberedLine.newCell);
        continue;
      }
      flushPendingRows();
      if (numberedLine.line.type === "context") {
        rows.push({
          kind: "pair",
          left: baselineToSplitDisplayLine(numberedLine.oldCell),
          right: baselineToSplitDisplayLine(numberedLine.newCell),
        });
      }
    }

    flushPendingRows();
  }

  return rows;
}

interface BaselineCellSource {
  type: DiffCell["type"];
  content: string;
  lineNumber: number | null;
  reviewTarget: ReviewableDiffTarget | null;
  tokenText: readonly { text: string; style?: string | null }[];
  sourceIdentity: DiffSourceIdentity;
}

interface BaselineGeometryLine {
  cells: DiffLineRow["cells"];
  reviewHeight: number;
  height: number;
}

function baselineEstimatedDisplayOffset(text: string): number {
  return text.length + (text.match(/\t/g)?.length ?? 0) * 3;
}

function baselineEstimatedVisualLine(cell: DiffCell, sourceOffset: number): number {
  return Math.floor(
    baselineEstimatedDisplayOffset(cell.content.slice(0, sourceOffset)) /
      (cell.estimatedWrapColumns ?? Infinity),
  );
}

function baselineEstimatedFragment(cell: DiffCell, visualIndex: number, lineHeight: number) {
  const columns = cell.estimatedWrapColumns ?? Infinity;
  const lastIndex = Math.max(
    0,
    Math.ceil(baselineEstimatedDisplayOffset(cell.content) / columns) - 1,
  );
  const index = Math.min(visualIndex, lastIndex);
  const displayOffset = index === 0 ? 0 : index * columns;
  let start = Math.min(displayOffset, cell.content.length);
  if (cell.content.includes("\t")) {
    let offset = 0;
    start = 0;
    while (start < cell.content.length && offset < displayOffset) {
      offset += cell.content[start] === "\t" ? 4 : 1;
      start += 1;
    }
  }
  return { start, top: index * lineHeight };
}

function baselineSameSourceIdentity(left: DiffSourceIdentity, right: DiffSourceIdentity): boolean {
  return (
    left.hunkIndex === right.hunkIndex &&
    left.lineIndex === right.lineIndex &&
    left.side === right.side
  );
}

function baselineLineSources(
  file: ParsedDiffFile,
  layout: "unified" | "split",
  includeTokens: boolean,
): Array<[BaselineCellSource] | [BaselineCellSource | null, BaselineCellSource | null]> {
  if (layout === "split") {
    return baselineBuildSplitDiffRows(file).map((row) => {
      if (row.kind === "header") {
        return [
          {
            type: "header",
            content: row.content,
            lineNumber: null,
            reviewTarget: null,
            tokenText: [],
            sourceIdentity: { hunkIndex: row.hunkIndex, lineIndex: row.lineIndex, side: "new" },
          },
        ];
      }
      const toSource = (line: SplitDiffDisplayLine | null): BaselineCellSource | null =>
        line
          ? {
              type: line.type,
              content: line.content,
              lineNumber: line.lineNumber,
              reviewTarget: line.reviewTarget,
              tokenText: includeTokens ? compactHighlightTokens(line.tokens ?? []) : [],
              sourceIdentity: {
                hunkIndex: line.hunkIndex,
                lineIndex: line.lineIndex,
                side: line.side,
              },
            }
          : null;
      return [toSource(row.left), toSource(row.right)];
    });
  }
  return baselineBuildUnifiedDiffLines(file).map((entry) => [
    {
      type: entry.line.type,
      content: entry.line.content,
      lineNumber: entry.lineNumber,
      reviewTarget: entry.reviewTarget,
      tokenText: includeTokens ? compactHighlightTokens(entry.line.tokens ?? []) : [],
      sourceIdentity: {
        hunkIndex: entry.hunkIndex,
        lineIndex: entry.lineIndex,
        side: entry.reviewTarget?.side ?? "new",
      },
    },
  ]);
}

function baselineReviewHeightForCells(
  cells: DiffLineRow["cells"],
  input: BuildDiffDocumentModelInput,
): number {
  if (cells.length === 2) {
    return (
      getSplitInlineReviewThreadState({
        left: cells[0]?.reviewTarget,
        right: cells[1]?.reviewTarget,
        reviewActions: input.reviewActions,
      })?.height ?? 0
    );
  }
  return (
    getInlineReviewThreadState({
      reviewTarget: cells[0]?.reviewTarget,
      reviewActions: input.reviewActions,
    })?.height ?? 0
  );
}

function baselineGeometryLines(
  sources: Array<[BaselineCellSource] | [BaselineCellSource | null, BaselineCellSource | null]>,
  input: BuildDiffDocumentModelInput,
  gutterWidth: number,
): BaselineGeometryLine[] {
  const characterWidth = input.wrapLines ? input.measureText.measure("M") : 0;
  return sources.map((sourceCells) => {
    const columns = input.wrapLines
      ? Math.max(
          1,
          Math.floor(
            (input.viewportWidth / sourceCells.length - gutterWidth - CODE_HORIZONTAL_PADDING) /
              characterWidth,
          ),
        )
      : Infinity;
    const cells = sourceCells.map((source) =>
      source
        ? {
            type: source.type,
            content: source.content,
            lineNumber: source.lineNumber,
            tokens: [],
            fragments: [],
            estimatedWrapColumns: columns,
            reviewTarget: source.reviewTarget,
            sourceIdentity: source.sourceIdentity,
          }
        : null,
    ) as DiffLineRow["cells"];
    const reviewHeight = baselineReviewHeightForCells(cells, input);
    return {
      cells,
      reviewHeight,
      height:
        input.typography.lineHeight *
          Math.max(
            1,
            ...cells.map((cell) => {
              return cell && input.wrapLines
                ? Math.ceil(baselineEstimatedDisplayOffset(cell.content) / columns)
                : 1;
            }),
          ) +
        reviewHeight,
    };
  });
}

function baselineIntersectsWindow(
  input: BuildDiffDocumentModelInput,
  top: number,
  bottom: number,
): boolean {
  const window = input.materializationWindow;
  if (!window) return true;
  return top < window.top + window.height && bottom > window.top;
}

function baselineTokenRuns(
  tokenText: readonly { text: string; style?: string | null }[],
  palette: BuildDiffDocumentModelInput["palette"],
): DiffTokenRun[] {
  const runs: DiffTokenRun[] = [];
  let offset = 0;
  for (const token of tokenText) {
    const end = offset + token.text.length;
    const color = token.style
      ? (palette.syntax[token.style] ?? palette.foreground)
      : palette.foreground;
    runs.push({ start: offset, end, color });
    offset = end;
  }
  return runs;
}

function baselineMaterializeCells(
  cells: DiffLineRow["cells"],
  file: ParsedDiffFile,
  gutterWidth: number,
  input: BuildDiffDocumentModelInput,
): DiffLineRow["cells"] {
  const availableWidth = Math.max(
    input.measureText.measure("M"),
    input.viewportWidth / cells.length - gutterWidth - CODE_HORIZONTAL_PADDING,
  );
  return cells.map((cell) => {
    if (!cell || cell.fragments.length > 0) return cell;
    const sourceLine =
      file.hunks[cell.sourceIdentity.hunkIndex]!.lines[cell.sourceIdentity.lineIndex]!;
    const tokenText = cell.type === "header" ? [] : compactHighlightTokens(sourceLine.tokens ?? []);
    const fragments = measureFragments({
      text: cell.content,
      availableWidth,
      wrapLines: input.wrapLines,
      lineHeight: input.typography.lineHeight,
      measureText: input.measureText,
    });
    return {
      type: cell.type,
      content: cell.content,
      lineNumber: cell.lineNumber,
      tokens: baselineTokenRuns(tokenText, input.palette),
      fragments,
      reviewTarget: cell.reviewTarget,
      sourceIdentity: cell.sourceIdentity,
    };
  }) as DiffLineRow["cells"];
}

function baselineBuildDiffDocumentModel(input: BuildDiffDocumentModelInput): DiffDocumentModel {
  const rows: DiffRow[] = [];
  const files: DiffFileSection[] = [];
  const collapsedGutterWidth = lineNumberGutterWidth(0, input.typography.size);
  const currentReviewGeometryKey = reviewGeometryKey(input.reviewActions);
  let documentTop = 0;

  for (let fileIndex = 0; fileIndex < input.files.length; fileIndex++) {
    const file = input.files[fileIndex]!;
    const fileTop = documentTop;
    const isCollapsed = input.collapsedFilePaths.has(file.path);
    documentTop += FILE_HEADER_HEIGHT;
    const bodyTop = documentTop;
    const rowStart = rows.length;
    let gutterWidth = collapsedGutterWidth;
    let maximumHorizontalOverflow = 0;

    if (!isCollapsed) {
      let maxLine = 0;
      for (const hunk of file.hunks) {
        maxLine = Math.max(maxLine, hunk.oldStart + hunk.oldCount, hunk.newStart + hunk.newCount);
      }
      gutterWidth = lineNumberGutterWidth(maxLine, input.typography.size);

      const lines = baselineGeometryLines(
        baselineLineSources(file, input.layout, false),
        input,
        gutterWidth,
      );
      const fileBottom =
        bodyTop + lines.reduce((height, line) => height + line.height, 0) + DIFF_BODY_BORDER_HEIGHT;
      const measureWidth = !input.wrapLines && baselineIntersectsWindow(input, fileTop, fileBottom);
      let top = bodyTop;
      for (const line of lines) {
        const shouldMaterialize =
          baselineIntersectsWindow(input, top, top + line.height) ||
          (input.materializationAnchor?.kind === "text" &&
            input.materializationAnchor.path === file.path &&
            line.cells.some(
              (cell) =>
                cell &&
                baselineSameSourceIdentity(
                  cell.sourceIdentity,
                  input.materializationAnchor!.kind === "text"
                    ? input.materializationAnchor!.sourceIdentity
                    : { hunkIndex: -1, lineIndex: -1, side: "new" },
                ),
            ));
        const cells = shouldMaterialize
          ? baselineMaterializeCells(line.cells, file, gutterWidth, input)
          : line.cells;
        const columnWidth = input.viewportWidth / cells.length;
        if (measureWidth) {
          for (const cell of cells) {
            if (!cell) continue;
            const width =
              cell.fragments.length > 0
                ? Math.max(0, ...cell.fragments.map((part) => part.width))
                : input.measureText.measure(cell.content.replace(/\t/g, "    "));
            maximumHorizontalOverflow = Math.max(
              maximumHorizontalOverflow,
              gutterWidth + CODE_HORIZONTAL_PADDING + width - columnWidth,
            );
          }
        }
        const textHeight = Math.max(
          input.typography.lineHeight,
          ...cells.map((cell) => (cell?.fragments.length ?? 1) * input.typography.lineHeight),
        );
        const height = shouldMaterialize ? textHeight + line.reviewHeight : line.height;
        rows.push({
          kind: "line",
          index: rows.length,
          fileIndex,
          path: file.path,
          top,
          height,
          cells,
          reviewHeight: line.reviewHeight,
        });
        top += height;
      }
      documentTop = top + DIFF_BODY_BORDER_HEIGHT;
    }

    files.push({
      file,
      fileIndex,
      path: file.path,
      top: fileTop,
      headerHeight: FILE_HEADER_HEIGHT,
      bodyTop,
      bodyHeight: documentTop - bodyTop,
      bottom: documentTop,
      gutterWidth,
      contentWidth: input.wrapLines
        ? input.viewportWidth
        : input.viewportWidth + Math.max(0, maximumHorizontalOverflow),
      rowStart,
      rowEnd: rows.length,
      isCollapsed,
    });
  }

  return {
    files,
    rows,
    height: documentTop,
    lineHeight: input.typography.lineHeight,
    layout: input.layout,
    wrapLines: input.wrapLines,
    viewportWidth: input.viewportWidth,
    reviewGeometryKey: currentReviewGeometryKey,
  };
}

function baselineResolveScrollAnchor(model: DiffDocumentModel, anchor: DiffScrollAnchor): number {
  const file = model.files.find((candidate) => candidate.path === anchor.path);
  if (!file) return 0;
  if (anchor.kind === "header") return Math.max(0, file.top - anchor.viewportDelta);
  const row = model.rows
    .slice(file.rowStart, file.rowEnd)
    .find(
      (candidate) =>
        candidate.kind === "line" &&
        candidate.cells.some(
          (cell) => cell && baselineSameSourceIdentity(cell.sourceIdentity, anchor.sourceIdentity),
        ),
    );
  if (!row || row.kind !== "line") return Math.max(0, file.top - anchor.viewportDelta);
  const cell = row.cells.find(
    (candidate) =>
      candidate && baselineSameSourceIdentity(candidate.sourceIdentity, anchor.sourceIdentity),
  );
  if (!cell) return Math.max(0, row.top - anchor.viewportDelta);
  const fragment =
    cell.fragments.find(
      (candidate) => candidate.start <= anchor.cellOffset && anchor.cellOffset < candidate.end,
    ) ??
    cell.fragments.at(-1) ??
    baselineEstimatedFragment(
      cell,
      baselineEstimatedVisualLine(cell, anchor.cellOffset),
      model.lineHeight,
    );
  return Math.max(0, row.top + fragment.top - anchor.viewportDelta);
}

// ---------------------------------------------------------------------------
// Synthetic multi-file diff corpus: 50 files × 200 lines = 10,000 lines
// ---------------------------------------------------------------------------

function makeCorpus(fileCount: number, linesPerFile: number): ParsedDiffFile[] {
  const files: ParsedDiffFile[] = [];
  const hunksPerFile = 4;
  const linesPerHunk = Math.floor(linesPerFile / hunksPerFile);

  for (let f = 0; f < fileCount; f += 1) {
    const hunks: ParsedDiffFile["hunks"] = [];
    let additions = 0;
    let deletions = 0;

    for (let h = 0; h < hunksPerFile; h += 1) {
      const oldStart = h * 100 + 1;
      const newStart = h * 105 + 1;
      const lines: ParsedDiffFile["hunks"][number]["lines"] = [
        {
          type: "header",
          content: `@@ -${oldStart},${linesPerHunk} +${newStart},${linesPerHunk} @@ export function handler_${f}_${h}()`,
        },
      ];

      for (let l = 1; l < linesPerHunk; l += 1) {
        const mod = l % 10;
        const hasTab = l % 4 === 0;
        const indent = hasTab ? "\t\t" : "    ";
        if (mod === 3 || mod === 4) {
          deletions += 1;
          lines.push({
            type: "remove",
            content: `${indent}const oldValue_${l} = computeLegacyResult(ctx, file_${f}, hunk_${h}, ${l});`,
          });
        } else if (mod === 5 || mod === 6 || mod === 7) {
          additions += 1;
          lines.push({
            type: "add",
            content: `${indent}const nextValue_${l} = computeOptimizedResult(ctx, file_${f}, hunk_${h}, ${l}, { fastPath: true });`,
          });
        } else {
          lines.push({
            type: "context",
            content: `${indent}return validateState(state, "${f}/${h}/${l}", options.strictMode ?? false);`,
          });
        }
      }

      hunks.push({
        oldStart,
        oldCount: linesPerHunk,
        newStart,
        newCount: linesPerHunk,
        lines,
      });
    }

    files.push({
      path: `packages/app/src/features/module-${String(f).padStart(2, "0")}/component.ts`,
      isNew: false,
      isDeleted: false,
      additions,
      deletions,
      status: "ok",
      hunks,
    });
  }

  return files;
}

const palette: BuildDiffDocumentModelInput["palette"] = {
  surface: "#0d1117",
  headerSurface: "#161b22",
  border: "#30363d",
  foreground: "#c9d1d9",
  foregroundMuted: "#8b949e",
  addition: "#3fb950",
  deletion: "#f85149",
  additionBackground: "#12261e",
  deletionBackground: "#2d1619",
  emptyBackground: "#161b22",
  selection: "#264f78",
  headerActiveSurface: "#1f242c",
  headerBorder: "#30363d",
  statusSuccess: "#3fb950",
  statusDanger: "#f85149",
  statusWarning: "#d29922",
  syntax: { keyword: "#ff7b72", string: "#a5d6ff" },
};

const simpleMeasurer: TextMeasurer = {
  measure(text: string): number {
    return text.length * 7.2;
  },
};

function makeModelInput(
  files: ParsedDiffFile[],
  layout: "unified" | "split",
  wrapLines: boolean,
): BuildDiffDocumentModelInput {
  return {
    files,
    collapsedFilePaths: new Set(),
    layout,
    wrapLines,
    viewportWidth: 1120,
    typography: { family: "monospace", size: 12, lineHeight: 18 },
    measureText: simpleMeasurer,
    palette,
    labels: { binary: "Binary file", tooLarge: "File too large" },
    materializationWindow: { top: 0, height: 900 },
  };
}

// ---------------------------------------------------------------------------
// Equivalence assertions
// ---------------------------------------------------------------------------

const corpus = makeCorpus(50, 200);

for (const file of corpus.slice(0, 5)) {
  assert.deepEqual(
    buildNumberedDiffHunks(file),
    baselineBuildNumberedDiffHunks(file),
    "buildNumberedDiffHunks mismatch",
  );
  assert.deepEqual(
    buildUnifiedDiffLines(file),
    baselineBuildUnifiedDiffLines(file),
    "buildUnifiedDiffLines mismatch",
  );
  assert.deepEqual(
    buildSplitDiffRows(file),
    baselineBuildSplitDiffRows(file),
    "buildSplitDiffRows mismatch",
  );
}

for (const layout of ["unified", "split"] as const) {
  for (const wrapLines of [true, false]) {
    const input = makeModelInput(corpus.slice(0, 6), layout, wrapLines);
    const baseline = baselineBuildDiffDocumentModel(input);
    const optimized = buildDiffDocumentModel(input);
    assert.deepEqual(
      optimized,
      baseline,
      `buildDiffDocumentModel mismatch (${layout}, wrap=${wrapLines})`,
    );
  }
}

const splitModel = buildDiffDocumentModel(makeModelInput(corpus, "split", true));
const testAnchors: DiffScrollAnchor[] = [
  {
    kind: "text",
    path: corpus[0]!.path,
    sourceIdentity: { hunkIndex: 3, lineIndex: 45, side: "new" },
    cellOffset: 10,
    viewportDelta: 12,
  },
  {
    kind: "text",
    path: corpus[25]!.path,
    sourceIdentity: { hunkIndex: 2, lineIndex: 35, side: "old" },
    cellOffset: 4,
    viewportDelta: -8,
  },
  {
    kind: "text",
    path: corpus[49]!.path,
    sourceIdentity: { hunkIndex: 3, lineIndex: 48, side: "new" },
    cellOffset: 24,
    viewportDelta: 0,
  },
  {
    kind: "header",
    path: corpus[40]!.path,
    viewportDelta: 5,
  },
];

for (const anchor of testAnchors) {
  assert.deepEqual(
    resolveScrollAnchor(splitModel, anchor),
    baselineResolveScrollAnchor(splitModel, anchor),
    `resolveScrollAnchor mismatch for ${anchor.path}`,
  );
}

// ---------------------------------------------------------------------------
// Paired benchmark runner
// ---------------------------------------------------------------------------

function percentile(sorted: number[], p: number): number {
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[index]!;
}

function benchmarkPaired(
  name: string,
  samples: number,
  baselineFn: () => unknown,
  optimizedFn: () => unknown,
): void {
  // Warmup
  for (let i = 0; i < 3; i += 1) {
    baselineFn();
    optimizedFn();
  }

  const baseTimes: number[] = [];
  const optTimes: number[] = [];

  for (let i = 0; i < samples; i += 1) {
    const runOptFirst = i % 2 === 1;
    if (runOptFirst) {
      const t0 = performance.now();
      optimizedFn();
      const t1 = performance.now();
      baselineFn();
      const t2 = performance.now();
      optTimes.push(t1 - t0);
      baseTimes.push(t2 - t1);
    } else {
      const t0 = performance.now();
      baselineFn();
      const t1 = performance.now();
      optimizedFn();
      const t2 = performance.now();
      baseTimes.push(t1 - t0);
      optTimes.push(t2 - t1);
    }
  }

  baseTimes.sort((a, b) => a - b);
  optTimes.sort((a, b) => a - b);

  const baseMed = percentile(baseTimes, 0.5);
  const baseP95 = percentile(baseTimes, 0.95);
  const optMed = percentile(optTimes, 0.5);
  const optP95 = percentile(optTimes, 0.95);
  const speedup = baseMed / optMed;

  console.log(
    `${name}\n` +
      `  baseline : median=${baseMed.toFixed(3)}ms  p95=${baseP95.toFixed(3)}ms\n` +
      `  optimized: median=${optMed.toFixed(3)}ms  p95=${optP95.toFixed(3)}ms  (${speedup.toFixed(2)}x)`,
  );
}

console.log("Equivalence assertions passed (assert.deepEqual).\n");

benchmarkPaired(
  "buildNumberedDiffHunks (50 files x 200 lines = 10,000 lines)",
  21,
  () => {
    let count = 0;
    for (const file of corpus) count += baselineBuildNumberedDiffHunks(file).length;
    return count;
  },
  () => {
    let count = 0;
    for (const file of corpus) count += buildNumberedDiffHunks(file).length;
    return count;
  },
);

benchmarkPaired(
  "buildUnifiedDiffLines (50 files x 200 lines = 10,000 lines)",
  21,
  () => {
    let count = 0;
    for (const file of corpus) count += baselineBuildUnifiedDiffLines(file).length;
    return count;
  },
  () => {
    let count = 0;
    for (const file of corpus) count += buildUnifiedDiffLines(file).length;
    return count;
  },
);

benchmarkPaired(
  "buildSplitDiffRows (50 files x 200 lines = 10,000 lines)",
  21,
  () => {
    let count = 0;
    for (const file of corpus) count += baselineBuildSplitDiffRows(file).length;
    return count;
  },
  () => {
    let count = 0;
    for (const file of corpus) count += buildSplitDiffRows(file).length;
    return count;
  },
);

const unifiedWrapInput = makeModelInput(corpus, "unified", true);
benchmarkPaired(
  "buildDiffDocumentModel unified wrapped (50 files x 200 lines, viewport window)",
  21,
  () => baselineBuildDiffDocumentModel(unifiedWrapInput),
  () => buildDiffDocumentModel(unifiedWrapInput),
);

const splitWrapInput = makeModelInput(corpus, "split", true);
benchmarkPaired(
  "buildDiffDocumentModel split wrapped (50 files x 200 lines, viewport window)",
  21,
  () => baselineBuildDiffDocumentModel(splitWrapInput),
  () => buildDiffDocumentModel(splitWrapInput),
);

const splitUnwrapInput = makeModelInput(corpus, "split", false);
benchmarkPaired(
  "buildDiffDocumentModel split unwrapped (50 files x 200 lines, viewport window)",
  21,
  () => baselineBuildDiffDocumentModel(splitUnwrapInput),
  () => buildDiffDocumentModel(splitUnwrapInput),
);

benchmarkPaired(
  "resolveScrollAnchor (1,000 lookups across 50 files x 200 lines)",
  21,
  () => {
    let sum = 0;
    for (let i = 0; i < 1000; i += 1) {
      sum += baselineResolveScrollAnchor(splitModel, testAnchors[i % testAnchors.length]!);
    }
    return sum;
  },
  () => {
    let sum = 0;
    for (let i = 0; i < 1000; i += 1) {
      sum += resolveScrollAnchor(splitModel, testAnchors[i % testAnchors.length]!);
    }
    return sum;
  },
);
