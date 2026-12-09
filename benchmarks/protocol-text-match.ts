import assert from "node:assert/strict";
import {
  compareMatchClasses,
  fuzzyPolicyForToken,
  prepareTextFieldsMatchClass,
  prepareTextFieldsScorer,
  textFieldsMatchClass,
  type FuzzyPolicy,
  type MatchClass,
  type MatchOptions,
  type MatchScore,
  type TextFieldsOptions,
} from "../paseo/packages/protocol/src/search/text-match.ts";

// --- Exact pre-optimization baseline implementations ---

const TIER_EXACT = 0;
const TIER_WHOLE_WORD = 1;
const TIER_PREFIX = 2;
const TIER_WORD_START = 3;
const TIER_SUBSTRING = 4;
const TIER_SUBSEQUENCE = 5;

const BASELINE_MATCH_CLASS_ORDER: readonly MatchClass[] = ["word", "inside-word", "scattered"];

function baselineCompareMatchClasses(a: MatchClass, b: MatchClass): number {
  return BASELINE_MATCH_CLASS_ORDER.indexOf(a) - BASELINE_MATCH_CLASS_ORDER.indexOf(b);
}

function baselineIsWordBoundaryChar(ch: string | undefined): boolean {
  if (ch === undefined) return true;
  return !/[a-z0-9]/.test(ch);
}

function baselineScoreSubstringMatch(query: string, text: string): MatchScore | null {
  let bestTier = TIER_SUBSEQUENCE;
  let bestOffset = -1;
  let pos = 0;
  while (pos <= text.length - query.length) {
    const found = text.indexOf(query, pos);
    if (found === -1) break;
    const startsAtBoundary = found === 0 || baselineIsWordBoundaryChar(text[found - 1]);
    if (startsAtBoundary && baselineIsWordBoundaryChar(text[found + query.length])) {
      return { tier: TIER_WHOLE_WORD, offset: found };
    }
    let tier = TIER_SUBSTRING;
    if (found === 0) tier = TIER_PREFIX;
    else if (startsAtBoundary) tier = TIER_WORD_START;
    if (tier < bestTier) {
      bestTier = tier;
      bestOffset = found;
    }
    pos = found + 1;
  }
  return bestOffset === -1 ? null : { tier: bestTier, offset: bestOffset };
}

function baselineScoreSubsequenceMatch(query: string, text: string): MatchScore | null {
  const first = query[0];
  let start = text.indexOf(first);
  if (start === -1) return null;
  const end = text.lastIndexOf(query[query.length - 1]);
  const latestStart = end - query.length + 1;
  if (start > latestStart || /\s/u.test(first)) return null;
  while (start !== -1 && start <= latestStart) {
    let queryIndex = 1;
    let index = start + 1;
    while (queryIndex < query.length && index <= end) {
      const char = text[index++];
      if (/\s/u.test(char)) break;
      if (char === query[queryIndex]) queryIndex += 1;
    }
    if (queryIndex === query.length) {
      return { tier: TIER_SUBSEQUENCE, offset: start, spread: index - start };
    }
    start = text.indexOf(first, index);
  }
  return null;
}

function baselineCompareMatchScores(a: MatchScore, b: MatchScore): number {
  if (a.tier !== b.tier) return a.tier - b.tier;
  if (a.offset !== b.offset) return a.offset - b.offset;
  return (a.spread ?? 0) - (b.spread ?? 0);
}

function baselineScoreMatch(
  query: string,
  text: string,
  options: MatchOptions = {},
): MatchScore | null {
  if (!query) return { tier: TIER_EXACT, offset: 0 };
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (t === q) return { tier: TIER_EXACT, offset: 0 };

  const substring = baselineScoreSubstringMatch(q, t);
  const exact =
    substring ?? (options.subsequence === false ? null : baselineScoreSubsequenceMatch(q, t));
  if (exact) return exact;
  return null;
}

