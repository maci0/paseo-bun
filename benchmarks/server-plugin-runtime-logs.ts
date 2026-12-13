import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import pino from "../paseo/node_modules/pino/pino.js";
import { PluginRuntime } from "../paseo/packages/server/src/server/plugins/runtime.ts";

const MAX_LOG_ENTRIES = 500;
const MAX_LOG_BYTES = 256 * 1024;
const MAX_LOG_LINE_BYTES = 16 * 1024;

type StreamName = "stdout" | "stderr";

interface OutputChunk {
  stream: StreamName;
  data: Buffer;
}

interface ComparableLogEntry {
  sequence: number;
  stream: StreamName;
  message: string;
}

// ---------------------------------------------------------------------------
// Pre-optimization baseline: O(C^2) Buffer.concat + Buffer.from round-trip + Array.shift()
// ---------------------------------------------------------------------------

interface BaselineLogEntry {
  sequence: number;
  timestamp: string;
  stream: StreamName;
  message: string;
}

interface BaselineLogTail {
  entries: BaselineLogEntry[];
  bytes: number;
  nextSequence: number;
}

class BaselinePluginOutputCapture {
  private readonly pending = new Map<StreamName, Buffer>([
    ["stdout", Buffer.alloc(0)],
    ["stderr", Buffer.alloc(0)],
  ]);
  private readonly overflowed = new Set<StreamName>();
  private readonly lastActivity = new Map<StreamName, number>();
  private activitySequence = 0;
  private flushed = false;

  constructor(private readonly emit: (stream: StreamName, message: string) => void) {}

  write(stream: StreamName, chunk: Buffer | string): void {
    if (this.flushed) return;
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    let offset = 0;
    while (offset < data.length) {
      const newline = data.indexOf(0x0a, offset);
      const end = newline === -1 ? data.length : newline;
      this.append(stream, data.subarray(offset, end));
      if (newline === -1) return;
      this.emitLine(stream);
      offset = newline + 1;
    }
  }

  private append(stream: StreamName, chunk: Buffer): void {
    if (chunk.length > 0) this.lastActivity.set(stream, ++this.activitySequence);
    const current = this.pending.get(stream) ?? Buffer.alloc(0);
    const remaining = MAX_LOG_LINE_BYTES - current.length;
    if (chunk.length > remaining) this.overflowed.add(stream);
    if (remaining <= 0) return;
    this.pending.set(stream, Buffer.concat([current, chunk.subarray(0, remaining)]));
  }

  private emitLine(stream: StreamName): void {
    let line = this.pending.get(stream) ?? Buffer.alloc(0);
    if (!this.overflowed.has(stream) && line.at(-1) === 0x0d) line = line.subarray(0, -1);
    this.emit(stream, line.toString("utf8"));
    this.pending.set(stream, Buffer.alloc(0));
    this.overflowed.delete(stream);
    this.lastActivity.delete(stream);
  }
}

function runBaseline(
  chunks: readonly OutputChunk[],
  logger: ReturnType<typeof pino>,
): ComparableLogEntry[] {
  const tail: BaselineLogTail = { entries: [], bytes: 0, nextSequence: 1 };
  const capture = new BaselinePluginOutputCapture((stream, message) => {
    const boundedMessage = Buffer.from(message).subarray(0, MAX_LOG_LINE_BYTES).toString("utf8");
    const entry: BaselineLogEntry = {
      sequence: tail.nextSequence++,
      timestamp: new Date().toISOString(),
      stream,
      message: boundedMessage,
    };
    tail.entries.push(entry);
    tail.bytes += Buffer.byteLength(boundedMessage);
    while (tail.entries.length > MAX_LOG_ENTRIES || tail.bytes > MAX_LOG_BYTES) {
      const removed = tail.entries.shift();
      if (!removed) break;
      tail.bytes -= Buffer.byteLength(removed.message);
    }
    logger.info({ pluginId: "bench-plugin", ...entry }, "Plugin output");
  });

  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i]!;
    capture.write(chunk.stream, chunk.data);
  }

  return tail.entries.map(({ sequence, stream, message }) => ({ sequence, stream, message }));
}

// ---------------------------------------------------------------------------
// Production PluginRuntime harness
// ---------------------------------------------------------------------------

class DirectOutputStream {
  private readonly listeners: Array<(chunk: Buffer | string) => void> = [];

  on(_event: "data", listener: (chunk: Buffer | string) => void): this {
    this.listeners.push(listener);
    return this;
  }

  pushChunk(chunk: Buffer | string): void {
    for (let i = 0; i < this.listeners.length; i += 1) {
      this.listeners[i]!(chunk);
    }
  }
}

function createBenchChild() {
  const listeners = new Map<string, Array<(arg: unknown) => void>>();
  const emit = (event: string, arg: unknown) => {
    for (const listener of listeners.get(event) ?? []) listener(arg);
  };
  return {
    stdout: new DirectOutputStream(),
    stderr: new DirectOutputStream(),
    connected: true,
    killed: false,
    send(message: { type: string }, callback?: (error: Error | null) => void) {
      callback?.(null);
      if (message.type === "initialize") {
        queueMicrotask(() => emit("message", { type: "ready", methods: [], providers: [] }));
      }
      if (message.type === "shutdown") {
        this.connected = false;
        queueMicrotask(() => emit("close", null));
      }
      return true;
    },
    kill() {
      this.killed = true;
      this.connected = false;
      queueMicrotask(() => emit("close", null));
      return true;
    },
    disconnect() {
      this.connected = false;
    },
    on(event: string, listener: (arg: unknown) => void) {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
      return this;
    },
  };
}

