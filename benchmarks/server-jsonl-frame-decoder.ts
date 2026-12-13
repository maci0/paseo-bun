import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  decodeCanonicalBase64,
  JSONL_PROVIDER_LINE_BYTES,
  JsonlFrameDecoder,
  ProviderLineReader,
  type JsonlFrameProblem,
} from "../paseo/packages/server/src/server/agent/providers/jsonl-frame-decoder.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation
// ---------------------------------------------------------------------------

const V2_FRAME_BYTES = 1024 * 1024;
const V2_REASSEMBLED_BYTES = 64 * 1024 * 1024;
const V2_CHUNK_BYTES = 256 * 1024;
const V2_BASE64_CHARS = Math.ceil(V2_CHUNK_BYTES / 3) * 4;
const V2_MAX_CHUNKS = Math.ceil(V2_REASSEMBLED_BYTES / V2_CHUNK_BYTES);

interface ChunkHeader {
  id: string;
  index: number;
  count: number;
  byteLength: number;
  data: string;
}

interface ChunkAssembly {
  id: string;
  count: number;
  byteLength: number;
  parts: Buffer[];
  bytes: number;
}

function objectFrame(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function chunkHeader(frame: Record<string, unknown>): ChunkHeader | null {
  const { chunkId, index, count, byteLength, data } = frame;
  if (
    typeof chunkId !== "string" ||
    chunkId.length === 0 ||
    chunkId.length > 128 ||
    typeof index !== "number" ||
    !Number.isSafeInteger(index) ||
    index < 0 ||
    typeof count !== "number" ||
    !Number.isSafeInteger(count) ||
    count < 2 ||
    count > V2_MAX_CHUNKS ||
    index >= count ||
    typeof byteLength !== "number" ||
    !Number.isSafeInteger(byteLength) ||
    byteLength < V2_FRAME_BYTES ||
    byteLength > V2_REASSEMBLED_BYTES ||
    typeof data !== "string" ||
    data.length === 0
  ) {
    return null;
  }
  return { id: chunkId, index, count, byteLength, data };
}

function baselineChunkBytes(data: string): Buffer | null {
  if (data.length > V2_BASE64_CHARS) return null;
  const bytes = Buffer.from(data, "base64");
  if (bytes.byteLength > V2_CHUNK_BYTES || bytes.toString("base64") !== data) return null;
  return bytes;
}

function optimizedChunkBytes(data: string): Buffer | null {
  if (data.length > V2_BASE64_CHARS) return null;
  return decodeCanonicalBase64(data, V2_CHUNK_BYTES);
}

class BaselineJsonlFrameDecoder {
  private readonly lines: ProviderLineReader;
  private assembly: ChunkAssembly | null = null;

  constructor(
    private readonly receiver: {
      frame(message: Record<string, unknown>): void;
      problem(problem: JsonlFrameProblem, detail?: unknown): void;
    },
  ) {
    this.lines = new ProviderLineReader(
      JSONL_PROVIDER_LINE_BYTES,
      (line) => {
        if (line.trim()) this.consumeLine(line);
      },
      (error) => {
        this.lines.close();
        this.drop("line-too-large", error);
      },
    );
  }

  write(chunk: Buffer | string): void {
    this.lines.write(chunk);
  }

  private consumeLine(line: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (error) {
      this.receiver.problem("invalid-json", { error, line });
      return;
    }
    const frame = objectFrame(parsed);
    if (!frame) return;
    if (frame.type !== "rpc_chunk") {
      this.receiver.frame(frame);
      return;
    }
    this.consumeChunk(frame);
  }

  private consumeChunk(frame: Record<string, unknown>): void {
    const header = chunkHeader(frame);
    if (!header) {
      this.drop("invalid-chunk", frame);
      return;
    }
    const bytes = baselineChunkBytes(header.data);
    if (!bytes) {
      this.drop("invalid-base64");
      return;
    }
    if (!this.assembly) {
      if (header.index !== 0) {
        this.receiver.problem("out-of-order-chunk");
        return;
      }
      this.assembly = {
        id: header.id,
        count: header.count,
        byteLength: header.byteLength,
        parts: [],
        bytes: 0,
      };
    }
    const assembly = this.assembly;
    if (
      assembly.id !== header.id ||
      assembly.count !== header.count ||
      assembly.byteLength !== header.byteLength ||
      assembly.parts.length !== header.index
    ) {
      this.drop("out-of-order-chunk");
      return;
    }
    assembly.parts.push(bytes);
    assembly.bytes += bytes.byteLength;
    if (assembly.bytes > assembly.byteLength) {
      this.drop("chunk-length-mismatch");
      return;
    }
    if (assembly.parts.length < assembly.count) return;
    this.assembly = null;
    if (assembly.bytes !== assembly.byteLength) {
      this.receiver.problem("chunk-length-mismatch");
      return;
    }
    this.finishAssembly(assembly.parts);
  }

  private finishAssembly(parts: Buffer[]): void {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts));
      const frame = objectFrame(JSON.parse(text));
      if (frame) this.receiver.frame(frame);
      else this.receiver.problem("invalid-chunk-payload");
    } catch (error) {
      this.receiver.problem("invalid-chunk-payload", error);
    }
  }

  private drop(problem: JsonlFrameProblem, detail?: unknown): void {
    this.assembly = null;
    this.receiver.problem(problem, detail);
  }
}

