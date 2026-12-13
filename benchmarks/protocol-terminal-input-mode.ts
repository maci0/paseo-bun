import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  TerminalInputModeTracker,
  type TerminalInputModeFeedResult,
  type TerminalInputModeState,
} from "../paseo/packages/protocol/src/terminal-input-mode.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation
// ---------------------------------------------------------------------------

const ESC = String.fromCharCode(0x1b);
const APPLICATION_CURSOR_KEYS_MODE = 1;
const WIN32_INPUT_MODE = 9001;
const BRACKETED_PASTE_MODE = 2004;
const CSI_INPUT_MODE_SEQUENCE = new RegExp(
  `${ESC}\\[(?:([<>=?]?)([0-9;]*)u|\\?([0-9;]*)([hl]))`,
  "g",
);
const INCOMPLETE_CSI_INPUT_MODE_SEQUENCE = new RegExp(`${ESC}\\[[<>=?]?[0-9;]*$`);

function baselineParseFirstParam(params: string): number | null {
  const first = params.split(";")[0];
  if (!first || !/^\d+$/.test(first)) {
    return null;
  }
  return Number(first);
}

function baselineParseSecondParam(params: string): number | null {
  const second = params.split(";")[1];
  if (!second || !/^\d+$/.test(second)) {
    return null;
  }
  return Number(second);
}

function baselineParsePrivateModeParams(params: string): Set<number> {
  const modes = new Set<number>();
  for (const param of params.split(";")) {
    if (/^\d+$/.test(param)) {
      modes.add(Number(param));
    }
  }
  return modes;
}

class BaselineTerminalInputModeTracker {
  private kittyKeyboardFlags = 0;
  private win32InputMode = false;
  private applicationCursorKeys = false;
  private bracketedPaste = false;
  private readonly kittyKeyboardStack: number[] = [];
  private pending = "";

  feed(data: string): TerminalInputModeFeedResult {
    if (data.length === 0) {
      return { changed: false, responses: [] };
    }

    const text = `${this.pending}${data}`;
    this.pending = "";

    let changed = false;
    const responses: string[] = [];
    let consumedUntil = 0;

    CSI_INPUT_MODE_SEQUENCE.lastIndex = 0;
    for (;;) {
      const match = CSI_INPUT_MODE_SEQUENCE.exec(text);
      if (!match) {
        break;
      }
      consumedUntil = CSI_INPUT_MODE_SEQUENCE.lastIndex;

      if (match[4]) {
        changed = this.applyPrivateModeSequence(match[3] ?? "", match[4]) || changed;
        continue;
      }

      const result = this.applyKittyKeyboardSequence(match[1] ?? "", match[2] ?? "");
      changed = changed || result.changed;
      responses.push(...result.responses);
    }

    const tail = text.slice(consumedUntil);
    const pendingStart = tail.lastIndexOf(`${ESC}[`);
    if (pendingStart >= 0) {
      const pending = tail.slice(pendingStart);
      if (INCOMPLETE_CSI_INPUT_MODE_SEQUENCE.test(pending)) {
        this.pending = pending;
      }
    }

    return { changed, responses };
  }

  getState(): TerminalInputModeState {
    return {
      kittyKeyboardFlags: this.kittyKeyboardFlags,
      win32InputMode: this.win32InputMode,
      applicationCursorKeys: this.applicationCursorKeys,
      bracketedPaste: this.bracketedPaste,
    };
  }

  getPreamble(): string {
    const parts: string[] = [];
    if (this.kittyKeyboardFlags > 0) {
      parts.push(`\x1b[=${this.kittyKeyboardFlags};1u`);
    }
    if (this.win32InputMode) {
      parts.push("\x1b[?9001h");
    }
    if (this.applicationCursorKeys) {
      parts.push("\x1b[?1h");
    }
    if (this.bracketedPaste) {
      parts.push("\x1b[?2004h");
    }
    return parts.join("");
  }

