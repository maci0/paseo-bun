import assert from "node:assert/strict";
import {
  decodeNetworkTunnelFrame,
  encodeNetworkTunnelFrame,
  NETWORK_TUNNEL_HEADER_BYTES,
  NETWORK_TUNNEL_MAX_DATA_PAYLOAD_BYTES,
  NETWORK_TUNNEL_PROTOCOL_VERSION,
  NetworkTunnelCloseReason,
  NetworkTunnelCodecError,
  NetworkTunnelFrameType,
  type DecodedNetworkTunnelFrame,
  type NetworkTunnelCodecErrorCode,
  type NetworkTunnelFrame,
} from "../paseo/packages/protocol/src/network-tunnel/internal/codec.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation
// ---------------------------------------------------------------------------

const MAX_HOST_BYTES = 1024;
const MAX_CLOSE_MESSAGE_BYTES = 1024;
const MAX_PING_PAYLOAD_BYTES = 64;
const MAX_UINT16 = 0xffff;
const MAX_UINT32 = 0xffffffff;

const baselineTextEncoder = new TextEncoder();
const baselineTextDecoder = new TextDecoder("utf-8", { fatal: true });

function baselineIsValidCloseReason(value: number): value is NetworkTunnelCloseReason {
  return (
    Number.isInteger(value) &&
    value >= NetworkTunnelCloseReason.Normal &&
    value <= NetworkTunnelCloseReason.Reset
  );
}

function baselineAssertUint16(
  value: number,
  code: NetworkTunnelCodecErrorCode,
  name: string,
): void {
  if (!Number.isInteger(value) || value < 0 || value > MAX_UINT16) {
    throw new NetworkTunnelCodecError(code, `Invalid ${name}: ${value}`);
  }
}

function baselineAssertUint32(
  value: number,
  code: NetworkTunnelCodecErrorCode,
  name: string,
): void {
  if (!Number.isInteger(value) || value < 0 || value > MAX_UINT32) {
    throw new NetworkTunnelCodecError(code, `Invalid ${name}: ${value}`);
  }
}

function baselineAssertPositiveStreamId(streamId: number): void {
  baselineAssertUint32(streamId, "invalid_stream_id", "streamId");
  if (streamId === 0) {
    throw new NetworkTunnelCodecError("invalid_stream_id", "Stream frame requires streamId >= 1");
  }
}

function baselineWriteHeader(
  out: Uint8Array,
  frameType: NetworkTunnelFrameType,
  flags: number,
  streamId: number,
  payloadLength: number,
): DataView {
  baselineAssertUint16(flags, "invalid_flags", "flags");
  baselineAssertUint32(streamId, "invalid_stream_id", "streamId");
  baselineAssertUint32(payloadLength, "invalid_payload", "payloadLength");
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint8(0, NETWORK_TUNNEL_PROTOCOL_VERSION);
  view.setUint8(1, frameType);
  view.setUint16(2, flags, false);
  view.setUint32(4, streamId, false);
  view.setUint32(8, payloadLength, false);
  view.setUint32(12, 0, false);
  return view;
}

function baselineDecodeUtf8Strict(bytes: Uint8Array, label: string): string {
  try {
    return baselineTextDecoder.decode(bytes);
  } catch {
    throw new NetworkTunnelCodecError("invalid_utf8", `Invalid UTF-8 in ${label}`);
  }
}

function baselineEncodeOpenFrame(
  frame: Extract<NetworkTunnelFrame, { type: "open" }>,
  flags: number,
): Uint8Array {
  baselineAssertPositiveStreamId(frame.streamId);
  if (!Number.isInteger(frame.port) || frame.port < 1 || frame.port > MAX_UINT16) {
    throw new NetworkTunnelCodecError("invalid_payload", `Invalid port: ${frame.port}`);
  }
  const hostBytes = baselineTextEncoder.encode(frame.host);
  if (hostBytes.byteLength === 0 || hostBytes.byteLength > MAX_HOST_BYTES) {
    throw new NetworkTunnelCodecError(
      "invalid_payload",
      `Invalid host length: ${hostBytes.byteLength}`,
    );
  }
  const payloadLength = 4 + hostBytes.byteLength;
  const out = new Uint8Array(NETWORK_TUNNEL_HEADER_BYTES + payloadLength);
  const view = baselineWriteHeader(
    out,
    NetworkTunnelFrameType.Open,
    flags,
    frame.streamId,
    payloadLength,
  );
  view.setUint16(NETWORK_TUNNEL_HEADER_BYTES, frame.port, false);
  view.setUint16(NETWORK_TUNNEL_HEADER_BYTES + 2, hostBytes.byteLength, false);
  out.set(hostBytes, NETWORK_TUNNEL_HEADER_BYTES + 4);
  return out;
}

