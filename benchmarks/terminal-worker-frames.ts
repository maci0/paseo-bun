import assert from "node:assert/strict";
import {
  encodeFrame,
  FrameDecoder,
} from "../paseo/packages/server/src/terminal/terminal-worker-frames.ts";

const payloadBytes = Number(process.argv[2] ?? 1_000_000);
const frames = Number(process.argv[3] ?? 100);
assert(Number.isSafeInteger(payloadBytes) && payloadBytes > 0 && payloadBytes <= 200_000_000);
assert(Number.isSafeInteger(frames) && frames > 0);
const Decoder = process.argv[4]
  ? ((await import(process.argv[4])).FrameDecoder as typeof FrameDecoder)
  : FrameDecoder;
const payload = Buffer.alloc(payloadBytes, 0x61);
const frame = encodeFrame(payload);
const decoder = new Decoder();
const start = performance.now();
let decodedFrames = 0;
for (let index = 0; index < frames; index++) {
  for (let offset = 0; offset < frame.length; offset += 16_384) {
    for (const message of decoder.push(frame.subarray(offset, offset + 16_384))) {
      assert(Buffer.isBuffer(message));
      assert(message.equals(payload));
      decodedFrames++;
    }
  }
}
assert.equal(decodedFrames, frames);
console.log({ frames, bytes: payloadBytes * frames, elapsedMs: performance.now() - start });
