import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createServer, type AddressInfo, type Socket } from "node:net";
import {
  decodeNetworkTunnelFrame,
  encodeNetworkTunnelFrame,
  type NetworkTunnelFrame,
} from "../paseo/packages/protocol/src/network-tunnel/index.ts";
import { sendBoundedPhysicalFrame } from "../paseo/packages/server/src/server/websocket/physical-socket.ts";
import {
  TunnelSession,
  type TunnelSocketLike,
} from "../paseo/packages/server/src/server/network-tunnel/internal/tunnel-session.ts";

class BenchTunnelSocket implements TunnelSocketLike {
  readyState = 1;
  bufferedAmount = 0;
  capturePayloads = false;
  emittedFrames = 0;
  emittedBytes = 0;
  readonly capturedPayloads: Uint8Array[] = [];
  private readonly emitter = new EventEmitter();
  private readonly openedWaiters: Array<() => void> = [];

  send(data: string | Uint8Array | ArrayBuffer, callback?: (error?: Error) => void): void {
    if (typeof data !== "string") {
      const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
      this.emittedFrames += 1;
      this.emittedBytes += bytes.byteLength;
      if (this.capturePayloads) {
        const decoded = decodeNetworkTunnelFrame(bytes);
        if (decoded.type === "data") {
          this.capturedPayloads.push(decoded.data.slice());
        } else if (decoded.type === "opened") {
          for (const resolve of this.openedWaiters.splice(0)) resolve();
        }
      } else if (this.openedWaiters.length > 0) {
        const decoded = decodeNetworkTunnelFrame(bytes);
        if (decoded.type === "opened") {
          for (const resolve of this.openedWaiters.splice(0)) resolve();
        }
      }
    }
    callback?.();
  }

  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emitter.emit("close", 1000, "");
  }

  terminate(): void {
    this.close();
  }

  on(event: "message" | "close" | "error", listener: (...args: unknown[]) => void): void {
    this.emitter.on(event, listener);
  }

  once(event: "close" | "error", listener: (...args: unknown[]) => void): void {
    this.emitter.once(event, listener);
  }

  receiveFrame(frame: NetworkTunnelFrame): void {
    const encoded = encodeNetworkTunnelFrame(frame);
    this.emitter.emit("message", Buffer.from(encoded), true);
  }

  waitForOpened(): Promise<void> {
    return new Promise((resolve) => {
      this.openedWaiters.push(resolve);
    });
  }

  resetStats(): void {
    this.emittedFrames = 0;
    this.emittedBytes = 0;
    this.capturedPayloads.length = 0;
  }
}

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline (O(C^2) pendingOutboundChunks.shift())
// ---------------------------------------------------------------------------

interface BaselineStreamState {
  readonly streamId: number;
  state: "open" | "closed";
  sendWindowBytes: number;
  pendingOutboundChunks: Uint8Array[];
  pendingOutboundBytes: number;
}

class BaselineTunnelFlushSession {
  private readonly ws: TunnelSocketLike;
  private readonly maxFramePayloadBytes: number;
  private connectionSendWindowBytes = 0;
  private closed = false;
  readonly stream: BaselineStreamState;

  constructor(ws: TunnelSocketLike, maxFramePayloadBytes: number) {
    this.ws = ws;
    this.maxFramePayloadBytes = maxFramePayloadBytes;
    this.stream = {
      streamId: 1,
      state: "open",
      sendWindowBytes: 0,
      pendingOutboundChunks: [],
      pendingOutboundBytes: 0,
    };
  }

  seedBacklog(chunks: readonly Uint8Array[], totalBytes: number): void {
    this.connectionSendWindowBytes = 0;
    this.stream.sendWindowBytes = 0;
    this.stream.pendingOutboundChunks = chunks.slice();
    this.stream.pendingOutboundBytes = totalBytes;
  }

  grantWindow(creditBytes: number): void {
    this.connectionSendWindowBytes += creditBytes;
    this.stream.sendWindowBytes += creditBytes;
    this.flushStreamOutbound(this.stream);
  }

  private sendFrame(frame: NetworkTunnelFrame): boolean {
    if (this.closed || this.ws.readyState !== 1) return false;
    const encoded = encodeNetworkTunnelFrame(frame);
    const ok = sendBoundedPhysicalFrame({
      socket: this.ws,
      frame: encoded,
      frameBytes: encoded.byteLength,
      onHighWater: () => {
        this.closed = true;
      },
    });
    if (!ok) this.closed = true;
    return ok;
  }

