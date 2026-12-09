import assert from "node:assert/strict";
import {
  asksForFilePanel,
  claimsFilePanelSelectorKey,
  filePanelClaimedSelectorKeys,
  parseFilePanelSelectorKey,
  type FilePanelCandidate,
} from "../paseo/packages/app/src/file-panels/resolve.ts";
import {
  buildFilePanelSettingsRows,
  type FilePanelSettingsRow,
} from "../paseo/packages/app/src/file-panels/settings/rows.ts";

/** Exact pre-optimization `buildFilePanelSettingsRows` baseline. */
function baselineBuildFilePanelSettingsRows<Candidate extends FilePanelCandidate>(input: {
  candidates: readonly Candidate[];
  associations: Readonly<Record<string, string>>;
}): FilePanelSettingsRow<Candidate>[] {
  const byId = new Map<string, Candidate>();
  for (const candidate of input.candidates) {
    if (!byId.has(candidate.id)) byId.set(candidate.id, candidate);
  }
  const candidates = [...byId.values()];
  const keys = new Set([
    ...candidates.flatMap((candidate) => filePanelClaimedSelectorKeys(candidate.files)),
    ...Object.keys(input.associations),
  ]);
  return [...keys]
    .sort(baselineCompareSelectorKeys)
    .map((selectorKey) => ({
      selectorKey,
      candidates: baselineOfferedCandidates(candidates, selectorKey),
      associatedPanelId: input.associations[selectorKey] ?? null,
    }))
    .filter((row) => asksForFilePanel(row.candidates) || row.associatedPanelId !== null);
}

function baselineOfferedCandidates<Candidate extends FilePanelCandidate>(
  candidates: readonly Candidate[],
  selectorKey: string,
): Candidate[] {
  const claiming = candidates.filter(
    (candidate) =>
      candidate.files !== "all" && claimsFilePanelSelectorKey(candidate.files, selectorKey),
  );
  return candidates.filter((candidate) =>
    candidate.files === "all"
      ? !claiming.some((claimant) => claimant.builtin)
      : claiming.includes(candidate),
  );
}