// ---------------------------------------------------------------------------
// Workload builders (50,000 stdout/stderr lines)
// ---------------------------------------------------------------------------

function makeBatchedWorkload(lineCount = 50_000, linesPerChunk = 25): OutputChunk[] {
  const chunks: OutputChunk[] = [];
  for (let i = 0; i < lineCount; i += linesPerChunk) {
    const stream: StreamName = (i / linesPerChunk) % 5 === 0 ? "stderr" : "stdout";
    const lines: string[] = [];
    const end = Math.min(i + linesPerChunk, lineCount);
    for (let j = i; j < end; j += 1) {
      const eol = j % 4 === 0 ? "\r\n" : "\n";
      lines.push(
        `[worker-${j % 8}] handled request #${j} status=200 latency=${(j % 47) + 1}ms${eol}`,
      );
    }
    chunks.push({ stream, data: Buffer.from(lines.join(""), "utf8") });
  }
  return chunks;
}

function makeFragmentedWorkload(lineCount = 5_000, fragmentsPerLine = 24): OutputChunk[] {
  const chunks: OutputChunk[] = [];
  const fragment = Buffer.from("segment-payload-0123456789abcdef-", "utf8");
  const newline = Buffer.from("\r\n", "utf8");
  for (let i = 0; i < lineCount; i += 1) {
    const stream: StreamName = i % 3 === 0 ? "stderr" : "stdout";
    for (let f = 0; f < fragmentsPerLine; f += 1) {
      chunks.push({ stream, data: fragment });
    }
    chunks.push({ stream, data: Buffer.from(`line=${i}`, "utf8") });
    chunks.push({ stream, data: newline });
  }
  return chunks;
}

function makeMixedOverflowWorkload(lineCount = 50_000): OutputChunk[] {
  const chunks: OutputChunk[] = [];
  const overflowLine = Buffer.from(
    `${"x".repeat(MAX_LOG_LINE_BYTES - 1)}\rOVERFLOW-TAIL\n`,
    "utf8",
  );
  const batchSize = 20;
  for (let i = 0; i < lineCount; i += batchSize) {
    if (i % 2_000 === 0) {
      chunks.push({ stream: "stderr", data: overflowLine });
    }
    const lines: string[] = [];
    const end = Math.min(i + batchSize, lineCount);
    for (let j = i; j < end; j += 1) {
      lines.push(`event=${j} emoji=🚀 ok\r\n`);
    }
    chunks.push({
      stream: (i / batchSize) % 4 === 0 ? "stderr" : "stdout",
      data: Buffer.from(lines.join(""), "utf8"),
    });
  }
  return chunks;
}

function benchSync(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i += 1) fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

async function main(): Promise<void> {
  const silentLogger = pino({ level: "silent" });
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "paseo-bench-plugin-logs-"));
  const child = createBenchChild();
  const runtime = new PluginRuntime(silentLogger, "0.4.0", {
    spawnChild: () => child as never,
    sessionHost: {
      attachPluginSocket: async () => ({ closed: Promise.resolve() }),
      sendPluginNotification: () => ({ delivered: true }),
    },
  });

  try {
    await writeFile(
      path.join(tmpDir, "paseo-plugin.json"),
      JSON.stringify({ id: "bench-plugin" }),
      "utf8",
    );
    await writeFile(
      path.join(tmpDir, "index.server.ts"),
      "export default function contribute() { return () => undefined; }\n",
      "utf8",
    );
    await runtime.startPlugin("bench-plugin", tmpDir);

    const runOptimized = (chunks: readonly OutputChunk[]): ComparableLogEntry[] => {
      runtime.clearLogs("bench-plugin");
      for (let i = 0; i < chunks.length; i += 1) {
        const chunk = chunks[i]!;
        if (chunk.stream === "stdout") {
          child.stdout.pushChunk(chunk.data);
        } else {
          child.stderr.pushChunk(chunk.data);
        }
      }
      return runtime
        .getLogs("bench-plugin")
        .map(({ sequence, stream, message }) => ({ sequence, stream, message }));
    };

    const scenarios: Array<{ name: string; chunks: OutputChunk[]; runs: number }> = [
      {
        name: "Batched 50k lines (stdout/stderr + CRLF)",
        chunks: makeBatchedWorkload(50_000, 25),
        runs: 5,
      },
      {
        name: "Fragmented 5k lines x 26 chunks (130k chunks)",
        chunks: makeFragmentedWorkload(5_000, 24),
        runs: 5,
      },
      {
        name: "Mixed 50k lines + UTF-8 + >16KiB overflow",
        chunks: makeMixedOverflowWorkload(50_000),
        runs: 5,
      },
    ];

    console.log("Server Plugin Runtime Logs Benchmark (median ms)");
    console.log("=".repeat(96));

    for (const scenario of scenarios) {
      const baseEntries = runBaseline(scenario.chunks, silentLogger);
      const optEntries = runOptimized(scenario.chunks);
      assert.deepEqual(optEntries, baseEntries, `Output mismatch for ${scenario.name}`);

      const baseMs = benchSync(() => runBaseline(scenario.chunks, silentLogger), 1, scenario.runs);
      const optMs = benchSync(() => runOptimized(scenario.chunks), 1, scenario.runs);
      const speedup = baseMs / optMs;

      console.log(
        `${scenario.name.padEnd(48)} | base: ${baseMs
          .toFixed(2)
          .padStart(8)}ms | opt: ${optMs.toFixed(2).padStart(7)}ms | ${speedup
          .toFixed(2)
          .padStart(6)}x`,
      );
    }

    await runtime.stopPluginById("bench-plugin");
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

await main();
