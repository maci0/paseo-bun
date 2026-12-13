import assert from "node:assert/strict";
import { findClusterBreak } from "../paseo/node_modules/@marijn/find-cluster-break/src/index.js";
import {
  orderedSelection,
  selectionRectangles,
} from "../paseo/packages/app/src/git/diff-document/hit-testing";
import {
  fragmentWidthForRange,
  measureFragments,
} from "../paseo/packages/app/src/git/diff-document/model";
import {
  advancesFor,
  createAdditiveAdvances,
  createChunkedWidthMeasurer,
  createMeasuredAdvances,
  requiresShaping,
} from "../paseo/packages/app/src/git/diff-document/text-measurement";
import type {
  DiffCell,
  DiffCharacterPosition,
  DiffDocumentModel,
  DiffFragment,
  DiffGrapheme,
  DiffLineRow,
  DiffSelection,
  TextMeasurer,
} from "../paseo/packages/app/src/git/diff-document/types";

const CODE_LEFT_PADDING = 8;
const TAB_SIZE = 4;

interface BaselineSelectedCellRange {
  cell: DiffCell;
  cellIndex: number;
  rowIndex: number;
  start: number;
  end: number;
}

function baselineCompareCell(
  left: Pick<DiffCharacterPosition, "rowIndex" | "cellIndex">,
  right: Pick<DiffCharacterPosition, "rowIndex" | "cellIndex">,
): number {
  return left.rowIndex - right.rowIndex || left.cellIndex - right.cellIndex;
}

/** Exact pre-optimization selectionRectangles from hit-testing.ts (no visibleRowRange clamping). */
function baselineSelectionRectangles(input: {
  model: DiffDocumentModel;
  selection: DiffSelection;
}) {
  const { start, end } = orderedSelection(input.selection);
  const sameSplitSide = input.model.layout === "split" && start.cellIndex === end.cellIndex;
  const ranges: BaselineSelectedCellRange[] = [];
  for (let rowIndex = start.rowIndex; rowIndex <= end.rowIndex; rowIndex += 1) {
    const row = input.model.rows[rowIndex];
    if (!row || row.kind !== "line") continue;
    row.cells.forEach((cell, cellIndex) => {
      if (!cell || (sameSplitSide && cellIndex !== start.cellIndex)) return;
      const position = { rowIndex, cellIndex };
      if (baselineCompareCell(position, start) < 0 || baselineCompareCell(position, end) > 0) {
        return;
      }
      const rangeStart =
        rowIndex === start.rowIndex && cellIndex === start.cellIndex ? start.sourceOffset : 0;
      const rangeEnd =
        rowIndex === end.rowIndex && cellIndex === end.cellIndex
          ? end.sourceOffset
          : cell.content.length;
      ranges.push({ cell, cellIndex, rowIndex, start: rangeStart, end: rangeEnd });
    });
  }

  const rectangles = [];
  for (const range of ranges) {
    const row = input.model.rows[range.rowIndex];
    if (!row || row.kind !== "line") continue;
    const file = input.model.files[row.fileIndex];
    if (!file) continue;
    const columnWidth = input.model.viewportWidth / row.cells.length;
    const cell = range.cell;
    for (const fragment of cell.fragments) {
      const partStart = Math.max(fragment.start, range.start);
      const partEnd = Math.min(fragment.end, range.end);
      if (partEnd <= partStart) continue;
      const before = fragmentWidthForRange(fragment, fragment.start, partStart);
      const selected = fragmentWidthForRange(fragment, partStart, partEnd);
      rectangles.push({
        x: range.cellIndex * columnWidth + file.gutterWidth + CODE_LEFT_PADDING + before,
        y: row.top + fragment.top,
        width: selected,
        height: input.model.lineHeight,
        fileIndex: row.fileIndex,
        clipX: range.cellIndex * columnWidth + file.gutterWidth + CODE_LEFT_PADDING,
        clipWidth: columnWidth - file.gutterWidth - CODE_LEFT_PADDING,
      });
    }
  }
  return rectangles;
}

function baselineSegmentGraphemes(text: string): Array<Omit<DiffGrapheme, "width">> {
  const segments: Array<Omit<DiffGrapheme, "width">> = [];
  let column = 0;
  for (let index = 0; index < text.length; ) {
    const end = findClusterBreak(text, index);
    const segment = text.slice(index, end);
    const isTab = segment === "\t";
    const spaces = isTab ? TAB_SIZE - (column % TAB_SIZE) : 0;
    const displayText = isTab ? " ".repeat(spaces) : segment;
    segments.push({
      start: index,
      end,
      text: displayText,
    });
    column += isTab ? spaces : 1;
    index = end;
  }
  return segments;
}

