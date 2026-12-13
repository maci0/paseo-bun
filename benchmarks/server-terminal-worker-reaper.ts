import assert from "node:assert/strict";
import { classifyTerminalProgramProcess } from "../paseo/packages/server/src/terminal/terminal-worker-ownership.ts";
import {
  collectDescendants,
  type ProcessTableEntry,
  type TerminalWorkerProcessInspector,
} from "../paseo/packages/server/src/terminal/terminal-worker-processes.ts";
import {
  collectTerminalCleanupCandidates,
  type TerminalCleanupCandidate,
  type TerminalCleanupCandidateDiscovery,
} from "../paseo/packages/server/src/terminal/terminal-worker-reaper.ts";
import type { TerminalWorkerRecord } from "../paseo/packages/server/src/terminal/terminal-worker-record.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementations
// ---------------------------------------------------------------------------

function baselineCollectDescendants(
  snapshot: ProcessTableEntry[],
  rootPid: number,
): ProcessTableEntry[] {
  const childrenByParent = new Map<number, ProcessTableEntry[]>();
  for (const entry of snapshot) {
    const siblings = childrenByParent.get(entry.ppid) ?? [];
    siblings.push(entry);
    childrenByParent.set(entry.ppid, siblings);
  }
  const found = new Map<number, ProcessTableEntry>();
  const queue = [rootPid];
  for (const entry of snapshot) {
    if (entry.sessionId === rootPid && entry.pid !== rootPid) {
      found.set(entry.pid, entry);
      queue.push(entry.pid);
    }
  }
  while (queue.length > 0) {
    const parent = queue.shift()!;
    for (const child of childrenByParent.get(parent) ?? []) {
      if (child.pid === rootPid || found.has(child.pid)) continue;
      found.set(child.pid, child);
      queue.push(child.pid);
    }
  }
  return Array.from(found.values());
}

async function baselineProveTerminalMember(
  inspector: TerminalWorkerProcessInspector,
  pid: number,
  terminalId: string,
): Promise<
  | { status: "owned" }
  | { status: "gone" }
  | { status: "unrelated"; reason: string }
  | { status: "unknown"; reason: string }
