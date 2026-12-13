import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  HIGHLIGHT_MAX_SOURCE_BYTES,
  exceedsSourceBudget,
  utf8ExceedsBudget,
} from "../paseo/packages/highlight/src/budgeted-highlighter.ts";

function baselineExceedsSourceBudget(code: string): boolean {
  if (code.length > HIGHLIGHT_MAX_SOURCE_BYTES) return true;
  let bytes = 0;
  for (const char of code) {
    const point = char.codePointAt(0)!;
    if (point < 0x80) bytes++;
    else if (point < 0x800) bytes += 2;
    else if (point < 0x10000) bytes += 3;
    else bytes += 4;
    if (bytes > HIGHLIGHT_MAX_SOURCE_BYTES) return true;
  }
  return false;
}

function makeAsciiSource(targetBytes: number): string {
  const line = "export const value = Math.max(42, 7); // sample ts source line\n";
  return line.repeat(Math.ceil(targetBytes / line.length)).slice(0, targetBytes);
}

function makeMultibyteMiddleRangeSource(targetBytes: number): string {
  // Keep UTF-16 length > HIGHLIGHT_MAX_SOURCE_BYTES / 3 (262,144) so this exercises
  // the middle range (neither O(1) length fast path triggers), while mixing 1/2/3/4-byte UTF-8.
  // Chunk: 24 ASCII (24 B, 24 units) + 4 'é' (8 B, 4 units) + 2 '漢' (6 B, 2 units) + 1 '😀' (4 B, 2 units)
  // => 42 UTF-8 bytes per 32 UTF-16 code units (510 KiB => ~397,897 UTF-16 units).
  const chunk = "const msg = 'café naïve'; // éé漢漢😀\n";
  const chunkBytes = Buffer.byteLength(chunk, "utf8");
  const repeats = Math.floor(targetBytes / chunkBytes);
  const remainder = targetBytes - repeats * chunkBytes;
  return chunk.repeat(repeats) + "a".repeat(remainder);
}

function makeMultibyteOverBudgetMiddleRange(): string {
  // 420,000 UTF-16 units (in middle range <= 786,432) with ~945 KB UTF-8 bytes (> 768 KiB).
  const chunk = "const 文字 = 'café 漢 😀';\n";
  return chunk.repeat(Math.ceil(420_000 / chunk.length)).slice(0, 420_000);
}

