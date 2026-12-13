import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import {
  HOST_ROUTE_OPCODE,
  decodeHostRouteFrame,
  encodeHostRouteFrame,
} from "../paseo/packages/protocol/src/binary-frames/host-route.ts";
import {
  DEFAULT_FRAME_COMPRESSION_MIN_BYTES,
  FrameTransport,
  FrameTransportProtocolError,
  type FrameCodec,
  type TransportFrame,
} from "../paseo/packages/protocol/src/frame-transport.ts";
import { createNodeDeflateRawCodec } from "../paseo/packages/protocol/src/node-frame-codec.ts";
import { MAX_WEBSOCKET_MESSAGE_BYTES } from "../paseo/packages/protocol/src/websocket-message-limit.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation of FrameTransport
// ---------------------------------------------------------------------------

const OPCODE = 0x31;
const VERSION = 1;
const HEADER = 4;
const FLAG_START = 1;
const FLAG_END = 2;
const FLAG_ENCODED = 4;
const VALID_FLAGS_MASK = FLAG_START | FLAG_END | FLAG_ENCODED;

type BaselineAssembledFrame =
  | { encoded: false; frame: TransportFrame; wireBytes: number }
  | { encoded: true; kind: 0 | 1; data: Uint8Array; wireBytes: number };

class BaselineFrameTransport {
  enabled = false;
  codec: FrameCodec | undefined;
  private assembly: Uint8Array | undefined;
  private size = 0;
  private kind: 0 | 1 = 0;
  private assemblyEncoded = false;
  private closed = false;
  private pending: Promise<void> | undefined;
  private queuedBytes = 0;
  private activeBytes = 0;
  private receiveQueue: Promise<void> | undefined;
  private inboundQueuedBytes = 0;
  private readonly minCompressBytes: number;
  private readonly maxMessageBytes: number;

  constructor(
    private readonly io: {
      frameBytes: number;
      supportsDrain?: boolean;
      supportsConcurrentWrites?: boolean;
      minCompressBytes?: number;
      maxMessageBytes?: number;
      send: (frame: TransportFrame, waitForDrain: boolean) => void | Promise<void>;
      deliver: (frame: TransportFrame) => void;
      onActivity?: () => void;
      onFailure?: (error: unknown) => void;
      onProtocolError?: (error: FrameTransportProtocolError) => void;
    },
  ) {
    if (io.frameBytes <= HEADER) throw new Error("Invalid transport frame budget");
    this.minCompressBytes = io.minCompressBytes ?? DEFAULT_FRAME_COMPRESSION_MIN_BYTES;
    this.maxMessageBytes = io.maxMessageBytes ?? MAX_WEBSOCKET_MESSAGE_BYTES;
  }