function baselineEncodeCloseFrame(
  frame: Extract<NetworkTunnelFrame, { type: "close" }>,
  flags: number,
): Uint8Array {
  baselineAssertPositiveStreamId(frame.streamId);
  if (!baselineIsValidCloseReason(frame.reason)) {
    throw new NetworkTunnelCodecError("invalid_payload", `Invalid close reason: ${frame.reason}`);
  }
  const messageBytes =
    frame.message !== undefined ? baselineTextEncoder.encode(frame.message) : new Uint8Array(0);
  if (messageBytes.byteLength > MAX_CLOSE_MESSAGE_BYTES) {
    throw new NetworkTunnelCodecError(
      "payload_too_large",
      `Close message length ${messageBytes.byteLength} exceeds max ${MAX_CLOSE_MESSAGE_BYTES}`,
    );
  }
  const payloadLength = 2 + messageBytes.byteLength;
  const out = new Uint8Array(NETWORK_TUNNEL_HEADER_BYTES + payloadLength);
  const view = baselineWriteHeader(
    out,
    NetworkTunnelFrameType.Close,
    flags,
    frame.streamId,
    payloadLength,
  );
  view.setUint16(NETWORK_TUNNEL_HEADER_BYTES, frame.reason, false);
  if (messageBytes.byteLength > 0) {
    out.set(messageBytes, NETWORK_TUNNEL_HEADER_BYTES + 2);
  }
  return out;
}

function baselineEncodePingPongFrame(
  frame: Extract<NetworkTunnelFrame, { type: "ping" | "pong" }>,
  flags: number,
): Uint8Array {
  const payload = frame.payload ?? new Uint8Array(0);
  if (payload.byteLength > MAX_PING_PAYLOAD_BYTES) {
    throw new NetworkTunnelCodecError(
      "payload_too_large",
      `${frame.type} payload length ${payload.byteLength} exceeds max ${MAX_PING_PAYLOAD_BYTES}`,
    );
  }
  const out = new Uint8Array(NETWORK_TUNNEL_HEADER_BYTES + payload.byteLength);
  baselineWriteHeader(
    out,
    frame.type === "ping" ? NetworkTunnelFrameType.Ping : NetworkTunnelFrameType.Pong,
    flags,
    0,
    payload.byteLength,
  );
  if (payload.byteLength > 0) {
    out.set(payload, NETWORK_TUNNEL_HEADER_BYTES);
  }
  return out;
}

function baselineEncodeNetworkTunnelFrame(frame: NetworkTunnelFrame): Uint8Array {
  const flags = frame.flags ?? 0;

  switch (frame.type) {
    case "open":
      return baselineEncodeOpenFrame(frame, flags);

    case "opened": {
      baselineAssertPositiveStreamId(frame.streamId);
      baselineAssertUint32(frame.initialWindowBytes, "invalid_payload", "initialWindowBytes");
      const out = new Uint8Array(NETWORK_TUNNEL_HEADER_BYTES + 4);
      const view = baselineWriteHeader(
        out,
        NetworkTunnelFrameType.Opened,
        flags,
        frame.streamId,
        4,
      );
      view.setUint32(NETWORK_TUNNEL_HEADER_BYTES, frame.initialWindowBytes, false);
      return out;
    }

    case "data": {
      baselineAssertPositiveStreamId(frame.streamId);
      if (frame.data.byteLength > NETWORK_TUNNEL_MAX_DATA_PAYLOAD_BYTES) {
        throw new NetworkTunnelCodecError(
          "payload_too_large",
          `Data payload ${frame.data.byteLength} exceeds max ${NETWORK_TUNNEL_MAX_DATA_PAYLOAD_BYTES}`,
        );
      }
      const out = new Uint8Array(NETWORK_TUNNEL_HEADER_BYTES + frame.data.byteLength);
      baselineWriteHeader(
        out,
        NetworkTunnelFrameType.Data,
        flags,
        frame.streamId,
        frame.data.byteLength,
      );
      out.set(frame.data, NETWORK_TUNNEL_HEADER_BYTES);
      return out;
    }

    case "window_update": {
      baselineAssertUint32(frame.streamId, "invalid_stream_id", "streamId");
      baselineAssertUint32(frame.creditBytes, "invalid_payload", "creditBytes");
      if (frame.creditBytes === 0) {
        throw new NetworkTunnelCodecError(
          "invalid_payload",
          "WindowUpdate creditBytes must be > 0",
        );
      }
      const out = new Uint8Array(NETWORK_TUNNEL_HEADER_BYTES + 4);
      const view = baselineWriteHeader(
        out,
        NetworkTunnelFrameType.WindowUpdate,
        flags,
        frame.streamId,
        4,
      );
      view.setUint32(NETWORK_TUNNEL_HEADER_BYTES, frame.creditBytes, false);
      return out;
    }

    case "half_close": {
      baselineAssertPositiveStreamId(frame.streamId);
      const out = new Uint8Array(NETWORK_TUNNEL_HEADER_BYTES);
      baselineWriteHeader(out, NetworkTunnelFrameType.HalfClose, flags, frame.streamId, 0);
      return out;
    }

    case "close":
      return baselineEncodeCloseFrame(frame, flags);

    case "ping":
    case "pong":
      return baselineEncodePingPongFrame(frame, flags);
  }
}

