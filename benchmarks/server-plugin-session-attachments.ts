import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import type {
  AgentToolMetadata,
  AttachedAgentTool,
  PluginSessionOpenResult,
  PluginSessionRefreshOptions,
  SessionOpenAgentFacts,
  SessionOpenWireRequest,
} from "../paseo/packages/server/src/server/plugins/agent-tools.ts";
import {
  SessionAttachments,
  type SessionAttachmentPlugins,
  type SessionOpenPlugin,
} from "../paseo/packages/server/src/server/plugins/session-attachments.ts";

type Logger = ConstructorParameters<typeof SessionAttachments>[1];

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation of SessionAttachments
// ---------------------------------------------------------------------------

interface BaselineContribution {
  pluginId: string;
  pluginInstanceId: string;
  input: SessionOpenWireRequest;
  output: SessionOpenWireRequest;
  tools: AttachedAgentTool[];
  synced: boolean;
  failed: boolean;
}

interface BaselineAttachment {
  base: SessionOpenWireRequest;
  launched: readonly BaselineContribution[];
  contributions: BaselineContribution[];
  stale: boolean;
}

class BaselineSessionAttachments {
  private readonly attachments = new Map<string, BaselineAttachment>();
  private readonly pending = new Map<string, BaselineAttachment>();

  constructor(
    private readonly plugins: SessionAttachmentPlugins,
    private readonly logger: Logger,
  ) {}

