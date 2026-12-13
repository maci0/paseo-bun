import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { fromByteArray, toByteArray } from "../paseo/node_modules/base64-js/index.js";
import nacl from "../paseo/node_modules/tweetnacl/nacl-fast.js";
import { arrayBufferToBase64, base64ToArrayBuffer } from "../paseo/packages/relay/src/base64.ts";
import {
  decrypt,
  deriveSharedKey,
  encrypt,
  generateKeyPair,
  type SharedKey,
} from "../paseo/packages/relay/src/crypto.ts";

const NONCE_LENGTH = nacl.box.nonceLength;

function baselineArrayBufferToBase64(buffer: ArrayBuffer): string {
  return fromByteArray(new Uint8Array(buffer));
}

function baselineBase64ToArrayBuffer(base64: string): ArrayBuffer {
  const normalized = (() => {
    const trimmed = base64.trim();
    const standard = trimmed.replace(/-/g, "+").replace(/_/g, "/");
    const padLen = (4 - (standard.length % 4)) % 4;
    return standard + "=".repeat(padLen);
  })();

  const bytes = toByteArray(normalized);
  const out = new Uint8Array(bytes.byteLength);
  out.set(bytes);
  return out.buffer;
}

function baselineToUint8(data: string | ArrayBuffer): Uint8Array {
  return typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
}

function baselineToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const out = new Uint8Array(bytes.byteLength);
  out.set(bytes);
  return out.buffer;
}

function baselineEncrypt(sharedKey: SharedKey, data: string | ArrayBuffer): ArrayBuffer {
  const nonce = nacl.randomBytes(NONCE_LENGTH);
  const plaintext = baselineToUint8(data);
  const ciphertext = nacl.box.after(plaintext, nonce, sharedKey);
  const out = new Uint8Array(nonce.byteLength + ciphertext.byteLength);
  out.set(nonce, 0);
  out.set(ciphertext, nonce.byteLength);
  return baselineToArrayBuffer(out);
}

function baselineDecrypt(sharedKey: SharedKey, data: ArrayBuffer): ArrayBuffer {
  const bytes = new Uint8Array(data);
  if (bytes.byteLength < NONCE_LENGTH) {
    throw new Error("Ciphertext bundle too short");
  }

  const nonce = bytes.slice(0, NONCE_LENGTH);
  const ciphertext = bytes.slice(NONCE_LENGTH);
  const opened = nacl.box.open.after(ciphertext, nonce, sharedKey);
  if (!opened) {
    throw new Error("Decryption failed");
  }

  return baselineToArrayBuffer(opened);
}

function makePayload(size: number): ArrayBuffer {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) {
    bytes[i] = (i * 73 + 29) & 0xff;
  }
  return bytes.buffer;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function benchPaired(
  baseFn: () => unknown,
  optFn: () => unknown,
  warmup = 2,
  samples = 7,
): { baseMs: number; optMs: number } {
  for (let i = 0; i < warmup; i += 1) {
    baseFn();
    optFn();
  }

  const baseTimes: number[] = [];
  const optTimes: number[] = [];
  for (let i = 0; i < samples; i += 1) {
    if (i % 2 === 0) {
      const t0 = performance.now();
      baseFn();
      const t1 = performance.now();
      optFn();
      const t2 = performance.now();
      baseTimes.push(t1 - t0);
      optTimes.push(t2 - t1);
    } else {
      const t0 = performance.now();
      optFn();
      const t1 = performance.now();
      baseFn();
      const t2 = performance.now();
      optTimes.push(t1 - t0);
      baseTimes.push(t2 - t1);
    }
  }

  return { baseMs: median(baseTimes), optMs: median(optTimes) };
}

