import assert from "node:assert/strict";
import {
  ForegroundTurnStream,
  type ForegroundTurnWaiter,
} from "../paseo/packages/server/src/server/agent/agent-run-state.ts";
import type { AgentStreamEvent } from "../paseo/packages/server/src/server/agent/agent-sdk-types.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation of ForegroundTurnStream
// ---------------------------------------------------------------------------

class BaselineForegroundTurnStream {
  private readonly queue: AgentStreamEvent[] = [];
  private queueResolve: (() => void) | null = null;

  readonly waiter: ForegroundTurnWaiter;

  constructor(turnId: string) {
    let resolveSettled!: () => void;
    const settledPromise = new Promise<void>((resolvePromise) => {
      resolveSettled = resolvePromise;
    });

    this.waiter = {
      turnId,
      settled: false,
      settledPromise,
      resolveSettled,
      callback: (event) => {
        this.queue.push(event);
        this.wake();
      },
    };
  }

  async *events(
    isTerminalEvent: (event: AgentStreamEvent) => boolean,
  ): AsyncGenerator<AgentStreamEvent> {
    let done = false;
    while (!done) {
      while (this.queue.length > 0) {
        const event = this.queue.shift()!;
        yield event;
        if (isTerminalEvent(event)) {
          done = true;
          break;
        }
      }

      if (!done && this.queue.length === 0) {
        if (this.waiter.settled) {
          break;
        }
        await new Promise<void>((resolvePromise) => {
          this.queueResolve = resolvePromise;
        });
      }
    }
  }

  private wake(): void {
    if (!this.queueResolve) {
      return;
    }

    this.queueResolve();
    this.queueResolve = null;
  }
}

// ---------------------------------------------------------------------------
// Dataset & benchmark harness
// ---------------------------------------------------------------------------

function buildEvents(count: number, turnId: string): AgentStreamEvent[] {
  const events: AgentStreamEvent[] = [];
  for (let i = 0; i < count; i++) {
    events.push({
      type: "options_changed",
      provider: "codex",
      patch: { seq: i },
    });
  }
  events.push({
    type: "turn_completed",
    provider: "codex",
    turnId,
  });
  return events;
}

function isTerminal(event: AgentStreamEvent): boolean {
  return event.type === "turn_completed" || event.type === "turn_failed";
}

async function runBurstDrain(
  StreamCtor: typeof BaselineForegroundTurnStream | typeof ForegroundTurnStream,
  events: readonly AgentStreamEvent[],
  turnId: string,
): Promise<AgentStreamEvent[]> {
  const stream = new StreamCtor(turnId);
  for (let i = 0; i < events.length; i++) {
    stream.waiter.callback(events[i]!);
  }
  const received: AgentStreamEvent[] = [];
  for await (const event of stream.events(isTerminal)) {
    received.push(event);
  }
  return received;
}

async function runInterleavedDrain(
  StreamCtor: typeof BaselineForegroundTurnStream | typeof ForegroundTurnStream,
  events: readonly AgentStreamEvent[],
  turnId: string,
  initialBacklog: number,
): Promise<AgentStreamEvent[]> {
  const stream = new StreamCtor(turnId);
  const gen = stream.events(isTerminal);
  const received: AgentStreamEvent[] = [];

  let produced = 0;
  const seed = Math.min(initialBacklog, events.length);
  for (; produced < seed; produced++) {
    stream.waiter.callback(events[produced]!);
  }

  while (produced < events.length) {
    const next = await gen.next();
    if (next.done) break;
    received.push(next.value);
    stream.waiter.callback(events[produced++]!);
  }

  for (;;) {
    const next = await gen.next();
    if (next.done) break;
    received.push(next.value);
  }
  return received;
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

interface Scenario {
  name: string;
  count: number;
  mode: "burst" | "interleaved";
  initialBacklog?: number;
  warmup: number;
  runs: number;
}

const scenarios: Scenario[] = [
  { name: "5k burst drain", count: 5_000, mode: "burst", warmup: 2, runs: 7 },
  { name: "10k burst drain", count: 10_000, mode: "burst", warmup: 2, runs: 7 },
  { name: "25k burst drain", count: 25_000, mode: "burst", warmup: 1, runs: 5 },
  { name: "50k burst drain", count: 50_000, mode: "burst", warmup: 1, runs: 5 },
  {
    name: "20k interleaved (backlog=2000)",
    count: 20_000,
    mode: "interleaved",
    initialBacklog: 2_000,
    warmup: 1,
    runs: 5,
  },
];

async function main(): Promise<void> {
  console.log("Server ForegroundTurnStream Queue Drain Benchmark (median ms)");
  console.log("=".repeat(84));

  for (const scenario of scenarios) {
    const turnId = `turn-${scenario.count}`;
    const events = buildEvents(scenario.count, turnId);

    const run = (Ctor: typeof BaselineForegroundTurnStream | typeof ForegroundTurnStream) =>
      scenario.mode === "burst"
        ? runBurstDrain(Ctor, events, turnId)
        : runInterleavedDrain(Ctor, events, turnId, scenario.initialBacklog ?? 500);

    const baselineOut = await run(BaselineForegroundTurnStream);
    const optimizedOut = await run(ForegroundTurnStream);
    assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

    const baseMs = await benchAsync(
      () => run(BaselineForegroundTurnStream),
      scenario.warmup,
      scenario.runs,
    );
    const optMs = await benchAsync(() => run(ForegroundTurnStream), scenario.warmup, scenario.runs);
    const speedup = baseMs / optMs;

    console.log(
      `${scenario.name.padEnd(36)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
        .toFixed(2)
        .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
    );
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
