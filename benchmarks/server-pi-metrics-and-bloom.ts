import assert from "node:assert/strict";
import { z } from "../paseo/node_modules/zod/index.js";
import {
  buildSearchPageFilter,
  compileSearchPageFilter,
} from "../paseo/packages/server/src/server/agent/chat-search/page-filter.ts";
import {
  normalizeSearchText,
  stripSearchCarriageReturns,
} from "../paseo/packages/server/src/server/agent/chat-search/search-text.ts";
import {
  piReplayedTurns,
  piReplyStep,
} from "../paseo/packages/server/src/server/agent/providers/pi/metrics.ts";
import type { PiAgentMessage } from "../paseo/packages/server/src/server/agent/providers/pi/rpc-types.ts";
import {
  type MeasuredStep,
  ReplayedTurns,
  type TurnMessageReader,
} from "../paseo/packages/server/src/server/agent/providers/turn-metrics.ts";
import type { TimelineSearchPage } from "../paseo/packages/server/src/server/agent/timeline-projection.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline: Pi metrics (Zod schemas)
// ---------------------------------------------------------------------------

const baselineCount = z.number().nonnegative().optional().catch(undefined);
const baselineLabel = z.string().min(1).optional().catch(undefined);

const BaselinePiUsageSchema = z.object({
  input: z.number().nonnegative(),
  output: z.number().nonnegative(),
  cacheRead: z.number().nonnegative(),
  cacheWrite: z.number().nonnegative(),
  cost: z.object({ total: z.number().nonnegative() }).optional().catch(undefined),
});

const BaselinePiReplyMetricsSchema = z.object({
  model: baselineLabel,
  responseModel: baselineLabel,
  thinkingLevel: baselineLabel,
  usage: BaselinePiUsageSchema.optional().catch(undefined),
  timestamp: baselineCount,
  durationMs: baselineCount,
  stopReason: baselineLabel,
  errorMessage: z.string().nullable().optional().catch(undefined),
});

const BaselinePiTimedMessageSchema = z.object({
  timestamp: baselineCount,
  durationMs: baselineCount,
});

const BASELINE_UNFINISHED_STOP_REASONS = new Set(["toolUse", "error", "aborted"]);

function baselineModelName(reply: z.infer<typeof BaselinePiReplyMetricsSchema>): string | null {
  const model = reply.responseModel ?? reply.model;
  if (!model) return null;
  const level = reply.thinkingLevel;
  return level && level !== "off" ? `${model} (${level})` : model;
}

function baselinePiReplyStep(
  message: PiAgentMessage,
  ttftMs: number | null = null,
): MeasuredStep | null {
  if (message.role !== "assistant") return null;
  const reply = BaselinePiReplyMetricsSchema.parse(message);
  const usage = reply.usage;
  return {
    model: baselineModelName(reply),
    tokens: usage
      ? {
          input: usage.input,
          output: usage.output,
          cacheRead: usage.cacheRead,
          cacheWrite: usage.cacheWrite,
        }
      : null,
    costUsd: usage?.cost?.total ?? null,
    durationMs: reply.durationMs ?? null,
    ttftMs,
    endedAt:
      reply.timestamp !== undefined && reply.durationMs !== undefined
        ? reply.timestamp + reply.durationMs
        : null,
  };
}

function baselineIsFinalReply(message: PiAgentMessage): boolean {
  if (message.role !== "assistant" || message.errorMessage) return false;
  return !BASELINE_UNFINISHED_STOP_REASONS.has(message.stopReason ?? "");
}

const baselineReader: TurnMessageReader<PiAgentMessage> = {
  prompt: (message) =>
    message.role === "user"
      ? { startedAt: BaselinePiTimedMessageSchema.parse(message).timestamp ?? null }
      : null,
  reply: (message) => {
    const step = baselinePiReplyStep(message);
    return step
      ? {
          step,
          final: baselineIsFinalReply(message),
          endedOnTools: message.role === "assistant" && message.stopReason === "toolUse",
        }
      : null;
  },
  toolRun: (message) => {
    if (message.role !== "toolResult") return undefined;
    const { timestamp, durationMs } = BaselinePiTimedMessageSchema.parse(message);
    if (timestamp === undefined || durationMs === undefined || durationMs > timestamp) return null;
    return [timestamp - durationMs, timestamp];
  },
};

