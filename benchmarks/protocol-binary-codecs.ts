import assert from "node:assert/strict";
import {
  decodeBinaryFrame,
  type BinaryFrame,
} from "../paseo/packages/protocol/src/binary-frames/demux.ts";
import { decodeDiffFrame, DiffOpcode } from "../paseo/packages/protocol/src/binary-frames/diff.ts";
import {
  decodeHostRouteFrame,
  encodeHostRouteFrame,
  HOST_ROUTE_OPCODE,
  MAX_HOST_ROUTE_ID_BYTES,
  MAX_ROUTED_PAYLOAD_BYTES,
  type HostRouteFrame,
} from "../paseo/packages/protocol/src/binary-frames/host-route.ts";
import {
  decodeFileTransferFrame,
  encodeFileTransferFrame,
  FileTransferOpcode,
  type FileBeginMetadata,
  type FileTransferFrame,
} from "../paseo/packages/protocol/src/binary-frames/file-transfer-wire.ts";
import {
  assertPluginWireValue,
  decodePluginFrame,
  encodePluginEventFrame,
  encodePluginInputFrame,
  encodePluginOutputFrame,
  isPluginFrameOpcode,
  MAX_PLUGIN_PAYLOAD_BYTES,
  PluginFrameOpcode,
  type PluginFrame,
} from "../paseo/packages/protocol/src/binary-frames/plugin.ts";
import {
  decodeTerminalResizePayload,
  decodeTerminalStreamFrame,
  encodeTerminalResizePayload,
  encodeTerminalStreamFrame,
  TerminalStreamOpcode,
  TerminalStreamResizeSchema,
  type TerminalStreamFrame,
} from "../paseo/packages/protocol/src/binary-frames/terminal.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementations
// ---------------------------------------------------------------------------

function baselineAsUint8Array(data: unknown): Uint8Array | null {
  if (typeof data === "string") {
    return new TextEncoder().encode(data);
  }
  if (data instanceof Uint8Array) {
    return data;
  }
  if (typeof ArrayBuffer !== "undefined" && data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return null;
}

function baselineEncodeHostRouteFrame(routeId: string, payload: Uint8Array): Uint8Array {
  const id = new TextEncoder().encode(routeId);
  if (!id.length || id.length > MAX_HOST_ROUTE_ID_BYTES) throw new Error("Invalid host route ID");
  if (payload.byteLength > MAX_ROUTED_PAYLOAD_BYTES) throw new Error("Host frame is too large");
  const frame = new Uint8Array(3 + id.length + payload.byteLength);
  frame[0] = HOST_ROUTE_OPCODE;
  new DataView(frame.buffer).setUint16(1, id.length);
  frame.set(id, 3);
  frame.set(payload, 3 + id.length);
  return frame;
}

function baselineDecodeHostRouteFrame(bytes: Uint8Array): HostRouteFrame | null {
  if (bytes[0] !== HOST_ROUTE_OPCODE || bytes.length < 3) return null;
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(1);
  if (!length || length > MAX_HOST_ROUTE_ID_BYTES || bytes.length < 3 + length) return null;
  if (bytes.length - 3 - length > MAX_ROUTED_PAYLOAD_BYTES) return null;
  try {
    const routeId = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(3, 3 + length));
    return { routeId, payload: bytes.subarray(3 + length) };
  } catch {
    return null;
  }
}

function baselineParseFileBeginMetadata(input: unknown): FileBeginMetadata | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  if (typeof record.mime !== "string" || record.mime.length === 0) return null;
  if (typeof record.size !== "number" || !Number.isInteger(record.size) || record.size < 0) {
    return null;
  }
  if (record.encoding !== "utf-8" && record.encoding !== "binary") return null;
  if (typeof record.modifiedAt !== "string") return null;
  if (record.revision !== undefined && typeof record.revision !== "string") return null;
  if (record.fileName !== undefined && typeof record.fileName !== "string") return null;
  return {
    mime: record.mime,
    size: record.size,
    encoding: record.encoding,
    modifiedAt: record.modifiedAt,
    ...(record.revision !== undefined ? { revision: record.revision } : {}),
    ...(record.fileName !== undefined ? { fileName: record.fileName } : {}),
  };
}

