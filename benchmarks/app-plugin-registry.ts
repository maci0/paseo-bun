import assert from "node:assert/strict";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { mock } from "bun:test";
import {
  PluginTranslationRuntime,
  type PluginLocaleSource,
} from "../paseo/packages/plugin/src/client/host.ts";
import { QueryClient } from "../paseo/node_modules/@tanstack/react-query";
import type { DaemonClient } from "../paseo/packages/client/src/internal/daemon-client.ts";
import { assertPluginCompatibility } from "../paseo/packages/protocol/src/plugin-requirements.ts";
import {
  createMutableServerChannel,
  createServerPaseoApi,
  createServerPluginInvoke,
  type MutableServerChannel,
  type ServerChannel,
} from "../paseo/packages/app/src/plugins/server-channel.ts";
import { createPluginSubscribe } from "../paseo/packages/app/src/plugins/subscriptions.ts";
import type { InstalledPlugin } from "../paseo/packages/app/src/plugins/types.ts";

const appSrc = path.resolve(import.meta.dir, "../paseo/packages/app/src");

let activeDisposalLog: string[] | null = null;

function mockEvaluateBundle(context: { serverId: string; pluginId: string }, clientBundle: string) {
  const hasTimeline = clientBundle.includes("timeline:true");
  const label = `${context.serverId}/${context.pluginId}:${clientBundle}`;
  return {
    id: context.pluginId,
    cleanup: () => {
      activeDisposalLog?.push(label);
    },
    timelineTransformers: hasTimeline
      ? [
          {
            id: "t",
            query: { itemType: "tool_call" as const },
            transform: () => undefined,
          },
        ]
      : [],
  };
}

mock.module(path.join(appSrc, "i18n/i18next.ts"), () => ({
  i18n: { language: "en", resolvedLanguage: "en", on() {}, off() {} },
}));
mock.module(path.join(appSrc, "utils/app-version.ts"), () => ({
  resolveAppVersion: () => "0.21.1",
}));
mock.module(path.join(appSrc, "plugins/client-runtime.ts"), () => ({
  createPluginClientRuntime: () => ({}),
}));
mock.module(path.join(appSrc, "plugins/execution-approval.ts"), () => ({
  pluginExecutionApprovals: { isApproved: () => true },
}));
mock.module(path.join(appSrc, "plugins/evaluate.ts"), () => ({
  runPluginClientBundle: mockEvaluateBundle,
}));

const { PluginRegistry } = await import("../paseo/packages/app/src/plugins/registry.ts");

type CatalogPlugin = Awaited<ReturnType<DaemonClient["getPluginCatalog"]>>[number];

/** Exact pre-optimization `PluginRegistry` baseline (`installCatalog`, `installPlugin`, `publish`). */
class BaselinePluginRegistry {
  private readonly byHost = new Map<string, InstalledPlugin[]>();
  private readonly listeners = new Set<() => void>();
  private snapshot: InstalledPlugin[] = [];
  private readonly disposed = new WeakSet<InstalledPlugin>();
  private readonly evaluationErrors = new Map<string, string>();
  private readonly channels = new Map<string, ServerChannel>();
  private readonly directChannels = new Map<string, MutableServerChannel>();

  constructor(
    private readonly dependencies: {
      localeSource: PluginLocaleSource;
      version: string | null;
      createRuntime: () => Record<string, unknown>;
      isExecutionApproved: ((serverId: string, pluginId: string) => boolean) | null;
    },
  ) {}

  private isAllowed(serverId: string, pluginId: string): boolean {
    return this.dependencies.isExecutionApproved === null
      ? true
      : this.dependencies.isExecutionApproved(serverId, pluginId);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): InstalledPlugin[] => this.snapshot;

  private resolveHostChannel(
    serverId: string,
    options: { client?: DaemonClient; channel?: ServerChannel },
  ): ServerChannel {
    if (options.channel) {
      const existingDirect = this.directChannels.get(serverId);
      if (existingDirect) {
        existingDirect.dispose();
        this.directChannels.delete(serverId);
      }
      this.channels.set(serverId, options.channel);
      return options.channel;
    }
    let direct = this.directChannels.get(serverId);
    if (!direct) {
      direct = createMutableServerChannel(serverId, options.client ?? null);
      this.directChannels.set(serverId, direct);
      this.channels.set(serverId, direct);
    } else if (options.client !== undefined) {
      direct.setClient(options.client);
    }
    return direct;
  }

