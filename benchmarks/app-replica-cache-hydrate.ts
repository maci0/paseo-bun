import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import type { PluginTimelineData } from "../paseo/packages/plugin/src/index.ts";
import type { JsonValue } from "../paseo/packages/protocol/src/agent-types.ts";
import {
  AgentBackgroundWorkSummarySchema,
  AgentMetricSchema,
  AgentStatusSchema,
  AgentTimelineItemPayloadSchema,
  ForgeWebSchema,
  WorkspaceGitHubRuntimePayloadSchema,
} from "../paseo/packages/protocol/src/messages.ts";
import { AgentProviderSchema } from "../paseo/packages/protocol/src/provider-manifest.ts";
import { z } from "../paseo/node_modules/zod/index.js";
import {
  DIRECTORY_CHECKPOINT_VERSION,
  INVALID_STORED_PAYLOAD,
  validateStoredAgent,
  validateStoredDirectoryCheckpoint,
  validateStoredProject,
  validateStoredTimeline,
  validateStoredWorkspace,
  type StoredPayloadValidator,
} from "../paseo/packages/app/src/runtime/replica-cache/stored-payload-validators.ts";

// Baseline Zod schemas (pre-optimization replica-cache/index.ts)
const IsoDateSchema = z.iso.datetime();
const TimelinePositionSchema = z.strictObject({
  epoch: z.string(),
  seq: z.number().int().nonnegative(),
  anchorSeq: z.number().int().nonnegative().optional(),
});

const PluginTimelineDataSchema: z.ZodType<PluginTimelineData> = z.lazy(() =>
  z.union([
    z.null(),
    z.boolean(),
    z.number(),
    z.string(),
    z.array(PluginTimelineDataSchema),
    z.record(z.string(), PluginTimelineDataSchema),
  ]),
);

const TimelineItemBaseShape = {
  id: z.string(),
  timelineCursor: TimelinePositionSchema.optional(),
  turnId: z.string().optional(),
  timestamp: IsoDateSchema,
};

const TodoEntrySchema = z.strictObject({
  text: z.string(),
  completed: z.boolean(),
  id: z.string().optional(),
  status: z.enum(["pending", "in_progress", "completed"]).optional(),
  activeForm: z.string().optional(),
});

const TaskActivitySchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("created"), count: z.number().int().nonnegative() }),
  z.strictObject({
    type: z.enum(["added", "started", "completed"]),
    task: z.string(),
  }),
]);

const StoredTimelineItemSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...TimelineItemBaseShape,
    kind: z.literal("user_message"),
    clientMessageId: z.string().optional(),
    messageId: z.string().optional(),
    text: z.string(),
  }),
  z.strictObject({
    ...TimelineItemBaseShape,
    kind: z.literal("assistant_message"),
    messageId: z.string().optional(),
    turnMetrics: z.array(AgentMetricSchema).optional(),
    text: z.string(),
  }),
  z.strictObject({
    ...TimelineItemBaseShape,
    kind: z.literal("thought"),
    text: z.string(),
    status: z.enum(["loading", "ready"]),
  }),
  z.strictObject({
    ...TimelineItemBaseShape,
    kind: z.literal("todo_list"),
    provider: AgentProviderSchema,
    items: z.array(TodoEntrySchema),
    activity: TaskActivitySchema,
  }),
  z.strictObject({
    ...TimelineItemBaseShape,
    kind: z.literal("notification"),
    sourceType: z.enum(["error", "notification"]),
    level: z.enum(["info", "warning", "error"]),
    message: z.string(),
  }),
  z.strictObject({
    ...TimelineItemBaseShape,
    kind: z.literal("compaction"),
    status: z.enum(["loading", "completed"]),
    trigger: z.enum(["auto", "manual"]).optional(),
    preTokens: z.number().nonnegative().optional(),
  }),
  z.strictObject({
    ...TimelineItemBaseShape,
    kind: z.literal("provider_switch"),
    fromProvider: AgentProviderSchema,
    toProvider: AgentProviderSchema,
    fromModel: z.string().nullable().optional(),
    toModel: z.string().nullable().optional(),
    fromSessionId: z.string().nullable().optional(),
    toSessionId: z.string().nullable().optional(),
    context: z.strictObject({
      includedItems: z.number().int().nonnegative(),
      truncated: z.boolean(),
      charCount: z.number().int().nonnegative(),
      budgetChars: z.number().int().positive(),
      omittedReasons: z.array(z.string()).optional(),
    }),
  }),
  z.strictObject({
    ...TimelineItemBaseShape,
    kind: z.literal("tool_call"),
    provider: AgentProviderSchema,
    turnMetrics: z.array(AgentMetricSchema).optional(),
    item: AgentTimelineItemPayloadSchema.refine((item) => item.type === "tool_call"),
  }),
  z.strictObject({
    ...TimelineItemBaseShape,
    kind: z.literal("plugin"),
    pluginId: z.string(),
    pluginItemId: z.string(),
    itemKind: z.string(),
    version: z.number().int().positive(),
    data: PluginTimelineDataSchema,
  }),
]);

