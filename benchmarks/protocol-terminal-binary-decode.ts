import assert from "node:assert/strict";
import {
  TerminalStreamResizeSchema,
  decodeTerminalResizePayload,
  decodeTerminalSnapshotPayload,
  encodeTerminalResizePayload,
  encodeTerminalSnapshotPayload,
} from "../paseo/packages/protocol/src/binary-frames/terminal.ts";
import {
  TerminalStateSchema,
  type TerminalCell,
  type TerminalState,
} from "../paseo/packages/protocol/src/messages.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementations (Zod safeParse)
// ---------------------------------------------------------------------------

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function decodeJsonPayload(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(textDecoder.decode(bytes));
  } catch {
    return null;
  }
}

function baselineDecodeTerminalSnapshotPayload(bytes: Uint8Array): TerminalState | null {
  const parsed = decodeJsonPayload(bytes);
  const result = TerminalStateSchema.safeParse(parsed);
  return result.success ? result.data : null;
}

function baselineDecodeTerminalResizePayload(
  bytes: Uint8Array,
): { rows: number; cols: number; intent?: "claim" | "update" } | null {
  const parsed = decodeJsonPayload(bytes);
  const result = TerminalStreamResizeSchema.safeParse(parsed);
  return result.success ? result.data : null;
}

// ---------------------------------------------------------------------------
// Synthetic workload generators
// ---------------------------------------------------------------------------

function makeCellRow(cols: number, seed: number): TerminalCell[] {
  return Array.from({ length: cols }, (_, c): TerminalCell => {
    const idx = seed + c;
    if (idx % 13 === 0) {
      return {
        char: "W",
        fg: 0xff8800,
        bg: 0x101820,
        fgMode: 2,
        bgMode: 2,
        bold: true,
        italic: false,
        underline: true,
      };
    }
    if (idx % 5 === 0) {
      return {
        char: "x",
        fg: 2,
        fgMode: 1,
        bold: true,
      };
    }
    if (idx % 17 === 0) {
      return {
        char: "d",
        dim: true,
        inverse: false,
        strikethrough: false,
      };
    }
    return { char: " " };
  });
}

function makeSnapshot(rows: number, cols: number, scrollbackRows: number): TerminalState {
  const grid: TerminalCell[][] = Array.from({ length: rows }, (_, r) =>
    makeCellRow(cols, r * cols),
  );
  const scrollback: TerminalCell[][] = Array.from({ length: scrollbackRows }, (_, r) =>
    makeCellRow(cols, (rows + r) * cols),
  );
  return {
    rows,
    cols,
    grid,
    scrollback,
    cursor: { row: rows - 1, col: Math.min(12, cols - 1), style: "block", blink: true },
    title: "zsh — maci0/paseo-bun",
    gridWrapped: Array.from({ length: rows }, (_, r) => r % 4 === 0),
    scrollbackWrapped: Array.from({ length: scrollbackRows }, (_, r) => r % 6 === 0),
  };
}

function makeSnapshotWithUnknownKeys(rows: number, cols: number): Uint8Array {
  const base = makeSnapshot(rows, cols, 0);
  const augmented = {
    ...base,
    unknownTopLevel: "strip-me",
    cursor: { ...base.cursor, unknownCursorField: 42 },
    grid: base.grid.map((row, r) =>
      row.map((cell, c) => ((r + c) % 4 === 0 ? { ...cell, futureFlag: true } : cell)),
    ),
  };
  return textEncoder.encode(JSON.stringify(augmented));
}

// ---------------------------------------------------------------------------
// Payloads
// ---------------------------------------------------------------------------

const snapshot24x80 = makeSnapshot(24, 80, 0);
const snapshot24x80Bytes = encodeTerminalSnapshotPayload(snapshot24x80);

const snapshot50x200Scrollback = makeSnapshot(50, 200, 1000);
const snapshot50x200ScrollbackBytes = encodeTerminalSnapshotPayload(snapshot50x200Scrollback);

const snapshot24x80ExtraBytes = makeSnapshotWithUnknownKeys(24, 80);

