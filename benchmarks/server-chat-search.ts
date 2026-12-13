import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import MarkdownIt from "../paseo/node_modules/markdown-it/index.js";
import type { AgentTimelineItem } from "../paseo/packages/protocol/src/agent-types.ts";
import type { AgentTimelineRow } from "../paseo/packages/server/src/server/agent/agent-timeline-store-types.ts";
import {
  searchTimeline,
  type SearchLocation,
} from "../paseo/packages/server/src/server/agent/chat-search/index.ts";
import {
  normalizeSearchText,
  stripSearchCarriageReturns,
} from "../paseo/packages/server/src/server/agent/chat-search/search-text.ts";
import { projectTimelineRows } from "../paseo/packages/server/src/server/agent/timeline-projection.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementations
// ---------------------------------------------------------------------------

const baselineMarkdown = new MarkdownIt({ html: false });

const BASELINE_ENTITY_DECODINGS: readonly (readonly [RegExp, string])[] = [
  [/&amp;/g, "&"],
  [/&lt;/g, "<"],
  [/&gt;/g, ">"],
  [/&quot;/g, '"'],
  [/&#39;/g, "'"],
  [/&apos;/g, "'"],
  [/&nbsp;/g, " "],
];

function baselineNormalizeSearchText(raw: string): string {
  let haystack = raw;
  if (raw.includes("&")) {
    for (const [pattern, replacement] of BASELINE_ENTITY_DECODINGS) {
      if (pattern.test(haystack)) haystack = haystack.replace(pattern, replacement);
    }
  }
  return haystack.toLowerCase();
}

function baselineSearchableBlocks(text: string): string[] {
  return baselineMarkdown
    .parse(text, {})
    .map((token) => {
      if (token.type === "inline") {
        return (token.children ?? [])
          .map((child) => {
            if (child.type === "text" || child.type === "code_inline") return child.content;
            if (child.type === "softbreak" || child.type === "hardbreak") return "\n";
            return "";
          })
          .join("");
      }
      if (token.type === "fence" || token.type === "code_block") return token.content;
      return "";
    })
    .filter(Boolean);
}

function baselineSearchPattern(query: string): RegExp {
  const source = query
    .trim()
    .split(/\s+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("\\s+");
  return new RegExp(source, "giu");
}

function baselineMayContainQuery(raw: string, terms: readonly string[]): boolean {
  const folded = baselineNormalizeSearchText(raw);
  for (const term of terms) {
    if (!folded.includes(term)) return false;
  }
  return true;
}

function baselineCountMatches(text: string, pattern: RegExp): number {
  let count = 0;
  for (const _ of text.matchAll(pattern)) count += 1;
  return count;
}

function baselineCountMessageMatches(raw: string, type: string, pattern: RegExp): number {
  return type === "assistant_message" && /[^a-zA-Z0-9 ]/.test(raw)
    ? baselineSearchableBlocks(raw).reduce(
        (sum, block) => sum + baselineCountMatches(block, pattern),
        0,
      )
    : baselineCountMatches(raw, pattern);
}

async function baselineSearchTimeline(input: {
  rows: readonly AgentTimelineRow[];
  query: string;
  cursor?: number;
  pageSize?: number;
}): Promise<{ locations: SearchLocation[]; nextCursor: number | null }> {
  const { query, cursor = 0, pageSize = 200 } = input;
  const locations: SearchLocation[] = [];
  if (!query.trim()) return { locations, nextCursor: null };
  const pattern = baselineSearchPattern(query);
  const terms = query
    .trim()
    .split(/\s+/)
    .map((term) => term.toLowerCase());
  let lastYield = performance.now();
  let inspected = 0;
  const batches = [projectTimelineRows({ rows: input.rows, mode: "projected" })];
  for await (const batch of batches) {
    for (const entry of batch) {
      const item = entry.item;
      const text =
        entry.seqEnd > cursor && (item.type === "user_message" || item.type === "assistant_message")
          ? item.text
          : undefined;
      const raw = text === undefined ? undefined : stripSearchCarriageReturns(text);
      const candidate = raw !== undefined && baselineMayContainQuery(raw, terms);
      if ((candidate || (++inspected & 31) === 0) && performance.now() - lastYield >= 8) {
        await setImmediate();
        lastYield = performance.now();
      }
      if (!candidate) continue;
      const count = baselineCountMessageMatches(raw, item.type, pattern);
      if (!count) continue;
      if (locations.length === pageSize) {
        return { locations, nextCursor: locations[pageSize - 1]!.seq };
      }
      locations.push({
        seq: entry.seqEnd,
        role: item.type === "user_message" ? "user" : "assistant",
        count,
      });
    }
  }
  return { locations, nextCursor: null };
}

// ---------------------------------------------------------------------------
// Synthetic dataset generator (mixed user/assistant Markdown + HTML entities)
// ---------------------------------------------------------------------------

function buildTimelineRows(count: number): AgentTimelineRow[] {
  const rows: AgentTimelineRow[] = [];
  for (let i = 0; i < count; i++) {
    const seq = i + 1;
    const mod = i % 10;
    let item: AgentTimelineItem;

    if (mod === 0) {
      // Assistant Markdown message with HTML entities, lists, code fence, and target hit
      item = {
        type: "assistant_message",
        text: [
          `## Summary &amp; Status (${i})`,
          "",
          `Checked **deployment pipeline** &lt;prod&gt; with &quot;zero&quot; errors &amp; retry=&apos;ok&apos; &nbsp;done.`,
          `Pipeline latency remained stable across pipeline workers and PIPELINE queues.`,
          "",
          "- Verify `pipeline_status` &amp; health checks",
          "- Compare `a < b` and &#39;rollback&#39; threshold",
          "",
          "```ts",
          `const pipelineRun = { id: ${i}, status: "ok", label: "pipeline &amp; metrics" };`,
          "```",
        ].join("\n"),
      };
    } else if (mod === 1) {
      // User message with plain text & entities (some hits)
      item = {
        type: "user_message",
        text:
          i % 20 === 1
            ? `Can you inspect the deployment pipeline &amp; logs for shard ${i}? Also check pipeline retry.`
            : `Please review PR #${i} &amp; verify &lt;config&gt; settings for &quot;staging&quot; &nbsp;cluster.`,
      };
    } else if (mod === 2) {
      // Assistant message with Unicode + Markdown + entities
      item = {
        type: "assistant_message",
        text: `İstanbul &amp; café notes for item ${i}: **status** is &quot;ready&quot; and \`ſample\` &lt;ok&gt;.\n\nSecond paragraph with deployment notes.`,
      };
    } else if (mod === 3) {
      // Non-searchable reasoning row
      item = {
        type: "reasoning",
        text: `Thinking about deployment pipeline &amp; shard ${i}`,
      };
    } else if (mod === 4) {
      // Plain single-line assistant message
      item = {
        type: "assistant_message",
        text:
          i % 40 === 4
            ? `Deployment pipeline check ${i} passed with two pipeline confirmations`
            : `All background workers for batch ${i} completed normally without retries`,
      };
    } else {
      // Entity-heavy miss messages (user & assistant)
      const isAssistant = mod % 2 === 1;
      item = isAssistant
        ? {
            type: "assistant_message",
            text: `Updated **module_${i}** &amp; verified &lt;input&gt; =&gt; &quot;output&quot; (&#39;strict&#39; &apos;mode&apos;&nbsp;enabled).\n\n- Step 1: parse\n- Step 2: validate`,
          }
        : {
            type: "user_message",
            text: `Run unit tests for module_${i} &amp; check &lt;stdout&gt; for &quot;warnings&quot; &nbsp;please.`,
          };
    }

    rows.push({
      seq,
      timestamp: "2026-09-12T00:00:00Z",
      item,
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Benchmark harness
// ---------------------------------------------------------------------------

async function benchAsync(
  fn: () => Promise<unknown>,
  warmup: number,
  runs: number,
): Promise<number> {
  for (let i = 0; i < warmup; i++) {
    await fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

function benchSync(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i++) {
    fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

interface SearchScenario {
  name: string;
  count: number;
  query: string;
  pageSize: number;
  warmup: number;
  runs: number;
}

const scenarios: SearchScenario[] = [
  {
    name: "2k mixed (single ASCII, hits)",
    count: 2_000,
    query: "pipeline",
    pageSize: 5_000,
    warmup: 2,
    runs: 7,
  },
  {
    name: "5k mixed (single ASCII, hits)",
    count: 5_000,
    query: "pipeline",
    pageSize: 10_000,
    warmup: 2,
    runs: 5,
  },
  {
    name: "10k mixed (single ASCII, hits)",
    count: 10_000,
    query: "pipeline",
    pageSize: 15_000,
    warmup: 1,
    runs: 5,
  },
  {
    name: "10k mixed (multi-term, hits)",
    count: 10_000,
    query: "deployment pipeline",
    pageSize: 15_000,
    warmup: 1,
    runs: 5,
  },
  {
    name: "10k mixed (entity-heavy miss)",
    count: 10_000,
    query: "nonexistent_token_xyz",
    pageSize: 200,
    warmup: 2,
    runs: 7,
  },
  {
    name: "10k mixed (Unicode + entity)",
    count: 10_000,
    query: "café notes",
    pageSize: 15_000,
    warmup: 1,
    runs: 5,
  },
];

async function main(): Promise<void> {
  console.log("Server Chat Search Benchmark (median ms)");
  console.log("=".repeat(86));

  const datasetCache = new Map<number, AgentTimelineRow[]>();
  const getRows = (count: number) => {
    let rows = datasetCache.get(count);
    if (!rows) {
      rows = buildTimelineRows(count);
      datasetCache.set(count, rows);
    }
    return rows;
  };

  // Direct normalizeSearchText microbenchmark on 10k entity-heavy strings
  const entityStrings = getRows(10_000)
    .filter(
      (
        r,
      ): r is AgentTimelineRow & {
        item: { type: "user_message" | "assistant_message"; text: string };
      } => r.item.type === "user_message" || r.item.type === "assistant_message",
    )
    .map((r) => r.item.text);

  const baseNormOut = entityStrings.map(baselineNormalizeSearchText);
  const optNormOut = entityStrings.map(normalizeSearchText);
  assert.deepEqual(optNormOut, baseNormOut, "Equivalence failed for normalizeSearchText");

  const normBaseMs = benchSync(
    () => {
      let len = 0;
      for (let i = 0; i < entityStrings.length; i++) {
        len += baselineNormalizeSearchText(entityStrings[i]!).length;
      }
      return len;
    },
    2,
    7,
  );
  const normOptMs = benchSync(
    () => {
      let len = 0;
      for (let i = 0; i < entityStrings.length; i++) {
        len += normalizeSearchText(entityStrings[i]!).length;
      }
      return len;
    },
    2,
    7,
  );
  console.log(
    `${"normalizeSearchText (9k entity)".padEnd(36)} | base: ${normBaseMs
      .toFixed(2)
      .padStart(8)}ms | opt: ${normOptMs.toFixed(2).padStart(7)}ms | ${(normBaseMs / normOptMs)
      .toFixed(2)
      .padStart(6)}x`,
  );

  for (const scenario of scenarios) {
    const rows = getRows(scenario.count);
    const input = { rows, query: scenario.query, pageSize: scenario.pageSize };

    const baselineOut = await baselineSearchTimeline(input);
    const optimizedOut = await searchTimeline(input);
    assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

    const baseMs = await benchAsync(
      () => baselineSearchTimeline(input),
      scenario.warmup,
      scenario.runs,
    );
    const optMs = await benchAsync(() => searchTimeline(input), scenario.warmup, scenario.runs);
    const speedup = baseMs / optMs;

    console.log(
      `${scenario.name.padEnd(36)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
        .toFixed(2)
        .padStart(7)}ms | ${speedup.toFixed(2).padStart(6)}x`,
    );
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
