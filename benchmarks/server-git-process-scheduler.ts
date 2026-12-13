import assert from "node:assert/strict";
import { setImmediate as scheduleImmediate } from "node:timers";
import pThrottle from "../paseo/node_modules/p-throttle/index.js";
import {
  GitProcessScheduler,
  type GitProcessPolicy,
  type GitProcessPriority,
  type ScheduledGitProcess,
} from "../paseo/packages/server/src/utils/git-process-scheduler.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation of GitProcessScheduler
// (O(Q^2) Array.prototype.shift() on priority lanes)
// ---------------------------------------------------------------------------

class BaselineGitProcessScheduler {
  readonly policy: GitProcessPolicy;
  private readonly startThrottled;
  private readonly queues: Record<GitProcessPriority, Array<() => Promise<void>>> = {
    high: [],
    normal: [],
    background: [],
  };
  private admitted = 0;
  private reservedStarts = 0;
  private running = 0;
  private waiting = 0;
  private drainScheduled = false;

  constructor(policy: GitProcessPolicy) {
    this.policy = policy;
    const throttle = pThrottle({
      limit: policy.maxProcessesPerSecond,
      interval: 1_000,
      strict: true,
    });
    this.startThrottled = throttle(() => this.startNext());
  }

  get activeCount(): number {
    return this.running;
  }

  get pendingCount(): number {
    return this.waiting;
  }

  run<T>(
    start: () => ScheduledGitProcess<T>,
    options?: { priority?: GitProcessPriority },
  ): Promise<T> {
    this.waiting += 1;
    return new Promise<T>((resolve, reject) => {
      this.queues[options?.priority ?? "normal"].push(() => this.execute(start, resolve, reject));
      if (this.admitted === 0 && !this.drainScheduled) {
        this.drainOne();
      } else {
        this.scheduleDrain();
      }
    });
  }

  private canReserveStart(): boolean {
    return this.admitted < this.policy.maxProcessConcurrency && this.waiting > this.reservedStarts;
  }

  private scheduleDrain(): void {
    if (this.drainScheduled || !this.canReserveStart()) {
      return;
    }
    this.drainScheduled = true;
    scheduleImmediate(() => this.drainOne());
  }

  private drainOne(): void {
    this.drainScheduled = false;
    if (!this.canReserveStart()) {
      return;
    }
    this.admitted += 1;
    this.reservedStarts += 1;
    void this.startThrottled();
    this.scheduleDrain();
  }

  private startNext(): Promise<void> {
    this.reservedStarts -= 1;
    const next =
      this.queues.high.shift() ?? this.queues.normal.shift() ?? this.queues.background.shift();
    if (!next) {
      throw new Error("Git process start fired without a queued process");
    }
    return next();
  }

  private async execute<T>(
    start: () => ScheduledGitProcess<T>,
    resolve: (value: T | PromiseLike<T>) => void,
    reject: (reason?: unknown) => void,
  ): Promise<void> {
    this.waiting = Math.max(0, this.waiting - 1);
    this.running += 1;
    try {
      const process = start();
      void process.result.then(resolve, reject);
      await process.exited;
    } catch (error) {
      reject(error);
    } finally {
      this.running = Math.max(0, this.running - 1);
      this.admitted = Math.max(0, this.admitted - 1);
      this.scheduleDrain();
    }
  }
}

// ---------------------------------------------------------------------------
// Scenario dataset & benchmark harness
// ---------------------------------------------------------------------------

interface JobSpec {
  id: number;
  priority: GitProcessPriority;
}

interface RunResult {
  executedCount: number;
  orderChecksum: number;
  firstTwenty: number[];
  lastTwenty: number[];
  activeAtEnd: number;
  pendingAtEnd: number;
}

function buildMixedPriorityJobs(
  count: number,
  distribution: "balanced" | "background-heavy",
): JobSpec[] {
  const jobs: JobSpec[] = [];
  for (let i = 0; i < count; i += 1) {
    let priority: GitProcessPriority;
    if (distribution === "balanced") {
      const mod = i % 3;
      if (mod === 0) {
        priority = "background";
      } else if (mod === 1) {
        priority = "normal";
      } else {
        priority = "high";
      }
    } else {
      // 85% background (daemon fan-out), 10% normal, 5% high
      const mod = i % 20;
      if (mod === 0) {
        priority = "high";
      } else if (mod <= 2) {
        priority = "normal";
      } else {
        priority = "background";
      }
    }
    jobs.push({ id: i, priority });
  }
  return jobs;
}

const RESOLVED_VOID = Promise.resolve();