const StoredTimelineSchema = z.strictObject({
  agentId: z.string(),
  items: z.array(StoredTimelineItemSchema),
  range: z
    .strictObject({
      epoch: z.string(),
      startSeq: z.number().int().nonnegative(),
      endSeq: z.number().int().nonnegative(),
      activeSegmentStartSeq: z.number().int().nonnegative().optional(),
    })
    .nullable(),
  hasOlder: z.boolean(),
  unsettledTurn: z
    .strictObject({ turnId: z.string().nullable(), startedAt: IsoDateSchema.nullable() })
    .optional(),
});

const AgentCapabilitiesSchema = z.strictObject({
  supportsStreaming: z.boolean(),
  supportsSessionPersistence: z.boolean(),
  supportsSessionListing: z.boolean().optional(),
  supportsDynamicModes: z.boolean(),
  supportsMcpServers: z.boolean(),
  supportsReasoningStream: z.boolean(),
  supportsToolInvocations: z.boolean(),
  supportsRewindConversation: z.boolean().optional(),
  supportsRewindFiles: z.boolean().optional(),
  supportsRewindBoth: z.boolean().optional(),
});

const StoredProjectCheckoutSchema = z.union([
  z.strictObject({
    cwd: z.string(),
    isGit: z.literal(false),
    currentBranch: z.null(),
    remoteUrl: z.null(),
    worktreeRoot: z.null(),
    isPaseoOwnedWorktree: z.literal(false),
    mainRepoRoot: z.null(),
  }),
  z.strictObject({
    cwd: z.string(),
    isGit: z.literal(true),
    currentBranch: z.string().nullable(),
    remoteUrl: z.string().nullable(),
    worktreeRoot: z.string(),
    isPaseoOwnedWorktree: z.literal(false),
    mainRepoRoot: z.string().nullable(),
  }),
  z.strictObject({
    cwd: z.string(),
    isGit: z.literal(true),
    currentBranch: z.string().nullable(),
    remoteUrl: z.string().nullable(),
    worktreeRoot: z.string(),
    isPaseoOwnedWorktree: z.literal(true),
    mainRepoRoot: z.string(),
  }),
]);

const StoredProjectPlacementSchema = z.strictObject({
  projectKey: z.string(),
  projectName: z.string(),
  workspaceName: z.string().nullable().optional(),
  checkout: StoredProjectCheckoutSchema,
});