function baselineTokenizeQuery(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

function baselineBestTokenScore(
  token: string,
  fields: string[],
  options: TextFieldsOptions,
): MatchScore | null {
  const fuzzy: FuzzyPolicy | null = options.typoTolerant ? fuzzyPolicyForToken(token) : null;
  const matchOptions = { fuzzy, subsequence: options.subsequence };
  let best: MatchScore | null = null;
  for (const field of fields) {
    const score = baselineScoreMatch(token, field, matchOptions);
    if (score?.tier === TIER_EXACT) return score;
    if (score && (!best || baselineCompareMatchScores(score, best) < 0)) best = score;
  }
  return best;
}

function baselineMatchClassOfTier(tier: number): MatchClass {
  if (tier <= TIER_WORD_START) return "word";
  if (tier === TIER_SUBSTRING) return "inside-word";
  return "scattered";
}

function baselineTextFieldsMatchClass(
  query: string,
  fields: string[],
  options: TextFieldsOptions = {},
): MatchClass | null {
  let loosest: MatchClass = "word";
  for (const token of baselineTokenizeQuery(query)) {
    const score = baselineBestTokenScore(token, fields, options);
    if (!score) return null;
    const tokenClass = baselineMatchClassOfTier(score.tier);
    if (baselineCompareMatchClasses(tokenClass, loosest) > 0) loosest = tokenClass;
  }
  return loosest;
}

function baselinePrepareTextFieldsScorer(query: string): (fields: string[]) => MatchScore | null {
  const tokens = baselineTokenizeQuery(query);
  return (fields) => {
    let tier = TIER_EXACT;
    let offset = 0;
    let spread = 0;
    for (const token of tokens) {
      const score = baselineBestTokenScore(token, fields, {});
      if (!score) return null;
      tier += score.tier;
      offset += score.offset;
      spread += score.spread ?? token.length;
    }
    return { tier, offset, spread };
  };
}

// --- Helpers ---

function formatRatio(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "∞x";
  return `${(beforeMs / afterMs).toFixed(2)}x`;
}

function classCode(cls: MatchClass | null): number {
  if (cls === "word") return 1;
  if (cls === "inside-word") return 2;
  if (cls === "scattered") return 3;
  return 0;
}

// --- 1. compareMatchClasses (50M calls) ---

const COMPARE_ITERS = 50_000_000;
const CLASSES: readonly MatchClass[] = ["word", "inside-word", "scattered"];

for (const a of CLASSES) {
  for (const b of CLASSES) {
    assert.equal(compareMatchClasses(a, b), baselineCompareMatchClasses(a, b));
  }
}

const leftClasses: MatchClass[] = [];
const rightClasses: MatchClass[] = [];
for (let i = 0; i < 64; i += 1) {
  leftClasses.push(CLASSES[i % 3]!);
  rightClasses.push(CLASSES[(i * 7 + 1) % 3]!);
}

function benchCompare(fn: (a: MatchClass, b: MatchClass) => number, iters: number) {
  let sum = 0;
  const start = performance.now();
  for (let i = 0; i < iters; i += 1) {
    sum += fn(leftClasses[i & 63]!, rightClasses[i & 63]!);
  }
  return { ms: performance.now() - start, sum };
}

// Warmup
benchCompare(baselineCompareMatchClasses, 1_000_000);
benchCompare(compareMatchClasses, 1_000_000);

const cmpBase = benchCompare(baselineCompareMatchClasses, COMPARE_ITERS);
const cmpOpt = benchCompare(compareMatchClasses, COMPARE_ITERS);
assert.equal(cmpOpt.sum, cmpBase.sum);

console.log(`=== compareMatchClasses (${(COMPARE_ITERS / 1_000_000).toFixed(0)}M calls) ===`);
console.log(
  `baseline: ${cmpBase.ms.toFixed(2)} ms | optimized: ${cmpOpt.ms.toFixed(2)} ms | speedup: ${formatRatio(cmpBase.ms, cmpOpt.ms)}`,
);

// --- 2. textFieldsMatchClass / prepareTextFieldsMatchClass (1M calls) ---

const FIELD_ITERS = 1_000_000;

const fixtures: string[][] = [
  ["STRIPE", "workspaces/stripe-billing", "add stripe to billing", "stripe"],
  ["starlight", "stripe integrations", "billing/internal/fixtures", "billing"],
  ["oauth-refactor", "fix-login-bug", "Login page fix", "auth-service"],
  ["fix", "oauth", "workspaces/core-api", "main"],
  ["fix", "login", "feat/session-restore", "packages/app"],
  ["revamp configuration editor", "feat/config-ui", "paseo/app", "main"],
  ["unrelated", "deploy", "quality checks", "lint"],
  ["Label as Design", "feat/label-picker", "workspace-labels", "design"],
];

const scenarios = [
  { name: 'multi-token "stripe billing"', query: "stripe billing" },
  { name: 'multi-token "fix auth"', query: "fix auth" },
  { name: 'single-token "auth"', query: "auth" },
  { name: 'subsequence "fix lgn"', query: "fix lgn" },
];

for (const { name, query } of scenarios) {
  const prepared = prepareTextFieldsMatchClass(query);
  for (const fields of fixtures) {
    const expected = baselineTextFieldsMatchClass(query, fields);
    assert.equal(textFieldsMatchClass(query, fields), expected);
    assert.equal(prepared(fields), expected);
  }

  function benchDirect(
    fn: (q: string, f: string[]) => MatchClass | null,
    iters: number,
  ): { ms: number; checksum: number } {
    let checksum = 0;
    const start = performance.now();
    for (let i = 0; i < iters; i += 1) {
      checksum += classCode(fn(query, fixtures[i & 7]!));
    }
    return { ms: performance.now() - start, checksum };
  }

  function benchPrepared(
    fn: (f: string[]) => MatchClass | null,
    iters: number,
  ): { ms: number; checksum: number } {
    let checksum = 0;
    const start = performance.now();
    for (let i = 0; i < iters; i += 1) {
      checksum += classCode(fn(fixtures[i & 7]!));
    }
    return { ms: performance.now() - start, checksum };
  }

  // Warmup
  benchDirect(baselineTextFieldsMatchClass, 50_000);
  benchDirect(textFieldsMatchClass, 50_000);
  benchPrepared(prepared, 50_000);

  const baseRes = benchDirect(baselineTextFieldsMatchClass, FIELD_ITERS);
  const optDirectRes = benchDirect(textFieldsMatchClass, FIELD_ITERS);
  const optPrepRes = benchPrepared(prepared, FIELD_ITERS);

  assert.equal(optDirectRes.checksum, baseRes.checksum);
  assert.equal(optPrepRes.checksum, baseRes.checksum);

  console.log(
    `\n=== textFieldsMatchClass ${name} (${(FIELD_ITERS / 1_000_000).toFixed(0)}M calls) ===`,
  );
  console.log(
    `baseline: ${baseRes.ms.toFixed(2)} ms | optimized direct: ${optDirectRes.ms.toFixed(2)} ms (${formatRatio(baseRes.ms, optDirectRes.ms)}) | prepared: ${optPrepRes.ms.toFixed(2)} ms (${formatRatio(baseRes.ms, optPrepRes.ms)})`,
  );
}

// --- 3. prepareTextFieldsScorer (1M calls) ---

const scoreQuery = "stripe billing";
const baseScorer = baselinePrepareTextFieldsScorer(scoreQuery);
const optScorer = prepareTextFieldsScorer(scoreQuery);

for (const fields of fixtures) {
  assert.deepEqual(optScorer(fields), baseScorer(fields));
}

function benchScorer(fn: (f: string[]) => MatchScore | null, iters: number) {
  let checksum = 0;
  const start = performance.now();
  for (let i = 0; i < iters; i += 1) {
    const match = fn(fixtures[i & 7]!);
    checksum += match ? 1 + match.tier + match.offset + (match.spread ?? 0) : 0;
  }
  return { ms: performance.now() - start, checksum };
}

benchScorer(baseScorer, 50_000);
benchScorer(optScorer, 50_000);

const scoreBase = benchScorer(baseScorer, FIELD_ITERS);
const scoreOpt = benchScorer(optScorer, FIELD_ITERS);
assert.equal(scoreOpt.checksum, scoreBase.checksum);

console.log(
  `\n=== prepareTextFieldsScorer "${scoreQuery}" (${(FIELD_ITERS / 1_000_000).toFixed(0)}M calls) ===`,
);
console.log(
  `baseline: ${scoreBase.ms.toFixed(2)} ms | optimized: ${scoreOpt.ms.toFixed(2)} ms | speedup: ${formatRatio(scoreBase.ms, scoreOpt.ms)}`,
);