  send(
    frame: TransportFrame,
    options: { waitForDrain?: boolean; byteLength?: number } = {},
  ): Promise<void> {
    const byteLength = options.byteLength ?? baselineFrameByteLength(frame);
    if (byteLength > this.maxMessageBytes) throw new Error("Logical message too large");
    if (this.closed) throw new Error("Transport closed");
    const canChunk = this.enabled && this.io.supportsDrain !== false;
    const codec = this.codec;
    const shouldEncode =
      codec !== undefined &&
      byteLength >= this.minCompressBytes &&
      !baselineRoutesEncodedFrame(frame);
    const willChunkRaw = !shouldEncode && canChunk && byteLength > this.io.frameBytes;
    let needsBarrier = willChunkRaw || !this.io.supportsConcurrentWrites;
    let started = false;

    const dispatchRaw = (rawFrame: TransportFrame, rawBytes?: Uint8Array): void | Promise<void> => {
      if (canChunk && byteLength > this.io.frameBytes) {
        needsBarrier = true;
        const bytes =
          rawBytes ??
          (typeof rawFrame === "string" ? new TextEncoder().encode(rawFrame) : rawFrame);
        return this.sendChunks(bytes, typeof rawFrame === "string", false);
      }
      return this.io.send(rawFrame, options.waitForDrain === true);
    };

    const dispatchEncoded = (
      encoded: Uint8Array,
      rawBytes: Uint8Array,
      isText: boolean,
    ): void | Promise<void> => {
      if (this.closed) throw new Error("Transport closed");
      if (encoded.byteLength + HEADER >= rawBytes.byteLength) {
        return dispatchRaw(frame, rawBytes);
      }
      if (HEADER + encoded.byteLength <= this.io.frameBytes || !canChunk) {
        const wire = new Uint8Array(HEADER + encoded.byteLength);
        wire.set([OPCODE, VERSION, isText ? 0 : 1, FLAG_START | FLAG_END | FLAG_ENCODED]);
        wire.set(encoded, HEADER);
        return this.io.send(wire, options.waitForDrain === true);
      }
      needsBarrier = true;
      return this.sendChunks(encoded, isText, true);
    };

    const write = (): void | Promise<void> => {
      if (this.closed) throw new Error("Transport closed");
      started = true;
      this.activeBytes += byteLength;
      if (!shouldEncode) {
        const result = dispatchRaw(frame);
        if (!result) return;
        return result.catch((error) => {
          this.fail(error);
          throw error;
        });
      }
      const isText = typeof frame === "string";
      const rawBytes = isText ? new TextEncoder().encode(frame) : frame;
      const encodedOrPromise = codec.encode(rawBytes);
      if (baselineIsPromiseLike(encodedOrPromise)) {
        needsBarrier = true;
        return encodedOrPromise.then((encodedBytes) => {
          const result = dispatchEncoded(encodedBytes, rawBytes, isText);
          if (!result) return;
          return result.catch((error) => {
            this.fail(error);
            throw error;
          });
        });
      }
      const result = dispatchEncoded(encodedOrPromise, rawBytes, isText);
      if (!result) return;
      return result.catch((error) => {
        this.fail(error);
        throw error;
      });
    };

    if (this.queuedBytes + byteLength > this.maxMessageBytes) {
      const error = new Error("Logical output queue exceeded its byte limit");
      this.fail(error);
      const rejected = Promise.reject<void>(error);
      void rejected.catch(() => {});
      return rejected;
    }
    this.queuedBytes += byteLength;
    let result: void | Promise<void>;
    try {
      if (this.pending) {
        needsBarrier = true;
        result = this.pending.then(write);
      } else {
        result = write();
      }
    } catch (error) {
      this.queuedBytes -= byteLength;
      if (started) this.activeBytes -= byteLength;
      throw error;
    }
    if (!result) {
      this.queuedBytes -= byteLength;
      if (started) this.activeBytes -= byteLength;
      return Promise.resolve();
    }
    const completion = Promise.resolve(result).finally(() => {
      this.queuedBytes -= byteLength;
      if (started) this.activeBytes -= byteLength;
    });
    if (needsBarrier) {
      const tail = completion.then(
        () => undefined,
        () => undefined,
      );
      this.pending = tail;
      void tail.then(() => {
        if (this.pending === tail) this.pending = undefined;
        return undefined;
      });
    }
    return completion;
  }

  private sendChunks(bytes: Uint8Array, text: boolean, encoded: boolean): Promise<void> {
    const capacity = this.io.frameBytes - HEADER;
    const encodedBit = encoded ? FLAG_ENCODED : 0;
    const writeChunk = (offset: number) => {
      if (this.closed) throw new Error("Transport closed");
      const end = Math.min(bytes.byteLength, offset + capacity);
      const wire = new Uint8Array(HEADER + end - offset);
      wire.set([
        OPCODE,
        VERSION,
        text ? 0 : 1,
        (offset === 0 ? FLAG_START : 0) | (end === bytes.byteLength ? FLAG_END : 0) | encodedBit,
      ]);
      wire.set(bytes.subarray(offset, end), HEADER);
      return this.io.send(wire, true);
    };
    const first = writeChunk(0);
    return (async () => {
      await first;
      for (let offset = capacity; offset < bytes.byteLength; offset += capacity)
        await writeChunk(offset);
    })();
  }

