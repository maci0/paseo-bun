import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { DaemonClient, type DaemonTransport } from "../paseo/packages/client/src/daemon-client.ts";

// ---------------------------------------------------------------------------
// Pre-optimization baseline implementations (exact pre-fix algorithms)
// ---------------------------------------------------------------------------

interface BenchMessage {
  type: string;
  payload: Record<string, unknown>;
}

interface BenchWaiter {
  requestId?: string;
  submitted: boolean;
  predicate: (msg: BenchMessage) => string | null;
  resolve: (value: string) => void;
}

function runBaselineWaiterBurst(
  rpcCount: number,
  streamMessages: readonly BenchMessage[],
  responses: readonly BenchMessage[],
): { resolved: string[]; submittedCount: number } {
  const waiters = new Set<BenchWaiter>();
  const resolved: string[] = [];

  for (let i = 0; i < rpcCount; i++) {
    const requestId = `req-${i}`;
    waiters.add({
      requestId,
      submitted: false,
      predicate: (msg) =>
        msg.type === "checkout_status_response" && msg.payload.requestId === requestId
          ? String(msg.payload.currentBranch)
          : null,
      resolve: (val) => {
        resolved.push(val);
      },
    });
    // Pre-fix sendSessionPayload O(W) scan per outbound RPC -> O(W^2)
    for (const waiter of waiters) {
      if (waiter.requestId === requestId) {
        waiter.submitted = true;
      }
    }
  }

  let submittedCount = 0;
  for (const waiter of waiters) {
    if (waiter.submitted) submittedCount += 1;
  }

  const resolveWaiters = (msg: BenchMessage) => {
    // Pre-fix resolveWaiters: Array.from(this.waiters) + full O(W) scan on every message
    for (const waiter of Array.from(waiters)) {
      const result = waiter.predicate(msg);
      if (result === null) continue;
      waiters.delete(waiter);
      waiter.resolve(result);
    }
  };

  for (let i = 0; i < streamMessages.length; i++) {
    resolveWaiters(streamMessages[i]!);
  }
  for (let i = 0; i < responses.length; i++) {
    resolveWaiters(responses[i]!);
  }

  assert.equal(waiters.size, 0);
  return { resolved, submittedCount };
}

function runOptimizedWaiterBurst(
  rpcCount: number,
  streamMessages: readonly BenchMessage[],
  responses: readonly BenchMessage[],
): { resolved: string[]; submittedCount: number } {
  const waiters = new Set<BenchWaiter>();
  const waitersByRequestId = new Map<string, BenchWaiter | Set<BenchWaiter>>();
  const generalWaiters = new Set<BenchWaiter>();
  const resolved: string[] = [];

  const addWaiter = (waiter: BenchWaiter) => {
    waiters.add(waiter);
    const reqId = waiter.requestId;
    if (reqId === undefined) {
      generalWaiters.add(waiter);
      return;
    }
    const existing = waitersByRequestId.get(reqId);
    if (existing === undefined) {
      waitersByRequestId.set(reqId, waiter);
    } else if (existing instanceof Set) {
      existing.add(waiter);
    } else {
      const bucket = new Set<BenchWaiter>();
      bucket.add(existing);
      bucket.add(waiter);
      waitersByRequestId.set(reqId, bucket);
    }
  };

  const removeWaiter = (waiter: BenchWaiter) => {
    if (!waiters.delete(waiter)) return;
    const reqId = waiter.requestId;
    if (reqId === undefined) {
      generalWaiters.delete(waiter);
      return;
    }
    const existing = waitersByRequestId.get(reqId);
    if (existing === waiter) {
      waitersByRequestId.delete(reqId);
    } else if (existing instanceof Set) {
      existing.delete(waiter);
      if (existing.size === 0) {
        waitersByRequestId.delete(reqId);
      } else if (existing.size === 1) {
        const remaining = existing.values().next().value;
        if (remaining !== undefined) waitersByRequestId.set(reqId, remaining);
      }
    }
  };

  for (let i = 0; i < rpcCount; i++) {
    const requestId = `req-${i}`;
    addWaiter({
      requestId,
      submitted: false,
      predicate: (msg) =>
        msg.type === "checkout_status_response" && msg.payload.requestId === requestId
          ? String(msg.payload.currentBranch)
          : null,
      resolve: (val) => {
        resolved.push(val);
      },
    });
    const entry = waitersByRequestId.get(requestId);
    if (entry !== undefined) {
      if (entry instanceof Set) {
        for (const w of entry) w.submitted = true;
      } else {
        entry.submitted = true;
      }
    }
  }

  let submittedCount = 0;
  for (const waiter of waiters) {
    if (waiter.submitted) submittedCount += 1;
  }

  const settleWaiter = (waiter: BenchWaiter, msg: BenchMessage) => {
    const result = waiter.predicate(msg);
    if (result === null) return;
    removeWaiter(waiter);
    waiter.resolve(result);
  };

  const resolveWaiters = (msg: BenchMessage) => {
    const payload = msg.payload;
    const requestId =
      payload !== null &&
      typeof payload === "object" &&
      "requestId" in payload &&
      typeof payload.requestId === "string"
        ? payload.requestId
        : undefined;
    const matched = requestId !== undefined ? waitersByRequestId.get(requestId) : undefined;
    if (matched === undefined && generalWaiters.size === 0) {
      return;
    }
    if (matched !== undefined) {
      if (matched instanceof Set) {
        for (const waiter of Array.from(matched)) settleWaiter(waiter, msg);
      } else {
        settleWaiter(matched, msg);
      }
    }
    if (generalWaiters.size > 0) {
      for (const waiter of Array.from(generalWaiters)) settleWaiter(waiter, msg);
    }
  };

  for (let i = 0; i < streamMessages.length; i++) {
    resolveWaiters(streamMessages[i]!);
  }
  for (let i = 0; i < responses.length; i++) {
    resolveWaiters(responses[i]!);
  }

  assert.equal(waiters.size, 0);
  assert.equal(waitersByRequestId.size, 0);
  return { resolved, submittedCount };
}

