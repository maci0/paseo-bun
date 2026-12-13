import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { open as openFile, readFile, stat as statFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { Terminal as HeadlessTerminal } from "../paseo/node_modules/@xterm/headless/lib-headless/xterm-headless.js";
import {
  countUntrackedAdditions,
  PER_FILE_DIFF_MAX_BYTES,
} from "../paseo/packages/server/src/utils/checkout-git.ts";
import {
  extractLastOutputLines,
  extractLastOutputLinesFromText,
} from "../paseo/packages/server/src/terminal/terminal.ts";

const UNTRACKED_BINARY_SNIFF_BYTES = 16 * 1024;
const UNTRACKED_ADDITIONS_CONCURRENCY = 16;

async function baselineReadUntrackedPrefix(absolutePath: string): Promise<Buffer> {
  const handle = await openFile(absolutePath, "r");
  try {
    const buffer = Buffer.allocUnsafe(UNTRACKED_BINARY_SNIFF_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function baselineIsLikelyBinaryPrefix(prefix: Buffer): boolean {
  let suspicious = 0;
  for (const byte of prefix) {
    if (byte === 0) return true;
    if (byte < 7 || (byte > 14 && byte < 32) || byte === 127) suspicious++;
  }
  return suspicious > prefix.length * 0.3;
}

async function baselineCountUntrackedAdditions(cwd: string, files: string[]): Promise<number> {
  let additions = 0;
  for (let start = 0; start < files.length; start += UNTRACKED_ADDITIONS_CONCURRENCY) {
    const batch = files.slice(start, start + UNTRACKED_ADDITIONS_CONCURRENCY);
    const counts = await Promise.all(
      batch.map(async (file) => {
        const absolutePath = resolve(cwd, file);
        try {
          const metadata = await statFile(absolutePath);
          if (metadata.size > PER_FILE_DIFF_MAX_BYTES) return 0;
          if (baselineIsLikelyBinaryPrefix(await baselineReadUntrackedPrefix(absolutePath))) {
            return 0;
          }
          const content = await readFile(absolutePath, "utf-8");
          if (content.length === 0) return 0;
          const normalized = content.replace(/\r\n/g, "\n");
          const lineCount = normalized.split("\n").length;
          return normalized.endsWith("\n") ? lineCount - 1 : lineCount;
        } catch {
          return 0;
        }
      }),
    );
    for (const count of counts) additions += count;
  }
  return additions;
}

function baselineExtractLastOutputLines(terminal: HeadlessTerminal, limit: number): string[] {
  const buffer = terminal.buffer.active;
  const mergedLines: string[] = [];

  for (let row = 0; row < buffer.length; row++) {
    const line = buffer.getLine(row);
    if (!line) {
      continue;
    }

    const text = line.translateToString(true);
    const isWrapped = (line as { isWrapped?: boolean }).isWrapped === true;
    if (isWrapped && mergedLines.length > 0) {
      mergedLines[mergedLines.length - 1] += text;
      continue;
    }
    mergedLines.push(text);
  }

  while (mergedLines.length > 0 && mergedLines[0]?.trim().length === 0) {
    mergedLines.shift();
  }
  while (mergedLines.length > 0 && mergedLines[mergedLines.length - 1]?.trim().length === 0) {
    mergedLines.pop();
  }

  return mergedLines.slice(-limit);
}

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const ANSI_SEQUENCE_PATTERN = new RegExp(
  `${ESC}(?:[@-Z\\\\-_]|\\[[0-?]*[ -/]*[@-~]|\\].*?(?:${BEL}|${ESC}\\\\))`,
  "g",
);

function baselineExtractLastOutputLinesFromText(text: string, limit: number): string[] {
  const normalized = text
    .replace(ANSI_SEQUENCE_PATTERN, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  const lines = normalized.split("\n").map((line) => line.trimEnd());
  while (lines[0]?.trim().length === 0) {
    lines.shift();
  }
  while (lines[lines.length - 1]?.trim().length === 0) {
    lines.pop();
  }
  return lines.slice(-limit);
}

async function benchAsync(
  fn: () => Promise<unknown>,
  warmup: number,
  runs: number,
): Promise<number> {
  for (let i = 0; i < warmup; i++) {
    await fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

function benchSync(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i++) {
    fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

function makeTextFileContent(targetBytes: number, crlf: boolean, trailingNewline: boolean): string {
  const eol = crlf ? "\r\n" : "\n";
  const line = `export const linePayload = "abcdefghijklmnopqrstuvwxyz0123456789_server_bench";${eol}`;
  const repeats = Math.max(1, Math.floor(targetBytes / line.length));
  const full = line.repeat(repeats);
  return trailingNewline ? full : full.slice(0, -eol.length);
}

async function main(): Promise<void> {
  console.log("Server Untracked Line Counting & Terminal Tail Extraction Benchmark (median ms)");
  console.log("=".repeat(96));

  // 1. countUntrackedAdditions: 50 files x 100 KB + 1 MB text file (+ binary/empty mix)
  const tempDir = mkdtempSync(join(tmpdir(), "paseo-bench-untracked-"));
  try {
    const files: string[] = [];
    for (let i = 0; i < 50; i++) {
      const name = `file-${String(i).padStart(2, "0")}.ts`;
      writeFileSync(
        join(tempDir, name),
        makeTextFileContent(100 * 1024, i % 3 === 0, i % 5 !== 0),
        "utf8",
      );
      files.push(name);
    }
    const largeName = "large-1mb.ts";
    writeFileSync(
      join(tempDir, largeName),
      makeTextFileContent(PER_FILE_DIFF_MAX_BYTES - 128, false, true),
      "utf8",
    );
    files.push(largeName);

    const lsFilesOutput = `${files.join("\0")}\0`;
    const mockContext = {
      runGitCommand: async () => ({ stdout: lsFilesOutput, stderr: "" }),
    };

    const baseAdditions = await baselineCountUntrackedAdditions(tempDir, files);
    const optAdditions = await countUntrackedAdditions(tempDir, mockContext);
    assert.deepEqual(
      optAdditions,
      baseAdditions,
      "countUntrackedAdditions result mismatch between baseline and optimized",
    );

    const baseGitMs = await benchAsync(() => baselineCountUntrackedAdditions(tempDir, files), 2, 7);
    const optGitMs = await benchAsync(() => countUntrackedAdditions(tempDir, mockContext), 2, 7);
    console.log(
      `${"countUntrackedAdditions (50x100KB + 1MB)".padEnd(44)} | base: ${baseGitMs
        .toFixed(2)
        .padStart(8)}ms | opt: ${optGitMs.toFixed(2).padStart(7)}ms | ${(baseGitMs / optGitMs)
        .toFixed(1)
        .padStart(6)}x`,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }

  // 2. extractLastOutputLines: 10,000-line scrollback, limit=20
  const terminal = new HeadlessTerminal({
    cols: 80,
    rows: 40,
    scrollback: 12_000,
    allowProposedApi: true,
  });
  try {
    const chunks: string[] = ["\r\n\r\n"];
    for (let i = 0; i < 10_000; i++) {
      if (i % 50 === 0) {
        chunks.push(
          `[wrapped-${String(i).padStart(5, "0")}] ${"x".repeat(95)} tail-segment-${i}\r\n`,
        );
      } else if (i % 250 === 17) {
        chunks.push("\r\n");
      } else {
        chunks.push(`log line ${String(i).padStart(5, "0")}: status=ok latency=${i % 97}ms\r\n`);
      }
    }
    chunks.push("\r\n\r\n");
    const fullText = chunks.join("");

    await new Promise<void>((resolveWrite) => {
      terminal.write(fullText, resolveWrite);
    });

    const limit = 20;
    const baseTermLines = baselineExtractLastOutputLines(terminal, limit);
    const optTermLines = extractLastOutputLines(terminal, limit);
    assert.deepEqual(
      optTermLines,
      baseTermLines,
      "extractLastOutputLines result mismatch between baseline and optimized",
    );

    const baseTermMs = benchSync(() => baselineExtractLastOutputLines(terminal, limit), 2, 9);
    const optTermMs = benchSync(() => extractLastOutputLines(terminal, limit), 5, 25);
    console.log(
      `${"extractLastOutputLines (10k rows, limit=20)".padEnd(44)} | base: ${baseTermMs
        .toFixed(2)
        .padStart(8)}ms | opt: ${optTermMs.toFixed(2).padStart(7)}ms | ${(baseTermMs / optTermMs)
        .toFixed(1)
        .padStart(6)}x`,
    );

    // 3. extractLastOutputLinesFromText: 10,000-line text with ANSI codes, limit=20
    const ansiText = chunks
      .map((line, i) => (i % 4 === 0 ? `\x1b[32m${line}\x1b[0m` : line))
      .join("");
    const baseTextLines = baselineExtractLastOutputLinesFromText(ansiText, limit);
    const optTextLines = extractLastOutputLinesFromText(ansiText, limit);
    assert.deepEqual(
      optTextLines,
      baseTextLines,
      "extractLastOutputLinesFromText result mismatch between baseline and optimized",
    );

    const baseTextMs = benchSync(
      () => baselineExtractLastOutputLinesFromText(ansiText, limit),
      2,
      9,
    );
    const optTextMs = benchSync(() => extractLastOutputLinesFromText(ansiText, limit), 5, 25);
    console.log(
      `${"extractLastOutputLinesFromText (10k, lim=20)".padEnd(44)} | base: ${baseTextMs
        .toFixed(2)
        .padStart(8)}ms | opt: ${optTextMs.toFixed(2).padStart(7)}ms | ${(baseTextMs / optTextMs)
        .toFixed(1)
        .padStart(6)}x`,
    );
  } finally {
    terminal.dispose();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