  receive(frame: TransportFrame): void | Promise<void> {
    if (this.closed) return;
    let assembled: BaselineAssembledFrame | undefined;
    try {
      assembled = this.assemble(frame);
    } catch (error) {
      this.close();
      throw this.toProtocolError(error);
    }
    this.io.onActivity?.();
    if (assembled === undefined) return;

    if (this.receiveQueue === undefined) {
      if (!assembled.encoded) {
        this.io.deliver(assembled.frame);
        return;
      }
      const codec = this.codec;
      if (!codec) {
        this.close();
        throw new FrameTransportProtocolError("Encoded frame received without negotiated codec");
      }
      let decodedOrPromise: Uint8Array | Promise<Uint8Array>;
      try {
        decodedOrPromise = codec.decode(assembled.data, this.maxMessageBytes);
      } catch (error) {
        this.close();
        throw this.toProtocolError(error);
      }
      if (!baselineIsPromiseLike(decodedOrPromise)) {
        let message: TransportFrame;
        try {
          message = this.finalizeDecoded(decodedOrPromise, assembled.kind);
        } catch (error) {
          this.close();
          throw this.toProtocolError(error);
        }
        this.io.deliver(message);
        return;
      }
      void decodedOrPromise.catch(() => {});
      return this.enqueueInbound(assembled.wireBytes, async () => {
        let message: TransportFrame;
        try {
          const decoded = await decodedOrPromise;
          if (this.closed) return;
          message = this.finalizeDecoded(decoded, assembled.kind);
        } catch (error) {
          this.failProtocolAsync(error);
          return;
        }
        if (!this.closed) this.io.deliver(message);
      });
    }

    const item = assembled;
    const codec = item.encoded ? this.codec : undefined;
    return this.enqueueInbound(item.wireBytes, async () => {
      if (this.closed) return;
      if (!item.encoded) {
        this.io.deliver(item.frame);
        return;
      }
      let message: TransportFrame;
      try {
        if (!codec) throw new Error("Encoded frame received without negotiated codec");
        const decoded = await codec.decode(item.data, this.maxMessageBytes);
        if (this.closed) return;
        message = this.finalizeDecoded(decoded, item.kind);
      } catch (error) {
        this.failProtocolAsync(error);
        return;
      }
      if (!this.closed) this.io.deliver(message);
    });
  }

  flushInbound(): Promise<void> {
    return this.receiveQueue ?? Promise.resolve();
  }

