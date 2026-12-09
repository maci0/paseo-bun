import assert from "node:assert/strict";
import {
  getPaseoToolEntry,
  type PaseoToolDetailSpec,
} from "../paseo/packages/protocol/src/paseo-tool-presentation/catalog";
import {
  buildPaseoToolDetailSections,
  orderedEntries,
  type PaseoToolDetailField,
  type PaseoToolDetailSection,
} from "../paseo/packages/protocol/src/paseo-tool-presentation/detail-sections";
import { getPaseoToolLeafName } from "../paseo/packages/protocol/src/tool-name-normalization";

const FIELD_LABELS: Readonly<Record<string, string>> = {
  agentId: "Agent",
  archivedAgentIds: "Archived agents",
  archiveOnFinish: "Archive on finish",
  baseBranch: "Base branch",
  branchName: "New branch",
  browserId: "Browser tab",
  clearExpires: "Clear expiry",
  currentModeId: "Current mode",
  cwd: "Working directory",
  deltaX: "Horizontal delta",
  deltaY: "Vertical delta",
  doubleClick: "Double click",
  expiresIn: "Expires in",
  expiresAt: "Expires",
  filePaths: "Files",
  fullPage: "Full page",
  initialPrompt: "Prompt",
  id: "ID",
  lastMessage: "Last message",
  maxEntries: "Maximum entries",
  maxRuns: "Maximum runs",
  modeId: "Mode",
  newMode: "New mode",
  nextRunAt: "Next run",
  notifyOnFinish: "Notify on finish",
  internal: "Internal",
  prNumber: "Change request",
  projectId: "Project",
  removedDirectory: "Removed directory",
  requestId: "Request",
  scriptName: "Script",
  sessionMode: "Session mode",
  sinceHours: "Since (hours)",
  sourceRef: "Source",
  targetRef: "Target",
  terminalId: "Terminal",
  thinkingOptionId: "Thinking",
  timeoutMs: "Timeout (ms)",
  updateCount: "Updates",
  workspaceId: "Workspace",
  worktreeSlug: "Worktree",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function baselineHumanizeKey(key: string): string {
  const known = FIELD_LABELS[key];
  if (known) return known;
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[._-]+/g, " ")
    .split(" ")
    .filter(Boolean);
  const sentence = words.join(" ").toLowerCase();
  return `${sentence[0]?.toUpperCase() ?? ""}${sentence.slice(1)}`;
}

function baselineIndentMultiline(value: string, spaces: number): string {
  const indentation = " ".repeat(spaces);
  return value.replace(/\n/g, `\n${indentation}`);
}

function baselineFormatValue(value: unknown, depth = 0): string {
  if (value === null) return "None";
  if (value === undefined) return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string" || typeof value === "number" || typeof value === "bigint") {
    return String(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "None";
    return value
      .map((item) => `• ${baselineIndentMultiline(baselineFormatValue(item, depth + 1), 2)}`)
      .join("\n");
  }
  if (isRecord(value)) {
    const entries = Object.entries(value).filter(([, child]) => child !== undefined);
    if (entries.length === 0) return "None";
    return entries
      .map(([key, child]) => {
        const formatted = baselineFormatValue(child, depth + 1);
        return `${baselineHumanizeKey(key)}: ${baselineIndentMultiline(formatted, 2)}`;
      })
      .join("\n");
  }
  return String(value);
}

function baselineOrderedEntries(
  value: Record<string, unknown>,
  order: readonly string[] = [],
  omittedKey?: string,
  includedKeys?: readonly string[],
): Array<[string, unknown]> {
  const included = includedKeys ? new Set(includedKeys) : null;
  const keys = Object.keys(value).filter(
    (key) => key !== omittedKey && value[key] !== undefined && (!included || included.has(key)),
  );
  const rank = new Map(order.map((key, index) => [key, index]));
  keys.sort((left, right) => {
    const leftRank = rank.get(left) ?? Number.MAX_SAFE_INTEGER;
    const rightRank = rank.get(right) ?? Number.MAX_SAFE_INTEGER;
    return leftRank - rightRank || left.localeCompare(right);
  });
  return keys.map((key) => [key, value[key]]);
}

function baselineFieldsFromValue(
  value: unknown,
  order?: readonly string[],
  omittedKey?: string,
  includedKeys?: readonly string[],
): PaseoToolDetailField[] {
  if (value === null || value === undefined) return [];
  if (!isRecord(value)) {
    const formatted = baselineFormatValue(value);
    return formatted ? [{ label: "Value", value: formatted }] : [];
  }
  return baselineOrderedEntries(value, order, omittedKey, includedKeys).map(([key, child]) => ({
    label: baselineHumanizeKey(key),
    value: baselineFormatValue(child),
  }));
}

