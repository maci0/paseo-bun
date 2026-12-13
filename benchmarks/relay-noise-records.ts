import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { chacha20poly1305 } from "../paseo/node_modules/@noble/ciphers/chacha.js";
import {
  CipherState as OptimizedCipherState,
  NOISE_MAX_MESSAGE_BYTES,
  NOISE_TAG_BYTES,
  NoiseProtocolError,
} from "../paseo/packages/relay/src/noise/cipher-state.js";
import {
  MAX_CHUNK_DATA_BYTES,
  MAX_FRAME_BYTES,
  chunkCount,
  decodeProtectedRecord as optimizedDecodeProtectedRecord,
  encodeProtectedRecord as optimizedEncodeProtectedRecord,
  protectedRecordByteLength,
  type DecodedFrame,
  type FrameKind,
} from "../paseo/packages/relay/src/protected-records.js";

// ---------------------------------------------------------------------------
// Pre-optimization baselines (exact original logic before this change)
// ---------------------------------------------------------------------------

const MAX_NONCE = (1n << 64n) - 1n;
const EMPTY_AD = new Uint8Array(0);
const KIND_TEXT = 0x00;
const KIND_BINARY = 0x01;
const FLAG_FIRST = 0x01;
const FLAG_FINAL = 0x02;
const HEADER_BYTES = 6;
const LENGTH_PREFIX_BYTES = 2;

function baselineEncodeNonce(n: bigint): Uint8Array {
  const nonce = new Uint8Array(12);
  let value = n;
  for (let i = 4; i < 12; i += 1) {
    nonce[i] = Number(value & 0xffn);
    value >>= 8n;
  }
  return nonce;
}

class BaselineCipherState {
  private k: Uint8Array | null = null;
  private n = 0n;

  initializeKey(key: Uint8Array | null, nonce = 0n): void {
    this.k = key;
    this.n = nonce;
  }

  nonce(): bigint {
    return this.n;
  }

  encryptWithAd(ad: Uint8Array, plaintext: Uint8Array): Uint8Array {
    if (this.k === null) return plaintext;
    if (this.n === MAX_NONCE) throw new NoiseProtocolError("nonce exhausted");
    const nonce = baselineEncodeNonce(this.n);
    this.n += 1n;
    return chacha20poly1305(this.k, nonce, ad).encrypt(plaintext);
  }

  decryptWithAd(ad: Uint8Array, ciphertext: Uint8Array): Uint8Array {
    if (this.k === null) return ciphertext;
    if (this.n === MAX_NONCE) throw new NoiseProtocolError("nonce exhausted");
    let plaintext: Uint8Array;
    try {
      plaintext = chacha20poly1305(this.k, baselineEncodeNonce(this.n), ad).decrypt(ciphertext);
    } catch {
      throw new NoiseProtocolError("authentication failed");
    }
    this.n += 1n;
    return plaintext;
  }
}

function writeU16(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 8) & 0xff;
  target[offset + 1] = value & 0xff;
}

function readU16(source: Uint8Array, offset: number): number {
  return (source[offset]! << 8) | source[offset + 1]!;
}

