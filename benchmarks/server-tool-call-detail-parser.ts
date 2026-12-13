import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { z } from "../paseo/node_modules/zod/index.js";
import type { ToolCallDetail } from "../paseo/packages/server/src/server/agent/agent-sdk-types.ts";
import { deriveClaudeToolDetail } from "../paseo/packages/server/src/server/agent/providers/claude/tool-call-detail-parser.ts";
import {
  ToolEditInputSchema,
  ToolEditOutputSchema,
  ToolGlobOutputSchema,
  ToolGrepOutputSchema,
  ToolReadInputSchema,
  ToolReadOutputSchema,
  ToolSearchInputSchema,
  ToolShellInputSchema,
  ToolShellOutputSchema,
  ToolWebFetchInputSchema,
  ToolWebFetchOutputSchema,
  ToolWebSearchOutputSchema,
  ToolWriteInputSchema,
  ToolWriteOutputSchema,
  parseKnownToolDetail,
  toEditToolDetail,
  toFetchToolDetail,
  toReadToolDetail,
  toSearchToolDetail,
  toShellToolDetail,
  toWriteToolDetail,
  toolDetailBranchByName,
} from "../paseo/packages/server/src/server/agent/providers/tool-call-detail-primitives.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation
// ---------------------------------------------------------------------------

const BaselineClaudeGrepOutputSchema = z
  .union([
    ToolGrepOutputSchema,
    z
      .object({ output: z.string() })
      .passthrough()
      .transform(({ output }) => ({ numFiles: 0, filenames: [], content: output })),
  ])
  .nullable();

const BaselineClaudeToolEnvelopeSchema = z
  .object({
    name: z.string().min(1),
    input: z.unknown().nullable(),
    output: z.unknown().nullable(),
  })
  .passthrough();

const BaselineClaudeSpeakToolDetailSchema = z
  .object({
    name: z.literal("speak"),
    input: z
      .union([
        z.string().transform((text) => ({ text })),
        z.object({ text: z.string() }).passthrough(),
      ])
      .nullable(),
    output: z.unknown().nullable(),
  })
  .transform(({ input }) => {
    const text = input?.text?.trim() ?? "";
    if (!text) {
      return undefined;
    }
    return {
      type: "unknown",
      input: text,
      output: null,
    } satisfies ToolCallDetail;
  });