interface BaselineDecodedHeader {
  frameType: number;
  flags: number;
  streamId: number;
  payloadLength: number;
  view: DataView;
  payload: Uint8Array;
}

function baselineParseHeader(bytes: Uint8Array): BaselineDecodedHeader {
  if (bytes.byteLength < NETWORK_TUNNEL_HEADER_BYTES) {
    throw new NetworkTunnelCodecError(
      "truncated_header",
      `Expected at least ${NETWORK_TUNNEL_HEADER_BYTES} bytes, got ${bytes.byteLength}`,
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint8(0);
  if (version !== NETWORK_TUNNEL_PROTOCOL_VERSION) {
    throw new NetworkTunnelCodecError(
      "unsupported_version",
      `Unsupported network tunnel protocol version: ${version}`,
    );
  }

  const frameType = view.getUint8(1);
  const flags = view.getUint16(2, false);
  const streamId = view.getUint32(4, false);
  const payloadLength = view.getUint32(8, false);
  const reserved = view.getUint32(12, false);

  if (reserved !== 0) {
    throw new NetworkTunnelCodecError("invalid_reserved", "Reserved header bits must be 0");
  }

  const actualPayloadLength = bytes.byteLength - NETWORK_TUNNEL_HEADER_BYTES;
  if (payloadLength !== actualPayloadLength) {
    throw new NetworkTunnelCodecError(
      "length_mismatch",
      `Header payloadLength ${payloadLength} does not match buffer payload length ${actualPayloadLength}`,
    );
  }

  return {
    frameType,
    flags,
    streamId,
    payloadLength,
    view,
    payload: bytes.subarray(NETWORK_TUNNEL_HEADER_BYTES),
  };
}

function baselineDecodeNetworkTunnelFrame(bytes: Uint8Array): DecodedNetworkTunnelFrame {
  const header = baselineParseHeader(bytes);

  switch (header.frameType) {
    case NetworkTunnelFrameType.Open: {
      if (header.streamId === 0) {
        throw new NetworkTunnelCodecError("invalid_stream_id", "Open requires streamId >= 1");
      }
      if (header.payloadLength < 4) {
        throw new NetworkTunnelCodecError("invalid_payload", "Open payload too short");
      }
      const port = header.view.getUint16(NETWORK_TUNNEL_HEADER_BYTES, false);
      const hostLength = header.view.getUint16(NETWORK_TUNNEL_HEADER_BYTES + 2, false);
      if (port < 1) {
        throw new NetworkTunnelCodecError("invalid_payload", `Invalid Open port: ${port}`);
      }
      if (hostLength === 0 || hostLength > MAX_HOST_BYTES) {
        throw new NetworkTunnelCodecError(
          "invalid_payload",
          `Invalid Open host length: ${hostLength}`,
        );
      }
      if (header.payloadLength !== 4 + hostLength) {
        throw new NetworkTunnelCodecError(
          "invalid_payload",
          `Open payload length ${header.payloadLength} does not match host length ${hostLength}`,
        );
      }
      const host = baselineDecodeUtf8Strict(
        header.payload.subarray(4, 4 + hostLength),
        "Open host",
      );
      return { type: "open", streamId: header.streamId, host, port, flags: header.flags };
    }
    case NetworkTunnelFrameType.Opened: {
      if (header.streamId === 0) {
        throw new NetworkTunnelCodecError("invalid_stream_id", "Opened requires streamId >= 1");
      }
      if (header.payloadLength !== 4) {
        throw new NetworkTunnelCodecError("invalid_payload", "Opened payload must be 4 bytes");
      }
      const initialWindowBytes = header.view.getUint32(NETWORK_TUNNEL_HEADER_BYTES, false);
      return {
        type: "opened",
        streamId: header.streamId,
        initialWindowBytes,
        flags: header.flags,
      };
    }
    case NetworkTunnelFrameType.Data: {
      if (header.streamId === 0) {
        throw new NetworkTunnelCodecError("invalid_stream_id", "Data requires streamId >= 1");
      }
      if (header.payloadLength > NETWORK_TUNNEL_MAX_DATA_PAYLOAD_BYTES) {
        throw new NetworkTunnelCodecError(
          "payload_too_large",
          `Data payload ${header.payloadLength} exceeds max ${NETWORK_TUNNEL_MAX_DATA_PAYLOAD_BYTES}`,
        );
      }
      return {
        type: "data",
        streamId: header.streamId,
        data: header.payload.slice(),
        flags: header.flags,
      };
    }
    case NetworkTunnelFrameType.WindowUpdate: {
      if (header.payloadLength !== 4) {
        throw new NetworkTunnelCodecError(
          "invalid_payload",
          "WindowUpdate payload must be 4 bytes",
        );
      }
      const creditBytes = header.view.getUint32(NETWORK_TUNNEL_HEADER_BYTES, false);
      if (creditBytes === 0) {
        throw new NetworkTunnelCodecError(
          "invalid_payload",
          "WindowUpdate creditBytes must be > 0",
        );
      }
      return {
        type: "window_update",
        streamId: header.streamId,
        creditBytes,
        flags: header.flags,
      };
    }
    case NetworkTunnelFrameType.HalfClose: {
      if (header.streamId === 0) {
        throw new NetworkTunnelCodecError("invalid_stream_id", "HalfClose requires streamId >= 1");
      }
      if (header.payloadLength !== 0) {
        throw new NetworkTunnelCodecError("invalid_payload", "HalfClose payload must be empty");
      }
      return { type: "half_close", streamId: header.streamId, flags: header.flags };
    }
    case NetworkTunnelFrameType.Close: {
      if (header.streamId === 0) {
        throw new NetworkTunnelCodecError("invalid_stream_id", "Close requires streamId >= 1");
      }
      if (header.payloadLength < 2) {
        throw new NetworkTunnelCodecError("invalid_payload", "Close payload too short");
      }
      if (header.payloadLength - 2 > MAX_CLOSE_MESSAGE_BYTES) {
        throw new NetworkTunnelCodecError(
          "payload_too_large",
          `Close message exceeds max ${MAX_CLOSE_MESSAGE_BYTES} bytes`,
        );
      }
      const reason = header.view.getUint16(NETWORK_TUNNEL_HEADER_BYTES, false);
      if (!baselineIsValidCloseReason(reason)) {
        throw new NetworkTunnelCodecError("invalid_payload", `Unknown close reason: ${reason}`);
      }
      if (header.payloadLength === 2) {
        return { type: "close", streamId: header.streamId, reason, flags: header.flags };
      }
      const message = baselineDecodeUtf8Strict(header.payload.subarray(2), "Close message");
      return { type: "close", streamId: header.streamId, reason, message, flags: header.flags };
    }
    case NetworkTunnelFrameType.Ping:
    case NetworkTunnelFrameType.Pong: {
      const type = header.frameType === NetworkTunnelFrameType.Ping ? "ping" : "pong";
      if (header.streamId !== 0) {
        throw new NetworkTunnelCodecError("invalid_stream_id", `${type} requires streamId === 0`);
      }
      if (header.payloadLength > MAX_PING_PAYLOAD_BYTES) {
        throw new NetworkTunnelCodecError(
          "payload_too_large",
          `${type} payload exceeds max ${MAX_PING_PAYLOAD_BYTES} bytes`,
        );
      }
      return { type, payload: header.payload.slice(), flags: header.flags };
    }
    default:
      throw new NetworkTunnelCodecError(
        "unknown_frame_type",
        `Unknown network tunnel frame type: ${header.frameType}`,
      );
  }
}

// ---------------------------------------------------------------------------
// Fixtures & equivalence assertions
// ---------------------------------------------------------------------------

function makePayload(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) {
    bytes[i] = (i * 31 + 17) & 0xff;
  }
  return bytes;
}

const controlFrames: NetworkTunnelFrame[] = [
  { type: "ping" },
  { type: "pong" },
  { type: "close", streamId: 42, reason: NetworkTunnelCloseReason.Normal },
];

const data256Frame: NetworkTunnelFrame = {
  type: "data",
  streamId: 7,
  data: makePayload(256),
};

const data16kFrame: NetworkTunnelFrame = {
  type: "data",
  streamId: 7,
  data: makePayload(16 * 1024),
};

const equivalenceFrames: NetworkTunnelFrame[] = [
  ...controlFrames,
  { type: "ping", payload: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), flags: 0x00ff },
  { type: "pong", payload: new Uint8Array([8, 7, 6, 5, 4, 3, 2, 1]), flags: 0x8001 },
  {
    type: "close",
    streamId: 0xabcdef01,
    reason: NetworkTunnelCloseReason.PolicyDenied,
    message: "blocked endpoint",
    flags: 0xffff,
  },
  { type: "close", streamId: 12, reason: NetworkTunnelCloseReason.Reset, message: "" },
  { type: "open", streamId: 1, host: "service.localhost", port: 5173, flags: 3 },
  { type: "opened", streamId: 0xffffffff, initialWindowBytes: 0x80000001, flags: 0xffff },
  { type: "window_update", streamId: 0x80000000, creditBytes: 0xffffffff },
  { type: "half_close", streamId: 99 },
  { type: "data", streamId: 11, data: new Uint8Array(0) },
  data256Frame,
  data16kFrame,
];