  private enqueueInbound(wireBytes: number, run: () => Promise<void>): Promise<void> {
    if (this.inboundQueuedBytes + wireBytes > this.maxMessageBytes) {
      this.close();
      throw new FrameTransportProtocolError("Inbound decode queue exceeded its byte limit");
    }
    this.inboundQueuedBytes += wireBytes;
    const prev = this.receiveQueue ?? Promise.resolve();
    const completion = prev.then(run);
    const next = completion
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => {
        this.inboundQueuedBytes -= wireBytes;
        if (this.receiveQueue === next) this.receiveQueue = undefined;
      });
    this.receiveQueue = next;
    return completion;
  }

  private finalizeDecoded(decoded: Uint8Array, kind: 0 | 1): TransportFrame {
    if (decoded.byteLength > this.maxMessageBytes) {
      throw new Error(`Decoded frame exceeded max size (${this.maxMessageBytes} bytes)`);
    }
    return kind === 0 ? new TextDecoder("utf-8", { fatal: true }).decode(decoded) : decoded;
  }

  private toProtocolError(error: unknown): FrameTransportProtocolError {
    if (error instanceof FrameTransportProtocolError) return error;
    return new FrameTransportProtocolError(error instanceof Error ? error.message : String(error), {
      cause: error,
    });
  }

  private failProtocolAsync(error: unknown): void {
    if (this.closed) return;
    this.close();
    const protocolError = this.toProtocolError(error);
    this.io.onProtocolError?.(protocolError);
  }

  private parseEnvelopeHeader(frame: Uint8Array): {
    kind: 0 | 1;
    start: boolean;
    end: boolean;
    encoded: boolean;
  } {
    if (
      frame.length <= HEADER ||
      frame[1] !== VERSION ||
      frame[2]! > 1 ||
      (frame[3]! & ~VALID_FLAGS_MASK) !== 0
    ) {
      throw new Error("Invalid chunk header");
    }
    const kind = frame[2] as 0 | 1;
    const flags = frame[3]!;
    const start = (flags & FLAG_START) !== 0;
    const end = (flags & FLAG_END) !== 0;
    const encoded = (flags & FLAG_ENCODED) !== 0;
    if (encoded && !this.codec) {
      throw new Error("Encoded frame received without negotiated codec");
    }
    if ((!encoded || !(start && end)) && !this.enabled) {
      throw new Error("Invalid chunk header");
    }
    if (start === !!this.assembly) throw new Error("Invalid chunk sequence");
    return { kind, start, end, encoded };
  }

  private appendAssemblyChunk(payload: Uint8Array): void {
    this.size += payload.byteLength;
    if (this.size > this.maxMessageBytes) throw new Error("Logical message too large");
    if (this.assembly!.byteLength < this.size) {
      const capacity = Math.min(
        this.maxMessageBytes,
        Math.max(this.size, this.assembly!.byteLength * 2, 16384),
      );
      const grown = new Uint8Array(capacity);
      grown.set(this.assembly!.subarray(0, this.size - payload.byteLength));
      this.assembly = grown;
    }
    this.assembly!.set(payload, this.size - payload.byteLength);
  }

  private assemble(frame: TransportFrame): BaselineAssembledFrame | undefined {
    if (typeof frame === "string" || frame[0] !== OPCODE) {
      if (this.assembly) throw new Error("Interrupted chunked message");
      return { encoded: false, frame, wireBytes: baselineFrameByteLength(frame) };
    }
    const { kind, start, end, encoded } = this.parseEnvelopeHeader(frame);
    const payload = frame.subarray(HEADER);

    if (start && end && encoded) {
      if (payload.byteLength > this.maxMessageBytes) throw new Error("Logical message too large");
      return { encoded: true, kind, data: payload, wireBytes: payload.byteLength };
    }

    if (start) {
      this.assembly = new Uint8Array(0);
      this.kind = kind;
      this.assemblyEncoded = encoded;
      this.size = 0;
    }
    if (kind !== this.kind) throw new Error("Chunk kind changed");
    if (encoded !== this.assemblyEncoded) throw new Error("Chunk encoding changed");

    this.appendAssemblyChunk(payload);
    if (!end) return;

    const data = this.assembly!.subarray(0, this.size);
    const wasEncoded = this.assemblyEncoded;
    const assembledKind = this.kind;
    this.assembly = undefined;
    this.size = 0;
    this.assemblyEncoded = false;
    if (wasEncoded) {
      return { encoded: true, kind: assembledKind, data: data.slice(), wireBytes: data.byteLength };
    }
    const decodedFrame: TransportFrame =
      assembledKind === 0 ? new TextDecoder("utf-8", { fatal: true }).decode(data) : data.slice();
    return { encoded: false, frame: decodedFrame, wireBytes: data.byteLength };
  }

  private fail(error: unknown): void {
    if (this.closed) return;
    this.close();
    this.io.onFailure?.(error);
  }

  close(): void {
    this.closed = true;
    this.enabled = false;
    this.codec = undefined;
    this.assembly = undefined;
    this.size = 0;
    this.assemblyEncoded = false;
  }
}

