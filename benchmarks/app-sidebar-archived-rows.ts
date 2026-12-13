import assert from "node:assert/strict";
import path from "node:path";
import { mock } from "bun:test";

const appSrc = path.resolve(import.meta.dir, "../paseo/packages/app/src");

mock.module(path.join(appSrc, "components/sidebar/sidebar-metrics.ts"), () => ({
  sidebarItemHeight: () => 36,
  sidebarSectionHeight: () => 36,
}));

const { recordRowHeight } =
  await import("../paseo/packages/app/src/sidebar-archived-group/internal/rows.ts");

/** Exact pre-optimization `recordRowHeight` baseline. */
function baselineRecordRowHeight(
  heights: ReadonlyMap<string, number>,
  measured: { workspaceKey: string; height: number },
  rendered: readonly string[],
): ReadonlyMap<string, number> {
  const previous = heights.get(measured.workspaceKey);
  if (previous === measured.height) return heights;
  const kept =
    previous === undefined
      ? heights
      : new Map([...heights].filter(([key]) => rendered.includes(key)));
  return new Map(kept).set(measured.workspaceKey, measured.height);
}

function buildScenarioData(
  heightCount: number,
  renderedCount: number,
  measuredInRendered: boolean,
): {
  heights: Map<string, number>;
  rendered: string[];
  measured: { workspaceKey: string; height: number };
} {
  const heights = new Map<string, number>();
  for (let i = 0; i < heightCount; i += 1) {
    heights.set(`host:ws-${String(i).padStart(4, "0")}`, 36 + (i % 3) * 8);
  }

  const rendered: string[] = [];
  const step = Math.max(1, Math.floor(heightCount / Math.max(1, renderedCount)));
  for (let i = 0; i < heightCount && rendered.length < renderedCount; i += step) {
    rendered.push(`host:ws-${String(i).padStart(4, "0")}`);
  }
  // Reverse rendered order so insertion-order preservation is exercised.
  rendered.reverse();

  const targetKey = measuredInRendered
    ? rendered[Math.floor(rendered.length / 2)]!
    : `host:ws-${String(heightCount - 1).padStart(4, "0")}`;

  return {
    heights,
    rendered,
    measured: { workspaceKey: targetKey, height: 64 },
  };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

interface Scenario {
  name: string;
  heightCount: number;
  renderedCount: number;
  measuredInRendered: boolean;
  iterations: number;
  samples: number;
}

const scenarios: Scenario[] = [
  {
    name: "200 rows (100 rendered, height change)",
    heightCount: 200,
    renderedCount: 100,
    measuredInRendered: true,
    iterations: 200,
    samples: 7,
  },
  {
    name: "500 rows (250 rendered, height change)",
    heightCount: 500,
    renderedCount: 250,
    measuredInRendered: true,
    iterations: 60,
    samples: 7,
  },
  {
    name: "1,000 rows (500 rendered, height change)",
    heightCount: 1_000,
    renderedCount: 500,
    measuredInRendered: true,
    iterations: 20,
    samples: 7,
  },
  {
    name: "2,000 rows (1,000 rendered, height change)",
    heightCount: 2_000,
    renderedCount: 1_000,
    measuredInRendered: true,
    iterations: 10,
    samples: 7,
  },
  {
    name: "2,000 rows (1,000 rendered, off-screen key changed)",
    heightCount: 2_000,
    renderedCount: 1_000,
    measuredInRendered: false,
    iterations: 10,
    samples: 7,
  },
];

console.log("App sidebar-archived-group recordRowHeight benchmark (baseline vs optimized)\n");

for (const scenario of scenarios) {
  const { heights, rendered, measured } = buildScenarioData(
    scenario.heightCount,
    scenario.renderedCount,
    scenario.measuredInRendered,
  );

  const baselineResult = baselineRecordRowHeight(heights, measured, rendered);
  const optimizedResult = recordRowHeight(heights, measured, rendered);
  assert.deepEqual(
    [...optimizedResult.entries()],
    [...baselineResult.entries()],
    `Equivalence mismatch for scenario: ${scenario.name}`,
  );

  // Warmup
  for (let i = 0; i < 3; i += 1) {
    baselineRecordRowHeight(heights, measured, rendered);
    recordRowHeight(heights, measured, rendered);
  }

  const baselineSamples: number[] = [];
  const optimizedSamples: number[] = [];

  const timeFn = (fn: typeof recordRowHeight): number => {
    const start = performance.now();
    let totalSize = 0;
    for (let i = 0; i < scenario.iterations; i += 1) {
      totalSize += fn(heights, measured, rendered).size;
    }
    const elapsed = performance.now() - start;
    assert.equal(totalSize, baselineResult.size * scenario.iterations);
    return elapsed / scenario.iterations;
  };

  for (let s = 0; s < scenario.samples; s += 1) {
    if (s % 2 === 0) {
      baselineSamples.push(timeFn(baselineRecordRowHeight));
      optimizedSamples.push(timeFn(recordRowHeight));
    } else {
      optimizedSamples.push(timeFn(recordRowHeight));
      baselineSamples.push(timeFn(baselineRecordRowHeight));
    }
  }

  const baselineMs = median(baselineSamples);
  const optimizedMs = median(optimizedSamples);
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);

  console.log(
    `${scenario.name} (kept=${baselineResult.size}): baseline=${baselineMs.toFixed(4)}ms optimized=${optimizedMs.toFixed(4)}ms speedup=${speedup.toFixed(2)}x`,
  );
}