function baselinePiReplayedTurns(): ReplayedTurns<PiAgentMessage> {
  return new ReplayedTurns(baselineReader);
}

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline: chat-search bloom filter
// ---------------------------------------------------------------------------

const ALPHABET = 36;
const ROLE_BYTES = 2048;
const HASH_MASK = ROLE_BYTES * 8 - 1;
const TRIGRAM_SPACE = ALPHABET ** 3;

function baselineGrams(text: string, width: 3 | 5, visit: (gram: number) => void): void {
  const prefixSpace = ALPHABET ** (width - 1);
  const salt = width === 5 ? TRIGRAM_SPACE : 0;
  let rolling = 0;
  let length = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text.charCodeAt(index);
    let value = -1;
    if (char >= 97 && char <= 122) value = char - 97;
    else if (char >= 48 && char <= 57) value = char - 22;
    if (value < 0) {
      rolling = 0;
      length = 0;
      continue;
    }
    rolling = (rolling % prefixSpace) * ALPHABET + value;
    if (++length >= width) visit(rolling + salt);
  }
}

function baselineHashBits(gram: number, visit: (bit: number) => void): void {
  const hash = Math.imul(gram ^ (gram >>> 16), 0x45d9f3b);
  visit((hash ^ (hash >>> 16)) & HASH_MASK);
  visit((Math.imul(hash ^ (hash >>> 11), 0x27d4eb2d) >>> 12) & HASH_MASK);
}

function baselineBuildSearchPageFilter(rows: TimelineSearchPage["rows"]): Uint8Array {
  const bits = new Uint8Array(ROLE_BYTES * 2);
  let offset = 0;
  const mark = (bit: number) => {
    bits[offset + (bit >> 3)]! |= 1 << (bit & 7);
  };
  const markGram = (gram: number) => baselineHashBits(gram, mark);
  for (const { item } of rows) {
    offset = item.type === "assistant_message" ? ROLE_BYTES : 0;
    const text = normalizeSearchText(stripSearchCarriageReturns(item.text));
    baselineGrams(text, 3, markGram);
    baselineGrams(text, 5, markGram);
  }
  return bits;
}

function baselineCompileSearchPageFilter(
  query: string,
): ((bits: Uint8Array) => boolean) | undefined {
  const terms = query.trim().toLowerCase().split(/\s+/);
  if (terms.some((term) => !/^[a-z0-9]{3,}$/.test(term))) return;
  const required = new Set<number>();
  for (const term of terms) {
    baselineGrams(term, term.length >= 5 ? 5 : 3, (gram) =>
      baselineHashBits(gram, (bit) => required.add(bit)),
    );
  }
  const queryBits = [...required];
  return (bits) => {
    if (bits.length !== ROLE_BYTES * 2) return true;
    const matches = (offset: number) =>
      queryBits.every((bit) => (bits[offset + (bit >> 3)]! & (1 << (bit & 7))) !== 0);
    return matches(0) || matches(ROLE_BYTES);
  };
}

// ---------------------------------------------------------------------------
// Deterministic datasets & harness
// ---------------------------------------------------------------------------