function baselineEncodeFileTransferFrame(
  input: Parameters<typeof encodeFileTransferFrame>[0],
): Uint8Array {
  const requestId = new TextEncoder().encode(input.requestId);
  if (requestId.byteLength === 0) throw new RangeError("File transfer requestId is required");
  if (requestId.byteLength > 0xff) throw new RangeError("File transfer requestId is too long");

  if (input.opcode === FileTransferOpcode.FileBegin) {
    const metadata = new TextEncoder().encode(JSON.stringify(input.metadata));
    if (metadata.byteLength > 0xffff) throw new RangeError("FileBegin metadata is too long");
    const bytes = new Uint8Array(4 + requestId.byteLength + metadata.byteLength);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    bytes[0] = input.opcode;
    bytes[1] = requestId.byteLength;
    bytes.set(requestId, 2);
    view.setUint16(2 + requestId.byteLength, metadata.byteLength);
    bytes.set(metadata, 4 + requestId.byteLength);
    return bytes;
  }

  const payload =
    input.opcode === FileTransferOpcode.FileChunk
      ? (baselineAsUint8Array(input.payload ?? new Uint8Array()) ?? new Uint8Array())
      : new Uint8Array();
  const bytes = new Uint8Array(2 + requestId.byteLength + payload.byteLength);
  bytes[0] = input.opcode;
  bytes[1] = requestId.byteLength;
  bytes.set(requestId, 2);
  bytes.set(payload, 2 + requestId.byteLength);
  return bytes;
}

function baselineDecodeFileTransferFrame(bytes: Uint8Array): FileTransferFrame | null {
  if (bytes.byteLength < 2) return null;
  const opcode = bytes[0];
  if (
    opcode !== FileTransferOpcode.FileBegin &&
    opcode !== FileTransferOpcode.FileChunk &&
    opcode !== FileTransferOpcode.FileEnd
  ) {
    return null;
  }
  const requestIdLength = bytes[1]!;
  if (requestIdLength === 0 || requestIdLength > bytes.byteLength - 2) return null;

  const requestId = new TextDecoder().decode(bytes.subarray(2, 2 + requestIdLength));
  const body = bytes.subarray(2 + requestIdLength);

  if (opcode === FileTransferOpcode.FileBegin) {
    if (body.byteLength < 2) return null;
    const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
    const metadataLength = view.getUint16(0);
    if (metadataLength !== body.byteLength - 2) return null;
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(new TextDecoder().decode(body.subarray(2)));
    } catch {
      parsed = null;
    }
    const metadata = baselineParseFileBeginMetadata(parsed);
    return metadata ? { opcode, requestId, metadata, payload: new Uint8Array() } : null;
  }

  if (opcode === FileTransferOpcode.FileChunk) {
    return { opcode, requestId, payload: body };
  }

  if (body.byteLength !== 0) return null;
  return { opcode, requestId, payload: new Uint8Array() };
}

function baselineEncodePluginFrame(
  opcode: PluginFrameOpcode,
  id: string,
  prefix: Uint8Array,
  payload: Uint8Array,
): Uint8Array {
  const idBytes = new TextEncoder().encode(id);
  if (idBytes.byteLength === 0) throw new RangeError("Plugin frame ID is required");
  if (idBytes.byteLength > 0xff) throw new RangeError("Plugin frame ID is too long");
  const headerLength = 2 + idBytes.byteLength + prefix.byteLength;
  const frame = new Uint8Array(headerLength + payload.byteLength);
  frame[0] = opcode;
  frame[1] = idBytes.byteLength;
  frame.set(idBytes, 2);
  frame.set(prefix, 2 + idBytes.byteLength);
  frame.set(payload, headerLength);
  return frame;
}

