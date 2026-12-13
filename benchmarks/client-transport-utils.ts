import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  decodeMessageData,
  encodeUtf8String,
} from "../paseo/packages/client/src/daemon-client-transport-utils.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementations
// ---------------------------------------------------------------------------

function baselineDecodeMessageData(data: unknown): string | null {
  if (data === null || data === undefined) {
    return null;
  }
  if (typeof data === "string") {
    return data;
  }
  if (typeof ArrayBuffer !== "undefined" && data instanceof ArrayBuffer) {
    if (typeof Buffer !== "undefined") {
      return Buffer.from(data).toString("utf8");
    }
    if (typeof TextDecoder !== "undefined") {
      return new TextDecoder().decode(data);
    }
  }
  if (ArrayBuffer.isView(data)) {
    const view = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (typeof Buffer !== "undefined") {
      return Buffer.from(view).toString("utf8");
    }
    if (typeof TextDecoder !== "undefined") {
      return new TextDecoder().decode(view);
    }
  }
  if (typeof (data as { toString?: () => string }).toString === "function") {
    return (data as { toString: () => string }).toString();
  }
  return null;
}

function baselineEncodeUtf8String(value: string): Uint8Array {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(value);
  }
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(value, "utf8"));
  }
  const out = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i++) {
    out[i] = value.charCodeAt(i) & 0xff;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Synthetic payloads
// ---------------------------------------------------------------------------

function buildJsonPayload(targetBytes: number, includeUtf8: boolean): string {
  const chunk = includeUtf8
    ? '{"id":"msg-1","text":"hello café 日本語 🚀","seq":12345},'
    : '{"id":"msg-1","text":"assistant stream delta token chunk","seq":12345},';
  const repeats = Math.max(1, Math.ceil(targetBytes / chunk.length));
  return `[${chunk.repeat(repeats).slice(0, -1)}]`;
}

function makeSlicedInputs(text: string, prefix = 13, suffix = 11) {
  const encoded = Buffer.from(text, "utf8");
  const backing = new Uint8Array(prefix + encoded.byteLength + suffix);
  backing.fill(0x5a);
  backing.set(encoded, prefix);
  return {
    buffer: Buffer.from(encoded),
    slicedBuffer: Buffer.from(backing.buffer).subarray(prefix, prefix + encoded.byteLength),
    uint8Slice: backing.subarray(prefix, prefix + encoded.byteLength),
    dataViewSlice: new DataView(backing.buffer, prefix, encoded.byteLength),
    arrayBuffer: backing.buffer.slice(prefix, prefix + encoded.byteLength),
  };
}

// ---------------------------------------------------------------------------
// Exact equivalence verification
// ---------------------------------------------------------------------------

function verifyEquivalence(): void {
  const samples = [
    "",
    "ping",
    buildJsonPayload(512, false),
    buildJsonPayload(4096, true),
    "café naïve 日本語 中文 🚀🎉👨‍👩‍👧‍👦",
  ];

  for (const sample of samples) {
    const inputs = makeSlicedInputs(sample);
    const decodeCases: unknown[] = [
      null,
      undefined,
      sample,
      inputs.buffer,
      inputs.slicedBuffer,
      inputs.uint8Slice,
      inputs.dataViewSlice,
      inputs.arrayBuffer,
      42,
    ];
    for (const input of decodeCases) {
      assert.deepEqual(decodeMessageData(input), baselineDecodeMessageData(input));
    }
    assert.deepEqual(encodeUtf8String(sample), baselineEncodeUtf8String(sample));
  }

  // Verify browser fallback (Buffer === undefined)
  const originalBuffer = globalThis.Buffer;
  try {
    (globalThis as { Buffer?: typeof Buffer }).Buffer = undefined;
    for (const sample of samples) {
      const encoded = new TextEncoder().encode(sample);
      const backing = new Uint8Array(9 + encoded.byteLength + 5);
      backing.fill(0x5a);
      backing.set(encoded, 9);
      const uint8Slice = backing.subarray(9, 9 + encoded.byteLength);
      const dataViewSlice = new DataView(backing.buffer, 9, encoded.byteLength);
      const arrayBuffer = backing.buffer.slice(9, 9 + encoded.byteLength);

      assert.deepEqual(decodeMessageData(uint8Slice), baselineDecodeMessageData(uint8Slice));
      assert.deepEqual(decodeMessageData(dataViewSlice), baselineDecodeMessageData(dataViewSlice));
      assert.deepEqual(decodeMessageData(arrayBuffer), baselineDecodeMessageData(arrayBuffer));
    }
  } finally {
    (globalThis as { Buffer?: typeof Buffer }).Buffer = originalBuffer;
  }
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function runPair(name: string, baseFn: () => number, optFn: () => number): void {
  const warmup = 2;
  const runs = 7;
  let baseChecksum = 0;
  let optChecksum = 0;
  for (let i = 0; i < warmup; i += 1) {
    baseChecksum = baseFn();
    optChecksum = optFn();
  }
  const baseSamples: number[] = [];
  const optSamples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const t0 = performance.now();
    baseChecksum = baseFn();
    baseSamples.push(performance.now() - t0);
    const t1 = performance.now();
    optChecksum = optFn();
    optSamples.push(performance.now() - t1);
  }
  assert.deepEqual(optChecksum, baseChecksum, `checksum mismatch in ${name}`);
  const baseMs = median(baseSamples);
  const optMs = median(optSamples);
  const speedup = baseMs / optMs;
  console.log(
    `  ${name.padEnd(46)} baseline=${baseMs.toFixed(2).padStart(7)}ms  optimized=${optMs.toFixed(2).padStart(7)}ms  (${speedup.toFixed(2)}x)`,
  );
}

verifyEquivalence();

const payload4kAscii = buildJsonPayload(4096, false);
const payload4kUtf8 = buildJsonPayload(4096, true);
const payload64kUtf8 = buildJsonPayload(65536, true);
const payloadShort = '{"type":"ping","ts":1734060000000}';

const inputs4kAscii = makeSlicedInputs(payload4kAscii);
const inputs4kUtf8 = makeSlicedInputs(payload4kUtf8);
const inputs64kUtf8 = makeSlicedInputs(payload64kUtf8);

console.log("=== daemon-client-transport-utils ===");

const ITER_4K = 10_000;
const ITER_64K = 2_000;
const ITER_BROWSER_4K = 2_000;
const ITER_ENCODE_SHORT = 25_000;
const ITER_ENCODE_4K = 5_000;

runPair(
  `decodeMessageData Buffer 4 KiB (${ITER_4K.toLocaleString()}x)`,
  () => {
    let acc = 0;
    for (let i = 0; i < ITER_4K; i += 1) {
      acc += baselineDecodeMessageData(inputs4kAscii.buffer)!.length;
    }
    return acc;
  },
  () => {
    let acc = 0;
    for (let i = 0; i < ITER_4K; i += 1) {
      acc += decodeMessageData(inputs4kAscii.buffer)!.length;
    }
    return acc;
  },
);

runPair(
  `decodeMessageData Uint8Array slice 4 KiB (${ITER_4K.toLocaleString()}x)`,
  () => {
    let acc = 0;
    for (let i = 0; i < ITER_4K; i += 1) {
      acc += baselineDecodeMessageData(inputs4kUtf8.uint8Slice)!.length;
    }
    return acc;
  },
  () => {
    let acc = 0;
    for (let i = 0; i < ITER_4K; i += 1) {
      acc += decodeMessageData(inputs4kUtf8.uint8Slice)!.length;
    }
    return acc;
  },
);

runPair(
  `decodeMessageData DataView slice 4 KiB (${ITER_4K.toLocaleString()}x)`,
  () => {
    let acc = 0;
    for (let i = 0; i < ITER_4K; i += 1) {
      acc += baselineDecodeMessageData(inputs4kUtf8.dataViewSlice)!.length;
    }
    return acc;
  },
  () => {
    let acc = 0;
    for (let i = 0; i < ITER_4K; i += 1) {
      acc += decodeMessageData(inputs4kUtf8.dataViewSlice)!.length;
    }
    return acc;
  },
);

runPair(
  `decodeMessageData Buffer 64 KiB (${ITER_64K.toLocaleString()}x)`,
  () => {
    let acc = 0;
    for (let i = 0; i < ITER_64K; i += 1) {
      acc += baselineDecodeMessageData(inputs64kUtf8.buffer)!.length;
    }
    return acc;
  },
  () => {
    let acc = 0;
    for (let i = 0; i < ITER_64K; i += 1) {
      acc += decodeMessageData(inputs64kUtf8.buffer)!.length;
    }
    return acc;
  },
);

// Browser fallback (no Buffer)
const originalBuffer = globalThis.Buffer;
try {
  (globalThis as { Buffer?: typeof Buffer }).Buffer = undefined;
  runPair(
    `decodeMessageData browser Uint8Array 4 KiB (${ITER_BROWSER_4K.toLocaleString()}x)`,
    () => {
      let acc = 0;
      for (let i = 0; i < ITER_BROWSER_4K; i += 1) {
        acc += baselineDecodeMessageData(inputs4kUtf8.uint8Slice)!.length;
      }
      return acc;
    },
    () => {
      let acc = 0;
      for (let i = 0; i < ITER_BROWSER_4K; i += 1) {
        acc += decodeMessageData(inputs4kUtf8.uint8Slice)!.length;
      }
      return acc;
    },
  );
} finally {
  (globalThis as { Buffer?: typeof Buffer }).Buffer = originalBuffer;
}

runPair(
  `encodeUtf8String short JSON (${ITER_ENCODE_SHORT.toLocaleString()}x)`,
  () => {
    let acc = 0;
    for (let i = 0; i < ITER_ENCODE_SHORT; i += 1) {
      acc += baselineEncodeUtf8String(payloadShort).byteLength;
    }
    return acc;
  },
  () => {
    let acc = 0;
    for (let i = 0; i < ITER_ENCODE_SHORT; i += 1) {
      acc += encodeUtf8String(payloadShort).byteLength;
    }
    return acc;
  },
);

runPair(
  `encodeUtf8String 4 KiB UTF-8 (${ITER_ENCODE_4K.toLocaleString()}x)`,
  () => {
    let acc = 0;
    for (let i = 0; i < ITER_ENCODE_4K; i += 1) {
      acc += baselineEncodeUtf8String(payload4kUtf8).byteLength;
    }
    return acc;
  },
  () => {
    let acc = 0;
    for (let i = 0; i < ITER_ENCODE_4K; i += 1) {
      acc += encodeUtf8String(payload4kUtf8).byteLength;
    }
    return acc;
  },
);
