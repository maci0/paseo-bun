import assert from "node:assert/strict";
import {
  groupAndSortRowSizes,
  sortReplicaRows,
  type ReplicaHostIndex,
  type ReplicaRow,
  type ReplicaRowKind,
  type ReplicaRowSize,
} from "../paseo/packages/app/src/runtime/replica-cache/row-store.web.ts";

const ALL_KINDS: readonly ReplicaRowKind[] = [
  "agent",
  "checkpoint",
  "project",
  "timeline",
  "workspace",
];

/** Exact pre-optimization `readIndex()` sort+group from row-store.web.ts. */
function baselineCompareRowKeys(left: ReplicaRowSize, right: ReplicaRowSize): number {
  if (left.serverId !== right.serverId) return left.serverId < right.serverId ? -1 : 1;
  if (left.kind !== right.kind) return left.kind < right.kind ? -1 : 1;
  if (left.id !== right.id) return left.id < right.id ? -1 : 1;
  return 0;
}

function baselineGroupAndSortRowSizes(rows: readonly ReplicaRowSize[]): ReplicaHostIndex[] {
  const hosts = new Map<string, ReplicaRowSize[]>();
  for (const row of rows.slice().sort(baselineCompareRowKeys)) {
    const hostRows = hosts.get(row.serverId) ?? [];
    hostRows.push(row);
    hosts.set(row.serverId, hostRows);
  }
  return Array.from(hosts, ([serverId, hostRows]) => ({ serverId, rows: hostRows }));
}

/** Exact pre-optimization `read()` sort from row-store.web.ts. */
function baselineSortReplicaRows(rows: readonly ReplicaRow[]): ReplicaRow[] {
  return rows
    .slice()
    .sort((left, right) =>
      left.kind === right.kind
        ? left.id.localeCompare(right.id)
        : left.kind.localeCompare(right.kind),
    );
}

interface IndexScenario {
  name: string;
  rowCount: number;
  hostCount: number;
  kindCount: number;
  runs: number;
}

interface ReadScenario {
  name: string;
  rowCount: number;
  kindCount: number;
  unicodeRatio: number;
  preSortedPerKind?: boolean;
  runs: number;
}

function buildRowSizes(scenario: IndexScenario): ReplicaRowSize[] {
  const rows: ReplicaRowSize[] = [];
  let state = 0x9e3779b9;
  for (let i = 0; i < scenario.rowCount; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const hostIndex = state % scenario.hostCount;
    const kind = ALL_KINDS[(state >>> 8) % scenario.kindCount]!;
    const idNum = (state >>> 11) ^ i;
    rows.push({
      serverId: `host-${String(hostIndex).padStart(3, "0")}`,
      kind,
      id: `${kind}-${String(idNum >>> 0).padStart(10, "0")}`,
      bytes: ((state >>> 4) % 16384) + 64,
    });
  }
  return rows;
}

function buildReplicaRows(scenario: ReadScenario): ReplicaRow[] {
  if (scenario.preSortedPerKind) {
    // Simulates IndexedDB getAll(IDBKeyRange) returning each kind in ascending id order,
    // with kinds requested in non-alphabetical order.
    const requestKinds: ReplicaRowKind[] = [
      "workspace",
      "agent",
      "timeline",
      "checkpoint",
      "project",
    ].slice(0, scenario.kindCount);
    const perKind = Math.floor(scenario.rowCount / requestKinds.length);
    const rows: ReplicaRow[] = [];
    for (const kind of requestKinds) {
      for (let i = 0; i < perKind; i += 1) {
        rows.push({
          serverId: "host-000",
          kind,
          id: `${kind}-${String(i).padStart(8, "0")}`,
          payload: "{}",
        });
      }
    }
    return rows;
  }

  const unicodePrefixes = ["éclair", "äpfel", "zürich", "café", "naïve", "über", "résumé", "中"];
  const rows: ReplicaRow[] = [];
  let state = 0x85ebca6b;
  for (let i = 0; i < scenario.rowCount; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const kind = ALL_KINDS[(state >>> 8) % scenario.kindCount]!;
    const useUnicode = (state & 0xff) / 256 < scenario.unicodeRatio;
    const idNum = ((state >>> 12) ^ i) >>> 0;
    const id = useUnicode
      ? `${unicodePrefixes[state % unicodePrefixes.length]}-${String(idNum).padStart(8, "0")}`
      : `${kind}-${String(idNum).padStart(10, "0")}`;
    rows.push({
      serverId: "host-000",
      kind,
      id,
      payload: "{}",
    });
  }
  return rows;
}