function baselineEncodePluginEventFrame(subscriptionId: string, payload: Uint8Array): Uint8Array {
  return baselineEncodePluginFrame(
    PluginFrameOpcode.Event,
    subscriptionId,
    new Uint8Array(0),
    payload,
  );
}

function baselineEncodePluginOutputFrame(requestId: string, payload: Uint8Array): Uint8Array {
  return baselineEncodePluginFrame(PluginFrameOpcode.Output, requestId, new Uint8Array(0), payload);
}

function baselineEncodePluginInputFrame(input: {
  requestId: string;
  pluginId: string;
  method: string;
  payload: Uint8Array;
}): Uint8Array {
  const header = new TextEncoder().encode(
    JSON.stringify({ pluginId: input.pluginId, method: input.method }),
  );
  if (header.byteLength > 0xffff) throw new RangeError("Plugin input header is too long");
  const prefix = new Uint8Array(2 + header.byteLength);
  new DataView(prefix.buffer).setUint16(0, header.byteLength);
  prefix.set(header, 2);
  return baselineEncodePluginFrame(PluginFrameOpcode.Input, input.requestId, prefix, input.payload);
}

function baselineDecodePluginFrame(bytes: Uint8Array): PluginFrame | null {
  const opcode = bytes[0];
  if (bytes.byteLength < 2 || !isPluginFrameOpcode(opcode)) return null;
  const idLength = bytes[1]!;
  if (idLength === 0 || idLength > bytes.byteLength - 2) return null;
  const id = new TextDecoder().decode(bytes.subarray(2, 2 + idLength));
  const body = bytes.subarray(2 + idLength);
  if (opcode === PluginFrameOpcode.Event) return { opcode, subscriptionId: id, payload: body };
  if (opcode === PluginFrameOpcode.Output) return { opcode, requestId: id, payload: body };
  if (body.byteLength < 2) return null;
  const headerLength = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint16(0);
  if (headerLength > body.byteLength - 2) return null;
  let header: { pluginId: string; method: string } | null = null;
  try {
    const parsed: unknown = JSON.parse(
      new TextDecoder().decode(body.subarray(2, 2 + headerLength)),
    );
    if (typeof parsed === "object" && parsed !== null) {
      const pluginId = Reflect.get(parsed, "pluginId");
      const method = Reflect.get(parsed, "method");
      if (typeof pluginId === "string" && typeof method === "string" && pluginId && method) {
        header = { pluginId, method };
      }
    }
  } catch {
    header = null;
  }
  if (!header) return null;
  return { opcode, requestId: id, ...header, payload: body.subarray(2 + headerLength) };
}

function baselineFindNestedBytes(value: unknown, path: string): string | null {
  if (value instanceof Uint8Array) return path;
  if (typeof value !== "object" || value === null) return null;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = baselineFindNestedBytes(value[index], `${path}[${index}]`);
      if (found) return found;
    }
    return null;
  }
  for (const [key, entry] of Object.entries(value)) {
    const found = baselineFindNestedBytes(entry, `${path}.${key}`);
    if (found) return found;
  }
  return null;
}

function baselineAssertPluginWireValue(value: unknown, label: string): void {
  if (value instanceof Uint8Array) {
    if (value.byteLength > MAX_PLUGIN_PAYLOAD_BYTES) {
      throw new RangeError(
        `${label} is ${value.byteLength} bytes; one value carries at most ${MAX_PLUGIN_PAYLOAD_BYTES} bytes`,
      );
    }
    return;
  }
  const nested = baselineFindNestedBytes(value, label);
  if (nested) {
    throw new TypeError(
      `${nested} is a Uint8Array. Bytes cross the wire only as the whole value: send the Uint8Array itself, or encode it into the value.`,
    );
  }
}

