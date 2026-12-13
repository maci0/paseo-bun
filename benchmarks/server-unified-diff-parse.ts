import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { unquoteGitPath } from "../paseo/packages/server/src/utils/git-quoted-path.ts";
import {
  parseDiff,
  type DiffHunk,
  type ParsedDiffFile,
} from "../paseo/packages/server/src/server/utils/diff-highlighter.ts";
import { splitGitPatchSections } from "../paseo/packages/server/src/server/diff/patches.ts";

// --- Baseline implementations (pre-optimization) ---

function baselineUsesDiffPathPrefixes(oldPath: string, newPath: string): boolean {
  return oldPath.startsWith("a/") && newPath.startsWith("b/");
}

function baselineExtractPathFromMetadata(lines: string[], prefix: "--- " | "+++ "): string | null {
  const line = lines.find((candidate) => candidate.startsWith(prefix));
  if (!line) {
    return null;
  }
  const path = unquoteGitPath(line.slice(prefix.length).replace(/\t.*$/, ""));
  return path === "/dev/null" ? null : path;
}

function baselineExtractPathFromDiffHeader(lines: string[]): string {
  const firstLine = lines[0] ?? "";
  const quotedPathMatch =
    firstLine.match(/^("(?:\\.|[^"\\])*") (.+)$/) ?? firstLine.match(/^(.+) ("(?:\\.|[^"\\])*")$/);
  if (quotedPathMatch) {
    const oldPath = unquoteGitPath(quotedPathMatch[1]);
    const newPath = unquoteGitPath(quotedPathMatch[2]);
    if (baselineUsesDiffPathPrefixes(oldPath, newPath)) {
      return newPath.slice(2);
    }
    return newPath;
  }

  const oldMetadata = baselineExtractPathFromMetadata(lines, "--- ");
  const newMetadata = baselineExtractPathFromMetadata(lines, "+++ ");
  const metadata = newMetadata ?? oldMetadata;
  if (metadata) {
    const prefixed =
      (oldMetadata !== null &&
        newMetadata !== null &&
        baselineUsesDiffPathPrefixes(oldMetadata, newMetadata)) ||
      firstLine === `a/${metadata.slice(2)} b/${metadata.slice(2)}`;
    return prefixed ? metadata.slice(2) : metadata;
  }
  const prefixedPathMatch = firstLine.match(/^a\/(.+) b\/(.+)$/);
  if (prefixedPathMatch) {
    return prefixedPathMatch[2];
  }

  const pathMatch = firstLine.match(/^(\S+)\s+(\S+)$/);
  if (pathMatch) {
    const [, oldPath, newPath] = pathMatch;
    const path = newPath === "/dev/null" ? oldPath : newPath;
    return baselineUsesDiffPathPrefixes(oldPath, newPath) ? path.slice(2) : path;
  }
  return "unknown";
}

function baselineParseHunkHeader(line: string): DiffHunk | null {
  const hunkMatch = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
  if (!hunkMatch) return null;
  return {
    oldStart: parseInt(hunkMatch[1], 10),
    oldCount: parseInt(hunkMatch[2] ?? "1", 10),
    newStart: parseInt(hunkMatch[3], 10),
    newCount: parseInt(hunkMatch[4] ?? "1", 10),
    lines: [{ type: "header", content: line.match(/^(@@ .+? @@)/)?.[1] ?? line }],
  };
}

function baselineParseSectionBody(lines: string[]): {
  hunks: DiffHunk[];
  additions: number;
  deletions: number;
} {
  const hunks: DiffHunk[] = [];
  let currentHunk: DiffHunk | null = null;
  let additions = 0;
  let deletions = 0;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];

    const newHunk = baselineParseHunkHeader(line);
    if (newHunk) {
      if (currentHunk) hunks.push(currentHunk);
      currentHunk = newHunk;
      continue;
    }

    if (!currentHunk) continue;

    if (line.startsWith("+")) {
      currentHunk.lines.push({ type: "add", content: line.slice(1) });
      additions++;
    } else if (line.startsWith("-")) {
      currentHunk.lines.push({ type: "remove", content: line.slice(1) });
      deletions++;
    } else if (line.startsWith(" ")) {
      currentHunk.lines.push({ type: "context", content: line.slice(1) });
    } else if (line.length > 0 && !line.startsWith("\\")) {
      currentHunk.lines.push({ type: "context", content: line });
    }
  }

  if (currentHunk) hunks.push(currentHunk);

  return { hunks, additions, deletions };
}

