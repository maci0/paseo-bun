import assert from "node:assert/strict";
import {
  DIFF_HIGHLIGHT_STYLES,
  DiffOpcode,
  InvalidDiffFrameError,
  decodeDiffFrame,
  encodeDiffFrame,
  encodeDiffFrameChunks,
  type DiffBegin,
  type DiffBodies,
  type DiffBody,
  type DiffEnd,
  type DiffEntry,
  type DiffFrame,
  type DiffManifest,
  type DiffRun,
  type DiffStreamLine,
} from "../paseo/packages/protocol/src/binary-frames/diff";

// ---------------------------------------------------------------------------
// Baseline implementation (exact pre-optimization encoder from diff.ts)
// ---------------------------------------------------------------------------
const BASELINE_CHANGES = ["added", "modified", "deleted", "renamed"] as const;
const BASELINE_CONTENTS = ["text", "binary"] as const;
const BASELINE_KINDS = ["context", "add", "remove", "header"] as const;
const BASELINE_ERRORS = [
  null,
  "NOT_GIT_REPO",
  "REF_NOT_FOUND",
  "INVALID_COMPARE",
  "TOO_MANY_SUBSCRIPTIONS",
  "UNKNOWN",
] as const;
const baselineTextEncoder = new TextEncoder();

class BaselineWriter {
  private bytes = new Uint8Array(256);
  private length = 0;

  private reserve(additional: number): void {
    const required = this.length + additional;
    if (required <= this.bytes.length) return;
    const buffer = new Uint8Array(Math.max(required, this.bytes.length * 2));
    buffer.set(this.bytes);
    this.bytes = buffer;
  }
  byte(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 255)
      throw new InvalidDiffFrameError("Invalid byte");
    this.reserve(1);
    this.bytes[this.length++] = value;
  }
  uint(value: number): void {
    if (!Number.isSafeInteger(value) || value < 0)
      throw new InvalidDiffFrameError("Invalid unsigned integer");
    do {
      const next = value % 128;
      value = Math.floor(value / 128);
      this.byte(next + (value ? 128 : 0));
    } while (value);
  }
  str(value: string): void {
    if (!value.length) {
      this.uint(0);
      return;
    }
    const bytes = baselineTextEncoder.encode(value);
    this.uint(bytes.length);
    this.reserve(bytes.length);
    this.bytes.set(bytes, this.length);
    this.length += bytes.length;
  }
  finish(): Uint8Array {
    return this.bytes.slice(0, this.length);
  }
}

function baselineValidateRuns(line: DiffStreamLine): void {
  if (!line.runs) return;
  let length = 0;
  for (const run of line.runs) {
    if (!Number.isSafeInteger(run.length) || run.length <= 0)
      throw new InvalidDiffFrameError("Invalid run length");
    length += run.length;
  }
  if (length !== line.content.length) throw new InvalidDiffFrameError("Runs do not cover line");
}

function baselineWriteLine(writer: BaselineWriter, line: DiffStreamLine): void {
  baselineValidateRuns(line);
  writer.byte(BASELINE_KINDS.indexOf(line.type) | (line.runs ? 128 : 0));
  writer.str(line.content);
  writer.uint(line.runs ? line.runs.length : 0);
  for (const run of line.runs ?? []) {
    const style = DIFF_HIGHLIGHT_STYLES.findIndex((value) => value === run.style);
    writer.byte(Math.max(0, style));
    writer.uint(run.length);
  }
}

function baselineWriteEntries(writer: BaselineWriter, entries: DiffEntry[]): void {
  writer.uint(entries.length);
  for (const entry of entries) {
    if (entry.content === "binary" && entry.body)
      throw new InvalidDiffFrameError("Binary entry has a body");
    writer.str(entry.path);
    writer.str(entry.oldPath ?? "");
    writer.byte(BASELINE_CHANGES.indexOf(entry.change));
    writer.byte(BASELINE_CONTENTS.indexOf(entry.content));
    writer.uint(entry.additions);
    writer.uint(entry.deletions);
    writer.byte(Number(entry.body));
  }
}

