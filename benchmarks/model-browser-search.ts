import assert from "node:assert/strict";
import {
  compareMatchScores,
  scoreTextFields,
} from "../paseo/packages/protocol/src/search/text-match";
import {
  filterAndRankModelRows,
  type ProviderSelectionModelRow,
} from "../paseo/packages/app/src/provider-selection/provider-selection";
import {
  filterAndRankProfileRows,
  type SearchableProfileRow,
} from "../paseo/packages/app/src/components/model-browser-view";

interface BenchProfile extends SearchableProfileRow {
  id: string;
}

function baselineFilterAndRankModelRows(
  rows: ProviderSelectionModelRow[],
  normalizedQuery: string,
): ProviderSelectionModelRow[] {
  if (!normalizedQuery) return rows;
  const scored = rows
    .map((row) => ({
      row,
      score: scoreTextFields(normalizedQuery, [
        row.modelLabel,
        row.modelId,
        row.providerLabel,
        row.description ?? "",
      ]),
    }))
    .filter(
      (
        entry,
      ): entry is { row: ProviderSelectionModelRow; score: NonNullable<typeof entry.score> } =>
        Boolean(entry.score),
    );

  scored.sort((a, b) => {
    const cmp = compareMatchScores(a.score, b.score);
    if (cmp !== 0) return cmp;
    return a.row.modelLabel.localeCompare(b.row.modelLabel);
  });

  return scored.map((entry) => entry.row);
}

function baselineFilterAndRankProfileRows<T extends SearchableProfileRow>(
  rows: readonly T[],
  normalizedQuery: string,
): T[] {
  if (!normalizedQuery) return [...rows];
  return rows
    .map((row) => ({ row, score: scoreTextFields(normalizedQuery, [row.name, row.summary]) }))
    .filter((entry): entry is { row: T; score: NonNullable<typeof entry.score> } =>
      Boolean(entry.score),
    )
    .sort((a, b) => compareMatchScores(a.score, b.score) || a.row.name.localeCompare(b.row.name))
    .map((entry) => entry.row);
}

const PROVIDERS = [
  { id: "anthropic", label: "Claude Code" },
  { id: "openai", label: "Codex" },
  { id: "google", label: "Gemini" },
  { id: "copilot", label: "Copilot" },
  { id: "opencode", label: "OpenCode" },
  { id: "deepseek", label: "DeepSeek" },
  { id: "mistral", label: "Mistral" },
  { id: "qwen", label: "Qwen" },
];

const FAMILIES = ["Claude", "GPT", "Gemini", "Opus", "Sonnet", "DeepSeek", "Mistral", "Qwen"];

const VARIANTS = [
  "Sonnet",
  "Haiku",
  "Opus",
  "Pro",
  "Mini",
  "Flash",
  "Ultra",
  "Turbo",
  "Coder",
  "Reasoning",
  "Lite",
  "Max",
];

const DESCRIPTIONS = [
  "Balanced reasoning and coding model for everyday tasks",
  "Fast low-latency assistant for high-throughput workloads",
  "Long context multimodal model with tool use",
  "Deep analytical reasoning model for complex architecture",
  undefined,
];

const PROFILE_ROLES = [
  "Reviewer",
  "Architect",
  "Quick fix",
  "Debugger",
  "Refactorer",
  "Planner",
  "Docs writer",
  "Test author",
];

const MODES = ["Plan", "Auto", "Agent", "Ask", "Edit"];

function buildModelRows(size: number): ProviderSelectionModelRow[] {
  const rows: ProviderSelectionModelRow[] = [];
  for (let i = 0; i < size; i += 1) {
    const provider = PROVIDERS[i % PROVIDERS.length]!;
    const family = FAMILIES[i % FAMILIES.length]!;
    const variant = VARIANTS[(i * 7) % VARIANTS.length]!;
    const major = (i % 5) + 1;
    const minor = (i * 3) % 10;
    const tag = i % 200 === 0 ? "preview" : `v${major}.${minor}`;
    const modelId = `${family.toLowerCase()}-${major}.${minor}-${variant.toLowerCase()}-${i}`;
    rows.push({
      favoriteKey: `${provider.id}:${modelId}`,
      provider: provider.id,
      providerLabel: provider.label,
      modelId,
      modelLabel: `${family} ${major}.${minor} ${variant} ${tag}`,
      description: i % 3 === 0 ? modelId : DESCRIPTIONS[i % DESCRIPTIONS.length],
    });
  }
  return rows;
}

