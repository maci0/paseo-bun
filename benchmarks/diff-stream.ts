import { DiffStream } from "../paseo/packages/client/src/diff/stream.ts";
import type { DiffState } from "../paseo/packages/client/src/diff/index.ts";
import {
  decodeDiffFrame,
  DiffOpcode,
  encodeDiffFrame,
  encodeDiffFrameChunks,
  type DiffBegin,
  type DiffEnd,
} from "../paseo/packages/protocol/src/binary-frames/diff.ts";
import { ChunkedTransport } from "../paseo/packages/protocol/src/chunked-transport.ts";
import { MAX_HOST_CHANNEL_FRAME_BYTES } from "../paseo/packages/protocol/src/binary-frames/host-route.ts";

const count = Number(process.argv[2] ?? 50_000);
const codec = process.argv.includes("--codec");
const wire = process.argv.includes("--wire");
if (!Number.isSafeInteger(count) || count < 1) throw new Error("Expected a positive entry count");
const entries: DiffBegin["entries"] = Array.from({ length: count }, (_, index) => ({
  path: `checkout/src/file-${index}.ts`,
  oldPath: null,
  change: "added",
  content: "text",
  additions: 1,
  deletions: 0,
  body: true,
}));
const begin: DiffBegin = {
  opcode: DiffOpcode.Begin,
  slot: 0,
  revision: 1,
  baseRevision: 0,
  baseSha: "",
  headSha: "head",
  mergeBaseSha: "",
  entries,
};
const end: DiffEnd | null = codec
  ? null
  : {
      opcode: DiffOpcode.End,
      slot: 0,
      revision: 1,
      diffTooLarge: true,
      omitted: entries.map(({ path }) => path),
      error: null,
    };
const used = process.cpuUsage();
const started = performance.now();
let encodedBytes: number | undefined;
let largestFrameBytes: number | undefined;
if (!end) {
  const encoded = encodeDiffFrame(begin);
  encodedBytes = encoded.byteLength;
  const decoded = decodeDiffFrame(encoded);
  if (
    decoded.opcode !== DiffOpcode.Begin ||
    decoded.entries.length !== count ||
    decoded.entries.at(-1)?.path !== entries.at(-1)?.path
  ) {
    throw new Error("Incomplete encoded change manifest");
  }
} else {
  let committed = false;
  const stream = new DiffStream((state: DiffState) => {
    if (state.phase !== "ready") return;
    if (
      state.files.length !== count ||
      state.files.at(-1)?.path !== entries.at(-1)?.path ||
      state.files.at(-1)?.status !== "too_large"
    ) {
      throw new Error("Incomplete assembled change manifest");
    }
    committed = true;
  });
  if (wire) {
    encodedBytes = 0;
    largestFrameBytes = 0;
    const transport = new ChunkedTransport({
      frameBytes: MAX_HOST_CHANNEL_FRAME_BYTES,
      send(frame) {
        if (typeof frame === "string") throw new Error("Expected a binary diff frame");
        stream.receive(decodeDiffFrame(frame));
      },
      deliver() {},
    });
    for (const frame of [begin, end]) {
      for (const bytes of encodeDiffFrameChunks(frame)) {
        if (bytes.length > MAX_HOST_CHANNEL_FRAME_BYTES) throw new Error("Oversized frame");
        largestFrameBytes = Math.max(largestFrameBytes, bytes.length);
        encodedBytes += bytes.length;
        await transport.send(bytes);
      }
    }
  } else {
    stream.receive(begin);
    stream.receive(end);
  }
  if (!committed) throw new Error("Expected a ready diff");
}
const consumed = process.cpuUsage(used);
console.log(
  JSON.stringify({
    count,
    wallMs: performance.now() - started,
    processCpuMs: (consumed.user + consumed.system) / 1000,
    peakRssKiB: process.resourceUsage().maxRSS,
    encodedBytes,
    largestFrameBytes,
  }),
);
