import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  extractCodexShellOutput,
  nonEmptyString,
  stripReadLineNumberGutter,
  type StrippedReadContent,
} from "../paseo/packages/server/src/server/agent/providers/tool-call-mapper-utils.ts";

// --- Baseline implementations (pre-optimization) ---

const BASELINE_CODEX_SHELL_ENVELOPE_HEADER_LINES = new Set([
  "chunk id:",
  "wall time:",
  "process exited with code",
  "original token count:",
]);

function baselineIsCodexShellEnvelopeHeaderLine(line: string): boolean {
  const normalized = line.trim().toLowerCase();
  for (const prefix of BASELINE_CODEX_SHELL_ENVELOPE_HEADER_LINES) {
    if (normalized.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

function baselineLooksLikeCodexShellEnvelope(lines: string[]): boolean {
  if (lines.length === 0) {
    return false;
  }
  const first = lines[0]?.trim().toLowerCase() ?? "";
  if (!first.startsWith("chunk id:")) {
    return false;
  }

  const headerWindow = lines.slice(0, 8).map((line) => line.trim().toLowerCase());
  const hasWallTime = headerWindow.some((line) => line.startsWith("wall time:"));
  const hasExitCode = headerWindow.some((line) => line.startsWith("process exited with code"));
  return hasWallTime && hasExitCode;
}

function baselineExtractCodexShellOutput(value: string | undefined): string | undefined {
  const text = nonEmptyString(value);
  if (!text) {
    return undefined;
  }

  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (!baselineLooksLikeCodexShellEnvelope(lines)) {
    return text;
  }

  const outputLineIndex = lines.findIndex((line) => line.trim() === "Output:");
  if (outputLineIndex >= 0) {
    return nonEmptyString(lines.slice(outputLineIndex + 1).join("\n"));
  }

  let firstBodyLineIndex = -1;
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (!baselineIsCodexShellEnvelopeHeaderLine(line)) {
      firstBodyLineIndex = index;
      break;
    }
  }

  if (firstBodyLineIndex === -1) {
    return undefined;
  }
  return nonEmptyString(lines.slice(firstBodyLineIndex).join("\n"));
}

const BASELINE_READ_GUTTER_LINE = /^\s*(\d+)\t(.*)$/;

function baselineStripReadLineNumberGutter(
  content: string | undefined,
): StrippedReadContent | undefined {
  const text = nonEmptyString(content);
  if (!text) {
    return undefined;
  }

  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const stripped: string[] = [];
  let nonEmpty = 0;
  let matched = 0;
  let startLine: number | undefined;
  let prevNumber: number | undefined;
  let sequential = true;
  let firstNonEmptyMatched = false;
  let sawNonEmpty = false;

  for (const line of lines) {
    if (line.length === 0) {
      stripped.push(line);
      continue;
    }
    nonEmpty += 1;
    const match = line.match(BASELINE_READ_GUTTER_LINE);
    if (!match) {
      if (!sawNonEmpty) {
        return undefined;
      }
      stripped.push(line);
      sawNonEmpty = true;
      continue;
    }
    if (!sawNonEmpty) {
      firstNonEmptyMatched = true;
    }
    sawNonEmpty = true;
    matched += 1;
    const lineNumber = Number.parseInt(match[1], 10);
    if (startLine === undefined) {
      startLine = lineNumber;
    }
    if (prevNumber !== undefined && lineNumber !== prevNumber + 1) {
      sequential = false;
    }
    prevNumber = lineNumber;
    stripped.push(match[2]);
  }

  if (!firstNonEmptyMatched || !sequential || nonEmpty === 0) {
    return undefined;
  }
  if (matched / nonEmpty < 0.5) {
    return undefined;
  }

  return { content: stripped.join("\n"), startLine };
}

// --- Fixture builders ---

function buildPlainShellOutput(targetBytes: number): string {
  const lines: string[] = [];
  let total = 0;
  let idx = 0;
  while (total < targetBytes) {
    const line = `[2026-12-13T06:49:30.${String(idx % 1000).padStart(3, "0")}Z] INFO worker-${idx % 8} processed chunk ${idx} ok`;
    lines.push(line);
    total += line.length + 1;
    idx += 1;
  }
  return lines.join("\n");
}

function buildCodexEnvelopeOutput(targetBytes: number, crlf = false): string {
  const eol = crlf ? "\r\n" : "\n";
  const header = [
    "Chunk ID: 9c4f2a",
    "Wall time: 0.42 seconds",
    "Process exited with code 0",
    "Original token count: 18420",
    "Output:",
  ].join(eol);
  const body = buildPlainShellOutput(targetBytes);
  return `${header}${eol}${crlf ? body.replace(/\n/g, "\r\n") : body}`;
}

function buildRawSourceOutput(targetBytes: number): string {
  const lines: string[] = [];
  let total = 0;
  let idx = 0;
  while (total < targetBytes) {
    const line = `export function computeValue${idx}(input: number): number { return input * ${(idx % 13) + 1} + ${idx}; }`;
    lines.push(line);
    total += line.length + 1;
    idx += 1;
  }
  return lines.join("\n");
}

function buildGutteredReadOutput(targetBytes: number, crlf = false): string {
  const eol = crlf ? "\r\n" : "\n";
  const lines: string[] = [];
  let total = 0;
  let lineNum = 1;
  while (total < targetBytes) {
    const body = `export const item_${lineNum} = { id: ${lineNum}, label: "entry-${lineNum}", active: ${(lineNum & 1) === 0} };`;
    const line = `${String(lineNum).padStart(6, " ")}\t${body}`;
    lines.push(line);
    total += line.length + eol.length;
    lineNum += 1;
  }
  return lines.join(eol);
}

function benchSync(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i += 1) {
    fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

// --- Edge-case equivalence verification ---

const shellEdgeCases: Array<string | undefined> = [
  undefined,
  "",
  "plain single line",
  "plain\r\nmulti\r\nline\r\n",
  "Chunk ID: 1",
  "Chunk ID: 1\nWall time: 0.1s\nOutput:\nhi",
  "Chunk ID: 1\nWall time: 0.1s\nProcess exited with code 0\nOutput:",
  "Chunk ID: 1\nWall time: 0.1s\nProcess exited with code 0\nOutput:\n",
  "Chunk ID: 1\nWall time: 0.1s\nProcess exited with code 0\nOutput:\n\n",
  "Chunk ID: 1\nWall time: 0.1s\nProcess exited with code 0",
  "Chunk ID: 1\nWall time: 0.1s\nProcess exited with code 0\n",
  "Chunk ID: 1\nWall time: 0.1s\nProcess exited with code 0\n\n",
  "  CHUNK ID: 1\r\n  Wall Time: 0.1s\r\n  Process Exited With Code 0\r\n  Output:  \r\nhello\r\nworld\r\n",
  "Chunk ID: 1\nWall time: 0.1s\nProcess exited with code 0\ninline Output: skip\nOutput:\nafter",
  "Chunk ID: 1\nWall time: 0.1s\nProcess exited with code 0\nOriginal token count: 5\nbody1\nbody2",
];

for (const input of shellEdgeCases) {
  assert.deepEqual(
    extractCodexShellOutput(input),
    baselineExtractCodexShellOutput(input),
    `extractCodexShellOutput mismatch for ${JSON.stringify(input)}`,
  );
}

const gutterEdgeCases: Array<string | undefined> = [
  undefined,
  "",
  "\n",
  "\n\n\r\n",
  "import a from 'a';\nconst x = 1;",
  "1\tfoo\n2\tbar",
  "1\tfoo\n2\tbar\n",
  "  41\tconst y = 2;\r\n  42\treturn y;\r\n",
  "\n\n10\tfirst\n\n11\tsecond\n",
  "1\tline one\n2\tline two\n<system-reminder>truncated</system-reminder>",
  "1\tfirst\nplain 1\nplain 2",
  "1\tfoo\n5\tbar",
  "header\n1\tfoo\n2\tbar",
  "1\tfoo\rbar\n2\tbaz",
];

for (const input of gutterEdgeCases) {
  assert.deepEqual(
    stripReadLineNumberGutter(input),
    baselineStripReadLineNumberGutter(input),
    `stripReadLineNumberGutter mismatch for ${JSON.stringify(input)}`,
  );
}

// --- Paired benchmarks ---

interface Scenario {
  label: string;
  reps: number;
  runBase: () => unknown;
  runOpt: () => unknown;
}

const shellPlain50k = buildPlainShellOutput(50 * 1024);
const shellPlain1m = buildPlainShellOutput(1024 * 1024);
const shellCodex50k = buildCodexEnvelopeOutput(50 * 1024);
const shellCodex1m = buildCodexEnvelopeOutput(1024 * 1024);
const readRaw50k = buildRawSourceOutput(50 * 1024);
const readRaw1m = buildRawSourceOutput(1024 * 1024);
const readGutter50k = buildGutteredReadOutput(50 * 1024);
const readGutter1m = buildGutteredReadOutput(1024 * 1024);

const scenarios: Scenario[] = [
  {
    label: "extractCodexShellOutput non-match 50KB (x200)",
    reps: 200,
    runBase: () => baselineExtractCodexShellOutput(shellPlain50k),
    runOpt: () => extractCodexShellOutput(shellPlain50k),
  },
  {
    label: "extractCodexShellOutput non-match 1MB (x20)",
    reps: 20,
    runBase: () => baselineExtractCodexShellOutput(shellPlain1m),
    runOpt: () => extractCodexShellOutput(shellPlain1m),
  },
  {
    label: "extractCodexShellOutput chunk-id 50KB (x200)",
    reps: 200,
    runBase: () => baselineExtractCodexShellOutput(shellCodex50k),
    runOpt: () => extractCodexShellOutput(shellCodex50k),
  },
  {
    label: "extractCodexShellOutput chunk-id 1MB (x20)",
    reps: 20,
    runBase: () => baselineExtractCodexShellOutput(shellCodex1m),
    runOpt: () => extractCodexShellOutput(shellCodex1m),
  },
  {
    label: "stripReadLineNumberGutter non-match 50KB (x200)",
    reps: 200,
    runBase: () => baselineStripReadLineNumberGutter(readRaw50k),
    runOpt: () => stripReadLineNumberGutter(readRaw50k),
  },
  {
    label: "stripReadLineNumberGutter non-match 1MB (x20)",
    reps: 20,
    runBase: () => baselineStripReadLineNumberGutter(readRaw1m),
    runOpt: () => stripReadLineNumberGutter(readRaw1m),
  },
  {
    label: "stripReadLineNumberGutter guttered 50KB (x100)",
    reps: 100,
    runBase: () => baselineStripReadLineNumberGutter(readGutter50k),
    runOpt: () => stripReadLineNumberGutter(readGutter50k),
  },
  {
    label: "stripReadLineNumberGutter guttered 1MB (x10)",
    reps: 10,
    runBase: () => baselineStripReadLineNumberGutter(readGutter1m),
    runOpt: () => stripReadLineNumberGutter(readGutter1m),
  },
];

console.log("Server Tool-Call Output Normalizers Benchmark (median ms)");
console.log("=".repeat(104));

for (const scenario of scenarios) {
  const baseOut = scenario.runBase();
  const optOut = scenario.runOpt();
  assert.deepEqual(optOut, baseOut, `Result mismatch for ${scenario.label}`);

  const baseMs = benchSync(
    () => {
      for (let i = 0; i < scenario.reps; i += 1) {
        scenario.runBase();
      }
    },
    2,
    7,
  );
  const optMs = benchSync(
    () => {
      for (let i = 0; i < scenario.reps; i += 1) {
        scenario.runOpt();
      }
    },
    3,
    9,
  );
  const speedup = baseMs / optMs;

  console.log(
    `${scenario.label.padEnd(50)} | base: ${baseMs.toFixed(2).padStart(7)}ms | opt: ${optMs
      .toFixed(3)
      .padStart(7)}ms | ${speedup.toFixed(1).padStart(7)}x`,
  );
}