  private flushStreamOutbound(stream: BaselineStreamState): void {
    if (this.closed || stream.state !== "open") return;

    while (
      stream.pendingOutboundChunks.length > 0 &&
      stream.sendWindowBytes > 0 &&
      this.connectionSendWindowBytes > 0
    ) {
      const budget = Math.min(
        this.maxFramePayloadBytes,
        stream.sendWindowBytes,
        this.connectionSendWindowBytes,
      );
      const head = stream.pendingOutboundChunks[0]!;
      let slice: Uint8Array;
      if (head.byteLength <= budget) {
        slice = head;
        stream.pendingOutboundChunks.shift();
      } else {
        slice = head.subarray(0, budget);
        stream.pendingOutboundChunks[0] = head.subarray(budget);
      }
      stream.pendingOutboundBytes -= slice.byteLength;
      stream.sendWindowBytes -= slice.byteLength;
      this.connectionSendWindowBytes -= slice.byteLength;

      if (!this.sendFrame({ type: "data", streamId: stream.streamId, data: slice })) {
        return;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Production TunnelSession harness
// ---------------------------------------------------------------------------

interface InternalTunnelStream {
  streamId: number;
  state: "connecting" | "open" | "closed";
  sendWindowBytes: number;
  pendingOutboundChunks: Array<Uint8Array | undefined>;
  pendingOutboundHead: number;
  pendingOutboundBytes: number;
  tcpPaused: boolean;
}

interface InternalTunnelSessionAccess {
  streams: Map<number, InternalTunnelStream>;
  connectionSendWindowBytes: number;
  flushStreamOutbound: (stream: InternalTunnelStream) => void;
}

const silentLogger = {
  child() {
    return silentLogger;
  },
  trace() {},
  debug() {},
  info() {},
  warn() {},
  error() {},
  fatal() {},
};

async function createProductionHarness(maxFramePayloadBytes: number): Promise<{
  ws: BenchTunnelSocket;
  session: TunnelSession;
  internal: InternalTunnelSessionAccess;
  stream: InternalTunnelStream;
  close: () => Promise<void>;
}> {
  const serverSockets: Socket[] = [];
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    serverSockets.push(socket);
    socket.resume();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const port = (server.address() as AddressInfo).port;

  const ws = new BenchTunnelSocket();
  const session = new TunnelSession({
    ws,
    principalId: "bench",
    logger: silentLogger as never,
    maxFramePayloadBytes,
    initialStreamWindowBytes: 0,
    initialConnectionWindowBytes: 0,
    idleTimeoutMs: 0,
  });

  const opened = ws.waitForOpened();
  ws.receiveFrame({ type: "open", streamId: 1, host: "127.0.0.1", port });
  await opened;
  ws.resetStats();

  const internal = session as unknown as InternalTunnelSessionAccess;
  const stream = internal.streams.get(1)!;
  assert.ok(stream, "Expected stream 1 to be open");

  return {
    ws,
    session,
    internal,
    stream,
    close: async () => {
      session.close();
      for (const s of serverSockets) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

// ---------------------------------------------------------------------------
// Benchmark scenarios & runner
// ---------------------------------------------------------------------------

interface Scenario {
  name: string;
  chunkCount: number;
  chunkBytes: number;
  maxFramePayloadBytes: number;
  windowGrantBytes: number | null; // null = single grant for full backlog
  warmup: number;
  runs: number;
}

function buildChunks(
  count: number,
  chunkBytes: number,
): {
  chunks: Uint8Array[];
  totalBytes: number;
} {
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < count; i += 1) {
    const chunk = new Uint8Array(chunkBytes);
    for (let j = 0; j < chunkBytes; j += 1) {
      chunk[j] = (i * 31 + j * 17) & 0xff;
    }
    chunks.push(chunk);
  }
  return { chunks, totalBytes: count * chunkBytes };
}

function runBaselineOnce(
  baseline: BaselineTunnelFlushSession,
  chunks: readonly Uint8Array[],
  totalBytes: number,
  windowGrantBytes: number | null,
): void {
  baseline.seedBacklog(chunks, totalBytes);
  if (windowGrantBytes === null) {
    baseline.grantWindow(totalBytes);
    return;
  }
  let remaining = totalBytes;
  while (remaining > 0) {
    const grant = Math.min(windowGrantBytes, remaining);
    baseline.grantWindow(grant);
    remaining -= grant;
  }
}

function runOptimizedOnce(
  internal: InternalTunnelSessionAccess,
  stream: InternalTunnelStream,
  chunks: readonly Uint8Array[],
  totalBytes: number,
  windowGrantBytes: number | null,
): void {
  internal.connectionSendWindowBytes = 0;
  stream.sendWindowBytes = 0;
  stream.pendingOutboundChunks = chunks.slice();
  stream.pendingOutboundHead = 0;
  stream.pendingOutboundBytes = totalBytes;

  if (windowGrantBytes === null) {
    internal.connectionSendWindowBytes += totalBytes;
    stream.sendWindowBytes += totalBytes;
    internal.flushStreamOutbound(stream);
    return;
  }
  let remaining = totalBytes;
  while (remaining > 0) {
    const grant = Math.min(windowGrantBytes, remaining);
    internal.connectionSendWindowBytes += grant;
    stream.sendWindowBytes += grant;
    internal.flushStreamOutbound(stream);
    remaining -= grant;
  }
}

function benchSync(fn: () => void, warmup: number, runs: number): number {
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

const scenarios: Scenario[] = [
  {
    name: "5k chunks (single window flush)",
    chunkCount: 5_000,
    chunkBytes: 64,
    maxFramePayloadBytes: 64 * 1024,
    windowGrantBytes: null,
    warmup: 2,
    runs: 7,
  },
  {
    name: "10k chunks (single window flush)",
    chunkCount: 10_000,
    chunkBytes: 64,
    maxFramePayloadBytes: 64 * 1024,
    windowGrantBytes: null,
    warmup: 2,
    runs: 7,
  },
  {
    name: "20k chunks (single window flush)",
    chunkCount: 20_000,
    chunkBytes: 64,
    maxFramePayloadBytes: 64 * 1024,
    windowGrantBytes: null,
    warmup: 1,
    runs: 5,
  },
  {
    name: "30k chunks (single window flush)",
    chunkCount: 30_000,
    chunkBytes: 64,
    maxFramePayloadBytes: 64 * 1024,
    windowGrantBytes: null,
    warmup: 1,
    runs: 5,
  },
  {
    name: "10k chunks (incremental + split)",
    chunkCount: 10_000,
    chunkBytes: 96,
    maxFramePayloadBytes: 64,
    windowGrantBytes: 500 * 64,
    warmup: 2,
    runs: 7,
  },
  {
    name: "30k chunks (incremental + split)",
    chunkCount: 30_000,
    chunkBytes: 96,
    maxFramePayloadBytes: 64,
    windowGrantBytes: 1_000 * 64,
    warmup: 1,
    runs: 5,
  },
];

async function main(): Promise<void> {
  console.log("Server TunnelSession Outbound Queue Flush Benchmark (median ms)");
  console.log("=".repeat(84));

  for (const scenario of scenarios) {
    const { chunks, totalBytes } = buildChunks(scenario.chunkCount, scenario.chunkBytes);

    const baseWs = new BenchTunnelSocket();
    const baseline = new BaselineTunnelFlushSession(baseWs, scenario.maxFramePayloadBytes);
    const prod = await createProductionHarness(scenario.maxFramePayloadBytes);

    try {
      // Equivalence check on emitted frame payloads
      baseWs.capturePayloads = true;
      prod.ws.capturePayloads = true;
      runBaselineOnce(baseline, chunks, totalBytes, scenario.windowGrantBytes);
      runOptimizedOnce(prod.internal, prod.stream, chunks, totalBytes, scenario.windowGrantBytes);
      assert.deepEqual(
        prod.ws.capturedPayloads,
        baseWs.capturedPayloads,
        `Emitted frame payload mismatch for scenario: ${scenario.name}`,
      );
      assert.equal(prod.stream.pendingOutboundChunks.length, 0);
      assert.equal(prod.stream.pendingOutboundHead, 0);
      assert.equal(prod.stream.pendingOutboundBytes, 0);

      // Timed runs without payload capture overhead
      baseWs.capturePayloads = false;
      prod.ws.capturePayloads = false;
      baseWs.resetStats();
      prod.ws.resetStats();

      const baseMs = benchSync(
        () => runBaselineOnce(baseline, chunks, totalBytes, scenario.windowGrantBytes),
        scenario.warmup,
        scenario.runs,
      );
      const optMs = benchSync(
        () =>
          runOptimizedOnce(
            prod.internal,
            prod.stream,
            chunks,
            totalBytes,
            scenario.windowGrantBytes,
          ),
        scenario.warmup,
        scenario.runs,
      );
      const speedup = baseMs / optMs;

      console.log(
        `${scenario.name.padEnd(36)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
          .toFixed(2)
          .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
      );
    } finally {
      await prod.close();
    }
  }
}

void main();
