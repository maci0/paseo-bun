import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import type { JsonValue } from "../paseo/packages/protocol/src/agent-types.ts";
import { controlsFromFeatures } from "../paseo/packages/protocol/src/option-controls.ts";
import { z } from "../paseo/node_modules/zod/index.js";
import { AgentOwnerSchema } from "../paseo/packages/server/src/server/agent/agent-owner.ts";
import {
  parseStoredAgentRecord,
  type StoredAgentRecord,
} from "../paseo/packages/server/src/server/agent/agent-storage.ts";
import { foldFeatureValues } from "../paseo/packages/server/src/server/agent/option-controls.ts";
import {
  AgentFeatureSchema,
  AgentMetricSchema,
  AgentOptionControlSchema,
  AgentStatusSchema,
} from "../paseo/packages/server/src/server/messages.ts";
import {
  parsePersistedWorkspaceRecord,
  type PersistedWorkspaceRecord,
} from "../paseo/packages/server/src/server/workspace-registry.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization Zod baseline schemas
// ---------------------------------------------------------------------------

const BASELINE_SERIALIZABLE_CONFIG_SCHEMA = z
  .object({
    modeId: z.string().nullable().optional(),
    model: z.string().nullable().optional(),
    thinkingOptionId: z.string().nullable().optional(),
    featureValues: z.record(z.string(), z.unknown()).nullable().optional(),
    providerOptions: z.record(z.string(), z.unknown()).nullable().optional(),
    toolPolicy: z
      .object({
        preapproved: z.array(
          z.discriminatedUnion("kind", [
            z.object({ kind: z.literal("mcp"), server: z.string(), tool: z.string() }).strict(),
            z.object({ kind: z.literal("tool"), name: z.string() }).strict(),
          ]),
        ),
        unmatched: z.enum(["ask", "deny"]).optional(),
        denyMessage: z.string().optional(),
      })
      .strict()
      .nullable()
      .optional(),
    systemPrompt: z.string().nullable().optional(),
    mcpServers: z.record(z.string(), z.any()).nullable().optional(),
  })
  .nullable()
  .optional();

const BASELINE_PERSISTENCE_HANDLE_OBJECT_SCHEMA = z.object({
  provider: z.string(),
  sessionId: z.string(),
  nativeHandle: z.any().optional(),
  metadata: z.record(z.string(), z.any()).optional(),
});

const BASELINE_RAW_STORED_AGENT_SCHEMA = z.object({
  id: z.string(),
  provider: z.string(),
  cwd: z.string(),
  workspaceId: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  lastActivityAt: z.string().optional(),
  lastUserMessageAt: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  labels: z.record(z.string(), z.string()).default({}),
  metadata: z.record(z.string(), z.custom<JsonValue>()).default({}),
  lastStatus: AgentStatusSchema.default("closed"),
  resumeOnStartup: z.boolean().optional(),
  lastModeId: z.string().nullable().optional(),
  config: BASELINE_SERIALIZABLE_CONFIG_SCHEMA,
  launchEnv: z.record(z.string(), z.string()).optional(),
  runtimeInfo: z
    .object({
      provider: z.string(),
      sessionId: z.string().nullable(),
      model: z.string().nullable().optional(),
      thinkingOptionId: z.string().nullable().optional(),
      modeId: z.string().nullable().optional(),
      extra: z.record(z.string(), z.unknown()).optional(),
    })
    .optional(),
  controls: z.array(AgentOptionControlSchema).optional(),
  features: z.array(AgentFeatureSchema).optional(),
  persistence: BASELINE_PERSISTENCE_HANDLE_OBJECT_SCHEMA.nullable().optional(),
  previousSessions: z.array(BASELINE_PERSISTENCE_HANDLE_OBJECT_SCHEMA).optional(),
  sessionMetrics: z.array(AgentMetricSchema).optional(),
  lastError: z.string().nullable().optional(),
  requiresAttention: z.boolean().optional(),
  attentionReason: z.enum(["finished", "error", "permission"]).nullable().optional(),
  attentionTimestamp: z.string().nullable().optional(),
  internal: z.boolean().optional(),
  background: z.boolean().optional(),
  archivedAt: z.string().nullable().optional(),
  owner: AgentOwnerSchema.optional(),
});