  private applyKittyKeyboardSequence(
    prefix: string,
    params: string,
  ): { changed: boolean; responses: string[] } {
    const previousFlags = this.kittyKeyboardFlags;

    switch (prefix) {
      case ">": {
        this.kittyKeyboardStack.push(this.kittyKeyboardFlags);
        this.kittyKeyboardFlags = baselineParseFirstParam(params) ?? 1;
        break;
      }
      case "=": {
        const mode = baselineParseSecondParam(params) ?? 1;
        this.kittyKeyboardFlags = mode === 0 ? 0 : (baselineParseFirstParam(params) ?? 0);
        break;
      }
      case "<": {
        const count = Math.max(1, baselineParseFirstParam(params) ?? 1);
        for (let index = 0; index < count; index += 1) {
          this.kittyKeyboardFlags = this.kittyKeyboardStack.pop() ?? 0;
        }
        break;
      }
      case "?":
        return {
          changed: false,
          responses: [`\x1b[?${this.kittyKeyboardFlags}u`],
        };
      default:
        return { changed: false, responses: [] };
    }

    return {
      changed: this.kittyKeyboardFlags !== previousFlags,
      responses: [],
    };
  }

  private applyPrivateModeSequence(params: string, final: string): boolean {
    const modes = baselineParsePrivateModeParams(params);
    let changed = false;

    if (modes.has(WIN32_INPUT_MODE)) {
      const previous = this.win32InputMode;
      this.win32InputMode = final === "h";
      changed = this.win32InputMode !== previous || changed;
    }

    if (modes.has(APPLICATION_CURSOR_KEYS_MODE)) {
      const previous = this.applicationCursorKeys;
      this.applicationCursorKeys = final === "h";
      changed = this.applicationCursorKeys !== previous || changed;
    }

    if (modes.has(BRACKETED_PASTE_MODE)) {
      const previous = this.bracketedPaste;
      this.bracketedPaste = final === "h";
      changed = this.bracketedPaste !== previous || changed;
    }

    return changed;
  }
}

// ---------------------------------------------------------------------------
// Deterministic 10k x 4 KB PTY chunk generators
// ---------------------------------------------------------------------------

const CHUNK_COUNT = 10_000;
const CHUNK_BYTES = 4096;

function buildPlainChunks(count: number): string[] {
  const line =
    "2026-12-13T04:00:00.123Z INFO  worker[4] compiled packages/protocol/src/terminal-input-mode.ts in 14ms\r\n";
  const base = line.repeat(Math.ceil(CHUNK_BYTES / line.length)).slice(0, CHUNK_BYTES);
  const chunks: string[] = [];
  for (let i = 0; i < count; i += 1) {
    chunks.push(base);
  }
  return chunks;
}

function buildDenseSgrChunks(count: number): string[] {
  const line =
    "\x1b[38;5;244m04:00:00\x1b[0m \x1b[1;32mPASS\x1b[0m \x1b[36msrc/terminal-input-mode.test.ts\x1b[0m \x1b[2m(12 tests, 14ms)\x1b[0m\x1b[K\r\n";
  const base = line.repeat(Math.ceil(CHUNK_BYTES / line.length)).slice(0, CHUNK_BYTES);
  const chunks: string[] = [];
  for (let i = 0; i < count; i += 1) {
    chunks.push(base);
  }
  return chunks;
}

