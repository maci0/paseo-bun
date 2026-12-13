import assert from "node:assert/strict";
import type {
  ReadableStream as WebReadableStream,
  WritableStream as WebWritableStream,
} from "node:stream/web";
import {
  JSONL_PROVIDER_LINE_BYTES,
  ProviderLineReader,
  ProviderStreamLimitError,
  createBoundedNdJsonStream,
  parseOversizedJsonRpcResponseId,
  type BoundedNdJsonStreamOptions,
} from "../paseo/packages/protocol/src/provider-line-reader.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementations
// ---------------------------------------------------------------------------

const OVERSIZED_LINE_HEAD_BYTES = 256;

function baselineReadLineHead(parts: Buffer[]): string {
  const head: Buffer[] = [];
  let bytes = 0;
  for (const part of parts) {
    if (bytes >= OVERSIZED_LINE_HEAD_BYTES) break;
    head.push(part.subarray(0, OVERSIZED_LINE_HEAD_BYTES - bytes));
    bytes += head[head.length - 1]!.byteLength;
  }
  return Buffer.concat(head).toString("utf8");
}

function baselineToBuffer(chunk: Buffer | Uint8Array | string): Buffer {
  if (Buffer.isBuffer(chunk)) return chunk;
  if (typeof chunk === "string") return Buffer.from(chunk, "utf8");
  return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
}

class BaselineProviderLineReader {
  private parts: Buffer[] = [];
  private bytes = 0;
  private skippingOversizedLine = false;
  private stopped = false;

  constructor(
    private readonly limitBytes: number,
    private readonly onLine: (line: string) => void,
    private readonly onLimit: (error: ProviderStreamLimitError) => void,
  ) {}

  write(chunk: Buffer | Uint8Array | string): void {
    if (this.stopped) return;
    const buffer = baselineToBuffer(chunk);
    let start = 0;
    while (start < buffer.byteLength && !this.stopped) {
      const newline = buffer.indexOf(10, start);
      const end = newline === -1 ? buffer.byteLength : newline;
      if (this.skippingOversizedLine) {
        if (newline === -1) return;
        this.skippingOversizedLine = false;
        start = newline + 1;
        continue;
      }
      const length = end - start;
      if (length > this.limitBytes - this.bytes) {
        const head = baselineReadLineHead([...this.parts, buffer.subarray(start, end)]);
        this.parts = [];
        this.bytes = 0;
        this.skippingOversizedLine = true;
        this.onLimit(new ProviderStreamLimitError(this.limitBytes, head));
        continue;
      }
      if (length) this.parts.push(buffer.subarray(start, end));
      this.bytes += length;
      if (newline === -1) return;
      this.emitBufferedLine();
      start = newline + 1;
    }
  }

  flush(): void {
    if (this.stopped) return;
    if (this.skippingOversizedLine || this.bytes === 0) {
      this.parts = [];
      this.bytes = 0;
      this.skippingOversizedLine = false;
      return;
    }
    this.emitBufferedLine();
  }

  close(): void {
    this.stopped = true;
    this.parts = [];
    this.bytes = 0;
  }

  private emitBufferedLine(): void {
    const line = Buffer.concat(this.parts, this.bytes).toString("utf8");
    this.parts = [];
    this.bytes = 0;
    this.onLine(line.endsWith("\r") ? line.slice(0, -1) : line);
  }
}

type BaselineQueuedNdJsonEntry =
  | { kind: "line"; line: string }
  | { kind: "synthetic"; message: unknown };