function baselineRoutesEncodedFrame(frame: TransportFrame): boolean {
  if (typeof frame === "string" || frame[0] !== HOST_ROUTE_OPCODE) return false;
  const enclosed = decodeHostRouteFrame(frame)?.payload;
  return (
    enclosed !== undefined &&
    enclosed.byteLength > HEADER &&
    enclosed[0] === OPCODE &&
    enclosed[1] === VERSION &&
    (enclosed[3]! & FLAG_ENCODED) !== 0
  );
}

function baselineIsPromiseLike<T>(value: T | Promise<T>): value is Promise<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    "then" in value &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

function baselineFrameByteLength(frame: TransportFrame): number {
  if (typeof frame !== "string") return frame.byteLength;
  let bytes = 0;
  for (let index = 0; index < frame.length; index++) {
    const code = frame.charCodeAt(index);
    if (code <= 0x7f) bytes++;
    else if (code <= 0x7ff) bytes += 2;
    else if (
      code >= 0xd800 &&
      code <= 0xdbff &&
      frame.charCodeAt(index + 1) >= 0xdc00 &&
      frame.charCodeAt(index + 1) <= 0xdfff
    ) {
      bytes += 4;
      index++;
    } else bytes += 3;
  }
  return bytes;
}

// ---------------------------------------------------------------------------
// Dataset builders
// ---------------------------------------------------------------------------

function buildTextFrames(count: number): string[] {
  const sizes = [1024, 4096, 16_384, 65_536, 262_144];
  const templates = sizes.map((size) => {
    const unit = `{"type":"event","seq":0,"text":"paseo-frame-benchmark-payload-🌍-"}`;
    const repeats = Math.max(1, Math.floor(size / Buffer.byteLength(unit, "utf8")));
    return unit.repeat(repeats);
  });
  const frames: string[] = [];
  for (let i = 0; i < count; i++) {
    frames.push(templates[i % templates.length]!);
  }
  return frames;
}

function buildCompressedFrames(count: number): string[] {
  const templates = [4096, 16_384, 32_768].map((size, idx) => {
    const unit = `{"type":"timeline","idx":${idx},"body":"repeated-compressible-segment-0123456789abcdef"}\n`;
    return unit.repeat(Math.max(1, Math.floor(size / unit.length)));
  });
  const frames: string[] = [];
  for (let i = 0; i < count; i++) {
    frames.push(templates[i % templates.length]!);
  }
  return frames;
}

function buildOneMbBinaryFrames(count: number): Uint8Array[] {
  // Reuse 4 distinct 1 MiB payloads so dataset generation stays fast and bounded in RAM
  const templates: Uint8Array[] = [];
  for (let t = 0; t < 4; t++) {
    const buf = new Uint8Array(1024 * 1024);
    for (let i = 0; i < buf.length; i++) {
      buf[i] = (i * 17 + t * 31) & 0xff;
    }
    templates.push(buf);
  }
  const frames: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    frames.push(templates[i % templates.length]!);
  }
  return frames;
}

function buildHostRoutedFrames(count: number): Uint8Array[] {
  const encoder = new TextEncoder();
  const sampleText = `{"type":"session","payload":"routed-host-frame-benchmark-content"}\n`.repeat(
    60,
  );
  const deflated = deflateRawSync(encoder.encode(sampleText));
  const innerEncoded = new Uint8Array(HEADER + deflated.byteLength);
  innerEncoded[0] = OPCODE;
  innerEncoded[1] = VERSION;
  innerEncoded[2] = 0;
  innerEncoded[3] = FLAG_START | FLAG_END | FLAG_ENCODED;
  innerEncoded.set(deflated, HEADER);

  const templates: Uint8Array[] = [];
  for (let t = 0; t < 8; t++) {
    templates.push(encodeHostRouteFrame(`host-route-channel-${t}-primary`, innerEncoded));
  }
  const frames: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    frames.push(templates[i % templates.length]!);
  }
  return frames;
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

