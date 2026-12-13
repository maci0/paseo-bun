/**
 * Paseo CPU & Callgrind Profiling Driver
 *
 * Exercises 4 core Paseo hot paths in steady-state loops sized for either:
 *   - `--mode cpuprof`   (~800-1500ms of clean V8 --cpu-prof samples)
 *   - `--mode callgrind` (~15-30s under valgrind --tool=callgrind)
 *
 * Usage:
 *   node --experimental-transform-types profile-kernels.ts --kernel <name> --mode <cpuprof|callgrind> [--iterations N]
 */

import {
  DiffOpcode,
  decodeDiffFrame,
  encodeDiffFrame,
  type DiffBegin,
  type DiffBodies,
  type DiffEntry,
  type DiffRun,
  type DiffStreamLine,
} from "../../paseo/packages/protocol/src/binary-frames/diff.ts";
import { ProviderLineReader } from "../../paseo/packages/protocol/src/provider-line-reader.ts";
import {
  prepareTextFieldsMatchClass,
  prepareTextFieldsScorer,
} from "../../paseo/packages/protocol/src/search/text-match.ts";
import { WebSocketRuntimeMetricsWindow } from "../../paseo/packages/server/src/server/websocket/runtime-metrics.ts";

type KernelName = "diff-frames" | "line-reader" | "text-match" | "ws-metrics";
type RunMode = "cpuprof" | "callgrind";

// ---------------------------------------------------------------------------
// 1. diff-frames: encodeDiffFrame + decodeDiffFrame
// ---------------------------------------------------------------------------
function buildDiffFixtures() {
  const entries: DiffEntry[] = [];
  const changes = ["added", "modified", "deleted", "renamed"] as const;
  for (let i = 0; i < 160; i++) {
    const change = changes[i % changes.length]!;
    entries.push({
      path: `packages/server/src/workspaces/module-${i}/handler-${i % 17}.ts`,
      oldPath: change === "renamed" ? `packages/server/src/legacy/mod-${i}.ts` : null,
      change,
      content: i % 25 === 0 ? "binary" : "text",
      additions: (i * 7) % 140,
      deletions: (i * 3) % 80,
      body: i % 25 !== 0,
    });
  }

  const beginFrame: DiffBegin = {
    opcode: DiffOpcode.Begin,
    slot: 1,
    revision: 42,
    baseRevision: 41,
    baseSha: "a1b2c3d4e5f678901234567890abcdef12345678",
    headSha: "fedcba09876543210987654321fedcba09876543",
    mergeBaseSha: "11223344556677889900aabbccddeeff00112233",
    entries,
  };

  const sampleLines: Array<{ content: string; runs: DiffRun[] }> = [
    {
      content: "export function computeWorkspaceDelta(prev: State, next: State): number {",
      runs: [
        { style: "keyword", length: 15 },
        { style: null, length: 1 },
        { style: "function", length: 21 },
        { style: "punctuation", length: 1 },
        { style: "variable", length: 4 },
        { style: "punctuation", length: 2 },
        { style: "type", length: 5 },
        { style: "punctuation", length: 2 },
        { style: "variable", length: 4 },
        { style: "punctuation", length: 2 },
        { style: "type", length: 5 },
        { style: "punctuation", length: 3 },
        { style: "type", length: 6 },
        { style: "punctuation", length: 2 },
      ],
    },
    {
      content: '  const label = "paseo-diff-stream — unicode ✓ check"; // comment',
      runs: [
        { style: null, length: 2 },
        { style: "keyword", length: 5 },
        { style: null, length: 1 },
        { style: "variable", length: 5 },
        { style: "operator", length: 3 },
        { style: "string", length: 37 },
        { style: "punctuation", length: 2 },
        { style: "comment", length: 10 },
      ],
    },
    {
      content: "  return Math.max(0, next.revision - prev.revision);",
      runs: [
        { style: null, length: 2 },
        { style: "keyword", length: 6 },
        { style: null, length: 1 },
        { style: "variable", length: 4 },
        { style: "punctuation", length: 1 },
        { style: "function", length: 3 },
        { style: "punctuation", length: 1 },
        { style: "number", length: 1 },
        { style: "punctuation", length: 2 },
        { style: "variable", length: 4 },
        { style: "punctuation", length: 1 },
        { style: "property", length: 8 },
        { style: "operator", length: 3 },
        { style: "variable", length: 4 },
        { style: "punctuation", length: 1 },
        { style: "property", length: 8 },
        { style: "punctuation", length: 2 },
      ],
    },
    {
      content: "}",
      runs: [{ style: "punctuation", length: 1 }],
    },
  ];

  const kinds = ["context", "add", "remove", "header"] as const;
  const files = [];
  for (let f = 0; f < 10; f++) {
    const hunks = [];
    for (let h = 0; h < 3; h++) {
      const lines: DiffStreamLine[] = [];
      for (let l = 0; l < 24; l++) {
        const tmpl = sampleLines[(f + h + l) % sampleLines.length]!;
        const type = kinds[(l + h) % kinds.length]!;
        lines.push(
          l % 5 === 0
            ? { type, content: tmpl.content }
            : { type, content: tmpl.content, runs: tmpl.runs },
        );
      }
      hunks.push({
        oldStart: h * 40 + 1,
        oldCount: 24,
        newStart: h * 40 + 1,
        newCount: 26,
        lines,
      });
    }
    files.push({
      path: `packages/protocol/src/binary-frames/file-${f}.ts`,
      hunks,
    });
  }

  const bodiesFrame: DiffBodies = {
    opcode: DiffOpcode.Bodies,
    slot: 1,
    revision: 42,
    files,
  };

  return { beginFrame, bodiesFrame };
}