type BaselineRawStoredAgentRecord = z.infer<typeof BASELINE_RAW_STORED_AGENT_SCHEMA>;

function baselineFoldDaemonOwnedToolPolicy(
  record: BaselineRawStoredAgentRecord,
): BaselineRawStoredAgentRecord["config"] {
  const { config, owner } = record;
  if (owner?.kind !== "daemon" || config?.toolPolicy?.unmatched) return config;
  return {
    ...config,
    toolPolicy: { preapproved: [], ...config?.toolPolicy, unmatched: "deny" },
  };
}

const BASELINE_STORED_AGENT_SCHEMA = BASELINE_RAW_STORED_AGENT_SCHEMA.transform(
  (record): StoredAgentRecord => {
    const { features, config: _config, controls, ...rest } = record;
    const config = baselineFoldDaemonOwnedToolPolicy(record);
    return {
      ...rest,
      ...(config ? { config: foldFeatureValues(config) } : { config }),
      ...((controls ?? features) ? { controls: controls ?? controlsFromFeatures(features) } : {}),
    };
  },
);

const BASELINE_UNTRUSTED_WORKSPACE_SOURCE_SCHEMA = z.object({
  kind: z.literal("change_request"),
  forge: z.string(),
  number: z.number().int().positive(),
  headRepository: z.string(),
});

const BASELINE_PERSISTED_WORKSPACE_SCHEMA = z.object({
  parentWorkspaceId: z.string().optional(),
  workspaceId: z.string(),
  projectId: z.string(),
  cwd: z.string(),
  kind: z.enum(["local_checkout", "worktree", "directory"]),
  displayName: z.string(),
  title: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  branch: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  head: z.string().optional(),
  worktreeRoot: z.string().nullable().default(null),
  baseBranch: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  isPaseoOwnedWorktree: z.boolean().default(false),
  mainRepoRoot: z.string().nullable().default(null),
  worktreeManagerPluginId: z.string().min(1).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
  autoArchivedChangeRequestUrl: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  pinnedAt: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  labels: z.array(z.string()).optional(),
  metadata: z.record(z.string(), z.custom<JsonValue>()).default({}),
  untrustedSource: BASELINE_UNTRUSTED_WORKSPACE_SOURCE_SCHEMA.optional(),
  background: z.boolean().optional().default(false),
});

function baselineParseStoredAgentRecord(value: unknown): StoredAgentRecord {
  return BASELINE_STORED_AGENT_SCHEMA.parse(value);
}

function baselineParseWorkspaceRecord(value: unknown): PersistedWorkspaceRecord {
  return BASELINE_PERSISTED_WORKSPACE_SCHEMA.parse(value);
}

// ---------------------------------------------------------------------------
// Deterministic dataset generation (5,000 agents + 2,000 workspaces)
// ---------------------------------------------------------------------------

const PROVIDERS = ["claude", "codex", "opencode", "pi"] as const;
const STATUSES = ["initializing", "idle", "running", "error", "closed"] as const;
const WORKSPACE_KINDS = ["local_checkout", "worktree", "directory"] as const;

