import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { decodeUtf8 } from "../paseo/packages/app/src/utils/decode-utf8.ts";
import {
  assertTransportFrameFits,
  decodeBase64ToBytes,
} from "../paseo/packages/client/src/daemon-client-core.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baselines
// ---------------------------------------------------------------------------

function baselineDecodeBase64ToBytes(base64: string): Uint8Array {
  const binary = globalThis.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function baselineAssertTransportFrameFits(
  frame: string | Uint8Array | ArrayBuffer,
  maxBytes: number,
): void {
  if (typeof frame !== "string") {
    if (frame.byteLength > maxBytes) {
      throw new Error(`Message is too large to send (${frame.byteLength} > ${maxBytes})`);
    }
    return;
  }
  if (frame.length * 3 <= maxBytes) return;
  const size = new TextEncoder().encode(frame).byteLength;
  if (size > maxBytes) {
    throw new Error(`Message is too large to send (${size} > ${maxBytes})`);
  }
}

function baselineDecodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

// ---------------------------------------------------------------------------
// Deterministic fixtures
// ---------------------------------------------------------------------------

function makeBinaryPayload(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) {
    bytes[i] = (i * 31 + 17) & 0xff;
  }
  return bytes;
}

function makeUtf8Frame(targetBytes: number): string {
  const unit = '{"type":"agent_stream","text":"hello café 日本語 🚀 line"}\n';
  const unitBytes = Buffer.byteLength(unit, "utf8");
  const repeats = Math.max(1, Math.floor(targetBytes / unitBytes));
  return unit.repeat(repeats);
}

function makeUtf8Chunks(count: number): Uint8Array[] {
  const encoder = new TextEncoder();
  const templates = [
    "stdout: compiling module src/index.ts\n",
    "const café = '中文 🙂 100%';\n",
    "\x1b[32m✓\x1b[0m 42 tests passed in 128ms\n",
    '{"type":"delta","seq":1024,"text":"streaming chunk"}\n',
  ];
  const encoded = templates.map((t) => encoder.encode(t));
  return Array.from({ length: count }, (_, i) => encoded[i % encoded.length]!);
}

// ---------------------------------------------------------------------------
// Paired benchmark harness
// ---------------------------------------------------------------------------