// ---------------------------------------------------------------------------
// Fixture builders & benchmark harness
// ---------------------------------------------------------------------------

function buildChunkedLines(
  targetPayloadBytes: number,
  chunkId: string,
): {
  lines: string[];
  base64Chunks: string[];
} {
  const wrapperOverhead = '{"type":"models","payload":""}'.length;
  const valueLen = Math.max(1, targetPayloadBytes - wrapperOverhead);
  const frame = { type: "models", payload: "a".repeat(valueLen) };
  const payload = Buffer.from(JSON.stringify(frame));
  const count = Math.ceil(payload.byteLength / V2_CHUNK_BYTES);
  const lines: string[] = [];
  const base64Chunks: string[] = [];

  for (let index = 0; index < count; index++) {
    const data = payload
      .subarray(index * V2_CHUNK_BYTES, (index + 1) * V2_CHUNK_BYTES)
      .toString("base64");
    base64Chunks.push(data);
    lines.push(
      `${JSON.stringify({
        type: "rpc_chunk",
        chunkId,
        index,
        count,
        byteLength: payload.byteLength,
        data,
      })}\n`,
    );
  }

  return { lines, base64Chunks };
}

function buildInvalidChunkLines(count: number): {
  lines: string[];
  base64Chunks: string[];
} {
  // Use 256 KiB - 6 bytes so unpadded 4-char tail variants still have expectedBytes <= 256 KiB
  // and genuinely exercise trailing-bit, bad-padding, whitespace, and base64url validation paths.
  const validRaw = Buffer.alloc(V2_CHUNK_BYTES - 6, 0x61).toString("base64");
  const prefix = validRaw.slice(0, -4);
  const variants = [
    `${prefix}AB==`, // non-zero trailing bits (==)
    `${prefix}AAB=`, // non-zero trailing bits (=)
    `${prefix}AA=A`, // bad padding placement
    `${prefix}AA\nA`, // whitespace
    `${prefix}AA-A`, // base64url char
    "A".repeat(V2_BASE64_CHARS), // 262146 decoded bytes > 256 KiB
  ];
  const lines: string[] = [];
  const base64Chunks: string[] = [];
  for (let i = 0; i < count; i++) {
    const data = variants[i % variants.length]!;
    base64Chunks.push(data);
    lines.push(
      `${JSON.stringify({
        type: "rpc_chunk",
        chunkId: `invalid-${i}`,
        index: 0,
        count: 4,
        byteLength: V2_FRAME_BYTES,
        data,
      })}\n`,
    );
  }
  return { lines, base64Chunks };
}