function baselineMeasureGraphemeSlice(
  graphemes: Array<Omit<DiffGrapheme, "width">>,
  startIndex: number,
  endIndex: number,
  measureText: TextMeasurer,
): { graphemes: DiffGrapheme[]; width: number } {
  const segments = graphemes.slice(startIndex, endIndex);
  const displayGraphemes = segments.map((segment) => segment.text);
  const advances = advancesFor(measureText)(displayGraphemes);
  return {
    graphemes: segments.map((segment, index) => ({
      start: segment.start,
      end: segment.end,
      text: segment.text,
      width: (advances[index] ?? 0) - (advances[index - 1] ?? 0),
    })),
    width: advances.at(-1) ?? 0,
  };
}

function baselineCreateFragment(
  graphemes: Array<Omit<DiffGrapheme, "width">>,
  startIndex: number,
  endIndex: number,
  visualIndex: number,
  lineHeight: number,
  measureText: TextMeasurer,
): DiffFragment {
  const measured = baselineMeasureGraphemeSlice(graphemes, startIndex, endIndex, measureText);
  const fragmentGraphemes = measured.graphemes;
  const start = fragmentGraphemes[0]?.start ?? 0;
  const end = fragmentGraphemes.at(-1)?.end ?? start;
  const top = visualIndex * lineHeight;
  return {
    start,
    end,
    text: fragmentGraphemes.map((grapheme) => grapheme.text).join(""),
    width: measured.width,
    top,
    baseline: top + lineHeight * 0.78,
    graphemes: fragmentGraphemes,
  };
}

/** Exact pre-optimization measureFragments from model.ts. */
function baselineMeasureFragments(input: {
  text: string;
  availableWidth: number;
  wrapLines: boolean;
  lineHeight: number;
  measureText: TextMeasurer;
}): DiffFragment[] {
  const graphemes = baselineSegmentGraphemes(input.text);
  if (!input.wrapLines || input.text.length === 0) {
    return [
      baselineCreateFragment(
        graphemes,
        0,
        graphemes.length,
        0,
        input.lineHeight,
        input.measureText,
      ),
    ];
  }
  const fragments: DiffFragment[] = [];
  const displayGraphemes = graphemes.map((grapheme) => grapheme.text);
  const measureWidth =
    input.measureText.measureWidth?.bind(input.measureText) ??
    ((slice: readonly string[]) => advancesFor(input.measureText)(slice).at(-1) ?? 0);
  const shaped = requiresShaping(input.text);
  let graphemeIndex = 0;
  while (graphemeIndex < graphemes.length) {
    let low = graphemeIndex + 1;
    let high = Math.min(graphemes.length, graphemeIndex + 64);
    let fitting = low;
    if (!shaped || high < graphemes.length) {
      while (measureWidth(displayGraphemes.slice(graphemeIndex, high)) <= input.availableWidth) {
        fitting = high;
        low = high + 1;
        if (high === graphemes.length) break;
        high = Math.min(graphemes.length, graphemeIndex + (high - graphemeIndex) * 2);
      }
    }
    while (low <= high) {
      const middle = (low + high) >>> 1;
      const width = measureWidth(displayGraphemes.slice(graphemeIndex, middle));
      if (width <= input.availableWidth || middle === graphemeIndex + 1) {
        fitting = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    fragments.push(
      baselineCreateFragment(
        graphemes,
        graphemeIndex,
        fitting,
        fragments.length,
        input.lineHeight,
        input.measureText,
      ),
    );
    graphemeIndex = fitting;
  }
  return fragments;
}

function measureGlyphWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    width += cp > 0x7e ? 14 : ch === "i" || ch === "l" || ch === "." ? 6 : 8;
  }
  return width;
}

function createWebLikeMeasurer(): TextMeasurer {
  const additive = createAdditiveAdvances(measureGlyphWidth);
  return {
    measure: measureGlyphWidth,
    measureAdvances: createMeasuredAdvances(measureGlyphWidth),
    measureWidth: createChunkedWidthMeasurer((graphemes) => {
      const text = graphemes.join("");
      return requiresShaping(text) ? measureGlyphWidth(text) : (additive(graphemes).at(-1) ?? 0);
    }),
  };
}

