import assert from "node:assert/strict";
import type { Dirent } from "node:fs";
import type { readdir, stat } from "node:fs/promises";
import { resolve } from "node:path";
import type { FileObserverDiagnostics } from "../paseo/packages/server/src/server/file-observer/index.ts";
import { createLinuxBackend } from "../paseo/packages/server/src/server/file-observer/internal/linux.ts";
import { createObserverPaths } from "../paseo/packages/server/src/server/file-observer/internal/paths.ts";

const ROOT = "/bench-root";
const IGNORED_DIR = `${ROOT}/generated`;
const MAX_CONCURRENT_CLASSIFICATIONS = 32;
const MAX_QUEUED_CLASSIFICATIONS = 16_384;

function createMetrics(): FileObserverDiagnostics {
  return {
    activeSubscriptionCount: 1,
    activeBackendCount: 1,
    backendName: "linux",
    nativeHandleCount: 0,
    nativeTrackedFileCount: 0,
    pendingReconciliationWorkCount: 0,
    pendingClassificationCount: 0,
    reconciliationInFlight: false,
    reconciliationCount: 0,
    fullReconciliationCount: 0,
    scopedReconciliationCount: 0,
    reconciliationFailureCount: 0,
    directoryLimitFailureCount: 0,
    lastReconciliationDurationMs: 0,
    maxReconciliationDurationMs: 0,
    nativeEventCount: 0,
    nativePathlessEventCount: 0,
    nativeChangeEventCount: 0,
    nativeRenameEventCount: 0,
    nativeClassificationCount: 0,
    nativeShallowScanCount: 0,
  };
}

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline (O(Q^2) Array.prototype.shift() queue)
// ---------------------------------------------------------------------------

interface Classification {
  path: string;
  directory: string;
}

class BaselineClassificationRunner {
  private readonly classifications = new Set<Promise<void>>();
  private readonly classificationQueue: Classification[] = [];
  private readonly isIgnored: (path: string) => boolean;
  private readonly statPath: (path: string) => Promise<void>;
  private readonly onCreate: (path: string) => void;
  private readonly onFail: (error: Error) => void;

  constructor(
    isIgnored: (path: string) => boolean,
    statPath: (path: string) => Promise<void>,
    onCreate: (path: string) => void,
    onFail: (error: Error) => void,
  ) {
    this.isIgnored = isIgnored;
    this.statPath = statPath;
    this.onCreate = onCreate;
    this.onFail = onFail;
  }

  classify(classification: Classification): void {
    if (this.classificationQueue.length >= MAX_QUEUED_CLASSIFICATIONS) {
      this.onFail(
        new Error(
          `Recursive file observation exceeded ${MAX_QUEUED_CLASSIFICATIONS} queued classifications under ${ROOT}`,
        ),
      );
      return;
    }
    this.classificationQueue.push(classification);
    this.pumpClassifications();
  }

  discardIgnoredClassifications(): void {
    let kept = 0;
    for (const classification of this.classificationQueue) {
      if (!this.isIgnored(classification.path)) {
        this.classificationQueue[kept++] = classification;
      }
    }
    this.classificationQueue.length = kept;
  }

  async waitIdle(): Promise<void> {
    while (this.classifications.size > 0 || this.classificationQueue.length > 0) {
      await new Promise<void>((done) => setImmediate(done));
    }
  }

  get pendingCount(): number {
    return this.classifications.size + this.classificationQueue.length;
  }

  private pumpClassifications(): void {
    while (
      this.classifications.size < MAX_CONCURRENT_CLASSIFICATIONS &&
      this.classificationQueue.length > 0
    ) {
      const next = this.classificationQueue.shift();
      if (!next) return;
      this.startClassification(next);
    }
  }

  private startClassification(pending: Classification): void {
    let classification!: Promise<void>;
    classification = this.classifyPath(pending).finally(() => {
      this.classifications.delete(classification);
      this.pumpClassifications();
    });
    this.classifications.add(classification);
  }

  private async classifyPath({ path }: Classification): Promise<void> {
    await this.statPath(path);
    this.onCreate(path);
  }
}

// ---------------------------------------------------------------------------
// Scenario runners (baseline vs production createLinuxBackend)
// ---------------------------------------------------------------------------

interface Scenario {
  name: string;
  count: number;
  interleaveIgnoreAt?: number;
  warmup: number;
  runs: number;
}

interface RunResult {
  classifiedCount: number;
  createdCount: number;
  firstTen: string[];
  lastTen: string[];
  pendingAtEnd: number;
}

function buildBurstNames(count: number, withIgnored: boolean): string[] {
  const names: string[] = [];
  for (let i = 0; i < count; i += 1) {
    names[i] = withIgnored && (i & 1) === 0 ? `generated/file-${i}.js` : `src/file-${i}.js`;
  }
  return names;
}