function buildPiMessages(count: number): PiAgentMessage[] {
  const messages: PiAgentMessage[] = [];
  let ts = 1_700_000_000_000;
  for (let i = 0; i < count; i++) {
    ts += 1_500;
    const mod = i % 10;
    if (mod === 0) {
      messages.push({
        role: "user",
        content: `Inspect module ${i} and optimize hot path`,
        timestamp: ts,
      } as PiAgentMessage);
    } else if (mod === 2 || mod === 5) {
      messages.push({
        role: "toolResult",
        toolCallId: `tc-${i}`,
        toolName: "bash",
        content: [{ type: "text", text: "ok" }],
        isError: false,
        timestamp: ts,
        durationMs: mod === 2 ? 420 : undefined,
      } as PiAgentMessage);
    } else if (mod === 7) {
      // Partial / malformed fields to exercise fallback paths
      messages.push({
        role: "assistant",
        content: [{ type: "text", text: "partial reply" }],
        model: "claude-sonnet-4-6",
        thinkingLevel: "off",
        usage: { input: -1, output: 100, cacheRead: 0, cacheWrite: 0 },
        timestamp: ts,
        durationMs: "slow",
        stopReason: "stop",
      } as unknown as PiAgentMessage);
    } else {
      messages.push({
        role: "assistant",
        content: [{ type: "text", text: `response ${i}` }],
        provider: "anthropic",
        model: "claude-sonnet-4-6",
        responseModel: mod % 2 === 0 ? "claude-sonnet-4-6-20260101" : undefined,
        thinkingLevel: mod === 1 ? "high" : undefined,
        stopReason: mod === 1 || mod === 4 ? "toolUse" : "stop",
        usage: {
          input: 1_200 + (i % 500),
          output: 400 + (i % 300),
          cacheRead: 8_000 + (i % 1_000),
          cacheWrite: i % 4 === 0 ? 250 : 0,
          cost: mod === 3 ? undefined : { total: 0.0145 },
        },
        timestamp: ts,
        durationMs: 2_300 + (i % 700),
      } as PiAgentMessage);
    }
  }
  return messages;
}

function buildChatRows(count: number): TimelineSearchPage["rows"] {
  const rows: TimelineSearchPage["rows"] = [];
  const templates = [
    "Refactored the timeline projection pipeline to batch SQLite writes and eliminate redundant JSON parsing across large workspaces.",
    "export function computeDigest(entries: readonly Record<string, number>[]): number { let acc = 0; for (let i = 0; i < entries.length; i++) acc += entries[i]!.value; return acc; }",
    "Investigated latency spikes in PageFilter construction when re-indexing 5000 historical messages with mixed TypeScript &amp; shell snippets.",
    "Check build output:\r\nPASS src/server/agent/providers/pi/metrics.test.ts (11 tests, 42ms)\r\nPASS src/server/agent/chat-search/page-filter.test.ts",
    "Unicode edge case with KELVIN sign, café notes, and emoji 🧪 alongside identifier searchFilterToken42.",
  ];
  for (let i = 0; i < count; i++) {
    const base = templates[i % templates.length]!;
    rows.push({
      seqEnd: i + 1,
      item: {
        type: i % 2 === 0 ? "user_message" : "assistant_message",
        text: `${base} [msg_${i}_seq_${i * 7}]`,
      },
    });
  }
  return rows;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function benchSync<T>(fn: () => T, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i++) fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  return median(times);
}

function runReplay(
  messages: readonly PiAgentMessage[],
  factory: () => ReplayedTurns<PiAgentMessage>,
) {
  const turns = factory();
  const out = [];
  for (let i = 0; i < messages.length; i++) {
    const closed = turns.observe(messages[i]!);
    if (closed.length > 0) out.push(closed);
  }
  const tail = turns.end();
  if (tail.length > 0) out.push(tail);
  return out;
}

