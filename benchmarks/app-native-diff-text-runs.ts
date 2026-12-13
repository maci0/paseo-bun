import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  DIFF_BODY_BORDER_HEIGHT,
  expandedBodyBorderTop,
  fragmentTextForRange,
  visibleFileRange,
} from "../paseo/packages/app/src/git/diff-document/model";
import {
  nativeTextRuns,
  type NativeTextRun,
} from "../paseo/packages/app/src/git/diff-document/native-text-runs";
import type {
  DiffCell,
  DiffFileSection,
  DiffFragment,
  DiffGrapheme,
  DiffTokenRun,
} from "../paseo/packages/app/src/git/diff-document/types";

// --- Baseline implementations (pre-optimization) ---

function baselineNativeTextRuns(cell: DiffCell, fragment: DiffFragment): NativeTextRun[] {
  return cell.tokens.flatMap((token) => {
    const start = Math.max(fragment.start, token.start);
    const end = Math.min(fragment.end, token.end);
    if (end <= start) return [];
    let left = 0;
    for (const grapheme of fragment.graphemes) {
      if (grapheme.end <= start) left += grapheme.width;
    }
    return [{ color: token.color, left, text: fragmentTextForRange(fragment, start, end) }];
  });
}

function baselineVisibleBorderYs(
  files: readonly DiffFileSection[],
  scrollTop: number,
  viewportHeight: number,
): number[] {
  const ys: number[] = [];
  for (const file of files) {
    const borderTop = expandedBodyBorderTop(file);
    const isVisible =
      borderTop !== null &&
      borderTop < scrollTop + viewportHeight &&
      borderTop + DIFF_BODY_BORDER_HEIGHT > scrollTop;
    if (!isVisible) continue;
    ys.push(borderTop - scrollTop);
  }
  return ys;
}

function optimizedVisibleBorderYs(
  files: readonly DiffFileSection[],
  scrollTop: number,
  viewportHeight: number,
): number[] {
  const ys: number[] = [];
  const viewportBottom = scrollTop + viewportHeight;
  const fileRange = visibleFileRange(files, scrollTop, viewportHeight);
  for (let fileIndex = fileRange.start; fileIndex < fileRange.end; fileIndex += 1) {
    const file = files[fileIndex];
    if (!file) continue;
    const borderTop = expandedBodyBorderTop(file);
    const isVisible =
      borderTop !== null &&
      borderTop < viewportBottom &&
      borderTop + DIFF_BODY_BORDER_HEIGHT > scrollTop;
    if (!isVisible) continue;
    ys.push(borderTop - scrollTop);
  }
  return ys;
}

// --- Workload generators ---

function buildSyntaxDenseLines(
  lineCount: number,
  tokensPerLine: number,
): Array<{ cell: DiffCell; fragment: DiffFragment }> {
  const colors = ["#c678dd", "#61afef", "#98c379", "#e5c07b", "#e06c75", "#abb2bf"];
  const samples: Array<{ cell: DiffCell; fragment: DiffFragment }> = [];

  for (let lineIndex = 0; lineIndex < lineCount; lineIndex += 1) {
    const tokens: DiffTokenRun[] = [];
    const graphemes: DiffGrapheme[] = [];
    let offset = 0;
    let totalWidth = 0;
    let text = "";

    for (let t = 0; t < tokensPerLine; t += 1) {
      const tokenText =
        t % 4 === 0 ? `const` : t % 4 === 1 ? ` v${t}` : t % 4 === 2 ? ` = fn(` : `arg${t}), `;
      const tokenStart = offset;
      for (const ch of tokenText) {
        const width = 7.2 + (offset % 4) * 0.15;
        graphemes.push({ start: offset, end: offset + ch.length, text: ch, width });
        totalWidth += width;
        offset += ch.length;
        text += ch;
      }
      tokens.push({
        start: tokenStart,
        end: offset,
        color: colors[(t + lineIndex) % colors.length]!,
      });
    }

    const fragment: DiffFragment = {
      start: 0,
      end: offset,
      text,
      width: totalWidth,
      top: 0,
      baseline: 14,
      graphemes,
    };
    const cell: DiffCell = {
      type: "context",
      content: text,
      lineNumber: lineIndex + 1,
      tokens,
      fragments: [fragment],
      reviewTarget: null,
      sourceIdentity: { hunkIndex: 0, lineIndex: lineIndex + 1, side: "new" },
    };
    samples.push({ cell, fragment });
  }

  return samples;
}

