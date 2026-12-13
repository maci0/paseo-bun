import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { z } from "../paseo/node_modules/zod/index.js";
import { getUserMessageText } from "../paseo/packages/server/src/server/agent/providers/pi/history-mapper.ts";
import {
  readPiTranscript,
  type PiTranscript,
} from "../paseo/packages/server/src/server/agent/providers/pi/transcript.ts";

// --- Original baseline (multi-pass split/filter/map + .shift() + per-line Zod parsing) ---
const baselineText = z.object({ type: z.literal("text"), text: z.string() }).passthrough();
const baselineImage = z
  .object({ type: z.literal("image"), data: z.string(), mimeType: z.string() })
  .passthrough();
const baselineContent = z.union([z.string(), z.array(z.union([baselineText, baselineImage]))]);
const baselineMessage = z.discriminatedUnion("role", [
  z
    .object({
      role: z.literal("system"),
      content: z.union([z.string(), z.array(baselineText)]).nullish(),
    })
    .passthrough(),
  z.object({ role: z.literal("branchSummary"), summary: z.string() }).passthrough(),
  z.object({ role: z.literal("compactionSummary"), summary: z.string() }).passthrough(),
  z.object({ role: z.literal("user"), content: baselineContent }).passthrough(),
  z
    .object({
      role: z.literal("custom"),
      content: baselineContent,
      customType: z.string().optional(),
      display: z.boolean().optional(),
      details: z.unknown().optional(),
    })
    .passthrough(),
  z
    .object({
      role: z.literal("assistant"),
      content: z.array(
        z.union([
          baselineText,
          z.object({ type: z.literal("thinking"), thinking: z.string() }).passthrough(),
          z
            .object({
              type: z.literal("toolCall"),
              id: z.string(),
              name: z.string(),
              arguments: z.unknown(),
            })
            .passthrough(),
        ]),
      ),
    })
    .passthrough(),
  z
    .object({
      role: z.literal("toolResult"),
      toolCallId: z.string(),
      toolName: z.string(),
      content: z.unknown(),
      isError: z.boolean().optional(),
      details: z.unknown().optional(),
    })
    .passthrough(),
  z
    .object({
      role: z.literal("bashExecution"),
      command: z.string(),
      output: z.string().optional(),
      exitCode: z.number().nullable().optional(),
      cancelled: z.boolean().optional(),
      timestamp: z.number(),
    })
    .passthrough(),
]);
const baselineRecord = z
  .object({
    type: z.string(),
    id: z.string().optional(),
    parentId: z.string().nullable().optional(),
    message: z.unknown().optional(),
  })
  .passthrough();

function baselineActiveBranch(
  records: z.infer<typeof baselineRecord>[],
): z.infer<typeof baselineRecord>[] {
  type TreeEntry = z.infer<typeof baselineRecord> & { id: string; parentId: string | null };
  const byId = new Map<string, TreeEntry>();
  let entry: TreeEntry | undefined;
  for (const [index, row] of records.entries()) {
    const { id, parentId } = row;
    if (!id && row.type === "session_info") continue;
    const previous = records[index - 1];
    const followsIdlessTitle = previous?.type === "session_info" && !previous.id;
    if (
      !id ||
      byId.has(id) ||
      (parentId === undefined && row.type !== "model_change" && !followsIdlessTitle)
    ) {
      throw new Error("Invalid Pi transcript tree entry");
    }
    entry = { ...row, id, parentId: parentId ?? null };
    byId.set(id, entry);
  }
  const branch: TreeEntry[] = [];
  const seen = new Set<string>();
  while (entry) {
    if (seen.has(entry.id)) throw new Error("Cycle in Pi transcript ancestry");
    seen.add(entry.id);
    branch.push(entry);
    if (entry.parentId === null) break;
    entry = byId.get(entry.parentId);
    if (!entry) throw new Error("Missing Pi transcript ancestor");
  }
  branch.reverse();
  return branch;
}

function baselineReadPiTranscript(contents: string): PiTranscript {
  const records = contents
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => baselineRecord.parse(JSON.parse(line)));
  const header = records.shift();
  if (header?.type !== "session") throw new Error("Pi transcript is missing its session header");
  const legacy = header.version === 1;
  const branch = legacy ? records : baselineActiveBranch(records);
  const result: PiTranscript = { messages: [], userEntries: [] };
  for (const entry of branch) {
    if (entry.type !== "message" && entry.type !== "custom_message") continue;
    const parsed = baselineMessage.parse(
      entry.type === "custom_message" ? { ...entry, role: "custom" } : entry.message,
    );
    if (
      parsed.role === "system" ||
      parsed.role === "branchSummary" ||
      parsed.role === "compactionSummary"
    )
      continue;
    result.messages.push(parsed);
    if (parsed.role === "user" && entry.id) {
      result.userEntries.push({
        id: entry.id,
        text: getUserMessageText(parsed.content),
      });
    }
  }
  return result;
}

