import assert from "node:assert/strict";
import {
  createNativeTerminalOutputDrain,
  NATIVE_TERMINAL_PARSE_CHUNK_CHARS,
  type NativeTerminalOutputDrain,
  type NativeTerminalOutputDrainOptions,
} from "../paseo/packages/app/src/terminal/native-renderer/headless-terminal-output-drain.ts";
import { nativeTerminalPerformanceNow } from "../paseo/packages/app/src/terminal/native-renderer/terminal-performance.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation of createNativeTerminalOutputDrain
// ---------------------------------------------------------------------------

const NATIVE_TERMINAL_PARSE_CHUNKS_PER_TURN = 32;

function defaultScheduleWork(callback: () => void): void {
  if (typeof queueMicrotask === "function") {
    queueMicrotask(callback);
    return;
  }
  setTimeout(callback, 0);
}

function defaultScheduleFrame(callback: () => void): number {
  if (typeof requestAnimationFrame === "function") {
    return requestAnimationFrame(callback);
  }
  return setTimeout(callback, 16) as unknown as number;
}

function defaultCancelFrame(frame: number): void {
  if (typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(frame);
    return;
  }
  clearTimeout(frame as unknown as ReturnType<typeof setTimeout>);
}

function createBaselineNativeTerminalOutputDrain(
  options: NativeTerminalOutputDrainOptions,
): NativeTerminalOutputDrain {
  const scheduleWork = options.scheduleWork ?? defaultScheduleWork;
  const scheduleFrame = options.scheduleFrame ?? defaultScheduleFrame;
  const cancelFrame = options.cancelFrame ?? defaultCancelFrame;
  const chunkChars = options.chunkChars ?? NATIVE_TERMINAL_PARSE_CHUNK_CHARS;
  const chunksPerTurn = options.chunksPerTurn ?? NATIVE_TERMINAL_PARSE_CHUNKS_PER_TURN;
  const idleWaiters: Array<() => void> = [];
  type Operation =
    | { type: "write"; text: string }
    | { type: "reset"; size?: { rows: number; cols: number } }
    | { type: "restore-size" };
  let operations: Operation[] = [];
  let queuedChars = 0;
  let drainScheduled = false;
  let draining = false;
  let disposed = false;
  let replaying = false;
  let paintFrame: number | null = null;
  let generation = 0;
  const replayDecoder = new TextDecoder();

  function resolveIdleIfReady(): void {
    if (drainScheduled || draining || operations.length > 0) {
      return;
    }
    while (idleWaiters.length > 0) {
      idleWaiters.shift()?.();
    }
  }

  function requestPaint(): void {
    if (disposed || paintFrame !== null) {
      return;
    }
    paintFrame = scheduleFrame(() => {
      paintFrame = null;
      if (disposed) {
        return;
      }
      const state = options.getViewportState();
      if (state) {
        options.onPaint(state);
      }
    });
  }

  function cancelPendingPaint(): void {
    if (paintFrame === null) {
      return;
    }
    cancelFrame(paintFrame);
    paintFrame = null;
  }

  function scheduleDrain(): void {
    if (disposed || drainScheduled || draining) {
      return;
    }
    drainScheduled = true;
    scheduleWork(() => {
      void drainPending();
    });
  }

  async function drainPending(): Promise<void> {
    if (disposed || draining) {
      return;
    }
    drainScheduled = false;
    draining = true;
    const activeGeneration = generation;
    let parsedChunks = 0;

    try {
      while (operations.length > 0 && parsedChunks < chunksPerTurn) {
        if (disposed || activeGeneration !== generation) return;
        const operation = operations[0]!;
        if (operation.type !== "write") {
          operations.shift();
          if (operation.type === "reset") options.reset(operation.size);
          else {
            options.restoreSize();
            replaying = false;
          }
          requestPaint();
          continue;
        }
        const chunk = operation.text.slice(0, chunkChars);
        operation.text = operation.text.slice(chunk.length);
        queuedChars -= chunk.length;
        if (!operation.text) operations.shift();
        const parseStart = nativeTerminalPerformanceNow();
        await options.write(chunk);
        if (disposed || activeGeneration !== generation) {
          return;
        }
        options.onParse?.({
          durationMs: nativeTerminalPerformanceNow() - parseStart,
          parsedChars: chunk.length,
          queuedChars,
        });
        requestPaint();
        parsedChunks += 1;
      }
    } finally {
      draining = false;
      if (!disposed && operations.length > 0) {
        scheduleDrain();
      }
      resolveIdleIfReady();
    }
  }

  return {
    replay(event): void {
      if (disposed) return;
      if (event.type === "begin") {
        replaying = true;
        generation++;
        replayDecoder.decode();
        operations = [
          {
            type: "reset",
            size: event.rows && event.cols ? { rows: event.rows, cols: event.cols } : undefined,
          },
        ];
        queuedChars = 0;
        cancelPendingPaint();
      } else if (event.type === "data") {
        this.enqueueText(replayDecoder.decode(event.data, { stream: true }));
      } else {
        this.enqueueText(replayDecoder.decode());
        operations.push({ type: "restore-size" });
      }
      scheduleDrain();
    },
    enqueueText(text: string): void {
      if (disposed || !text) return;
      const last = operations.at(-1);
      if (last?.type === "write") last.text += text;
      else operations.push({ type: "write", text });
      queuedChars += text.length;
      scheduleDrain();
    },

    resize(): void {
      if (disposed || replaying) return;
      operations.push({ type: "restore-size" });
      scheduleDrain();
    },

    clear(): void {
      if (disposed) return;
      generation += 1;
      operations = [{ type: "restore-size" }, { type: "reset" }];
      queuedChars = 0;
      replayDecoder.decode();
      cancelPendingPaint();
      scheduleDrain();
      resolveIdleIfReady();
    },

    flush(): Promise<void> {
      if (!drainScheduled && !draining && operations.length === 0) {
        return Promise.resolve();
      }
      scheduleDrain();
      return new Promise((resolve) => {
        idleWaiters.push(resolve);
      });
    },

    dispose(): void {
      disposed = true;
      generation += 1;
      operations = [];
      queuedChars = 0;
      cancelPendingPaint();
      while (idleWaiters.length > 0) {
        idleWaiters.shift()?.();
      }
    },

    getQueuedChars(): number {
      return queuedChars;
    },
  };
}