  installCatalog(
    serverId: string,
    catalog: CatalogPlugin[],
    options: {
      replacePluginId?: string;
      client?: DaemonClient;
      channel?: ServerChannel;
      audio: { play: () => Promise<number> };
    },
  ): boolean {
    const previous = this.byHost.get(serverId) ?? [];
    const previousErrors = this.hostEvaluationErrors(serverId);
    const channel = this.resolveHostChannel(serverId, options);
    const previousTimelineBundles = previous
      .filter((plugin) => plugin.timelineTransformers.length > 0)
      .map((plugin) => `${plugin.id}\0${plugin.clientBundle}`);
    const preserved = catalog.flatMap((entry) => {
      if (!this.isAllowed(serverId, entry.id)) return [];
      const existing = previous.find(
        (plugin) =>
          plugin.id !== options.replacePluginId &&
          plugin.id === entry.id &&
          plugin.clientBundle === entry.clientBundle &&
          plugin.requirements?.paseo === entry.requirements?.paseo &&
          plugin.requirements?.app === entry.requirements?.app,
      );
      return existing ? [existing] : [];
    });
    const removed = previous.filter((plugin) => !preserved.includes(plugin));
    if (removed.length > 0) {
      this.byHost.set(serverId, preserved);
      this.publish();
      for (const plugin of removed) this.dispose(plugin);
    }
    const installed = catalog.flatMap((entry) =>
      this.installPlugin({
        serverId,
        entry,
        preserved,
        channel,
      }),
    );
    const configuredIds = new Set(catalog.map((entry) => entry.id));
    for (const key of this.evaluationErrors.keys()) {
      if (key.startsWith(`${serverId}/`) && !configuredIds.has(key.slice(serverId.length + 1))) {
        this.evaluationErrors.delete(key);
      }
    }
    this.byHost.set(serverId, installed);
    const unchanged =
      installed.length === previous.length &&
      installed.every((plugin, index) => plugin === previous[index]) &&
      this.hostEvaluationErrors(serverId) === previousErrors;
    if (!unchanged) this.publish();
    const installedTimelineBundles = installed
      .filter((plugin) => plugin.timelineTransformers.length > 0)
      .map((plugin) => `${plugin.id}\0${plugin.clientBundle}`);
    return (
      previousTimelineBundles.length !== installedTimelineBundles.length ||
      previousTimelineBundles.some((bundle, index) => bundle !== installedTimelineBundles[index])
    );
  }

  removeHost(serverId: string): void {
    const installed = this.byHost.get(serverId);
    if (!installed) {
      this.directChannels.get(serverId)?.dispose();
      this.directChannels.delete(serverId);
      this.channels.delete(serverId);
      return;
    }
    for (const plugin of installed) this.dispose(plugin);
    for (const key of this.evaluationErrors.keys()) {
      if (key.startsWith(`${serverId}/`)) this.evaluationErrors.delete(key);
    }
    this.byHost.delete(serverId);
    this.directChannels.get(serverId)?.dispose();
    this.directChannels.delete(serverId);
    this.channels.delete(serverId);
    this.publish();
  }