function baselineParseDiff(diffText: string): ParsedDiffFile[] {
  if (!diffText || diffText.trim().length === 0) {
    return [];
  }

  const files: ParsedDiffFile[] = [];
  const fileSections = diffText.split(/^diff --git /m).filter(Boolean);

  for (const section of fileSections) {
    const lines = section.split("\n");

    const isNew = section.includes("new file mode") || section.includes("--- /dev/null");
    const isDeleted = section.includes("deleted file mode") || section.includes("+++ /dev/null");
    const path = baselineExtractPathFromDiffHeader(lines);

    const { hunks, additions, deletions } = baselineParseSectionBody(lines);

    files.push({ path, isNew, isDeleted, additions, deletions, hunks });
  }

  return files;
}

interface Patch {
  stdout: string;
  truncated: boolean;
}

function baselineSplitGitPatchSections(stdout: string, maxBytes: number): Map<string, Patch> {
  const patches = new Map<string, Patch>();
  for (const section of stdout.split(/(?=^diff --git )/m).filter(Boolean)) {
    const hunkStart = section.indexOf("\n@@ ");
    const parsed = baselineParseDiff(hunkStart < 0 ? section : section.slice(0, hunkStart))[0];
    if (!parsed) throw new Error("Git returned an invalid patch header");
    const previous = patches.get(parsed.path)?.stdout ?? "";
    const combined = previous + section;
    patches.set(parsed.path, {
      stdout: combined,
      truncated: Buffer.byteLength(combined) > maxBytes,
    });
  }
  return patches;
}

// --- Fixture generator ---

function generateMultiFileDiff(targetBytes: number): string {
  const chunks: string[] = [];
  let totalBytes = 0;
  let fileIndex = 0;

  while (totalBytes < targetBytes) {
    const kind = fileIndex % 10;
    const dir = `packages/server/src/module-${fileIndex % 12}`;
    const name = `service-${fileIndex}.ts`;
    const filePath = `${dir}/${name}`;
    let section: string;

    if (kind === 0) {
      // New file
      const lines = [
        `diff --git a/${filePath} b/${filePath}`,
        "new file mode 100644",
        "index 0000000..1234567",
        "--- /dev/null",
        `+++ b/${filePath}`,
        "@@ -0,0 +1,40 @@",
      ];
      for (let i = 0; i < 40; i++) {
        lines.push(
          `+export function handler_${fileIndex}_${i}(input: string): string { return input.trim() + ":${i}"; }`,
        );
      }
      section = `${lines.join("\n")}\n`;
    } else if (kind === 1) {
      // Deleted file
      const lines = [
        `diff --git a/${filePath} b/${filePath}`,
        "deleted file mode 100644",
        "index 1234567..0000000",
        `--- a/${filePath}`,
        "+++ /dev/null",
        "@@ -1,25 +0,0 @@",
      ];
      for (let i = 0; i < 25; i++) {
        lines.push(`-const legacyValue_${fileIndex}_${i} = "deprecated-${i}";`);
      }
      section = `${lines.join("\n")}\n`;
    } else if (kind === 2) {
      // Binary file
      section = [
        `diff --git a/assets/icon-${fileIndex}.png b/assets/icon-${fileIndex}.png`,
        "index 89abcdef..0123456 100644",
        `Binary files a/assets/icon-${fileIndex}.png and b/assets/icon-${fileIndex}.png differ`,
        "",
      ].join("\n");
    } else if (kind === 3) {
      // Renamed file with edits
      const oldPath = `${dir}/old-service-${fileIndex}.ts`;
      const lines = [
        `diff --git a/${oldPath} b/${filePath}`,
        "similarity index 88%",
        `rename from ${oldPath}`,
        `rename to ${filePath}`,
        "index 1234567..89abcdef 100644",
        `--- a/${oldPath}`,
        `+++ b/${filePath}`,
        "@@ -10,12 +10,13 @@ export class RenamedService {",
        "   private readonly id: string;",
        "-  constructor(id: string) {",
        "+  constructor(id: string, private readonly label = 'default') {",
        "     this.id = id;",
        "   }",
        "+  // Note: diff --git a/fake b/fake inside a comment",
        "   public run(): string {",
        "-    return this.id;",
        "+    return `${this.id}:${this.label}`;",
        "   }",
        " }",
        "\\ No newline at end of file",
      ];
      section = `${lines.join("\n")}\n`;
    } else {
      // Multi-hunk modified file
      const lines = [
        `diff --git a/${filePath} b/${filePath}`,
        "index 1234567..89abcdef 100644",
        `--- a/${filePath}`,
        `+++ b/${filePath}`,
      ];
      for (let h = 0; h < 4; h++) {
        const start = h * 60 + 1;
        lines.push(`@@ -${start},20 +${start},22 @@ export function block_${h}() {`);
        for (let l = 0; l < 18; l++) {
          if (l % 6 === 2) {
            lines.push(`-  const prev_${h}_${l} = computeMetric(state, ${fileIndex}, ${l});`);
            lines.push(`+  const next_${h}_${l} = computeMetricFast(state, ${fileIndex}, ${l});`);
          } else if (l % 9 === 5) {
            lines.push(`+  recordSample(metrics, "${filePath}", ${start + l});`);
          } else {
            lines.push(`   const ctx_${h}_${l} = state.entries.get("k_${fileIndex}_${l}");`);
          }
        }
      }
      section = `${lines.join("\n")}\n`;
    }

    chunks.push(section);
    totalBytes += Buffer.byteLength(section);
    fileIndex++;
  }

  return chunks.join("");
}

