import assert from "node:assert/strict";
import { UnicodeGraphemesAddon } from "../paseo/node_modules/@xterm/addon-unicode-graphemes/lib/addon-unicode-graphemes.js";
import { Terminal as HeadlessTerminal } from "../paseo/node_modules/@xterm/headless/lib-headless/xterm-headless.js";
import type {
  IBufferCell,
  IBufferLine,
  Terminal as HeadlessTerminalInstance,
} from "../paseo/node_modules/@xterm/headless/typings/xterm-headless.d.ts";
import {
  createNativeHeadlessTerminal,
  type NativeHeadlessTerminal,
  type NativeHeadlessTerminalInputModeState,
  type NativeHeadlessTerminalOptions,
  type NativeTerminalCell,
  type NativeTerminalWriteData,
  type TerminalBufferBounds,
  type TerminalBufferWindow,
  type TerminalBufferWindowInput,
  type TerminalCellRow,
  type TerminalRowRange,
  type TerminalViewportState,
  type TerminalViewportStateInput,
} from "../paseo/packages/app/src/terminal/native-renderer/headless-terminal-state.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation of createNativeHeadlessTerminal
// ---------------------------------------------------------------------------

interface XtermCoreService {
  decPrivateModes?: {
    applicationCursorKeys?: unknown;
    bracketedPasteMode?: unknown;
    cursorStyle?: unknown;
    cursorBlink?: unknown;
  };
  isCursorHidden?: unknown;
}

interface HeadlessTerminalWithCore {
  _core?: {
    coreService?: XtermCoreService;
    _bufferService?: {
      buffer?: {
        lines?: {
          onTrim?: (listener: (amount: number) => void) => { dispose(): void };
        };
      };
    };
  };
}

interface TerminalCoordinateStorage {
  oldestRow: number;
  trimSubscription: { dispose(): void } | null;
}

function baselineActiveBufferLines(terminal: HeadlessTerminalInstance) {
  return (terminal as unknown as HeadlessTerminalWithCore)._core?._bufferService?.buffer?.lines;
}

function baselineBlankCell(): NativeTerminalCell {
  return { char: " ", width: 1, fg: undefined, bg: undefined };
}

function baselineExtractCell(
  line: IBufferLine | undefined,
  col: number,
  reusableCell: IBufferCell,
): NativeTerminalCell {
  if (!line) {
    return baselineBlankCell();
  }

  const cell = line.getCell(col, reusableCell);
  if (!cell) {
    return baselineBlankCell();
  }

  const fgModeRaw = cell.getFgColorMode();
  const bgModeRaw = cell.getBgColorMode();
  const fgMode = fgModeRaw >> 24;
  const bgMode = bgModeRaw >> 24;
  const fg = fgMode !== 0 ? cell.getFgColor() : undefined;
  const bg = bgMode !== 0 ? cell.getBgColor() : undefined;

  return {
    char: cell.getChars() || " ",
    width: cell.getWidth(),
    fg,
    bg,
    fgMode: fgMode !== 0 ? fgMode : undefined,
    bgMode: bgMode !== 0 ? bgMode : undefined,
    bold: cell.isBold() !== 0,
    italic: cell.isItalic() !== 0,
    underline: cell.isUnderline() !== 0,
    dim: cell.isDim() !== 0,
    inverse: cell.isInverse() !== 0,
    strikethrough: cell.isStrikethrough() !== 0,
  };
}

function baselineExtractRow(
  terminal: HeadlessTerminalInstance,
  row: number,
  reusableCell: IBufferCell,
): TerminalCellRow {
  const line = terminal.buffer.active.getLine(row);
  const rowCells: NativeTerminalCell[] = [];
  for (let col = 0; col < terminal.cols; col += 1) {
    rowCells.push(baselineExtractCell(line, col, reusableCell));
  }
  return rowCells;
}

function baselineExtractBufferWindow(
  terminal: HeadlessTerminalInstance,
  oldestRow: number,
  input: TerminalBufferWindowInput,
): TerminalBufferWindow {
  const rowCount = Math.max(0, Math.floor(input.rowCount));
  const bufferLength = terminal.buffer.active.length;
  const newestRow = oldestRow + bufferLength - 1;
  const startRow = Math.min(Math.max(oldestRow, Math.floor(input.startRow)), newestRow + 1);
  const endRow = Math.min(newestRow + 1, startRow + rowCount);
  const reusableCell = terminal.buffer.active.getNullCell();
  const rows: TerminalCellRow[] = [];
  const wrappedRows: boolean[] = [];

  for (let row = startRow; row < endRow; row += 1) {
    const bufferRow = row - oldestRow;
    const line = terminal.buffer.active.getLine(bufferRow);
    rows.push(baselineExtractRow(terminal, bufferRow, reusableCell));
    wrappedRows.push(line?.isWrapped === true);
  }

  return { startRow, rows, wrappedRows };
}

