import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  computeInputIdentity,
  createAttributeAccumulator,
  quoteJsonString,
  quotePath,
} from "../paseo/packages/server/src/server/diff/inputs";

type AttrTriple = readonly [path: string, key: string, field: string];

function baselineQuotePath(path: string): string {
  let quoted = '"';
  for (const byte of Buffer.from(path)) {
    quoted +=
      byte >= 32 && byte <= 126 && byte !== 34 && byte !== 92
        ? String.fromCharCode(byte)
        : `\\${byte.toString(8).padStart(3, "0")}`;
  }
  return quoted + '"';
}

function baselineFingerprint(configIdentity: string, triples: readonly AttrTriple[]) {
  const attributes = new Map<string, string[]>();
  for (let i = 0; i < triples.length; i++) {
    const [path, key, field] = triples[i]!;
    let values = attributes.get(path);
    if (!values) attributes.set(path, (values = []));
    values.push(JSON.stringify([key, field]));
  }
  const hash = createHash("sha256").update(configIdentity);
  for (const filename of [...attributes.keys()].sort()) {
    hash.update(JSON.stringify([filename, attributes.get(filename)!.sort()])).update("\0");
  }
  return {
    fingerprint: hash.digest("hex"),
    attributes,
  };
}

function optimizedFingerprint(
  configIdentity: string,
  triples: readonly AttrTriple[],
  retainSerialized: boolean,
) {
  const acc = createAttributeAccumulator();
  for (let i = 0; i < triples.length; i++) {
    const [path, key, field] = triples[i]!;
    acc.add(path, key, field);
  }
  return acc.fingerprint(configIdentity, retainSerialized);
}