const StoredAgentSnapshotSchema = z.strictObject({
  id: z.string(),
  provider: AgentProviderSchema,
  cwd: z.string(),
  workspaceId: z.string().optional(),
  model: z.string().nullable(),
  thinkingOptionId: z.string().nullable().optional(),
  createdAt: IsoDateSchema,
  updatedAt: IsoDateSchema,
  lastUserMessageAt: IsoDateSchema.nullable(),
  status: AgentStatusSchema,
  backgroundWork: AgentBackgroundWorkSummarySchema.optional(),
  waitingOn: z.number().int().nonnegative().optional(),
  activeTurn: z
    .strictObject({
      turnId: z.string(),
      startedAt: IsoDateSchema.nullable(),
    })
    .nullable()
    .optional(),
  capabilities: AgentCapabilitiesSchema,
  currentModeId: z.string().nullable(),
  availableModes: z.array(z.never()).max(0),
  pendingPermissions: z.array(z.never()).max(0),
  persistence: z.null(),
  lastError: z.string().optional(),
  title: z.string().nullable(),
  labels: z.record(z.string(), z.string()),
  metadata: z.record(z.string(), z.unknown() as z.ZodType<JsonValue>),
  background: z.boolean().optional(),
  requiresAttention: z.boolean().optional(),
  attentionReason: z.enum(["finished", "error", "permission"]).nullable().optional(),
  attentionTimestamp: IsoDateSchema.nullable().optional(),
  archivedAt: IsoDateSchema.nullable().optional(),
});

const StoredAgentSchema = z.strictObject({
  snapshot: StoredAgentSnapshotSchema,
  turn: z
    .discriminatedUnion("phase", [
      z.strictObject({ phase: z.literal("idle") }),
      z.strictObject({
        phase: z.literal("open"),
        turnId: z.string().nullable(),
        startedAt: IsoDateSchema.nullable(),
      }),
    ])
    .optional(),
  projectPlacement: StoredProjectPlacementSchema.nullable(),
  lastActivityAt: IsoDateSchema,
});

const WorkspaceScriptSchema = z.strictObject({
  scriptName: z.string(),
  type: z.enum(["script", "service"]),
  hostname: z.string(),
  port: z.number().int().positive().nullable(),
  localProxyUrl: z.string().nullable().optional(),
  publicProxyUrl: z.string().nullable().optional(),
  proxyUrl: z.string().nullable(),
  lifecycle: z.enum(["running", "stopped"]),
  health: z.enum(["healthy", "unhealthy"]).nullable(),
  exitCode: z.number().nullable(),
  terminalId: z.string().nullable(),
});

const WorkspaceGitRuntimeSchema = z
  .strictObject({
    currentBranch: z.string().nullable().optional(),
    remoteUrl: z.string().nullable().optional(),
    isPaseoOwnedWorktree: z.boolean().optional(),
    isDirty: z.boolean().nullable().optional(),
    aheadBehind: z.strictObject({ ahead: z.number(), behind: z.number() }).nullable().optional(),
    aheadOfOrigin: z.number().nullable().optional(),
    behindOfOrigin: z.number().nullable().optional(),
  })
  .nullable()
  .optional();

const StoredWorkspaceSchema = z.strictObject({
  parentWorkspaceId: z.string().optional(),
  createdAt: IsoDateSchema.nullable(),
  lastUserMessageAt: IsoDateSchema.nullable(),
  id: z.string(),
  projectId: z.string(),
  projectDisplayName: z.string(),
  projectCustomName: z.string().nullable(),
  projectCustomIconRevision: z.string().nullable(),
  projectRootPath: z.string(),
  workspaceDirectory: z.string(),
  worktreeSlug: z.string().optional(),
  projectKind: z.enum(["git", "non_git", "directory"]),
  workspaceKind: z.enum(["directory", "local_checkout", "checkout", "worktree"]),
  background: z.boolean(),
  name: z.string(),
  title: z.string().nullable(),
  pinnedAt: z.string().nullable(),
  labels: z.array(z.string()).optional(),
  metadata: z.record(z.string(), z.unknown() as z.ZodType<JsonValue>),
  status: z.enum(["needs_input", "failed", "running", "waiting", "attention", "done"]),
  statusEnteredAt: IsoDateSchema.nullable(),
  waitingOn: z.number().int().nonnegative().nullable(),
  heartbeatCount: z.number().int().nonnegative().nullable(),
  activityAt: z.null(),
  archivingAt: z.string().nullable(),
  diffStat: z.strictObject({ additions: z.number(), deletions: z.number() }).nullable(),
  scripts: z.array(WorkspaceScriptSchema),
  gitRuntime: WorkspaceGitRuntimeSchema,
  githubRuntime: WorkspaceGitHubRuntimePayloadSchema,
  forge: z.string().optional(),
  forgeWeb: ForgeWebSchema.optional(),
});

