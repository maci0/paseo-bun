import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import type { WorkspaceLabelDefinition } from "../paseo/packages/protocol/src/workspace-labels.ts";
import {
  WorkspaceLabelSequence,
  type WorkspaceLabelChange,
  type WorkspaceLabelCursor,
  type WorkspaceLabelSync,
} from "../paseo/packages/server/src/server/workspace-labels/internal/sequence.ts";

interface SequencedChange {
  generation: string;
  seq: number;
  change: WorkspaceLabelChange;
}

class BaselineWorkspaceLabelSequence {
  private headSeq = 0;
  private readonly journal: SequencedChange[] = [];

  constructor(
    private readonly generation: string,
    private readonly journalLimit = 256,
  ) {}

  publish(change: WorkspaceLabelChange): void {
    const entry = { generation: this.generation, seq: ++this.headSeq, change };
    this.journal.push(entry);
    if (this.journal.length > this.journalLimit) this.journal.shift();
  }

  async synchronize(
    readSnapshot: () => Promise<WorkspaceLabelDefinition[]>,
    cursor?: WorkspaceLabelCursor,
  ): Promise<WorkspaceLabelSync> {
    const oldestSeq = this.journal[0]?.seq ?? this.headSeq + 1;
    const canCatchUp =
      cursor?.generation === this.generation &&
      cursor.afterSeq <= this.headSeq &&
      cursor.afterSeq >= oldestSeq - 1;
    if (!canCatchUp) {
      return {
        labels: await readSnapshot(),
        sync: {
          mode: "snapshot",
          generation: this.generation,
          headSeq: this.headSeq,
          removals: [],
        },
      };
    }

    const changes = this.journal.filter((entry) => entry.seq > cursor.afterSeq);
    const upserts = new Map<string, WorkspaceLabelDefinition>();
    const removals = new Map<string, { name: string; seq: number }>();
    for (const entry of changes) {
      if (entry.change.kind === "remove") {
        const key = entry.change.name.toLowerCase();
        const wasCreatedDuringCatchUp = upserts.delete(key);
        if (!wasCreatedDuringCatchUp) {
          removals.set(key, { name: entry.change.name, seq: entry.seq });
        }
        continue;
      }
      if (entry.change.previousName) {
        const previousKey = entry.change.previousName.toLowerCase();
        const wasCreatedDuringCatchUp = upserts.delete(previousKey);
        if (!wasCreatedDuringCatchUp) {
          removals.set(previousKey, {
            name: entry.change.previousName,
            seq: entry.seq,
          });
        }
      }
      removals.delete(entry.change.label.name.toLowerCase());
      upserts.set(entry.change.label.name.toLowerCase(), entry.change.label);
    }
    return {
      labels: [...upserts.values()],
      sync: {
        mode: "changes",
        generation: this.generation,
        headSeq: this.headSeq,
        removals: [...removals.values()],
      },
    };
  }
}

const COLORS = ["red", "sky", "amber", "emerald", "violet", "teal"] as const;

function buildChanges(count: number): WorkspaceLabelChange[] {
  const changes = Array.from<WorkspaceLabelChange>({ length: count });
  for (let i = 0; i < count; i += 1) {
    const slot = i % 48;
    const color = COLORS[i % COLORS.length]!;
    const mode = i % 6;
    if (mode === 0 || mode === 1) {
      changes[i] = { kind: "upsert", label: { name: `Label-${slot}`, color } };
    } else if (mode === 2) {
      changes[i] = {
        kind: "upsert",
        label: { name: `Label-${(slot + 7) % 48}`, color },
        previousName: `Label-${slot}`,
      };
    } else if (mode === 3) {
      changes[i] = {
        kind: "upsert",
        label: { name: `LABEL-${slot}`, color },
        previousName: `Label-${slot}`,
      };
    } else if (mode === 4) {
      changes[i] = { kind: "remove", name: `label-${slot}` };
    } else {
      changes[i] = { kind: "upsert", label: { name: `Label-${slot}`, color } };
    }
  }
  return changes;
}

function benchSync(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i += 1) fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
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