function writeU32(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

function readU32(source: Uint8Array, offset: number): number {
  return (
    ((source[offset]! << 24) >>> 0) +
    (source[offset + 1]! << 16) +
    (source[offset + 2]! << 8) +
    source[offset + 3]!
  );
}

function baselineEncodeProtectedRecord(
  kind: FrameKind,
  frame: Uint8Array,
  sender: BaselineCipherState,
): Uint8Array {
  if (frame.byteLength > MAX_FRAME_BYTES) throw new NoiseProtocolError("frame too large");
  const chunks = chunkCount(frame.byteLength);
  const out = new Uint8Array(protectedRecordByteLength(frame.byteLength));
  let offset = 0;
  for (let index = 0; index < chunks; index += 1) {
    const start = index * MAX_CHUNK_DATA_BYTES;
    const data = frame.subarray(start, Math.min(frame.byteLength, start + MAX_CHUNK_DATA_BYTES));
    const plaintext = new Uint8Array(HEADER_BYTES + data.byteLength);
    plaintext[0] = kind === "text" ? KIND_TEXT : KIND_BINARY;
    plaintext[1] = (index === 0 ? FLAG_FIRST : 0) | (index === chunks - 1 ? FLAG_FINAL : 0);
    writeU32(plaintext, 2, frame.byteLength);
    plaintext.set(data, HEADER_BYTES);
    const ciphertext = sender.encryptWithAd(EMPTY_AD, plaintext);
    writeU16(out, offset, ciphertext.byteLength);
    out.set(ciphertext, offset + LENGTH_PREFIX_BYTES);
    offset += LENGTH_PREFIX_BYTES + ciphertext.byteLength;
  }
  return out;
}

function readBaselineChunkLength(record: Uint8Array, offset: number): number {
  if (record.byteLength - offset < LENGTH_PREFIX_BYTES) {
    throw new NoiseProtocolError("record truncated");
  }
  const ciphertextLength = readU16(record, offset);
  const start = offset + LENGTH_PREFIX_BYTES;
  if (
    ciphertextLength < NOISE_TAG_BYTES + HEADER_BYTES ||
    ciphertextLength > NOISE_MAX_MESSAGE_BYTES
  ) {
    throw new NoiseProtocolError("invalid chunk length");
  }
  if (record.byteLength - start < ciphertextLength) {
    throw new NoiseProtocolError("record truncated");
  }
  return ciphertextLength;
}

function baselineDecodeProtectedRecord(
  record: Uint8Array,
  receiver: BaselineCipherState,
): DecodedFrame {
  let offset = 0;
  let assembly: {
    kind: FrameKind;
    totalLength: number;
    expectedChunks: number;
    frame: Uint8Array;
    written: number;
    index: number;
  } | null = null;
  while (offset < record.byteLength) {
    if (assembly !== null && assembly.index >= assembly.expectedChunks) {
      throw new NoiseProtocolError("unexpected chunk after final");
    }
    const ciphertextLength = readBaselineChunkLength(record, offset);
    const start = offset + LENGTH_PREFIX_BYTES;
    const plaintext = receiver.decryptWithAd(
      EMPTY_AD,
      record.subarray(start, start + ciphertextLength),
    );
    const flags = plaintext[1]!;
    if ((flags & ~(FLAG_FIRST | FLAG_FINAL)) !== 0) {
      throw new NoiseProtocolError("reserved flag set");
    }
    const kindByte = plaintext[0]!;
    const kind: FrameKind = kindByte === KIND_TEXT ? "text" : "binary";
    const isFirst = (flags & FLAG_FIRST) !== 0;
    const isFinal = (flags & FLAG_FINAL) !== 0;
    const totalLength = readU32(plaintext, 2);
    const data = plaintext.subarray(HEADER_BYTES);
    offset = start + ciphertextLength;

    if (assembly === null) {
      if (!isFirst) throw new NoiseProtocolError("record does not start with FIRST");
      if (protectedRecordByteLength(totalLength) !== record.byteLength) {
        throw new NoiseProtocolError("record length mismatch");
      }
      assembly = {
        kind,
        totalLength,
        expectedChunks: chunkCount(totalLength),
        frame: new Uint8Array(totalLength),
        written: 0,
        index: 0,
      };
    } else {
      if (isFirst) throw new NoiseProtocolError("FIRST repeated inside record");
      if (kind !== assembly.kind) throw new NoiseProtocolError("frame kind changed inside record");
      if (totalLength !== assembly.totalLength) {
        throw new NoiseProtocolError("frame length changed inside record");
      }
    }
    const isLastExpected = assembly.index === assembly.expectedChunks - 1;
    if (isFinal !== isLastExpected) throw new NoiseProtocolError("FINAL flag mismatch");
    const expectedData = isLastExpected
      ? assembly.totalLength - assembly.index * MAX_CHUNK_DATA_BYTES
      : MAX_CHUNK_DATA_BYTES;
    if (data.byteLength !== expectedData) throw new NoiseProtocolError("chunk size mismatch");
    assembly.frame.set(data, assembly.written);
    assembly.written += data.byteLength;
    assembly.index += 1;
  }
  if (assembly === null) throw new NoiseProtocolError("empty record");
  if (assembly.index !== assembly.expectedChunks || assembly.written !== assembly.totalLength) {
    throw new NoiseProtocolError("record incomplete");
  }
  return { kind: assembly.kind, data: assembly.frame };
}

// ---------------------------------------------------------------------------
// Test payloads & deterministic key
// ---------------------------------------------------------------------------

const KEY = new Uint8Array(32).map((_, i) => (i * 13 + 7) & 0xff);
const PAYLOAD_SIZES = [256, 4096, 65536] as const;

function makePayload(size: number): Uint8Array {
  const buf = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) {
    buf[i] = (i * 31 + 17) & 0xff;
  }
  return buf;
}