const BaselineClaudeToolDetailPass2Schema = z.discriminatedUnion("name", [
  toolDetailBranchByName("Bash", ToolShellInputSchema, ToolShellOutputSchema, toShellToolDetail),
  toolDetailBranchByName("bash", ToolShellInputSchema, ToolShellOutputSchema, toShellToolDetail),
  toolDetailBranchByName("shell", ToolShellInputSchema, ToolShellOutputSchema, toShellToolDetail),
  toolDetailBranchByName(
    "exec_command",
    ToolShellInputSchema,
    ToolShellOutputSchema,
    toShellToolDetail,
  ),
  toolDetailBranchByName("Read", ToolReadInputSchema, z.unknown(), (input, output) => {
    const parsedOutput = ToolReadOutputSchema.safeParse(output);
    return toReadToolDetail(input, parsedOutput.success ? parsedOutput.data : null);
  }),
  toolDetailBranchByName("read", ToolReadInputSchema, z.unknown(), (input, output) => {
    const parsedOutput = ToolReadOutputSchema.safeParse(output);
    return toReadToolDetail(input, parsedOutput.success ? parsedOutput.data : null);
  }),
  toolDetailBranchByName("read_file", ToolReadInputSchema, z.unknown(), (input, output) => {
    const parsedOutput = ToolReadOutputSchema.safeParse(output);
    return toReadToolDetail(input, parsedOutput.success ? parsedOutput.data : null);
  }),
  toolDetailBranchByName("view_file", ToolReadInputSchema, z.unknown(), (input, output) => {
    const parsedOutput = ToolReadOutputSchema.safeParse(output);
    return toReadToolDetail(input, parsedOutput.success ? parsedOutput.data : null);
  }),
  toolDetailBranchByName("Write", ToolWriteInputSchema, ToolWriteOutputSchema, toWriteToolDetail),
  toolDetailBranchByName("write", ToolWriteInputSchema, ToolWriteOutputSchema, toWriteToolDetail),
  toolDetailBranchByName(
    "write_file",
    ToolWriteInputSchema,
    ToolWriteOutputSchema,
    toWriteToolDetail,
  ),
  toolDetailBranchByName(
    "create_file",
    ToolWriteInputSchema,
    ToolWriteOutputSchema,
    toWriteToolDetail,
  ),
  toolDetailBranchByName("Edit", ToolEditInputSchema, ToolEditOutputSchema, toEditToolDetail),
  toolDetailBranchByName("MultiEdit", ToolEditInputSchema, ToolEditOutputSchema, toEditToolDetail),
  toolDetailBranchByName("multi_edit", ToolEditInputSchema, ToolEditOutputSchema, toEditToolDetail),
  toolDetailBranchByName("edit", ToolEditInputSchema, ToolEditOutputSchema, toEditToolDetail),
  toolDetailBranchByName(
    "apply_patch",
    ToolEditInputSchema,
    ToolEditOutputSchema,
    toEditToolDetail,
  ),
  toolDetailBranchByName("apply_diff", ToolEditInputSchema, ToolEditOutputSchema, toEditToolDetail),
  toolDetailBranchByName(
    "str_replace_editor",
    ToolEditInputSchema,
    ToolEditOutputSchema,
    toEditToolDetail,
  ),
  toolDetailBranchByName(
    "WebSearch",
    ToolSearchInputSchema,
    ToolWebSearchOutputSchema.nullable(),
    (input, output) => toSearchToolDetail({ input, output, toolName: "web_search" }),
  ),
  toolDetailBranchByName(
    "web_search",
    ToolSearchInputSchema,
    ToolWebSearchOutputSchema.nullable(),
    (input, output) => toSearchToolDetail({ input, output, toolName: "web_search" }),
  ),
  toolDetailBranchByName("search", ToolSearchInputSchema, z.unknown(), (input) =>
    toSearchToolDetail({ input, toolName: "search" }),
  ),
  toolDetailBranchByName(
    "Grep",
    ToolSearchInputSchema,
    BaselineClaudeGrepOutputSchema,
    (input, output) => toSearchToolDetail({ input, output, toolName: "grep" }),
  ),
  toolDetailBranchByName(
    "grep",
    ToolSearchInputSchema,
    BaselineClaudeGrepOutputSchema,
    (input, output) => toSearchToolDetail({ input, output, toolName: "grep" }),
  ),
  toolDetailBranchByName(
    "Glob",
    ToolSearchInputSchema,
    ToolGlobOutputSchema.nullable(),
    (input, output) => toSearchToolDetail({ input, output, toolName: "glob" }),
  ),
  toolDetailBranchByName(
    "glob",
    ToolSearchInputSchema,
    ToolGlobOutputSchema.nullable(),
    (input, output) => toSearchToolDetail({ input, output, toolName: "glob" }),
  ),
  toolDetailBranchByName(
    "WebFetch",
    ToolWebFetchInputSchema,
    ToolWebFetchOutputSchema,
    toFetchToolDetail,
  ),
  toolDetailBranchByName(
    "web_fetch",
    ToolWebFetchInputSchema,
    ToolWebFetchOutputSchema,
    toFetchToolDetail,
  ),
  toolDetailBranchByName(
    "WebFetchTool",
    ToolWebFetchInputSchema,
    ToolWebFetchOutputSchema,
    toFetchToolDetail,
  ),
  toolDetailBranchByName(
    "web_fetch_tool",
    ToolWebFetchInputSchema,
    ToolWebFetchOutputSchema,
    toFetchToolDetail,
  ),
  toolDetailBranchByName(
    "webfetch",
    ToolWebFetchInputSchema,
    ToolWebFetchOutputSchema,
    toFetchToolDetail,
  ),
  toolDetailBranchByName(
    "Skill",
    z.object({ skill: z.string() }).passthrough(),
    z
      .union([
        z
          .object({ output: z.string() })
          .passthrough()
          .transform((value) => value.output),
        z.string(),
      ])
      .nullable(),
    (input, output) => {
      const skillName = input?.skill;
      if (!skillName) {
        return undefined;
      }
      return {
        type: "plain_text" as const,
        label: skillName,
        icon: "sparkles" as const,
        ...(output ? { text: output } : {}),
      } satisfies ToolCallDetail;
    },
  ),
  BaselineClaudeSpeakToolDetailSchema,
]);

const BaselineClaudeQuestionResultSchema = z.object({
  questions: z.array(z.object({ question: z.string().min(1) })),
  answers: z.record(z.string(), z.string()),
});