function formatSpeedup(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "∞x";
  return `${(beforeMs / afterMs).toFixed(2)}x`;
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

// ---------------------------------------------------------------------------
// 1. quotePath benchmarks (ASCII + special/UTF-8)
// ---------------------------------------------------------------------------
const asciiSample = Array.from(
  { length: 1_000 },
  (_, i) => `paseo/packages/server/src/server/diff/module-${i % 25}/file-${i}.ts`,
);
const specialSample = Array.from(
  { length: 1_000 },
  (_, i) => `paseo/packages/server/src/café "quoted"\\file-${i}\t🚀.ts`,
);

// Exact string equivalence verification
for (const path of [
  "",
  ...asciiSample,
  ...specialSample,
  'a"b\\c\nd\x00\x1f\x7f',
  "中文/日本語/file.md",
]) {
  assert.equal(quotePath(path), baselineQuotePath(path), `quotePath mismatch for ${path}`);
}

console.log("=== quotePath ===");
for (const total of [100_000, 1_000_000]) {
  const repeats = total / asciiSample.length;
  const baseMs = measureMedian(5, () => {
    let sum = 0;
    for (let r = 0; r < repeats; r++) {
      for (let i = 0; i < asciiSample.length; i++) sum += baselineQuotePath(asciiSample[i]!).length;
    }
    return sum;
  });
  const optMs = measureMedian(5, () => {
    let sum = 0;
    for (let r = 0; r < repeats; r++) {
      for (let i = 0; i < asciiSample.length; i++) sum += quotePath(asciiSample[i]!).length;
    }
    return sum;
  });
  console.log(
    `plain ASCII (${total.toLocaleString()} paths): baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}

{
  const total = 100_000;
  const repeats = total / specialSample.length;
  const baseMs = measureMedian(5, () => {
    let sum = 0;
    for (let r = 0; r < repeats; r++) {
      for (let i = 0; i < specialSample.length; i++) {
        sum += baselineQuotePath(specialSample[i]!).length;
      }
    }
    return sum;
  });
  const optMs = measureMedian(5, () => {
    let sum = 0;
    for (let r = 0; r < repeats; r++) {
      for (let i = 0; i < specialSample.length; i++) {
        sum += quotePath(specialSample[i]!).length;
      }
    }
    return sum;
  });
  console.log(
    `special/UTF-8 (${total.toLocaleString()} paths): baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}

// ---------------------------------------------------------------------------
// 2. Attribute fingerprinting & identityFor benchmarks
// ---------------------------------------------------------------------------
const ATTR_KEYS = ["text", "eol", "diff", "linguist-vendored", "filter", "merge", "binary"];
const ATTR_VALUES = ["auto", "lf", "typescript", "false", "lfs", "text", "unset"];
const CONFIG_IDENTITY = createHash("sha256").update("core.autocrlf=false\0").digest("hex");

function buildAttributeWorkload(numFiles: number, attrsPerFile: number, sorted: boolean) {
  const files = Array.from(
    { length: numFiles },
    (_, f) =>
      `packages/server/src/module-${String(f % 50).padStart(2, "0")}/file-${String(f).padStart(5, "0")}.ts`,
  );
  if (sorted) {
    files.sort();
  } else {
    files.reverse();
  }
  const triples: AttrTriple[] = [];
  const blobs = new Map<string, string>();
  for (let f = 0; f < numFiles; f++) {
    const path = files[f]!;
    blobs.set(path, `${String(f).padStart(8, "0")}abcdef0123456789abcdef0123456789`);
    for (let a = 0; a < attrsPerFile; a++) {
      triples.push([
        path,
        ATTR_KEYS[(f + a) % ATTR_KEYS.length]!,
        ATTR_VALUES[(f * 3 + a) % ATTR_VALUES.length]!,
      ]);
    }
  }
  return { files, triples, blobs };
}

console.log("\n=== Attribute fingerprinting (readInterpretation) ===");
for (const { numFiles, attrsPerFile, sorted, label } of [
  { numFiles: 20_000, attrsPerFile: 5, sorted: true, label: "100,000 attrs (20k files, sorted)" },
  {
    numFiles: 20_000,
    attrsPerFile: 5,
    sorted: false,
    label: "100,000 attrs (20k files, unsorted)",
  },
  { numFiles: 50_000, attrsPerFile: 5, sorted: true, label: "250,000 attrs (50k files, sorted)" },
]) {
  const { triples } = buildAttributeWorkload(numFiles, attrsPerFile, sorted);
  const expected = baselineFingerprint(CONFIG_IDENTITY, triples);
  const actual = optimizedFingerprint(CONFIG_IDENTITY, triples, false);
  assert.equal(actual.fingerprint, expected.fingerprint, `fingerprint mismatch for ${label}`);

  const baseMs = measureMedian(5, () => baselineFingerprint(CONFIG_IDENTITY, triples));
  const optMs = measureMedian(5, () => optimizedFingerprint(CONFIG_IDENTITY, triples, false));
  console.log(
    `${label}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}

console.log("\n=== Interpretation + identityFor (end-to-end) ===");
{
  const { files, triples, blobs } = buildAttributeWorkload(20_000, 5, true);

  const runBaseline = () => {
    const { fingerprint, attributes } = baselineFingerprint(CONFIG_IDENTITY, triples);
    let lastIdentity = "";
    for (let i = 0; i < files.length; i++) {
      const path = files[i]!;
      const attrs = attributes.get(path);
      const content = blobs.get(path) ?? null;
      lastIdentity = createHash("sha256")
        .update(JSON.stringify([CONFIG_IDENTITY, attrs ?? [], content]))
        .digest("hex");
    }
    return { fingerprint, lastIdentity };
  };

  const runOptimized = () => {
    const { fingerprint, serializedAttributes } = optimizedFingerprint(
      CONFIG_IDENTITY,
      triples,
      true,
    );
    const quotedConfig = quoteJsonString(CONFIG_IDENTITY);
    let lastIdentity = "";
    for (let i = 0; i < files.length; i++) {
      const path = files[i]!;
      const attrs = serializedAttributes.get(path);
      const content = blobs.get(path) ?? null;
      lastIdentity = computeInputIdentity(quotedConfig, attrs, content);
    }
    return { fingerprint, lastIdentity };
  };

  const expected = runBaseline();
  const actual = runOptimized();
  assert.equal(actual.fingerprint, expected.fingerprint, "end-to-end fingerprint mismatch");
  assert.equal(actual.lastIdentity, expected.lastIdentity, "end-to-end identityFor mismatch");

  const baseMs = measureMedian(5, runBaseline);
  const optMs = measureMedian(5, runOptimized);
  console.log(
    `20k files / 100k attrs + 20k identityFor: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)})`,
  );
}
