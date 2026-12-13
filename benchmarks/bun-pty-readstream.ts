import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createReadStream: optimizedCreateReadStream } =
  require("../paseo/scripts/node-pty-bun-readstream.cjs") as {
    createReadStream: (
      masterFd: number,
      options?: {
        fs?: {
          read: (
            fd: number,
            buffer: Buffer,
            offset: number,
            length: number,
            position: number | null,
            callback: (
              err: NodeJS.ErrnoException | null,
              bytesRead: number,
              buffer: Buffer,
            ) => void,
          ) => void;
          close: (fd: number, callback: (err: NodeJS.ErrnoException | null) => void) => void;
        };
      },
    ) => NodeJS.ReadableStream & {
      destroyed: boolean;
      destroy: (error?: Error) => void;
      wake: () => void;
    };
  };

interface MockFs {
  read: (
    fd: number,
    buffer: Buffer,
    offset: number,
    length: number,
    position: number | null,
    callback: (err: NodeJS.ErrnoException | null, bytesRead: number, buffer: Buffer) => void,
  ) => void;
  close: (fd: number, callback: (err: NodeJS.ErrnoException | null) => void) => void;
}

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation (fixed 10ms EAGAIN retry)
// ---------------------------------------------------------------------------

function baselineCreateReadStream(masterFd: number, fsImpl: MockFs) {
  let stream: fs.ReadStream;
  stream = fs.createReadStream(null as unknown as fs.PathLike, {
    fd: masterFd,
    autoClose: true,
    fs: {
      close: fsImpl.close,
      read(fd, buffer, offset, length, position, callback) {
        const read = () => {
          if (stream.destroyed) return callback(null, 0, buffer);
          fsImpl.read(fd, buffer, offset, length, position, (error, bytesRead, data) => {
            if (error?.code === "EAGAIN") return setTimeout(read, 10);
            callback(error, bytesRead, data);
          });
        };
        read();
      },
    },
  });
  return stream;
}