interface BenchmarkCase {
  label: string;
  code: string;
  baselineCalls: number;
  optCalls: number;
  fallbackCalls: number;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function measureUsPerCall(
  fn: () => boolean,
  calls: number,
  warmup: number,
  rounds: number,
): number {
  let sink = 0;
  for (let w = 0; w < warmup; w += 1) {
    for (let i = 0; i < Math.min(calls, 100); i += 1) {
      sink += fn() ? 1 : 0;
    }
  }
  const samples: number[] = [];
  for (let r = 0; r < rounds; r += 1) {
    const start = performance.now();
    for (let i = 0; i < calls; i += 1) {
      sink += fn() ? 1 : 0;
    }
    const elapsedMs = performance.now() - start;
    samples.push((elapsedMs * 1_000) / calls);
  }
  if (sink < 0) console.log(sink);
  return median(samples);
}

function formatUs(us: number): string {
  if (us < 0.1) return `${(us * 1_000).toFixed(1).padStart(7)} ns`;
  if (us < 1_000) return `${us.toFixed(2).padStart(7)} µs`;
  return `${(us / 1_000).toFixed(2).padStart(7)} ms`;
}

function main(): void {
  const cases: BenchmarkCase[] = [
    {
      label: "50 KB ASCII (O(1) <= cap/3)",
      code: makeAsciiSource(50 * 1024),
      baselineCalls: 80,
      optCalls: 500_000,
      fallbackCalls: 500,
    },
    {
      label: "204 KB ASCII (O(1) <= cap/3)",
      code: makeAsciiSource(204 * 1024),
      baselineCalls: 25,
      optCalls: 500_000,
      fallbackCalls: 200,
    },
    {
      label: "510 KB ASCII (middle range)",
      code: makeAsciiSource(510 * 1024),
      baselineCalls: 10,
      optCalls: 2_000,
      fallbackCalls: 80,
    },
    {
      label: "510 KB multi-byte UTF-8 (middle)",
      code: makeMultibyteMiddleRangeSource(510 * 1024),
      baselineCalls: 10,
      optCalls: 2_000,
      fallbackCalls: 80,
    },
    {
      label: "510K-unit multi-byte > cap (middle)",
      code: makeMultibyteOverBudgetMiddleRange(),
      baselineCalls: 10,
      optCalls: 2_000,
      fallbackCalls: 80,
    },
    {
      label: "1 MB ASCII (O(1) > cap)",
      code: makeAsciiSource(1024 * 1024),
      baselineCalls: 500_000,
      optCalls: 500_000,
      fallbackCalls: 50,
    },
  ];

  // Assert exact boolean equivalence across all benchmark cases and edge boundaries.
  const equivalenceInputs: Array<[string, string]> = [
    ...cases.map((c): [string, string] => [c.label, c.code]),
    ["exact 768 KiB ASCII", "a".repeat(HIGHLIGHT_MAX_SOURCE_BYTES)],
    ["768 KiB + 1 ASCII", "a".repeat(HIGHLIGHT_MAX_SOURCE_BYTES + 1)],
    ["exact 768 KiB 2-byte", "é".repeat(HIGHLIGHT_MAX_SOURCE_BYTES / 2)],
    ["768 KiB + 1 2-byte", `${"é".repeat(HIGHLIGHT_MAX_SOURCE_BYTES / 2)}a`],
    ["exact 768 KiB 3-byte", "漢".repeat(HIGHLIGHT_MAX_SOURCE_BYTES / 3)],
    ["768 KiB + 1 3-byte", `${"漢".repeat(HIGHLIGHT_MAX_SOURCE_BYTES / 3)}a`],
    ["exact 768 KiB 4-byte emoji", "😀".repeat(HIGHLIGHT_MAX_SOURCE_BYTES / 4)],
    ["768 KiB + 1 4-byte emoji", `${"😀".repeat(HIGHLIGHT_MAX_SOURCE_BYTES / 4)}a`],
    ["exact 768 KiB lone high surrogate", "\uD800".repeat(HIGHLIGHT_MAX_SOURCE_BYTES / 3)],
    ["768 KiB + 1 lone high surrogate", `${"\uD800".repeat(HIGHLIGHT_MAX_SOURCE_BYTES / 3)}a`],
    ["exact 768 KiB lone low surrogate", "\uDC00".repeat(HIGHLIGHT_MAX_SOURCE_BYTES / 3)],
    ["768 KiB + 1 lone low surrogate", `${"\uDC00".repeat(HIGHLIGHT_MAX_SOURCE_BYTES / 3)}a`],
  ];

  const bufferExactOnLoneSurrogates = Buffer.byteLength("\uD800", "utf8") === 3;
  for (const [name, input] of equivalenceInputs) {
    const base = baselineExceedsSourceBudget(input);
    const opt = exceedsSourceBudget(input);
    const fallback = utf8ExceedsBudget(input, HIGHLIGHT_MAX_SOURCE_BYTES);
    assert.equal(opt, base, `exceedsSourceBudget mismatch on ${name}`);
    assert.equal(fallback, base, `utf8ExceedsBudget mismatch on ${name}`);
    if (bufferExactOnLoneSurrogates) {
      const native = Buffer.byteLength(input, "utf8") > HIGHLIGHT_MAX_SOURCE_BYTES;
      assert.equal(native, base, `Buffer.byteLength mismatch on ${name}`);
    }
  }

  console.log(
    `Verified exact boolean equivalence across ${equivalenceInputs.length} cases (cap = ${HIGHLIGHT_MAX_SOURCE_BYTES} bytes).\n`,
  );
  console.log(
    `${"Scenario".padEnd(36)} | ${"UTF-16".padStart(7)} | ${"UTF-8".padStart(7)} | ${"Baseline".padStart(10)} | ${"Optimized".padStart(10)} | ${"Speedup".padStart(9)} | ${"Fallback".padStart(10)} | ${"FB Speedup".padStart(10)}`,
  );
  console.log("-".repeat(120));

  for (const c of cases) {
    const utf8Bytes = Buffer.byteLength(c.code, "utf8");
    const baseUs = measureUsPerCall(
      () => baselineExceedsSourceBudget(c.code),
      c.baselineCalls,
      2,
      7,
    );
    const optUs = measureUsPerCall(() => exceedsSourceBudget(c.code), c.optCalls, 2, 7);
    const fbUs = measureUsPerCall(
      () => utf8ExceedsBudget(c.code, HIGHLIGHT_MAX_SOURCE_BYTES),
      c.fallbackCalls,
      2,
      7,
    );
    const speedup = baseUs / optUs;
    const fbSpeedup = baseUs / fbUs;

    console.log(
      `${c.label.padEnd(36)} | ${String(c.code.length).padStart(7)} | ${String(utf8Bytes).padStart(7)} | ${formatUs(baseUs)} | ${formatUs(optUs)} | ${`${speedup.toFixed(1)}x`.padStart(9)} | ${formatUs(fbUs)} | ${`${fbSpeedup.toFixed(1)}x`.padStart(10)}`,
    );
  }
}

main();