async function runBurst(
  SchedulerCtor: typeof BaselineGitProcessScheduler | typeof GitProcessScheduler,
  jobs: readonly JobSpec[],
  maxProcessConcurrency: number,
): Promise<RunResult> {
  const scheduler = new SchedulerCtor({
    maxProcessesPerSecond: 1_000_000,
    maxProcessConcurrency,
  });

  // Hold the initial slot(s) briefly so all jobs enqueue into the priority lanes
  // before draining begins, modeling a saturated burst of daemon/user Git work.
  let releaseBlocker!: () => void;
  const blockerDone = new Promise<void>((resolve) => {
    releaseBlocker = resolve;
  });

  const blocker = scheduler.run(() => ({ result: blockerDone, exited: blockerDone }), {
    priority: "background",
  });

  let executedCount = 0;
  let orderChecksum = 0;
  const firstTwenty: number[] = [];
  const lastTwenty = Array.from({ length: 20 }, () => 0);
  let lastRingPos = 0;

  const promises: Array<Promise<void>> = [];
  for (let i = 0; i < jobs.length; i += 1) {
    const job = jobs[i]!;
    promises.push(
      scheduler.run(
        () => {
          executedCount += 1;
          orderChecksum = (Math.imul(orderChecksum, 31) + job.id + 1) | 0;
          if (firstTwenty.length < 20) {
            firstTwenty.push(job.id);
          }
          lastTwenty[lastRingPos] = job.id;
          lastRingPos = (lastRingPos + 1) % 20;
          return { result: RESOLVED_VOID, exited: RESOLVED_VOID };
        },
        { priority: job.priority },
      ),
    );
  }

  releaseBlocker();
  await blocker;
  await Promise.all(promises);

  const orderedLastTwenty: number[] = [];
  const tailLen = Math.min(executedCount, 20);
  const startRing = executedCount < 20 ? 0 : lastRingPos;
  for (let i = 0; i < tailLen; i += 1) {
    orderedLastTwenty.push(lastTwenty[(startRing + i) % 20]!);
  }

  return {
    executedCount,
    orderChecksum,
    firstTwenty,
    lastTwenty: orderedLastTwenty,
    activeAtEnd: scheduler.activeCount,
    pendingAtEnd: scheduler.pendingCount,
  };
}

function median(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

async function benchPairedAsync(
  runBase: () => Promise<unknown>,
  runOpt: () => Promise<unknown>,
  warmup: number,
  runs: number,
): Promise<{ baseMs: number; optMs: number }> {
  for (let i = 0; i < warmup; i += 1) {
    await runBase();
    await runOpt();
  }
  const baseSamples: number[] = [];
  const optSamples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    if ((i & 1) === 0) {
      const t0 = performance.now();
      await runBase();
      baseSamples.push(performance.now() - t0);
      const t1 = performance.now();
      await runOpt();
      optSamples.push(performance.now() - t1);
    } else {
      const t0 = performance.now();
      await runOpt();
      optSamples.push(performance.now() - t0);
      const t1 = performance.now();
      await runBase();
      baseSamples.push(performance.now() - t1);
    }
  }
  return { baseMs: median(baseSamples), optMs: median(optSamples) };
}

interface Scenario {
  name: string;
  count: number;
  distribution: "balanced" | "background-heavy";
  concurrency: number;
  warmup: number;
  runs: number;
}

const scenarios: Scenario[] = [
  {
    name: "5k mixed-priority (balanced)",
    count: 5_000,
    distribution: "balanced",
    concurrency: 8,
    warmup: 1,
    runs: 5,
  },
  {
    name: "10k mixed-priority (balanced)",
    count: 10_000,
    distribution: "balanced",
    concurrency: 8,
    warmup: 1,
    runs: 5,
  },
  {
    name: "20k mixed-priority (85% bg)",
    count: 20_000,
    distribution: "background-heavy",
    concurrency: 8,
    warmup: 1,
    runs: 3,
  },
  {
    name: "30k mixed-priority (balanced)",
    count: 30_000,
    distribution: "balanced",
    concurrency: 8,
    warmup: 1,
    runs: 3,
  },
  {
    name: "30k mixed-priority (85% bg)",
    count: 30_000,
    distribution: "background-heavy",
    concurrency: 8,
    warmup: 1,
    runs: 3,
  },
];

async function main(): Promise<void> {
  console.log("Server GitProcessScheduler Priority Queue Benchmark (median ms)");
  console.log("=".repeat(84));

  for (const scenario of scenarios) {
    const jobs = buildMixedPriorityJobs(scenario.count, scenario.distribution);

    const baselineOut = await runBurst(BaselineGitProcessScheduler, jobs, scenario.concurrency);
    const optimizedOut = await runBurst(GitProcessScheduler, jobs, scenario.concurrency);
    assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

    const { baseMs, optMs } = await benchPairedAsync(
      () => runBurst(BaselineGitProcessScheduler, jobs, scenario.concurrency),
      () => runBurst(GitProcessScheduler, jobs, scenario.concurrency),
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

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
