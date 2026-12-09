import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pino from "pino";
import type {
  PluginHookEvents,
  PluginHookPayload,
  PluginWorktreeCreateInput,
} from "@getpaseo/plugin/server";
import {
  validateBeforeRequest,
  validateBeforeResult,
  type PluginLifecycleBeforeName,
  type PluginWireBeforeRequests,
} from "../paseo/packages/server/src/server/plugins/lifecycle/index.ts";
import type {
  PluginProcessRequest,
  PluginWorktreeManagerCapabilities,
} from "../paseo/packages/server/src/server/plugins/plugin-process-protocol.ts";
import { PluginRuntime } from "../paseo/packages/server/src/server/plugins/runtime.ts";

function createSilentLogger(): pino.Logger {
  const logger = {
    child: () => logger,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    debug: () => undefined,
    trace: () => undefined,
    fatal: () => undefined,
  };
  return logger as unknown as pino.Logger;
}

interface BenchChild {
  connected: boolean;
  killed: boolean;
  send(message: PluginProcessRequest, callback?: (error: Error | null) => void): boolean;
  kill(): boolean;
  disconnect(): void;
  on(event: string, listener: (...args: unknown[]) => void): this;
}

interface BenchPlugin {
  id: string;
  instanceId: string;
  requirements: undefined;
  clientBundle: string;
  clientBundleHash: string;
  methods: ReadonlySet<string>;
  subscriptionMethods: ReadonlySet<string>;
  subscriptions: Map<string, unknown>;
  hooks: string[];
  worktreeManager: PluginWorktreeManagerCapabilities | null;
  providers: readonly [];
  usageSources: readonly [];
  tunnelProviders: readonly [];
  child: BenchChild;
  outputCapture: null;
  pending: Map<
    string,
    {
      resolve: (output: unknown) => void;
      reject: (error: Error) => void;
      timeout?: ReturnType<typeof setTimeout>;
    }
  >;
  providerConnections: Map<string, unknown>;
  providerConnectionTombstones: Set<string>;
  tunnelExposures: Map<string, unknown>;
  sessionSocket: null;
  sessionClosed: null;
}

/** Pre-optimization PluginRuntime hook & worktree dispatch for head-to-head benchmarking. */
class BaselinePluginHookRuntime {
  private readonly plugins = new Map<string, BenchPlugin>();
  private readonly pendingEvents = new Set<Promise<void>>();

  registerPlugin(loaded: BenchPlugin): void {
    this.plugins.set(loaded.id, loaded);
  }

  emit<Name extends keyof PluginHookEvents>(name: Name, event: PluginHookEvents[Name]): void {
    for (const loaded of this.plugins.values()) {
      if (!loaded.hooks.includes(name)) continue;
      const request = this.request(loaded, {
        type: "hook",
        requestId: randomUUID(),
        name,
        input: event,
      }).then(() => undefined);
      this.pendingEvents.add(request);
      void request.finally(() => this.pendingEvents.delete(request));
    }
  }

  async drainEvents(): Promise<void> {
    await Promise.all(this.pendingEvents);
  }

  async wait(
    name: "worktree.create.after",
    payload: PluginHookPayload<"worktree.create.after">,
  ): Promise<void> {
    const plugins = [...this.plugins.values()].sort((left, right) =>
      left.id.localeCompare(right.id),
    );
    for (const loaded of plugins) {
      if (!loaded.hooks.includes(name)) continue;
      await this.request(loaded, {
        type: "hook",
        requestId: randomUUID(),
        name,
        input: payload,
      });
    }
  }

  async before<Name extends PluginLifecycleBeforeName>(
    name: Name,
    input: PluginWireBeforeRequests[Name],
  ): Promise<PluginWireBeforeRequests[Name]> {
    let request = validateBeforeRequest(name, input);
    const plugins = [...this.plugins.values()].sort((left, right) =>
      left.id.localeCompare(right.id),
    );
    for (const loaded of plugins) {
      if (!loaded.hooks.includes(name)) continue;
      const output = await this.request(loaded, {
        type: "hook",
        requestId: randomUUID(),
        name,
        input: request,
      });
      request = await validateBeforeResult(name, request, output);
    }
    return request;
  }

