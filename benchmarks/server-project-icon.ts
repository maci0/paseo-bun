import assert from "node:assert/strict";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import {
  collectIconCandidatePaths,
  ICON_PATTERNS,
} from "../paseo/packages/server/src/utils/project-icon.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation
// ---------------------------------------------------------------------------

function baselineMatchesPattern(filename: string, pattern: string): boolean {
  if (pattern.includes("*")) {
    const regexPattern = pattern.replace(/\./g, "\\.").replace(/\*/g, ".*");
    return new RegExp(`^${regexPattern}$`).test(filename);
  }
  return filename === pattern;
}

function baselineCollectIconCandidatePaths(
  dir: string,
  entries: readonly string[],
  patterns: readonly string[] = ICON_PATTERNS,
): string[] {
  const candidatePaths: string[] = [];
  for (const pattern of patterns) {
    for (const entry of entries) {
      if (baselineMatchesPattern(entry, pattern)) {
        candidatePaths.push(join(dir, entry));
      }
    }
  }
  return candidatePaths;
}

// ---------------------------------------------------------------------------
// Fixture builders & benchmark harness
// ---------------------------------------------------------------------------

function buildDirEntries(noiseCount: number, extras: readonly string[]): string[] {
  const exts = [".ts", ".tsx", ".js", ".css", ".png", ".svg", ".json", ".md"];
  const entries: string[] = [];
  const half = Math.floor(noiseCount / 2);

  for (let i = 0; i < half; i++) {
    entries.push(`asset-${String(i).padStart(4, "0")}${exts[i % exts.length]!}`);
  }
  for (const extra of extras) {
    entries.push(extra);
  }
  for (let i = half; i < noiseCount; i++) {
    entries.push(`asset-${String(i).padStart(4, "0")}${exts[i % exts.length]!}`);
  }
  return entries;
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

const DIR = "/workspace/org/repo/public";
const DIR_SIZES = [200, 500, 1000] as const;
const CALLS = 100;

console.log(
  `Server project-icon collectIconCandidatePaths Benchmark (${CALLS.toLocaleString()} calls, median ms)`,
);
console.log("=".repeat(96));

for (const size of DIR_SIZES) {
  const scenarios: Array<[string, string[]]> = [
    [`miss (${size} entries)`, buildDirEntries(size, [])],
    [`exact hit (${size} entries)`, buildDirEntries(size, ["favicon.svg"])],
    [`wildcard hit (${size} entries)`, buildDirEntries(size, ["android-chrome-192x192.png"])],
    [
      `priority tie (${size} entries)`,
      buildDirEntries(size, [
        "favicon.ico",
        "mstile-150x150.png",
        "favicon-96x96.png",
        "favicon-32x32.png",
        "logo.svg",
        "icon-512.png",
        "favicon.png",
      ]),
    ],
  ];

  for (const [label, entries] of scenarios) {
    const baseResult = baselineCollectIconCandidatePaths(DIR, entries, ICON_PATTERNS);
    const optResult = collectIconCandidatePaths(DIR, entries, ICON_PATTERNS);
    assert.deepEqual(optResult, baseResult, `Result mismatch for ${label}`);

    let sink = 0;
    const baseMs = benchSync(
      () => {
        for (let i = 0; i < CALLS; i++) {
          sink += baselineCollectIconCandidatePaths(DIR, entries, ICON_PATTERNS).length;
        }
      },
      1,
      3,
    );
    const optMs = benchSync(
      () => {
        for (let i = 0; i < CALLS; i++) {
          sink += collectIconCandidatePaths(DIR, entries, ICON_PATTERNS).length;
        }
      },
      2,
      5,
    );
    const speedup = baseMs / optMs;

    if (sink < 0) {
      throw new Error("unreachable");
    }

    console.log(
      `${label.padEnd(36)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
        .toFixed(2)
        .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
    );
  }
}