// ---------------------------------------------------------------------------
// Real production DaemonClient end-to-end harness
// ---------------------------------------------------------------------------

const silentLogger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

async function runRealDaemonClientBurst(
  rpcCount: number,
  streamFrames: readonly string[],
): Promise<string[]> {
  const sentRequests: Array<{ requestId: string; cwd: string }> = [];
  let onMessage: (data: unknown) => void = () => {};
  let onOpen: () => void = () => {};

  const transport: DaemonTransport = {
    send: (data) => {
      if (typeof data !== "string") return;
      const frame = JSON.parse(data) as {
        type?: string;
        message?: { type?: string; requestId?: string; cwd?: string };
      };
      if (frame.type === "ping") {
        onMessage(JSON.stringify({ type: "pong" }));
      } else if (frame.type === "session" && frame.message?.type === "checkout_status_request") {
        sentRequests.push({
          requestId: frame.message.requestId!,
          cwd: frame.message.cwd!,
        });
      }
    },
    close: () => {},
    onMessage: (handler) => {
      onMessage = (data) => handler(data, false);
      return () => {};
    },
    onOpen: (handler) => {
      onOpen = handler;
      return () => {};
    },
    onClose: () => () => {},
    onError: () => () => {},
  };

  const client = new DaemonClient({
    url: "ws://bench",
    clientId: "clsk_bench",
    logger: silentLogger,
    reconnect: { enabled: false },
    transportFactory: () => transport,
  });

  const connectPromise = client.connect();
  onOpen();
  onMessage(
    JSON.stringify({
      type: "session",
      message: {
        type: "status",
        payload: {
          status: "server_info",
          serverId: "srv_bench",
          hostname: "bench-host",
          version: "1.0.0",
          features: { ownedSubscriptions: true },
        },
      },
    }),
  );
  await connectPromise;

  const promises = Array.from({ length: rpcCount }, (_, i) =>
    client.getCheckoutStatus(`/tmp/repo-${i}`),
  );

  for (let i = 0; i < streamFrames.length; i++) {
    onMessage(streamFrames[i]!);
  }

  for (let i = 0; i < sentRequests.length; i++) {
    const req = sentRequests[i]!;
    onMessage(
      JSON.stringify({
        type: "session",
        message: {
          type: "checkout_status_response",
          payload: {
            cwd: req.cwd,
            error: null,
            requestId: req.requestId,
            isGit: true,
            isPaseoOwnedWorktree: false,
            repoRoot: req.cwd,
            currentBranch: `branch-${i}`,
            isDirty: false,
            baseRef: "main",
            aheadBehind: null,
            aheadOfOrigin: null,
            behindOfOrigin: null,
            hasRemote: false,
            remoteUrl: null,
          },
        },
      }),
    );
  }

  const results = await Promise.all(promises);
  await client.close();
  return results.map((r) => r.currentBranch ?? "");
}

// ---------------------------------------------------------------------------
// PendingSendQueue timeout: Array.findIndex + splice (O(Q^2)) vs Set.delete (O(Q))
// ---------------------------------------------------------------------------

interface PendingSendItem {
  id: number;
  resolve: () => void;
}

function runBaselineSendQueueTimeouts(queueSize: number, timeoutCount: number): number[] {
  const queue: PendingSendItem[] = [];
  const timedOutResolves: Array<() => void> = [];
  for (let i = 0; i < queueSize; i++) {
    const resolve = () => {};
    queue.push({ id: i, resolve });
    if (i >= queueSize - timeoutCount) {
      timedOutResolves.push(resolve);
    }
  }
  for (let i = 0; i < timedOutResolves.length; i++) {
    const target = timedOutResolves[i]!;
    const idx = queue.findIndex((p) => p.resolve === target);
    if (idx !== -1) {
      queue.splice(idx, 1);
    }
  }
  return queue.map((p) => p.id);
}