  async open(request: SessionOpenWireRequest): Promise<PluginSessionOpenResult> {
    this.plugins.detachEverywhere(request.agentId);
    for (const contribution of this.attachments.get(request.agentId)?.contributions ?? []) {
      contribution.synced = false;
    }
    const base: SessionOpenWireRequest = { ...request, tools: [], mcpServers: {} };
    const contributions: BaselineContribution[] = [];
    let current = base;
    for (const plugin of this.plugins.sessionOpenPlugins()) {
      const input: SessionOpenWireRequest = { ...current, tools: [], mcpServers: {} };
      try {
        const output = await plugin.open(input);
        const tools: AttachedAgentTool[] = output.tools.map((tool) => ({
          ...tool,
          pluginId: plugin.id,
          pluginInstanceId: plugin.instanceId,
        }));
        baselineAssertNoToolCollision(contributions, plugin.id, tools);
        contributions.push({
          pluginId: plugin.id,
          pluginInstanceId: plugin.instanceId,
          input,
          output,
          tools,
          synced: true,
          failed: false,
        });
        current = output;
      } catch (error) {
        this.plugins.detachEverywhere(request.agentId);
        throw new Error(
          `Plugin ${plugin.id} agent.open.before failed: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }
    }
    const launch = baselineComposeLaunch(base, contributions);
    if (request.purpose === "interactive") {
      this.pending.set(request.agentId, {
        base,
        launched: contributions,
        contributions: [...contributions],
        stale: false,
      });
    }
    return launch;
  }

  launched(agentId: string): void {
    const opened = this.pending.get(agentId);
    if (!opened) return;
    this.pending.delete(agentId);
    this.attachments.set(agentId, opened);
  }

  tools(agentId: string): AttachedAgentTool[] {
    const running = new Map(
      this.plugins.sessionOpenPlugins().map((plugin) => [plugin.id, plugin.instanceId]),
    );
    const attachment = this.pending.get(agentId) ?? this.attachments.get(agentId);
    return (attachment?.contributions ?? [])
      .filter(
        (contribution) =>
          contribution.synced &&
          running.get(contribution.pluginId) === contribution.pluginInstanceId,
      )
      .flatMap((contribution) => contribution.tools);
  }

  async refresh(
    agentId: string,
    options: PluginSessionRefreshOptions,
  ): Promise<{ stale: boolean }> {
    const attachment = this.attachments.get(agentId);
    if (!attachment || this.pending.has(agentId)) return { stale: false };
    const running = this.plugins.sessionOpenPlugins();
    const isCurrent =
      running.length === attachment.contributions.length &&
      running.every((plugin, index) => {
        const contribution = attachment.contributions[index];
        return (
          contribution.synced &&
          contribution.pluginId === plugin.id &&
          contribution.pluginInstanceId === plugin.instanceId
        );
      });
    if (isCurrent) return { stale: attachment.stale };

    const recorded = new Map(
      attachment.contributions.map((contribution) => [contribution.pluginId, contribution]),
    );
    let previous = attachment.base;
    const contributions: BaselineContribution[] = [];
    const replayed: { contribution: BaselineContribution; plugin: SessionOpenPlugin }[] = [];
    let facts: SessionOpenAgentFacts | undefined;
    for (const plugin of running) {
      const before = recorded.get(plugin.id);
      if (
        before &&
        before.synced &&
        before.pluginInstanceId === plugin.instanceId &&
        isDeepStrictEqual(baselineChainedFields(before.input), baselineChainedFields(previous))
      ) {
        contributions.push(before);
        previous = before.output;
        continue;
      }
      facts ??= await options.agentFacts();
      const input: SessionOpenWireRequest = {
        ...previous,
        ...facts,
        tools: [],
        mcpServers: {},
      };
      const output = await plugin.open({ ...input, reason: "refresh" });
      const contribution: BaselineContribution = {
        pluginId: plugin.id,
        pluginInstanceId: plugin.instanceId,
        input,
        output,
        tools: output.tools.map((tool) => ({
          ...tool,
          pluginId: plugin.id,
          pluginInstanceId: plugin.instanceId,
        })),
        synced: true,
        failed: false,
      };
      contributions.push(contribution);
      replayed.push({ contribution, plugin });
      previous = contribution.output;
    }

    const owners = new Map(
      attachment.contributions.flatMap((contribution) =>
        contribution.tools.map((tool) => [tool.name, contribution.pluginId] as const),
      ),
    );
    if (!replayed.every(({ contribution }) => contribution.tools.length === 0)) {
      const changed = new Set(replayed.map(({ contribution }) => contribution));
      const taken = new Set(await options.reservedToolNames());
      for (const contribution of contributions) {
        if (!changed.has(contribution)) for (const tool of contribution.tools) taken.add(tool.name);
      }
      const ownedElsewhere = (contribution: BaselineContribution, name: string) => {
        const owner = owners.get(name);
        if (owner === undefined || owner === contribution.pluginId) return false;
        return contributions.some(
          (other) => other.pluginId === owner && other.tools.some((tool) => tool.name === name),
        );
      };
      for (const contribution of changed) {
        const conflict = contribution.tools.find(
          (tool) => taken.has(tool.name) || ownedElsewhere(contribution, tool.name),
        );
        if (conflict) {
          this.logger.warn(
            { agentId, pluginId: contribution.pluginId, tool: conflict.name },
            "Refreshed plugin tool collides with another agent tool",
          );
          contribution.tools = [];
          contribution.failed = true;
          continue;
        }
        for (const tool of contribution.tools) taken.add(tool.name);
      }
    }

    attachment.contributions = contributions;
    attachment.stale =
      contributions.some((contribution) => contribution.failed) ||
      !isDeepStrictEqual(
        baselineLaunchContract(baselineComposeLaunch(attachment.base, attachment.launched)),
        baselineLaunchContract(baselineComposeLaunch(attachment.base, contributions)),
      );
    return { stale: attachment.stale };
  }
}

function baselineChainedFields(request: SessionOpenWireRequest) {
  return {
    env: request.env,
    appendSystemPrompt: request.appendSystemPrompt ?? [],
    wrap: request.wrap ?? null,
  };
}

function baselineComposeLaunch(
  base: SessionOpenWireRequest,
  contributions: readonly BaselineContribution[],
): PluginSessionOpenResult {
  const mcpServers: SessionOpenWireRequest["mcpServers"] = {};
  const mcpServerOwners: Record<string, string> = {};
  for (const contribution of contributions) {
    for (const [name, server] of Object.entries(contribution.output.mcpServers)) {
      mcpServers[name] = server;
      mcpServerOwners[name] = contribution.pluginId;
    }
  }
  return {
    ...(contributions.at(-1)?.output ?? base),
    tools: contributions.flatMap((contribution) => contribution.tools),
    mcpServers,
    mcpServerOwners,
  };
}

function baselineLaunchContract(launch: PluginSessionOpenResult) {
  return {
    ...baselineChainedFields(launch),
    mcpServers: launch.mcpServers,
    tools: launch.tools.map(({ pluginId, name, title, description, inputSchema }) => ({
      pluginId,
      name,
      title,
      description,
      inputSchema,
    })),
  };
}

function baselineAssertNoToolCollision(
  contributions: readonly BaselineContribution[],
  pluginId: string,
  tools: readonly AttachedAgentTool[],
): void {
  for (const tool of tools) {
    const owner = contributions.find((contribution) =>
      contribution.tools.some((entry) => entry.name === tool.name),
    );
    if (owner) {
      throw new Error(
        `Agent tool ${tool.name} from plugin ${pluginId} collides with plugin ${owner.pluginId}`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Synthetic dataset helpers
// ---------------------------------------------------------------------------

const silentLogger = { warn() {} } as unknown as Logger;

function makeTool(name: string): AgentToolMetadata {
  return {
    name,
    description: `Tool ${name}`,
    inputSchema: { type: "object", properties: {} },
  };
}

function makeRequest(agentId = "agent-bench"): SessionOpenWireRequest {
  return {
    agentId,
    workspaceId: "wks-1",
    provider: "codex",
    cwd: "/repo",
    reason: "create",
    purpose: "interactive",
    title: "Benchmark Agent",
    background: false,
    labels: {},
    metadata: {},
    capabilities: {
      tools: true,
      disabledTools: [],
      appendSystemPrompt: true,
      mcpServers: true,
    },
    tools: [],
    env: {},
    mcpServers: {},
  };
}

function makeRefreshOptions(
  request: SessionOpenWireRequest,
  reserved: ReadonlySet<string>,
): PluginSessionRefreshOptions {
  const facts: SessionOpenAgentFacts = {
    workspaceId: request.workspaceId,
    title: request.title,
    background: request.background,
    labels: request.labels,
    metadata: request.metadata,
  };
  return {
    async reservedToolNames() {
      return reserved;
    },
    async agentFacts() {
      return facts;
    },
  };
}

type RefreshMode = "none" | "steal-10pct" | "handoff";

function buildPlugins(
  pluginCount: number,
  toolsPerPlugin: number,
  instanceSuffix: string,
  mode: RefreshMode = "none",
): SessionOpenPlugin[] {
  const plugins: SessionOpenPlugin[] = [];
  for (let p = 0; p < pluginCount; p += 1) {
    const id = `plugin_${p}`;
    const tools: AgentToolMetadata[] = [];
    for (let t = 0; t < toolsPerPlugin; t += 1) {
      if (mode === "handoff") {
        // Every plugin adopts tools previously owned by the next plugin (which dropped them).
        const prevOwner = (p + 1) % pluginCount;
        tools.push(makeTool(`p${prevOwner}_t${t}`));
      } else if (
        mode === "steal-10pct" &&
        t === toolsPerPlugin - 1 &&
        p % 10 === 0 &&
        p + 1 < pluginCount
      ) {
        tools.push(makeTool(`p${p + 1}_t0`));
      } else {
        tools.push(makeTool(`p${p}_t${t}`));
      }
    }
    plugins.push({
      id,
      instanceId: `${id}_${instanceSuffix}`,
      async open(input) {
        return { ...input, tools };
      },
      detach() {},
    });
  }
  return plugins;
}

async function benchOpen(
  createAttachments: (plugins: SessionAttachmentPlugins) => {
    open(req: SessionOpenWireRequest): Promise<PluginSessionOpenResult>;
  },
  pluginCount: number,
  toolsPerPlugin: number,
  warmup: number,
  runs: number,
): Promise<{ medianMs: number; sample: PluginSessionOpenResult }> {
  const pluginList = buildPlugins(pluginCount, toolsPerPlugin, "v1");
  const plugins: SessionAttachmentPlugins = {
    sessionOpenPlugins: () => pluginList,
    detachEverywhere() {},
  };
  const request = makeRequest();
  let sample!: PluginSessionOpenResult;

  for (let i = 0; i < warmup; i += 1) {
    const attachments = createAttachments(plugins);
    sample = await attachments.open(request);
  }
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const attachments = createAttachments(plugins);
    const start = performance.now();
    sample = await attachments.open(request);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return { medianMs: times[Math.floor(times.length / 2)]!, sample };
}

async function benchRefresh(
  createAttachments: (plugins: SessionAttachmentPlugins) => {
    open(req: SessionOpenWireRequest): Promise<PluginSessionOpenResult>;
    launched(agentId: string): void;
    refresh(agentId: string, options: PluginSessionRefreshOptions): Promise<{ stale: boolean }>;
    tools(agentId: string): AttachedAgentTool[];
  },
  pluginCount: number,
  toolsPerPlugin: number,
  mode: RefreshMode,
  warmup: number,
  runs: number,
): Promise<{ medianMs: number; sample: { stale: boolean; tools: AttachedAgentTool[] } }> {
  const initialPlugins = buildPlugins(pluginCount, toolsPerPlugin, "v1", "none");
  const refreshedPlugins = buildPlugins(pluginCount, toolsPerPlugin, "v2", mode);
  const request = makeRequest();
  const options = makeRefreshOptions(
    request,
    new Set(["reserved_builtin_a", "reserved_builtin_b"]),
  );

  const runOnce = async (
    measure: boolean,
  ): Promise<{
    ms: number;
    result: { stale: boolean; tools: AttachedAgentTool[] };
  }> => {
    let active = initialPlugins;
    const attachments = createAttachments({
      sessionOpenPlugins: () => active,
      detachEverywhere() {},
    });
    await attachments.open(request);
    attachments.launched(request.agentId);
    active = refreshedPlugins;
    const start = measure ? performance.now() : 0;
    const refreshed = await attachments.refresh(request.agentId, options);
    const ms = measure ? performance.now() - start : 0;
    return { ms, result: { stale: refreshed.stale, tools: attachments.tools(request.agentId) } };
  };

  let sample!: { stale: boolean; tools: AttachedAgentTool[] };
  for (let i = 0; i < warmup; i += 1) {
    sample = (await runOnce(false)).result;
  }
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const { ms, result } = await runOnce(true);
    sample = result;
    times.push(ms);
  }
  times.sort((a, b) => a - b);
  return { medianMs: times[Math.floor(times.length / 2)]!, sample };
}

interface Scenario {
  name: string;
  kind: "open" | "refresh";
  plugins: number;
  toolsPerPlugin: number;
  mode: RefreshMode;
  warmup: number;
  runs: number;
}

const scenarios: Scenario[] = [
  {
    name: "open 50p x 30t (1,500 tools)",
    kind: "open",
    plugins: 50,
    toolsPerPlugin: 30,
    mode: "none",
    warmup: 2,
    runs: 7,
  },
  {
    name: "open 100p x 30t (3,000 tools)",
    kind: "open",
    plugins: 100,
    toolsPerPlugin: 30,
    mode: "none",
    warmup: 2,
    runs: 7,
  },
  {
    name: "open 100p x 50t (5,000 tools)",
    kind: "open",
    plugins: 100,
    toolsPerPlugin: 50,
    mode: "none",
    warmup: 1,
    runs: 5,
  },
  {
    name: "refresh 50p x 30t (no collisions)",
    kind: "refresh",
    plugins: 50,
    toolsPerPlugin: 30,
    mode: "none",
    warmup: 2,
    runs: 7,
  },
  {
    name: "refresh 50p x 30t (tool handoff)",
    kind: "refresh",
    plugins: 50,
    toolsPerPlugin: 30,
    mode: "handoff",
    warmup: 2,
    runs: 7,
  },
  {
    name: "refresh 50p x 30t (10% stealing)",
    kind: "refresh",
    plugins: 50,
    toolsPerPlugin: 30,
    mode: "steal-10pct",
    warmup: 2,
    runs: 7,
  },
  {
    name: "refresh 100p x 30t (tool handoff)",
    kind: "refresh",
    plugins: 100,
    toolsPerPlugin: 30,
    mode: "handoff",
    warmup: 1,
    runs: 5,
  },
  {
    name: "refresh 100p x 50t (tool handoff)",
    kind: "refresh",
    plugins: 100,
    toolsPerPlugin: 50,
    mode: "handoff",
    warmup: 1,
    runs: 5,
  },
];

console.log("Server Plugin SessionAttachments Benchmark (median ms)");
console.log("=".repeat(88));

for (const scenario of scenarios) {
  if (scenario.kind === "open") {
    const base = await benchOpen(
      (plugins) => new BaselineSessionAttachments(plugins, silentLogger),
      scenario.plugins,
      scenario.toolsPerPlugin,
      scenario.warmup,
      scenario.runs,
    );
    const opt = await benchOpen(
      (plugins) => new SessionAttachments(plugins, silentLogger),
      scenario.plugins,
      scenario.toolsPerPlugin,
      scenario.warmup,
      scenario.runs,
    );
    assert.deepEqual(opt.sample, base.sample, `Equivalence failed for: ${scenario.name}`);
    const speedup = base.medianMs / opt.medianMs;
    console.log(
      `${scenario.name.padEnd(42)} | base: ${base.medianMs.toFixed(2).padStart(8)}ms | opt: ${opt.medianMs
        .toFixed(2)
        .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
    );
  } else {
    const base = await benchRefresh(
      (plugins) => new BaselineSessionAttachments(plugins, silentLogger),
      scenario.plugins,
      scenario.toolsPerPlugin,
      scenario.mode,
      scenario.warmup,
      scenario.runs,
    );
    const opt = await benchRefresh(
      (plugins) => new SessionAttachments(plugins, silentLogger),
      scenario.plugins,
      scenario.toolsPerPlugin,
      scenario.mode,
      scenario.warmup,
      scenario.runs,
    );
    assert.deepEqual(opt.sample, base.sample, `Equivalence failed for: ${scenario.name}`);
    const speedup = base.medianMs / opt.medianMs;
    console.log(
      `${scenario.name.padEnd(42)} | base: ${base.medianMs.toFixed(2).padStart(8)}ms | opt: ${opt.medianMs
        .toFixed(2)
        .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
    );
  }
}