function buildAgentRawRecords(count: number): unknown[] {
  const records: unknown[] = [];
  for (let i = 0; i < count; i++) {
    const provider = PROVIDERS[i % PROVIDERS.length]!;
    const status = STATUSES[i % STATUSES.length]!;
    const ts = new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString();
    const variant = i % 5;

    if (variant === 0) {
      // Full modern record with config, runtimeInfo, controls, persistence, previousSessions, metrics
      records.push({
        id: `agent-${String(i).padStart(5, "0")}`,
        provider,
        cwd: `/home/dev/projects/repo-${i % 40}/wt-${i % 10}`,
        workspaceId: `ws-${String(i % 2000).padStart(4, "0")}`,
        createdAt: ts,
        updatedAt: ts,
        lastActivityAt: ts,
        lastUserMessageAt: ts,
        title: `Investigate latency spike #${i}`,
        labels: { env: "prod", team: `team-${i % 8}` },
        metadata: { source: "cli", priority: i % 3, nested: { ok: true } },
        lastStatus: status,
        resumeOnStartup: i % 10 === 0,
        lastModeId: "default",
        config: {
          modeId: "default",
          model: "claude-sonnet-4-6",
          thinkingOptionId: "high",
          providerOptions: { service_tier: "fast", reasoning: true },
          toolPolicy: {
            preapproved: [
              { kind: "tool", name: "read_file" },
              { kind: "mcp", server: "github", tool: "list_prs" },
            ],
            unmatched: "ask",
          },
          systemPrompt: null,
          mcpServers: { github: { type: "http", url: "https://mcp.example.com" } },
        },
        launchEnv: { NODE_ENV: "development" },
        runtimeInfo: {
          provider,
          sessionId: `sess-${i}`,
          model: "claude-sonnet-4-6",
          thinkingOptionId: "high",
          modeId: "default",
          extra: { pid: 10000 + i },
        },
        controls: [
          { type: "toggle", key: "fast", label: "Fast mode", defaultValue: false },
          {
            type: "select",
            key: "effort",
            label: "Effort",
            desktopTrigger: "label",
            defaultValue: "high",
            choices: [
              { value: "low", label: "Low" },
              { value: "high", label: "High", description: "Deep reasoning" },
            ],
          },
        ],
        persistence: {
          provider,
          sessionId: `sess-${i}`,
          nativeHandle: `native-${i}`,
          metadata: { resumed: false },
        },
        previousSessions: [{ provider, sessionId: `prev-sess-${i}`, metadata: { archived: true } }],
        sessionMetrics: [
          { label: "Tokens", value: "12.4k", tone: "default" },
          { label: "Cost", value: "$0.14", tone: "ok" },
        ],
        lastError: null,
        requiresAttention: false,
        attentionReason: null,
        attentionTimestamp: null,
        internal: false,
        background: false,
        archivedAt: i % 3 === 0 ? ts : null,
      });
    } else if (variant === 1) {
      // Minimal record exercising defaults (labels, metadata, lastStatus) + unknown stripped key
      records.push({
        id: `agent-${String(i).padStart(5, "0")}`,
        provider,
        cwd: `/home/dev/projects/repo-${i % 40}`,
        createdAt: ts,
        updatedAt: ts,
        title: null,
        archivedAt: ts,
        legacyExtraIgnored: { shouldBeStripped: true },
      });
    } else if (variant === 2) {
      // Legacy record with featureValues + features folded into providerOptions + controls
      records.push({
        id: `agent-${String(i).padStart(5, "0")}`,
        provider,
        cwd: `/home/dev/projects/repo-${i % 40}`,
        workspaceId: `ws-${String(i % 2000).padStart(4, "0")}`,
        createdAt: ts,
        updatedAt: ts,
        labels: {},
        metadata: {},
        lastStatus: "idle",
        config: {
          model: "gpt-5",
          featureValues: { fast_mode: true, verbose: false },
          providerOptions: { verbose: true },
        },
        features: [
          { type: "toggle", id: "fast_mode", label: "Fast", value: true },
          {
            type: "select",
            id: "mode",
            label: "Mode",
            value: "auto",
            options: [
              { id: "auto", label: "Auto", isDefault: true },
              { id: "manual", label: "Manual" },
            ],
          },
        ],
        persistence: null,
        archivedAt: null,
      });
    } else if (variant === 3) {
      // Daemon-owned record exercising foldDaemonOwnedToolPolicy
      records.push({
        id: `agent-${String(i).padStart(5, "0")}`,
        provider,
        cwd: `/home/dev/projects/repo-${i % 40}`,
        createdAt: ts,
        updatedAt: ts,
        labels: { role: "schedule" },
        metadata: {},
        lastStatus: "closed",
        config: {
          model: "claude-sonnet-4-6",
          toolPolicy: { preapproved: [{ kind: "tool", name: "bash" }] },
        },
        owner: { kind: "daemon", daemonId: "daemon-1", executionId: `exec-${i}` },
        background: true,
        archivedAt: null,
      });
    } else {
      // Compact archived record (typical archive scan row)
      records.push({
        id: `agent-${String(i).padStart(5, "0")}`,
        provider,
        cwd: `/home/dev/projects/repo-${i % 40}`,
        workspaceId: `ws-${String(i % 2000).padStart(4, "0")}`,
        createdAt: ts,
        updatedAt: ts,
        lastUserMessageAt: ts,
        title: `Fix bug #${i}`,
        labels: {},
        metadata: {},
        lastStatus: "closed",
        config: { model: "claude-sonnet-4-6", modeId: "default" },
        persistence: { provider, sessionId: `sess-${i}` },
        archivedAt: ts,
      });
    }
  }
  return records;
}