const StoredProjectSchema = z.strictObject({
  projectId: z.string(),
  projectKey: z.string().optional(),
  projectDisplayName: z.string(),
  projectCustomName: z.string().nullable(),
  projectCustomIconRevision: z.string().nullable(),
  projectIconRevision: z.string().optional(),
  projectRootPath: z.string(),
  projectKind: z.enum(["git", "non_git", "directory"]),
});

const StoredDirectoryCheckpointSchema = z.strictObject({
  version: z.literal(DIRECTORY_CHECKPOINT_VERSION),
  cursors: z.strictObject({
    projects: z
      .strictObject({ generation: z.string(), afterSeq: z.number().int().nonnegative() })
      .optional(),
    workspaces: z
      .strictObject({ generation: z.string(), afterSeq: z.number().int().nonnegative() })
      .optional(),
    agents: z
      .strictObject({ generation: z.string(), afterSeq: z.number().int().nonnegative() })
      .optional(),
  }),
});

function parseBaseline<T>(schema: z.ZodType<T>, payload: string): T {
  const parsed = schema.safeParse(JSON.parse(payload));
  if (!parsed.success) throw new Error("Invalid replica row payload");
  return parsed.data;
}

function parseOptimized<T>(validate: StoredPayloadValidator<T>, payload: string): T {
  const parsed = validate(JSON.parse(payload));
  if (parsed === INVALID_STORED_PAYLOAD) throw new Error("Invalid replica row payload");
  return parsed;
}

const TS = "2026-04-12T08:15:30.123Z";

function buildAgentPayload(i: number): string {
  return JSON.stringify({
    snapshot: {
      id: `agent-${i}`,
      provider: i % 2 === 0 ? "claude" : "codex",
      cwd: `/repo/worktrees/wt-${i % 100}`,
      workspaceId: `ws-${i % 100}`,
      model: i % 2 === 0 ? "claude-opus-4-6" : "gpt-5.4",
      thinkingOptionId: "high",
      createdAt: TS,
      updatedAt: TS,
      lastUserMessageAt: TS,
      status: i % 5 === 0 ? "running" : "idle",
      backgroundWork: { count: i % 3, runningCount: i % 2, heartbeatCount: 0 },
      waitingOn: 0,
      activeTurn: i % 5 === 0 ? { turnId: `turn-${i}`, startedAt: TS } : null,
      capabilities: {
        supportsStreaming: true,
        supportsSessionPersistence: true,
        supportsSessionListing: true,
        supportsDynamicModes: true,
        supportsMcpServers: true,
        supportsReasoningStream: true,
        supportsToolInvocations: true,
        supportsRewindConversation: true,
        supportsRewindFiles: true,
        supportsRewindBoth: true,
      },
      currentModeId: "default",
      availableModes: [],
      pendingPermissions: [],
      persistence: null,
      title: `Agent task #${i}`,
      labels: { env: "dev", team: "core" },
      metadata: { source: "daemon", index: i },
      background: false,
      requiresAttention: i % 7 === 0,
      attentionReason: i % 7 === 0 ? "finished" : null,
      attentionTimestamp: i % 7 === 0 ? TS : null,
      archivedAt: null,
    },
    turn: i % 5 === 0 ? { phase: "open", turnId: `turn-${i}`, startedAt: TS } : { phase: "idle" },
    projectPlacement: {
      projectKey: `proj-${i % 20}`,
      projectName: `project-${i % 20}`,
      workspaceName: `wt-${i % 100}`,
      checkout: {
        cwd: `/repo/worktrees/wt-${i % 100}`,
        isGit: true,
        currentBranch: `feat/task-${i}`,
        remoteUrl: "https://github.com/example/repo.git",
        worktreeRoot: `/repo/worktrees/wt-${i % 100}`,
        isPaseoOwnedWorktree: true,
        mainRepoRoot: "/repo",
      },
    },
    lastActivityAt: TS,
  });
}

