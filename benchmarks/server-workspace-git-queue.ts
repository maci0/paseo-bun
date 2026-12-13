import assert from "node:assert/strict";
import { PriorityConcurrencyLimit } from "../paseo/packages/server/src/server/workspace-git-service.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline (O(Q) indexOf+splice promote, O(Q^2) shift)
// ---------------------------------------------------------------------------

class BaselineRefreshQueueAbortError extends Error {
  constructor() {
    super("The queue was cleared");
    this.name = "AbortError";
  }
}

interface BaselinePriorityQueuedTask<K> {
  key: K;
  priority: number;
  run: () => void;
  reject: (error: Error) => void;
}

class BaselinePriorityConcurrencyLimit<K> {
  private readonly queues: Array<BaselinePriorityQueuedTask<K>[]> = [[], [], []];
  private readonly queuedByKey = new Map<K, BaselinePriorityQueuedTask<K>>();
  private active = 0;

  constructor(private readonly concurrency: number) {}

  get activeCount(): number {
    return this.active;
  }

  get pendingCount(): number {
    return this.queuedByKey.size;
  }

  run<T>(key: K, priority: number, fn: () => Promise<T> | T): Promise<T> {
    return new Promise<T>((resolveTask, reject) => {
      const execute = () => {
        this.active += 1;
        Promise.resolve()
          .then(fn)
          .then(resolveTask, reject)
          .finally(() => {
            this.active -= 1;
            this.drain();
          });
      };

      if (this.active < this.concurrency) {
        execute();
        return;
      }

      const task: BaselinePriorityQueuedTask<K> = {
        key,
        priority,
        run: execute,
        reject,
      };
      this.queues[priority]!.push(task);
      this.queuedByKey.set(key, task);
    });
  }

  promote(key: K, nextPriority: number): void {
    const task = this.queuedByKey.get(key);
    if (!task || task.priority <= nextPriority) {
      return;
    }
    const previousQueue = this.queues[task.priority]!;
    const index = previousQueue.indexOf(task);
    if (index >= 0) {
      previousQueue.splice(index, 1);
    }
    task.priority = nextPriority;
    this.queues[nextPriority]!.push(task);
  }

  clearQueue(): void {
    for (const queue of this.queues) {
      while (queue.length > 0) {
        const task = queue.shift()!;
        this.queuedByKey.delete(task.key);
        task.reject(new BaselineRefreshQueueAbortError());
      }
    }
    this.queuedByKey.clear();
  }

  private drain(): void {
    while (this.active < this.concurrency) {
      const next = this.shiftHighestPriority();
      if (!next) return;
      this.queuedByKey.delete(next.key);
      next.run();
    }
  }

