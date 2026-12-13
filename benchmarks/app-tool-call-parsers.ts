import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { z } from "../paseo/node_modules/zod/index.js";
import {
  extractTaskEntriesFromToolCall,
  splitIntoWords,
  type TaskEntry,
} from "../paseo/packages/app/src/utils/tool-call-parsers.ts";

// --- Baseline implementations (pre-optimization) ---

function baselineSplitIntoWords(text: string): string[] {
  const result: string[] = [];
  let current = "";
  let inWord = false;

  for (const char of text) {
    const isWordChar = /\w/.test(char);
    if (isWordChar) {
      if (!inWord && current) {
        result.push(current);
        current = "";
      }
      inWord = true;
      current += char;
    } else {
      if (inWord && current) {
        result.push(current);
        current = "";
      }
      inWord = false;
      current += char;
    }
  }
  if (current) {
    result.push(current);
  }
  return result;
}

const BaselineTaskStatusSchema = z.enum(["pending", "in_progress", "completed"]);

const BaselineClaudeTodoWriteSchema = z.object({
  todos: z.array(
    z.object({
      content: z.string(),
      status: BaselineTaskStatusSchema,
      activeForm: z.string().optional(),
    }),
  ),
});

const BaselineUpdatePlanSchema = z.object({
  plan: z.array(
    z.object({
      step: z.string(),
      status: BaselineTaskStatusSchema.catch("pending"),
    }),
  ),
});

function baselineNormalizeToolName(toolName: string): string {
  return toolName
    .trim()
    .replace(/[.\s-]+/g, "_")
    .toLowerCase();
}

function baselineExtractTaskEntriesFromToolCall(
  toolName: string,
  input: unknown,
): TaskEntry[] | null {
  const normalized = baselineNormalizeToolName(toolName);

  if (normalized === "exitplanmode") {
    return null;
  }

  if (normalized === "todowrite" || normalized === "todo_write") {
    const parsed = BaselineClaudeTodoWriteSchema.safeParse(input);
    if (!parsed.success) {
      return null;
    }
    return parsed.data.todos.map((todo) => {
      const status = todo.status;
      const text = todo.activeForm?.trim() || todo.content.trim();
      return {
        text: text.length ? text : todo.content,
        status,
        completed: status === "completed",
      };
    });
  }

  if (normalized === "update_plan") {
    const parsed = BaselineUpdatePlanSchema.safeParse(input);
    if (!parsed.success) {
      return null;
    }
    return parsed.data.plan
      .map((entry) => ({
        text: entry.step.trim(),
        status: entry.status,
        completed: entry.status === "completed",
      }))
      .filter((entry) => entry.text.length > 0);
  }

  return null;
}

// --- Workload generators ---

function buildCodeLines(count: number): string[] {
  const templates = [
    "export function extractTaskEntriesFromToolCall(toolName: string, input: unknown): TaskEntry[] | null {",
    "  const normalized = toolName.trim().replace(/[.\\s-]+/g, '_').toLowerCase();",
    "  if (before.content.length + after.content.length > 1024) continue;",
    "  const preview = buildLineDiff(`- b\\n${context}- d\\n`, `- c\\n${context}- e\\n`);",
    "  return { text: text.length ? text : todo.content, status, completed: status === 'completed' };",
    "  // Anchor equal file edges so an edit to a repeated line stays at its original location.",
    '  <DiffRow key={row.id} className="flex items-center gap-2 px-3 py-1" data-changed={true} />',
    "  const unicodeSample = 'café_1 🚀 αβγ123 ---alpha+++beta---';",
    "    if (part.removed) return part.value.map((line) => ({ type: 'remove', content: `-${line}` }));",
    "  ",
  ];
  const lines: string[] = [];
  for (let i = 0; i < count; i++) {
    lines.push(`${templates[i % templates.length]} // line_${i}`);
  }
  return lines;
}

interface ToolCallSample {
  name: string;
  input: unknown;
}

function buildTodoPayload(seed: number): unknown {
  if (seed % 19 === 0) {
    return { todos: [{ content: "Broken", status: "not_a_status" }] };
  }
  return {
    todos: [
      { content: `Inspect module ${seed}`, status: "completed" },
      {
        content: `Optimize parser ${seed}`,
        activeForm: seed % 2 === 0 ? `Optimizing parser ${seed}` : "   ",
        status: "in_progress",
      },
      { content: `Add unit tests ${seed}`, status: "pending" },
      { content: `Run benchmark ${seed}`, status: "pending" },
      { content: "   ", status: "pending" },
    ],
  };
}