function buildProfileRows(size: number): BenchProfile[] {
  const rows: BenchProfile[] = [];
  for (let i = 0; i < size; i += 1) {
    const provider = PROVIDERS[i % PROVIDERS.length]!;
    const role = PROFILE_ROLES[(i * 5) % PROFILE_ROLES.length]!;
    const family = FAMILIES[(i * 3) % FAMILIES.length]!;
    const variant = VARIANTS[(i * 7) % VARIANTS.length]!;
    const mode = MODES[i % MODES.length]!;
    const major = (i % 5) + 1;
    rows.push({
      id: `profile-${i}`,
      name: `${role} ${i}`,
      summary: `${provider.label} · ${family} ${major} ${variant} · ${mode}`,
    });
  }
  return rows;
}

const MODEL_TYPING_QUERIES = [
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

const MODEL_MIXED_QUERIES = [
  "claude 3.5 sonnet",
  "codex gpt mini",
  "gemini pro coding",
  "deepseek coder preview",
  "gpt54",
  "reasoning complex",
  "copilot opus",
  "nonexistent-model-xyz",
];

const PROFILE_TYPING_QUERIES = [
  "r",
  "re",
  "rev",
  "revi",
  "revie",
  "review",
  "reviewer",
  "reviewer claude",
  "reviewer claude plan",
];

const PROFILE_MIXED_QUERIES = [
  "reviewer claude plan",
  "quick fix codex",
  "architect opus",
  "debugger gemini",
  "refactorer auto",
  "revw",
  "nonexistent-profile-xyz",
];

function formatSpeedup(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "∞x";
  return `${(beforeMs / afterMs).toFixed(2)}x`;
}

for (const { size, typingRounds, mixedRounds } of [
  { size: 10_000, typingRounds: 5, mixedRounds: 5 },
  { size: 100_000, typingRounds: 2, mixedRounds: 2 },
]) {
  const modelRows = buildModelRows(size);
  const profileRows = buildProfileRows(size);

  // Exact equivalence verification across all queries (including empty & whitespace).
  for (const query of [...MODEL_TYPING_QUERIES, ...MODEL_MIXED_QUERIES, "", "   "]) {
    const expected = baselineFilterAndRankModelRows(modelRows, query);
    const actual = filterAndRankModelRows(modelRows, query);
    assert.deepEqual(
      actual,
      expected,
      `Model mismatch for size=${size}, query=${JSON.stringify(query)}`,
    );
  }
  for (const query of [...PROFILE_TYPING_QUERIES, ...PROFILE_MIXED_QUERIES, "", "   "]) {
    const expected = baselineFilterAndRankProfileRows(profileRows, query);
    const actual = filterAndRankProfileRows(profileRows, query);
    assert.deepEqual(
      actual,
      expected,
      `Profile mismatch for size=${size}, query=${JSON.stringify(query)}`,
    );
  }

  // --- Models ---
  const coldModelQuery = "claude 3.5 sonnet";
  const coldModelBaseRows = modelRows.slice();
  const coldModelOptRows = modelRows.slice();
  const coldModelBaseStart = performance.now();
  const coldModelExpected = baselineFilterAndRankModelRows(coldModelBaseRows, coldModelQuery);
  const coldModelBaseMs = performance.now() - coldModelBaseStart;

  const coldModelOptStart = performance.now();
  const coldModelActual = filterAndRankModelRows(coldModelOptRows, coldModelQuery);
  const coldModelOptMs = performance.now() - coldModelOptStart;
  assert.deepEqual(coldModelActual, coldModelExpected);

  const typingModelBaseStart = performance.now();
  let typingModelBaseHits = 0;
  for (let round = 0; round < typingRounds; round += 1) {
    for (const query of MODEL_TYPING_QUERIES) {
      typingModelBaseHits += baselineFilterAndRankModelRows(modelRows, query).length;
    }
  }
  const typingModelBaseMs = performance.now() - typingModelBaseStart;

  const typingModelOptRows = modelRows.slice();
  const typingModelOptStart = performance.now();
  let typingModelOptHits = 0;
  for (let round = 0; round < typingRounds; round += 1) {
    for (const query of MODEL_TYPING_QUERIES) {
      typingModelOptHits += filterAndRankModelRows(typingModelOptRows, query).length;
    }
  }
  const typingModelOptMs = performance.now() - typingModelOptStart;
  assert.equal(typingModelOptHits, typingModelBaseHits);

  const mixedModelBaseStart = performance.now();
  let mixedModelBaseHits = 0;
  for (let round = 0; round < mixedRounds; round += 1) {
    for (const query of MODEL_MIXED_QUERIES) {
      mixedModelBaseHits += baselineFilterAndRankModelRows(modelRows, query).length;
    }
  }
  const mixedModelBaseMs = performance.now() - mixedModelBaseStart;

  const mixedModelOptRows = modelRows.slice();
  const mixedModelOptStart = performance.now();
  let mixedModelOptHits = 0;
  for (let round = 0; round < mixedRounds; round += 1) {
    for (const query of MODEL_MIXED_QUERIES) {
      mixedModelOptHits += filterAndRankModelRows(mixedModelOptRows, query).length;
    }
  }
  const mixedModelOptMs = performance.now() - mixedModelOptStart;
  assert.equal(mixedModelOptHits, mixedModelBaseHits);

  // --- Profiles ---
  const coldProfileQuery = "reviewer claude plan";
  const coldProfileBaseRows = profileRows.slice();
  const coldProfileOptRows = profileRows.slice();
  const coldProfileBaseStart = performance.now();
  const coldProfileExpected = baselineFilterAndRankProfileRows(
    coldProfileBaseRows,
    coldProfileQuery,
  );
  const coldProfileBaseMs = performance.now() - coldProfileBaseStart;

  const coldProfileOptStart = performance.now();
  const coldProfileActual = filterAndRankProfileRows(coldProfileOptRows, coldProfileQuery);
  const coldProfileOptMs = performance.now() - coldProfileOptStart;
  assert.deepEqual(coldProfileActual, coldProfileExpected);

  const typingProfileBaseStart = performance.now();
  let typingProfileBaseHits = 0;
  for (let round = 0; round < typingRounds; round += 1) {
    for (const query of PROFILE_TYPING_QUERIES) {
      typingProfileBaseHits += baselineFilterAndRankProfileRows(profileRows, query).length;
    }
  }
  const typingProfileBaseMs = performance.now() - typingProfileBaseStart;

  const typingProfileOptRows = profileRows.slice();
  const typingProfileOptStart = performance.now();
  let typingProfileOptHits = 0;
  for (let round = 0; round < typingRounds; round += 1) {
    for (const query of PROFILE_TYPING_QUERIES) {
      typingProfileOptHits += filterAndRankProfileRows(typingProfileOptRows, query).length;
    }
  }
  const typingProfileOptMs = performance.now() - typingProfileOptStart;
  assert.equal(typingProfileOptHits, typingProfileBaseHits);

  const mixedProfileBaseStart = performance.now();
  let mixedProfileBaseHits = 0;
  for (let round = 0; round < mixedRounds; round += 1) {
    for (const query of PROFILE_MIXED_QUERIES) {
      mixedProfileBaseHits += baselineFilterAndRankProfileRows(profileRows, query).length;
    }
  }
  const mixedProfileBaseMs = performance.now() - mixedProfileBaseStart;

  const mixedProfileOptRows = profileRows.slice();
  const mixedProfileOptStart = performance.now();
  let mixedProfileOptHits = 0;
  for (let round = 0; round < mixedRounds; round += 1) {
    for (const query of PROFILE_MIXED_QUERIES) {
      mixedProfileOptHits += filterAndRankProfileRows(mixedProfileOptRows, query).length;
    }
  }
  const mixedProfileOptMs = performance.now() - mixedProfileOptStart;
  assert.equal(mixedProfileOptHits, mixedProfileBaseHits);

  console.log(`\n=== size=${size.toLocaleString()} ===`);
  console.log(
    `models cold single (${JSON.stringify(coldModelQuery)}): baseline ${coldModelBaseMs.toFixed(2)} ms -> optimized ${coldModelOptMs.toFixed(2)} ms (${formatSpeedup(coldModelBaseMs, coldModelOptMs)})`,
  );
  console.log(
    `models incremental typing (${MODEL_TYPING_QUERIES.length} queries x ${typingRounds}): baseline ${typingModelBaseMs.toFixed(2)} ms -> optimized ${typingModelOptMs.toFixed(2)} ms (${formatSpeedup(typingModelBaseMs, typingModelOptMs)})`,
  );
  console.log(
    `models repeated mixed (${MODEL_MIXED_QUERIES.length} queries x ${mixedRounds}): baseline ${mixedModelBaseMs.toFixed(2)} ms -> optimized ${mixedModelOptMs.toFixed(2)} ms (${formatSpeedup(mixedModelBaseMs, mixedModelOptMs)})`,
  );
  console.log(
    `profiles cold single (${JSON.stringify(coldProfileQuery)}): baseline ${coldProfileBaseMs.toFixed(2)} ms -> optimized ${coldProfileOptMs.toFixed(2)} ms (${formatSpeedup(coldProfileBaseMs, coldProfileOptMs)})`,
  );
  console.log(
    `profiles incremental typing (${PROFILE_TYPING_QUERIES.length} queries x ${typingRounds}): baseline ${typingProfileBaseMs.toFixed(2)} ms -> optimized ${typingProfileOptMs.toFixed(2)} ms (${formatSpeedup(typingProfileBaseMs, typingProfileOptMs)})`,
  );
  console.log(
    `profiles repeated mixed (${PROFILE_MIXED_QUERIES.length} queries x ${mixedRounds}): baseline ${mixedProfileBaseMs.toFixed(2)} ms -> optimized ${mixedProfileOptMs.toFixed(2)} ms (${formatSpeedup(mixedProfileBaseMs, mixedProfileOptMs)})`,
  );
}
