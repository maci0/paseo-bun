import assert from "node:assert/strict";
import {
  compareMatchScores,
  scoreTextFields,
  type MatchScore,
} from "../paseo/packages/protocol/src/search/text-match";
import {
  rankProviderCatalog,
  type SearchableCatalogEntry,
} from "../paseo/packages/app/src/components/provider-catalog-search";

function baselineCompareTitles(a: SearchableCatalogEntry, b: SearchableCatalogEntry): number {
  return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
}

function baselineRankProviderCatalog<T extends SearchableCatalogEntry>(
  entries: readonly T[],
  query: string,
): T[] {
  if (!query.trim()) return [...entries].sort(baselineCompareTitles);

  const scored: { entry: T; score: MatchScore }[] = [];
  for (const entry of entries) {
    const score = scoreTextFields(query, [entry.title, entry.id]);
    if (score) scored.push({ entry, score });
  }
  scored.sort(
    (a, b) => compareMatchScores(a.score, b.score) || baselineCompareTitles(a.entry, b.entry),
  );
  return scored.map(({ entry }) => entry);
}

const VENDORS = [
  "Anthropic",
  "OpenAI",
  "Google",
  "Kiro",
  "Goose",
  "Kimi",
  "Qwen",
  "Codex",
  "Mistral",
  "DeepSeek",
  "Cohere",
  "Cursor",
  "Amp",
  "Cline",
  "Aider",
];

const SUFFIXES = [
  "CLI",
  "Code CLI",
  "Code",
  "Agent",
  "ACP",
  "Studio",
  "Pro",
  "Assistant",
  "Runner",
  "Desktop",
];

function buildCatalog(size: number): SearchableCatalogEntry[] {
  const entries: SearchableCatalogEntry[] = [];
  for (let i = 0; i < size; i += 1) {
    // Mix deterministic non-sorted order and case variations to stress sorting & matching.
    const vendor = VENDORS[(i * 7 + 3) % VENDORS.length]!;
    const suffix = SUFFIXES[(i * 11 + 5) % SUFFIXES.length]!;
    const displayVendor = i % 5 === 0 ? vendor.toLowerCase() : vendor;
    const tag = i % 100 === 0 ? "Preview" : `v${(i % 9) + 1}`;
    entries.push({
      id: `${vendor.toLowerCase()}-${suffix.toLowerCase().replace(/\s+/g, "-")}-${i}`,
      title: `${displayVendor} ${suffix} ${tag} #${size - i}`,
    });
  }
  return entries;
}

const MULTI_TOKEN_QUERIES = [
  "kimi code cli",
  "qwen code v3",
  "codex acp preview",
  "google agent v7",
  "kiro-cli-100",
  "gmni cli",
  "nonexistent-provider-xyz",
];

function formatSpeedup(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "∞x";
  return `${(beforeMs / afterMs).toFixed(2)}x`;
}

for (const { size, emptyRounds, queryRounds } of [
  { size: 10_000, emptyRounds: 5, queryRounds: 3 },
  { size: 100_000, emptyRounds: 2, queryRounds: 1 },
]) {
  const catalog = buildCatalog(size);

  // Equivalence verification across empty, whitespace, single-token, and multi-token queries.
  for (const query of ["", "   ", "cod", ...MULTI_TOKEN_QUERIES]) {
    const expected = baselineRankProviderCatalog(catalog, query);
    const actual = rankProviderCatalog(catalog, query);
    assert.deepEqual(actual, expected, `Mismatch for size=${size}, query=${JSON.stringify(query)}`);
  }

  // 1. Empty query alphabetical sort (base sensitivity).
  const emptyBaselineStart = performance.now();
  let emptyBaselineCount = 0;
  for (let round = 0; round < emptyRounds; round += 1) {
    emptyBaselineCount += baselineRankProviderCatalog(catalog, "").length;
  }
  const emptyBaselineMs = performance.now() - emptyBaselineStart;

  const emptyOptStart = performance.now();
  let emptyOptCount = 0;
  for (let round = 0; round < emptyRounds; round += 1) {
    emptyOptCount += rankProviderCatalog(catalog, "").length;
  }
  const emptyOptMs = performance.now() - emptyOptStart;
  assert.equal(emptyOptCount, emptyBaselineCount);

  // 2. Multi-token query search & ranked sort with alphabetical tie-breaking.
  const queryBaselineStart = performance.now();
  let queryBaselineHits = 0;
  for (let round = 0; round < queryRounds; round += 1) {
    for (const query of MULTI_TOKEN_QUERIES) {
      queryBaselineHits += baselineRankProviderCatalog(catalog, query).length;
    }
  }
  const queryBaselineMs = performance.now() - queryBaselineStart;

  const queryOptStart = performance.now();
  let queryOptHits = 0;
  for (let round = 0; round < queryRounds; round += 1) {
    for (const query of MULTI_TOKEN_QUERIES) {
      queryOptHits += rankProviderCatalog(catalog, query).length;
    }
  }
  const queryOptMs = performance.now() - queryOptStart;
  assert.equal(queryOptHits, queryBaselineHits);

  console.log(`\n=== size=${size.toLocaleString()} catalog entries ===`);
  console.log(
    `empty query sort (x${emptyRounds}): baseline ${emptyBaselineMs.toFixed(2)} ms -> optimized ${emptyOptMs.toFixed(2)} ms (${formatSpeedup(emptyBaselineMs, emptyOptMs)})`,
  );
  console.log(
    `multi-token queries (${MULTI_TOKEN_QUERIES.length} queries x ${queryRounds}): baseline ${queryBaselineMs.toFixed(2)} ms -> optimized ${queryOptMs.toFixed(2)} ms (${formatSpeedup(queryBaselineMs, queryOptMs)})`,
  );
}