function runDecoder(
  DecoderCtor: typeof JsonlFrameDecoder | typeof BaselineJsonlFrameDecoder,
  lines: readonly string[],
): { frameCount: number; payloadLengths: number[]; problems: JsonlFrameProblem[] } {
  const payloadLengths: number[] = [];
  const problems: JsonlFrameProblem[] = [];
  const decoder = new DecoderCtor({
    frame: (message) => {
      payloadLengths.push(typeof message.payload === "string" ? message.payload.length : -1);
    },
    problem: (problem) => {
      problems.push(problem);
    },
  });
  for (let i = 0; i < lines.length; i++) {
    decoder.write(lines[i]!);
  }
  return { frameCount: payloadLengths.length, payloadLengths, problems };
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

const fixture16 = buildChunkedLines(16 * 1024 * 1024, "frame-16m");
const fixture32 = buildChunkedLines(32 * 1024 * 1024, "frame-32m");
const fixture64 = buildChunkedLines(64 * 1024 * 1024, "frame-64m");
const fixtureInvalid = buildInvalidChunkLines(128);

console.log("Server jsonl-frame-decoder Benchmark (median ms)");
console.log("=".repeat(96));

// 1. Direct chunkBytes validation + decode microbenchmark
const chunkBenchCases: Array<[string, readonly string[]]> = [
  ["chunkBytes valid 16 MiB (64x256KiB)", fixture16.base64Chunks],
  ["chunkBytes valid 64 MiB (256x256KiB)", fixture64.base64Chunks],
  ["chunkBytes invalid (128x256KiB)", fixtureInvalid.base64Chunks],
];

for (const [label, chunks] of chunkBenchCases) {
  const baseResults = chunks.map((c) => baselineChunkBytes(c)?.byteLength ?? -1);
  const optResults = chunks.map((c) => optimizedChunkBytes(c)?.byteLength ?? -1);
  assert.deepEqual(optResults, baseResults, `chunkBytes mismatch for ${label}`);

  let sink = 0;
  const baseMs = benchSync(
    () => {
      for (let i = 0; i < chunks.length; i++) {
        sink += baselineChunkBytes(chunks[i]!)?.byteLength ?? 0;
      }
    },
    1,
    5,
  );
  const optMs = benchSync(
    () => {
      for (let i = 0; i < chunks.length; i++) {
        sink += optimizedChunkBytes(chunks[i]!)?.byteLength ?? 0;
      }
    },
    2,
    7,
  );
  if (sink < 0) throw new Error("unreachable");

  console.log(
    `${label.padEnd(42)} | base: ${baseMs.toFixed(2).padStart(7)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(6)}ms | ${(baseMs / optMs).toFixed(2).padStart(6)}x`,
  );
}

console.log("-".repeat(96));

// 2. End-to-end JsonlFrameDecoder scenarios (16–64 MiB V2 frames + invalid chunks)
const decoderCases: Array<[string, readonly string[], number, number]> = [
  ["decode 16 MiB V2 frame (64 chunks)", fixture16.lines, 1, 5],
  ["decode 32 MiB V2 frame (128 chunks)", fixture32.lines, 1, 5],
  ["decode 64 MiB V2 frame (256 chunks)", fixture64.lines, 1, 3],
  ["decode 128 invalid 256 KiB chunks", fixtureInvalid.lines, 1, 5],
];

for (const [label, lines, warmup, runs] of decoderCases) {
  const baseResult = runDecoder(BaselineJsonlFrameDecoder, lines);
  const optResult = runDecoder(JsonlFrameDecoder, lines);
  assert.deepEqual(optResult, baseResult, `JsonlFrameDecoder mismatch for ${label}`);

  const baseMs = benchSync(() => runDecoder(BaselineJsonlFrameDecoder, lines), warmup, runs);
  const optMs = benchSync(() => runDecoder(JsonlFrameDecoder, lines), warmup, runs);

  console.log(
    `${label.padEnd(42)} | base: ${baseMs.toFixed(2).padStart(7)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(6)}ms | ${(baseMs / optMs).toFixed(2).padStart(6)}x`,
  );
}