  private installPlugin({
    serverId,
    entry,
    preserved,
    channel,
  }: {
    serverId: string;
    entry: CatalogPlugin;
    preserved: InstalledPlugin[];
    channel: ServerChannel;
  }): InstalledPlugin[] {
    const key = `${serverId}/${entry.id}`;
    let installation: InstalledPlugin | undefined;
    try {
      if (!entry.clientBundle) return [];
      assertPluginCompatibility({ ...entry, version: this.dependencies.version, runtime: "app" });
      if (!this.isAllowed(serverId, entry.id)) {
        this.evaluationErrors.delete(key);
        return [];
      }
      const existing = preserved.find(
        (plugin) => plugin.id === entry.id && plugin.clientBundle === entry.clientBundle,
      );
      if (existing) {
        this.evaluationErrors.delete(key);
        return [existing];
      }
      const lifetime = new AbortController();
      installation = {
        lifetime,
        locale: this.dependencies.localeSource.getLocale(),
        i18n: new PluginTranslationRuntime(this.dependencies.localeSource),
        paseo: createServerPaseoApi({ channel, signal: lifetime.signal }),
        invoke: createServerPluginInvoke({
          channel,
          pluginId: entry.id,
          lifetime: lifetime.signal,
        }),
        subscribe: createPluginSubscribe({
          channel,
          pluginId: entry.id,
          lifetime: lifetime.signal,
        }),
        id: entry.id,
        serverId,
        clientBundle: entry.clientBundle,
        requirements: entry.requirements,
        queryClient: new QueryClient(),
        cleanup: () => undefined,
        surfaces: [],
        settingsScreens: [],
        sidebarViews: [],
        sidebarItems: { header: [], footer: [] },
        legacySidebarItems: [],
        workspaceRowBadgeItems: [],
        filePanels: [],
        composerItems: [],
        composerPillItems: [],
        newWorkspaceItems: [],
        workspacePanels: [],
        actions: [],
        keybindings: [],
        commandCenterItems: [],
        clientSlashCommands: [],
        attachmentSources: [],
        themes: [],
        chatFooterItems: [],
        timelineTransformers: [],
        timelineRenderers: [],
        notificationOpenHandlers: [],
      };
      const unsubscribeTranslations = installation.i18n.subscribe(() => this.publish());
      installation.lifetime.signal.addEventListener("abort", unsubscribeTranslations, {
        once: true,
      });
      const evaluated = mockEvaluateBundle({ serverId, pluginId: entry.id }, entry.clientBundle);
      Object.assign(installation, evaluated);
      const paseo = installation.paseo;
      installation.cleanup = async () => {
        const results = await Promise.allSettled([paseo.dispose(), evaluated.cleanup()]);
        const failures = results.filter((result) => result.status === "rejected");
        if (failures.length)
          throw new AggregateError(
            failures.map((result) => result.reason),
            "Plugin cleanup failed",
          );
      };
      this.evaluationErrors.delete(key);
      return [installation];
    } catch (error) {
      installation?.lifetime.abort();
      installation?.i18n.dispose();
      void installation?.paseo.dispose().catch(() => undefined);
      this.evaluationErrors.set(key, error instanceof Error ? error.message : String(error));
      return [];
    }
  }

  private hostEvaluationErrors(serverId: string): string {
    const prefix = `${serverId}/`;
    return JSON.stringify(
      [...this.evaluationErrors].filter(([key]) => key.startsWith(prefix)).sort(),
    );
  }

  private dispose(plugin: InstalledPlugin): void {
    if (this.disposed.has(plugin)) return;
    this.disposed.add(plugin);
    plugin.lifetime.abort();
    plugin.i18n.dispose();
    plugin.queryClient.clear();
    try {
      void Promise.resolve(plugin.cleanup()).catch(() => undefined);
    } catch {
      // ignore in benchmark
    }
  }

  publish(): void {
    this.snapshot = [...this.byHost.values()]
      .flat()
      .map((plugin) => ({ ...plugin, locale: plugin.i18n.locale }))
      .sort((left, right) =>
        `${left.serverId}/${left.id}`.localeCompare(`${right.serverId}/${right.id}`),
      );
    for (const listener of this.listeners) listener();
  }
}

const audio = { play: async () => 0 };
const daemonClient = {} as DaemonClient;

function makeLocaleSource() {
  let locale = "en";
  const listeners = new Set<() => void>();
  return {
    getLocale: () => locale,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setLocale: (next: string) => {
      locale = next;
      for (const listener of listeners) listener();
    },
  };
}