function buildPlanPayload(seed: number): unknown {
  if (seed % 23 === 0) {
    return { plan: [{ step: 12345, status: "pending" }] };
  }
  return {
    plan: [
      { step: `  Step 1: profile ${seed}  `, status: "completed" },
      { step: `Step 2: refactor ${seed}`, status: "in_progress" },
      { step: "   ", status: "pending" },
      { step: `Step 3: verify ${seed}`, status: seed % 3 === 0 ? "unknown" : "pending" },
      { step: `Step 4: report ${seed}` },
    ],
  };
}

function buildMixedToolCalls(count: number): ToolCallSample[] {
  const commonTools = [
    "Read",
    "Edit",
    "Write",
    "Bash",
    "Glob",
    "Grep",
    "shell",
    "LS",
    "Agent",
    "ExitPlanMode",
    "TaskUpdate",
    "TaskList",
    "TodoRead",
    "WebFetch",
    "mcp__github__list_issues",
    "Read",
    "Edit",
    "Bash",
    "Grep",
  ];
  const samples: ToolCallSample[] = [];
  for (let i = 0; i < count; i++) {
    if (i % 50 === 0) {
      samples.push({ name: "TodoWrite", input: buildTodoPayload(i) });
    } else if (i % 50 === 25) {
      samples.push({ name: "update_plan", input: buildPlanPayload(i) });
    } else {
      const name = commonTools[i % commonTools.length];
      samples.push({
        name,
        input: { path: `/workspace/src/file_${i}.ts`, command: "git status" },
      });
    }
  }
  return samples;
}

function buildTodoAndPlanCalls(count: number): ToolCallSample[] {
  const todoNames = ["TodoWrite", "todo_write", "todowrite", "TODO-WRITE", "  todo.write  "];
  const planNames = ["update_plan", "update_plan", "UPDATE-PLAN", "  update.plan  "];
  const samples: ToolCallSample[] = [];
  for (let i = 0; i < count; i++) {
    if (i % 2 === 0) {
      samples.push({
        name: todoNames[(i >> 1) % todoNames.length],
        input: buildTodoPayload(i),
      });
    } else {
      samples.push({
        name: planNames[(i >> 1) % planNames.length],
        input: buildPlanPayload(i),
      });
    }
  }
  return samples;
}

// --- Timing helper ---

function benchMedianMs(fn: () => void, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i++) {
    fn();
  }
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)];
}

// --- Paired benchmarks ---

const codeLines10k = buildCodeLines(10_000);
const mixedCalls20k = buildMixedToolCalls(20_000);
const todoPlanCalls5k = buildTodoAndPlanCalls(5_000);

interface Scenario {
  label: string;
  runBase: () => unknown;
  runOpt: () => unknown;
  warmup: number;
  runs: number;
}

const scenarios: Scenario[] = [
  {
    label: "splitIntoWords (10k code lines)",
    runBase: () => codeLines10k.map((line) => baselineSplitIntoWords(line)),
    runOpt: () => codeLines10k.map((line) => splitIntoWords(line)),
    warmup: 2,
    runs: 9,
  },
  {
    label: "extractTaskEntriesFromToolCall (20k mixed calls)",
    runBase: () =>
      mixedCalls20k.map((call) => baselineExtractTaskEntriesFromToolCall(call.name, call.input)),
    runOpt: () =>
      mixedCalls20k.map((call) => extractTaskEntriesFromToolCall(call.name, call.input)),
    warmup: 2,
    runs: 9,
  },
  {
    label: "extractTaskEntriesFromToolCall (5k todo/plan)",
    runBase: () =>
      todoPlanCalls5k.map((call) => baselineExtractTaskEntriesFromToolCall(call.name, call.input)),
    runOpt: () =>
      todoPlanCalls5k.map((call) => extractTaskEntriesFromToolCall(call.name, call.input)),
    warmup: 2,
    runs: 9,
  },
];

console.log("App Tool-Call Parsers Benchmark (median ms)");
console.log("=".repeat(96));

for (const scenario of scenarios) {
  const baseOut = scenario.runBase();
  const optOut = scenario.runOpt();
  assert.deepEqual(optOut, baseOut, `Result mismatch for ${scenario.label}`);

  const baseMs = benchMedianMs(
    () => {
      scenario.runBase();
    },
    scenario.warmup,
    scenario.runs,
  );
  const optMs = benchMedianMs(
    () => {
      scenario.runOpt();
    },
    scenario.warmup,
    scenario.runs,
  );
  const speedup = baseMs / optMs;

  console.log(
    `${scenario.label.padEnd(50)} | base: ${baseMs.toFixed(2).padStart(7)}ms | opt: ${optMs
      .toFixed(3)
      .padStart(7)}ms | ${speedup.toFixed(1).padStart(7)}x`,
  );
}