function measureMedian(runs: number, fn: () => unknown): number {
  fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

function formatSpeedup(baseMs: number, optMs: number): string {
  return `${(baseMs / Math.max(optMs, 1e-6)).toFixed(2)}x`;
}

const indexScenarios: IndexScenario[] = [
  {
    name: "10k rows, 8 hosts, 5 kinds",
    rowCount: 10_000,
    hostCount: 8,
    kindCount: 5,
    runs: 9,
  },
  {
    name: "50k rows, 16 hosts, 5 kinds",
    rowCount: 50_000,
    hostCount: 16,
    kindCount: 5,
    runs: 7,
  },
  {
    name: "100k rows, 32 hosts, 5 kinds",
    rowCount: 100_000,
    hostCount: 32,
    kindCount: 5,
    runs: 5,
  },
  {
    name: "100k rows, 1k hosts (many small groups), 5 kinds",
    rowCount: 100_000,
    hostCount: 1_000,
    kindCount: 5,
    runs: 5,
  },
];

const readScenarios: ReadScenario[] = [
  {
    name: "50k rows, 5 kinds (IndexedDB getAll order)",
    rowCount: 50_000,
    kindCount: 5,
    unicodeRatio: 0,
    preSortedPerKind: true,
    runs: 7,
  },
  {
    name: "100k rows, 5 kinds (IndexedDB getAll order)",
    rowCount: 100_000,
    kindCount: 5,
    unicodeRatio: 0,
    preSortedPerKind: true,
    runs: 5,
  },
  {
    name: "10k rows, 5 kinds (random, 10% Unicode)",
    rowCount: 10_000,
    kindCount: 5,
    unicodeRatio: 0.1,
    runs: 7,
  },
  {
    name: "50k rows, 5 kinds (random, 10% Unicode)",
    rowCount: 50_000,
    kindCount: 5,
    unicodeRatio: 0.1,
    runs: 5,
  },
  {
    name: "100k rows, 5 kinds (random, 10% Unicode)",
    rowCount: 100_000,
    kindCount: 5,
    unicodeRatio: 0.1,
    runs: 3,
  },
];

console.log("=== Replica Cache Row-Store: groupAndSortRowSizes (readIndex) ===");
for (const scenario of indexScenarios) {
  const rows = buildRowSizes(scenario);
  const expected = baselineGroupAndSortRowSizes(rows);
  const actual = groupAndSortRowSizes(rows);
  assert.deepEqual(actual, expected, `readIndex mismatch: ${scenario.name}`);

  const baseMs = measureMedian(scenario.runs, () => baselineGroupAndSortRowSizes(rows));
  const optMs = measureMedian(scenario.runs, () => groupAndSortRowSizes(rows));
  console.log(
    `${scenario.name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)}) [hosts=${actual.length}]`,
  );
}

console.log("\n=== Replica Cache Row-Store: sortReplicaRows (read) ===");
for (const scenario of readScenarios) {
  const rows = buildReplicaRows(scenario);
  const expected = baselineSortReplicaRows(rows);
  const actual = sortReplicaRows(rows);
  assert.deepEqual(actual, expected, `read mismatch: ${scenario.name}`);

  const baseMs = measureMedian(scenario.runs, () => baselineSortReplicaRows(rows));
  const optMs = measureMedian(scenario.runs, () => sortReplicaRows(rows));
  console.log(
    `${scenario.name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)}) [rows=${actual.length}]`,
  );
}