function buildWorkspaceRawRecords(count: number): unknown[] {
  const records: unknown[] = [];
  for (let i = 0; i < count; i++) {
    const kind = WORKSPACE_KINDS[i % WORKSPACE_KINDS.length]!;
    const ts = new Date(Date.UTC(2026, 0, 1) + i * 120_000).toISOString();
    const variant = i % 4;

    if (variant === 0) {
      records.push({
        parentWorkspaceId: `ws-parent-${i % 50}`,
        workspaceId: `ws-${String(i).padStart(4, "0")}`,
        projectId: `proj-${String(i % 40).padStart(3, "0")}`,
        cwd: `/home/dev/projects/repo-${i % 40}/wt-${i}`,
        kind,
        displayName: `feature/task-${i}`,
        title: `Task ${i}`,
        branch: `feature/task-${i}`,
        head: "deadbeef1234567890",
        worktreeRoot: `/home/dev/projects/repo-${i % 40}/wt-${i}`,
        baseBranch: "refs/remotes/origin/main",
        isPaseoOwnedWorktree: true,
        mainRepoRoot: `/home/dev/projects/repo-${i % 40}`,
        worktreeManagerPluginId: "git-worktree",
        createdAt: ts,
        updatedAt: ts,
        archivedAt: null,
        autoArchivedChangeRequestUrl: null,
        pinnedAt: i % 10 === 0 ? ts : null,
        labels: ["backend", "urgent"],
        metadata: { pluginKey: "value", count: i },
        untrustedSource: {
          kind: "change_request",
          forge: "github",
          number: i + 1,
          headRepository: "contrib/repo",
        },
        background: false,
      });
    } else if (variant === 1) {
      // Legacy record missing optional nullable fields & defaults + unknown stripped field
      records.push({
        workspaceId: `ws-${String(i).padStart(4, "0")}`,
        projectId: `proj-${String(i % 40).padStart(3, "0")}`,
        cwd: `/home/dev/projects/repo-${i % 40}`,
        kind,
        displayName: "main",
        createdAt: ts,
        updatedAt: ts,
        archivedAt: null,
        unknownLegacyField: 123,
      });
    } else if (variant === 2) {
      // Archived workspace with autoArchivedChangeRequestUrl
      records.push({
        workspaceId: `ws-${String(i).padStart(4, "0")}`,
        projectId: `proj-${String(i % 40).padStart(3, "0")}`,
        cwd: `/home/dev/projects/repo-${i % 40}/wt-${i}`,
        kind: "worktree",
        displayName: `fix/issue-${i}`,
        title: null,
        branch: `fix/issue-${i}`,
        worktreeRoot: `/home/dev/projects/repo-${i % 40}/wt-${i}`,
        baseBranch: "main",
        isPaseoOwnedWorktree: true,
        mainRepoRoot: `/home/dev/projects/repo-${i % 40}`,
        createdAt: ts,
        updatedAt: ts,
        archivedAt: ts,
        autoArchivedChangeRequestUrl: `https://github.com/org/repo/pull/${i + 1}`,
        pinnedAt: null,
        metadata: {},
        background: false,
      });
    } else {
      // Active local checkout
      records.push({
        workspaceId: `ws-${String(i).padStart(4, "0")}`,
        projectId: `proj-${String(i % 40).padStart(3, "0")}`,
        cwd: `/home/dev/projects/repo-${i % 40}`,
        kind: "local_checkout",
        displayName: "main",
        title: null,
        branch: null,
        worktreeRoot: `/home/dev/projects/repo-${i % 40}`,
        baseBranch: null,
        isPaseoOwnedWorktree: false,
        mainRepoRoot: `/home/dev/projects/repo-${i % 40}`,
        createdAt: ts,
        updatedAt: ts,
        archivedAt: null,
        autoArchivedChangeRequestUrl: null,
        pinnedAt: null,
        metadata: {},
        background: i % 8 === 0,
      });
    }
  }
  return records;
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function benchSync<T>(fn: () => T, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i++) fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  return median(samples);
}