interface PairedStats {
  name: string;
  baselineMedianMs: number;
  optimizedMedianMs: number;
  speedup: number;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function runPaired(
  name: string,
  rounds: number,
  iterations: number,
  baselineFn: () => unknown,
  optimizedFn: () => unknown,
): PairedStats {
  // Warmup
  for (let i = 0; i < Math.min(3, iterations); i += 1) {
    baselineFn();
    optimizedFn();
  }

  const baselineSamples: number[] = [];
  const optimizedSamples: number[] = [];

  for (let round = 0; round < rounds; round += 1) {
    const runBaselineFirst = round % 2 === 0;
    if (runBaselineFirst) {
      const t0 = performance.now();
      for (let i = 0; i < iterations; i += 1) baselineFn();
      baselineSamples.push(performance.now() - t0);

      const t1 = performance.now();
      for (let i = 0; i < iterations; i += 1) optimizedFn();
      optimizedSamples.push(performance.now() - t1);
    } else {
      const t1 = performance.now();
      for (let i = 0; i < iterations; i += 1) optimizedFn();
      optimizedSamples.push(performance.now() - t1);

      const t0 = performance.now();
      for (let i = 0; i < iterations; i += 1) baselineFn();
      baselineSamples.push(performance.now() - t0);
    }
  }

  const baselineMedianMs = median(baselineSamples);
  const optimizedMedianMs = median(optimizedSamples);
  const speedup = baselineMedianMs / optimizedMedianMs;
  return { name, baselineMedianMs, optimizedMedianMs, speedup };
}

// ---------------------------------------------------------------------------
// Equivalence verification (assert.deepEqual)
// ---------------------------------------------------------------------------

const b64_64k = Buffer.from(makeBinaryPayload(64 * 1024)).toString("base64");
const b64_1m = Buffer.from(makeBinaryPayload(1024 * 1024)).toString("base64");

assert.deepEqual(decodeBase64ToBytes(b64_64k), baselineDecodeBase64ToBytes(b64_64k));
assert.deepEqual(decodeBase64ToBytes(b64_1m), baselineDecodeBase64ToBytes(b64_1m));

const frame10k = makeUtf8Frame(10 * 1024);
const frame256k = makeUtf8Frame(256 * 1024);
const frame1m = makeUtf8Frame(1024 * 1024);

const max10k = Buffer.byteLength(frame10k, "utf8");
const max256k = Buffer.byteLength(frame256k, "utf8");
const max1m = Buffer.byteLength(frame1m, "utf8");

function outcomeOf(fn: () => void): { threw: boolean } {
  try {
    fn();
    return { threw: false };
  } catch {
    return { threw: true };
  }
}

for (const [frame, maxBytes] of [
  [frame10k, max10k],
  [frame256k, max256k],
  [frame1m, max1m],
] as const) {
  assert.deepEqual(
    outcomeOf(() => assertTransportFrameFits(frame, maxBytes)),
    outcomeOf(() => baselineAssertTransportFrameFits(frame, maxBytes)),
  );
  assert.deepEqual(
    outcomeOf(() => assertTransportFrameFits(frame, maxBytes - 1)),
    outcomeOf(() => baselineAssertTransportFrameFits(frame, maxBytes - 1)),
  );
}

const utf8Chunks10k = makeUtf8Chunks(10_000);
assert.deepEqual(
  utf8Chunks10k.map((chunk) => decodeUtf8(chunk)),
  utf8Chunks10k.map((chunk) => baselineDecodeUtf8(chunk)),
);

// ---------------------------------------------------------------------------
// Run benchmarks
// ---------------------------------------------------------------------------

const results: PairedStats[] = [
  runPaired(
    "decodeBase64ToBytes (64 KB, 100 iters)",
    9,
    100,
    () => baselineDecodeBase64ToBytes(b64_64k),
    () => decodeBase64ToBytes(b64_64k),
  ),
  runPaired(
    "decodeBase64ToBytes (1 MB, 15 iters)",
    9,
    15,
    () => baselineDecodeBase64ToBytes(b64_1m),
    () => decodeBase64ToBytes(b64_1m),
  ),
  runPaired(
    "assertTransportFrameFits (10 KB near-limit, 2000 iters)",
    9,
    2000,
    () => baselineAssertTransportFrameFits(frame10k, Math.ceil(max10k * 1.5)),
    () => assertTransportFrameFits(frame10k, Math.ceil(max10k * 1.5)),
  ),
  runPaired(
    "assertTransportFrameFits (256 KB near-limit, 200 iters)",
    9,
    200,
    () => baselineAssertTransportFrameFits(frame256k, Math.ceil(max256k * 1.5)),
    () => assertTransportFrameFits(frame256k, Math.ceil(max256k * 1.5)),
  ),
  runPaired(
    "assertTransportFrameFits (1 MB near-limit, 50 iters)",
    9,
    50,
    () => baselineAssertTransportFrameFits(frame1m, Math.ceil(max1m * 1.5)),
    () => assertTransportFrameFits(frame1m, Math.ceil(max1m * 1.5)),
  ),
  runPaired(
    "decodeUtf8 (10k chunks)",
    9,
    1,
    () => {
      let total = 0;
      for (let i = 0; i < utf8Chunks10k.length; i += 1) {
        total += baselineDecodeUtf8(utf8Chunks10k[i]!).length;
      }
      return total;
    },
    () => {
      let total = 0;
      for (let i = 0; i < utf8Chunks10k.length; i += 1) {
        total += decodeUtf8(utf8Chunks10k[i]!).length;
      }
      return total;
    },
  ),
];

console.log("\n=== Client Base64 / UTF-8 Frame / TextDecoder Benchmark ===\n");
for (const r of results) {
  console.log(
    `${r.name.padEnd(58)} | baseline: ${r.baselineMedianMs.toFixed(2).padStart(7)} ms | optimized: ${r.optimizedMedianMs.toFixed(2).padStart(7)} ms | speedup: ${r.speedup.toFixed(2)}x`,
  );
}
console.log("\nAll assert.deepEqual equivalence checks passed.");
