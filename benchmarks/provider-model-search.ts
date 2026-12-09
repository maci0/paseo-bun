import assert from "node:assert/strict";
import {
  compareMatchScores,
  scoreTextFields,
} from "../paseo/packages/protocol/src/search/text-match";
import { rankModels } from "../paseo/packages/app/src/provider-settings/internal/rank-models";

interface BenchModel {
  id: string;
  label: string;
  description?: string;
}

function baselineRankModels<T>(items: T[], query: string, fields: (item: T) => string[]): T[] {
  if (!query) return items;
  const scored = items
    .map((item) => ({ item, score: scoreTextFields(query, fields(item)) }))
    .filter(
      (entry): entry is { item: T; score: NonNullable<typeof entry.score> } => entry.score !== null,
    );
  scored.sort((a, b) => compareMatchScores(a.score, b.score));
  return scored.map((entry) => entry.item);
}

function discoveredModelFields(model: BenchModel): string[] {
  return [model.label, model.id, model.description ?? ""];
}

const PROVIDERS = [
  "anthropic",
  "openai",
  "google",
  "meta",
  "mistral",
  "deepseek",
  "cohere",
  "qwen",
  "xai",
  "amazon",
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

function buildModels(size: number): BenchModel[] {
  const models: BenchModel[] = [];
  for (let i = 0; i < size; i += 1) {
    const provider = PROVIDERS[i % PROVIDERS.length]!;
    const family = FAMILIES[i % FAMILIES.length]!;
    const variant = VARIANTS[(i * 7) % VARIANTS.length]!;
    const major = (i % 4) + 1;
    const minor = (i * 3) % 10;
    const tag = i % 200 === 0 ? "preview" : `v${major}.${minor}`;
    models.push({
      id: `${provider}/${family.toLowerCase()}-${major}.${minor}-${variant.toLowerCase()}-${i}`,
      label: `${family} ${major}.${minor} ${variant} ${tag}`,
      description: DESCRIPTIONS[i % DESCRIPTIONS.length],
    });
  }
  return models;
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
  const models = buildModels(size);

  // Equivalence verification across all queries (both typing and mixed).
  for (const query of [...TYPING_QUERIES, ...MIXED_QUERIES, "", "   "]) {
    const expected = baselineRankModels(models, query, discoveredModelFields);
    const actual = rankModels(models, query, discoveredModelFields);
    assert.deepEqual(actual, expected, `Mismatch for size=${size}, query=${JSON.stringify(query)}`);
  }

  // 1. Cold single-shot query (fresh array each time so cache cannot hit).
  const coldQuery = "claude 3.5 sonnet";
  const coldFreshBaseline = models.slice();
  const coldFreshOptimized = models.slice();
  const coldBaselineStart = performance.now();
  const coldExpected = baselineRankModels(coldFreshBaseline, coldQuery, discoveredModelFields);
  const coldBaselineMs = performance.now() - coldBaselineStart;

  const coldOptStart = performance.now();
  const coldActual = rankModels(coldFreshOptimized, coldQuery, discoveredModelFields);
  const coldOptMs = performance.now() - coldOptStart;
  assert.deepEqual(coldActual, coldExpected);

  // 2. Incremental typing sequence (realistic user typing into SearchField).
  const typingBaselineStart = performance.now();
  let typingBaselineHits = 0;
  for (let round = 0; round < typingRounds; round += 1) {
    for (const query of TYPING_QUERIES) {
      typingBaselineHits += baselineRankModels(models, query, discoveredModelFields).length;
    }
  }
  const typingBaselineMs = performance.now() - typingBaselineStart;

  const typingOptModels = models.slice();
  const typingOptStart = performance.now();
  let typingOptHits = 0;
  for (let round = 0; round < typingRounds; round += 1) {
    for (const query of TYPING_QUERIES) {
      typingOptHits += rankModels(typingOptModels, query, discoveredModelFields).length;
    }
  }
  const typingOptMs = performance.now() - typingOptStart;
  assert.equal(typingOptHits, typingBaselineHits);

  // 3. Repeated mixed queries over the same catalog (non-prefix switches + repeats).
  const mixedBaselineStart = performance.now();
  let mixedBaselineHits = 0;
  for (let round = 0; round < mixedRounds; round += 1) {
    for (const query of MIXED_QUERIES) {
      mixedBaselineHits += baselineRankModels(models, query, discoveredModelFields).length;
    }
  }
  const mixedBaselineMs = performance.now() - mixedBaselineStart;

  const mixedOptModels = models.slice();
  const mixedOptStart = performance.now();
  let mixedOptHits = 0;
  for (let round = 0; round < mixedRounds; round += 1) {
    for (const query of MIXED_QUERIES) {
      mixedOptHits += rankModels(mixedOptModels, query, discoveredModelFields).length;
    }
  }
  const mixedOptMs = performance.now() - mixedOptStart;
  assert.equal(mixedOptHits, mixedBaselineHits);

  console.log(`\n=== size=${size.toLocaleString()} models ===`);
  console.log(
    `cold single query (${JSON.stringify(coldQuery)}): baseline ${coldBaselineMs.toFixed(2)} ms -> optimized ${coldOptMs.toFixed(2)} ms (${formatSpeedup(coldBaselineMs, coldOptMs)})`,
  );
  console.log(
    `incremental typing (${TYPING_QUERIES.length} queries x ${typingRounds}): baseline ${typingBaselineMs.toFixed(2)} ms -> optimized ${typingOptMs.toFixed(2)} ms (${formatSpeedup(typingBaselineMs, typingOptMs)})`,
  );
  console.log(
    `repeated mixed (${MIXED_QUERIES.length} queries x ${mixedRounds}): baseline ${mixedBaselineMs.toFixed(2)} ms -> optimized ${mixedOptMs.toFixed(2)} ms (${formatSpeedup(mixedBaselineMs, mixedOptMs)})`,
  );
}
