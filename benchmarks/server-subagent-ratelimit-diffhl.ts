import assert from "node:assert";
import { performance } from "node:perf_hooks";
import {
  balanceToneFromRemaining,
  toneFromUsedPct,
  windowFromReportedDuration,
  windowFromUsedPct,
  type UsageBalance,
  type UsageWindow,
} from "../paseo/packages/plugin/src/server/usage.ts";
import { HIGHLIGHT_MAX_SOURCE_BYTES } from "../paseo/packages/highlight/src/index.ts";
import { z } from "../paseo/node_modules/zod/index.js";
import {
  parseClaudeSubagentMeta,
  readTotalTokens,
} from "../paseo/packages/server/src/server/agent/providers/claude/subagents/replay-source.ts";
import { readClaudeRateLimitUsage } from "../paseo/packages/server/src/server/agent/providers/claude/rate-limit-usage.ts";
import {
  readCodexRateLimitUsage,
  type ObservedCodexUsage,
} from "../paseo/packages/server/src/server/agent/providers/codex/rate-limit-usage.ts";
import {
  buildFileContent,
  exceedsSourceBudget,
  hasOversizedLine,
} from "../paseo/packages/server/src/server/utils/diff-highlighter.ts";

// ---------------------------------------------------------------------------
// 1. Baseline: Claude subagent replay meta + token counters (Zod safeParse)
// ---------------------------------------------------------------------------

const BaselineClaudeSubagentMetaSchema = z.object({
  agentType: z.string().optional().catch(undefined),
  description: z.string().optional().catch(undefined),
  toolUseId: z.string().optional().catch(undefined),
  spawnDepth: z.number().optional().catch(undefined),
  finished: z.boolean().optional().catch(undefined),
});

function baselineParseClaudeSubagentMeta(contents: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch {
    return null;
  }
  const result = BaselineClaudeSubagentMetaSchema.safeParse(parsed);
  if (!result.success) return null;
  const meta = result.data;
  const hasAnyField =
    meta.agentType !== undefined ||
    meta.description !== undefined ||
    meta.toolUseId !== undefined ||
    meta.spawnDepth !== undefined ||
    meta.finished !== undefined;
  return hasAnyField ? meta : null;
}

const BaselineClaudeReplayUsageSchema = z.object({
  input_tokens: z.number().optional().catch(undefined),
  cache_creation_input_tokens: z.number().optional().catch(undefined),
  cache_read_input_tokens: z.number().optional().catch(undefined),
  output_tokens: z.number().optional().catch(undefined),
});

function baselineReadTotalTokens(raw: unknown): number | undefined {
  const parsed = BaselineClaudeReplayUsageSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  const { input_tokens, cache_creation_input_tokens, cache_read_input_tokens, output_tokens } =
    parsed.data;
  const counters = [
    input_tokens,
    cache_creation_input_tokens,
    cache_read_input_tokens,
    output_tokens,
  ];
  if (counters.every((counter) => counter === undefined)) return undefined;
  return counters.reduce((total: number, counter) => total + (counter ?? 0), 0);
}

// ---------------------------------------------------------------------------
// 2. Baseline: Claude & Codex rate-limit usage parsing (Zod safeParse)
// ---------------------------------------------------------------------------

const WINDOW_SPECS: Record<
  string,
  { id: string; label: string; shortLabel: string; durationSeconds: number }
> = {
  five_hour: { id: "five_hour", label: "Session", shortLabel: "5h", durationSeconds: 5 * 3600 },
  seven_day: { id: "weekly", label: "Weekly", shortLabel: "wk", durationSeconds: 7 * 86400 },
};

const BaselineClaudeWindowSchema = z.object({
  utilization: z.number().finite().optional(),
  resetsAt: z.number().finite().optional(),
});

const BaselineClaudeInfoSchema = z.object({
  rateLimitType: z.string().optional(),
  utilization: z.number().finite().optional(),
  resetsAt: z.number().finite().optional(),
  unifiedWindows: z.record(z.string(), z.unknown()).optional(),
});