function makeCatalog(count: number, revision: number): CatalogPlugin[] {
  const catalog: CatalogPlugin[] = [];
  for (let i = 0; i < count; i += 1) {
    const id =
      i % 4 === 0
        ? `Plugin-${String(count - i).padStart(4, "0")}`
        : i % 4 === 1
          ? `plugin_${String(i).padStart(4, "0")}`
          : i % 4 === 2
            ? `z-ext-${String((i * 37) % count).padStart(4, "0")}-${i}`
            : `alpha-${String(i).padStart(4, "0")}`;
    catalog.push({
      id,
      clientBundle: `bundle:${id}:rev${revision}:timeline:${i % 10 === 0}`,
      requirements: { paseo: ">=0.1.0" },
    });
  }
  return catalog;
}

function makeChurnedCatalog(base: CatalogPlugin[], revision: number): CatalogPlugin[] {
  const next: CatalogPlugin[] = [];
  const stride = Math.max(20, Math.floor(base.length / 20));
  for (let i = 0; i < base.length; i += 1) {
    const entry = base[i]!;
    if (i % stride === 0) continue; // ~5% removed
    if (i % stride === 1) {
      // ~5% updated bundle
      next.push({
        ...entry,
        clientBundle: `bundle:${entry.id}:rev${revision}:timeline:${i % 10 === 0}`,
      });
      continue;
    }
    next.push(entry);
  }
  const additions = Math.max(1, Math.floor(base.length / 20));
  for (let i = 0; i < additions; i += 1) {
    const id = `added-${revision}-${String(i).padStart(4, "0")}`;
    next.push({
      id,
      clientBundle: `bundle:${id}:rev${revision}:timeline:false`,
      requirements: { paseo: ">=0.1.0" },
    });
  }
  return next;
}

function snapshotSummary(snapshot: InstalledPlugin[]) {
  return snapshot.map((plugin) => ({
    serverId: plugin.serverId,
    id: plugin.id,
    clientBundle: plugin.clientBundle,
    locale: plugin.locale,
    timelineCount: plugin.timelineTransformers.length,
  }));
}