function baselineRowRange(firstRow: number, rowCount: number): TerminalRowRange {
  return {
    firstRow,
    lastRow: Math.max(firstRow, firstRow + Math.max(1, rowCount) - 1),
  };
}

function baselineExtractBufferBounds(
  terminal: HeadlessTerminalInstance,
  coordinateEpoch: number,
  oldestRow: number,
): TerminalBufferBounds {
  const buffer = terminal.buffer.active;
  const length = Math.max(1, buffer.length);
  const newestRow = oldestRow + length - 1;
  const bottomFirstRow = Math.max(oldestRow, newestRow - terminal.rows + 1);
  const currentFirstRow = Math.min(Math.max(oldestRow, oldestRow + buffer.baseY), bottomFirstRow);

  return {
    rows: terminal.rows,
    cols: terminal.cols,
    oldestRow,
    newestRow,
    coordinateEpoch,
    currentViewport: baselineRowRange(currentFirstRow, terminal.rows),
    bottomViewport: baselineRowRange(bottomFirstRow, terminal.rows),
    cursorRow: oldestRow + buffer.baseY + buffer.cursorY,
    cursorCol: buffer.cursorX,
  };
}

function baselineExtractCursorState(
  terminal: HeadlessTerminalInstance,
  window?: TerminalViewportStateInput,
  oldestRow = 0,
): TerminalViewportState["cursor"] {
  const coreService = (terminal as unknown as HeadlessTerminalWithCore)._core?.coreService;
  const cursorStyle = coreService?.decPrivateModes?.cursorStyle;
  const normalizedCursorStyle =
    cursorStyle === "block" || cursorStyle === "underline" || cursorStyle === "bar"
      ? cursorStyle
      : undefined;
  const cursorBlink =
    typeof coreService?.decPrivateModes?.cursorBlink === "boolean"
      ? coreService.decPrivateModes.cursorBlink
      : undefined;
  const cursorRow = oldestRow + terminal.buffer.active.baseY + terminal.buffer.active.cursorY;
  const relativeCursorRow = window ? cursorRow - window.firstRow : terminal.buffer.active.cursorY;
  const hiddenByWindow = window
    ? relativeCursorRow < 0 || relativeCursorRow >= Math.max(0, Math.floor(window.rowCount))
    : false;
  const hidden = Boolean(coreService?.isCursorHidden) || hiddenByWindow;

  return {
    row: relativeCursorRow,
    col: terminal.buffer.active.cursorX,
    ...(hidden ? { hidden: true } : {}),
    ...(normalizedCursorStyle ? { style: normalizedCursorStyle } : {}),
    ...(typeof cursorBlink === "boolean" ? { blink: cursorBlink } : {}),
  };
}

function baselineExtractInputModeState(
  terminal: HeadlessTerminalInstance,
): NativeHeadlessTerminalInputModeState {
  const coreService = (terminal as unknown as HeadlessTerminalWithCore)._core?.coreService;
  return {
    applicationCursorKeys: coreService?.decPrivateModes?.applicationCursorKeys === true,
    bracketedPaste: coreService?.decPrivateModes?.bracketedPasteMode === true,
  };
}

function baselineExtractViewportState(
  terminal: HeadlessTerminalInstance,
  coordinateEpoch: number,
  oldestRow: number,
  input?: TerminalViewportStateInput,
): TerminalViewportState {
  const bounds = baselineExtractBufferBounds(terminal, coordinateEpoch, oldestRow);
  const rowCount = input ? Math.max(0, Math.floor(input.rowCount)) : terminal.rows;
  const firstRow = input ? input.firstRow : bounds.currentViewport.firstRow;
  const window = baselineExtractBufferWindow(terminal, oldestRow, { startRow: firstRow, rowCount });
  return {
    rows: window.rows.length,
    cols: terminal.cols,
    firstRow: window.startRow,
    oldestRow: bounds.oldestRow,
    newestRow: bounds.newestRow,
    grid: window.rows,
    cursor: baselineExtractCursorState(
      terminal,
      {
        firstRow: window.startRow,
        rowCount: window.rows.length,
      },
      oldestRow,
    ),
  };
}