function baselineCreateBoundedNdJsonStream<TMessage>(
  output: WebWritableStream<Uint8Array>,
  input: WebReadableStream<Uint8Array>,
  options: BoundedNdJsonStreamOptions<TMessage> = {},
): {
  readable: ReadableStream<TMessage>;
  writable: WritableStream<TMessage>;
} {
  const limitBytes = options.limitBytes ?? JSONL_PROVIDER_LINE_BYTES;
  const textEncoder = new TextEncoder();
  let cancelled = false;
  let errored = false;
  let inputReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let lineReader: BaselineProviderLineReader | undefined;
  let outputWrite = Promise.resolve();

  const writeLine = async (previous: Promise<void>, content: string): Promise<void> => {
    try {
      await previous;
    } catch {
      // ignore
    }
    const writer = output.getWriter();
    try {
      await writer.write(textEncoder.encode(content));
    } finally {
      writer.releaseLock();
    }
  };

  const writeJson = (message: unknown): Promise<void> => {
    const content = `${JSON.stringify(message)}\n`;
    const write = writeLine(outputWrite, content);
    outputWrite = write;
    return write;
  };

  const readable = new ReadableStream<TMessage>({
    async start(controller) {
      const queued: BaselineQueuedNdJsonEntry[] = [];
      let streamLimitError: ProviderStreamLimitError | null = null;

      const reader = input.getReader() as unknown as ReadableStreamDefaultReader<Uint8Array>;
      inputReader = reader;

      const lines = new BaselineProviderLineReader(
        limitBytes,
        (line) => {
          queued.push({ kind: "line", line });
        },
        (error) => {
          const responseId = parseOversizedJsonRpcResponseId(error.lineHead);
          if (responseId !== null) {
            queued.push({
              kind: "synthetic",
              message: {
                jsonrpc: "2.0",
                id: responseId,
                error: { code: -32603, message: error.message },
              },
            });
            return;
          }
          errored = true;
          streamLimitError = error;
          lines.close();
          options.onStreamLimit?.(error);
          if (options.closeOnStreamLimit) {
            controller.close();
          } else {
            controller.error(error);
          }
        },
      );
      lineReader = lines;
      const isStopped = () => cancelled || errored;

      const emitEntry = async (entry: BaselineQueuedNdJsonEntry): Promise<void> => {
        if (isStopped()) return;
        let parsed: unknown;
        if (entry.kind === "synthetic") {
          parsed = entry.message;
        } else {
          const trimmedLine = entry.line.trim();
          if (!trimmedLine) return;
          try {
            parsed = JSON.parse(trimmedLine);
          } catch (error) {
            await options.onInvalidJson?.({ line: trimmedLine, error, write: writeJson });
            return;
          }
        }
        const message = options.onParsedMessage
          ? await options.onParsedMessage({ message: parsed, write: writeJson })
          : (parsed as TMessage);
        if (!isStopped() && message !== undefined) {
          controller.enqueue(message);
        }
      };

      const drainQueue = async (): Promise<void> => {
        while (queued.length > 0 && !isStopped()) {
          const entry = queued.shift()!;
          await emitEntry(entry);
        }
      };

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (isStopped()) break;
          if (done) break;
          if (!value) continue;
          lines.write(value);
          if (errored) {
            await reader.cancel(streamLimitError ?? undefined).catch(() => undefined);
            return;
          }
          await drainQueue();
          if (isStopped()) return;
        }
        if (isStopped()) return;
        lines.flush();
        await drainQueue();
        if (isStopped()) return;
        controller.close();
      } catch (error) {
        if (cancelled || errored) return;
        if (options.closeOnStreamLimit) {
          controller.close();
          return;
        }
        controller.error(streamLimitError ?? error);
      } finally {
        if (inputReader === reader) {
          inputReader = undefined;
        }
        reader.releaseLock();
      }
    },
    cancel(reason) {
      cancelled = true;
      lineReader?.close();
      return inputReader?.cancel(reason);
    },
  });

  const writable = new WritableStream<TMessage>({
    write(message) {
      return writeJson(message);
    },
  });

  return { readable, writable };
}

// ---------------------------------------------------------------------------
// Fixture builders & helpers
// ---------------------------------------------------------------------------

function buildJsonlPayload(lineCount: number, crlfEvery: number): Buffer {
  const lines: string[] = [];
  for (let i = 0; i < lineCount; i += 1) {
    const eol = crlfEvery > 0 && i % crlfEvery === 0 ? "\r\n" : "\n";
    lines[i] =
      `{"jsonrpc":"2.0","method":"session/update","params":{"seq":${i},"text":"chunk-${i}-é","ok":true}}${eol}`;
  }
  return Buffer.from(lines.join(""), "utf8");
}