function buildWorkspacePayload(i: number): string {
  return JSON.stringify({
    parentWorkspaceId: i % 4 === 0 ? `ws-${Math.max(0, i - 1)}` : undefined,
    createdAt: TS,
    lastUserMessageAt: TS,
    id: `ws-${i}`,
    projectId: `proj-${i % 20}`,
    projectDisplayName: `Project ${i % 20}`,
    projectCustomName: null,
    projectCustomIconRevision: null,
    projectRootPath: `/repo/p-${i % 20}`,
    workspaceDirectory: `/repo/p-${i % 20}/wt-${i}`,
    worktreeSlug: `wt-${i}`,
    projectKind: "git",
    workspaceKind: "worktree",
    background: false,
    name: `wt-${i}`,
    title: `Feature ${i}`,
    pinnedAt: null,
    labels: ["perf", "wave-27"],
    metadata: { owner: "core" },
    status: i % 3 === 0 ? "running" : "done",
    statusEnteredAt: TS,
    waitingOn: 0,
    heartbeatCount: 1,
    activityAt: null,
    archivingAt: null,
    diffStat: { additions: 42 + (i % 10), deletions: 7 },
    scripts: [
      {
        scriptName: "dev",
        type: "service",
        hostname: "localhost",
        port: 3000 + (i % 100),
        localProxyUrl: `http://localhost:${3000 + (i % 100)}`,
        publicProxyUrl: null,
        proxyUrl: null,
        lifecycle: "running",
        health: "healthy",
        exitCode: null,
        terminalId: `term-${i}`,
      },
    ],
    gitRuntime: {
      currentBranch: `feat/ws-${i}`,
      remoteUrl: "git@github.com:example/repo.git",
      isPaseoOwnedWorktree: true,
      isDirty: i % 2 === 0,
      aheadBehind: { ahead: 3, behind: 0 },
      aheadOfOrigin: 3,
      behindOfOrigin: 0,
    },
    githubRuntime: {
      featuresEnabled: true,
      pullRequest: {
        number: 100 + i,
        url: `https://github.com/example/repo/pull/${100 + i}`,
        title: `PR #${100 + i}`,
        state: "OPEN",
        baseRefName: "main",
        headRefName: `feat/ws-${i}`,
        isMerged: false,
        isDraft: false,
        mergeable: "MERGEABLE",
        checks: [
          {
            name: "ci/unit",
            status: "success",
            url: `https://github.com/example/repo/runs/${i}`,
            workflow: "CI",
            duration: "14s",
          },
        ],
        checksStatus: "success",
        reviewDecision: "approved",
        repoOwner: "example",
        repoName: "repo",
      },
      error: null,
      refreshedAt: TS,
    },
    forge: "github",
    forgeWeb: { host: "github.com" },
  });
}

function buildProjectPayload(i: number): string {
  return JSON.stringify({
    projectId: `proj-${i}`,
    projectKey: `key-${i}`,
    projectDisplayName: `Project ${i}`,
    projectCustomName: null,
    projectCustomIconRevision: null,
    projectIconRevision: `rev-${i}`,
    projectRootPath: `/repo/p-${i}`,
    projectKind: "git",
  });
}

