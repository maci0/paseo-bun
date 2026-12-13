import assert from "node:assert/strict";
import { SESSION_OUTBOUND_DEFAULTS } from "../paseo/packages/protocol/src/generated/validation/message-defaults.ts";
import {
  applySessionOutboundDefaults,
  type DefaultsLiteral,
  type DefaultsNode,
} from "../paseo/packages/protocol/src/validation/message-defaults.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation of message-defaults.ts
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function baselineCloneDefaultValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => baselineCloneDefaultValue(item));
  }
  if (isRecord(value)) {
    const copy: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      copy[key] = baselineCloneDefaultValue(entry);
    }
    return copy;
  }
  return value;
}

function baselineMatchesLiterals(
  record: Record<string, unknown>,
  expected: Readonly<Record<string, DefaultsLiteral>>,
): boolean {
  for (const [key, literal] of Object.entries(expected)) {
    if (record[key] !== literal) {
      return false;
    }
  }
  return true;
}

function baselineApplyObjectDefaults(
  value: Record<string, unknown>,
  props: Readonly<Record<string, DefaultsNode>>,
): Record<string, unknown> {
  let next: Record<string, unknown> | null = null;
  for (const [key, child] of Object.entries(props)) {
    const current = value[key];
    if (child.k === "f") {
      const fallback = current === undefined || current === null ? value[child.from] : undefined;
      if (fallback !== undefined) {
        if (!next) next = { ...value };
        next[key] = fallback;
      }
      continue;
    }
    if (current === undefined) {
      if (child.k === "d") {
        if (!next) next = { ...value };
        next[key] = baselineCloneDefaultValue(child.v);
      } else if (child.k === "p") {
        if (!next) next = { ...value };
        const seeded = baselineCloneDefaultValue(child.v);
        next[key] = child.i ? baselineApplyNode(seeded, child.i) : seeded;
      }
      continue;
    }
    const updated = baselineApplyNode(current, child);
    if (updated !== current) {
      if (!next) next = { ...value };
      next[key] = updated;
    }
  }
  return next ?? value;
}

function baselineApplyArrayDefaults(value: unknown[], element: DefaultsNode): unknown[] {
  let next: unknown[] | null = null;
  for (let i = 0; i < value.length; i++) {
    const current = value[i];
    const updated = baselineApplyNode(current, element);
    if (updated !== current) {
      if (!next) next = value.slice();
      next[i] = updated;
    }
  }
  return next ?? value;
}

function baselineApplyRecordDefaults(
  value: Record<string, unknown>,
  element: DefaultsNode,
): Record<string, unknown> {
  let next: Record<string, unknown> | null = null;
  for (const [key, current] of Object.entries(value)) {
    const updated = baselineApplyNode(current, element);
    if (updated !== current) {
      if (!next) next = { ...value };
      next[key] = updated;
    }
  }
  return next ?? value;
}

function baselineApplyNode(value: unknown, node: DefaultsNode): unknown {
  if (node.k === "d") {
    if (value === undefined) return baselineCloneDefaultValue(node.v);
    return node.i ? baselineApplyNode(value, node.i) : value;
  }
  if (node.k === "p") {
    if (value === undefined) {
      const seeded = baselineCloneDefaultValue(node.v);
      return node.i ? baselineApplyNode(seeded, node.i) : seeded;
    }
    return node.i ? baselineApplyNode(value, node.i) : value;
  }
  if (node.k === "o") {
    return isRecord(value) ? baselineApplyObjectDefaults(value, node.p) : value;
  }
  if (node.k === "a") {
    return Array.isArray(value) ? baselineApplyArrayDefaults(value, node.e) : value;
  }
  if (node.k === "r") {
    return isRecord(value) ? baselineApplyRecordDefaults(value, node.e) : value;
  }
  if (node.k === "s") {
    let current = value;
    for (const step of node.s) {
      current = baselineApplyNode(current, step);
    }
    return current;
  }
  if (node.k === "m" && isRecord(value)) {
    for (const branch of node.b) {
      if (baselineMatchesLiterals(value, branch.m)) {
        return baselineApplyNode(value, branch.n);
      }
    }
  }
  return value;
}

function baselineApplySessionOutboundDefaults(
  message: Record<string, unknown>,
): Record<string, unknown> {
  const type = message.type;
  if (typeof type !== "string") return message;
  const node = SESSION_OUTBOUND_DEFAULTS[type];
  return node ? (baselineApplyNode(message, node) as Record<string, unknown>) : message;
}

// ---------------------------------------------------------------------------
// Dataset builders
// ---------------------------------------------------------------------------