function baselineWritePaths(writer: BaselineWriter, paths: string[]): void {
  writer.uint(paths.length);
  for (const path of paths) writer.str(path);
}

function baselineEncodeDiffFrame(frame: DiffFrame): Uint8Array {
  const writer = new BaselineWriter();
  writer.byte(frame.opcode);
  writer.byte(frame.slot);
  writer.byte(1);
  writer.uint(frame.revision);
  if (frame.opcode === DiffOpcode.Begin) {
    writer.uint(frame.baseRevision);
    writer.str(frame.baseSha);
    writer.str(frame.headSha);
    writer.str(frame.mergeBaseSha);
    baselineWriteEntries(writer, frame.entries);
  } else if (frame.opcode === DiffOpcode.Bodies) {
    writer.uint(frame.files.length);
    for (const file of frame.files) {
      writer.str(file.path);
      writer.uint(file.hunks.length);
      for (const hunk of file.hunks) {
        writer.uint(hunk.oldStart);
        writer.uint(hunk.oldCount);
        writer.uint(hunk.newStart);
        writer.uint(hunk.newCount);
        writer.uint(hunk.lines.length);
        for (const line of hunk.lines) baselineWriteLine(writer, line);
      }
    }
  } else if (frame.opcode === DiffOpcode.Manifest) {
    baselineWriteEntries(writer, frame.entries);
    baselineWritePaths(writer, frame.omitted);
  } else {
    writer.byte(Number(frame.diffTooLarge));
    baselineWritePaths(writer, frame.omitted);
    writer.byte(frame.error ? BASELINE_ERRORS.indexOf(frame.error.code) : 0);
    writer.str(frame.error ? frame.error.message : "");
  }
  return writer.finish();
}

const MANIFEST_CHUNK_COUNT = 8192;
const MANIFEST_CHUNK_BYTES = 1024 * 1024;

function* baselineEncodeManifestChunk(frame: DiffManifest): Generator<Uint8Array> {
  const bytes = baselineEncodeDiffFrame(frame);
  if (bytes.length <= MANIFEST_CHUNK_BYTES) {
    yield bytes;
    return;
  }
  const length = Math.max(frame.entries.length, frame.omitted.length);
  if (length <= 1) throw new InvalidDiffFrameError("Diff manifest item exceeds the frame budget");
  const middle = Math.floor(length / 2);
  yield* baselineEncodeManifestChunk({
    ...frame,
    entries: frame.entries.slice(0, middle),
    omitted: frame.omitted.slice(0, middle),
  });
  yield* baselineEncodeManifestChunk({
    ...frame,
    entries: frame.entries.slice(middle),
    omitted: frame.omitted.slice(middle),
  });
}

function* baselineEncodeDiffFrameChunks(frame: DiffFrame): Generator<Uint8Array> {
  if (
    (frame.opcode === DiffOpcode.Begin && frame.entries.length <= MANIFEST_CHUNK_COUNT) ||
    (frame.opcode === DiffOpcode.End && frame.omitted.length <= MANIFEST_CHUNK_COUNT)
  ) {
    const bytes = baselineEncodeDiffFrame(frame);
    if (bytes.length <= MANIFEST_CHUNK_BYTES) {
      yield bytes;
      return;
    }
  }
  const header = {
    opcode: DiffOpcode.Manifest,
    slot: frame.slot,
    revision: frame.revision,
  } as const;
  if (frame.opcode === DiffOpcode.Begin) {
    yield baselineEncodeDiffFrame({ ...frame, entries: [] });
    for (let start = 0; start < frame.entries.length; start += MANIFEST_CHUNK_COUNT) {
      yield* baselineEncodeManifestChunk({
        ...header,
        entries: frame.entries.slice(start, start + MANIFEST_CHUNK_COUNT),
        omitted: [],
      });
    }
  } else if (frame.opcode === DiffOpcode.End) {
    for (let start = 0; start < frame.omitted.length; start += MANIFEST_CHUNK_COUNT) {
      yield* baselineEncodeManifestChunk({
        ...header,
        entries: [],
        omitted: frame.omitted.slice(start, start + MANIFEST_CHUNK_COUNT),
      });
    }
    yield baselineEncodeDiffFrame({ ...frame, omitted: [] });
  } else {
    yield baselineEncodeDiffFrame(frame);
  }
}