> {
  let environment: string[] | null;
  try {
    environment = await inspector.readEnvironment(pid);
  } catch (error) {
    return {
      status: "unknown",
      reason: `environment unreadable: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (environment === null) return { status: "gone" };
  if (environment.includes(`PASEO_TERMINAL_ID=${terminalId}`)) return { status: "owned" };
  return environment.some((entry) => entry.startsWith("PASEO_TERMINAL_ID="))
    ? { status: "unrelated", reason: "environment carries another terminal's id" }
    : { status: "unknown", reason: "its environment carries no terminal id" };
}

async function baselineCollectTerminalCleanupCandidates(
  record: TerminalWorkerRecord,
  inspector: TerminalWorkerProcessInspector,
): Promise<TerminalCleanupCandidateDiscovery> {
  const candidates = new Map<number, TerminalCleanupCandidate>();
  if (inspector.reportsBirthTimes === false) return { candidates: [], tableError: null };
  for (const entry of record.terminals) {
    candidates.set(entry.pid, {
      pid: entry.pid,
      startedAt: entry.startedAt,
      role: "terminal program",
      terminalId: entry.id,
      state: classifyTerminalProgramProcess(entry, await inspector.inspect(entry.pid)),
      descendantsUnconfirmed: null,
    });
  }
  const roots = Array.from(candidates.values()).filter(
    (c) =>
      c.state.status === "owned" ||
      (c.state.status === "gone" && c.startedAt !== null && inspector.reportsSessions),
  );
  if (roots.length === 0) return { candidates: Array.from(candidates.values()), tableError: null };

  let snapshot: ProcessTableEntry[];
  try {
    snapshot = await inspector.listProcesses();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    for (const root of roots) {
      root.descendantsUnconfirmed = `its child processes could not be listed: ${message}`;
    }
    return {
      candidates: Array.from(candidates.values()),
      tableError: `process table unavailable: ${message}`,
    };
  }
  for (const root of roots) {
    const inTable = snapshot.find((entry) => entry.pid === root.pid);
    if (inTable && inTable.startedAt !== root.startedAt) {
      continue;
    }
    if (!inTable && !inspector.reportsSessions) continue;
    const rootGone = !inTable;
    for (const descendant of baselineCollectDescendants(snapshot, root.pid)) {
      if (candidates.has(descendant.pid)) continue;
      if (rootGone) {
        const proof = await baselineProveTerminalMember(inspector, descendant.pid, root.terminalId);
        if (proof.status === "gone") continue;
        if (proof.status === "unknown") {
          root.descendantsUnconfirmed = `session member ${descendant.pid} cannot be identified: ${proof.reason}`;
          continue;
        }
        if (proof.status === "unrelated") {
          continue;
        }
      }
      candidates.set(descendant.pid, {
        pid: descendant.pid,
        startedAt: descendant.startedAt,
        role: "terminal program",
        terminalId: root.terminalId,
        state: { status: "owned" },
        descendantsUnconfirmed: null,
      });
    }
  }
  return { candidates: Array.from(candidates.values()), tableError: null };
}

// ---------------------------------------------------------------------------
// Deterministic synthetic process-table builder
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Workload {
  snapshot: ProcessTableEntry[];
  rootPids: number[];
  record: TerminalWorkerRecord;
  inspector: TerminalWorkerProcessInspector;
}

const BIRTH_TIME = "Mon Jan  1 00:00:00 2026";
const REUSED_BIRTH_TIME = "Tue Jan  2 00:00:00 2026";

function buildWorkload(options: {
  totalProcesses: number;
  rootCount: number;
  descendantsPerRoot: number;
  seed: number;
}): Workload {
  const { totalProcesses, rootCount, descendantsPerRoot, seed } = options;
  const rand = mulberry32(seed);
  const snapshot: ProcessTableEntry[] = [{ pid: 1, ppid: 0, startedAt: BIRTH_TIME, sessionId: 1 }];
  const rootPids: number[] = [];
  const terminals: TerminalWorkerRecord["terminals"] = [];
  const liveRootBirths = new Map<number, string>();
  const envByPid = new Map<number, string[]>();

  let nextPid = 10_000;

  // Build roots and their subtrees (mix of live owned roots, gone session roots, and reused pids)
  for (let r = 0; r < rootCount; r += 1) {
    const rootPid = nextPid++;
    const terminalId = `term-${r}`;
    rootPids.push(rootPid);
    terminals.push({ id: terminalId, pid: rootPid, startedAt: BIRTH_TIME });

    const kind = r % 10;
    const isGoneRoot = kind === 8;
    const isReusedRoot = kind === 9;

    if (!isGoneRoot) {
      liveRootBirths.set(rootPid, BIRTH_TIME);
      snapshot.push({
        pid: rootPid,
        ppid: 1,
        startedAt: isReusedRoot ? REUSED_BIRTH_TIME : BIRTH_TIME,
        sessionId: rootPid,
      });
    }

    const subtreePids: number[] = [rootPid];
    for (let d = 0; d < descendantsPerRoot; d += 1) {
      const pid = nextPid++;
      // Mix deep chains, wide fanout, and reparented session orphans
      const isOrphan = d % 7 === 0;
      const parentPid = isOrphan ? 1 : subtreePids[Math.floor(rand() * subtreePids.length)]!;
      snapshot.push({
        pid,
        ppid: parentPid,
        startedAt: BIRTH_TIME,
        sessionId: isOrphan || d % 3 === 0 ? rootPid : pid,
      });
      subtreePids.push(pid);

      if (isGoneRoot) {
        if (d % 5 === 0) {
          envByPid.set(pid, [`PASEO_TERMINAL_ID=other-${r}`]);
        } else {
          envByPid.set(pid, [`PASEO_TERMINAL_ID=${terminalId}`, "PATH=/usr/bin"]);
        }
      }
    }
  }

  // Fill remaining process table entries with unrelated system processes
  let unrelatedPid = 500_000;
  while (snapshot.length < totalProcesses) {
    const pid = unrelatedPid++;
    const ppid = snapshot.length > 5 && rand() > 0.25 ? pid - 1 - Math.floor(rand() * 4) : 1;
    snapshot.push({
      pid,
      ppid: ppid >= 500_000 ? ppid : 1,
      startedAt: BIRTH_TIME,
      sessionId: pid,
    });
  }

  // Deterministic Fisher-Yates shuffle so roots/descendants are spread across the table
  for (let i = snapshot.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = snapshot[i]!;
    snapshot[i] = snapshot[j]!;
    snapshot[j] = tmp;
  }

  const record: TerminalWorkerRecord = {
    recordId: `bench-${totalProcesses}-${rootCount}`,
    bootId: "bench-boot",
    createdAt: "2026-01-01T00:00:00.000Z",
    identity: { startedAt: BIRTH_TIME, commandLine: "node terminal-worker" },
    protocolVersion: 1,
    paseoVersion: "0.0.0-bench",
    socketPath: "/tmp/bench.sock",
    secret: "bench-secret",
    pid: 42,
    terminals,
  };

  const inspector: TerminalWorkerProcessInspector = {
    reportsSessions: true,
    reportsBirthTimes: true,
    inspect: async (pid) => {
      const startedAt = liveRootBirths.get(pid);
      if (startedAt) {
        return { status: "alive", snapshot: { pid, startedAt, commandLine: "sh" } };
      }
      return { status: "not-found" };
    },
    // Return a fresh array each call so WeakMap index construction is timed honestly per reap pass.
    listProcesses: async () => snapshot.slice(),
    readEnvironment: async (pid) => envByPid.get(pid) ?? null,
  };

  return { snapshot, rootPids, record, inspector };
}

function benchSync(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i += 1) fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

async function benchAsync(
  fn: () => Promise<unknown>,
  warmup: number,
  runs: number,
): Promise<number> {
  for (let i = 0; i < warmup; i += 1) await fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    await fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

interface Scenario {
  name: string;
  totalProcesses: number;
  rootCount: number;
  descendantsPerRoot: number;
  seed: number;
  warmup: number;
  runs: number;
}

const scenarios: Scenario[] = [
  {
    name: "5k procs x 50 roots (12 desc/root)",
    totalProcesses: 5_000,
    rootCount: 50,
    descendantsPerRoot: 12,
    seed: 101,
    warmup: 2,
    runs: 7,
  },
  {
    name: "5k procs x 100 roots (12 desc/root)",
    totalProcesses: 5_000,
    rootCount: 100,
    descendantsPerRoot: 12,
    seed: 202,
    warmup: 2,
    runs: 7,
  },
  {
    name: "10k procs x 50 roots (20 desc/root)",
    totalProcesses: 10_000,
    rootCount: 50,
    descendantsPerRoot: 20,
    seed: 303,
    warmup: 2,
    runs: 5,
  },
  {
    name: "10k procs x 100 roots (20 desc/root)",
    totalProcesses: 10_000,
    rootCount: 100,
    descendantsPerRoot: 20,
    seed: 404,
    warmup: 1,
    runs: 5,
  },
  {
    name: "10k procs x 1 deep root (4k desc)",
    totalProcesses: 10_000,
    rootCount: 1,
    descendantsPerRoot: 4_000,
    seed: 505,
    warmup: 2,
    runs: 7,
  },
];

console.log("Server Terminal Worker Reaper Benchmark (median ms)");
console.log("=".repeat(96));

for (const scenario of scenarios) {
  const workload = buildWorkload(scenario);

  // 1. Equivalence + benchmark for collectDescendants across all roots (cold snapshot per run)
  const baseDescendants = workload.rootPids.map((pid) =>
    baselineCollectDescendants(workload.snapshot, pid),
  );
  const optDescendants = workload.rootPids.map((pid) => collectDescendants(workload.snapshot, pid));
  assert.deepEqual(
    optDescendants,
    baseDescendants,
    `collectDescendants equivalence failed for: ${scenario.name}`,
  );

  const descBaseMs = benchSync(
    () => {
      const fresh = workload.snapshot.slice();
      for (const pid of workload.rootPids) {
        baselineCollectDescendants(fresh, pid);
      }
    },
    scenario.warmup,
    scenario.runs,
  );
  const descOptMs = benchSync(
    () => {
      const fresh = workload.snapshot.slice();
      for (const pid of workload.rootPids) {
        collectDescendants(fresh, pid);
      }
    },
    scenario.warmup,
    scenario.runs,
  );
  const descSpeedup = descBaseMs / descOptMs;

  console.log(
    `[descendants] ${scenario.name.padEnd(36)} | base: ${descBaseMs.toFixed(2).padStart(8)}ms | opt: ${descOptMs.toFixed(2).padStart(7)}ms | ${descSpeedup.toFixed(1).padStart(6)}x`,
  );

  // 2. Equivalence + benchmark for collectTerminalCleanupCandidates
  const baseCandidates = await baselineCollectTerminalCleanupCandidates(
    workload.record,
    workload.inspector,
  );
  const optCandidates = await collectTerminalCleanupCandidates(workload.record, workload.inspector);
  assert.deepEqual(
    optCandidates,
    baseCandidates,
    `collectTerminalCleanupCandidates equivalence failed for: ${scenario.name}`,
  );

  const candBaseMs = await benchAsync(
    () => baselineCollectTerminalCleanupCandidates(workload.record, workload.inspector),
    scenario.warmup,
    scenario.runs,
  );
  const candOptMs = await benchAsync(
    () => collectTerminalCleanupCandidates(workload.record, workload.inspector),
    scenario.warmup,
    scenario.runs,
  );
  const candSpeedup = candBaseMs / candOptMs;

  console.log(
    `[candidates]  ${scenario.name.padEnd(36)} | base: ${candBaseMs.toFixed(2).padStart(8)}ms | opt: ${candOptMs.toFixed(2).padStart(7)}ms | ${candSpeedup.toFixed(1).padStart(6)}x`,
  );
}