function main(): void {
  const sizes: Array<{ label: string; bytes: number; b64Iters: number; cryptoIters: number }> = [
    { label: "1 KB", bytes: 1024, b64Iters: 5000, cryptoIters: 2000 },
    { label: "64 KB", bytes: 64 * 1024, b64Iters: 400, cryptoIters: 200 },
    { label: "1 MB", bytes: 1024 * 1024, b64Iters: 25, cryptoIters: 20 },
  ];

  const daemon = generateKeyPair();
  const client = generateKeyPair();
  const sharedKey = deriveSharedKey(daemon.secretKey, client.publicKey);

  // Equivalence verification (byte-for-byte assert.deepEqual)
  for (const { label, bytes } of sizes) {
    const payload = makePayload(bytes);
    const baseEncoded = baselineArrayBufferToBase64(payload);
    const optEncoded = arrayBufferToBase64(payload);
    assert.deepEqual(optEncoded, baseEncoded, `base64 encode mismatch for ${label}`);

    const baseDecoded = new Uint8Array(baselineBase64ToArrayBuffer(baseEncoded));
    const optDecoded = new Uint8Array(base64ToArrayBuffer(optEncoded));
    assert.deepEqual(optDecoded, baseDecoded, `base64 decode mismatch for ${label}`);
    assert.deepEqual(optDecoded, new Uint8Array(payload), `base64 roundtrip mismatch for ${label}`);

    // Cross-compatibility: baseline encrypt -> optimized decrypt & optimized encrypt -> baseline decrypt
    const baseCipher = baselineEncrypt(sharedKey, payload);
    const optDecFromBase = new Uint8Array(decrypt(sharedKey, baseCipher));
    assert.deepEqual(optDecFromBase, new Uint8Array(payload), `opt decrypt mismatch for ${label}`);

    const optCipher = encrypt(sharedKey, payload);
    const baseDecFromOpt = new Uint8Array(baselineDecrypt(sharedKey, optCipher));
    assert.deepEqual(baseDecFromOpt, new Uint8Array(payload), `opt encrypt mismatch for ${label}`);
  }

  const sampleText = "Paseo relay E2EE payload 🚀 ".repeat(32);
  const baseTextCipher = baselineEncrypt(sharedKey, sampleText);
  const optTextCipher = encrypt(sharedKey, sampleText);
  assert.deepEqual(
    new Uint8Array(decrypt(sharedKey, baseTextCipher)),
    new Uint8Array(baselineDecrypt(sharedKey, optTextCipher)),
    "UTF-8 string encrypt/decrypt equivalence mismatch",
  );

  console.log("Relay Base64 & NaCl Crypto Benchmark (paired median ms)");
  console.log("=".repeat(88));

  for (const { label, bytes, b64Iters } of sizes) {
    const payload = makePayload(bytes);
    const encoded = arrayBufferToBase64(payload);

    const enc = benchPaired(
      () => {
        let len = 0;
        for (let i = 0; i < b64Iters; i += 1) {
          len += baselineArrayBufferToBase64(payload).length;
        }
        return len;
      },
      () => {
        let len = 0;
        for (let i = 0; i < b64Iters; i += 1) {
          len += arrayBufferToBase64(payload).length;
        }
        return len;
      },
    );
    const encSpeedup = enc.baseMs / enc.optMs;
    console.log(
      `${`base64 encode ${label} (x${b64Iters})`.padEnd(38)} | base: ${enc.baseMs
        .toFixed(2)
        .padStart(8)}ms | opt: ${enc.optMs.toFixed(2).padStart(7)}ms | ${encSpeedup
        .toFixed(2)
        .padStart(6)}x`,
    );

    const dec = benchPaired(
      () => {
        let len = 0;
        for (let i = 0; i < b64Iters; i += 1) {
          len += baselineBase64ToArrayBuffer(encoded).byteLength;
        }
        return len;
      },
      () => {
        let len = 0;
        for (let i = 0; i < b64Iters; i += 1) {
          len += base64ToArrayBuffer(encoded).byteLength;
        }
        return len;
      },
    );
    const decSpeedup = dec.baseMs / dec.optMs;
    console.log(
      `${`base64 decode ${label} (x${b64Iters})`.padEnd(38)} | base: ${dec.baseMs
        .toFixed(2)
        .padStart(8)}ms | opt: ${dec.optMs.toFixed(2).padStart(7)}ms | ${decSpeedup
        .toFixed(2)
        .padStart(6)}x`,
    );
  }

  for (const { label, bytes, cryptoIters } of sizes) {
    const payload = makePayload(bytes);
    const rt = benchPaired(
      () => {
        let len = 0;
        for (let i = 0; i < cryptoIters; i += 1) {
          const cipher = baselineEncrypt(sharedKey, payload);
          len += baselineDecrypt(sharedKey, cipher).byteLength;
        }
        return len;
      },
      () => {
        let len = 0;
        for (let i = 0; i < cryptoIters; i += 1) {
          const cipher = encrypt(sharedKey, payload);
          len += decrypt(sharedKey, cipher).byteLength;
        }
        return len;
      },
    );
    const rtSpeedup = rt.baseMs / rt.optMs;
    console.log(
      `${`nacl roundtrip ${label} (x${cryptoIters})`.padEnd(38)} | base: ${rt.baseMs
        .toFixed(2)
        .padStart(8)}ms | opt: ${rt.optMs.toFixed(2).padStart(7)}ms | ${rtSpeedup
        .toFixed(2)
        .padStart(6)}x`,
    );
  }

  const textIters = 2000;
  const textRt = benchPaired(
    () => {
      let len = 0;
      for (let i = 0; i < textIters; i += 1) {
        const cipher = baselineEncrypt(sharedKey, sampleText);
        len += baselineDecrypt(sharedKey, cipher).byteLength;
      }
      return len;
    },
    () => {
      let len = 0;
      for (let i = 0; i < textIters; i += 1) {
        const cipher = encrypt(sharedKey, sampleText);
        len += decrypt(sharedKey, cipher).byteLength;
      }
      return len;
    },
  );
  const textSpeedup = textRt.baseMs / textRt.optMs;
  console.log(
    `${`nacl roundtrip string ~1 KB (x${textIters})`.padEnd(38)} | base: ${textRt.baseMs
      .toFixed(2)
      .padStart(8)}ms | opt: ${textRt.optMs.toFixed(2).padStart(7)}ms | ${textSpeedup
      .toFixed(2)
      .padStart(6)}x`,
  );
}

main();