function baselineDeriveClaudeQuestionDetail(result: unknown): ToolCallDetail | undefined {
  const parsed = BaselineClaudeQuestionResultSchema.safeParse(result);
  if (!parsed.success) return undefined;

  const { questions, answers } = parsed.data;
  const answered = questions.flatMap(({ question }) => {
    const answer = answers[question];
    return typeof answer === "string" && answer.trim() ? [{ question, answer }] : [];
  });
  const first = answered[0];
  if (!first) return undefined;

  return {
    type: "plain_text",
    label: first.question,
    text: answered.map(({ question, answer }) => `${question}\n${answer}`).join("\n\n"),
  };
}

function baselineDeriveClaudeToolDetail({
  name,
  input,
  output,
  toolUseResult,
}: {
  name: string;
  input: unknown;
  output: unknown;
  toolUseResult: unknown;
}): ToolCallDetail {
  if (name === "AskUserQuestion" && toolUseResult !== undefined) {
    const detail = baselineDeriveClaudeQuestionDetail(toolUseResult);
    if (detail) return detail;
  }

  const pass1 = BaselineClaudeToolEnvelopeSchema.safeParse({
    name,
    input: input ?? null,
    output: output ?? null,
  });
  if (!pass1.success) {
    return {
      type: "unknown",
      input: input ?? null,
      output: output ?? null,
    };
  }

  const detail = parseKnownToolDetail(BaselineClaudeToolDetailPass2Schema, pass1.data);
  if (detail) {
    return detail;
  }

  return {
    type: "unknown",
    input: pass1.data.input,
    output: pass1.data.output,
  };
}

// ---------------------------------------------------------------------------
// Corpus covering all 35 Claude tool branches (partial streaming + complete + unknown)
// ---------------------------------------------------------------------------

interface ToolCallSample {
  name: string;
  input: unknown;
  output: unknown;
  toolUseResult: unknown;
}