function makeEagain(): NodeJS.ErrnoException {
  const err = new Error("EAGAIN") as NodeJS.ErrnoException;
  err.code = "EAGAIN";
  return err;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function summarize(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const avg = sum / sorted.length;
  const p50 = sorted[Math.floor(sorted.length * 0.5)]!;
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!;
  const max = sorted[sorted.length - 1]!;
  return { avg, p50, p95, max };
}

// ---------------------------------------------------------------------------
// Scenario 1: Interactive burst latency (real wall-clock timers)
// ---------------------------------------------------------------------------

const INTERACTIVE_BURST_GAPS_MS = [1, 2, 3, 4, 5, 2, 1, 3, 2, 4];

async function measureInteractiveBurst(
  createStream: (fd: number, fsImpl: MockFs) => NodeJS.ReadableStream & { destroy: () => void },
  chunkCount: number,
): Promise<{ latencies: number[]; transcript: string }> {
  let pending: string | null = null;
  let eof = false;

  const mockFs: MockFs = {
    close(_fd, cb) {
      cb(null);
    },
    read(_fd, buffer, offset, _length, _position, cb) {
      if (pending !== null) {
        const text = pending;
        pending = null;
        const bytes = buffer.write(text, offset);
        cb(null, bytes, buffer);
        return;
      }
      if (eof) {
        cb(null, 0, buffer);
        return;
      }
      cb(makeEagain(), 0, buffer);
    },
  };

  const stream = createStream(100, mockFs);
  const latencies: number[] = [];
  const received: string[] = [];
  let sentAt = 0;
  let resolveChunk: (() => void) | null = null;

  stream.on("data", (chunk: Buffer) => {
    latencies.push(performance.now() - sentAt);
    received.push(chunk.toString("utf8"));
    const done = resolveChunk;
    resolveChunk = null;
    done?.();
  });

  // Prime the stream into active flowing state with one initial chunk.
  sentAt = performance.now();
  pending = "init:";
  await new Promise<void>((resolve) => {
    resolveChunk = resolve;
  });
  latencies.length = 0;

  for (let i = 0; i < chunkCount; i += 1) {
    await sleep(INTERACTIVE_BURST_GAPS_MS[i % INTERACTIVE_BURST_GAPS_MS.length]!);
    sentAt = performance.now();
    pending = `${i},`;
    await new Promise<void>((resolve) => {
      resolveChunk = resolve;
    });
  }

  eof = true;
  await new Promise<void>((resolve) => {
    stream.once("end", resolve);
  });

  return { latencies, transcript: received.join("") };
}

// ---------------------------------------------------------------------------
// Scenario 2: 1-second idle fs.read syscall count (real wall-clock timers)
// ---------------------------------------------------------------------------

async function measureIdleSyscalls(
  createStream: (fd: number, fsImpl: MockFs) => NodeJS.ReadableStream & { destroy: () => void },
  durationMs: number,
  warmupMs: number,
): Promise<number> {
  let reads = 0;
  let counting = warmupMs === 0;

  const mockFs: MockFs = {
    close(_fd, cb) {
      cb(null);
    },
    read(_fd, buffer, _offset, _length, _position, cb) {
      if (counting) reads += 1;
      cb(makeEagain(), 0, buffer);
    },
  };

  const stream = createStream(200, mockFs);
  stream.on("data", () => {});

  if (warmupMs > 0) {
    await sleep(warmupMs);
    reads = 0;
    counting = true;
  }

  await sleep(durationMs);
  counting = false;
  stream.destroy();
  // Allow any in-flight baseline timer (which is not cancelled on destroy) to settle before next trial.
  await sleep(20);
  return reads;
}

// ---------------------------------------------------------------------------
// Paired benchmark runner
// ---------------------------------------------------------------------------

async function main() {
  const burstChunks = 40;
  const burstTrials = 3;

  const baselineLatencies: number[] = [];
  const optimizedLatencies: number[] = [];

  for (let trial = 0; trial < burstTrials; trial += 1) {
    const baseFirst = trial % 2 === 0;
    let baseRes: { latencies: number[]; transcript: string };
    let optRes: { latencies: number[]; transcript: string };

    if (baseFirst) {
      baseRes = await measureInteractiveBurst(baselineCreateReadStream, burstChunks);
      optRes = await measureInteractiveBurst(
        (fd, fsImpl) => optimizedCreateReadStream(fd, { fs: fsImpl }),
        burstChunks,
      );
    } else {
      optRes = await measureInteractiveBurst(
        (fd, fsImpl) => optimizedCreateReadStream(fd, { fs: fsImpl }),
        burstChunks,
      );
      baseRes = await measureInteractiveBurst(baselineCreateReadStream, burstChunks);
    }

    assert.equal(optRes.transcript, baseRes.transcript, "burst transcript mismatch");
    baselineLatencies.push(...baseRes.latencies);
    optimizedLatencies.push(...optRes.latencies);
  }

  const baseBurst = summarize(baselineLatencies);
  const optBurst = summarize(optimizedLatencies);

  // Measure 1s idle (from active) and 1s steady-state idle (after 100ms warmup) in paired runs.
  const baseIdleInitial = await measureIdleSyscalls(baselineCreateReadStream, 1000, 0);
  const optIdleInitial = await measureIdleSyscalls(
    (fd, fsImpl) => optimizedCreateReadStream(fd, { fs: fsImpl }),
    1000,
    0,
  );

  const baseIdleSteady = await measureIdleSyscalls(baselineCreateReadStream, 1000, 100);
  const optIdleSteady = await measureIdleSyscalls(
    (fd, fsImpl) => optimizedCreateReadStream(fd, { fs: fsImpl }),
    1000,
    100,
  );

  console.log("=== Bun node-pty readstream paired benchmark ===");
  console.log(`Interactive burst (${burstTrials}x${burstChunks} chunks, 1-5ms varied gaps):`);
  console.log(
    `  Baseline (fixed 10ms):   avg=${baseBurst.avg.toFixed(2)}ms  p50=${baseBurst.p50.toFixed(2)}ms  p95=${baseBurst.p95.toFixed(2)}ms  max=${baseBurst.max.toFixed(2)}ms`,
  );
  console.log(
    `  Optimized (adaptive):    avg=${optBurst.avg.toFixed(2)}ms  p50=${optBurst.p50.toFixed(2)}ms  p95=${optBurst.p95.toFixed(2)}ms  max=${optBurst.max.toFixed(2)}ms`,
  );
  console.log(
    `  Latency reduction:       ${(baseBurst.avg / optBurst.avg).toFixed(2)}x faster avg (${(baseBurst.max / optBurst.max).toFixed(2)}x lower max)`,
  );
  console.log("");
  console.log("1-second idle fs.read syscall count (initial second from active):");
  console.log(`  Baseline (fixed 10ms):   ${baseIdleInitial} calls/s`);
  console.log(`  Optimized (adaptive):    ${optIdleInitial} calls/s`);
  console.log(
    `  Syscall reduction:       ${(baseIdleInitial / optIdleInitial).toFixed(2)}x fewer calls (-${(((baseIdleInitial - optIdleInitial) / baseIdleInitial) * 100).toFixed(1)}%)`,
  );
  console.log("");
  console.log("1-second idle fs.read syscall count (steady-state idle):");
  console.log(`  Baseline (fixed 10ms):   ${baseIdleSteady} calls/s`);
  console.log(`  Optimized (adaptive):    ${optIdleSteady} calls/s`);
  console.log(
    `  Syscall reduction:       ${(baseIdleSteady / optIdleSteady).toFixed(2)}x fewer calls (-${(((baseIdleSteady - optIdleSteady) / baseIdleSteady) * 100).toFixed(1)}%)`,
  );
}

await main();