function baselineEncodeTerminalStreamFrame(input: {
  opcode: TerminalStreamOpcode;
  slot: number;
  payload?: Uint8Array | ArrayBuffer | string;
}): Uint8Array {
  const payload = baselineAsUint8Array(input.payload ?? new Uint8Array(0)) ?? new Uint8Array(0);
  const bytes = new Uint8Array(2 + payload.byteLength);
  bytes[0] = input.opcode;
  bytes[1] = input.slot & 0xff;
  bytes.set(payload, 2);
  return bytes;
}

function baselineDecodeTerminalStreamFrame(bytes: Uint8Array): TerminalStreamFrame | null {
  if (bytes.byteLength < 2) return null;
  const opcode = bytes[0];
  if (
    opcode !== TerminalStreamOpcode.Output &&
    opcode !== TerminalStreamOpcode.Input &&
    opcode !== TerminalStreamOpcode.Resize &&
    opcode !== TerminalStreamOpcode.Snapshot &&
    opcode !== TerminalStreamOpcode.ReplayBegin &&
    opcode !== TerminalStreamOpcode.ReplayData &&
    opcode !== TerminalStreamOpcode.ReplayEnd &&
    opcode !== TerminalStreamOpcode.Restore
  ) {
    return null;
  }
  return { opcode, slot: bytes[1]!, payload: bytes.subarray(2) };
}

function baselineEncodeTerminalResizePayload(
  input: Parameters<typeof encodeTerminalResizePayload>[0],
): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(input));
}