function buildLargeSelectionModel(rowCount: number): DiffDocumentModel {
  const lineHeight = 18;
  const content = "export function renderDiffLine(rowIndex: number, viewportWidth: number): void {";
  const graphemes: DiffGrapheme[] = Array.from(content, (text, index) => ({
    start: index,
    end: index + 1,
    text,
    width: 8,
  }));
  const fragment: DiffFragment = {
    start: 0,
    end: content.length,
    text: content,
    width: content.length * 8,
    top: 0,
    baseline: lineHeight * 0.78,
    graphemes,
  };
  const rows: DiffLineRow[] = Array.from({ length: rowCount }, (_, index) => ({
    kind: "line",
    index,
    fileIndex: 0,
    path: "src/large-diff.ts",
    top: 30 + index * lineHeight,
    height: lineHeight,
    reviewHeight: 0,
    cells: [
      {
        type: "add",
        content,
        lineNumber: index + 1,
        tokens: [],
        fragments: [fragment],
        reviewTarget: null,
        sourceIdentity: { hunkIndex: 0, lineIndex: index, side: "new" },
      },
    ],
  }));
  return {
    files: [
      {
        file: {
          path: "src/large-diff.ts",
          isNew: false,
          isDeleted: false,
          additions: rowCount,
          deletions: 0,
          hunks: [],
        },
        fileIndex: 0,
        path: "src/large-diff.ts",
        top: 0,
        headerHeight: 30,
        bodyTop: 30,
        bodyHeight: rowCount * lineHeight,
        bottom: 30 + rowCount * lineHeight,
        gutterWidth: 48,
        contentWidth: 960,
        rowStart: 0,
        rowEnd: rowCount,
        isCollapsed: false,
      },
    ],
    rows,
    height: 30 + rowCount * lineHeight,
    lineHeight,
    layout: "unified",
    wrapLines: false,
    viewportWidth: 960,
    reviewGeometryKey: "",
  };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function benchmarkPaired(
  label: string,
  iterations: number,
  runBaseline: () => void,
  runOptimized: () => void,
): void {
  // Warm up JIT
  for (let i = 0; i < 3; i += 1) {
    runBaseline();
    runOptimized();
  }

  const baseSamples: number[] = [];
  const optSamples: number[] = [];
  for (let i = 0; i < iterations; i += 1) {
    if (i % 2 === 0) {
      const t0 = performance.now();
      runBaseline();
      const t1 = performance.now();
      runOptimized();
      const t2 = performance.now();
      baseSamples.push(t1 - t0);
      optSamples.push(t2 - t1);
    } else {
      const t0 = performance.now();
      runOptimized();
      const t1 = performance.now();
      runBaseline();
      const t2 = performance.now();
      optSamples.push(t1 - t0);
      baseSamples.push(t2 - t1);
    }
  }

  const baseMedian = median(baseSamples);
  const optMedian = median(optSamples);
  const speedup = optMedian > 0 ? baseMedian / optMedian : Number.POSITIVE_INFINITY;
  console.log(`\n=== ${label} ===`);
  console.log(
    `baseline median: ${baseMedian.toFixed(3)} ms | optimized median: ${optMedian.toFixed(3)} ms | speedup: ${speedup.toFixed(1)}x`,
  );
}

// 1. selectionRectangles: 10,000 selected rows, 40 visible rows
{
  const ROW_COUNT = 10_000;
  const VISIBLE_START = 4_000;
  const VISIBLE_END = 4_040;
  const model = buildLargeSelectionModel(ROW_COUNT);
  const selection: DiffSelection = {
    anchor: { fileIndex: 0, rowIndex: 0, cellIndex: 0, side: "new", sourceOffset: 0 },
    focus: {
      fileIndex: 0,
      rowIndex: ROW_COUNT - 1,
      cellIndex: 0,
      side: "new",
      sourceOffset:
        model.rows[ROW_COUNT - 1]!.kind === "line"
          ? model.rows[ROW_COUNT - 1]!.cells[0]!.content.length
          : 0,
    },
  };
  const visibleRowRange = { start: VISIBLE_START, end: VISIBLE_END };

  // Verify exact equivalence
  const baselineFull = baselineSelectionRectangles({ model, selection });
  const optFull = selectionRectangles({ model, selection });
  assert.deepEqual(optFull, baselineFull, "unclamped selectionRectangles must match baseline");

  const visibleTopMin = model.rows[VISIBLE_START]!.top;
  const lastRow = model.rows[VISIBLE_END - 1]!;
  const visibleBottomMax = lastRow.top + lastRow.height;
  const baselineVisible = baselineFull.filter(
    (rect) => rect.y >= visibleTopMin && rect.y + rect.height <= visibleBottomMax,
  );
  const optVisible = selectionRectangles({ model, selection, visibleRowRange });
  assert.deepEqual(
    optVisible,
    baselineVisible,
    "clamped selectionRectangles must match filtered baseline",
  );
  assert.equal(optVisible.length, VISIBLE_END - VISIBLE_START);

  benchmarkPaired(
    "selectionRectangles (10k selected rows, 40 visible rows, 10 frames/iter)",
    15,
    () => {
      for (let frame = 0; frame < 10; frame += 1) {
        baselineSelectionRectangles({ model, selection });
      }
    },
    () => {
      for (let frame = 0; frame < 10; frame += 1) {
        selectionRectangles({ model, selection, visibleRowRange });
      }
    },
  );
}

// 2. measureFragments: wrapped ASCII + Unicode long diff lines
{
  const asciiLines = Array.from({ length: 60 }, (_, index) =>
    `${index % 3 === 0 ? "\t\t" : "  "}const segment_${index} = computeLayoutGeometry(viewportWidth, scrollOffset, gutterWidth, lineHeight, horizontalPadding); `.repeat(
      6,
    ),
  );
  const unicodeLines = Array.from({ length: 40 }, (_, index) =>
    `  const label_${index} = "Diff 差分表示 👨‍👩‍👧‍👦 café e\u0301 item_${index}"; // render => check === ok `.repeat(
      4,
    ),
  );

  const simpleMeasurer: TextMeasurer = { measure: measureGlyphWidth };
  const webLikeMeasurer = createWebLikeMeasurer();

  // Verify exact equivalence across all ASCII and Unicode lines
  for (const line of asciiLines) {
    assert.deepEqual(
      measureFragments({
        text: line,
        availableWidth: 320,
        wrapLines: true,
        lineHeight: 18,
        measureText: simpleMeasurer,
      }),
      baselineMeasureFragments({
        text: line,
        availableWidth: 320,
        wrapLines: true,
        lineHeight: 18,
        measureText: simpleMeasurer,
      }),
      "ASCII simpleMeasurer measureFragments must match baseline",
    );
    assert.deepEqual(
      measureFragments({
        text: line,
        availableWidth: 320,
        wrapLines: true,
        lineHeight: 18,
        measureText: webLikeMeasurer,
      }),
      baselineMeasureFragments({
        text: line,
        availableWidth: 320,
        wrapLines: true,
        lineHeight: 18,
        measureText: webLikeMeasurer,
      }),
      "ASCII webLikeMeasurer measureFragments must match baseline",
    );
  }

  for (const line of unicodeLines) {
    assert.deepEqual(
      measureFragments({
        text: line,
        availableWidth: 320,
        wrapLines: true,
        lineHeight: 18,
        measureText: webLikeMeasurer,
      }),
      baselineMeasureFragments({
        text: line,
        availableWidth: 320,
        wrapLines: true,
        lineHeight: 18,
        measureText: webLikeMeasurer,
      }),
      "Unicode webLikeMeasurer measureFragments must match baseline",
    );
  }

  benchmarkPaired(
    "measureFragments (60 wrapped long ASCII lines, default { measure })",
    15,
    () => {
      for (const line of asciiLines) {
        baselineMeasureFragments({
          text: line,
          availableWidth: 320,
          wrapLines: true,
          lineHeight: 18,
          measureText: simpleMeasurer,
        });
      }
    },
    () => {
      for (const line of asciiLines) {
        measureFragments({
          text: line,
          availableWidth: 320,
          wrapLines: true,
          lineHeight: 18,
          measureText: simpleMeasurer,
        });
      }
    },
  );

  benchmarkPaired(
    "measureFragments (60 wrapped long ASCII lines, web-like measurer)",
    15,
    () => {
      for (const line of asciiLines) {
        baselineMeasureFragments({
          text: line,
          availableWidth: 320,
          wrapLines: true,
          lineHeight: 18,
          measureText: webLikeMeasurer,
        });
      }
    },
    () => {
      for (const line of asciiLines) {
        measureFragments({
          text: line,
          availableWidth: 320,
          wrapLines: true,
          lineHeight: 18,
          measureText: webLikeMeasurer,
        });
      }
    },
  );

  benchmarkPaired(
    "measureFragments (40 wrapped long Unicode+emoji+ligature lines, web-like measurer)",
    15,
    () => {
      for (const line of unicodeLines) {
        baselineMeasureFragments({
          text: line,
          availableWidth: 320,
          wrapLines: true,
          lineHeight: 18,
          measureText: webLikeMeasurer,
        });
      }
    },
    () => {
      for (const line of unicodeLines) {
        measureFragments({
          text: line,
          availableWidth: 320,
          wrapLines: true,
          lineHeight: 18,
          measureText: webLikeMeasurer,
        });
      }
    },
  );
}