function verifyEquivalence(): void {
  const denied = new Set<string>(["host-a/blocked-1"]);
  const isExecutionApproved = (serverId: string, pluginId: string) =>
    !denied.has(`${serverId}/${pluginId}`);

  const baseLocale = makeLocaleSource();
  const optLocale = makeLocaleSource();
  const baseReg = new BaselinePluginRegistry({
    localeSource: baseLocale,
    version: "0.21.1",
    createRuntime: () => ({}),
    isExecutionApproved,
  });
  const optReg = new PluginRegistry({
    localeSource: optLocale,
    version: "0.21.1",
    createRuntime: (() => ({})) as unknown as ConstructorParameters<
      typeof PluginRegistry
    >[0]["createRuntime"],
    isExecutionApproved,
  });

  const basePublishes: ReturnType<typeof snapshotSummary>[] = [];
  const optPublishes: ReturnType<typeof snapshotSummary>[] = [];
  baseReg.subscribe(() => basePublishes.push(snapshotSummary(baseReg.getSnapshot())));
  optReg.subscribe(() => optPublishes.push(snapshotSummary(optReg.getSnapshot())));

  const steps: Array<{
    name: string;
    serverId: string;
    catalog: CatalogPlugin[];
    replacePluginId?: string;
  }> = [
    {
      name: "initial host-a with duplicates and blocked",
      serverId: "host-a",
      catalog: [
        ...makeCatalog(200, 1),
        {
          id: "dup-diff",
          clientBundle: "dup:a:timeline:false",
          requirements: { paseo: ">=0.1.0" },
        },
        { id: "dup-diff", clientBundle: "dup:b:timeline:true", requirements: { paseo: ">=0.1.0" } },
        {
          id: "dup-same",
          clientBundle: "dup:s:timeline:false",
          requirements: { paseo: ">=0.1.0" },
        },
        {
          id: "dup-same",
          clientBundle: "dup:s:timeline:false",
          requirements: { paseo: ">=0.1.0" },
        },
        { id: "blocked-1", clientBundle: "blocked:v1", requirements: { paseo: ">=0.1.0" } },
      ],
    },
    {
      name: "initial host-b",
      serverId: "host-b",
      catalog: makeCatalog(80, 1),
    },
    {
      name: "reconnect unchanged host-a",
      serverId: "host-a",
      catalog: [
        ...makeCatalog(200, 1),
        {
          id: "dup-diff",
          clientBundle: "dup:a:timeline:false",
          requirements: { paseo: ">=0.1.0" },
        },
        { id: "dup-diff", clientBundle: "dup:b:timeline:true", requirements: { paseo: ">=0.1.0" } },
        {
          id: "dup-same",
          clientBundle: "dup:s:timeline:false",
          requirements: { paseo: ">=0.1.0" },
        },
        {
          id: "dup-same",
          clientBundle: "dup:s:timeline:false",
          requirements: { paseo: ">=0.1.0" },
        },
        { id: "blocked-1", clientBundle: "blocked:v1", requirements: { paseo: ">=0.1.0" } },
      ],
    },
    {
      name: "partial churn + replacePluginId + duplicate swap",
      serverId: "host-a",
      catalog: [
        ...makeChurnedCatalog(makeCatalog(200, 1), 2),
        {
          id: "dup-diff",
          clientBundle: "dup:c:timeline:false",
          requirements: { paseo: ">=0.1.0" },
        },
        { id: "dup-diff", clientBundle: "dup:b:timeline:true", requirements: { paseo: ">=0.1.0" } },
        {
          id: "dup-same",
          clientBundle: "dup:s:timeline:false",
          requirements: { paseo: ">=0.2.0" },
        },
      ],
      replacePluginId: "alpha-0003",
    },
  ];

  for (const step of steps) {
    basePublishes.length = 0;
    optPublishes.length = 0;

    const baseDisposals: string[] = [];
    activeDisposalLog = baseDisposals;
    const baseResult = baseReg.installCatalog(step.serverId, step.catalog, {
      client: daemonClient,
      audio,
      replacePluginId: step.replacePluginId,
    });

    const optDisposals: string[] = [];
    activeDisposalLog = optDisposals;
    const optResult = optReg.installCatalog(step.serverId, step.catalog, {
      client: daemonClient,
      audio,
      replacePluginId: step.replacePluginId,
    });
    activeDisposalLog = null;

    assert.deepEqual(optResult, baseResult, `return value mismatch on step: ${step.name}`);
    assert.deepEqual(optDisposals, baseDisposals, `disposal order mismatch on step: ${step.name}`);
    assert.deepEqual(
      optPublishes,
      basePublishes,
      `published snapshots mismatch on step: ${step.name}`,
    );
    assert.deepEqual(
      snapshotSummary(optReg.getSnapshot()),
      snapshotSummary(baseReg.getSnapshot()),
      `final snapshot mismatch on step: ${step.name}`,
    );
  }

  baseReg.removeHost("host-a");
  baseReg.removeHost("host-b");
  optReg.removeHost("host-a");
  optReg.removeHost("host-b");
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function benchCase(
  warmup: number,
  iterations: number,
  fn: () => void,
): { medianMs: number; meanMs: number } {
  for (let i = 0; i < warmup; i += 1) fn();
  const samples: number[] = [];
  for (let i = 0; i < iterations; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  const meanMs = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  return { medianMs: median(samples), meanMs };
}

function createRegistries() {
  const base = new BaselinePluginRegistry({
    localeSource: makeLocaleSource(),
    version: "0.21.1",
    createRuntime: () => ({}),
    isExecutionApproved: null,
  });
  const opt = new PluginRegistry({
    localeSource: makeLocaleSource(),
    version: "0.21.1",
    createRuntime: (() => ({})) as unknown as ConstructorParameters<
      typeof PluginRegistry
    >[0]["createRuntime"],
    isExecutionApproved: null,
  });
  return { base, opt };
}

verifyEquivalence();
console.log(
  "Equivalence checks passed (assert.deepEqual: return values, snapshots, disposal order).\n",
);

const sizes = [200, 500, 1000, 2000];

console.log("=== Scenario 1: Reconnect (unchanged catalog, installCatalog) ===");
for (const size of sizes) {
  const catalog = makeCatalog(size, 1);
  const { base, opt } = createRegistries();
  base.installCatalog("host-a", catalog, { client: daemonClient, audio });
  opt.installCatalog("host-a", catalog, { client: daemonClient, audio });

  const iterations = size >= 2000 ? 7 : size >= 1000 ? 11 : 15;
  const baseTiming = benchCase(2, iterations, () => {
    base.installCatalog("host-a", catalog, { client: daemonClient, audio });
  });
  const optTiming = benchCase(2, iterations, () => {
    opt.installCatalog("host-a", catalog, { client: daemonClient, audio });
  });
  assert.deepEqual(snapshotSummary(opt.getSnapshot()), snapshotSummary(base.getSnapshot()));
  const speedup = baseTiming.medianMs / optTiming.medianMs;
  console.log(
    `P=${String(size).padStart(4)} | baseline=${baseTiming.medianMs.toFixed(3)}ms | optimized=${optTiming.medianMs.toFixed(3)}ms | speedup=${speedup.toFixed(2)}x`,
  );
  base.removeHost("host-a");
  opt.removeHost("host-a");
}

console.log(
  "\n=== Scenario 2: Partial churn (~5% removed, ~5% updated, ~5% added; installCatalog + 2x publish) ===",
);
for (const size of sizes) {
  const catalogA = makeCatalog(size, 1);
  const catalogB = makeChurnedCatalog(catalogA, 2);
  const { base, opt } = createRegistries();
  base.installCatalog("host-a", catalogA, { client: daemonClient, audio });
  opt.installCatalog("host-a", catalogA, { client: daemonClient, audio });

  const iterations = size >= 2000 ? 5 : size >= 1000 ? 9 : 13;
  let baseToggle = false;
  const baseTiming = benchCase(2, iterations, () => {
    baseToggle = !baseToggle;
    base.installCatalog("host-a", baseToggle ? catalogB : catalogA, {
      client: daemonClient,
      audio,
    });
  });
  let optToggle = false;
  const optTiming = benchCase(2, iterations, () => {
    optToggle = !optToggle;
    opt.installCatalog("host-a", optToggle ? catalogB : catalogA, {
      client: daemonClient,
      audio,
    });
  });
  assert.deepEqual(snapshotSummary(opt.getSnapshot()), snapshotSummary(base.getSnapshot()));
  const speedup = baseTiming.medianMs / optTiming.medianMs;
  console.log(
    `P=${String(size).padStart(4)} | baseline=${baseTiming.medianMs.toFixed(3)}ms | optimized=${optTiming.medianMs.toFixed(3)}ms | speedup=${speedup.toFixed(2)}x`,
  );
  base.removeHost("host-a");
  opt.removeHost("host-a");
}

console.log("\n=== Scenario 3: publish() (snapshot sort across P plugins) ===");
for (const size of sizes) {
  const catalogA = makeCatalog(Math.floor(size / 2), 1);
  const catalogB = makeCatalog(size - catalogA.length, 1);
  const { base, opt } = createRegistries();
  base.installCatalog("host-a", catalogA, { client: daemonClient, audio });
  base.installCatalog("host-b", catalogB, { client: daemonClient, audio });
  opt.installCatalog("host-a", catalogA, { client: daemonClient, audio });
  opt.installCatalog("host-b", catalogB, { client: daemonClient, audio });

  const optPublish = (opt as unknown as { publish: () => void }).publish.bind(opt);
  const iterations = size >= 2000 ? 11 : 17;
  const baseTiming = benchCase(3, iterations, () => {
    base.publish();
  });
  const optTiming = benchCase(3, iterations, () => {
    optPublish();
  });
  assert.deepEqual(snapshotSummary(opt.getSnapshot()), snapshotSummary(base.getSnapshot()));
  const speedup = baseTiming.medianMs / optTiming.medianMs;
  console.log(
    `P=${String(size).padStart(4)} | baseline=${baseTiming.medianMs.toFixed(3)}ms | optimized=${optTiming.medianMs.toFixed(3)}ms | speedup=${speedup.toFixed(2)}x`,
  );
  base.removeHost("host-a");
  base.removeHost("host-b");
  opt.removeHost("host-a");
  opt.removeHost("host-b");
}