// ---------------------------------------------------------------------------
// Scenarios & benchmark harness
// ---------------------------------------------------------------------------

type DrainFactory = (options: NativeTerminalOutputDrainOptions) => NativeTerminalOutputDrain;

interface RunResult {
  writes: string[];
  samples: Array<{ parsedChars: number; queuedChars: number }>;
  resets: number;
  restores: number;
}

function makePayload(chars: number): string {
  const line = "line 000000 abcdefghijklmnopqrstuvwxyz0123456789 \x1b[32mok\x1b[0m\r\n";
  return line.repeat(Math.ceil(chars / line.length)).slice(0, chars);
}

let checksumSink = 0;

function consumeChunk(chunk: string): void {
  if (chunk.length > 0) {
    checksumSink += chunk.charCodeAt(0) + chunk.charCodeAt(chunk.length - 1);
  }
}

async function runSingleBurst(
  factory: DrainFactory,
  payload: string,
  capture: boolean,
): Promise<RunResult> {
  const writes: string[] = [];
  const samples: Array<{ parsedChars: number; queuedChars: number }> = [];
  let resets = 0;
  let restores = 0;
  const drain = factory({
    write: async (chunk) => {
      consumeChunk(chunk);
      if (capture) writes.push(chunk);
    },
    reset: () => {
      resets += 1;
    },
    restoreSize: () => {
      restores += 1;
    },
    getViewportState: () => null,
    onPaint: () => {},
    onParse: capture
      ? ({ parsedChars, queuedChars }) => samples.push({ parsedChars, queuedChars })
      : undefined,
    scheduleFrame: () => 1,
    cancelFrame: () => {},
  });

  drain.enqueueText(payload);
  await drain.flush();
  drain.dispose();
  return { writes, samples, resets, restores };
}

async function runFragmentedBurst(
  factory: DrainFactory,
  fragments: readonly string[],
  capture: boolean,
): Promise<RunResult> {
  const writes: string[] = [];
  const samples: Array<{ parsedChars: number; queuedChars: number }> = [];
  let resets = 0;
  let restores = 0;
  const drain = factory({
    write: async (chunk) => {
      consumeChunk(chunk);
      if (capture) writes.push(chunk);
    },
    reset: () => {
      resets += 1;
    },
    restoreSize: () => {
      restores += 1;
    },
    getViewportState: () => null,
    onPaint: () => {},
    onParse: capture
      ? ({ parsedChars, queuedChars }) => samples.push({ parsedChars, queuedChars })
      : undefined,
    scheduleFrame: () => 1,
    cancelFrame: () => {},
  });

  for (let i = 0; i < fragments.length; i++) {
    drain.enqueueText(fragments[i]!);
  }
  await drain.flush();
  drain.dispose();
  return { writes, samples, resets, restores };
}

async function runInterleavedOpsAndWaiters(
  factory: DrainFactory,
  pairs: number,
  capture: boolean,
): Promise<RunResult> {
  const writes: string[] = [];
  const samples: Array<{ parsedChars: number; queuedChars: number }> = [];
  let resets = 0;
  let restores = 0;
  const drain = factory({
    write: async (chunk) => {
      consumeChunk(chunk);
      if (capture) writes.push(chunk);
    },
    reset: () => {
      resets += 1;
    },
    restoreSize: () => {
      restores += 1;
    },
    getViewportState: () => null,
    onPaint: () => {},
    onParse: capture
      ? ({ parsedChars, queuedChars }) => samples.push({ parsedChars, queuedChars })
      : undefined,
    scheduleFrame: () => 1,
    cancelFrame: () => {},
  });

  const flushes: Promise<void>[] = [];
  for (let i = 0; i < pairs; i++) {
    drain.enqueueText(`chunk-${i}\r\n`);
    drain.resize();
    flushes.push(drain.flush());
  }
  await Promise.all(flushes);
  drain.dispose();
  return { writes, samples, resets, restores };
}

