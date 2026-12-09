import assert from "node:assert/strict";
import {
  compareMatchScores,
  type MatchScore,
} from "../paseo/packages/protocol/src/search/text-match";
import {
  createModelPickerState,
  projectModelPicker,
  rankSearchMatches,
  reduceModelPicker,
  type ModelPickerInput,
  type SearchCandidate,
} from "../paseo/packages/app/src/components/model-browser-panes-view";
import { partitionProviderModels } from "../paseo/packages/app/src/provider-selection/model-curation";
import {
  scoreModelRow,
  type ProviderSelectionModelRow,
  type ProviderSelectorProvider,
} from "../paseo/packages/app/src/provider-selection/provider-selection";

function baselineRankSearchMatches(
  candidates: readonly SearchCandidate[],
  normalizedQuery: string,
): SearchCandidate[] {
  const matches: (SearchCandidate & { score: MatchScore })[] = [];
  for (const candidate of candidates) {
    const score = scoreModelRow(candidate.row, normalizedQuery);
    if (score) matches.push({ ...candidate, score });
  }
  matches.sort(
    (a, b) =>
      compareMatchScores(a.score, b.score) ||
      Number(a.tag !== null) - Number(b.tag !== null) ||
      a.row.modelLabel.localeCompare(b.row.modelLabel),
  );
  return matches.map(({ row, tag }) => ({ row, tag }));
}

function baselineSearchProviders(
  providers: readonly ProviderSelectorProvider[],
  normalizedQuery: string,
): SearchCandidate[] {
  const candidates: SearchCandidate[] = [];
  for (const provider of providers) {
    if (provider.modelSelection.kind !== "models") continue;
    const partition = partitionProviderModels(
      provider.modelSelection.rows,
      provider.shownModels,
      "",
    );
    for (const row of partition.primary) candidates.push({ row, tag: null });
    for (const row of partition.folded) candidates.push({ row, tag: partition.foldKind });
  }
  return baselineRankSearchMatches(candidates, normalizedQuery);
}

const PROVIDERS = [
  { id: "anthropic", label: "Anthropic" },
  { id: "openai", label: "OpenAI" },
  { id: "google", label: "Google" },
  { id: "meta", label: "Meta" },
  { id: "mistral", label: "Mistral" },
  { id: "deepseek", label: "DeepSeek" },
  { id: "cohere", label: "Cohere" },
  { id: "qwen", label: "Qwen" },
  { id: "xai", label: "xAI" },
  { id: "openrouter", label: "OpenRouter" },
];

const FAMILIES = [
  "Claude",
  "GPT",
  "Gemini",
  "Llama",
  "Mistral",
  "DeepSeek",
  "Command",
  "Qwen",
  "Grok",
  "Nova",
];

const VARIANTS = [
  "Sonnet",
  "Haiku",
  "Opus",
  "Pro",
  "Mini",
  "Flash",
  "Ultra",
  "Turbo",
  "Instruct",
  "Coder",
  "Reasoning",
  "Lite",
];

const DESCRIPTIONS = [
  "Balanced reasoning and coding model for everyday tasks",
  "Fast low-latency assistant for high-throughput workloads",
  "Long context multimodal model with tool use",
  "Compact open-weights model tuned for instruction following",
  "Deep analytical reasoning model for complex architecture",
  undefined,
];

