import assert from "node:assert/strict";
import { sameFile } from "../paseo/packages/client/src/diff/stream";
import type { ParsedDiffFile } from "../paseo/packages/protocol/src/messages";

function baselineSameFile(a: ParsedDiffFile, b: ParsedDiffFile): boolean {
  if (
    a.path !== b.path ||
    a.oldPath !== b.oldPath ||
    a.isNew !== b.isNew ||
    a.isDeleted !== b.isDeleted ||
    a.additions !== b.additions ||
    a.deletions !== b.deletions ||
    a.status !== b.status
  )
    return false;
  if (a.hunks === b.hunks) return true;
  return JSON.stringify(a.hunks) === JSON.stringify(b.hunks);
}

function buildDiffFile(
  hunkCount: number,
  linesPerHunk: number,
  withTokens: boolean,
): ParsedDiffFile {
  const hunks: ParsedDiffFile["hunks"] = [];
  let additions = 0;
  let deletions = 0;
  for (let h = 0; h < hunkCount; h++) {
    const start = h * (linesPerHunk + 20) + 1;
    const lines: ParsedDiffFile["hunks"][number]["lines"] = [
      { type: "header", content: `@@ -${start},${linesPerHunk} +${start},${linesPerHunk} @@` },
    ];
    for (let l = 0; l < linesPerHunk; l++) {
      const mod = l % 5;
      let type: "remove" | "add" | "context" = "context";
      if (mod === 0) {
        type = "remove";
      } else if (mod === 1) {
        type = "add";
      }
      if (type === "add") additions++;
      else if (type === "remove") deletions++;
      const content = `  const value_${h}_${l} = computeMetric(input[${l}], "${h}:${l}");`;
      if (withTokens) {
        lines.push({
          type,
          content,
          tokens: [
            { text: "  ", style: null },
            { text: "const", style: "keyword" },
            { text: ` value_${h}_${l} = `, style: null },
            { text: "computeMetric", style: "function" },
            { text: `(input[${l}], `, style: null },
            { text: `"${h}:${l}"`, style: "string" },
            { text: ");", style: "punctuation" },
          ],
        });
      } else {
        lines.push({ type, content });
      }
    }
    hunks.push({
      oldStart: start,
      oldCount: linesPerHunk,
      newStart: start,
      newCount: linesPerHunk,
      lines,
    });
  }
  return {
    path: "packages/client/src/diff/large-component.tsx",
    isNew: false,
    isDeleted: false,
    additions,
    deletions,
    status: "ok",
    hunks,
  };
}

function mutateLineAt(file: ParsedDiffFile, hunkIndex: number, lineIndex: number): ParsedDiffFile {
  const clone = structuredClone(file);
  const line = clone.hunks[hunkIndex]!.lines[lineIndex]!;
  line.content = `${line.content} // changed`;
  if (line.tokens) {
    line.tokens.push({ text: " // changed", style: "comment" });
  }
  return clone;
}

function mutateTokenAt(file: ParsedDiffFile, hunkIndex: number, lineIndex: number): ParsedDiffFile {
  const clone = structuredClone(file);
  const line = clone.hunks[hunkIndex]!.lines[lineIndex]!;
  if (line.tokens && line.tokens.length > 0) {
    line.tokens[line.tokens.length - 1]!.style = "operator";
  } else {
    line.content = `${line.content}!`;
  }
  return clone;
}

function measureMedian(rounds: number, fn: () => unknown): number {
  fn(); // warmup
  const samples: number[] = [];
  for (let i = 0; i < rounds; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

function formatSpeedup(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "∞x";
  return `${(beforeMs / afterMs).toFixed(2)}x`;
}

interface Scenario {
  label: string;
  a: ParsedDiffFile;
  b: ParsedDiffFile;
  expected: boolean;
  iterations: number;
}

const tokenizedLarge = buildDiffFile(20, 40, true); // 20 hunks x 41 lines = 820 lines, ~5,600 tokens
const plainLarge = buildDiffFile(20, 40, false); // 20 hunks x 41 lines = 820 lines, no tokens
const plainMedium = buildDiffFile(8, 20, false); // 8 hunks x 21 lines = 168 lines, no tokens

const scenarios: Scenario[] = [
  {
    label: "tokenized 20x40h: unchanged clone (1k refreshes)",
    a: tokenizedLarge,
    b: structuredClone(tokenizedLarge),
    expected: true,
    iterations: 1_000,
  },
  {
    label: "tokenized 20x40h: changed at start (1k refreshes)",
    a: tokenizedLarge,
    b: mutateLineAt(tokenizedLarge, 0, 1),
    expected: false,
    iterations: 1_000,
  },
  {
    label: "tokenized 20x40h: changed at middle (1k refreshes)",
    a: tokenizedLarge,
    b: mutateLineAt(tokenizedLarge, 10, 20),
    expected: false,
    iterations: 1_000,
  },
  {
    label: "tokenized 20x40h: changed token at end (1k refreshes)",
    a: tokenizedLarge,
    b: mutateTokenAt(tokenizedLarge, 19, 40),
    expected: false,
    iterations: 1_000,
  },
  {
    label: "plain 20x40h: unchanged clone (2k refreshes)",
    a: plainLarge,
    b: structuredClone(plainLarge),
    expected: true,
    iterations: 2_000,
  },
  {
    label: "plain 20x40h: changed at start (2k refreshes)",
    a: plainLarge,
    b: mutateLineAt(plainLarge, 0, 1),
    expected: false,
    iterations: 2_000,
  },
  {
    label: "plain 20x40h: changed at middle (2k refreshes)",
    a: plainLarge,
    b: mutateLineAt(plainLarge, 10, 20),
    expected: false,
    iterations: 2_000,
  },
  {
    label: "plain 20x40h: changed at end (2k refreshes)",
    a: plainLarge,
    b: mutateLineAt(plainLarge, 19, 40),
    expected: false,
    iterations: 2_000,
  },
  {
    label: "plain 8x20h: unchanged clone (10k refreshes)",
    a: plainMedium,
    b: structuredClone(plainMedium),
    expected: true,
    iterations: 10_000,
  },
];

// Verify exact boolean equivalence on all scenarios before timing
for (const s of scenarios) {
  const baseRes = baselineSameFile(s.a, s.b);
  const optRes = sameFile(s.a, s.b);
  assert.equal(baseRes, s.expected, `baseline mismatch for ${s.label}`);
  assert.equal(optRes, baseRes, `optimized mismatch for ${s.label}`);
  assert.equal(sameFile(s.b, s.a), baselineSameFile(s.b, s.a), `symmetry mismatch for ${s.label}`);
}

console.log("=== Client DiffStream sameFile() Benchmark ===");
for (const s of scenarios) {
  const baseMs = measureMedian(3, () => {
    let matches = 0;
    for (let i = 0; i < s.iterations; i++) {
      if (baselineSameFile(s.a, s.b)) matches++;
    }
    return matches;
  });
  const optMs = measureMedian(3, () => {
    let matches = 0;
    for (let i = 0; i < s.iterations; i++) {
      if (sameFile(s.a, s.b)) matches++;
    }
    return matches;
  });
  console.log(
    `${s.label}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}