  hasWorktreeManager(options?: {
    operation?: "create" | "remove" | "restore";
    preferredPluginId?: string;
  }): boolean {
    const operation = options?.operation ?? "create";
    const supports = (manager: PluginWorktreeManagerCapabilities | null): boolean => {
      if (!manager) return false;
      if (operation === "remove") return manager.hasRemove;
      if (operation === "restore") return manager.hasRestore;
      return true;
    };
    if (options?.preferredPluginId) {
      return supports(this.plugins.get(options.preferredPluginId)?.worktreeManager ?? null);
    }
    for (const loaded of this.plugins.values()) {
      if (supports(loaded.worktreeManager)) return true;
    }
    return false;
  }

  async createWorktree(
    request: PluginWorktreeCreateInput,
  ): Promise<{ pluginId: string; path: string } | null> {
    const plugins = [...this.plugins.values()]
      .filter((plugin) => plugin.worktreeManager !== null)
      .sort((left, right) => left.id.localeCompare(right.id));
    for (const loaded of plugins) {
      const raw = (await this.request(loaded, {
        type: "worktree.create",
        requestId: randomUUID(),
        request,
      })) as { type: "created"; path: string } | null;
      if (raw !== null) {
        return { pluginId: loaded.id, path: raw.path };
      }
    }
    return null;
  }

  private request(
    loaded: BenchPlugin,
    message: Extract<PluginProcessRequest, { requestId: string }>,
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      loaded.pending.set(message.requestId, { resolve, reject });
      loaded.child.send(message, (error) => {
        if (error) {
          loaded.pending.delete(message.requestId);
          reject(error);
        }
      });
    });
  }
}

function createBenchPlugin(
  id: string,
  hooks: string[],
  worktreeManager: PluginWorktreeManagerCapabilities | null,
  sink: { calls: string[]; count: number },
  recordOrder: boolean,
): BenchPlugin {
  const pending: BenchPlugin["pending"] = new Map();
  const child: BenchChild = {
    connected: true,
    killed: false,
    send(message, callback) {
      callback?.(null);
      if (message.type === "hook") {
        sink.count += 1;
        if (recordOrder) sink.calls.push(`${id}:${message.name}`);
        const entry = pending.get(message.requestId);
        if (entry) {
          pending.delete(message.requestId);
          if (entry.timeout) clearTimeout(entry.timeout);
          if (message.name === "command.run.before") {
            const input = message.input as PluginWireBeforeRequests["command.run.before"];
            entry.resolve({ ...input, env: { ...input.env, [id]: "1" } });
          } else {
            entry.resolve(undefined);
          }
        }
      } else if (message.type === "worktree.create") {
        sink.count += 1;
        if (recordOrder) sink.calls.push(`${id}:worktree.create`);
        const entry = pending.get(message.requestId);
        if (entry) {
          pending.delete(message.requestId);
          if (entry.timeout) clearTimeout(entry.timeout);
          entry.resolve(id.endsWith("-sub-1") ? { type: "created", path: `/tmp/wt/${id}` } : null);
        }
      }
      return true;
    },
    kill() {
      this.killed = true;
      this.connected = false;
      return true;
    },
    disconnect() {
      this.connected = false;
    },
    on() {
      return this;
    },
  };
  return {
    id,
    instanceId: `inst-${id}`,
    requirements: undefined,
    clientBundle: "",
    clientBundleHash: "",
    methods: new Set(),
    subscriptionMethods: new Set(),
    subscriptions: new Map(),
    hooks,
    worktreeManager,
    providers: [],
    usageSources: [],
    tunnelProviders: [],
    child,
    outputCapture: null,
    pending,
    providerConnections: new Map(),
    providerConnectionTombstones: new Set(),
    tunnelExposures: new Map(),
    sessionSocket: null,
    sessionClosed: null,
  };
}