  private shiftHighestPriority(): BaselinePriorityQueuedTask<K> | undefined {
    for (const queue of this.queues) {
      if (queue.length > 0) {
        return queue.shift();
      }
    }
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Scenario runners (baseline vs production PriorityConcurrencyLimit)
// ---------------------------------------------------------------------------

interface QueueLimiter {
  readonly activeCount: number;
  readonly pendingCount: number;
  run<T>(key: string, priority: number, fn: () => Promise<T> | T): Promise<T>;
  promote(key: string, nextPriority: number): void;
  clearQueue(): void;
}

interface Scenario {
  name: string;
  count: number;
  promoteCount: number;
  mode: "drain" | "clear";
  warmup: number;
  runs: number;
}

interface RunResult {
  executedCount: number;
  abortedCount: number;
  pendingBeforeRelease: number;
  pendingAtEnd: number;
  activeAtEnd: number;
  firstTen: string[];
  lastTen: string[];
}

function createDeferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

interface WorkloadSpec {
  keys: string[];
  priorities: number[];
  promoteKeys: string[];
  promoteTargets: number[];
}

function buildWorkload(count: number, promoteCount: number): WorkloadSpec {
  const keys: string[] = [];
  const priorities: number[] = [];
  const promotableIndices: number[] = [];
  for (let i = 0; i < count; i += 1) {
    keys.push(`/repo/ws-${i}`);
    // Most queued refreshes start in observation (2) or initial (1) lanes.
    let priority = 2;
    if (i % 10 === 0) {
      priority = 0;
    } else if (i % 3 === 0) {
      priority = 1;
    }
    priorities.push(priority);
    if (priority > 0) {
      promotableIndices.push(i);
    }
  }

  // Deterministic Fisher-Yates shuffle over promotable indices so promotions hit
  // distinct queued items across the entire lane (head, middle, and tail).
  let seed = 0x9e3779b9;
  for (let i = promotableIndices.length - 1; i > 0; i -= 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    const tmp = promotableIndices[i]!;
    promotableIndices[i] = promotableIndices[j]!;
    promotableIndices[j] = tmp;
  }

  const actualPromoteCount = Math.min(promoteCount, promotableIndices.length);
  const promoteKeys: string[] = [];
  const promoteTargets: number[] = [];
  for (let i = 0; i < actualPromoteCount; i += 1) {
    const idx = promotableIndices[i]!;
    promoteKeys.push(keys[idx]!);
    // Promote lane 2 -> 0 or 1, and lane 1 -> 0 so every promotion moves a task.
    promoteTargets.push(priorities[idx] === 2 && (i & 1) === 1 ? 1 : 0);
  }

  return { keys, priorities, promoteKeys, promoteTargets };
}

async function runScenario(
  createLimiter: () => QueueLimiter,
  spec: WorkloadSpec,
  mode: "drain" | "clear",
): Promise<RunResult> {
  const limiter = createLimiter();
  const concurrency = 4;
  const gates = Array.from({ length: concurrency }, () => createDeferred());
  let executedCount = 0;
  let abortedCount = 0;
  const firstTen: string[] = [];
  const lastTen: string[] = [];

  const record = (label: string) => {
    if (firstTen.length < 10) firstTen.push(label);
    if (lastTen.length === 10) lastTen.shift();
    lastTen.push(label);
  };

  const activePromises = gates.map((gate, i) =>
    limiter.run(`gate-${i}`, 0, async () => {
      executedCount += 1;
      record(`gate-${i}`);
      await gate.promise;
    }),
  );

  const queuedPromises: Promise<void>[] = [];
  if (mode === "clear") {
    for (let i = 0; i < spec.keys.length; i += 1) {
      const key = spec.keys[i]!;
      const priority = spec.priorities[i]!;
      queuedPromises.push(
        limiter
          .run(key, priority, () => {
            executedCount += 1;
            record(key);
          })
          .catch((error: Error) => {
            abortedCount += 1;
            record(`abort:${key}:${error.name}`);
          }),
      );
    }
  } else {
    for (let i = 0; i < spec.keys.length; i += 1) {
      const key = spec.keys[i]!;
      const priority = spec.priorities[i]!;
      queuedPromises.push(
        limiter.run(key, priority, () => {
          executedCount += 1;
          record(key);
        }),
      );
    }
  }

  for (let i = 0; i < spec.promoteKeys.length; i += 1) {
    limiter.promote(spec.promoteKeys[i]!, spec.promoteTargets[i]!);
  }

  const pendingBeforeRelease = limiter.pendingCount;

  if (mode === "clear") {
    limiter.clearQueue();
  }

  for (const gate of gates) {
    gate.resolve();
  }

  await Promise.all([...activePromises, ...queuedPromises]);

  return {
    executedCount,
    abortedCount,
    pendingBeforeRelease,
    pendingAtEnd: limiter.pendingCount,
    activeAtEnd: limiter.activeCount,
    firstTen,
    lastTen,
  };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

async function benchPairAsync(
  baseFn: () => Promise<unknown>,
  optFn: () => Promise<unknown>,
  warmup: number,
  runs: number,
): Promise<{ baseMs: number; optMs: number }> {
  for (let i = 0; i < warmup; i += 1) {
    await baseFn();
    await optFn();
  }
  const baseSamples: number[] = [];
  const optSamples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    if ((i & 1) === 0) {
      const t0 = performance.now();
      await baseFn();
      baseSamples.push(performance.now() - t0);
      const t1 = performance.now();
      await optFn();
      optSamples.push(performance.now() - t1);
    } else {
      const t1 = performance.now();
      await optFn();
      optSamples.push(performance.now() - t1);
      const t0 = performance.now();
      await baseFn();
      baseSamples.push(performance.now() - t0);
    }
  }
  return { baseMs: median(baseSamples), optMs: median(optSamples) };
}

const scenarios: Scenario[] = [
  {
    name: "2k queued + 1k promotes + drain",
    count: 2_000,
    promoteCount: 1_000,
    mode: "drain",
    warmup: 2,
    runs: 7,
  },
  {
    name: "5k queued + 2.5k promotes + drain",
    count: 5_000,
    promoteCount: 2_500,
    mode: "drain",
    warmup: 2,
    runs: 5,
  },
  {
    name: "10k queued + 5k promotes + drain",
    count: 10_000,
    promoteCount: 5_000,
    mode: "drain",
    warmup: 1,
    runs: 5,
  },
  {
    name: "20k queued + 10k promotes + drain",
    count: 20_000,
    promoteCount: 10_000,
    mode: "drain",
    warmup: 1,
    runs: 3,
  },
  {
    name: "10k queued + 5k promotes + clear",
    count: 10_000,
    promoteCount: 5_000,
    mode: "clear",
    warmup: 1,
    runs: 5,
  },
  {
    name: "20k queued + 10k promotes + clear",
    count: 20_000,
    promoteCount: 10_000,
    mode: "clear",
    warmup: 1,
    runs: 3,
  },
];

async function main(): Promise<void> {
  console.log("Server WorkspaceGitService PriorityConcurrencyLimit Benchmark (median ms)");
  console.log("=".repeat(86));

  for (const scenario of scenarios) {
    const spec = buildWorkload(scenario.count, scenario.promoteCount);
    const baselineOut = await runScenario(
      () => new BaselinePriorityConcurrencyLimit<string>(4),
      spec,
      scenario.mode,
    );
    const optimizedOut = await runScenario(
      () => new PriorityConcurrencyLimit<string>(4),
      spec,
      scenario.mode,
    );
    assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

    const { baseMs, optMs } = await benchPairAsync(
      () => runScenario(() => new BaselinePriorityConcurrencyLimit<string>(4), spec, scenario.mode),
      () => runScenario(() => new PriorityConcurrencyLimit<string>(4), spec, scenario.mode),
      scenario.warmup,
      scenario.runs,
    );
    const speedup = baseMs / optMs;

    console.log(
      `${scenario.name.padEnd(36)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
        .toFixed(2)
        .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
    );
  }
}

void main();