const completeSamples: ToolCallSample[] = [
  {
    name: "Bash",
    input: { command: "git status -s", cwd: "/repo" },
    output: { output: "M src/index.ts", exitCode: 0 },
    toolUseResult: undefined,
  },
  {
    name: "bash",
    input: { cmd: ["npm", "test"], directory: "/repo" },
    output: "All tests passed",
    toolUseResult: undefined,
  },
  {
    name: "shell",
    input: { command: "ls -la" },
    output: { aggregated_output: "README.md\npackage.json", metadata: { exit_code: 0 } },
    toolUseResult: undefined,
  },
  {
    name: "exec_command",
    input: { command: "echo hi" },
    output: { result: { command: "echo hi", text: "hi" }, exit_code: 0 },
    toolUseResult: undefined,
  },
  {
    name: "Read",
    input: { file_path: "/repo/src/index.ts", offset: 1, limit: 50 },
    output: "1\timport x from 'x';\n2\texport const y = x;",
    toolUseResult: undefined,
  },
  {
    name: "read",
    input: { path: "/repo/README.md" },
    output: { text: "# Readme" },
    toolUseResult: undefined,
  },
  {
    name: "read_file",
    input: { filePath: "/repo/a.ts" },
    output: [{ text: "line 1" }, { content: "line 2" }],
    toolUseResult: undefined,
  },
  {
    name: "view_file",
    input: { file_path: "/repo/b.ts" },
    output: { data: { content: "hello" } },
    toolUseResult: undefined,
  },
  {
    name: "Write",
    input: { file_path: "/repo/new.ts", content: "export const a = 1;\n" },
    output: "Wrote file",
    toolUseResult: undefined,
  },
  {
    name: "write",
    input: { path: "/repo/new2.ts", new_content: "const b = 2;" },
    output: { path: "/repo/new2.ts", content: "const b = 2;" },
    toolUseResult: undefined,
  },
  {
    name: "write_file",
    input: { filePath: "/repo/new3.ts", newContent: "const c = 3;" },
    output: null,
    toolUseResult: undefined,
  },
  {
    name: "create_file",
    input: { file_path: "/repo/new4.ts", content: "const d = 4;" },
    output: {},
    toolUseResult: undefined,
  },
  {
    name: "Edit",
    input: { file_path: "/repo/a.ts", old_string: "foo", new_string: "bar" },
    output: { path: "/repo/a.ts", unifiedDiff: "@@ -1 +1 @@\n-foo\n+bar" },
    toolUseResult: undefined,
  },
  {
    name: "MultiEdit",
    input: { file_path: "/repo/a.ts", old_str: "a", new_str: "b" },
    output: { files: [{ path: "/repo/a.ts", patch: "@@ -1 +1 @@\n-a\n+b" }] },
    toolUseResult: undefined,
  },
  {
    name: "multi_edit",
    input: { path: "/repo/b.ts", oldContent: "x", newContent: "y" },
    output: null,
    toolUseResult: undefined,
  },
  {
    name: "edit",
    input: { filePath: "/repo/c.ts", diff: "@@ -1 +1 @@\n-1\n+2" },
    output: {},
    toolUseResult: undefined,
  },
  {
    name: "apply_patch",
    input: { file_path: "/repo/d.ts", patch: "@@ -1 +1 @@\n-old\n+new" },
    output: null,
    toolUseResult: undefined,
  },
  {
    name: "apply_diff",
    input: { file_path: "/repo/e.ts", unified_diff: "@@ -1 +1 @@\n-old\n+new" },
    output: null,
    toolUseResult: undefined,
  },
  {
    name: "str_replace_editor",
    input: { path: "/repo/f.ts", old_content: "1", new_content: "2" },
    output: null,
    toolUseResult: undefined,
  },
  {
    name: "WebSearch",
    input: { query: "bun performance" },
    output: {
      query: "bun performance",
      durationSeconds: 1.2,
      results: [
        { tool_use_id: "tu_1", content: [{ title: "Bun", url: "https://bun.sh" }] },
        "Summary",
      ],
    },
    toolUseResult: undefined,
  },
  {
    name: "web_search",
    input: { q: "node perf" },
    output: null,
    toolUseResult: undefined,
  },
  {
    name: "search",
    input: { query: "find me" },
    output: { hits: 4 },
    toolUseResult: undefined,
  },
  {
    name: "Grep",
    input: { pattern: "TODO" },
    output: {
      mode: "files_with_matches",
      numFiles: 2,
      filenames: ["src/a.ts", "src/b.ts"],
      numMatches: 3,
    },
    toolUseResult: undefined,
  },
  {
    name: "grep",
    input: { pattern: "FIXME" },
    output: { output: "src/a.ts:10:FIXME" },
    toolUseResult: undefined,
  },
  {
    name: "Glob",
    input: { pattern: "**/*.ts" },
    output: { durationMs: 4.5, numFiles: 2, filenames: ["a.ts", "b.ts"], truncated: false },
    toolUseResult: undefined,
  },
  {
    name: "glob",
    input: { pattern: "src/*.json" },
    output: null,
    toolUseResult: undefined,
  },
  {
    name: "WebFetch",
    input: { url: "https://example.com", prompt: "Summarize" },
    output: {
      bytes: 512,
      code: 200,
      codeText: "OK",
      result: "Summary text",
      durationMs: 85,
      url: "https://example.com",
    },
    toolUseResult: undefined,
  },
  {
    name: "web_fetch",
    input: { url: "https://example.org" },
    output: null,
    toolUseResult: undefined,
  },
  {
    name: "WebFetchTool",
    input: { url: "https://example.net" },
    output: null,
    toolUseResult: undefined,
  },
  {
    name: "web_fetch_tool",
    input: { url: "https://example.io" },
    output: null,
    toolUseResult: undefined,
  },
  {
    name: "webfetch",
    input: { url: "https://example.dev" },
    output: null,
    toolUseResult: undefined,
  },
  {
    name: "Skill",
    input: { skill: "review" },
    output: { output: "LGTM" },
    toolUseResult: undefined,
  },
  {
    name: "speak",
    input: { text: "Build succeeded" },
    output: null,
    toolUseResult: undefined,
  },
  {
    name: "AskUserQuestion",
    input: { questions: [{ question: "Deploy?" }] },
    output: null,
    toolUseResult: {
      questions: [{ question: "Deploy?" }],
      answers: { "Deploy?": "Yes" },
    },
  },
  {
    name: "mcp__docs__search",
    input: { query: "zod" },
    output: { hits: 3 },
    toolUseResult: undefined,
  },
];

const partialStreamingSamples: ToolCallSample[] = completeSamples.map((sample) => ({
  name: sample.name,
  input: {},
  output: null,
  toolUseResult: undefined,
}));

