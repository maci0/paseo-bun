import assert from "node:assert/strict";
import type { AgentTimelineItem } from "../paseo/packages/server/src/server/agent/agent-sdk-types.ts";
import { normalizeProviderReplayTimestamp } from "../paseo/packages/server/src/server/agent/provider-history-timestamps.ts";
import type { ProviderSubagentStatus } from "../paseo/packages/server/src/server/agent/provider-subagents/store.ts";
import { isClaudeInterruptPlaceholderText } from "../paseo/packages/server/src/server/agent/providers/claude/interrupt-placeholder.ts";
import { resolveObservedClaudeModelId } from "../paseo/packages/server/src/server/agent/providers/claude/models.ts";
import type { ClaudeRestoredSubagent } from "../paseo/packages/server/src/server/agent/providers/claude/subagents/live-source.ts";
import type { SubagentObservation } from "../paseo/packages/server/src/server/agent/providers/claude/subagents/observation.ts";
import { buildClaudeSubagentSubtitle } from "../paseo/packages/server/src/server/agent/providers/claude/subagents/presentation.ts";
import {
  observeReplaySubagents,
  type ClaudeReplayEntry,
  type ClaudeReplayParentFacts,
  type ClaudeReplaySubagentInput,
} from "../paseo/packages/server/src/server/agent/providers/claude/subagents/replay-source.ts";

interface BaselineParentLink {
  id: string;
  toolCallId: string;
  status: ProviderSubagentStatus | null;
}

function baselineResolveParentLink(
  subagent: ClaudeReplaySubagentInput,
  parent: ClaudeReplayParentFacts,
): BaselineParentLink | null {
  const metaToolUseId = subagent.meta?.toolUseId?.trim();
  const toolCallId =
    metaToolUseId && parent.toolCalls.has(metaToolUseId)
      ? metaToolUseId
      : parent.linksByAgentId.get(subagent.agentId)?.toolCallId;
  if (!toolCallId || !parent.toolCalls.has(toolCallId)) return null;

  const status = parent.outcomesByToolCallId.get(toolCallId)?.status ?? null;
  return { id: toolCallId, toolCallId, status };
}

function baselineResolveReplayOwner(
  subagent: ClaudeReplaySubagentInput,
  rootParent: ClaudeReplayParentFacts,
  resolvedParents: ReadonlyMap<string, ClaudeReplayParentFacts>,
): {
  ownerId?: string;
  parent: ClaudeReplayParentFacts;
  link: BaselineParentLink;
} | null {
  const rootLink = baselineResolveParentLink(subagent, rootParent);
  if (rootLink) return { parent: rootParent, link: rootLink };

  for (const [ownerId, parent] of resolvedParents) {
    const link = baselineResolveParentLink(subagent, parent);
    if (link) return { ownerId, parent, link };
  }
  return null;
}

function baselineReadRuntime(entry: ClaudeReplayEntry): { model?: string; effort?: string } {
  if (entry.type !== "assistant") return {};
  const effort = typeof entry.effort === "string" ? entry.effort.trim() : "";
  const rawModel = entry.message?.model;
  const model = resolveObservedClaudeModelId(typeof rawModel === "string" ? rawModel : undefined);
  return { ...(effort ? { effort } : {}), ...(model ? { model } : {}) };
}

function baselineReadUserTexts(entry: ClaudeReplayEntry): string[] {
  const content = entry.message?.content;
  if (typeof content === "string") return [content];
  if (!Array.isArray(content)) return [];
  return content.flatMap((block: { type?: unknown; text?: unknown } | null) =>
    block?.type === "text" && typeof block.text === "string" ? [block.text] : [],
  );
}

function baselineReadChildTerminalStatus(
  entry: ClaudeReplayEntry,
  previous: ProviderSubagentStatus | null,
): ProviderSubagentStatus | null {
  if (entry.type === "assistant") {
    return entry.message?.stop_reason === "end_turn" ? "completed" : null;
  }
  if (entry.type !== "user") return previous;
  const texts = baselineReadUserTexts(entry);
  if (texts.length === 0) return previous;
  return texts.some(isClaudeInterruptPlaceholderText) ? "canceled" : null;
}

function baselineRecordReplayToolOwners(
  owners: Map<string, string>,
  entry: ClaudeReplayEntry,
  subagentId: string,
): void {
  if (entry.type !== "assistant" || !Array.isArray(entry.message?.content)) return;
  for (const block of entry.message.content) {
    if (block?.type === "tool_use" && typeof block.id === "string")
      owners.set(block.id, subagentId);
  }
}