const resizePayloads: Uint8Array[] = [
  encodeTerminalResizePayload({ rows: 24, cols: 80, intent: "claim" }),
  encodeTerminalResizePayload({ rows: 40, cols: 120, intent: "update" }),
  encodeTerminalResizePayload({ rows: 50, cols: 200 }),
  textEncoder.encode(JSON.stringify({ rows: 30, cols: 100, intent: "update", extra: "ignored" })),
];

// ---------------------------------------------------------------------------
// Equivalence verification
// ---------------------------------------------------------------------------

function verifyEquivalence(): void {
  assert.deepEqual(
    decodeTerminalSnapshotPayload(snapshot24x80Bytes),
    baselineDecodeTerminalSnapshotPayload(snapshot24x80Bytes),
    "24x80 snapshot mismatch",
  );
  assert.deepEqual(
    decodeTerminalSnapshotPayload(snapshot50x200ScrollbackBytes),
    baselineDecodeTerminalSnapshotPayload(snapshot50x200ScrollbackBytes),
    "50x200 + 1000 scrollback snapshot mismatch",
  );
  assert.deepEqual(
    decodeTerminalSnapshotPayload(snapshot24x80ExtraBytes),
    baselineDecodeTerminalSnapshotPayload(snapshot24x80ExtraBytes),
    "24x80 snapshot with unknown keys mismatch",
  );

  for (let i = 0; i < resizePayloads.length; i += 1) {
    const payload = resizePayloads[i]!;
    assert.deepEqual(
      decodeTerminalResizePayload(payload),
      baselineDecodeTerminalResizePayload(payload),
      `resize payload #${i} mismatch`,
    );
  }

  const invalidResizes = [
    '{"rows":0,"cols":80}',
    '{"rows":24,"cols":9007199254740992}',
    '{"rows":1e309,"cols":80}',
    '{"rows":24,"cols":80,"intent":"invalid"}',
    "{bad json",
  ];
  for (const json of invalidResizes) {
    const bytes = textEncoder.encode(json);
    assert.deepEqual(
      decodeTerminalResizePayload(bytes),
      baselineDecodeTerminalResizePayload(bytes),
      `invalid resize mismatch: ${json}`,
    );
  }

  const invalidSnapshots = [
    '{"rows":1,"cols":1,"grid":[[{"char":"A","fg":1e309}]],"scrollback":[],"cursor":{"row":0,"col":0}}',
    '{"rows":1,"cols":1,"grid":[[{"char":"A","bold":1}]],"scrollback":[],"cursor":{"row":0,"col":0}}',
    '{"rows":1,"cols":1,"grid":[[{"char":"A"}]],"scrollback":[],"cursor":{"row":0,"col":0,"style":"beam"}}',
    "{bad json",
  ];
  for (const json of invalidSnapshots) {
    const bytes = textEncoder.encode(json);
    assert.deepEqual(
      decodeTerminalSnapshotPayload(bytes),
      baselineDecodeTerminalSnapshotPayload(bytes),
      `invalid snapshot mismatch: ${json}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Paired benchmark harness
// ---------------------------------------------------------------------------

interface BenchCase {
  name: string;
  warmup: number;
  rounds: number;
  baseline: () => number;
  optimized: () => number;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function runPairedBench(c: BenchCase): {
  baselineMs: number;
  optimizedMs: number;
  speedup: number;
} {
  for (let i = 0; i < c.warmup; i += 1) {
    c.baseline();
    c.optimized();
  }

  const baseTimes: number[] = [];
  const optTimes: number[] = [];

  for (let r = 0; r < c.rounds; r += 1) {
    if (r % 2 === 0) {
      const t0 = performance.now();
      const bRes = c.baseline();
      const t1 = performance.now();
      const oRes = c.optimized();
      const t2 = performance.now();
      assert.equal(oRes, bRes, `result checksum mismatch in ${c.name}`);
      baseTimes.push(t1 - t0);
      optTimes.push(t2 - t1);
    } else {
      const t0 = performance.now();
      const oRes = c.optimized();
      const t1 = performance.now();
      const bRes = c.baseline();
      const t2 = performance.now();
      assert.equal(oRes, bRes, `result checksum mismatch in ${c.name}`);
      optTimes.push(t1 - t0);
      baseTimes.push(t2 - t1);
    }
  }

  const baselineMs = median(baseTimes);
  const optimizedMs = median(optTimes);
  return { baselineMs, optimizedMs, speedup: baselineMs / optimizedMs };
}

const cases: BenchCase[] = [
  {
    name: "snapshot 24x80 (100x)",
    warmup: 2,
    rounds: 7,
    baseline: () => {
      let acc = 0;
      for (let i = 0; i < 100; i += 1) {
        const res = baselineDecodeTerminalSnapshotPayload(snapshot24x80Bytes);
        if (res) acc += res.rows + res.grid.length;
      }
      return acc;
    },
    optimized: () => {
      let acc = 0;
      for (let i = 0; i < 100; i += 1) {
        const res = decodeTerminalSnapshotPayload(snapshot24x80Bytes);
        if (res) acc += res.rows + res.grid.length;
      }
      return acc;
    },
  },
  {
    name: "snapshot 50x200 + 1000 scrollback (5x)",
    warmup: 2,
    rounds: 7,
    baseline: () => {
      let acc = 0;
      for (let i = 0; i < 5; i += 1) {
        const res = baselineDecodeTerminalSnapshotPayload(snapshot50x200ScrollbackBytes);
        if (res) acc += res.rows + res.scrollback.length;
      }
      return acc;
    },
    optimized: () => {
      let acc = 0;
      for (let i = 0; i < 5; i += 1) {
        const res = decodeTerminalSnapshotPayload(snapshot50x200ScrollbackBytes);
        if (res) acc += res.rows + res.scrollback.length;
      }
      return acc;
    },
  },
  {
    name: "snapshot 24x80 unknown-key strip (100x)",
    warmup: 2,
    rounds: 7,
    baseline: () => {
      let acc = 0;
      for (let i = 0; i < 100; i += 1) {
        const res = baselineDecodeTerminalSnapshotPayload(snapshot24x80ExtraBytes);
        if (res) acc += res.rows + res.grid.length;
      }
      return acc;
    },
    optimized: () => {
      let acc = 0;
      for (let i = 0; i < 100; i += 1) {
        const res = decodeTerminalSnapshotPayload(snapshot24x80ExtraBytes);
        if (res) acc += res.rows + res.grid.length;
      }
      return acc;
    },
  },
  {
    name: "resize frames (10k)",
    warmup: 3,
    rounds: 9,
    baseline: () => {
      let acc = 0;
      for (let i = 0; i < 10_000; i += 1) {
        const res = baselineDecodeTerminalResizePayload(resizePayloads[i & 3]!);
        if (res) acc += res.rows + res.cols;
      }
      return acc;
    },
    optimized: () => {
      let acc = 0;
      for (let i = 0; i < 10_000; i += 1) {
        const res = decodeTerminalResizePayload(resizePayloads[i & 3]!);
        if (res) acc += res.rows + res.cols;
      }
      return acc;
    },
  },
];

function main(): void {
  verifyEquivalence();
  console.log("Protocol Terminal Binary Decode Benchmark (paired median ms)");
  console.log(
    `Payloads: 24x80=${(snapshot24x80Bytes.byteLength / 1024).toFixed(1)} KiB, ` +
      `50x200+1000sb=${(snapshot50x200ScrollbackBytes.byteLength / (1024 * 1024)).toFixed(2)} MiB`,
  );
  console.log("=".repeat(92));
  for (const c of cases) {
    const { baselineMs, optimizedMs, speedup } = runPairedBench(c);
    console.log(
      `${c.name.padEnd(40)} | baseline ${baselineMs.toFixed(2).padStart(8)} ms | optimized ${optimizedMs.toFixed(2).padStart(8)} ms | ${speedup.toFixed(2)}x`,
    );
  }
}

main();