function runDiffFrames(iterations: number): number {
  const { beginFrame, bodiesFrame } = buildDiffFixtures();
  let checksum = 0;
  for (let i = 0; i < iterations; i++) {
    const encBegin = encodeDiffFrame(beginFrame);
    const decBegin = decodeDiffFrame(encBegin);
    const encBodies = encodeDiffFrame(bodiesFrame);
    const decBodies = decodeDiffFrame(encBodies);
    checksum += encBegin.byteLength + encBodies.byteLength + decBegin.revision + decBodies.revision;
  }
  return checksum;
}

// ---------------------------------------------------------------------------
// 2. line-reader: ProviderLineReader
// ---------------------------------------------------------------------------
function buildLineReaderChunks(): Buffer[] {
  const lines: string[] = [];
  for (let i = 0; i < 64; i++) {
    const payload = JSON.stringify({
      jsonrpc: "2.0",
      method: "agent/timeline",
      params: {
        seq: i,
        agentId: `agent-${i % 8}`,
        type: i % 3 === 0 ? "tool_result" : "assistant_delta",
        text:
          i % 4 === 0
            ? "Chunked provider stdout line with UTF-8 ✓ and JSON payload ".repeat(16)
            : `delta token #${i} for workspace stream update`,
      },
    });
    lines.push(i % 7 === 0 ? `${payload}\r\n` : `${payload}\n`);
  }
  const full = Buffer.from(lines.join(""), "utf8");

  // Slice into realistic uneven socket/pipe read chunks (some split mid-line, some multi-line)
  const chunkSizes = [512, 127, 2048, 63, 4096, 333, 1024, 19, 1500];
  const chunks: Buffer[] = [];
  let offset = 0;
  let idx = 0;
  while (offset < full.byteLength) {
    const size = chunkSizes[idx % chunkSizes.length]!;
    chunks.push(full.subarray(offset, Math.min(offset + size, full.byteLength)));
    offset += size;
    idx++;
  }
  return chunks;
}

function runLineReader(iterations: number): number {
  const chunks = buildLineReaderChunks();
  let checksum = 0;
  let limits = 0;
  const reader = new ProviderLineReader(
    64 * 1024,
    (line) => {
      checksum += line.length;
    },
    () => {
      limits += 1;
    },
  );
  for (let i = 0; i < iterations; i++) {
    for (let c = 0; c < chunks.length; c++) {
      reader.write(chunks[c]!);
    }
    reader.flush();
  }
  return checksum + limits;
}

// ---------------------------------------------------------------------------
// 3. text-match: prepareTextFieldsMatchClass + prepareTextFieldsScorer
// ---------------------------------------------------------------------------
function buildTextMatchFixtures() {
  const rows: string[][] = [
    ["STRIPE", "workspaces/stripe-billing", "add stripe to billing checkout", "stripe"],
    ["starlight", "stripe integrations", "billing/internal/fixtures", "billing"],
    ["paseo-daemon", "packages/server/src/websocket", "runtime metrics reservoir", "main"],
    ["Claude Code Agent", "feat/diff-binary-frames", "Optimize binary frame codec", "protocol"],
    ["Search Indexer", "packages/protocol/src/search", "ranked text field matching", "search"],
    ["Worktree Manager", "fix/provider-line-reader", "bounded ndjson line framing", "io"],
    ["Terminal Fanout", "packages/server/src/terminal", "coalesce pty output chunks", "pty"],
    ["Unrelated Project", "docs/architecture-overview", "quarterly planning notes", "docs"],
  ];

  const queries = [
    { q: "stripe billing", opts: { typoTolerant: false, subsequence: true } },
    { q: "paseo", opts: { typoTolerant: false, subsequence: true } },
    { q: "strpe biling", opts: { typoTolerant: true, subsequence: true } },
    { q: "wrkspc dff", opts: { typoTolerant: true, subsequence: true } },
    { q: "runtime metrics", opts: { typoTolerant: true, subsequence: false } },
  ];

  return {
    rows,
    matchers: queries.map(({ q, opts }) => ({
      classify: prepareTextFieldsMatchClass(q, opts),
      score: prepareTextFieldsScorer(q, opts),
    })),
  };
}