function baselineFinalizeSubagentObservations(
  subagent: ClaudeReplaySubagentInput,
  link: { id: string; toolCallId: string; status?: ProviderSubagentStatus },
  toolCall: { title?: string; description?: string } | undefined,
  runtime: { model?: string; effort?: string },
  timeline: SubagentObservation[],
  firstTimestamp: string | null,
  lastTimestamp: string | null,
  childTerminalStatus: ProviderSubagentStatus | null,
  restored: ClaudeRestoredSubagent[],
  parentSubagentId?: string,
): SubagentObservation[] {
  const title = toolCall?.title ?? subagent.meta?.agentType;
  const description = toolCall?.description ?? subagent.meta?.description;
  const observations: SubagentObservation[] = [
    {
      kind: "declared",
      id: link.id,
      ...(title ? { title } : {}),
      ...(description ? { description } : {}),
      ...(link.toolCallId ? { toolCallId: link.toolCallId } : {}),
      ...(parentSubagentId ? { parentSubagentId } : {}),
      ...(firstTimestamp ? { timestamp: firstTimestamp } : {}),
    },
  ];
  restored.push({
    taskId: subagent.agentId,
    id: link.id,
    presentation: { ...(title ? { title } : {}), ...runtime },
  });
  if (runtime.model !== undefined || runtime.effort !== undefined) {
    const subtitle = buildClaudeSubagentSubtitle({ title, ...runtime });
    if (subtitle) {
      observations.push({
        kind: "subtitle",
        id: link.id,
        subtitle,
        ...(lastTimestamp ? { timestamp: lastTimestamp } : {}),
      });
    }
  }
  observations.push(...timeline);
  const terminalStatus = link.status ?? childTerminalStatus;
  if (terminalStatus) {
    observations.push({
      kind: "status",
      id: link.id,
      status: terminalStatus,
      ...(lastTimestamp ? { timestamp: lastTimestamp } : {}),
    });
  }
  return observations;
}

async function baselineObserveSubagent(
  subagent: ClaudeReplaySubagentInput,
  parent: ClaudeReplayParentFacts,
  convertEntry: (entry: ClaudeReplayEntry) => AgentTimelineItem[] | Promise<AgentTimelineItem[]>,
  toolOwners: Map<string, string>,
  restored: ClaudeRestoredSubagent[],
  parentSubagentId?: string,
): Promise<SubagentObservation[]> {
  const link = baselineResolveParentLink(subagent, parent);
  if (!link) return [];
  const toolCall = parent.toolCalls.get(link.toolCallId);
  const timeline: SubagentObservation[] = [];
  const runtime: { model?: string; effort?: string } = {};
  let firstTimestamp: string | null = null;
  let lastTimestamp: string | null = null;
  let seenEntry = false;
  let childTerminalStatus: ProviderSubagentStatus | null = null;

  for await (const entry of subagent.entries) {
    const timestamp = normalizeProviderReplayTimestamp(entry.timestamp);
    if (!seenEntry) firstTimestamp = timestamp;
    seenEntry = true;
    lastTimestamp = timestamp;
    Object.assign(runtime, baselineReadRuntime(entry));
    childTerminalStatus = baselineReadChildTerminalStatus(entry, childTerminalStatus);
    baselineRecordReplayToolOwners(toolOwners, entry, link.id);
    for (const item of await convertEntry(entry)) {
      timeline.push({ kind: "timeline", id: link.id, item, ...(timestamp ? { timestamp } : {}) });
    }
  }
  return baselineFinalizeSubagentObservations(
    subagent,
    link,
    toolCall,
    runtime,
    timeline,
    firstTimestamp,
    lastTimestamp,
    childTerminalStatus,
    restored,
    parentSubagentId,
  );
}

/** Exact pre-optimization backwards-sweep implementation of `observeReplaySubagents`. */
async function baselineObserveReplaySubagents(input: {
  subagents: readonly ClaudeReplaySubagentInput[];
  parent: ClaudeReplayParentFacts;
  convertEntry: (entry: ClaudeReplayEntry) => AgentTimelineItem[] | Promise<AgentTimelineItem[]>;
}): Promise<{
  observations: SubagentObservation[];
  toolOwners: ReadonlyMap<string, string>;
  restored: readonly ClaudeRestoredSubagent[];
}> {
  const observations: SubagentObservation[] = [];
  const toolOwners = new Map<string, string>();
  const restored: ClaudeRestoredSubagent[] = [];
  const unresolved = [...input.subagents].sort(
    (left, right) => (left.meta?.spawnDepth ?? 1) - (right.meta?.spawnDepth ?? 1),
  );
  const resolvedParents = new Map<string, ClaudeReplayParentFacts>();

  let madeProgress = true;
  while (unresolved.length > 0 && madeProgress) {
    madeProgress = false;
    for (let index = unresolved.length - 1; index >= 0; index--) {
      const subagent = unresolved[index];
      if (!subagent) continue;
      const resolved = baselineResolveReplayOwner(subagent, input.parent, resolvedParents);
      if (!resolved) continue;
      const { ownerId, parent, link } = resolved;

      for (const observation of await baselineObserveSubagent(
        subagent,
        parent,
        input.convertEntry,
        toolOwners,
        restored,
        ownerId,
      )) {
        observations.push(observation);
      }
      if (subagent.parentFacts) resolvedParents.set(link.id, subagent.parentFacts);
      unresolved.splice(index, 1);
      madeProgress = true;
    }
  }
  return { observations, toolOwners, restored };
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleInPlace<T>(items: T[], seed: number): T[] {
  const rand = createMulberry32(seed);
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = items[i]!;
    items[i] = items[j]!;
    items[j] = tmp;
  }
  return items;
}

