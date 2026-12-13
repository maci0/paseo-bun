import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { tailFile } from "../paseo/packages/desktop/src/diagnostics/tail-file.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation for tailFile
// ---------------------------------------------------------------------------

function baselineTailFile(filePath: string, lines = 50): string {
  try {
    const content = readFileSync(filePath, "utf-8");
    return content.split("\n").filter(Boolean).slice(-lines).join("\n");
  } catch {
    return "";
  }
}

// ---------------------------------------------------------------------------
// Fixture builders & benchmark harness
// ---------------------------------------------------------------------------

function createLogFile(dir: string, name: string, targetBytes: number): string {
  const filePath = path.join(dir, name);
  const chunks: string[] = [];
  let bytes = 0;
  let lineIndex = 0;

  while (bytes < targetBytes) {
    const line = `2026-12-13T07:00:${String(lineIndex % 60).padStart(2, "0")}.${String(lineIndex % 1000).padStart(3, "0")}Z [info] [desktop] event=${lineIndex} status=ok payload=diagnostics-tail-benchmark-entry-${lineIndex}\n`;
    chunks.push(line);
    bytes += Buffer.byteLength(line, "utf-8");
    lineIndex++;
  }

  writeFileSync(filePath, chunks.join(""), "utf-8");
  return filePath;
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

const tempDir = mkdtempSync(path.join(tmpdir(), "paseo-desktop-cli-io-bench-"));

try {
  const scenarios = [
    { label: "1 MB log (last 50 lines)", bytes: 1 * 1024 * 1024, lines: 50, calls: 20 },
    { label: "20 MB log (last 50 lines)", bytes: 20 * 1024 * 1024, lines: 50, calls: 5 },
  ] as const;

  console.log("Desktop tailFile Paired Benchmark (median ms)");
  console.log("=".repeat(88));

  for (const scenario of scenarios) {
    const filePath = createLogFile(tempDir, `${scenario.bytes}.log`, scenario.bytes);
    const baseResult = baselineTailFile(filePath, scenario.lines);
    const optResult = tailFile(filePath, scenario.lines);
    assert.deepEqual(optResult, baseResult, `Result mismatch for ${scenario.label}`);

    let sink = 0;
    const baseMs = benchSync(
      () => {
        for (let i = 0; i < scenario.calls; i++) {
          sink += baselineTailFile(filePath, scenario.lines).length;
        }
      },
      1,
      5,
    );
    const optMs = benchSync(
      () => {
        for (let i = 0; i < scenario.calls; i++) {
          sink += tailFile(filePath, scenario.lines).length;
        }
      },
      1,
      5,
    );

    const speedup = baseMs / optMs;
    const basePerCall = baseMs / scenario.calls;
    const optPerCall = optMs / scenario.calls;

    console.log(
      `${scenario.label.padEnd(28)} | baseline: ${basePerCall.toFixed(3)} ms/call | opt: ${optPerCall.toFixed(3)} ms/call | speedup: ${speedup.toFixed(1)}x (sink=${sink})`,
    );
  }

  console.log("");
  console.log(
    "Note: fetchOneShotTimelineItems (--since) was intentionally NOT early-stopped because",
  );
  console.log("timeline timestamps are explicitly non-monotonic (logs.ts:454, logs.test.ts:133).");
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