function epochSecondsToIso(seconds: number | null | undefined): string | null {
  if (seconds == null) return null;
  const ms = seconds * 1000;
  const date = new Date(ms);
  return Number.isFinite(ms) && Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function baselineReadClaudeRateLimitUsage(info: unknown): UsageWindow[] | null {
  const parsed = BaselineClaudeInfoSchema.safeParse(info);
  if (!parsed.success) return null;
  const windows = new Map<string, UsageWindow>();
  for (const [name, raw] of Object.entries(parsed.data.unifiedWindows ?? {})) {
    const spec = WINDOW_SPECS[name];
    const window = BaselineClaudeWindowSchema.safeParse(raw);
    if (!spec || !window.success || window.data.utilization === undefined) continue;
    const usedPct = Math.max(0, Math.min(100, Math.round(window.data.utilization * 10_000) / 100));
    windows.set(
      spec.id,
      windowFromUsedPct({
        id: spec.id,
        label: spec.label,
        shortLabel: spec.shortLabel,
        summary: true,
        utilizationPct: usedPct,
        durationSeconds: spec.durationSeconds,
        resetsAt: epochSecondsToIso(window.data.resetsAt),
        tone: toneFromUsedPct(usedPct),
      }),
    );
  }
  const { rateLimitType, utilization, resetsAt } = parsed.data;
  const topLevelSpec = rateLimitType ? WINDOW_SPECS[rateLimitType] : undefined;
  if (topLevelSpec && utilization !== undefined && !windows.has(topLevelSpec.id)) {
    const usedPct = Math.max(0, Math.min(100, Math.round(utilization * 10_000) / 100));
    windows.set(
      topLevelSpec.id,
      windowFromUsedPct({
        id: topLevelSpec.id,
        label: topLevelSpec.label,
        shortLabel: topLevelSpec.shortLabel,
        summary: true,
        utilizationPct: usedPct,
        durationSeconds: topLevelSpec.durationSeconds,
        resetsAt: epochSecondsToIso(resetsAt),
        tone: toneFromUsedPct(usedPct),
      }),
    );
  }
  return [...windows.values()];
}

const BaselineCodexWindowSchema = z.object({
  usedPercent: z.number().finite(),
  windowDurationMins: z.number().finite().nullish(),
  resetsAt: z.number().finite().nullish(),
});

const BaselineCodexIndividualSchema = z.object({
  usedPercent: z.number().finite().nullish(),
  remainingPercent: z.number().finite().nullish(),
  resetsAt: z.number().finite().nullish(),
});

const BaselineCodexCreditsSchema = z.object({
  balance: z.union([z.number().finite(), z.string()]).nullish(),
});

const BaselineCodexSnapshotSchema = z.object({
  limitId: z.string().nullish(),
  limitName: z.string().nullish(),
  planType: z.string().nullish(),
  primary: z.unknown().optional(),
  secondary: z.unknown().optional(),
  individualLimit: z.unknown().optional(),
  credits: z.unknown().optional(),
});

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function baselineReadCodexRateLimitUsage(snapshot: unknown): ObservedCodexUsage | null {
  const parsed = BaselineCodexSnapshotSchema.safeParse(snapshot);
  if (!parsed.success) return null;

  const limitId = parsed.data.limitId?.trim() || null;
  const limitName = parsed.data.limitName?.trim() || null;
  const isDefaultBucket = !limitId || limitId === "codex";
  const scope = isDefaultBucket
    ? undefined
    : { id: `limit:${encodeURIComponent(limitId)}`, label: limitName || limitId };

  const windows: UsageWindow[] = [];
  const slots = [
    ["primary", parsed.data.primary],
    ["secondary", parsed.data.secondary],
  ] as const;
  for (const [slot, raw] of slots) {
    const p = BaselineCodexWindowSchema.safeParse(raw);
    if (!p.success) continue;
    const isPrimary = slot === "primary";
    const durationSeconds =
      p.data.windowDurationMins != null ? p.data.windowDurationMins * 60 : null;
    const usedPct = clampPct(p.data.usedPercent);
    windows.push(
      windowFromReportedDuration({
        durationSeconds,
        unknown: {
          id: isPrimary ? "unknown_primary" : "unknown_secondary",
          label: isPrimary ? "Primary limit" : "Secondary limit",
          shortLabel: "",
        },
        scope,
        summary: isDefaultBucket,
        utilizationPct: usedPct,
        resetsAt: epochSecondsToIso(p.data.resetsAt),
        tone: toneFromUsedPct(usedPct),
      }),
    );
  }

  const ind = BaselineCodexIndividualSchema.safeParse(parsed.data.individualLimit);
  if (ind.success) {
    let usedPct: number | undefined;
    if (ind.data.usedPercent != null) {
      usedPct = clampPct(ind.data.usedPercent);
    } else if (ind.data.remainingPercent != null) {
      usedPct = clampPct(100 - clampPct(ind.data.remainingPercent));
    }
    if (usedPct !== undefined) {
      const remainingPct =
        ind.data.remainingPercent != null ? clampPct(ind.data.remainingPercent) : 100 - usedPct;
      windows.push({
        id: "individual_limit",
        label: "Individual spend limit",
        summary: true,
        usedPct,
        remainingPct,
        resetsAt: epochSecondsToIso(ind.data.resetsAt),
        tone: toneFromUsedPct(usedPct),
      });
    }
  }

  let credit: UsageBalance | null = null;
  const cred = BaselineCodexCreditsSchema.safeParse(parsed.data.credits);
  if (cred.success && cred.data.balance != null) {
    let balance: number;
    if (typeof cred.data.balance === "number") {
      balance = cred.data.balance;
    } else {
      const trimmed = cred.data.balance.trim();
      balance =
        trimmed.length === 0 ? NaN : /^-?\d+(?:\.\d+)?$/u.test(trimmed) ? Number(trimmed) : NaN;
    }
    if (Number.isFinite(balance)) {
      credit = {
        id: "credits",
        label: "Credits",
        remaining: balance,
        unit: "credits",
        tone: balanceToneFromRemaining(balance),
      };
    }
  }

  const balances = credit ? [credit] : [];
  const planLabel = parsed.data.planType?.trim() || undefined;
  return { windows, balances, ...(planLabel ? { planLabel } : {}) };
}

// ---------------------------------------------------------------------------
// 3. Baseline: diff-highlighter budget & helper checks
// ---------------------------------------------------------------------------

const MAX_DIFF_HIGHLIGHT_LINE_CHARS = 10_000;

function baselineBuildFileContent(lineMap: Map<number, string>): string {
  if (lineMap.size === 0) return "";
  const lineNumbers = Array.from(lineMap.keys()).sort((a, b) => a - b);
  const minLine = lineNumbers[0]!;
  const maxLine = lineNumbers[lineNumbers.length - 1]!;
  const lines: string[] = [];
  for (let i = minLine; i <= maxLine; i++) {
    lines.push(lineMap.get(i) ?? "");
  }
  return lines.join("\n");
}

function baselineHasOversizedLine(content: string): boolean {
  let lineStart = 0;
  for (let index = 0; index <= content.length; index++) {
    if (index !== content.length && content.charCodeAt(index) !== 10) continue;
    if (index - lineStart > MAX_DIFF_HIGHLIGHT_LINE_CHARS) return true;
    lineStart = index + 1;
  }
  return false;
}

function baselineExceedsSourceBudget(content: string): boolean {
  return (
    content.length > HIGHLIGHT_MAX_SOURCE_BYTES ||
    Buffer.byteLength(content) > HIGHLIGHT_MAX_SOURCE_BYTES
  );
}

// ---------------------------------------------------------------------------
// Benchmark harness (paired alternating trials)
// ---------------------------------------------------------------------------

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function runPaired(
  name: string,
  baselineFn: () => unknown,
  optimizedFn: () => unknown,
  warmup = 5,
  trials = 25,
) {
  // Verify equivalence before timing
  assert.deepEqual(optimizedFn(), baselineFn(), `${name}: optimized !== baseline`);

  for (let i = 0; i < warmup; i++) {
    baselineFn();
    optimizedFn();
  }

  const baseTimes: number[] = [];
  const optTimes: number[] = [];
  for (let i = 0; i < trials; i++) {
    if (i % 2 === 0) {
      const t0 = performance.now();
      baselineFn();
      baseTimes.push(performance.now() - t0);
      const t1 = performance.now();
      optimizedFn();
      optTimes.push(performance.now() - t1);
    } else {
      const t1 = performance.now();
      optimizedFn();
      optTimes.push(performance.now() - t1);
      const t0 = performance.now();
      baselineFn();
      baseTimes.push(performance.now() - t0);
    }
  }

  const baseMed = median(baseTimes);
  const optMed = median(optTimes);
  const speedup = baseMed / optMed;
  console.log(
    `${name.padEnd(46)} baseline=${baseMed.toFixed(3)}ms  optimized=${optMed.toFixed(3)}ms  speedup=${speedup.toFixed(2)}x`,
  );
}

// ---------------------------------------------------------------------------
// Fixture generation
// ---------------------------------------------------------------------------

const ENTRY_COUNT = 10_000;

const usageEntries: unknown[] = Array.from({ length: ENTRY_COUNT }, (_, i) => {
  const mod = i % 10;
  if (mod === 0) return undefined;
  if (mod === 1)
    return { input_tokens: 120 + i, output_tokens: 45, cache_read_input_tokens: "bad" };
  if (mod === 2) return {};
  return {
    input_tokens: 100 + (i % 500),
    cache_creation_input_tokens: 2_000,
    cache_read_input_tokens: 18_000 + (i % 4_000),
    output_tokens: 150 + (i % 300),
  };
});

const metaStrings: string[] = Array.from({ length: ENTRY_COUNT }, (_, i) => {
  const mod = i % 10;
  if (mod === 0) return '{"unrelated":true}';
  if (mod === 1) return '{"agentType":"Explore","description":"Scan files"}';
  return JSON.stringify({
    agentType: "general-purpose",
    description: `Task ${i}`,
    toolUseId: `toolu_${i}`,
    spawnDepth: (i % 3) + 1,
    finished: i % 2 === 0,
  });
});

const claudeEvents: unknown[] = Array.from({ length: ENTRY_COUNT }, (_, i) => {
  const mod = i % 5;
  if (mod === 0) {
    return {
      status: "allowed",
      rateLimitType: "five_hour",
      utilization: 0.42,
      resetsAt: 1795725600 + i,
    };
  }
  if (mod === 1) return null;
  return {
    status: "allowed_warning",
    rateLimitType: "seven_day",
    utilization: 0.85,
    resetsAt: 1795917600 + i,
    unifiedWindows: {
      five_hour: { utilization: 0.65, resetsAt: 1795725600 + i, status: "allowed" },
      seven_day: { utilization: 0.85, resetsAt: 1795917600 + i, status: "allowed_warning" },
    },
  };
});

const codexSnapshots: unknown[] = Array.from({ length: ENTRY_COUNT }, (_, i) => {
  const mod = i % 5;
  if (mod === 0) return null;
  if (mod === 1) {
    return {
      limitId: "codex_spark",
      limitName: "Codex Spark",
      primary: { usedPercent: 70, windowDurationMins: 300, resetsAt: null },
      secondary: null,
    };
  }
  return {
    limitId: "codex",
    limitName: null,
    planType: "pro",
    primary: { usedPercent: 24 + (i % 50), windowDurationMins: 300, resetsAt: 1795725600 + i },
    secondary: { usedPercent: 80 + (i % 15), windowDurationMins: 10080, resetsAt: 1795917600 + i },
    individualLimit: { remainingPercent: 85, resetsAt: 1796000000 + i },
    credits: { balance: "42.5" },
  };
});

// 200 KB diff-highlighter fixtures
const LINE_TEMPLATE =
  "export function computeTokenBudget(input: string, maxBytes: number): boolean {\n";
const lines200kCount = Math.floor((200 * 1024) / LINE_TEMPLATE.length);
const file200k = LINE_TEMPLATE.repeat(lines200kCount);
const file60k = LINE_TEMPLATE.repeat(Math.floor((60 * 1024) / LINE_TEMPLATE.length));
const lineMap200k = new Map<number, string>();
for (let i = 1; i <= lines200kCount; i++) {
  lineMap200k.set(i, LINE_TEMPLATE.slice(0, -1));
}
// Verify unsorted keys too
const sparseUnsortedMap = new Map<number, string>([
  [500, "last"],
  [10, "first"],
  [250, "middle"],
]);
assert.deepEqual(buildFileContent(sparseUnsortedMap), baselineBuildFileContent(sparseUnsortedMap));

console.log("=== Server Subagent Replay + Rate-Limit + Diff-Highlighter Paired Benchmarks ===");

runPaired(
  "readTotalTokens (10k entries)",
  () => usageEntries.map(baselineReadTotalTokens),
  () => usageEntries.map(readTotalTokens),
);

runPaired(
  "parseClaudeSubagentMeta (10k entries)",
  () => metaStrings.map(baselineParseClaudeSubagentMeta),
  () => metaStrings.map(parseClaudeSubagentMeta),
);

runPaired(
  "readClaudeRateLimitUsage (10k events)",
  () => claudeEvents.map(baselineReadClaudeRateLimitUsage),
  () => claudeEvents.map(readClaudeRateLimitUsage),
);

runPaired(
  "readCodexRateLimitUsage (10k events)",
  () => codexSnapshots.map(baselineReadCodexRateLimitUsage),
  () => codexSnapshots.map(readCodexRateLimitUsage),
);

runPaired(
  "exceedsSourceBudget (200KB + 60KB x 200)",
  () => {
    let count = 0;
    for (let i = 0; i < 200; i++) {
      if (baselineExceedsSourceBudget(file60k)) count++;
      if (baselineExceedsSourceBudget(file200k)) count++;
    }
    return count;
  },
  () => {
    let count = 0;
    for (let i = 0; i < 200; i++) {
      if (exceedsSourceBudget(file60k)) count++;
      if (exceedsSourceBudget(file200k)) count++;
    }
    return count;
  },
);

runPaired(
  "hasOversizedLine (200KB x 200)",
  () => {
    let count = 0;
    for (let i = 0; i < 200; i++) {
      if (baselineHasOversizedLine(file200k)) count++;
    }
    return count;
  },
  () => {
    let count = 0;
    for (let i = 0; i < 200; i++) {
      if (hasOversizedLine(file200k)) count++;
    }
    return count;
  },
);

runPaired(
  "buildFileContent (200KB / ~2.6k lines x 200)",
  () => {
    let out = "";
    for (let i = 0; i < 200; i++) {
      out = baselineBuildFileContent(lineMap200k);
    }
    return out;
  },
  () => {
    let out = "";
    for (let i = 0; i < 200; i++) {
      out = buildFileContent(lineMap200k);
    }
    return out;
  },
);