// ---------------------------------------------------------------------------
// Fixture builders
// ---------------------------------------------------------------------------
function buildHighlightedBodiesFrame(totalLines: number, nonAsciiRatio = 0.05): DiffBodies {
  const files: DiffBody[] = [];
  const fileCount = 50;
  const linesPerFile = Math.floor(totalLines / fileCount);
  const kinds = ["context", "add", "remove", "header"] as const;

  for (let f = 0; f < fileCount; f++) {
    const lines: DiffStreamLine[] = [];
    for (let l = 0; l < linesPerFile; l++) {
      const idx = f * linesPerFile + l;
      const type = kinds[idx % kinds.length]!;
      const isNonAscii = nonAsciiRatio > 0 && idx % Math.round(1 / nonAsciiRatio) === 0;
      const content = isNonAscii
        ? `  const item_${idx} = "café 🚀 — value_${idx}"; // résumé`
        : `  const item_${idx} = computeDelta(prevState[${idx}], nextState[${idx}]) + ${idx};`;

      // Build 8 realistic highlight runs covering exact content.length
      const parts: Array<{ style: string | null; len: number }> = [
        { style: null, len: 2 },
        { style: "keyword", len: 5 },
        { style: null, len: 1 },
        { style: "variable", len: 5 + String(idx).length },
        { style: "operator", len: 3 },
        { style: isNonAscii ? "string" : "function", len: 12 },
        { style: "punctuation", len: 4 },
      ];
      let used = 0;
      const runs: DiffRun[] = [];
      for (const p of parts) {
        if (used + p.len >= content.length) break;
        runs.push({ style: p.style, length: p.len });
        used += p.len;
      }
      if (used < content.length) {
        runs.push({
          style: DIFF_HIGHLIGHT_STYLES[(idx % (DIFF_HIGHLIGHT_STYLES.length - 1)) + 1]!,
          length: content.length - used,
        });
      }
      lines.push({ type, content, runs });
    }
    files.push({
      path: `packages/protocol/src/binary-frames/module-${String(f).padStart(3, "0")}.ts`,
      hunks: [
        {
          oldStart: 1,
          oldCount: linesPerFile,
          newStart: 1,
          newCount: linesPerFile,
          lines,
        },
      ],
    });
  }

  return {
    opcode: DiffOpcode.Bodies,
    slot: 1,
    revision: 42,
    files,
  };
}

function buildBeginFrame(entryCount: number, longPaths = false): DiffBegin {
  const changes = ["added", "modified", "deleted", "renamed"] as const;
  const entries: DiffEntry[] = [];
  const prefix = longPaths
    ? "packages/very-deep/nested/workspace/directory/".repeat(4)
    : "packages/";
  for (let i = 0; i < entryCount; i++) {
    const change = changes[i % changes.length]!;
    const isBinary = i % 20 === 0;
    const num = String(i).padStart(6, "0");
    entries.push({
      path: `${prefix}mod-${i % 64}/file-${num}${i % 37 === 0 ? "-é" : ""}.ts`,
      oldPath: change === "renamed" ? `${prefix}old-${i % 64}/file-${num}.ts` : null,
      change,
      content: isBinary ? "binary" : "text",
      additions: isBinary ? 0 : (i * 13) % 500,
      deletions: isBinary ? 0 : (i * 7) % 300,
      body: !isBinary,
    });
  }
  return {
    opcode: DiffOpcode.Begin,
    slot: 2,
    revision: 123456,
    baseRevision: 123455,
    baseSha: "a".repeat(40),
    headSha: "b".repeat(40),
    mergeBaseSha: "c".repeat(40),
    entries,
  };
}