const TOOL_STATUSES = ["running", "completed", "failed", "canceled"] as const;

function buildTimelineMessage(entryCount: number, sparse: boolean): Record<string, unknown> {
  const entries = Array.from<Record<string, unknown>>({ length: entryCount });
  for (let i = 0; i < entryCount; i++) {
    const mod = i % 10;
    if (mod < 4) {
      entries[i] = {
        seq: i,
        item: { type: "assistant_message", text: `Chunk ${i}` },
      };
    } else if (mod < 6) {
      entries[i] = {
        seq: i,
        item: { type: "user_message", text: `Prompt ${i}` },
      };
    } else if (mod < 9) {
      entries[i] = {
        seq: i,
        item: {
          type: "tool_call",
          status: TOOL_STATUSES[i % TOOL_STATUSES.length],
          detail: { type: "bash", command: `echo ${i}` },
        },
      };
    } else {
      entries[i] = {
        seq: i,
        item: {
          type: "tool_call",
          status: TOOL_STATUSES[i % TOOL_STATUSES.length],
          detail: {
            type: "worktree_setup",
            commands: sparse
              ? [{ cmd: "npm ci" }, { cmd: "npm run build", log: "ok" }]
              : [
                  { cmd: "npm ci", log: "installed" },
                  { cmd: "npm run build", log: "ok" },
                ],
          },
        },
      };
    }
  }

  return {
    type: "fetch_agent_timeline_response",
    payload: {
      agent: sparse
        ? {
            id: "agent-main",
            capabilities: { supportsRewindConversation: true },
            pendingPermissions: [],
          }
        : {
            id: "agent-main",
            capabilities: {
              supportsRewindConversation: true,
              supportsRewindFiles: false,
              supportsRewindBoth: false,
            },
            pendingPermissions: [],
            labels: { team: "core" },
          },
      entries,
    },
  };
}

function buildFetchAgentsMessage(agentCount: number, sparse: boolean): Record<string, unknown> {
  const entries = Array.from<Record<string, unknown>>({ length: agentCount });
  for (let i = 0; i < agentCount; i++) {
    const mode = i % 3;
    const checkout =
      mode === 0
        ? sparse
          ? { isGit: false, isPaseoOwnedWorktree: false, cwd: `/tmp/dir-${i}` }
          : {
              isGit: false,
              isPaseoOwnedWorktree: false,
              cwd: `/tmp/dir-${i}`,
              worktreeRoot: null,
            }
        : mode === 1
          ? sparse
            ? { isGit: true, isPaseoOwnedWorktree: false, cwd: `/repos/app-${i}` }
            : {
                isGit: true,
                isPaseoOwnedWorktree: false,
                cwd: `/repos/app-${i}`,
                mainRepoRoot: `/repos/app-${i}`,
                worktreeRoot: `/repos/app-${i}`,
              }
          : sparse
            ? { isGit: true, isPaseoOwnedWorktree: true, cwd: `/worktrees/wt-${i}` }
            : {
                isGit: true,
                isPaseoOwnedWorktree: true,
                cwd: `/worktrees/wt-${i}`,
                worktreeRoot: `/worktrees/wt-${i}`,
              };

    entries[i] = {
      agent: sparse
        ? {
            id: `agent-${i}`,
            capabilities: { supportsRewindConversation: i % 2 === 0 },
            pendingPermissions:
              i % 8 === 0
                ? [{ detail: { type: "worktree_setup", commands: [{ cmd: "git" }] } }]
                : [],
          }
        : {
            id: `agent-${i}`,
            capabilities: {
              supportsRewindConversation: i % 2 === 0,
              supportsRewindFiles: false,
              supportsRewindBoth: false,
            },
            pendingPermissions:
              i % 8 === 0
                ? [{ detail: { type: "worktree_setup", commands: [{ cmd: "git", log: "done" }] } }]
                : [],
            labels: { slot: String(i % 4) },
          },
      project: { checkout },
    };
  }

  return {
    type: "fetch_agents_response",
    payload: { entries },
  };
}