function buildTimelinePayload(agentIndex: number, itemsPerTimeline: number): string {
  const items: unknown[] = [];
  for (let j = 0; j < itemsPerTimeline; j++) {
    const base = {
      id: `item-${agentIndex}-${j}`,
      timelineCursor: { epoch: "ep-1", seq: j + 1, anchorSeq: j + 1 },
      turnId: `turn-${Math.floor(j / 5)}`,
      timestamp: TS,
    };
    const mod = j % 6;
    if (mod === 0) {
      items.push({
        ...base,
        kind: "user_message",
        clientMessageId: `cm-${j}`,
        messageId: `m-${j}`,
        text: "Please optimize replica cache hydration without changing schema semantics.",
      });
    } else if (mod === 1) {
      items.push({
        ...base,
        kind: "thought",
        text: "Inspecting Zod strictObject schemas and deserialization paths...",
        status: "ready",
      });
    } else if (mod === 2) {
      items.push({
        ...base,
        kind: "tool_call",
        provider: "claude",
        turnMetrics: [{ label: "tokens", value: "1.2k", tone: "default" }],
        item: {
          type: "tool_call",
          callId: `call-${j}`,
          name: "read",
          status: "completed",
          error: null,
          detail: {
            type: "read",
            filePath: "/repo/packages/app/src/runtime/replica-cache/index.ts",
            offset: 1,
            limit: 120,
          },
        },
      });
    } else if (mod === 3) {
      items.push({
        ...base,
        kind: "tool_call",
        provider: "claude",
        item: {
          type: "tool_call",
          callId: `call-sh-${j}`,
          name: "bash",
          status: "completed",
          error: null,
          detail: {
            type: "shell",
            command: "npm test --workspace=@getpaseo/app",
            cwd: "/repo",
            output: "116 passed",
            exitCode: 0,
          },
        },
      });
    } else if (mod === 4) {
      items.push({
        ...base,
        kind: "todo_list",
        provider: "claude",
        items: [
          { text: "Implement validators", completed: true, status: "completed" },
          { text: "Add equivalence tests", completed: false, status: "in_progress" },
        ],
        activity: { type: "started", task: "Add equivalence tests" },
      });
    } else {
      items.push({
        ...base,
        kind: "assistant_message",
        messageId: `am-${j}`,
        turnMetrics: [
          { label: "in", value: "2.4k", tone: "default" },
          { label: "out", value: "410", tone: "ok" },
        ],
        text: "Replaced Zod safeParse on cached rows with exact strict structural validators.",
      });
    }
  }
  return JSON.stringify({
    agentId: `agent-${agentIndex}`,
    items,
    range: {
      epoch: "ep-1",
      startSeq: 1,
      endSeq: itemsPerTimeline,
      activeSegmentStartSeq: 1,
    },
    hasOlder: true,
  });
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function benchSync(fn: () => number, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i++) fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  return median(times);
}