const agentRawObjects = buildAgentRawRecords(5_000);
const agentJsonRows = agentRawObjects.map((r) => JSON.stringify(r));
const workspaceRawObjects = buildWorkspaceRawRecords(2_000);
const workspaceJsonRows = workspaceRawObjects.map((r) => JSON.stringify(r));

interface Scenario {
  name: string;
  baseline: () => unknown;
  optimized: () => unknown;
  warmup: number;
  runs: number;
}

const scenarios: Scenario[] = [
  {
    name: "5k agents (JSON.parse + validate)",
    baseline: () => agentJsonRows.map((row) => baselineParseStoredAgentRecord(JSON.parse(row))),
    optimized: () => agentJsonRows.map((row) => parseStoredAgentRecord(JSON.parse(row))),
    warmup: 2,
    runs: 7,
  },
  {
    name: "5k agents (validate only)",
    baseline: () => agentRawObjects.map((obj) => baselineParseStoredAgentRecord(obj)),
    optimized: () => agentRawObjects.map((obj) => parseStoredAgentRecord(obj)),
    warmup: 2,
    runs: 7,
  },
  {
    name: "2k workspaces (JSON.parse + validate)",
    baseline: () => workspaceJsonRows.map((row) => baselineParseWorkspaceRecord(JSON.parse(row))),
    optimized: () => workspaceJsonRows.map((row) => parsePersistedWorkspaceRecord(JSON.parse(row))),
    warmup: 3,
    runs: 9,
  },
  {
    name: "2k workspaces (validate only)",
    baseline: () => workspaceRawObjects.map((obj) => baselineParseWorkspaceRecord(obj)),
    optimized: () => workspaceRawObjects.map((obj) => parsePersistedWorkspaceRecord(obj)),
    warmup: 3,
    runs: 9,
  },
  {
    name: "5k agents + 2k workspaces (parse+val)",
    baseline: () => ({
      agents: agentJsonRows.map((row) => baselineParseStoredAgentRecord(JSON.parse(row))),
      workspaces: workspaceJsonRows.map((row) => baselineParseWorkspaceRecord(JSON.parse(row))),
    }),
    optimized: () => ({
      agents: agentJsonRows.map((row) => parseStoredAgentRecord(JSON.parse(row))),
      workspaces: workspaceJsonRows.map((row) => parsePersistedWorkspaceRecord(JSON.parse(row))),
    }),
    warmup: 2,
    runs: 7,
  },
  {
    name: "5k agents + 2k workspaces (val only)",
    baseline: () => ({
      agents: agentRawObjects.map((obj) => baselineParseStoredAgentRecord(obj)),
      workspaces: workspaceRawObjects.map((obj) => baselineParseWorkspaceRecord(obj)),
    }),
    optimized: () => ({
      agents: agentRawObjects.map((obj) => parseStoredAgentRecord(obj)),
      workspaces: workspaceRawObjects.map((obj) => parsePersistedWorkspaceRecord(obj)),
    }),
    warmup: 2,
    runs: 7,
  },
];

console.log("Server SQLite Record Parse Benchmark (median ms)");
console.log("=".repeat(84));

for (const scenario of scenarios) {
  const baselineOut = scenario.baseline();
  const optimizedOut = scenario.optimized();
  assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

  const baseMs = benchSync(scenario.baseline, scenario.warmup, scenario.runs);
  const optMs = benchSync(scenario.optimized, scenario.warmup, scenario.runs);
  const speedup = baseMs / optMs;

  console.log(
    `${scenario.name.padEnd(40)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
  );
}