function buildTranscriptRow(
  i: number,
  id: string,
  legacy: boolean,
  parentId: string | null,
  activeParent: string | null,
): Record<string, unknown> {
  const parentField = legacy ? {} : { parentId };
  const kind = i % 10;
  if (kind === 0) {
    return {
      type: "message",
      id,
      ...parentField,
      message: {
        role: "user",
        content:
          i % 20 === 0
            ? [
                { type: "text", text: `Inspect file src/mod_${i}.ts`, cache: true },
                { type: "image", data: "aGVsbG8=", mimeType: "image/png" },
              ]
            : `Please update handler ${i} and verify tests.`,
        timestamp: 1_700_000_000 + i,
      },
    };
  }
  if (kind === 1 || kind === 4 || kind === 7) {
    return {
      type: "message",
      id,
      ...parentField,
      message: {
        role: "assistant",
        content: [
          { type: "thinking", thinking: `Analyzing step ${i} for handler changes.` },
          {
            type: "toolCall",
            id: `tc-${i}`,
            name: "read_file",
            arguments: { path: `src/mod_${i}.ts`, start: 1, end: 80 },
          },
          { type: "text", text: `Checked module ${i}.` },
        ],
        provider: "anthropic",
        model: "claude-sonnet",
        stopReason: "tool_use",
      },
    };
  }
  if (kind === 2 || kind === 5 || kind === 8) {
    return {
      type: "message",
      id,
      ...parentField,
      message: {
        role: "toolResult",
        toolCallId: `tc-${i - 1}`,
        toolName: "read_file",
        content: [{ type: "text", text: `export function handler${i}() { return ${i}; }` }],
        isError: false,
        details: { lines: 12 },
      },
    };
  }
  if (kind === 3) {
    return {
      type: "message",
      id,
      ...parentField,
      message: {
        role: "bashExecution",
        command: `npm test -- mod_${i}`,
        output: `PASS src/mod_${i}.test.ts`,
        exitCode: 0,
        cancelled: false,
        timestamp: 1_700_000_000 + i,
      },
    };
  }
  if (kind === 6) {
    return {
      type: "custom_message",
      id,
      ...parentField,
      content: `Checkpoint ${i}`,
      customType: "notice",
      display: true,
      details: { step: i },
    };
  }
  if (i % 30 === 9) {
    return {
      type: "compaction",
      id,
      ...parentField,
      summary: `Compacted at ${i}`,
      firstKeptEntryId: activeParent ?? id,
    };
  }
  return {
    type: "message",
    id,
    ...parentField,
    message: { role: "system", content: `System note ${i}` },
  };
}

function buildTranscript(
  totalLines: number,
  options: { legacy?: boolean; deadBranchRatio?: number } = {},
): string {
  const { legacy = false, deadBranchRatio = 0.2 } = options;
  const lines: string[] = [
    JSON.stringify({ type: "session", version: legacy ? 1 : 3, id: "bench-session" }),
  ];

  let activeParent: string | null = null;
  let lastBranchAnchor: string | null = null;
  const deadStride = deadBranchRatio > 0 ? Math.max(2, Math.round(1 / deadBranchRatio)) : 0;

  for (let i = 1; i < totalLines; i++) {
    const id = `e${i}`;
    const isDead = !legacy && deadStride > 0 && lastBranchAnchor !== null && i % deadStride === 0;
    const parentId = isDead ? lastBranchAnchor : activeParent;
    const row = buildTranscriptRow(i, id, legacy, parentId, activeParent);

    lines.push(JSON.stringify(row));

    if (!isDead) {
      if (i % 25 === 0) lastBranchAnchor = id;
      activeParent = id;
    }
  }

  return `${lines.join("\n")}\n`;
}

function bench(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i++) fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

const scenarios: Array<{ label: string; contents: string }> = [
  { label: "v3 branching 5k lines", contents: buildTranscript(5_000) },
  { label: "v3 branching 10k lines", contents: buildTranscript(10_000) },
  { label: "v3 branching 20k lines", contents: buildTranscript(20_000) },
  { label: "v1 legacy linear 10k lines", contents: buildTranscript(10_000, { legacy: true }) },
];

console.log("Server Pi Transcript Benchmark (median ms)");
console.log("=".repeat(84));

for (const scenario of scenarios) {
  const expected = baselineReadPiTranscript(scenario.contents);
  const actual = readPiTranscript(scenario.contents);
  assert.deepEqual(actual, expected, `Mismatch for ${scenario.label}`);

  const baseMs = bench(() => baselineReadPiTranscript(scenario.contents), 1, 5);
  const optMs = bench(() => readPiTranscript(scenario.contents), 2, 7);
  const speedup = baseMs / optMs;
  console.log(
    `${scenario.label.padEnd(32)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(7)}ms | ${speedup.toFixed(2).padStart(6)}x`,
  );
}
