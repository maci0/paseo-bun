import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fingerprintRequest } from "../paseo/packages/server/src/server/message-receipts/index.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation of digest / fingerprintRequest
// ---------------------------------------------------------------------------

function baselineFingerprintRequest(value: unknown): string {
  return createHash("sha256")
    .update(
      JSON.stringify(value, (_key, candidate: unknown) => {
        if (candidate !== null && typeof candidate === "object" && !Array.isArray(candidate)) {
          return Object.fromEntries(
            Object.entries(candidate).sort(([a], [b]) => a.localeCompare(b)),
          );
        }
        return candidate;
      }),
    )
    .digest("hex");
}

// ---------------------------------------------------------------------------
// Dataset & benchmark harness
// ---------------------------------------------------------------------------

function buildUnsortedPayloads(count: number): unknown[] {
  const payloads: unknown[] = [];
  for (let i = 0; i < count; i++) {
    payloads.push({
      text: `Fix issue #${i} in server/message-receipts/index.ts`,
      requestId: `req-${i}`,
      agentId: `agent-${i % 16}`,
      metadata: {
        retryCount: i % 3,
        source: "mobile",
        clientVersion: "0.21.1",
        optionalTag: i % 2 === 0 ? undefined : `tag-${i}`,
        flags: {
          streaming: true,
          dryRun: false,
          autoApprove: i % 5 === 0,
        },
      },
      attachments: [
        {
          path: `src/file-${i % 50}.ts`,
          mimeType: "text/typescript",
          bytes: 1024 + (i % 4096),
          checksum: `chk-${i}`,
        },
        {
          path: `docs/note-${i % 20}.md`,
          mimeType: "text/markdown",
          bytes: 512 + (i % 1024),
          checksum: undefined,
        },
      ],
      options: {
        timeoutMs: 30_000,
        model: "claude-sonnet",
        effort: "medium",
      },
    });
  }
  return payloads;
}

function buildAlreadySortedPayloads(count: number): unknown[] {
  const payloads: unknown[] = [];
  for (let i = 0; i < count; i++) {
    payloads.push({
      agentId: `agent-${i % 16}`,
      attachments: [
        {
          bytes: 1024 + (i % 4096),
          checksum: `chk-${i}`,
          mimeType: "text/typescript",
          path: `src/file-${i % 50}.ts`,
        },
        {
          bytes: 512 + (i % 1024),
          checksum: undefined,
          mimeType: "text/markdown",
          path: `docs/note-${i % 20}.md`,
        },
      ],
      metadata: {
        clientVersion: "0.21.1",
        flags: {
          autoApprove: i % 5 === 0,
          dryRun: false,
          streaming: true,
        },
        optionalTag: i % 2 === 0 ? undefined : `tag-${i}`,
        retryCount: i % 3,
        source: "mobile",
      },
      options: {
        effort: "medium",
        model: "claude-sonnet",
        timeoutMs: 30_000,
      },
      requestId: `req-${i}`,
      text: `Fix issue #${i} in server/message-receipts/index.ts`,
    });
  }
  return payloads;
}

function buildUnicodeAndToJsonPayloads(count: number): unknown[] {
  const payloads: unknown[] = [];
  for (let i = 0; i < count; i++) {
    payloads.push({
      createdAt: new Date(1_767_225_600_000 + i * 1000),
      payload: {
        é: i,
        e: i + 1,
        ä: `val-${i}`,
        a: true,
        日本語: [i, null, undefined, { z: 1, a: 2 }],
        "🚀": { toJSON: () => ({ z: i, a: "ok" }) },
        omitted: { toJSON: () => undefined },
      },
      indices: {
        "10": "ten",
        "2": "two",
        "1": "one",
        z: i,
        a: "alpha",
      },
    });
  }
  return payloads;
}

function runBatch(fn: (value: unknown) => string, payloads: readonly unknown[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < payloads.length; i++) {
    out.push(fn(payloads[i]));
  }
  return out;
}

function bench(fn: () => unknown, warmup: number, runs: number): number {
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

interface Scenario {
  name: string;
  payloads: unknown[];
  warmup: number;
  runs: number;
}

const scenarios: Scenario[] = [
  {
    name: "1k nested payloads (unsorted)",
    payloads: buildUnsortedPayloads(1_000),
    warmup: 2,
    runs: 7,
  },
  {
    name: "5k nested payloads (unsorted)",
    payloads: buildUnsortedPayloads(5_000),
    warmup: 2,
    runs: 7,
  },
  {
    name: "10k nested payloads (unsorted)",
    payloads: buildUnsortedPayloads(10_000),
    warmup: 1,
    runs: 5,
  },
  {
    name: "10k nested payloads (already-sorted)",
    payloads: buildAlreadySortedPayloads(10_000),
    warmup: 1,
    runs: 5,
  },
  {
    name: "5k nested payloads (unicode + toJSON)",
    payloads: buildUnicodeAndToJsonPayloads(5_000),
    warmup: 1,
    runs: 5,
  },
];

function main(): void {
  console.log("Server MessageReceipts Digest Benchmark (median ms)");
  console.log("=".repeat(84));

  for (const scenario of scenarios) {
    const baselineOut = runBatch(baselineFingerprintRequest, scenario.payloads);
    const optimizedOut = runBatch(fingerprintRequest, scenario.payloads);
    assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

    const baselineMs = bench(
      () => runBatch(baselineFingerprintRequest, scenario.payloads),
      scenario.warmup,
      scenario.runs,
    );
    const optimizedMs = bench(
      () => runBatch(fingerprintRequest, scenario.payloads),
      scenario.warmup,
      scenario.runs,
    );
    const speedup = baselineMs / optimizedMs;
    console.log(
      `${scenario.name.padEnd(40)} | baseline ${baselineMs.toFixed(2).padStart(8)} ms | optimized ${optimizedMs.toFixed(2).padStart(8)} ms | ${speedup.toFixed(2)}x`,
    );
  }
}

main();