function main(): void {
  console.log("Server Pi Metrics & Bloom Filter Benchmark (median ms)");
  console.log("=".repeat(82));

  // 1. piReplyStep (10,000 messages)
  const piMessages = buildPiMessages(10_000);
  const baseReplyOut = piMessages.map((m) => baselinePiReplyStep(m));
  const optReplyOut = piMessages.map((m) => piReplyStep(m));
  assert.deepEqual(optReplyOut, baseReplyOut, "Equivalence failed for piReplyStep");

  const replyBaseMs = benchSync(
    () => {
      let count = 0;
      for (let i = 0; i < piMessages.length; i++) {
        if (baselinePiReplyStep(piMessages[i]!) !== null) count++;
      }
      return count;
    },
    3,
    11,
  );
  const replyOptMs = benchSync(
    () => {
      let count = 0;
      for (let i = 0; i < piMessages.length; i++) {
        if (piReplyStep(piMessages[i]!) !== null) count++;
      }
      return count;
    },
    3,
    11,
  );
  console.log(
    `${"piReplyStep (10k messages)".padEnd(36)} | base: ${replyBaseMs
      .toFixed(2)
      .padStart(8)}ms | opt: ${replyOptMs.toFixed(2).padStart(7)}ms | ${(replyBaseMs / replyOptMs)
      .toFixed(2)
      .padStart(6)}x`,
  );

  // 2. piReplayedTurns (10,000 messages)
  const baseReplayOut = runReplay(piMessages, baselinePiReplayedTurns);
  const optReplayOut = runReplay(piMessages, piReplayedTurns);
  assert.deepEqual(optReplayOut, baseReplayOut, "Equivalence failed for piReplayedTurns");

  const replayBaseMs = benchSync(() => runReplay(piMessages, baselinePiReplayedTurns), 3, 11);
  const replayOptMs = benchSync(() => runReplay(piMessages, piReplayedTurns), 3, 11);
  console.log(
    `${"piReplayedTurns (10k messages)".padEnd(36)} | base: ${replayBaseMs
      .toFixed(2)
      .padStart(8)}ms | opt: ${replayOptMs
      .toFixed(2)
      .padStart(7)}ms | ${(replayBaseMs / replayOptMs).toFixed(2).padStart(6)}x`,
  );

  // 3. buildSearchPageFilter (5,000 chat messages)
  const chatRows = buildChatRows(5_000);
  const baseFilterBits = baselineBuildSearchPageFilter(chatRows);
  const optFilterBits = buildSearchPageFilter(chatRows);
  assert.deepEqual(optFilterBits, baseFilterBits, "Equivalence failed for buildSearchPageFilter");

  const bloomBaseMs = benchSync(() => baselineBuildSearchPageFilter(chatRows), 3, 11);
  const bloomOptMs = benchSync(() => buildSearchPageFilter(chatRows), 3, 11);
  console.log(
    `${"buildSearchPageFilter (5k msgs)".padEnd(36)} | base: ${bloomBaseMs
      .toFixed(2)
      .padStart(8)}ms | opt: ${bloomOptMs
      .toFixed(2)
      .padStart(7)}ms | ${(bloomBaseMs / bloomOptMs).toFixed(2).padStart(6)}x`,
  );

  // 4. compileSearchPageFilter predicate (50,000 page checks)
  const pages = Array.from({ length: 100 }, (_, idx) =>
    buildSearchPageFilter(chatRows.slice(idx * 50, (idx + 1) * 50)),
  );
  const query = "timeline projection sqlite";
  const basePred = baselineCompileSearchPageFilter(query)!;
  const optPred = compileSearchPageFilter(query)!;
  assert.deepEqual(
    pages.map((bits) => optPred(bits)),
    pages.map((bits) => basePred(bits)),
    "Equivalence failed for compileSearchPageFilter",
  );

  const predBaseMs = benchSync(
    () => {
      let hits = 0;
      for (let r = 0; r < 500; r++) {
        for (let i = 0; i < pages.length; i++) {
          if (basePred(pages[i]!)) hits++;
        }
      }
      return hits;
    },
    3,
    11,
  );
  const predOptMs = benchSync(
    () => {
      let hits = 0;
      for (let r = 0; r < 500; r++) {
        for (let i = 0; i < pages.length; i++) {
          if (optPred(pages[i]!)) hits++;
        }
      }
      return hits;
    },
    3,
    11,
  );
  console.log(
    `${"compileSearchPageFilter (50k checks)".padEnd(36)} | base: ${predBaseMs
      .toFixed(2)
      .padStart(8)}ms | opt: ${predOptMs
      .toFixed(2)
      .padStart(7)}ms | ${(predBaseMs / predOptMs).toFixed(2).padStart(6)}x`,
  );
}

main();