type TransportCtor = typeof FrameTransport | typeof BaselineFrameTransport;

async function runTextScenario(
  Ctor: TransportCtor,
  frames: readonly string[],
  capture: boolean,
): Promise<{
  deliveredCount: number;
  sampleWire?: TransportFrame[];
  sampleDelivered?: TransportFrame[];
}> {
  let deliveredCount = 0;
  const sampleWire: TransportFrame[] | undefined = capture ? [] : undefined;
  const sampleDelivered: TransportFrame[] | undefined = capture ? [] : undefined;

  const receiver = new Ctor({
    frameBytes: 512 * 1024,
    send: () => {},
    deliver: (frame) => {
      deliveredCount++;
      if (sampleDelivered && sampleDelivered.length < 10) sampleDelivered.push(frame);
    },
  });
  const sender = new Ctor({
    frameBytes: 512 * 1024,
    supportsConcurrentWrites: true,
    send: (frame) => {
      if (sampleWire && sampleWire.length < 10) sampleWire.push(frame);
      receiver.receive(frame);
    },
    deliver: () => {},
  });
  sender.enabled = receiver.enabled = true;

  for (let i = 0; i < frames.length; i++) {
    await sender.send(frames[i]!);
  }
  await receiver.flushInbound();
  return { deliveredCount, sampleWire, sampleDelivered };
}

async function runCompressedScenario(
  Ctor: TransportCtor,
  frames: readonly string[],
  codec: FrameCodec,
  capture: boolean,
): Promise<{
  deliveredCount: number;
  sampleWire?: TransportFrame[];
  sampleDelivered?: TransportFrame[];
}> {
  let deliveredCount = 0;
  const sampleWire: TransportFrame[] | undefined = capture ? [] : undefined;
  const sampleDelivered: TransportFrame[] | undefined = capture ? [] : undefined;

  const receiver = new Ctor({
    frameBytes: 64 * 1024,
    send: () => {},
    deliver: (frame) => {
      deliveredCount++;
      if (sampleDelivered && sampleDelivered.length < 10) sampleDelivered.push(frame);
    },
  });
  const sender = new Ctor({
    frameBytes: 64 * 1024,
    supportsConcurrentWrites: true,
    send: (frame) => {
      if (sampleWire && sampleWire.length < 10) sampleWire.push(frame);
      receiver.receive(frame);
    },
    deliver: () => {},
  });
  sender.enabled = receiver.enabled = true;
  sender.codec = receiver.codec = codec;

  for (let i = 0; i < frames.length; i++) {
    await sender.send(frames[i]!);
  }
  await receiver.flushInbound();
  return { deliveredCount, sampleWire, sampleDelivered };
}

async function runChunkedScenario(
  Ctor: TransportCtor,
  frames: readonly Uint8Array[],
  capture: boolean,
): Promise<{
  deliveredCount: number;
  sampleWire?: TransportFrame[];
  sampleDelivered?: TransportFrame[];
}> {
  let deliveredCount = 0;
  const sampleWire: TransportFrame[] | undefined = capture ? [] : undefined;
  const sampleDelivered: TransportFrame[] | undefined = capture ? [] : undefined;

  const receiver = new Ctor({
    frameBytes: 64 * 1024,
    send: () => {},
    deliver: (frame) => {
      deliveredCount++;
      if (sampleDelivered && sampleDelivered.length < 4) sampleDelivered.push(frame);
    },
  });
  const sender = new Ctor({
    frameBytes: 64 * 1024,
    supportsConcurrentWrites: true,
    send: (frame) => {
      if (sampleWire && sampleWire.length < 20) sampleWire.push(frame);
      receiver.receive(frame);
    },
    deliver: () => {},
  });
  sender.enabled = receiver.enabled = true;

  for (let i = 0; i < frames.length; i++) {
    await sender.send(frames[i]!);
  }
  await receiver.flushInbound();
  return { deliveredCount, sampleWire, sampleDelivered };
}