function formatSpeedup(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "∞x";
  return `${(beforeMs / afterMs).toFixed(2)}x`;
}

function measureMedian(rounds: number, fn: () => unknown): number {
  fn(); // warmup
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

// ---------------------------------------------------------------------------
// 0. Edge-case equivalence verification
// ---------------------------------------------------------------------------
{
  const varintBoundaryAscii127ToUtf8128 = `${"a".repeat(126)}é`;
  const varintBoundary16382To16384 = `${"x".repeat(16381)}€`;
  const loneSurrogate = "ok\uD800tail\uDC00end";
  const edgeBodies: DiffBodies = {
    opcode: DiffOpcode.Bodies,
    slot: 255,
    revision: Number.MAX_SAFE_INTEGER,
    files: [
      {
        path: "\uFEFFcafé/😀.ts",
        hunks: [
          {
            oldStart: 0,
            oldCount: 128,
            newStart: 16384,
            newCount: 2097152,
            lines: [
              { type: "context", content: "" },
              {
                type: "add",
                content: varintBoundaryAscii127ToUtf8128,
                runs: [{ style: "string", length: varintBoundaryAscii127ToUtf8128.length }],
              },
              {
                type: "remove",
                content: varintBoundary16382To16384,
                runs: [{ style: "diffDeletion", length: varintBoundary16382To16384.length }],
              },
              {
                type: "header",
                content: loneSurrogate,
                runs: [
                  { style: "unknown-style", length: 3 },
                  { style: null, length: loneSurrogate.length - 3 },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  const baseBytes = baselineEncodeDiffFrame(edgeBodies);
  const optBytes = encodeDiffFrame(edgeBodies);
  assert.deepEqual(optBytes, baseBytes, "edge Bodies exact bytes mismatch");
  assert.deepEqual(
    decodeDiffFrame(optBytes),
    decodeDiffFrame(baseBytes),
    "edge Bodies decoded output mismatch",
  );

  const edgeEnd: DiffEnd = {
    opcode: DiffOpcode.End,
    slot: 3,
    revision: 99,
    diffTooLarge: true,
    omitted: ["a.ts", "é/😀.ts", varintBoundaryAscii127ToUtf8128],
    error: { code: "TOO_MANY_SUBSCRIPTIONS", message: "limit hit 🚀" },
  };
  const baseEndBytes = baselineEncodeDiffFrame(edgeEnd);
  const optEndBytes = encodeDiffFrame(edgeEnd);
  assert.deepEqual(optEndBytes, baseEndBytes, "edge End exact bytes mismatch");
  assert.deepEqual(decodeDiffFrame(optEndBytes), edgeEnd, "edge End roundtrip mismatch");
}

// ---------------------------------------------------------------------------
// 1. 10k-line highlighted Bodies frame
// ---------------------------------------------------------------------------
console.log("=== encodeDiffFrame: 10k-line highlighted Bodies ===");
for (const { label, nonAsciiRatio } of [
  { label: "10,000 highlighted lines (pure ASCII)", nonAsciiRatio: 0 },
  { label: "10,000 highlighted lines (mixed ASCII + 5% UTF-8)", nonAsciiRatio: 0.05 },
]) {
  const frame = buildHighlightedBodiesFrame(10_000, nonAsciiRatio);
  const baseBytes = baselineEncodeDiffFrame(frame);
  const optBytes = encodeDiffFrame(frame);
  assert.deepEqual(optBytes, baseBytes, `Bodies exact bytes mismatch (${label})`);
  assert.deepEqual(decodeDiffFrame(optBytes), frame, `Bodies roundtrip mismatch (${label})`);

  const baseMs = measureMedian(7, () => baselineEncodeDiffFrame(frame));
  const optMs = measureMedian(7, () => encodeDiffFrame(frame));
  console.log(
    `${label} (${(optBytes.length / 1024).toFixed(0)} KiB): baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}

// ---------------------------------------------------------------------------
// 2. 20k-entry Begin frame (single encodeDiffFrame + chunked encodeDiffFrameChunks)
// ---------------------------------------------------------------------------
console.log("\n=== encodeDiffFrame / encodeDiffFrameChunks: 20k-entry Begin ===");
{
  const begin20k = buildBeginFrame(20_000, false);
  const baseBytes = baselineEncodeDiffFrame(begin20k);
  const optBytes = encodeDiffFrame(begin20k);
  assert.deepEqual(optBytes, baseBytes, "Begin 20k exact bytes mismatch");
  assert.deepEqual(decodeDiffFrame(optBytes), begin20k, "Begin 20k roundtrip mismatch");

  const baseMs = measureMedian(7, () => baselineEncodeDiffFrame(begin20k));
  const optMs = measureMedian(7, () => encodeDiffFrame(begin20k));
  console.log(
    `encodeDiffFrame 20,000 entries (${(optBytes.length / 1024).toFixed(0)} KiB): baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );

  const baseChunks = [...baselineEncodeDiffFrameChunks(begin20k)];
  const optChunks = [...encodeDiffFrameChunks(begin20k)];
  assert.equal(optChunks.length, baseChunks.length, "Begin 20k chunk count mismatch");
  for (let i = 0; i < baseChunks.length; i++) {
    assert.deepEqual(optChunks[i], baseChunks[i], `Begin 20k chunk[${i}] bytes mismatch`);
    assert.deepEqual(
      decodeDiffFrame(optChunks[i]!),
      decodeDiffFrame(baseChunks[i]!),
      `Begin 20k chunk[${i}] decoded mismatch`,
    );
  }

  const baseChunkMs = measureMedian(7, () => [...baselineEncodeDiffFrameChunks(begin20k)]);
  const optChunkMs = measureMedian(7, () => [...encodeDiffFrameChunks(begin20k)]);
  console.log(
    `encodeDiffFrameChunks 20,000 entries (${optChunks.length} chunks): baseline ${baseChunkMs.toFixed(2)} ms -> optimized ${optChunkMs.toFixed(2)} ms (${formatSpeedup(baseChunkMs, optChunkMs)})`,
  );
}

// ---------------------------------------------------------------------------
// 3. 20k-entry Begin frame with long paths (triggers encodeManifestChunk halving)
// ---------------------------------------------------------------------------
{
  const begin20kLong = buildBeginFrame(20_000, true);
  const baseChunks = [...baselineEncodeDiffFrameChunks(begin20kLong)];
  const optChunks = [...encodeDiffFrameChunks(begin20kLong)];
  assert.equal(optChunks.length, baseChunks.length, "Begin 20k long chunk count mismatch");
  for (let i = 0; i < baseChunks.length; i++) {
    assert.deepEqual(optChunks[i], baseChunks[i], `Begin 20k long chunk[${i}] bytes mismatch`);
    assert.deepEqual(
      decodeDiffFrame(optChunks[i]!),
      decodeDiffFrame(baseChunks[i]!),
      `Begin 20k long chunk[${i}] decoded mismatch`,
    );
  }

  const baseChunkMs = measureMedian(5, () => [...baselineEncodeDiffFrameChunks(begin20kLong)]);
  const optChunkMs = measureMedian(5, () => [...encodeDiffFrameChunks(begin20kLong)]);
  console.log(
    `encodeDiffFrameChunks 20,000 long-path entries (${optChunks.length} chunks, budget-split): baseline ${baseChunkMs.toFixed(2)} ms -> optimized ${optChunkMs.toFixed(2)} ms (${formatSpeedup(baseChunkMs, optChunkMs)})`,
  );
}