async function main() {
  const snapshot: WorkspaceLabelDefinition[] = [{ name: "Fallback", color: "sky" }];
  const readSnapshot = async () => snapshot;
  const changes50k = buildChanges(50_000);
  const changes1k = buildChanges(1_000);

  // Equivalence verification across wraparound + head/1-delta/mid/full/expired cursors
  {
    const limit = 256;
    const opt = new WorkspaceLabelSequence(limit);
    const init = await opt.synchronize(readSnapshot);
    const gen = init.sync.generation;
    const base = new BaselineWorkspaceLabelSequence(gen, limit);

    for (const change of changes1k) {
      opt.publish(change);
      base.publish(change);
    }

    const headSeq = changes1k.length;
    const oldestSeq = headSeq - limit + 1;
    const cursors: Array<WorkspaceLabelCursor | undefined> = [
      undefined,
      { generation: "wrong", afterSeq: headSeq },
      { generation: gen, afterSeq: 0 },
      { generation: gen, afterSeq: oldestSeq - 2 },
      { generation: gen, afterSeq: oldestSeq - 1 },
      { generation: gen, afterSeq: oldestSeq },
      { generation: gen, afterSeq: headSeq - 64 },
      { generation: gen, afterSeq: headSeq - 8 },
      { generation: gen, afterSeq: headSeq - 1 },
      { generation: gen, afterSeq: headSeq },
      { generation: gen, afterSeq: headSeq + 1 },
    ];

    for (const cursor of cursors) {
      const actual = await opt.synchronize(readSnapshot, cursor);
      const expected = await base.synchronize(readSnapshot, cursor);
      assert.deepEqual(actual, expected, `Mismatch for cursor ${JSON.stringify(cursor)}`);
    }
  }

  console.log("Server WorkspaceLabelSequence Benchmark (median ms)");
  console.log("=".repeat(96));

  // 1. publish() throughput with journalLimit = 256 and 1024
  for (const limit of [256, 1024] as const) {
    const label = `publish x50k (limit=${limit})`;
    const baseMs = benchSync(
      () => {
        const seq = new BaselineWorkspaceLabelSequence("gen", limit);
        for (let i = 0; i < changes50k.length; i += 1) {
          seq.publish(changes50k[i]!);
        }
      },
      1,
      5,
    );
    const optMs = benchSync(
      () => {
        const seq = new WorkspaceLabelSequence(limit);
        for (let i = 0; i < changes50k.length; i += 1) {
          seq.publish(changes50k[i]!);
        }
      },
      2,
      7,
    );
    const speedup = baseMs / optMs;
    console.log(
      `${label.padEnd(42)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
        .toFixed(2)
        .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
    );
  }

  // 2. synchronize() latency on wrapped 256-entry journal
  const limit = 256;
  const optSeq = new WorkspaceLabelSequence(limit);
  const init = await optSeq.synchronize(readSnapshot);
  const gen = init.sync.generation;
  const baseSeq = new BaselineWorkspaceLabelSequence(gen, limit);

  for (const change of changes1k) {
    optSeq.publish(change);
    baseSeq.publish(change);
  }
  const headSeq = changes1k.length;

  const syncScenarios: Array<{ label: string; afterSeq: number; calls: number }> = [
    { label: "synchronize head cursor (Δ=0, x50k)", afterSeq: headSeq, calls: 50_000 },
    { label: "synchronize 1-delta (Δ=1, x50k)", afterSeq: headSeq - 1, calls: 50_000 },
    { label: "synchronize small delta (Δ=8, x20k)", afterSeq: headSeq - 8, calls: 20_000 },
    { label: "synchronize full window (Δ=256, x5k)", afterSeq: headSeq - 256, calls: 5_000 },
  ];

  for (const scenario of syncScenarios) {
    const cursor: WorkspaceLabelCursor = { generation: gen, afterSeq: scenario.afterSeq };
    const expected = await baseSeq.synchronize(readSnapshot, cursor);
    const actual = await optSeq.synchronize(readSnapshot, cursor);
    assert.deepEqual(actual, expected, `Mismatch for ${scenario.label}`);

    const baseMs = await benchAsync(
      async () => {
        let count = 0;
        for (let i = 0; i < scenario.calls; i += 1) {
          const res = await baseSeq.synchronize(readSnapshot, cursor);
          count += res.labels.length;
        }
        return count;
      },
      1,
      5,
    );
    const optMs = await benchAsync(
      async () => {
        let count = 0;
        for (let i = 0; i < scenario.calls; i += 1) {
          const res = await optSeq.synchronize(readSnapshot, cursor);
          count += res.labels.length;
        }
        return count;
      },
      2,
      7,
    );
    const speedup = baseMs / optMs;
    console.log(
      `${scenario.label.padEnd(42)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
        .toFixed(2)
        .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
    );
  }
}

await main();
