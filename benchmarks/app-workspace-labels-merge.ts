import assert from "node:assert/strict";
import {
  type HostLabelCatalog,
  mergeWorkspaceLabelCatalogs,
} from "../paseo/packages/app/src/workspace-labels/internal/merge";
import {
  WORKSPACE_LABEL_COLORS,
  type WorkspaceLabelDefinition,
  workspaceLabelKey,
} from "../paseo/packages/protocol/src/workspace-labels";

/** Exact pre-optimization `mergeWorkspaceLabelCatalogs` baseline. */
function baselineMergeWorkspaceLabelCatalogs(input: {
  catalogs: readonly HostLabelCatalog[];
  targetServerId?: string;
}): WorkspaceLabelDefinition[] {
  const ordered = [...input.catalogs].sort((left, right) => {
    if (left.serverId === input.targetServerId) return -1;
    if (right.serverId === input.targetServerId) return 1;
    return left.serverId.localeCompare(right.serverId);
  });
  const merged = new Map<string, WorkspaceLabelDefinition>();
  for (const catalog of ordered) {
    for (const label of catalog.labels) {
      const key = workspaceLabelKey(label.name);
      if (!merged.has(key)) merged.set(key, label);
    }
  }
  return [...merged.values()].sort((left, right) =>
    left.name.localeCompare(right.name, undefined, { sensitivity: "base" }),
  );
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PREFIXES = [
  "alpha",
  "Beta",
  "café",
  "cafe",
  "delta",
  "Epic",
  "fix",
  "hotfix",
  "infra",
  "ops",
  "perf",
  "release",
  "résumé",
  "resume",
  "security",
  "triage",
  "urgent",
  "workflow",
];

function buildCatalogs(
  hostCount: number,
  labelsPerHost: number,
  seed: number,
): { catalogs: HostLabelCatalog[]; targetServerId: string } {
  const rand = createMulberry32(seed);
  const catalogs: HostLabelCatalog[] = [];
  const sharedPoolSize = Math.max(10, Math.floor(labelsPerHost * 0.4));

  for (let h = 0; h < hostCount; h += 1) {
    const serverId = `host-${String(hostCount - h).padStart(2, "0")}`;
    const labels: WorkspaceLabelDefinition[] = [];
    for (let i = 0; i < labelsPerHost; i += 1) {
      const prefix = PREFIXES[Math.floor(rand() * PREFIXES.length)]!;
      const isShared = rand() < 0.4;
      const id = isShared ? Math.floor(rand() * sharedPoolSize) : h * labelsPerHost + i;
      const casingVariant = Math.floor(rand() * 3);
      let formattedPrefix = prefix;
      if (casingVariant === 0) {
        formattedPrefix = prefix.toLowerCase();
      } else if (casingVariant === 1) {
        formattedPrefix = prefix.toUpperCase();
      }
      const color = WORKSPACE_LABEL_COLORS[(h + i) % WORKSPACE_LABEL_COLORS.length]!;
      labels.push({ name: `${formattedPrefix}-${String(id).padStart(4, "0")}`, color });
    }
    catalogs.push({ serverId, labels });
  }

  return {
    catalogs,
    targetServerId: catalogs[Math.floor(hostCount / 2)]!.serverId,
  };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

interface Scenario {
  name: string;
  hosts: number;
  labelsPerHost: number;
  iterations: number;
  samples: number;
  seed: number;
}

const scenarios: Scenario[] = [
  {
    name: "1 host x 500 labels (single-host fast path)",
    hosts: 1,
    labelsPerHost: 500,
    iterations: 20,
    samples: 7,
    seed: 101,
  },
  {
    name: "4 hosts x 100 labels",
    hosts: 4,
    labelsPerHost: 100,
    iterations: 25,
    samples: 7,
    seed: 201,
  },
  {
    name: "4 hosts x 500 labels",
    hosts: 4,
    labelsPerHost: 500,
    iterations: 5,
    samples: 7,
    seed: 301,
  },
  {
    name: "8 hosts x 500 labels",
    hosts: 8,
    labelsPerHost: 500,
    iterations: 3,
    samples: 7,
    seed: 401,
  },
  {
    name: "8 hosts x 1,000 labels",
    hosts: 8,
    labelsPerHost: 1_000,
    iterations: 2,
    samples: 7,
    seed: 501,
  },
];

console.log("App workspace-labels mergeWorkspaceLabelCatalogs benchmark (baseline vs optimized)\n");

for (const scenario of scenarios) {
  const input = buildCatalogs(scenario.hosts, scenario.labelsPerHost, scenario.seed);

  const baselineResult = baselineMergeWorkspaceLabelCatalogs(input);
  const optimizedResult = mergeWorkspaceLabelCatalogs(input);
  assert.deepEqual(
    optimizedResult,
    baselineResult,
    `Equivalence mismatch for scenario: ${scenario.name}`,
  );

  // Warmup
  for (let i = 0; i < 2; i += 1) {
    baselineMergeWorkspaceLabelCatalogs(input);
    mergeWorkspaceLabelCatalogs(input);
  }

  const baselineSamples: number[] = [];
  const optimizedSamples: number[] = [];

  const timeFn = (fn: typeof mergeWorkspaceLabelCatalogs): number => {
    const start = performance.now();
    let total = 0;
    for (let i = 0; i < scenario.iterations; i += 1) {
      total += fn(input).length;
    }
    const elapsed = performance.now() - start;
    assert.equal(total, baselineResult.length * scenario.iterations);
    return elapsed / scenario.iterations;
  };

  for (let s = 0; s < scenario.samples; s += 1) {
    if (s % 2 === 0) {
      baselineSamples.push(timeFn(baselineMergeWorkspaceLabelCatalogs));
      optimizedSamples.push(timeFn(mergeWorkspaceLabelCatalogs));
    } else {
      optimizedSamples.push(timeFn(mergeWorkspaceLabelCatalogs));
      baselineSamples.push(timeFn(baselineMergeWorkspaceLabelCatalogs));
    }
  }

  const baselineMs = median(baselineSamples);
  const optimizedMs = median(optimizedSamples);
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);

  console.log(
    `${scenario.name} (merged=${baselineResult.length}): baseline=${baselineMs.toFixed(3)}ms optimized=${optimizedMs.toFixed(3)}ms speedup=${speedup.toFixed(2)}x`,
  );
}