const malformedAndEdgeSamples: ToolCallSample[] = [
  { name: "", input: { command: "ls" }, output: null, toolUseResult: undefined },
  { name: "Bash", input: { command: "" }, output: null, toolUseResult: undefined },
  { name: "Bash", input: { command: "ls" }, output: 123, toolUseResult: undefined },
  { name: "Read", input: null, output: 123, toolUseResult: undefined },
  { name: "Read", input: {}, output: 123, toolUseResult: undefined },
  { name: "search", input: null, output: 123, toolUseResult: undefined },
  { name: "Skill", input: { skill: "deploy" }, output: 99, toolUseResult: undefined },
  { name: "speak", input: { text: "   " }, output: null, toolUseResult: undefined },
];

const unknownSamples: ToolCallSample[] = [
  { name: "mcp__github__list_prs", input: { repo: "a/b" }, output: null, toolUseResult: undefined },
  {
    name: "mcp__docs__search",
    input: { query: "perf" },
    output: { hits: 5 },
    toolUseResult: undefined,
  },
  { name: "mcp__slack__post", input: { channel: "ops" }, output: "ok", toolUseResult: undefined },
];

// Verify 100% exact deepEqual parity across every single sample
for (const sample of [
  ...completeSamples,
  ...partialStreamingSamples,
  ...malformedAndEdgeSamples,
  ...unknownSamples,
]) {
  const expected = baselineDeriveClaudeToolDetail(sample);
  const actual = deriveClaudeToolDetail(sample);
  assert.deepEqual(
    actual,
    expected,
    `Mismatch for ${sample.name} input=${JSON.stringify(sample.input)}`,
  );
}

const mixedSamples: ToolCallSample[] = [...partialStreamingSamples, ...completeSamples];

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function benchSync(fn: () => number, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i += 1) {
    fn();
  }
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  return median(times);
}

const scenarios: Array<{ label: string; runBase: () => number; runOpt: () => number }> = [
  {
    label: "partial streaming input: {} (10k)",
    runBase: () => {
      let count = 0;
      for (let i = 0; i < 10_000; i += 1) {
        const res = baselineDeriveClaudeToolDetail(
          partialStreamingSamples[i % partialStreamingSamples.length]!,
        );
        if (res.type !== "unknown") count += 1;
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < 10_000; i += 1) {
        const res = deriveClaudeToolDetail(
          partialStreamingSamples[i % partialStreamingSamples.length]!,
        );
        if (res.type !== "unknown") count += 1;
      }
      return count;
    },
  },
  {
    label: "complete tool calls all branches (10k)",
    runBase: () => {
      let count = 0;
      for (let i = 0; i < 10_000; i += 1) {
        const res = baselineDeriveClaudeToolDetail(completeSamples[i % completeSamples.length]!);
        if (res.type !== "unknown") count += 1;
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < 10_000; i += 1) {
        const res = deriveClaudeToolDetail(completeSamples[i % completeSamples.length]!);
        if (res.type !== "unknown") count += 1;
      }
      return count;
    },
  },
  {
    label: "mixed partial + complete (10k)",
    runBase: () => {
      let count = 0;
      for (let i = 0; i < 10_000; i += 1) {
        const res = baselineDeriveClaudeToolDetail(mixedSamples[i % mixedSamples.length]!);
        if (res.type !== "unknown") count += 1;
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < 10_000; i += 1) {
        const res = deriveClaudeToolDetail(mixedSamples[i % mixedSamples.length]!);
        if (res.type !== "unknown") count += 1;
      }
      return count;
    },
  },
  {
    label: "unknown / MCP tools (10k)",
    runBase: () => {
      let count = 0;
      for (let i = 0; i < 10_000; i += 1) {
        const res = baselineDeriveClaudeToolDetail(unknownSamples[i % unknownSamples.length]!);
        if (res.type === "unknown") count += 1;
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < 10_000; i += 1) {
        const res = deriveClaudeToolDetail(unknownSamples[i % unknownSamples.length]!);
        if (res.type === "unknown") count += 1;
      }
      return count;
    },
  },
];

console.log("Server Tool Call Detail Parser Benchmark (median ms)");
console.log("=".repeat(96));

for (const scenario of scenarios) {
  const baseCount = scenario.runBase();
  const optCount = scenario.runOpt();
  assert.equal(optCount, baseCount, `Count mismatch for ${scenario.label}`);

  const baseMs = benchSync(scenario.runBase, 1, 5);
  const optMs = benchSync(scenario.runOpt, 2, 7);
  const speedup = baseMs / optMs;
  console.log(
    `${scenario.label.padEnd(42)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
  );
}