// --- Benchmark harness ---

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function benchPaired(
  runBase: () => unknown,
  runOpt: () => unknown,
  reps: number,
  warmup = 2,
  samples = 9,
): { baseMs: number; optMs: number } {
  for (let w = 0; w < warmup; w++) {
    for (let r = 0; r < reps; r++) {
      runBase();
      runOpt();
    }
  }

  const baseSamples: number[] = [];
  const optSamples: number[] = [];

  for (let s = 0; s < samples; s++) {
    const baseFirst = s % 2 === 0;
    if (baseFirst) {
      const t0 = performance.now();
      for (let r = 0; r < reps; r++) runBase();
      baseSamples.push(performance.now() - t0);

      const t1 = performance.now();
      for (let r = 0; r < reps; r++) runOpt();
      optSamples.push(performance.now() - t1);
    } else {
      const t1 = performance.now();
      for (let r = 0; r < reps; r++) runOpt();
      optSamples.push(performance.now() - t1);

      const t0 = performance.now();
      for (let r = 0; r < reps; r++) runBase();
      baseSamples.push(performance.now() - t0);
    }
  }

  return { baseMs: median(baseSamples), optMs: median(optSamples) };
}

const diff100k = generateMultiFileDiff(100 * 1024);
const diff1m = generateMultiFileDiff(1024 * 1024);
const diff5m = generateMultiFileDiff(5 * 1024 * 1024);
const MAX_PATCH_BYTES = 256 * 1024;

interface Scenario {
  label: string;
  reps: number;
  runBase: () => unknown;
  runOpt: () => unknown;
}

const scenarios: Scenario[] = [
  {
    label: `parseDiff 100KB (${(Buffer.byteLength(diff100k) / 1024).toFixed(0)}KB, x20)`,
    reps: 20,
    runBase: () => baselineParseDiff(diff100k),
    runOpt: () => parseDiff(diff100k),
  },
  {
    label: `parseDiff 1MB (${(Buffer.byteLength(diff1m) / 1024).toFixed(0)}KB, x5)`,
    reps: 5,
    runBase: () => baselineParseDiff(diff1m),
    runOpt: () => parseDiff(diff1m),
  },
  {
    label: `parseDiff 5MB (${(Buffer.byteLength(diff5m) / 1024).toFixed(0)}KB, x1)`,
    reps: 1,
    runBase: () => baselineParseDiff(diff5m),
    runOpt: () => parseDiff(diff5m),
  },
  {
    label: `Patches.load split 100KB (${(Buffer.byteLength(diff100k) / 1024).toFixed(0)}KB, x50)`,
    reps: 50,
    runBase: () => baselineSplitGitPatchSections(diff100k, MAX_PATCH_BYTES),
    runOpt: () => splitGitPatchSections(diff100k, MAX_PATCH_BYTES),
  },
  {
    label: `Patches.load split 1MB (${(Buffer.byteLength(diff1m) / 1024).toFixed(0)}KB, x10)`,
    reps: 10,
    runBase: () => baselineSplitGitPatchSections(diff1m, MAX_PATCH_BYTES),
    runOpt: () => splitGitPatchSections(diff1m, MAX_PATCH_BYTES),
  },
  {
    label: `Patches.load split 5MB (${(Buffer.byteLength(diff5m) / 1024).toFixed(0)}KB, x3)`,
    reps: 3,
    runBase: () => baselineSplitGitPatchSections(diff5m, MAX_PATCH_BYTES),
    runOpt: () => splitGitPatchSections(diff5m, MAX_PATCH_BYTES),
  },
];

console.log("Server Unified Diff Parse & Patch Load Benchmark (paired median ms)");
console.log("=".repeat(104));

for (const scenario of scenarios) {
  const baseOut = scenario.runBase();
  const optOut = scenario.runOpt();
  assert.deepEqual(optOut, baseOut, `Result mismatch for ${scenario.label}`);

  const { baseMs, optMs } = benchPaired(scenario.runBase, scenario.runOpt, scenario.reps);
  const speedup = baseMs / optMs;

  console.log(
    `${scenario.label.padEnd(50)} | base: ${baseMs.toFixed(2).padStart(7)}ms | opt: ${optMs
      .toFixed(3)
      .padStart(7)}ms | ${speedup.toFixed(2).padStart(6)}x`,
  );
}