function buildCatalog(size: number): {
  providers: ProviderSelectorProvider[];
  candidates: SearchCandidate[];
} {
  const rowsByProvider = new Map<string, ProviderSelectionModelRow[]>();
  for (const provider of PROVIDERS) {
    rowsByProvider.set(provider.id, []);
  }

  for (let i = 0; i < size; i += 1) {
    const provider = PROVIDERS[i % PROVIDERS.length]!;
    const family = FAMILIES[i % FAMILIES.length]!;
    const variant = VARIANTS[(i * 7) % VARIANTS.length]!;
    const major = (i % 4) + 1;
    const minor = (i * 3) % 10;
    const tag = i % 200 === 0 ? "preview" : `v${major}.${minor}`;
    const modelId = `${provider.id}/${family.toLowerCase()}-${major}.${minor}-${variant.toLowerCase()}-${i}`;
    const modelLabel = i % 4 === 0 ? modelId : `${family} ${major}.${minor} ${variant} ${tag}`;
    const legacy = i % 3 !== 0;
    const row: ProviderSelectionModelRow = {
      favoriteKey: `${provider.id}:${modelId}`,
      provider: provider.id,
      providerLabel: provider.label,
      modelId,
      modelLabel,
      description: i % 5 === 0 ? modelId : DESCRIPTIONS[i % DESCRIPTIONS.length],
      ...(legacy ? { legacy: true } : {}),
    };
    rowsByProvider.get(provider.id)!.push(row);
  }

  const providers: ProviderSelectorProvider[] = PROVIDERS.map((provider) => ({
    id: provider.id,
    label: provider.label,
    modelSelection: {
      kind: "models",
      rows: rowsByProvider.get(provider.id)!,
    },
  }));

  const candidates: SearchCandidate[] = [];
  for (const provider of providers) {
    if (provider.modelSelection.kind !== "models") continue;
    const partition = partitionProviderModels(
      provider.modelSelection.rows,
      provider.shownModels,
      "",
    );
    for (const row of partition.primary) candidates.push({ row, tag: null });
    for (const row of partition.folded) candidates.push({ row, tag: partition.foldKind });
  }

  return { providers, candidates };
}

const TYPING_QUERIES = [
  "c",
  "cl",
  "cla",
  "clau",
  "claud",
  "claude",
  "claude 3",
  "claude 3.5",
  "claude 3.5 sonnet",
  "claude 3.5 sonnet preview",
];

const MIXED_QUERIES = [
  "claude 3.5 sonnet",
  "gpt 4 mini",
  "gemini pro coding",
  "deepseek coder preview",
  "openai/gpt-2.4",
  "reasoning complex",
  "llama instruct",
  "nonexistent-model-xyz",
];

function formatSpeedup(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "∞x";
  return `${(beforeMs / afterMs).toFixed(2)}x`;
}