// ---------------------------------------------------------------------------
// Byte-for-byte parity verification
// ---------------------------------------------------------------------------

function verifyParity(): void {
  const sizes = [0, 256, 4096, MAX_CHUNK_DATA_BYTES, 65536];
  for (const size of sizes) {
    const payload = makePayload(size);

    // 1. CipherState encryptWithAd / decryptWithAd parity (for <= 65535 B)
    if (size <= NOISE_MAX_MESSAGE_BYTES - NOISE_TAG_BYTES) {
      const bSend = new BaselineCipherState();
      const bRecv = new BaselineCipherState();
      const oSend = new OptimizedCipherState();
      const oRecv = new OptimizedCipherState();
      bSend.initializeKey(KEY.slice());
      bRecv.initializeKey(KEY.slice());
      oSend.initializeKey(KEY.slice());
      oRecv.initializeKey(KEY.slice());

      const bCt = bSend.encryptWithAd(EMPTY_AD, payload);
      const oCt = oSend.encryptWithAd(EMPTY_AD, payload);
      assert.deepEqual(oCt, bCt, `CipherState ciphertext mismatch for size=${size}`);

      const bPt = bRecv.decryptWithAd(EMPTY_AD, bCt);
      const oPt = oRecv.decryptWithAd(EMPTY_AD, oCt);
      assert.deepEqual(oPt, bPt, `CipherState plaintext mismatch for size=${size}`);
      assert.deepEqual(oPt, payload, `CipherState roundtrip mismatch for size=${size}`);
    }

    // 2. Protected record encode/decode parity (and cross-interop)
    for (const kind of ["text", "binary"] as const) {
      const bSend = new BaselineCipherState();
      const bRecv = new BaselineCipherState();
      const oSend = new OptimizedCipherState();
      const oRecv = new OptimizedCipherState();
      bSend.initializeKey(KEY.slice());
      bRecv.initializeKey(KEY.slice());
      oSend.initializeKey(KEY.slice());
      oRecv.initializeKey(KEY.slice());

      const bRec = baselineEncodeProtectedRecord(kind, payload, bSend);
      const oRec = optimizedEncodeProtectedRecord(kind, payload, oSend);
      assert.deepEqual(oRec, bRec, `ProtectedRecord wire mismatch for kind=${kind} size=${size}`);

      const bDec = baselineDecodeProtectedRecord(oRec, bRecv);
      const oDec = optimizedDecodeProtectedRecord(bRec, oRecv);
      assert.equal(oDec.kind, bDec.kind);
      assert.deepEqual(
        new Uint8Array(oDec.data),
        new Uint8Array(bDec.data),
        `ProtectedRecord decoded data mismatch for kind=${kind} size=${size}`,
      );
      assert.deepEqual(
        new Uint8Array(oDec.data),
        payload,
        `ProtectedRecord roundtrip mismatch for kind=${kind} size=${size}`,
      );
      assert.equal(oSend.nonce(), bSend.nonce());
      assert.equal(oRecv.nonce(), bRecv.nonce());
    }
  }
}

// ---------------------------------------------------------------------------
// Paired benchmark harness
// ---------------------------------------------------------------------------

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

interface PairedResult {
  label: string;
  size: number;
  baselineUs: number;
  optimizedUs: number;
  speedup: number;
  baselineMBs: number;
  optimizedMBs: number;
}