function buildMixedModeChunks(count: number): string[] {
  const sgrBlock =
    "\x1b[38;2;120;200;255mrender\x1b[0m \x1b[1;33mframe\x1b[0m \x1b[?25l\x1b[2J\x1b[H\x1b[13;2u" +
    " payload line with terminal text and cursor positioning\r\n";
  const filler = sgrBlock
    .repeat(Math.ceil((CHUNK_BYTES - 64) / sgrBlock.length))
    .slice(0, CHUNK_BYTES - 64);

  const chunks: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const phase = i % 6;
    if (phase === 0) {
      // Split private mode sequence across chunk 0 -> 1
      chunks.push(`${filler}\x1b[>7u\x1b[?1;2004;9001`);
    } else if (phase === 1) {
      chunks.push(`h\x1b[?u${filler}`);
    } else if (phase === 2) {
      // Split Kitty set sequence across chunk 2 -> 3
      chunks.push(`${filler}\x1b[=3;`);
    } else if (phase === 3) {
      chunks.push(`1u\x1b[?u${filler}`);
    } else if (phase === 4) {
      chunks.push(`${filler}\x1b[<u\x1b[?1;2004;9001l`);
    } else {
      chunks.push(`${filler}\x1b[?u\x1b[?25h`);
    }
  }
  return chunks;
}

// ---------------------------------------------------------------------------
// Harness & verification
// ---------------------------------------------------------------------------

interface RunSummary {
  changedCount: number;
  responseCount: number;
  lastResponse: string;
  state: TerminalInputModeState;
  preamble: string;
}

function runTracker(
  TrackerCtor: new () => {
    feed(data: string): TerminalInputModeFeedResult;
    getState(): TerminalInputModeState;
    getPreamble(): string;
  },
  chunks: readonly string[],
): RunSummary {
  const tracker = new TrackerCtor();
  let changedCount = 0;
  let responseCount = 0;
  let lastResponse = "";
  for (let i = 0; i < chunks.length; i += 1) {
    const res = tracker.feed(chunks[i]!);
    if (res.changed) {
      changedCount += 1;
    }
    if (res.responses.length > 0) {
      responseCount += res.responses.length;
      lastResponse = res.responses[res.responses.length - 1]!;
    }
  }
  return {
    changedCount,
    responseCount,
    lastResponse,
    state: tracker.getState(),
    preamble: tracker.getPreamble(),
  };
}

function verifyExactEquivalence(chunks: readonly string[]): void {
  const baseline = new BaselineTerminalInputModeTracker();
  const optimized = new TerminalInputModeTracker();
  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i]!;
    const baseRes = baseline.feed(chunk);
    const optRes = optimized.feed(chunk);
    assert.deepEqual(optRes, baseRes, `feed() mismatch at chunk ${i}`);
  }
  assert.deepEqual(optimized.getState(), baseline.getState());
  assert.equal(optimized.getPreamble(), baseline.getPreamble());
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function benchSync(fn: () => void, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i += 1) {
    fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const t0 = performance.now();
    fn();
    samples.push(performance.now() - t0);
  }
  return median(samples);
}

function runScenario(name: string, chunks: readonly string[]): void {
  verifyExactEquivalence(chunks.slice(0, Math.min(chunks.length, 240)));

  const baseSummary = runTracker(BaselineTerminalInputModeTracker, chunks);
  const optSummary = runTracker(TerminalInputModeTracker, chunks);
  assert.deepEqual(optSummary, baseSummary);

  const baseMs = benchSync(
    () => {
      runTracker(BaselineTerminalInputModeTracker, chunks);
    },
    2,
    9,
  );
  const optMs = benchSync(
    () => {
      runTracker(TerminalInputModeTracker, chunks);
    },
    2,
    9,
  );
  const speedup = baseMs / optMs;
  console.log(
    `  ${name.padEnd(34)} baseline=${baseMs.toFixed(2).padStart(7)}ms  optimized=${optMs.toFixed(2).padStart(7)}ms  (${speedup.toFixed(2)}x)`,
  );
}

console.log(
  `=== TerminalInputModeTracker (${CHUNK_COUNT.toLocaleString()} x ${CHUNK_BYTES} B PTY chunks) ===`,
);
runScenario("plain PTY output (no CSI)", buildPlainChunks(CHUNK_COUNT));
runScenario("dense SGR logs (no mode changes)", buildDenseSgrChunks(CHUNK_COUNT));
runScenario("mixed SGR + input modes + splits", buildMixedModeChunks(CHUNK_COUNT));