function runTextMatch(iterations: number): number {
  const { rows, matchers } = buildTextMatchFixtures();
  let checksum = 0;
  const mLen = matchers.length;
  const rLen = rows.length;
  for (let i = 0; i < iterations; i++) {
    const m = matchers[i % mLen]!;
    for (let r = 0; r < rLen; r++) {
      const fields = rows[r]!;
      const cls = m.classify(fields);
      if (cls !== null) checksum += cls.length;
      const sc = m.score(fields);
      if (sc !== null) checksum += 1 + sc.tier + sc.offset;
    }
  }
  return checksum;
}

// ---------------------------------------------------------------------------
// 4. ws-metrics: WebSocketRuntimeMetricsWindow
// ---------------------------------------------------------------------------
function runWsMetrics(iterations: number): number {
  let now = 1_700_000_000_000;
  const win = new WebSocketRuntimeMetricsWindow(() => (now += 1));

  const reqTypes = Array.from({ length: 24 }, (_, i) => `session.request.type_${i}`);
  const agentIds = Array.from({ length: 16 }, (_, i) => `agent-${i}`);
  const timelineKinds = ["assistant_message", "tool_call", "tool_result", "reasoning", "status"];
  const outboundMsgs = agentIds.map((agentId, i) => ({
    type: "session" as const,
    message: {
      type: "agent_stream" as const,
      payload: {
        agentId,
        event: {
          type: "timeline" as const,
          item: { type: timelineKinds[i % timelineKinds.length]! },
        },
      },
    },
  }));

  let checksum = 0;
  // Each outer iteration simulates a busy metrics window with >4096 buffered/latency samples
  // so Algorithm L reservoir sampling and TopKMinHeap are both exercised.
  const opsPerWindow = 6000;
  for (let w = 0; w < iterations; w++) {
    for (let i = 0; i < opsPerWindow; i++) {
      const reqType = reqTypes[i % reqTypes.length]!;
      win.recordInboundMessage(i % 5 === 0 ? "ping" : "session");
      win.recordInboundSessionRequest(reqType);
      // Cast because we pass minimal structural fields read by runtime-metrics.ts
      win.recordOutboundMessage(outboundMsgs[i % outboundMsgs.length] as never, (i * 137) % 65536);
      if ((i & 3) === 0) {
        win.recordOutboundBinaryFrame((i * 251) % 131072);
      }
      win.recordRequestLatency(reqType, ((i * 29) % 250) + 0.5);
    }
    const snap = win.snapshotAndReset();
    checksum +=
      snap.latency.length +
      snap.inboundSessionRequestTypesTop.length +
      (snap.bufferedAmount.p95 ?? 0);
  }
  return checksum;
}

// ---------------------------------------------------------------------------
// CLI Dispatch
// ---------------------------------------------------------------------------
const DEFAULT_ITERS: Record<RunMode, Record<KernelName, number>> = {
  cpuprof: {
    "diff-frames": 750,
    "line-reader": 18000,
    "text-match": 32000,
    "ws-metrics": 300,
  },
  callgrind: {
    "diff-frames": 18,
    "line-reader": 400,
    "text-match": 700,
    "ws-metrics": 10,
  },
};

const KERNELS: Record<KernelName, (iters: number) => number> = {
  "diff-frames": runDiffFrames,
  "line-reader": runLineReader,
  "text-match": runTextMatch,
  "ws-metrics": runWsMetrics,
};

function parseArgs() {
  const argv = process.argv.slice(2);
  let kernel = "diff-frames";
  let mode: RunMode = "cpuprof";
  let iterations: number | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--kernel" && argv[i + 1]) kernel = argv[++i]!;
    else if (arg === "--mode" && argv[i + 1]) mode = argv[++i] as RunMode;
    else if (arg === "--iterations" && argv[i + 1]) iterations = Number(argv[++i]);
  }
  return { kernel, mode, iterations };
}

const { kernel, mode, iterations } = parseArgs();
const targets: KernelName[] =
  kernel === "all"
    ? (Object.keys(KERNELS) as KernelName[])
    : [kernel as KernelName];

for (const name of targets) {
  const fn = KERNELS[name];
  if (!fn) {
    console.error(`Unknown kernel: ${name}`);
    process.exit(1);
  }
  const iters = iterations ?? DEFAULT_ITERS[mode][name];
  // Light warmup so V8 TurboFan compiles the hot path before main measurement
  const warmupIters = mode === "callgrind" ? Math.max(1, Math.floor(iters / 10)) : Math.max(2, Math.floor(iters / 20));
  fn(warmupIters);

  const t0 = performance.now();
  const checksum = fn(iters);
  const ms = performance.now() - t0;
  console.log(
    JSON.stringify({
      kernel: name,
      mode,
      iterations: iters,
      ms: Number(ms.toFixed(2)),
      checksum,
      maxRssKiB: process.resourceUsage().maxRSS,
    }),
  );
}