function baselineCompareSelectorKeys(left: string, right: string): number {
  const a = parseFilePanelSelectorKey(left);
  const b = parseFilePanelSelectorKey(right);
  if (a.kind !== b.kind) return a.kind === "ext" ? -1 : 1;
  return a.value.localeCompare(b.value);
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

interface HostedCandidate extends FilePanelCandidate {
  serverId?: string;
}

function buildDataset(
  candidateCount: number,
  targetSelectorKeys: number,
  seed: number,
): {
  candidates: HostedCandidate[];
  associations: Record<string, string>;
} {
  const rand = createMulberry32(seed);
  const extPoolSize = Math.max(10, Math.floor(targetSelectorKeys * 0.65));
  const filenamePoolSize = Math.max(5, targetSelectorKeys - extPoolSize);

  const extPool: string[] = [];
  for (let i = 0; i < extPoolSize; i++) {
    extPool.push(`ext${i.toString(36)}`);
  }

  const filenamePool: string[] = [];
  for (let i = 0; i < filenamePoolSize; i++) {
    const withExt = i % 3 === 0 ? `.${extPool[i % extPoolSize]!}` : "";
    filenamePool.push(`File_${i.toString(36)}${withExt}`);
  }

  const candidates: HostedCandidate[] = [];
  const keysPerCandidate = Math.max(2, Math.ceil(targetSelectorKeys / Math.max(1, candidateCount)));
  const extPerCandidate = Math.max(1, Math.floor(keysPerCandidate * 0.7));
  const fnPerCandidate = Math.max(0, keysPerCandidate - extPerCandidate);

  // Built-in floor (Source) at the end, plus a few built-in specialized panels upfront.
  const builtinCount = Math.max(2, Math.floor(candidateCount * 0.05));
  const uniqueCount = Math.max(1, Math.floor(candidateCount * 0.85));

  for (let i = 0; i < uniqueCount; i++) {
    const builtin = i < builtinCount;
    const extensions: string[] = [];
    for (let e = 0; e < extPerCandidate; e++) {
      const idx = Math.floor(rand() * extPoolSize);
      const raw = extPool[idx]!;
      extensions.push(e % 5 === 0 ? raw.toUpperCase() : raw);
    }
    const filenames: string[] = [];
    for (let f = 0; f < fnPerCandidate; f++) {
      const idx = Math.floor(rand() * filenamePoolSize);
      filenames.push(filenamePool[idx]!);
    }
    candidates.push({
      id: `${builtin ? "builtin" : "plugin"}:panel-${i}`,
      builtin,
      files: filenames.length > 0 ? { extensions, filenames } : { extensions },
      serverId: `host-${i % 4}`,
    });
  }

  // Simulate duplicate panel registrations across multiple hosts.
  const dupCount = candidateCount - uniqueCount - 1;
  for (let i = 0; i < dupCount; i++) {
    const sourceCandidate = candidates[Math.floor(rand() * uniqueCount)]!;
    candidates.push({
      ...sourceCandidate,
      serverId: `host-dup-${i % 3}`,
    });
  }

  // Built-in floor ("all") panel.
  candidates.push({
    id: "builtin:source",
    builtin: true,
    files: "all",
    fileKind: "text",
  });

  // Add remembered associations covering both claimed and unclaimed keys to reach targetSelectorKeys.
  const associations: Record<string, string> = {};
  const assocTarget = Math.max(100, Math.floor(targetSelectorKeys * 0.4));
  for (let i = 0; i < assocTarget; i++) {
    const useFilename = i % 3 === 0;
    const key = useFilename
      ? `name:${filenamePool[i % filenamePoolSize]!}`
      : `ext:${extPool[i % extPoolSize]!}`;
    associations[key] = `plugin:panel-${i % uniqueCount}`;
  }
  for (let i = 0; i < extPoolSize; i++) {
    if (i % 4 === 0) associations[`ext:${extPool[i]!}`] ??= "builtin:source";
  }
  for (let i = 0; i < filenamePoolSize; i++) {
    if (i % 4 === 0) associations[`name:${filenamePool[i]!}`] ??= "builtin:source";
  }

  return { candidates, associations };
}

function measureMedianMs(runs: number, fn: () => unknown): number {
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

/** Spot-check equivalence on large datasets where full O(K * C^2) baseline is impractical. */
function verifySampledEquivalence(
  dataset: {
    candidates: readonly HostedCandidate[];
    associations: Readonly<Record<string, string>>;
  },
  rows: readonly FilePanelSettingsRow<HostedCandidate>[],
  sampleCount: number,
): void {
  const byId = new Map<string, HostedCandidate>();
  for (const candidate of dataset.candidates) {
    if (!byId.has(candidate.id)) byId.set(candidate.id, candidate);
  }
  const coalesced = [...byId.values()];
  const step = Math.max(1, Math.floor(rows.length / sampleCount));
  for (let i = 0; i < rows.length; i += step) {
    const row = rows[i]!;
    const expectedCandidates = baselineOfferedCandidates(coalesced, row.selectorKey);
    assert.deepEqual(
      row.candidates,
      expectedCandidates,
      `Sampled candidate mismatch for key: ${row.selectorKey}`,
    );
    assert.equal(row.associatedPanelId, dataset.associations[row.selectorKey] ?? null);
    if (i > 0) {
      assert.ok(
        baselineCompareSelectorKeys(rows[i - 1]!.selectorKey, row.selectorKey) <= 0,
        `Sort order mismatch at index ${i}`,
      );
    }
  }
}

interface Scenario {
  name: string;
  candidates: number;
  selectorKeys: number;
  seed: number;
  baselineRuns: number;
  optimizedRuns: number;
}

const scenarios: Scenario[] = [
  {
    name: "1k candidates / 5k selector keys",
    candidates: 1_000,
    selectorKeys: 5_000,
    seed: 101,
    baselineRuns: 3,
    optimizedRuns: 7,
  },
  {
    name: "2k candidates / 10k selector keys",
    candidates: 2_000,
    selectorKeys: 10_000,
    seed: 202,
    baselineRuns: 1,
    optimizedRuns: 7,
  },
  {
    name: "10k candidates / 500 selector keys",
    candidates: 10_000,
    selectorKeys: 500,
    seed: 303,
    baselineRuns: 1,
    optimizedRuns: 7,
  },
  {
    name: "5k candidates / 25k selector keys",
    candidates: 5_000,
    selectorKeys: 25_000,
    seed: 404,
    baselineRuns: 0,
    optimizedRuns: 5,
  },
  {
    name: "10k candidates / 50k selector keys",
    candidates: 10_000,
    selectorKeys: 50_000,
    seed: 505,
    baselineRuns: 0,
    optimizedRuns: 5,
  },
];

console.log("App file-panels buildFilePanelSettingsRows benchmark (baseline vs optimized)\n");

for (const scenario of scenarios) {
  const dataset = buildDataset(scenario.candidates, scenario.selectorKeys, scenario.seed);

  // Warmup optimized once before timing.
  const optimizedResult = buildFilePanelSettingsRows(dataset);
  const optimizedMs = measureMedianMs(scenario.optimizedRuns, () =>
    buildFilePanelSettingsRows(dataset),
  );

  if (scenario.baselineRuns > 0) {
    const baselineSamples: number[] = [];
    let baselineResult: FilePanelSettingsRow<HostedCandidate>[] | undefined;
    for (let i = 0; i < scenario.baselineRuns; i++) {
      const start = performance.now();
      baselineResult = baselineBuildFilePanelSettingsRows(dataset);
      baselineSamples.push(performance.now() - start);
    }
    baselineSamples.sort((a, b) => a - b);
    const baselineMs = baselineSamples[Math.floor(baselineSamples.length / 2)]!;

    assert.deepEqual(
      optimizedResult,
      baselineResult,
      `Equivalence mismatch for scenario: ${scenario.name}`,
    );

    const speedup = baselineMs / Math.max(optimizedMs, 1e-6);
    console.log(
      `${scenario.name} (rows=${optimizedResult.length}): baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
    );
  } else {
    verifySampledEquivalence(dataset, optimizedResult, 64);
    console.log(
      `${scenario.name} (rows=${optimizedResult.length}): optimized=${optimizedMs.toFixed(2)}ms (full baseline skipped: O(K*C^2), sampled assert.deepEqual passed)`,
    );
  }
}