function populateRuntimes(pluginCount: number, subscriberCount: number, recordOrder: boolean) {
  const baseSink = { calls: [] as string[], count: 0 };
  const optSink = { calls: [] as string[], count: 0 };
  const base = new BaselinePluginHookRuntime();
  const opt = new PluginRuntime(createSilentLogger(), "0.19.0");
  const registerOpt = (
    opt as unknown as { registerPlugin(loaded: BenchPlugin): void }
  ).registerPlugin.bind(opt);

  // Register plugins in reverse/mixed order so localeCompare ordering is actively exercised.
  for (let i = pluginCount - 1; i >= 0; i -= 1) {
    const isSub = i < subscriberCount;
    const id = isSub
      ? `plugin-${String(i).padStart(5, "0")}-sub-${i}`
      : `plugin-${String(i).padStart(5, "0")}`;
    const hooks = isSub
      ? ["agent.create.after", "worktree.create.after", "command.run.before"]
      : ["agent.close.after"];
    const worktreeManager: PluginWorktreeManagerCapabilities | null = isSub
      ? { hasRemove: i === 0, hasRestore: i === 1 }
      : null;

    base.registerPlugin(createBenchPlugin(id, hooks, worktreeManager, baseSink, recordOrder));
    registerOpt(createBenchPlugin(id, hooks, worktreeManager, optSink, recordOrder));
  }

  return { base, opt, baseSink, optSink };
}

function formatRow(name: string, scale: string, baseMs: number, optMs: number): string {
  const speedup = optMs > 0 ? `${(baseMs / optMs).toFixed(1)}x` : "inf";
  return `${name.padEnd(40)} ${scale.padEnd(18)} baseline=${baseMs.toFixed(2).padStart(9)} ms  optimized=${optMs.toFixed(2).padStart(8)} ms  speedup=${speedup}`;
}

const agentCreateAfterEvent: PluginHookEvents["agent.create.after"] = {
  agent: {
    id: "agent-1",
    workspaceId: "ws-1",
    parentAgentId: null,
    provider: "codex",
    cwd: "/project",
    title: "Benchmark",
    background: false,
    metadata: {},
  },
};

const worktreeAfterPayload: PluginHookPayload<"worktree.create.after"> = {
  worktree: {
    path: "/repo/.worktrees/bench",
    branch: "feat/bench",
    sourceCheckout: "/repo",
    untrusted: false,
  },
};

const commandBeforeRequest: PluginWireBeforeRequests["command.run.before"] = {
  workspaceId: "ws-1",
  cwd: "/project",
  purpose: "setup",
  command: "echo bench",
  env: {},
};

const createWorktreeRequest: PluginWorktreeCreateInput = {
  repoRoot: "/repo",
  sourceCheckout: "/repo",
  branch: "feat/bench",
  slug: "feat-bench",
  path: "/repo/.worktrees/bench",
  kind: "branch-off",
  baseRef: "main",
  untrusted: false,
};

async function runEmitBench(pluginCount: number, subscribers: number, calls: number) {
  const { base, opt, baseSink, optSink } = populateRuntimes(pluginCount, subscribers, false);

  const baseStart = performance.now();
  for (let i = 0; i < calls; i += 1) {
    base.emit("agent.create.after", agentCreateAfterEvent);
  }
  await base.drainEvents();
  const baseMs = performance.now() - baseStart;

  const optStart = performance.now();
  for (let i = 0; i < calls; i += 1) {
    opt.emit("agent.create.after", agentCreateAfterEvent);
  }
  await opt.drainEvents();
  const optMs = performance.now() - optStart;

  assert.equal(optSink.count, baseSink.count);
  assert.equal(optSink.count, calls * subscribers);
  console.log(
    formatRow(`emit (${subscribers} subs)`, `${pluginCount}p / ${calls}c`, baseMs, optMs),
  );
}

function runHasWorktreeBench(pluginCount: number, subscribers: number, calls: number) {
  const { base, opt } = populateRuntimes(pluginCount, subscribers, false);

  let baseTrue = 0;
  const baseStart = performance.now();
  for (let i = 0; i < calls; i += 1) {
    if (base.hasWorktreeManager({ operation: "create" })) baseTrue += 1;
  }
  const baseMs = performance.now() - baseStart;

  let optTrue = 0;
  const optStart = performance.now();
  for (let i = 0; i < calls; i += 1) {
    if (opt.hasWorktreeManager({ operation: "create" })) optTrue += 1;
  }
  const optMs = performance.now() - optStart;

  assert.equal(optTrue, baseTrue);
  assert.equal(optTrue, subscribers > 0 ? calls : 0);
  console.log(
    formatRow(
      `hasWorktreeManager (${subscribers} mgrs)`,
      `${pluginCount}p / ${calls}c`,
      baseMs,
      optMs,
    ),
  );
}