function splitIntoChunks(payload: Buffer, chunkSize: number): Buffer[] {
  const chunks: Buffer[] = [];
  for (let offset = 0; offset < payload.byteLength; offset += chunkSize) {
    chunks.push(payload.subarray(offset, Math.min(payload.byteLength, offset + chunkSize)));
  }
  return chunks;
}

function runReader(
  ReaderCtor: typeof ProviderLineReader | typeof BaselineProviderLineReader,
  chunks: readonly Buffer[],
): string[] {
  const out: string[] = [];
  const reader = new ReaderCtor(
    JSONL_PROVIDER_LINE_BYTES,
    (line) => out.push(line),
    (err) => {
      throw err;
    },
  );
  for (const chunk of chunks) {
    reader.write(chunk);
  }
  reader.flush();
  return out;
}

async function runNdJsonStream(
  createStream: typeof createBoundedNdJsonStream | typeof baselineCreateBoundedNdJsonStream,
  chunks: readonly Buffer[],
): Promise<unknown[]> {
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
  const output = new TransformStream<Uint8Array, Uint8Array>();
  const stream = createStream<unknown>(output.writable as never, input as never);
  const reader = stream.readable.getReader();
  const messages: unknown[] = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    messages.push(value);
  }
  reader.releaseLock();
  return messages;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function benchSync(fn: () => void, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i += 1) fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const t0 = performance.now();
    fn();
    samples.push(performance.now() - t0);
  }
  return median(samples);
}

async function benchAsync(fn: () => Promise<void>, warmup: number, runs: number): Promise<number> {
  for (let i = 0; i < warmup; i += 1) await fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const t0 = performance.now();
    await fn();
    samples.push(performance.now() - t0);
  }
  return median(samples);
}

// ---------------------------------------------------------------------------
// Main paired benchmark
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const sizes = [5_000, 20_000, 50_000];

  console.log("=== ProviderLineReader (64 KiB chunks, mixed LF/CRLF) ===");
  for (const n of sizes) {
    const payload = buildJsonlPayload(n, 3);
    const chunks = splitIntoChunks(payload, 64 * 1024);

    const baselineOut = runReader(BaselineProviderLineReader, chunks);
    const optimizedOut = runReader(ProviderLineReader, chunks);
    assert.deepEqual(optimizedOut, baselineOut);

    const runs = n >= 50_000 ? 7 : 11;
    const baseMs = benchSync(
      () => {
        runReader(BaselineProviderLineReader, chunks);
      },
      2,
      runs,
    );
    const optMs = benchSync(
      () => {
        runReader(ProviderLineReader, chunks);
      },
      2,
      runs,
    );
    const speedup = baseMs / optMs;
    console.log(
      `  ${String(n).padStart(6)} lines: baseline=${baseMs.toFixed(2)}ms  optimized=${optMs.toFixed(2)}ms  (${speedup.toFixed(2)}x)`,
    );
  }

  console.log("\n=== createBoundedNdJsonStream (single-chunk burst, mixed LF/CRLF) ===");
  for (const n of sizes) {
    const payload = buildJsonlPayload(n, 3);
    const chunks = [payload];

    const baselineOut = await runNdJsonStream(baselineCreateBoundedNdJsonStream, chunks);
    const optimizedOut = await runNdJsonStream(createBoundedNdJsonStream, chunks);
    assert.deepEqual(optimizedOut, baselineOut);

    const runs = n >= 50_000 ? 5 : 7;
    const baseMs = await benchAsync(
      async () => {
        await runNdJsonStream(baselineCreateBoundedNdJsonStream, chunks);
      },
      1,
      runs,
    );
    const optMs = await benchAsync(
      async () => {
        await runNdJsonStream(createBoundedNdJsonStream, chunks);
      },
      1,
      runs,
    );
    const speedup = baseMs / optMs;
    console.log(
      `  ${String(n).padStart(6)} lines: baseline=${baseMs.toFixed(2)}ms  optimized=${optMs.toFixed(2)}ms  (${speedup.toFixed(2)}x)`,
    );
  }
}

await main();