function buildAgentStreamMessages(count: number, sparse: boolean): Record<string, unknown>[] {
  const messages = Array.from<Record<string, unknown>>({ length: count });
  for (let i = 0; i < count; i++) {
    const mod = i % 10;
    if (mod < 5) {
      messages[i] = {
        type: "agent_stream",
        payload: {
          agentId: `agent-${i % 16}`,
          event: {
            type: "timeline",
            item: { type: "assistant_message", text: `delta-${i}` },
          },
        },
      };
    } else if (mod < 8) {
      messages[i] = {
        type: "agent_stream",
        payload: {
          agentId: `agent-${i % 16}`,
          event: {
            type: "timeline",
            item: {
              type: "tool_call",
              status: TOOL_STATUSES[i % TOOL_STATUSES.length],
              detail: { type: "read", path: `src/file-${i % 50}.ts` },
            },
          },
        },
      };
    } else if (mod === 8) {
      messages[i] = {
        type: "agent_stream",
        payload: {
          agentId: `agent-${i % 16}`,
          event: {
            type: "timeline",
            item: {
              type: "tool_call",
              status: "completed",
              detail: {
                type: "worktree_setup",
                commands: sparse ? [{ cmd: "setup" }] : [{ cmd: "setup", log: "ok" }],
              },
            },
          },
        },
      };
    } else {
      messages[i] = {
        type: "agent_stream",
        payload: {
          agentId: `agent-${i % 16}`,
          event: {
            type: "permission_requested",
            request: {
              detail: sparse
                ? { type: "worktree_setup", commands: [{ cmd: "init" }] }
                : { type: "bash", command: "npm test" },
            },
          },
        },
      };
    }
  }
  return messages;
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

function bench(fn: () => unknown, warmup: number, runs: number): number {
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

interface Scenario {
  name: string;
  messages: Record<string, unknown>[];
  expectNoOp: boolean;
  warmup: number;
  runs: number;
}

const scenarios: Scenario[] = [
  {
    name: "5k timeline_response (complete/no-op)",
    messages: [buildTimelineMessage(5_000, false)],
    expectNoOp: true,
    warmup: 5,
    runs: 15,
  },
  {
    name: "5k timeline_response (sparse defaults)",
    messages: [buildTimelineMessage(5_000, true)],
    expectNoOp: false,
    warmup: 5,
    runs: 15,
  },
  {
    name: "1k fetch_agents_response (complete/no-op)",
    messages: [buildFetchAgentsMessage(1_000, false)],
    expectNoOp: true,
    warmup: 5,
    runs: 15,
  },
  {
    name: "1k fetch_agents_response (sparse defaults)",
    messages: [buildFetchAgentsMessage(1_000, true)],
    expectNoOp: false,
    warmup: 5,
    runs: 15,
  },
  {
    name: "50k agent_stream (complete/no-op)",
    messages: buildAgentStreamMessages(50_000, false),
    expectNoOp: true,
    warmup: 3,
    runs: 9,
  },
  {
    name: "50k agent_stream (mixed defaults)",
    messages: buildAgentStreamMessages(50_000, true),
    expectNoOp: false,
    warmup: 3,
    runs: 9,
  },
];

function runBatch(
  fn: (message: Record<string, unknown>) => Record<string, unknown>,
  messages: readonly Record<string, unknown>[],
): Record<string, unknown>[] {
  const out = Array.from<Record<string, unknown>>({ length: messages.length });
  for (let i = 0; i < messages.length; i++) {
    out[i] = fn(messages[i]!);
  }
  return out;
}

function main(): void {
  console.log("Protocol Message Defaults Benchmark (median ms)");
  console.log("=".repeat(88));

  for (const scenario of scenarios) {
    const baselineOut = runBatch(baselineApplySessionOutboundDefaults, scenario.messages);
    const optimizedOut = runBatch(applySessionOutboundDefaults, scenario.messages);

    assert.deepEqual(optimizedOut, baselineOut, `deepEqual failed for: ${scenario.name}`);
    for (let i = 0; i < scenario.messages.length; i++) {
      const input = scenario.messages[i]!;
      const baseSame = baselineOut[i] === input;
      const optSame = optimizedOut[i] === input;
      assert.equal(optSame, baseSame, `=== identity mismatch at index ${i} in ${scenario.name}`);
      if (scenario.expectNoOp) {
        assert.equal(optSame, true, `Expected === identity on no-op at ${i} in ${scenario.name}`);
      }
    }

    const baselineMs = bench(
      () => runBatch(baselineApplySessionOutboundDefaults, scenario.messages),
      scenario.warmup,
      scenario.runs,
    );
    const optimizedMs = bench(
      () => runBatch(applySessionOutboundDefaults, scenario.messages),
      scenario.warmup,
      scenario.runs,
    );
    const speedup = baselineMs / optimizedMs;
    console.log(
      `${scenario.name.padEnd(44)} | baseline ${baselineMs.toFixed(2).padStart(7)} ms | optimized ${optimizedMs.toFixed(2).padStart(7)} ms | ${speedup.toFixed(2)}x`,
    );
  }
}

main();