function createBaselineNativeHeadlessTerminal(
  options: NativeHeadlessTerminalOptions,
): NativeHeadlessTerminal {
  const terminal = new HeadlessTerminal({
    rows: options.rows,
    cols: options.cols,
    scrollback: options.scrollbackLines ?? 1000,
    allowProposedApi: true,
  }) as unknown as HeadlessTerminalInstance;
  if ((options.characterWidths ?? "graphemes") === "graphemes") {
    terminal.loadAddon(new UnicodeGraphemesAddon());
  }
  const decoder = new TextDecoder();
  let coordinateEpoch = 0;
  const coordinateStorage = new Map<object, TerminalCoordinateStorage>();

  function getActiveCoordinateStorage(): TerminalCoordinateStorage {
    const lines = baselineActiveBufferLines(terminal);
    if (!lines) {
      throw new Error("Native terminal buffer storage is unavailable");
    }
    const existing = coordinateStorage.get(lines);
    if (existing) {
      return existing;
    }
    const storage: TerminalCoordinateStorage = { oldestRow: 0, trimSubscription: null };
    storage.trimSubscription =
      lines.onTrim?.((amount) => {
        storage.oldestRow += amount;
      }) ?? null;
    coordinateStorage.set(lines, storage);
    return storage;
  }

  getActiveCoordinateStorage();
  const bufferChangeSubscription = terminal.buffer.onBufferChange(() => {
    coordinateEpoch += 1;
    getActiveCoordinateStorage();
  });

  return {
    async write(data: NativeTerminalWriteData): Promise<void> {
      const text = typeof data === "string" ? data : decoder.decode(data, { stream: true });
      if (text.length === 0) {
        return;
      }
      await new Promise<void>((resolve) => {
        terminal.write(text, () => {
          resolve();
        });
      });
    },
    getViewportState(input?: TerminalViewportStateInput): TerminalViewportState {
      return baselineExtractViewportState(
        terminal,
        coordinateEpoch,
        getActiveCoordinateStorage().oldestRow,
        input,
      );
    },
    getInputModeState(): NativeHeadlessTerminalInputModeState {
      return baselineExtractInputModeState(terminal);
    },
    getBufferBounds(): TerminalBufferBounds {
      return baselineExtractBufferBounds(
        terminal,
        coordinateEpoch,
        getActiveCoordinateStorage().oldestRow,
      );
    },
    getBufferWindow(input: TerminalBufferWindowInput): TerminalBufferWindow {
      return baselineExtractBufferWindow(terminal, getActiveCoordinateStorage().oldestRow, input);
    },
    resize(input: { rows: number; cols: number }): void {
      coordinateEpoch += 1;
      terminal.resize(input.cols, input.rows);
    },
    reset(): void {
      coordinateEpoch += 1;
      decoder.decode();
      terminal.reset();
      getActiveCoordinateStorage().oldestRow = 0;
    },
    dispose(): void {
      bufferChangeSubscription.dispose();
      for (const storage of coordinateStorage.values()) {
        storage.trimSubscription?.dispose();
      }
      terminal.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// Payloads (50x200 terminal)
// ---------------------------------------------------------------------------

const ROWS = 50;
const COLS = 200;

function makeMixedAnsiPayload(lineCount: number): string {
  const lines: string[] = [];
  for (let i = 0; i < lineCount; i += 1) {
    const kind = i % 5;
    if (kind === 0) {
      // Prompt + ANSI colors + plain text + ~120 cols of blank padding
      lines.push(
        `\x1b[1;32muser@host\x1b[0m:\x1b[1;34m~/paseo/packages/app\x1b[0m$ git status --short # line ${i}`,
      );
    } else if (kind === 1) {
      // 256-color indexed + RGB + attributes + wide CJK/emoji + blank padding
      lines.push(
        `\x1b[38;5;208mWARN\x1b[0m \x1b[38;2;120;200;255m[worker-${i}]\x1b[0m \x1b[3;4mbuilding\x1b[0m 界😀 \x1b[2;9mdeprecated\x1b[0m \x1b[7minv\x1b[0m`,
      );
    } else if (kind === 2) {
      // Plain text log line with ~110 cols of blank padding
      lines.push(
        `2026-12-13T05:00:${String(i % 60).padStart(2, "0")}.000Z INFO completed frame sync in 1.24ms (rows=50 cols=200)`,
      );
    } else if (kind === 3) {
      // Long wrapped line exceeding 200 cols
      const body = `wrapped-${i}-` + "abcdefghij0123456789 ".repeat(11);
      lines.push(body);
    } else {
      // Short sparse line (mostly blank padding)
      lines.push(`  ok ${i}`);
    }
  }
  return lines.join("\r\n");
}

function makeMostlyPlainPayload(lineCount: number): string {
  const lines: string[] = [];
  for (let i = 0; i < lineCount; i += 1) {
    if (i % 4 === 0) {
      lines.push("");
    } else {
      lines.push(
        `  [${String(i).padStart(4, "0")}] src/terminal/native-renderer/headless-terminal-state.ts: PASS`,
      );
    }
  }
  return lines.join("\r\n");
}

function makeDenseAnsiPayload(lineCount: number): string {
  const lines: string[] = [];
  for (let i = 0; i < lineCount; i += 1) {
    const fg = 31 + (i % 6);
    const bg = 40 + (i % 6);
    const prefix = i % 2 === 0 ? "+" : "-";
    const body = `${prefix} \x1b[1;${fg}mconst\x1b[0m \x1b[38;5;${(i * 7) % 256}mvalue_${i}\x1b[0m = \x1b[38;2;200;120;${(i * 13) % 256};48;5;236m"segment-${i}"\x1b[0m; `;
    lines.push(`${body.repeat(3)}\x1b[${bg};3;4;9mtag\x1b[0m`);
  }
  return lines.join("\r\n");
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

let checksumSink = 0;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function benchSync(fn: () => number, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i += 1) {
    checksumSink ^= fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    checksumSink ^= fn();
    samples.push(performance.now() - start);
  }
  return median(samples);
}

async function main(): Promise<void> {
  console.log("App Native Terminal Viewport Extraction Benchmark (50x200, median ms)");
  console.log("=".repeat(92));

  const scenarios: Array<{
    name: string;
    payload: string;
    mode: "viewport" | "window";
    iterations: number;
    warmup: number;
    runs: number;
  }> = [
    {
      name: "50x200 mixed ANSI + plain + blank",
      payload: makeMixedAnsiPayload(120),
      mode: "viewport",
      iterations: 50,
      warmup: 3,
      runs: 11,
    },
    {
      name: "50x200 mostly plain + blank padding",
      payload: makeMostlyPlainPayload(120),
      mode: "viewport",
      iterations: 50,
      warmup: 3,
      runs: 11,
    },
    {
      name: "50x200 dense ANSI + attributes",
      payload: makeDenseAnsiPayload(120),
      mode: "viewport",
      iterations: 50,
      warmup: 3,
      runs: 11,
    },
    {
      name: "50x200 scrollback getBufferWindow",
      payload: makeMixedAnsiPayload(160),
      mode: "window",
      iterations: 50,
      warmup: 3,
      runs: 11,
    },
  ];

  for (const scenario of scenarios) {
    const baseTerm = createBaselineNativeHeadlessTerminal({
      rows: ROWS,
      cols: COLS,
      scrollbackLines: 1000,
    });
    const optTerm = createNativeHeadlessTerminal({
      rows: ROWS,
      cols: COLS,
      scrollbackLines: 1000,
    });

    await baseTerm.write(scenario.payload);
    await optTerm.write(scenario.payload);

    // Strict equivalence check for both getViewportState() and getBufferWindow()
    const baseViewport = baseTerm.getViewportState();
    const optViewport = optTerm.getViewportState();
    assert.deepEqual(
      optViewport,
      baseViewport,
      `getViewportState() equivalence failed for: ${scenario.name}`,
    );

    const bounds = optTerm.getBufferBounds();
    const windowInput: TerminalBufferWindowInput = {
      startRow: bounds.oldestRow,
      rowCount: ROWS,
    };
    const baseWindow = baseTerm.getBufferWindow(windowInput);
    const optWindow = optTerm.getBufferWindow(windowInput);
    assert.deepEqual(
      optWindow,
      baseWindow,
      `getBufferWindow() equivalence failed for: ${scenario.name}`,
    );

    const runWorkload = (term: NativeHeadlessTerminal): number => {
      let acc = 0;
      if (scenario.mode === "viewport") {
        for (let i = 0; i < scenario.iterations; i += 1) {
          const state = term.getViewportState();
          acc += state.rows + state.grid[0]!.length + state.grid[state.rows - 1]![0]!.char.length;
        }
      } else {
        for (let i = 0; i < scenario.iterations; i += 1) {
          const win = term.getBufferWindow(windowInput);
          acc +=
            win.rows.length + win.rows[0]!.length + (win.wrappedRows[win.rows.length - 1] ? 1 : 0);
        }
      }
      return acc;
    };

    const baseMs = benchSync(() => runWorkload(baseTerm), scenario.warmup, scenario.runs);
    const optMs = benchSync(() => runWorkload(optTerm), scenario.warmup, scenario.runs);
    const speedup = baseMs / optMs;

    console.log(
      `${scenario.name.padEnd(38)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
        .toFixed(2)
        .padStart(7)}ms | ${speedup.toFixed(2).padStart(6)}x`,
    );

    baseTerm.dispose();
    optTerm.dispose();
  }

  if (checksumSink === -1) {
    console.log(checksumSink);
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