function verifyEquivalence(): void {
  for (const frame of equivalenceFrames) {
    const baseWire = baselineEncodeNetworkTunnelFrame(frame);
    const optWire = encodeNetworkTunnelFrame(frame);
    assert.deepEqual(optWire, baseWire, `Encoded wire mismatch for ${frame.type}`);

    const baseDecoded = baselineDecodeNetworkTunnelFrame(baseWire);
    const optDecoded = decodeNetworkTunnelFrame(optWire);
    assert.deepEqual(optDecoded, baseDecoded, `Decoded frame mismatch for ${frame.type}`);

    // Also verify non-zero byteOffset subarray decoding equivalence
    const padded = new Uint8Array(optWire.byteLength + 11);
    padded.set(optWire, 5);
    const slice = padded.subarray(5, 5 + optWire.byteLength);
    assert.deepEqual(
      decodeNetworkTunnelFrame(slice),
      baselineDecodeNetworkTunnelFrame(slice),
      `Subarray decoded mismatch for ${frame.type}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Benchmark harness
// ---------------------------------------------------------------------------

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function bench(fn: () => number, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i += 1) fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  return median(times);
}

const OPS = 100_000;
const encodedControlFrames = controlFrames.map((f) => encodeNetworkTunnelFrame(f));
const encodedData256 = encodeNetworkTunnelFrame(data256Frame);
const encodedData16k = encodeNetworkTunnelFrame(data16kFrame);

interface BenchCase {
  name: string;
  warmup: number;
  runs: number;
  baseline: () => number;
  optimized: () => number;
}

const cases: BenchCase[] = [
  {
    name: "control (ping/pong/close) encode (100k)",
    warmup: 2,
    runs: 7,
    baseline: () => {
      let acc = 0;
      for (let i = 0; i < OPS; i += 1) {
        acc += baselineEncodeNetworkTunnelFrame(controlFrames[i % 3]!).byteLength;
      }
      return acc;
    },
    optimized: () => {
      let acc = 0;
      for (let i = 0; i < OPS; i += 1) {
        acc += encodeNetworkTunnelFrame(controlFrames[i % 3]!).byteLength;
      }
      return acc;
    },
  },
  {
    name: "control (ping/pong/close) decode (100k)",
    warmup: 2,
    runs: 7,
    baseline: () => {
      let acc = 0;
      for (let i = 0; i < OPS; i += 1) {
        const dec = baselineDecodeNetworkTunnelFrame(encodedControlFrames[i % 3]!);
        acc += dec.flags + (dec.type === "close" ? dec.streamId : dec.payload.byteLength);
      }
      return acc;
    },
    optimized: () => {
      let acc = 0;
      for (let i = 0; i < OPS; i += 1) {
        const dec = decodeNetworkTunnelFrame(encodedControlFrames[i % 3]!);
        acc += dec.flags + (dec.type === "close" ? dec.streamId : dec.payload.byteLength);
      }
      return acc;
    },
  },
  {
    name: "data 256 B encode+decode (100k)",
    warmup: 2,
    runs: 7,
    baseline: () => {
      let acc = 0;
      for (let i = 0; i < OPS; i += 1) {
        const wire = baselineEncodeNetworkTunnelFrame(data256Frame);
        const dec = baselineDecodeNetworkTunnelFrame(wire);
        if (dec.type === "data") acc += dec.data.byteLength;
      }
      return acc;
    },
    optimized: () => {
      let acc = 0;
      for (let i = 0; i < OPS; i += 1) {
        const wire = encodeNetworkTunnelFrame(data256Frame);
        const dec = decodeNetworkTunnelFrame(wire);
        if (dec.type === "data") acc += dec.data.byteLength;
      }
      return acc;
    },
  },
  {
    name: "data 256 B decode only (100k)",
    warmup: 2,
    runs: 7,
    baseline: () => {
      let acc = 0;
      for (let i = 0; i < OPS; i += 1) {
        const dec = baselineDecodeNetworkTunnelFrame(encodedData256);
        if (dec.type === "data") acc += dec.data.byteLength;
      }
      return acc;
    },
    optimized: () => {
      let acc = 0;
      for (let i = 0; i < OPS; i += 1) {
        const dec = decodeNetworkTunnelFrame(encodedData256);
        if (dec.type === "data") acc += dec.data.byteLength;
      }
      return acc;
    },
  },
  {
    name: "data 16 KB encode+decode (100k)",
    warmup: 1,
    runs: 5,
    baseline: () => {
      let acc = 0;
      for (let i = 0; i < OPS; i += 1) {
        const wire = baselineEncodeNetworkTunnelFrame(data16kFrame);
        const dec = baselineDecodeNetworkTunnelFrame(wire);
        if (dec.type === "data") acc += dec.data.byteLength;
      }
      return acc;
    },
    optimized: () => {
      let acc = 0;
      for (let i = 0; i < OPS; i += 1) {
        const wire = encodeNetworkTunnelFrame(data16kFrame);
        const dec = decodeNetworkTunnelFrame(wire);
        if (dec.type === "data") acc += dec.data.byteLength;
      }
      return acc;
    },
  },
  {
    name: "data 16 KB decode only (100k)",
    warmup: 1,
    runs: 5,
    baseline: () => {
      let acc = 0;
      for (let i = 0; i < OPS; i += 1) {
        const dec = baselineDecodeNetworkTunnelFrame(encodedData16k);
        if (dec.type === "data") acc += dec.data.byteLength;
      }
      return acc;
    },
    optimized: () => {
      let acc = 0;
      for (let i = 0; i < OPS; i += 1) {
        const dec = decodeNetworkTunnelFrame(encodedData16k);
        if (dec.type === "data") acc += dec.data.byteLength;
      }
      return acc;
    },
  },
];

function main(): void {
  verifyEquivalence();
  console.log("Protocol Network Tunnel Codec Benchmark (median ms)");
  console.log("=".repeat(92));
  for (const c of cases) {
    assert.deepEqual(c.optimized(), c.baseline(), `Batch result mismatch for ${c.name}`);
    const baseMs = bench(c.baseline, c.warmup, c.runs);
    const optMs = bench(c.optimized, c.warmup, c.runs);
    const speedup = baseMs / optMs;
    console.log(
      `${c.name.padEnd(44)} | baseline ${baseMs.toFixed(2).padStart(8)} ms | optimized ${optMs.toFixed(2).padStart(8)} ms | ${speedup.toFixed(2)}x`,
    );
  }
}

main();