interface Fixture {
  subagents: ClaudeReplaySubagentInput[];
  parent: ClaudeReplayParentFacts;
}

function buildWideFanoutFixture(linkedCount: number, ambientCount: number, seed: number): Fixture {
  const toolCalls = new Map<string, { title?: string; description?: string }>();
  const linksByAgentId = new Map<string, { toolCallId: string }>();
  const outcomesByToolCallId = new Map<string, { status: ProviderSubagentStatus }>();
  const subagents: ClaudeReplaySubagentInput[] = [];

  for (let i = 0; i < linkedCount; i++) {
    const toolId = `toolu_wide_${i}`;
    const agentId = `agent_wide_${i}`;
    toolCalls.set(toolId, { title: "Explore", description: `Wide task ${i}` });
    outcomesByToolCallId.set(toolId, { status: "completed" });
    const useLegacy = i % 10 === 0;
    if (useLegacy) {
      linksByAgentId.set(agentId, { toolCallId: toolId });
    }
    subagents.push({
      agentId,
      meta: useLegacy ? null : { toolUseId: toolId, spawnDepth: 1 },
      entries: [],
      // Empty parentFacts mirrors real sidecar transcripts that are scanned for nested Tasks.
      parentFacts: {
        toolCalls: new Map(),
        linksByAgentId: new Map(),
        outcomesByToolCallId: new Map(),
      },
    });
  }

  for (let i = 0; i < ambientCount; i++) {
    subagents.push({
      agentId: `ambient_wide_${i}`,
      meta: { toolUseId: `toolu_ambient_${i}`, spawnDepth: 2 },
      entries: [],
    });
  }

  return {
    subagents: shuffleInPlace(subagents, seed),
    parent: { toolCalls, linksByAgentId, outcomesByToolCallId },
  };
}

function buildDeepChainFixture(
  branches: number,
  depth: number,
  ambientCount: number,
  seed: number,
): Fixture {
  const rootToolCalls = new Map<string, { title?: string; description?: string }>();
  const rootOutcomes = new Map<string, { status: ProviderSubagentStatus }>();
  const subagents: ClaudeReplaySubagentInput[] = [];

  for (let b = 0; b < branches; b++) {
    const rootToolId = `toolu_b${b}_d0`;
    rootToolCalls.set(rootToolId, { title: "general-purpose", description: `Branch ${b} root` });
    rootOutcomes.set(rootToolId, { status: "completed" });

    for (let d = 0; d < depth; d++) {
      const toolId = `toolu_b${b}_d${d}`;
      const nextToolId = `toolu_b${b}_d${d + 1}`;
      subagents.push({
        agentId: `agent_b${b}_d${d}`,
        meta: { toolUseId: toolId, spawnDepth: d + 1 },
        entries: [],
        parentFacts:
          d < depth - 1
            ? {
                toolCalls: new Map([[nextToolId, { title: "Explore", description: `D${d + 1}` }]]),
                linksByAgentId: new Map(),
                outcomesByToolCallId: new Map([[nextToolId, { status: "completed" }]]),
              }
            : undefined,
      });
    }
  }

  for (let i = 0; i < ambientCount; i++) {
    subagents.push({
      agentId: `ambient_chain_${i}`,
      meta: { toolUseId: `toolu_unlinked_chain_${i}`, spawnDepth: (i % depth) + 1 },
      entries: [],
    });
  }

  return {
    subagents: shuffleInPlace(subagents, seed),
    parent: {
      toolCalls: rootToolCalls,
      linksByAgentId: new Map(),
      outcomesByToolCallId: rootOutcomes,
    },
  };
}