async function runBaseline(
  names: readonly string[],
  interleaveIgnoreAt?: number,
): Promise<RunResult> {
  let ignoreGenerated = false;
  let classifiedCount = 0;
  let createdCount = 0;
  const firstTen: string[] = [];
  const lastTen: string[] = [];
  let ignoreTriggered = false;

  const isIgnored = (path: string) => ignoreGenerated && path.startsWith(`${IGNORED_DIR}/`);

  const runner = new BaselineClassificationRunner(
    isIgnored,
    async (path) => {
      classifiedCount += 1;
      if (firstTen.length < 10) firstTen.push(path);
      if (lastTen.length === 10) lastTen.shift();
      lastTen.push(path);
      await Promise.resolve();
      if (
        interleaveIgnoreAt !== undefined &&
        !ignoreTriggered &&
        classifiedCount === interleaveIgnoreAt
      ) {
        ignoreTriggered = true;
        ignoreGenerated = true;
        runner.discardIgnoredClassifications();
      }
    },
    () => {
      createdCount += 1;
    },
    (error) => {
      throw error;
    },
  );

  for (let i = 0; i < names.length; i += 1) {
    const path = resolve(ROOT, names[i]!);
    if (!isIgnored(path)) {
      runner.classify({ path, directory: ROOT });
    }
  }
  await runner.waitIdle();

  return {
    classifiedCount,
    createdCount,
    firstTen,
    lastTen,
    pendingAtEnd: runner.pendingCount,
  };
}

async function runOptimized(
  names: readonly string[],
  interleaveIgnoreAt?: number,
): Promise<RunResult> {
  const paths = createObserverPaths("linux");
  let active = true;
  let ignoreGenerated = false;
  let classifiedCount = 0;
  let createdCount = 0;
  const firstTen: string[] = [];
  const lastTen: string[] = [];
  let ignoreTriggered = false;
  let onRootEvent: ((eventType: string, filename: string | null) => void) | null = null;
  let updatePromise: Promise<void> | null = null;

  const isIgnored = (path: string) => ignoreGenerated && path.startsWith(`${IGNORED_DIR}/`);

  const mockStat = (async (target: Parameters<typeof stat>[0]) => {
    const path = String(target);
    if (path === ROOT) {
      return {
        isDirectory: () => true,
        dev: 1n,
        ino: 1n,
      } as Awaited<ReturnType<typeof stat>>;
    }
    classifiedCount += 1;
    if (firstTen.length < 10) firstTen.push(path);
    if (lastTen.length === 10) lastTen.shift();
    lastTen.push(path);
    await Promise.resolve();
    if (
      interleaveIgnoreAt !== undefined &&
      !ignoreTriggered &&
      classifiedCount === interleaveIgnoreAt
    ) {
      ignoreTriggered = true;
      ignoreGenerated = true;
      updatePromise = backend.updateIgnore();
    }
    return { isDirectory: () => false } as Awaited<ReturnType<typeof stat>>;
  }) as typeof stat;

  const mockReaddir = (async () => [] as Dirent[]) as unknown as typeof readdir;

  const backend = createLinuxBackend(
    {
      root: ROOT,
      metrics: createMetrics(),
      isActive: () => active,
      isIgnored,
      isIgnoredRoot: (path) => ignoreGenerated && path === IGNORED_DIR,
      isPathInside: paths.isInside,
      queueEvent: (type) => {
        if (type === "create") createdCount += 1;
      },
      fail: (error) => {
        throw error;
      },
    },
    paths,
    (directory, listener) => {
      if (directory === ROOT) onRootEvent = listener;
      return { close: () => {}, on: () => {} } as never;
    },
    { stat: mockStat, readdir: mockReaddir },
  );

  await backend.start();
  for (let i = 0; i < names.length; i += 1) {
    // Emit a non-"change", non-"rename" event type so LinuxBackend routes directly
    // into classify() without scheduling unrelated 50ms directory reconciliation.
    onRootEvent?.("classify", names[i]!);
  }
  while (backend.getDiagnostics().pendingClassificationCount > 0) {
    await new Promise<void>((done) => setImmediate(done));
  }
  if (updatePromise) await updatePromise;
  const pendingAtEnd = backend.getDiagnostics().pendingClassificationCount;
  active = false;
  await backend.close();

  return {
    classifiedCount,
    createdCount,
    firstTen,
    lastTen,
    pendingAtEnd,
  };
}

async function benchAsync(
  fn: () => Promise<unknown>,
  warmup: number,
  runs: number,
): Promise<number> {
  for (let i = 0; i < warmup; i += 1) await fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

const scenarios: Scenario[] = [
  { name: "2k burst drain", count: 2_000, warmup: 2, runs: 7 },
  { name: "4k burst drain", count: 4_000, warmup: 2, runs: 7 },
  { name: "8k burst drain", count: 8_000, warmup: 1, runs: 5 },
  { name: "16k burst drain", count: 16_000, warmup: 1, runs: 5 },
  {
    name: "4k burst + discardIgnored@500",
    count: 4_000,
    interleaveIgnoreAt: 500,
    warmup: 2,
    runs: 7,
  },
  {
    name: "16k burst + discardIgnored@500",
    count: 16_000,
    interleaveIgnoreAt: 500,
    warmup: 1,
    runs: 5,
  },
];

async function main(): Promise<void> {
  console.log("Server FileObserver Classification Queue Benchmark (median ms)");
  console.log("=".repeat(82));

  for (const scenario of scenarios) {
    const names = buildBurstNames(scenario.count, scenario.interleaveIgnoreAt !== undefined);
    const baselineOut = await runBaseline(names, scenario.interleaveIgnoreAt);
    const optimizedOut = await runOptimized(names, scenario.interleaveIgnoreAt);
    assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

    const baseMs = await benchAsync(
      () => runBaseline(names, scenario.interleaveIgnoreAt),
      scenario.warmup,
      scenario.runs,
    );
    const optMs = await benchAsync(
      () => runOptimized(names, scenario.interleaveIgnoreAt),
      scenario.warmup,
      scenario.runs,
    );
    const speedup = baseMs / optMs;

    console.log(
      `${scenario.name.padEnd(34)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
        .toFixed(2)
        .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
    );
  }
}

void main();