function buildMultiFileSections(fileCount: number): {
  files: DiffFileSection[];
  totalHeight: number;
} {
  const files: DiffFileSection[] = [];
  let top = 0;
  for (let i = 0; i < fileCount; i += 1) {
    const isCollapsed = i % 6 === 0;
    const headerHeight = 30;
    const bodyHeight = isCollapsed ? 0 : 180 + (i % 5) * 90;
    const bodyTop = top + headerHeight;
    const bottom = bodyTop + bodyHeight;
    files.push({
      file: {
        path: `packages/app/src/module-${i}/file-${i}.ts`,
        status: "ok",
        isNew: false,
        isDeleted: false,
        additions: 12,
        deletions: 4,
        hunks: [],
      },
      fileIndex: i,
      path: `packages/app/src/module-${i}/file-${i}.ts`,
      top,
      headerHeight,
      bodyTop,
      bodyHeight,
      bottom,
      gutterWidth: 44,
      contentWidth: 640,
      rowStart: i * 10,
      rowEnd: i * 10 + (isCollapsed ? 0 : 10),
      isCollapsed,
    });
    top = bottom;
  }
  return { files, totalHeight: top };
}

// --- Timing helper ---

function benchMedianMs(fn: () => void, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i += 1) {
    fn();
  }
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

// --- Paired benchmarks ---

const denseLines = buildSyntaxDenseLines(200, 200);
const { files: files1000, totalHeight } = buildMultiFileSections(1_000);
const viewportHeight = 800;
const scrollPositions = Array.from({ length: 1_000 }, (_, i) =>
  Math.floor((i / 999) * Math.max(0, totalHeight - viewportHeight)),
);

interface Scenario {
  label: string;
  runBase: () => unknown;
  runOpt: () => unknown;
  warmup: number;
  runs: number;
}

const scenarios: Scenario[] = [
  {
    label: "nativeTextRuns (200 lines × 200 tokens)",
    runBase: () => denseLines.map(({ cell, fragment }) => baselineNativeTextRuns(cell, fragment)),
    runOpt: () => denseLines.map(({ cell, fragment }) => nativeTextRuns(cell, fragment)),
    warmup: 2,
    runs: 9,
  },
  {
    label: "viewport border scan (1,000 files × 1,000 frames)",
    runBase: () =>
      scrollPositions.map((scrollTop) =>
        baselineVisibleBorderYs(files1000, scrollTop, viewportHeight),
      ),
    runOpt: () =>
      scrollPositions.map((scrollTop) =>
        optimizedVisibleBorderYs(files1000, scrollTop, viewportHeight),
      ),
    warmup: 3,
    runs: 11,
  },
];

console.log("App Native Diff Text Runs & Border Scan Benchmark (median ms)");
console.log("=".repeat(98));

for (const scenario of scenarios) {
  const baseOut = scenario.runBase();
  const optOut = scenario.runOpt();
  assert.deepEqual(optOut, baseOut, `Result mismatch for ${scenario.label}`);

  const baseMs = benchMedianMs(
    () => {
      scenario.runBase();
    },
    scenario.warmup,
    scenario.runs,
  );
  const optMs = benchMedianMs(
    () => {
      scenario.runOpt();
    },
    scenario.warmup,
    scenario.runs,
  );
  const speedup = baseMs / optMs;

  console.log(
    `${scenario.label.padEnd(52)} | base: ${baseMs.toFixed(2).padStart(7)}ms | opt: ${optMs
      .toFixed(3)
      .padStart(7)}ms | ${speedup.toFixed(1).padStart(7)}x`,
  );
}
