import assert from "node:assert/strict";
import { TerminalOutputCoalescer } from "../paseo/packages/server/src/terminal/terminal-output-coalescer.ts";

const pairs = Number(process.argv[2] ?? 500_000);
assert(Number.isSafeInteger(pairs) && pairs > 0);
const Coalescer = process.argv[3]
  ? ((await import(process.argv[3])).TerminalOutputCoalescer as typeof TerminalOutputCoalescer)
  : TerminalOutputCoalescer;
const chunk = "x".repeat(100);
let now = 0;
let bytes = 0;
let frames = 0;
let delay = 0;
let pending: (() => void) | undefined;
const coalescer = new Coalescer({
  now: () => now,
  timers: {
    setTimeout: ((callback: () => void, wait: number) => {
      pending = callback;
      delay = wait;
      return 1;
    }) as unknown as typeof setTimeout,
    clearTimeout: (() => {
      pending = undefined;
    }) as typeof clearTimeout,
  },
  onFlush(frame) {
    bytes += frame.bytes;
    frames++;
  },
});
let scheduledDelay = 0;
const start = performance.now();
for (let index = 0; index < pairs; index++) {
  now += 5;
  coalescer.handle(chunk);
  now += 4;
  coalescer.handle(chunk);
  assert(pending);
  scheduledDelay += delay;
  now += delay;
  pending();
}
assert.equal(bytes, pairs * 2 * chunk.length);
assert.equal(frames, pairs * 2);
console.log({
  bytes,
  frames,
  averageScheduledDelayMs: scheduledDelay / pairs,
  fixtureElapsedMs: performance.now() - start,
});