function parseJsonText(value: unknown): unknown {
  if (typeof value !== "string") return undefined;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function unwrapMcpResult(output: unknown): unknown {
  if (!isRecord(output)) return output;
  if (output.structuredContent !== undefined) return output.structuredContent;
  if (Array.isArray(output.content) && output.content.length === 1) {
    const item = output.content[0];
    if (isRecord(item) && item.type === "text") {
      return parseJsonText(item.text) ?? item.text;
    }
  }
  return output;
}

function baselineBuildPaseoToolDetailSections(
  toolName: string,
  input: unknown,
  output: unknown,
): PaseoToolDetailSection[] | null {
  const leafName = getPaseoToolLeafName(toolName);
  if (!leafName) return null;

  const spec: PaseoToolDetailSpec = getPaseoToolEntry(leafName)?.detail ?? {};
  const sections: PaseoToolDetailSection[] = [];
  if (spec.promptField && isRecord(input)) {
    const prompt = input[spec.promptField];
    if (typeof prompt === "string" && prompt.length > 0) {
      sections.push({ kind: "prose", title: "Prompt", text: prompt });
    }
  }

  const inputFields = baselineFieldsFromValue(input, spec.inputOrder, spec.promptField);
  if (inputFields.length > 0) {
    sections.push({ kind: "fields", title: "Details", fields: inputFields });
  }

  const outputFields = baselineFieldsFromValue(
    unwrapMcpResult(output),
    spec.outputFields,
    undefined,
    spec.outputFields,
  );
  if (outputFields.length > 0) {
    sections.push({ kind: "fields", title: "Result", fields: outputFields });
  }
  return sections;
}

interface ToolCallSample {
  toolName: string;
  input: Record<string, unknown>;
  output: unknown;
}

const SAMPLES: readonly ToolCallSample[] = [
  {
    toolName: "mcp__paseo__create_agent",
    input: {
      workspaceId: "wks_123",
      provider: "codex/gpt-5.4",
      title: "Greeter",
      initialPrompt: "Say hello back.",
      notifyOnFinish: true,
      zetaMeta: "extra",
      alphaMeta: "first",
    },
    output: { agentId: "agt_123", status: "idle" },
  },
  {
    toolName: "mcp__paseo__create_schedule",
    input: {
      prompt: "Run nightly checks.",
      cron: "0 9 * * 1",
      timezone: "Europe/Berlin",
      provider: "codex/gpt-5.4",
      archiveOnFinish: false,
      maxRuns: 10,
    },
    output: {
      id: "sch_123",
      status: "active",
      nextRunAt: "2026-09-07T09:00:00.000Z",
      target: { type: "new-agent", mode: "read-only" },
    },
  },
  {
    toolName: "mcp__paseo__send_agent_prompt",
    input: { agentId: "agt_456", prompt: "Summarize diff." },
    output: {
      meta: null,
      structuredContent: {
        success: true,
        status: "idle",
        lastMessage: "Done summarizing.",
      },
    },
  },
  {
    toolName: "mcp__paseo__browser_click",
    input: {
      browserId: "brw_1",
      ref: "e42",
      button: "left",
      doubleClick: false,
      timeoutMs: 5000,
    },
    output: { ok: true },
  },
  {
    toolName: "mcp__paseo__future_tool",
    input: {
      zebraFlag: true,
      opaqueThing: ["one", "two"],
      enabled: false,
      alphaKey: "abc",
      middleKey: 42,
    },
    output: { status: "ok", resultCount: 3, detailKey: "value" },
  },
  {
    toolName: "mcp__paseo__archive_agent",
    input: { agentId: "agt_789" },
    output: { archivedAgentIds: ["agt_789"] },
  },
];

const ENTRY_ORDER = [
  "title",
  "agentId",
  "provider",
  "workspaceId",
  "cwd",
  "sessionMode",
  "modeId",
  "background",
  "notifyOnFinish",
  "internal",
  "settings",
  "labels",
] as const;

const ENTRY_OUTPUT_FIELDS = ["id", "status", "nextRunAt", "expiresAt"] as const;

const ORDERED_ENTRY_CASES: readonly {
  value: Record<string, unknown>;
  order?: readonly string[];
  omittedKey?: string;
  includedKeys?: readonly string[];
}[] = [
  {
    value: SAMPLES[0]!.input,
    order: ENTRY_ORDER,
    omittedKey: "initialPrompt",
  },
  {
    value: SAMPLES[1]!.output as Record<string, unknown>,
    order: ENTRY_OUTPUT_FIELDS,
    includedKeys: ENTRY_OUTPUT_FIELDS,
  },
  {
    value: SAMPLES[4]!.input,
    order: [],
  },
  {
    value: SAMPLES[5]!.input,
    order: ENTRY_ORDER,
  },
];

function formatRatio(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "∞x";
  return `${(beforeMs / afterMs).toFixed(2)}x`;
}

// Strict equivalence verification before timing
for (const sample of SAMPLES) {
  const baseline = baselineBuildPaseoToolDetailSections(
    sample.toolName,
    sample.input,
    sample.output,
  );
  const optimized = buildPaseoToolDetailSections(sample.toolName, sample.input, sample.output);
  assert.deepEqual(optimized, baseline);
}

for (const entryCase of ORDERED_ENTRY_CASES) {
  const baseline = baselineOrderedEntries(
    entryCase.value,
    entryCase.order,
    entryCase.omittedKey,
    entryCase.includedKeys,
  );
  const optimized = orderedEntries(
    entryCase.value,
    entryCase.order,
    entryCase.omittedKey,
    entryCase.includedKeys,
  );
  assert.deepEqual(optimized, baseline);
}

// Warmup
for (let i = 0; i < 5_000; i += 1) {
  const s = SAMPLES[i % SAMPLES.length]!;
  baselineBuildPaseoToolDetailSections(s.toolName, s.input, s.output);
  buildPaseoToolDetailSections(s.toolName, s.input, s.output);
  const c = ORDERED_ENTRY_CASES[i % ORDERED_ENTRY_CASES.length]!;
  baselineOrderedEntries(c.value, c.order, c.omittedKey, c.includedKeys);
  orderedEntries(c.value, c.order, c.omittedKey, c.includedKeys);
}

for (const count of [100_000, 1_000_000]) {
  console.log(`\n=== Tool-call payloads: ${count.toLocaleString()} ===`);

  let baselineSectionsTotal = 0;
  let start = performance.now();
  for (let i = 0; i < count; i += 1) {
    const s = SAMPLES[i % SAMPLES.length]!;
    const res = baselineBuildPaseoToolDetailSections(s.toolName, s.input, s.output);
    baselineSectionsTotal += res ? res.length : 0;
  }
  const buildBaselineMs = performance.now() - start;

  let optimizedSectionsTotal = 0;
  start = performance.now();
  for (let i = 0; i < count; i += 1) {
    const s = SAMPLES[i % SAMPLES.length]!;
    const res = buildPaseoToolDetailSections(s.toolName, s.input, s.output);
    optimizedSectionsTotal += res ? res.length : 0;
  }
  const buildOptimizedMs = performance.now() - start;
  assert.equal(optimizedSectionsTotal, baselineSectionsTotal);

  console.log(
    `buildPaseoToolDetailSections: baseline ${buildBaselineMs.toFixed(2)} ms, optimized ${buildOptimizedMs.toFixed(2)} ms (${formatRatio(buildBaselineMs, buildOptimizedMs)})`,
  );

  let baselineEntriesTotal = 0;
  start = performance.now();
  for (let i = 0; i < count; i += 1) {
    const c = ORDERED_ENTRY_CASES[i % ORDERED_ENTRY_CASES.length]!;
    baselineEntriesTotal += baselineOrderedEntries(
      c.value,
      c.order,
      c.omittedKey,
      c.includedKeys,
    ).length;
  }
  const entriesBaselineMs = performance.now() - start;

  let optimizedEntriesTotal = 0;
  start = performance.now();
  for (let i = 0; i < count; i += 1) {
    const c = ORDERED_ENTRY_CASES[i % ORDERED_ENTRY_CASES.length]!;
    optimizedEntriesTotal += orderedEntries(c.value, c.order, c.omittedKey, c.includedKeys).length;
  }
  const entriesOptimizedMs = performance.now() - start;
  assert.equal(optimizedEntriesTotal, baselineEntriesTotal);

  console.log(
    `orderedEntries: baseline ${entriesBaselineMs.toFixed(2)} ms, optimized ${entriesOptimizedMs.toFixed(2)} ms (${formatRatio(entriesBaselineMs, entriesOptimizedMs)})`,
  );
}