async function runOrderedAsyncBench(pluginCount: number, subscribers: number, calls: number) {
  const { base, opt, baseSink, optSink } = populateRuntimes(pluginCount, subscribers, true);

  // wait()
  const baseWaitStart = performance.now();
  for (let i = 0; i < calls; i += 1) {
    await base.wait("worktree.create.after", worktreeAfterPayload);
  }
  const baseWaitMs = performance.now() - baseWaitStart;

  const optWaitStart = performance.now();
  for (let i = 0; i < calls; i += 1) {
    await opt.wait("worktree.create.after", worktreeAfterPayload);
  }
  const optWaitMs = performance.now() - optWaitStart;

  assert.deepEqual(optSink.calls, baseSink.calls);
  console.log(
    formatRow(`wait (${subscribers} subs)`, `${pluginCount}p / ${calls}c`, baseWaitMs, optWaitMs),
  );

  // before()
  baseSink.calls.length = 0;
  optSink.calls.length = 0;
  let baseBeforeResult!: PluginWireBeforeRequests["command.run.before"];
  const baseBeforeStart = performance.now();
  for (let i = 0; i < calls; i += 1) {
    baseBeforeResult = await base.before("command.run.before", commandBeforeRequest);
  }
  const baseBeforeMs = performance.now() - baseBeforeStart;

  let optBeforeResult!: PluginWireBeforeRequests["command.run.before"];
  const optBeforeStart = performance.now();
  for (let i = 0; i < calls; i += 1) {
    optBeforeResult = await opt.before("command.run.before", commandBeforeRequest);
  }
  const optBeforeMs = performance.now() - optBeforeStart;

  assert.deepEqual(optSink.calls, baseSink.calls);
  assert.deepEqual(optBeforeResult, baseBeforeResult);
  console.log(
    formatRow(
      `before (${subscribers} subs)`,
      `${pluginCount}p / ${calls}c`,
      baseBeforeMs,
      optBeforeMs,
    ),
  );

  // createWorktree()
  baseSink.calls.length = 0;
  optSink.calls.length = 0;
  let baseWtResult: { pluginId: string; path: string } | null = null;
  const baseWtStart = performance.now();
  for (let i = 0; i < calls; i += 1) {
    baseWtResult = await base.createWorktree(createWorktreeRequest);
  }
  const baseWtMs = performance.now() - baseWtStart;

  let optWtResult: { pluginId: string; path: string } | null = null;
  const optWtStart = performance.now();
  for (let i = 0; i < calls; i += 1) {
    optWtResult = await opt.createWorktree(createWorktreeRequest);
  }
  const optWtMs = performance.now() - optWtStart;

  assert.deepEqual(optSink.calls, baseSink.calls);
  assert.deepEqual(optWtResult, baseWtResult);
  console.log(
    formatRow(
      `createWorktree (${subscribers} mgrs)`,
      `${pluginCount}p / ${calls}c`,
      baseWtMs,
      optWtMs,
    ),
  );
}

console.log("=== Server Plugin Runtime Hook Dispatch Benchmark ===");
await runEmitBench(1_000, 0, 100_000);
await runEmitBench(1_000, 2, 20_000);
await runEmitBench(10_000, 0, 10_000);
await runEmitBench(1_000, 0, 1_000_000);

runHasWorktreeBench(1_000, 0, 100_000);
runHasWorktreeBench(1_000, 2, 100_000);
runHasWorktreeBench(10_000, 0, 10_000);
runHasWorktreeBench(1_000, 0, 1_000_000);

await runOrderedAsyncBench(1_000, 0, 500);
await runOrderedAsyncBench(1_000, 2, 500);
await runOrderedAsyncBench(10_000, 0, 100);
await runOrderedAsyncBench(10_000, 2, 100);