for (const { size, typingRounds, mixedRounds } of [
  { size: 10_000, typingRounds: 5, mixedRounds: 5 },
  { size: 100_000, typingRounds: 2, mixedRounds: 2 },
]) {
  const { providers, candidates } = buildCatalog(size);

  // Equivalence verification across all queries (empty, whitespace, typing, and mixed).
  for (const query of ["", "   ", ...TYPING_QUERIES, ...MIXED_QUERIES]) {
    const expected = baselineRankSearchMatches(candidates, query);
    const actual = rankSearchMatches(candidates, query);
    assert.deepEqual(actual, expected, `Mismatch for size=${size}, query=${JSON.stringify(query)}`);
  }

  // End-to-end projectModelPicker equivalence verification.
  const pickerInput: ModelPickerInput = {
    providers,
    profiles: null,
    canCreateProfile: false,
    selectedProvider: providers[0]!.id,
    selectedModel: "",
  };
  const baseState = createModelPickerState(pickerInput);
  for (const query of ["claude 3.5 sonnet", "deepseek coder preview", "nonexistent-model-xyz"]) {
    const expected = baselineSearchProviders(providers, query);
    const projection = projectModelPicker(
      pickerInput,
      reduceModelPicker(baseState, { kind: "query", query }),
    );
    const actual =
      projection.pane.kind === "search"
        ? projection.pane.models.flatMap((item) =>
            item.kind === "model" ? [{ row: item.row, tag: item.tag }] : [],
          )
        : [];
    assert.deepEqual(
      actual,
      expected,
      `projectModelPicker mismatch for size=${size}, query=${JSON.stringify(query)}`,
    );
  }

  // 1. Cold single-shot query (fresh array each time so cache cannot hit).
  const coldQuery = "claude 3.5 sonnet";
  const coldFreshBaseline = candidates.slice();
  const coldFreshOptimized = candidates.slice();
  const coldBaselineStart = performance.now();
  const coldExpected = baselineRankSearchMatches(coldFreshBaseline, coldQuery);
  const coldBaselineMs = performance.now() - coldBaselineStart;

  const coldOptStart = performance.now();
  const coldActual = rankSearchMatches(coldFreshOptimized, coldQuery);
  const coldOptMs = performance.now() - coldOptStart;
  assert.deepEqual(coldActual, coldExpected);

  // 2. Incremental typing sequence (realistic user typing into picker search).
  const typingBaselineStart = performance.now();
  let typingBaselineHits = 0;
  for (let round = 0; round < typingRounds; round += 1) {
    for (const query of TYPING_QUERIES) {
      typingBaselineHits += baselineRankSearchMatches(candidates, query).length;
    }
  }
  const typingBaselineMs = performance.now() - typingBaselineStart;

  const typingOptCandidates = candidates.slice();
  const typingOptStart = performance.now();
  let typingOptHits = 0;
  for (let round = 0; round < typingRounds; round += 1) {
    for (const query of TYPING_QUERIES) {
      typingOptHits += rankSearchMatches(typingOptCandidates, query).length;
    }
  }
  const typingOptMs = performance.now() - typingOptStart;
  assert.equal(typingOptHits, typingBaselineHits);

  // 3. Repeated mixed queries over the same candidate list.
  const mixedBaselineStart = performance.now();
  let mixedBaselineHits = 0;
  for (let round = 0; round < mixedRounds; round += 1) {
    for (const query of MIXED_QUERIES) {
      mixedBaselineHits += baselineRankSearchMatches(candidates, query).length;
    }
  }
  const mixedBaselineMs = performance.now() - mixedBaselineStart;

  const mixedOptCandidates = candidates.slice();
  const mixedOptStart = performance.now();
  let mixedOptHits = 0;
  for (let round = 0; round < mixedRounds; round += 1) {
    for (const query of MIXED_QUERIES) {
      mixedOptHits += rankSearchMatches(mixedOptCandidates, query).length;
    }
  }
  const mixedOptMs = performance.now() - mixedOptStart;
  assert.equal(mixedOptHits, mixedBaselineHits);

  // 4. End-to-end projectModelPicker incremental typing across providers.
  const e2eBaselineStart = performance.now();
  let e2eBaselineHits = 0;
  for (let round = 0; round < typingRounds; round += 1) {
    for (const query of TYPING_QUERIES) {
      e2eBaselineHits += baselineSearchProviders(providers, query).length;
    }
  }
  const e2eBaselineMs = performance.now() - e2eBaselineStart;

  const e2eProviders = providers.slice();
  const e2eInput: ModelPickerInput = { ...pickerInput, providers: e2eProviders };
  const e2eOptStart = performance.now();
  let e2eOptHits = 0;
  for (let round = 0; round < typingRounds; round += 1) {
    for (const query of TYPING_QUERIES) {
      const projection = projectModelPicker(
        e2eInput,
        reduceModelPicker(baseState, { kind: "query", query }),
      );
      e2eOptHits += projection.pane.kind === "search" ? projection.pane.models.length : 0;
    }
  }
  const e2eOptMs = performance.now() - e2eOptStart;
  assert.equal(e2eOptHits, e2eBaselineHits);

  console.log(`\n=== size=${size.toLocaleString()} model candidates ===`);
  console.log(
    `cold single query (${JSON.stringify(coldQuery)}): baseline ${coldBaselineMs.toFixed(2)} ms -> optimized ${coldOptMs.toFixed(2)} ms (${formatSpeedup(coldBaselineMs, coldOptMs)})`,
  );
  console.log(
    `incremental typing (${TYPING_QUERIES.length} queries x ${typingRounds}): baseline ${typingBaselineMs.toFixed(2)} ms -> optimized ${typingOptMs.toFixed(2)} ms (${formatSpeedup(typingBaselineMs, typingOptMs)})`,
  );
  console.log(
    `repeated mixed (${MIXED_QUERIES.length} queries x ${mixedRounds}): baseline ${mixedBaselineMs.toFixed(2)} ms -> optimized ${mixedOptMs.toFixed(2)} ms (${formatSpeedup(mixedBaselineMs, mixedOptMs)})`,
  );
  console.log(
    `projectModelPicker typing (${TYPING_QUERIES.length} queries x ${typingRounds}): baseline ${e2eBaselineMs.toFixed(2)} ms -> optimized ${e2eOptMs.toFixed(2)} ms (${formatSpeedup(e2eBaselineMs, e2eOptMs)})`,
  );
}