async function runStreamingBacklog(
  factory: DrainFactory,
  fragments: readonly string[],
  initialBacklog: number,
  perWriteBatch: number,
  capture: boolean,
): Promise<RunResult> {
  const writes: string[] = [];
  const samples: Array<{ parsedChars: number; queuedChars: number }> = [];
  let resets = 0;
  let restores = 0;
  let idx = 0;
  let drain!: NativeTerminalOutputDrain;
  drain = factory({
    write: async (chunk) => {
      consumeChunk(chunk);
      if (capture) writes.push(chunk);
      for (let k = 0; k < perWriteBatch && idx < fragments.length; k++) {
        drain.enqueueText(fragments[idx++]!);
      }
    },
    reset: () => {
      resets += 1;
    },
    restoreSize: () => {
      restores += 1;
    },
    getViewportState: () => null,
    onPaint: () => {},
    onParse: capture
      ? ({ parsedChars, queuedChars }) => samples.push({ parsedChars, queuedChars })
      : undefined,
    scheduleFrame: () => 1,
    cancelFrame: () => {},
  });

  const seed = Math.min(initialBacklog, fragments.length);
  for (; idx < seed; idx++) {
    drain.enqueueText(fragments[idx]!);
  }
  await drain.flush();
  drain.dispose();
  return { writes, samples, resets, restores };
}

async function benchAsync(
  fn: () => Promise<unknown>,
  warmup: number,
  runs: number,
): Promise<number> {
  for (let i = 0; i < warmup; i++) {
    await fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

async function main(): Promise<void> {
  console.log("App Native Terminal Output Drain Benchmark (median ms)");
  console.log("=".repeat(88));

  const payload8MB = makePayload(8 * 1024 * 1024);
  const payload32MB = makePayload(32 * 1024 * 1024);
  const frag4k = Array.from({ length: 4_000 }, (_, i) =>
    makePayload(2048).replace("000000", String(i).padStart(6, "0")),
  );
  const frag16k = Array.from({ length: 16_000 }, (_, i) => `row-${i}-`.padEnd(1024, "x"));

  const scenarios: Array<{
    name: string;
    run: (factory: DrainFactory, capture: boolean) => Promise<RunResult>;
    warmup: number;
    runs: number;
  }> = [
    {
      name: "8MB single-payload burst",
      run: (factory, capture) => runSingleBurst(factory, payload8MB, capture),
      warmup: 2,
      runs: 7,
    },
    {
      name: "32MB single-payload burst",
      run: (factory, capture) => runSingleBurst(factory, payload32MB, capture),
      warmup: 1,
      runs: 5,
    },
    {
      name: "8MB fragmented (4000 x 2KB)",
      run: (factory, capture) => runFragmentedBurst(factory, frag4k, capture),
      warmup: 2,
      runs: 7,
    },
    {
      name: "8MB streaming (2MB backlog + live)",
      run: (factory, capture) => runStreamingBacklog(factory, frag4k, 1_000, 32, capture),
      warmup: 1,
      runs: 5,
    },
    {
      name: "16MB streaming (4MB backlog + live)",
      run: (factory, capture) => runStreamingBacklog(factory, frag16k, 4_000, 64, capture),
      warmup: 1,
      runs: 5,
    },
    {
      name: "10k interleaved ops + 5k flushers",
      run: (factory, capture) => runInterleavedOpsAndWaiters(factory, 5_000, capture),
      warmup: 2,
      runs: 7,
    },
    {
      name: "30k interleaved ops + 15k flushers",
      run: (factory, capture) => runInterleavedOpsAndWaiters(factory, 15_000, capture),
      warmup: 1,
      runs: 5,
    },
  ];

  for (const scenario of scenarios) {
    const baselineOut = await scenario.run(createBaselineNativeTerminalOutputDrain, true);
    const optimizedOut = await scenario.run(createNativeTerminalOutputDrain, true);
    assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

    const baseMs = await benchAsync(
      () => scenario.run(createBaselineNativeTerminalOutputDrain, false),
      scenario.warmup,
      scenario.runs,
    );
    const optMs = await benchAsync(
      () => scenario.run(createNativeTerminalOutputDrain, false),
      scenario.warmup,
      scenario.runs,
    );
    const speedup = baseMs / optMs;

    console.log(
      `${scenario.name.padEnd(38)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
        .toFixed(2)
        .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
    );
  }
  if (checksumSink === -1) console.log(checksumSink);
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