async function runHostRoutedScenario(
  Ctor: TransportCtor,
  frames: readonly Uint8Array[],
  codec: FrameCodec,
  capture: boolean,
): Promise<{
  deliveredCount: number;
  sampleWire?: TransportFrame[];
  sampleDelivered?: TransportFrame[];
}> {
  let deliveredCount = 0;
  const sampleWire: TransportFrame[] | undefined = capture ? [] : undefined;
  const sampleDelivered: TransportFrame[] | undefined = capture ? [] : undefined;

  const receiver = new Ctor({
    frameBytes: 64 * 1024,
    send: () => {},
    deliver: (frame) => {
      deliveredCount++;
      if (sampleDelivered && sampleDelivered.length < 10) sampleDelivered.push(frame);
    },
  });
  const sender = new Ctor({
    frameBytes: 64 * 1024,
    supportsConcurrentWrites: true,
    minCompressBytes: 16,
    send: (frame) => {
      if (sampleWire && sampleWire.length < 10) sampleWire.push(frame);
      receiver.receive(frame);
    },
    deliver: () => {},
  });
  sender.enabled = receiver.enabled = true;
  sender.codec = receiver.codec = codec;

  for (let i = 0; i < frames.length; i++) {
    await sender.send(frames[i]!);
  }
  await receiver.flushInbound();
  return { deliveredCount, sampleWire, sampleDelivered };
}

async function benchAsync(fn: () => Promise<void>, warmup: number, runs: number): Promise<number> {
  for (let i = 0; i < warmup; i++) await fn();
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
  const codec = createNodeDeflateRawCodec();
  const textFrames = buildTextFrames(10_000);
  const compressedFrames = buildCompressedFrames(1_000);
  const chunkedFrames = buildOneMbBinaryFrames(500);
  const hostRoutedFrames = buildHostRoutedFrames(5_000);

  const scenarios: Array<{
    name: string;
    warmup: number;
    runs: number;
    run: (Ctor: TransportCtor, capture: boolean) => Promise<unknown>;
  }> = [
    {
      name: "10k text frames (1-256 KB)",
      warmup: 1,
      runs: 5,
      run: (Ctor, capture) => runTextScenario(Ctor, textFrames, capture),
    },
    {
      name: "1k compressed frames (4-32 KB)",
      warmup: 1,
      runs: 5,
      run: (Ctor, capture) => runCompressedScenario(Ctor, compressedFrames, codec, capture),
    },
    {
      name: "500 1 MB chunked frames (64 KB chunks)",
      warmup: 1,
      runs: 5,
      run: (Ctor, capture) => runChunkedScenario(Ctor, chunkedFrames, capture),
    },
    {
      name: "5k host-routed encoded frames",
      warmup: 2,
      runs: 7,
      run: (Ctor, capture) => runHostRoutedScenario(Ctor, hostRoutedFrames, codec, capture),
    },
  ];

  console.log("Protocol FrameTransport Benchmark (median ms)");
  console.log("=".repeat(88));

  for (const scenario of scenarios) {
    const baselineOut = await scenario.run(BaselineFrameTransport, true);
    const optimizedOut = await scenario.run(FrameTransport, true);
    assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

    const baselineMs = await benchAsync(
      async () => {
        await scenario.run(BaselineFrameTransport, false);
      },
      scenario.warmup,
      scenario.runs,
    );
    const optimizedMs = await benchAsync(
      async () => {
        await scenario.run(FrameTransport, false);
      },
      scenario.warmup,
      scenario.runs,
    );
    const speedup = baselineMs / optimizedMs;
    console.log(
      `${scenario.name.padEnd(40)} | baseline ${baselineMs.toFixed(2).padStart(8)} ms | optimized ${optimizedMs.toFixed(2).padStart(8)} ms | ${speedup.toFixed(2)}x`,
    );
  }
}

await main();