function buildMixedTreeFixture(
  linkedCount: number,
  ambientCount: number,
  maxDepth: number,
  seed: number,
): Fixture {
  const rand = createMulberry32(seed);
  const rootToolCalls = new Map<string, { title?: string; description?: string }>();
  const rootOutcomes = new Map<string, { status: ProviderSubagentStatus }>();
  const nodes: Array<{
    input: ClaudeReplaySubagentInput;
    toolId: string;
    depth: number;
    toolCalls: Map<string, { title?: string; description?: string }>;
    outcomes: Map<string, { status: ProviderSubagentStatus }>;
  }> = [];

  const rootChildrenCount = Math.max(1, Math.floor(linkedCount * 0.15));
  const eligibleParents: number[] = [];
  for (let i = 0; i < linkedCount; i++) {
    const toolId = `toolu_tree_${i}`;
    const agentId = `agent_tree_${i}`;
    const toolCalls = new Map<string, { title?: string; description?: string }>();
    const outcomes = new Map<string, { status: ProviderSubagentStatus }>();

    let depth = 1;
    if (i < rootChildrenCount || eligibleParents.length === 0) {
      rootToolCalls.set(toolId, { title: "general-purpose", description: `Root child ${i}` });
      rootOutcomes.set(toolId, { status: "completed" });
    } else {
      const parentIdx = eligibleParents[Math.floor(rand() * eligibleParents.length)]!;
      const parentNode = nodes[parentIdx]!;
      depth = parentNode.depth + 1;
      parentNode.toolCalls.set(toolId, { title: "Explore", description: `Node ${i}` });
      parentNode.outcomes.set(toolId, { status: "completed" });
    }

    if (depth < maxDepth) eligibleParents.push(i);

    nodes.push({
      toolId,
      depth,
      toolCalls,
      outcomes,
      input: {
        agentId,
        meta: { toolUseId: toolId, spawnDepth: depth },
        entries: [],
        parentFacts: {
          toolCalls,
          linksByAgentId: new Map(),
          outcomesByToolCallId: outcomes,
        },
      },
    });
  }

  const subagents: ClaudeReplaySubagentInput[] = nodes.map((n) => n.input);
  for (let i = 0; i < ambientCount; i++) {
    subagents.push({
      agentId: `ambient_tree_${i}`,
      meta: { toolUseId: `toolu_ambient_tree_${i}`, spawnDepth: (i % maxDepth) + 1 },
      entries: [],
    });
  }

  return {
    subagents: shuffleInPlace(subagents, seed + 1),
    parent: {
      toolCalls: rootToolCalls,
      linksByAgentId: new Map(),
      outcomesByToolCallId: rootOutcomes,
    },
  };
}

async function measureMedianMs(runs: number, fn: () => Promise<unknown>): Promise<number> {
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

interface Scenario {
  name: string;
  runs: number;
  build: () => Fixture;
}

const scenarios: Scenario[] = [
  {
    name: "1k wide fanout (800 linked + 200 ambient)",
    runs: 5,
    build: () => buildWideFanoutFixture(800, 200, 101),
  },
  {
    name: "5k wide fanout (4,000 linked + 1,000 ambient)",
    runs: 3,
    build: () => buildWideFanoutFixture(4_000, 1_000, 102),
  },
  {
    name: "10k wide fanout (8,000 linked + 2,000 ambient)",
    runs: 2,
    build: () => buildWideFanoutFixture(8_000, 2_000, 103),
  },
  {
    name: "1k deep chains (5 branches x 180 depth + 100 ambient)",
    runs: 2,
    build: () => buildDeepChainFixture(5, 180, 100, 201),
  },
  {
    name: "5k mixed tree (4,000 linked depth 1-4 + 1,000 ambient)",
    runs: 1,
    build: () => buildMixedTreeFixture(4_000, 1_000, 4, 301),
  },
  {
    name: "10k mixed tree (8,000 linked depth 1-2 + 2,000 ambient)",
    runs: 1,
    build: () => buildMixedTreeFixture(8_000, 2_000, 2, 302),
  },
];

const noopConvertEntry = (): AgentTimelineItem[] => [];

console.log("Server Claude subagent replay benchmark (baseline vs optimized)\n");

for (const scenario of scenarios) {
  const fixture = scenario.build();

  // Warmup + strict equivalence assertion before timing.
  const baselineResult = await baselineObserveReplaySubagents({
    subagents: fixture.subagents,
    parent: fixture.parent,
    convertEntry: noopConvertEntry,
  });
  const optimizedResult = await observeReplaySubagents({
    subagents: fixture.subagents,
    parent: fixture.parent,
    convertEntry: noopConvertEntry,
  });
  assert.deepEqual(
    optimizedResult,
    baselineResult,
    `Equivalence mismatch for scenario: ${scenario.name}`,
  );

  const baselineMs = await measureMedianMs(scenario.runs, () =>
    baselineObserveReplaySubagents({
      subagents: fixture.subagents,
      parent: fixture.parent,
      convertEntry: noopConvertEntry,
    }),
  );
  const optimizedMs = await measureMedianMs(scenario.runs, () =>
    observeReplaySubagents({
      subagents: fixture.subagents,
      parent: fixture.parent,
      convertEntry: noopConvertEntry,
    }),
  );
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);

  console.log(
    `${scenario.name}: baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
  );
}