function baselineDecodeTerminalResizePayload(bytes: Uint8Array) {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    const result = TerminalStreamResizeSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

function baselineDecodeBinaryFrame(bytes: Uint8Array): BinaryFrame | null {
  if (Object.values(DiffOpcode).some((opcode) => opcode === bytes[0])) {
    return { kind: "diff", frame: decodeDiffFrame(bytes) };
  }
  switch (bytes[0]) {
    case HOST_ROUTE_OPCODE: {
      const frame = baselineDecodeHostRouteFrame(bytes);
      return frame ? { kind: "host_route", frame } : null;
    }
    case TerminalStreamOpcode.Output:
    case TerminalStreamOpcode.Input:
    case TerminalStreamOpcode.Resize:
    case TerminalStreamOpcode.Snapshot:
    case TerminalStreamOpcode.ReplayBegin:
    case TerminalStreamOpcode.ReplayData:
    case TerminalStreamOpcode.ReplayEnd:
    case TerminalStreamOpcode.Restore: {
      const frame = baselineDecodeTerminalStreamFrame(bytes);
      return frame ? { kind: "terminal", frame } : null;
    }
    case FileTransferOpcode.FileBegin:
    case FileTransferOpcode.FileChunk:
    case FileTransferOpcode.FileEnd: {
      const frame = baselineDecodeFileTransferFrame(bytes);
      return frame ? { kind: "file_transfer", frame } : null;
    }
    case PluginFrameOpcode.Event:
    case PluginFrameOpcode.Output:
    case PluginFrameOpcode.Input: {
      const frame = baselineDecodePluginFrame(bytes);
      return frame ? { kind: "plugin", frame } : null;
    }
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Fixtures & harness
// ---------------------------------------------------------------------------

function buildNestedJson500Keys(): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (let group = 0; group < 25; group += 1) {
    const bucket: Record<string, unknown> = {};
    for (let k = 0; k < 20; k += 1) {
      bucket[`field_${group}_${k}`] =
        k % 4 === 0
          ? [group, `val-${k}`, true, null]
          : k % 4 === 1
            ? { id: group * 20 + k, label: `item-${group}-${k}`, active: k % 2 === 0 }
            : k % 4 === 2
              ? `text-payload-${group}-${k}`
              : group * 100 + k;
    }
    root[`group_${group}`] = bucket;
  }
  return root;
}

function bench(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i += 1) {
    fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

const ROUND_TRIPS = 100_000;
const smallPayload = new Uint8Array(64);
for (let i = 0; i < smallPayload.length; i += 1) smallPayload[i] = i & 0xff;

const fileBeginInput = {
  opcode: FileTransferOpcode.FileBegin,
  requestId: "req-upload-42",
  metadata: {
    mime: "application/octet-stream",
    size: 65536,
    encoding: "binary" as const,
    modifiedAt: "2026-05-02T00:00:00.000Z",
    fileName: "archive.tar.gz",
  },
};
const fileChunkInput = {
  opcode: FileTransferOpcode.FileChunk,
  requestId: "req-upload-42",
  payload: smallPayload,
};
const fileEndInput = {
  opcode: FileTransferOpcode.FileEnd,
  requestId: "req-upload-42",
};

const pluginInput = {
  requestId: "req-plugin-9",
  pluginId: "uploads",
  method: "upload.store",
  payload: smallPayload,
};

const resizePayloadObj = { rows: 40, cols: 120, intent: "update" as const };
const nested500 = buildNestedJson500Keys();

const demuxFrames = [
  encodeTerminalStreamFrame({
    opcode: TerminalStreamOpcode.Output,
    slot: 3,
    payload: smallPayload,
  }),
  encodeHostRouteFrame("host-channel-1", smallPayload),
  encodeFileTransferFrame(fileChunkInput),
  encodePluginEventFrame("sub-1", smallPayload),
  encodePluginInputFrame(pluginInput),
];

function verifyEquivalence(): void {
  // 1. Host-route
  const baseHostWire = baselineEncodeHostRouteFrame("host-channel-1", smallPayload);
  const optHostWire = encodeHostRouteFrame("host-channel-1", smallPayload);
  assert.deepEqual(optHostWire, baseHostWire, "host-route wire mismatch");
  assert.deepEqual(
    decodeHostRouteFrame(optHostWire),
    baselineDecodeHostRouteFrame(baseHostWire),
    "host-route decode mismatch",
  );

  // 2. File-transfer (Begin, Chunk, End)
  for (const input of [fileBeginInput, fileChunkInput, fileEndInput] as const) {
    const baseWire = baselineEncodeFileTransferFrame(input);
    const optWire = encodeFileTransferFrame(input);
    assert.deepEqual(optWire, baseWire, `file-transfer wire mismatch for opcode ${input.opcode}`);
    assert.deepEqual(
      decodeFileTransferFrame(optWire),
      baselineDecodeFileTransferFrame(baseWire),
      `file-transfer decode mismatch for opcode ${input.opcode}`,
    );
  }

  // 3. Plugin (Event, Output, Input)
  const baseEv = baselineEncodePluginEventFrame("sub-1", smallPayload);
  const optEv = encodePluginEventFrame("sub-1", smallPayload);
  assert.deepEqual(optEv, baseEv, "plugin event wire mismatch");
  assert.deepEqual(decodePluginFrame(optEv), baselineDecodePluginFrame(baseEv));

  const baseOut = baselineEncodePluginOutputFrame("req-1", smallPayload);
  const optOut = encodePluginOutputFrame("req-1", smallPayload);
  assert.deepEqual(optOut, baseOut, "plugin output wire mismatch");
  assert.deepEqual(decodePluginFrame(optOut), baselineDecodePluginFrame(baseOut));

  const baseIn = baselineEncodePluginInputFrame(pluginInput);
  const optIn = encodePluginInputFrame(pluginInput);
  assert.deepEqual(optIn, baseIn, "plugin input wire mismatch");
  assert.deepEqual(decodePluginFrame(optIn), baselineDecodePluginFrame(baseIn));

  // 4. Terminal stream + resize JSON
  const baseTerm = baselineEncodeTerminalStreamFrame({
    opcode: TerminalStreamOpcode.Output,
    slot: 7,
    payload: smallPayload,
  });
  const optTerm = encodeTerminalStreamFrame({
    opcode: TerminalStreamOpcode.Output,
    slot: 7,
    payload: smallPayload,
  });
  assert.deepEqual(optTerm, baseTerm, "terminal frame wire mismatch");
  assert.deepEqual(decodeTerminalStreamFrame(optTerm), baselineDecodeTerminalStreamFrame(baseTerm));

  const baseResize = baselineEncodeTerminalResizePayload(resizePayloadObj);
  const optResize = encodeTerminalResizePayload(resizePayloadObj);
  assert.deepEqual(optResize, baseResize, "terminal resize wire mismatch");
  assert.deepEqual(
    decodeTerminalResizePayload(optResize),
    baselineDecodeTerminalResizePayload(baseResize),
  );

  // 5. Demux
  for (const frame of demuxFrames) {
    assert.deepEqual(decodeBinaryFrame(frame), baselineDecodeBinaryFrame(frame), "demux mismatch");
  }

  // 6. assertPluginWireValue (valid + error message equivalence)
  baselineAssertPluginWireValue(nested500, "event");
  assertPluginWireValue(nested500, "event");
  const badValue = { a: [{ b: { c: new Uint8Array(1) } }] };
  let baseErr = "";
  let optErr = "";
  try {
    baselineAssertPluginWireValue(badValue, "event");
  } catch (err) {
    baseErr = (err as Error).message;
  }
  try {
    assertPluginWireValue(badValue, "event");
  } catch (err) {
    optErr = (err as Error).message;
  }
  assert.deepEqual(optErr, baseErr, "assertPluginWireValue error mismatch");
}

interface BenchCase {
  name: string;
  baseline: () => number;
  optimized: () => number;
  warmup: number;
  runs: number;
}

const cases: BenchCase[] = [
  {
    name: "demux decodeBinaryFrame (100k mixed)",
    warmup: 2,
    runs: 7,
    baseline: () => {
      let acc = 0;
      for (let i = 0; i < ROUND_TRIPS; i += 1) {
        const res = baselineDecodeBinaryFrame(demuxFrames[i % demuxFrames.length]!);
        if (res) acc += 1;
      }
      return acc;
    },
    optimized: () => {
      let acc = 0;
      for (let i = 0; i < ROUND_TRIPS; i += 1) {
        const res = decodeBinaryFrame(demuxFrames[i % demuxFrames.length]!);
        if (res) acc += 1;
      }
      return acc;
    },
  },
  {
    name: "host-route encode+decode (100k)",
    warmup: 2,
    runs: 7,
    baseline: () => {
      let acc = 0;
      for (let i = 0; i < ROUND_TRIPS; i += 1) {
        const wire = baselineEncodeHostRouteFrame("host-channel-1", smallPayload);
        const dec = baselineDecodeHostRouteFrame(wire);
        if (dec) acc += dec.payload.byteLength;
      }
      return acc;
    },
    optimized: () => {
      let acc = 0;
      for (let i = 0; i < ROUND_TRIPS; i += 1) {
        const wire = encodeHostRouteFrame("host-channel-1", smallPayload);
        const dec = decodeHostRouteFrame(wire);
        if (dec) acc += dec.payload.byteLength;
      }
      return acc;
    },
  },
  {
    name: "file-transfer encode+decode (100k)",
    warmup: 2,
    runs: 7,
    baseline: () => {
      let acc = 0;
      for (let i = 0; i < ROUND_TRIPS; i += 1) {
        const input = i % 3 === 0 ? fileBeginInput : i % 3 === 1 ? fileChunkInput : fileEndInput;
        const wire = baselineEncodeFileTransferFrame(input);
        const dec = baselineDecodeFileTransferFrame(wire);
        if (dec) acc += dec.payload.byteLength;
      }
      return acc;
    },
    optimized: () => {
      let acc = 0;
      for (let i = 0; i < ROUND_TRIPS; i += 1) {
        const input = i % 3 === 0 ? fileBeginInput : i % 3 === 1 ? fileChunkInput : fileEndInput;
        const wire = encodeFileTransferFrame(input);
        const dec = decodeFileTransferFrame(wire);
        if (dec) acc += dec.payload.byteLength;
      }
      return acc;
    },
  },
  {
    name: "plugin encode+decode (100k)",
    warmup: 2,
    runs: 7,
    baseline: () => {
      let acc = 0;
      for (let i = 0; i < ROUND_TRIPS; i += 1) {
        const wire =
          i % 3 === 0
            ? baselineEncodePluginEventFrame("sub-1", smallPayload)
            : i % 3 === 1
              ? baselineEncodePluginOutputFrame("req-1", smallPayload)
              : baselineEncodePluginInputFrame(pluginInput);
        const dec = baselineDecodePluginFrame(wire);
        if (dec) acc += dec.payload.byteLength;
      }
      return acc;
    },
    optimized: () => {
      let acc = 0;
      for (let i = 0; i < ROUND_TRIPS; i += 1) {
        const wire =
          i % 3 === 0
            ? encodePluginEventFrame("sub-1", smallPayload)
            : i % 3 === 1
              ? encodePluginOutputFrame("req-1", smallPayload)
              : encodePluginInputFrame(pluginInput);
        const dec = decodePluginFrame(wire);
        if (dec) acc += dec.payload.byteLength;
      }
      return acc;
    },
  },
  {
    name: "terminal frame+resize (100k)",
    warmup: 2,
    runs: 7,
    baseline: () => {
      let acc = 0;
      for (let i = 0; i < ROUND_TRIPS; i += 1) {
        const wire = baselineEncodeTerminalStreamFrame({
          opcode: TerminalStreamOpcode.Output,
          slot: 7,
          payload: i % 4 === 0 ? "hello-terminal" : smallPayload,
        });
        const dec = baselineDecodeTerminalStreamFrame(wire);
        if (dec) acc += dec.payload.byteLength;
        if (i % 10 === 0) {
          const rWire = baselineEncodeTerminalResizePayload(resizePayloadObj);
          const rDec = baselineDecodeTerminalResizePayload(rWire);
          if (rDec) acc += rDec.cols;
        }
      }
      return acc;
    },
    optimized: () => {
      let acc = 0;
      for (let i = 0; i < ROUND_TRIPS; i += 1) {
        const wire = encodeTerminalStreamFrame({
          opcode: TerminalStreamOpcode.Output,
          slot: 7,
          payload: i % 4 === 0 ? "hello-terminal" : smallPayload,
        });
        const dec = decodeTerminalStreamFrame(wire);
        if (dec) acc += dec.payload.byteLength;
        if (i % 10 === 0) {
          const rWire = encodeTerminalResizePayload(resizePayloadObj);
          const rDec = decodeTerminalResizePayload(rWire);
          if (rDec) acc += rDec.cols;
        }
      }
      return acc;
    },
  },
  {
    name: "assertPluginWireValue (500-key x 5k)",
    warmup: 2,
    runs: 7,
    baseline: () => {
      for (let i = 0; i < 5_000; i += 1) {
        baselineAssertPluginWireValue(nested500, "event");
      }
      return 5_000;
    },
    optimized: () => {
      for (let i = 0; i < 5_000; i += 1) {
        assertPluginWireValue(nested500, "event");
      }
      return 5_000;
    },
  },
];

function main(): void {
  verifyEquivalence();
  console.log("Protocol Binary Codecs Benchmark (median ms)");
  console.log("=".repeat(88));
  for (const c of cases) {
    assert.deepEqual(c.optimized(), c.baseline(), `Batch result mismatch for ${c.name}`);
    const baseMs = bench(c.baseline, c.warmup, c.runs);
    const optMs = bench(c.optimized, c.warmup, c.runs);
    const speedup = baseMs / optMs;
    console.log(
      `${c.name.padEnd(42)} | baseline ${baseMs.toFixed(2).padStart(8)} ms | optimized ${optMs.toFixed(2).padStart(8)} ms | ${speedup.toFixed(2)}x`,
    );
  }
}

main();