function runPaired(
  label: string,
  size: number,
  iterations: number,
  rounds: number,
  baselineFn: () => void,
  optimizedFn: () => void,
): PairedResult {
  // Warmup
  const warmup = Math.min(200, Math.max(20, Math.floor(iterations / 5)));
  for (let i = 0; i < warmup; i += 1) {
    baselineFn();
    optimizedFn();
  }

  const baselineSamples: number[] = [];
  const optimizedSamples: number[] = [];

  for (let r = 0; r < rounds; r += 1) {
    const first = r % 2 === 0 ? "baseline" : "optimized";
    if (first === "baseline") {
      const t0 = performance.now();
      for (let i = 0; i < iterations; i += 1) baselineFn();
      const t1 = performance.now();
      baselineSamples.push(((t1 - t0) * 1000) / iterations);

      const t2 = performance.now();
      for (let i = 0; i < iterations; i += 1) optimizedFn();
      const t3 = performance.now();
      optimizedSamples.push(((t3 - t2) * 1000) / iterations);
    } else {
      const t0 = performance.now();
      for (let i = 0; i < iterations; i += 1) optimizedFn();
      const t1 = performance.now();
      optimizedSamples.push(((t1 - t0) * 1000) / iterations);

      const t2 = performance.now();
      for (let i = 0; i < iterations; i += 1) baselineFn();
      const t3 = performance.now();
      baselineSamples.push(((t3 - t2) * 1000) / iterations);
    }
  }

  const baselineUs = median(baselineSamples);
  const optimizedUs = median(optimizedSamples);
  const speedup = baselineUs / optimizedUs;
  const baselineMBs = size / (baselineUs * 1.048576);
  const optimizedMBs = size / (optimizedUs * 1.048576);
  return { label, size, baselineUs, optimizedUs, speedup, baselineMBs, optimizedMBs };
}

function main(): void {
  verifyParity();
  console.log("Parity check PASSED (assert.deepEqual bit-exact across 0B..64KB)\n");

  const rounds = 9;
  const results: PairedResult[] = [];

  for (const size of PAYLOAD_SIZES) {
    const payload = makePayload(size);
    let iters = 8000;
    if (size === 65536) {
      iters = 300;
    } else if (size === 4096) {
      iters = 2000;
    }

    // 1. CipherState encrypt + decrypt (clamp 64KB to max Noise plaintext 65519B)
    const cipherSize = Math.min(size, NOISE_MAX_MESSAGE_BYTES - NOISE_TAG_BYTES);
    const cipherPayload = payload.subarray(0, cipherSize);
    const bSendCipher = new BaselineCipherState();
    const bRecvCipher = new BaselineCipherState();
    const oSendCipher = new OptimizedCipherState();
    const oRecvCipher = new OptimizedCipherState();
    bSendCipher.initializeKey(KEY.slice());
    bRecvCipher.initializeKey(KEY.slice());
    oSendCipher.initializeKey(KEY.slice());
    oRecvCipher.initializeKey(KEY.slice());

    results.push(
      runPaired(
        `CipherState enc+dec (${size} B)`,
        cipherSize,
        iters,
        rounds,
        () => {
          const ct = bSendCipher.encryptWithAd(EMPTY_AD, cipherPayload);
          bRecvCipher.decryptWithAd(EMPTY_AD, ct);
        },
        () => {
          const ct = oSendCipher.encryptWithAd(EMPTY_AD, cipherPayload);
          oRecvCipher.decryptWithAd(EMPTY_AD, ct);
        },
      ),
    );

    // 2. ProtectedRecord encode + decode (note: 64 KB spans 2 Noise chunks)
    const bSendRec = new BaselineCipherState();
    const bRecvRec = new BaselineCipherState();
    const oSendRec = new OptimizedCipherState();
    const oRecvRec = new OptimizedCipherState();
    bSendRec.initializeKey(KEY.slice());
    bRecvRec.initializeKey(KEY.slice());
    oSendRec.initializeKey(KEY.slice());
    oRecvRec.initializeKey(KEY.slice());

    results.push(
      runPaired(
        `ProtectedRecord enc+dec (${size} B)`,
        size,
        iters,
        rounds,
        () => {
          const wire = baselineEncodeProtectedRecord("binary", payload, bSendRec);
          baselineDecodeProtectedRecord(wire, bRecvRec);
        },
        () => {
          const wire = optimizedEncodeProtectedRecord("binary", payload, oSendRec);
          optimizedDecodeProtectedRecord(wire, oRecvRec);
        },
      ),
    );
  }

  console.log(
    `${"Benchmark".padEnd(36)} | ${"Baseline".padStart(10)} | ${"Optimized".padStart(10)} | ${"Speedup".padStart(8)} | ${"Throughput".padStart(14)}`,
  );
  console.log("-".repeat(90));
  for (const r of results) {
    console.log(
      `${r.label.padEnd(36)} | ${`${r.baselineUs.toFixed(2)} us`.padStart(10)} | ${`${r.optimizedUs.toFixed(2)} us`.padStart(10)} | ${`${r.speedup.toFixed(2)}x`.padStart(8)} | ${`${r.optimizedMBs.toFixed(1)} MB/s`.padStart(14)}`,
    );
  }
}

main();