function runOptimizedSendQueueTimeouts(queueSize: number, timeoutCount: number): number[] {
  const queue = new Set<PendingSendItem>();
  const timedOutItems: PendingSendItem[] = [];
  for (let i = 0; i < queueSize; i++) {
    const item: PendingSendItem = { id: i, resolve: () => {} };
    queue.add(item);
    if (i >= queueSize - timeoutCount) {
      timedOutItems.push(item);
    }
  }
  for (let i = 0; i < timedOutItems.length; i++) {
    queue.delete(timedOutItems[i]!);
  }
  const remaining: number[] = [];
  for (const item of queue) {
    remaining.push(item.id);
  }
  return remaining;
}

// ---------------------------------------------------------------------------
// Benchmark harness
// ---------------------------------------------------------------------------

function benchSync(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i++) fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

async function benchAsync(
  fn: () => Promise<unknown>,
  warmup: number,
  runs: number,
): Promise<number> {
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
  const rpcCount = 200;
  const streamCount = 10_000;

  const streamMessages: BenchMessage[] = Array.from({ length: streamCount }, (_, i) => ({
    type: "agent_stream",
    payload: {
      agentId: "agent-bench",
      timestamp: "2026-12-13T00:00:00.000Z",
      seq: i + 1,
      epoch: "epoch-1",
      event: { type: "turn_completed", provider: "codex" },
    },
  }));
  const streamFrames = streamMessages.map((m) => JSON.stringify({ type: "session", message: m }));

  const responses: BenchMessage[] = Array.from({ length: rpcCount }, (_, i) => ({
    type: "checkout_status_response",
    payload: {
      requestId: `req-${i}`,
      currentBranch: `branch-${i}`,
    },
  }));

  console.log("Client DaemonClient Waiters & Send Queue Benchmark (median ms)");
  console.log("=".repeat(88));

  // 1. Waiter dispatch: 200 concurrent waiters + 10k agent_stream + 200 correlated responses
  const baseBurst = runBaselineWaiterBurst(rpcCount, streamMessages, responses);
  const optBurst = runOptimizedWaiterBurst(rpcCount, streamMessages, responses);
  assert.deepEqual(optBurst, baseBurst, "Waiter burst results must match baseline exactly");

  const baseBurstMs = benchSync(
    () => runBaselineWaiterBurst(rpcCount, streamMessages, responses),
    1,
    5,
  );
  const optBurstMs = benchSync(
    () => runOptimizedWaiterBurst(rpcCount, streamMessages, responses),
    2,
    7,
  );
  console.log(
    `${"Waiter dispatch (200 RPC + 10k stream)".padEnd(42)} | base: ${baseBurstMs
      .toFixed(2)
      .padStart(7)}ms | opt: ${optBurstMs.toFixed(2).padStart(7)}ms | ${(baseBurstMs / optBurstMs)
      .toFixed(1)
      .padStart(6)}x`,
  );

  // 2. Real production DaemonClient end-to-end (200 concurrent RPCs + 10k agent_stream + 200 responses)
  const realBranches = await runRealDaemonClientBurst(rpcCount, streamFrames);
  assert.deepEqual(
    realBranches,
    baseBurst.resolved,
    "Real DaemonClient results must match baseline",
  );
  const realClientMs = await benchAsync(
    () => runRealDaemonClientBurst(rpcCount, streamFrames),
    1,
    3,
  );
  console.log(
    `${"Real DaemonClient e2e (200 RPC + 10k)".padEnd(42)} | opt:  ${realClientMs
      .toFixed(2)
      .padStart(7)}ms`,
  );

  // 3. pendingSendQueue batch timeouts (2,000 queued, 1,900 timed out -> 100 remaining FIFO)
  for (const [queueSize, timeoutCount] of [
    [1_000, 900],
    [4_000, 3_800],
  ] as const) {
    const baseRemaining = runBaselineSendQueueTimeouts(queueSize, timeoutCount);
    const optRemaining = runOptimizedSendQueueTimeouts(queueSize, timeoutCount);
    assert.deepEqual(
      optRemaining,
      baseRemaining,
      `pendingSendQueue remaining FIFO mismatch for ${queueSize}`,
    );

    const baseQueueMs = benchSync(
      () => runBaselineSendQueueTimeouts(queueSize, timeoutCount),
      1,
      5,
    );
    const optQueueMs = benchSync(
      () => runOptimizedSendQueueTimeouts(queueSize, timeoutCount),
      2,
      7,
    );
    console.log(
      `${`pendingSendQueue timeouts (${queueSize}q/${timeoutCount}t)`.padEnd(42)} | base: ${baseQueueMs
        .toFixed(2)
        .padStart(7)}ms | opt: ${optQueueMs.toFixed(2).padStart(7)}ms | ${(baseQueueMs / optQueueMs)
        .toFixed(1)
        .padStart(6)}x`,
    );
  }
}

await main();