function main(): void {
  const agentPayloads2k = Array.from({ length: 2_000 }, (_, i) => buildAgentPayload(i));
  const workspacePayloads2k = Array.from({ length: 2_000 }, (_, i) => buildWorkspacePayload(i));
  const projectPayloads2k = Array.from({ length: 2_000 }, (_, i) => buildProjectPayload(i));
  // 200 timelines x 50 items = 10,000 timeline items, plus 2,000 smaller 10-item timelines
  const timelinePayloads200x50 = Array.from({ length: 200 }, (_, i) => buildTimelinePayload(i, 50));
  const timelinePayloads2k = Array.from({ length: 2_000 }, (_, i) => buildTimelinePayload(i, 10));
  const checkpointPayload = JSON.stringify({
    version: DIRECTORY_CHECKPOINT_VERSION,
    cursors: {
      projects: { generation: "g1", afterSeq: 200 },
      workspaces: { generation: "g2", afterSeq: 2000 },
      agents: { generation: "g3", afterSeq: 2000 },
    },
  });

  // Strict equivalence checks before timing
  assert.deepEqual(
    parseOptimized(validateStoredAgent, agentPayloads2k[0]!),
    parseBaseline(StoredAgentSchema, agentPayloads2k[0]!),
  );
  assert.deepEqual(
    parseOptimized(validateStoredWorkspace, workspacePayloads2k[0]!),
    parseBaseline(StoredWorkspaceSchema, workspacePayloads2k[0]!),
  );
  assert.deepEqual(
    parseOptimized(validateStoredProject, projectPayloads2k[0]!),
    parseBaseline(StoredProjectSchema, projectPayloads2k[0]!),
  );
  assert.deepEqual(
    parseOptimized(validateStoredTimeline, timelinePayloads200x50[0]!),
    parseBaseline(StoredTimelineSchema, timelinePayloads200x50[0]!),
  );
  assert.deepEqual(
    parseOptimized(validateStoredDirectoryCheckpoint, checkpointPayload),
    parseBaseline(StoredDirectoryCheckpointSchema, checkpointPayload),
  );

  // Also verify strict extra-key rejection matches baseline
  const extraKeyAgent = JSON.stringify({ ...JSON.parse(agentPayloads2k[0]!), unexpected: true });
  assert.throws(() => parseBaseline(StoredAgentSchema, extraKeyAgent));
  assert.throws(() => parseOptimized(validateStoredAgent, extraKeyAgent));

  const parsedAgents2k = agentPayloads2k.map((p) => JSON.parse(p));
  const parsedWorkspaces2k = workspacePayloads2k.map((p) => JSON.parse(p));
  const parsedProjects2k = projectPayloads2k.map((p) => JSON.parse(p));
  const parsedTimelines2k = timelinePayloads2k.map((p) => JSON.parse(p));

  const scenarios: Array<{
    label: string;
    runBase: () => number;
    runOpt: () => number;
  }> = [
    {
      label: "agents x2,000 (JSON.parse + validate)",
      runBase: () => {
        let count = 0;
        for (let i = 0; i < agentPayloads2k.length; i++) {
          count += parseBaseline(StoredAgentSchema, agentPayloads2k[i]!).snapshot.id.length;
        }
        return count;
      },
      runOpt: () => {
        let count = 0;
        for (let i = 0; i < agentPayloads2k.length; i++) {
          count += parseOptimized(validateStoredAgent, agentPayloads2k[i]!).snapshot.id.length;
        }
        return count;
      },
    },
    {
      label: "workspaces x2,000 (JSON.parse + validate)",
      runBase: () => {
        let count = 0;
        for (let i = 0; i < workspacePayloads2k.length; i++) {
          count += parseBaseline(StoredWorkspaceSchema, workspacePayloads2k[i]!).id.length;
        }
        return count;
      },
      runOpt: () => {
        let count = 0;
        for (let i = 0; i < workspacePayloads2k.length; i++) {
          count += parseOptimized(validateStoredWorkspace, workspacePayloads2k[i]!).id.length;
        }
        return count;
      },
    },
    {
      label: "projects x2,000 (JSON.parse + validate)",
      runBase: () => {
        let count = 0;
        for (let i = 0; i < projectPayloads2k.length; i++) {
          count += parseBaseline(StoredProjectSchema, projectPayloads2k[i]!).projectId.length;
        }
        return count;
      },
      runOpt: () => {
        let count = 0;
        for (let i = 0; i < projectPayloads2k.length; i++) {
          count += parseOptimized(validateStoredProject, projectPayloads2k[i]!).projectId.length;
        }
        return count;
      },
    },
    {
      label: "timelines 200x50 items = 10k items",
      runBase: () => {
        let count = 0;
        for (let i = 0; i < timelinePayloads200x50.length; i++) {
          count += parseBaseline(StoredTimelineSchema, timelinePayloads200x50[i]!).items.length;
        }
        return count;
      },
      runOpt: () => {
        let count = 0;
        for (let i = 0; i < timelinePayloads200x50.length; i++) {
          count += parseOptimized(validateStoredTimeline, timelinePayloads200x50[i]!).items.length;
        }
        return count;
      },
    },
    {
      label: "timelines 2,000x10 items = 20k items",
      runBase: () => {
        let count = 0;
        for (let i = 0; i < timelinePayloads2k.length; i++) {
          count += parseBaseline(StoredTimelineSchema, timelinePayloads2k[i]!).items.length;
        }
        return count;
      },
      runOpt: () => {
        let count = 0;
        for (let i = 0; i < timelinePayloads2k.length; i++) {
          count += parseOptimized(validateStoredTimeline, timelinePayloads2k[i]!).items.length;
        }
        return count;
      },
    },
    {
      label: "mixed cold-start 8k rows (parse+validate)",
      runBase: () => {
        let count = 0;
        for (let i = 0; i < 2_000; i++) {
          count += parseBaseline(StoredAgentSchema, agentPayloads2k[i]!).snapshot.id.length;
          count += parseBaseline(StoredWorkspaceSchema, workspacePayloads2k[i]!).id.length;
          count += parseBaseline(StoredProjectSchema, projectPayloads2k[i]!).projectId.length;
          count += parseBaseline(StoredTimelineSchema, timelinePayloads2k[i]!).items.length;
        }
        return count;
      },
      runOpt: () => {
        let count = 0;
        for (let i = 0; i < 2_000; i++) {
          count += parseOptimized(validateStoredAgent, agentPayloads2k[i]!).snapshot.id.length;
          count += parseOptimized(validateStoredWorkspace, workspacePayloads2k[i]!).id.length;
          count += parseOptimized(validateStoredProject, projectPayloads2k[i]!).projectId.length;
          count += parseOptimized(validateStoredTimeline, timelinePayloads2k[i]!).items.length;
        }
        return count;
      },
    },
    {
      label: "mixed cold-start 8k rows (validate-only)",
      runBase: () => {
        let count = 0;
        for (let i = 0; i < 2_000; i++) {
          const a = StoredAgentSchema.safeParse(parsedAgents2k[i]);
          const w = StoredWorkspaceSchema.safeParse(parsedWorkspaces2k[i]);
          const p = StoredProjectSchema.safeParse(parsedProjects2k[i]);
          const t = StoredTimelineSchema.safeParse(parsedTimelines2k[i]);
          if (a.success && w.success && p.success && t.success) count += t.data.items.length;
        }
        return count;
      },
      runOpt: () => {
        let count = 0;
        for (let i = 0; i < 2_000; i++) {
          const a = validateStoredAgent(parsedAgents2k[i]);
          const w = validateStoredWorkspace(parsedWorkspaces2k[i]);
          const p = validateStoredProject(parsedProjects2k[i]);
          const t = validateStoredTimeline(parsedTimelines2k[i]);
          if (
            a !== INVALID_STORED_PAYLOAD &&
            w !== INVALID_STORED_PAYLOAD &&
            p !== INVALID_STORED_PAYLOAD &&
            t !== INVALID_STORED_PAYLOAD
          ) {
            count += t.items.length;
          }
        }
        return count;
      },
    },
  ];

  console.log("App ReplicaCache Hydration Benchmark (median ms)");
  console.log("=".repeat(88));
  for (const scenario of scenarios) {
    const baseMs = benchSync(scenario.runBase, 1, 5);
    const optMs = benchSync(scenario.runOpt, 2, 7);
    const speedup = baseMs / optMs;
    console.log(
      `${scenario.label.padEnd(44)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
        .toFixed(2)
        .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
    );
  }
}

main();
