import assert from "node:assert/strict";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { mock } from "bun:test";
import { PluginTranslationRuntime } from "../paseo/packages/plugin/src/client/host.ts";
import type { CommandCenterContribution } from "../paseo/packages/app/src/command-center/contributions.ts";
import type {
  InstalledPlugin,
  PluginActionEntry,
} from "../paseo/packages/app/src/plugins/types.ts";
import type { PluginCommandCenterSource } from "../paseo/packages/app/src/plugins/command-center/contributions.ts";
import { pluginRegistryId } from "../paseo/packages/app/src/plugins/shortcuts/ids.ts";
import type { ShortcutKey } from "../paseo/packages/app/src/utils/format-shortcut.ts";

const appSrc = path.resolve(import.meta.dir, "../paseo/packages/app/src");

const iconCache = new Map<unknown, unknown>();
function mockPluginIconComponent(icon: unknown): unknown {
  let cached = iconCache.get(icon);
  if (!cached) {
    cached = function MockIcon() {
      return null;
    };
    iconCache.set(icon, cached);
  }
  return cached;
}

const ccIconCache = new Map<unknown, unknown>();
function mockGetCommandCenterIcon(component: unknown): unknown {
  let cached = ccIconCache.get(component);
  if (!cached) {
    cached = function MockCommandCenterIcon() {
      return null;
    };
    ccIconCache.set(component, cached);
  }
  return cached;
}

mock.module(path.join(appSrc, "command-center/icon.tsx"), () => ({
  getCommandCenterIcon: mockGetCommandCenterIcon,
}));
mock.module(path.join(appSrc, "plugins/icons.ts"), () => ({
  pluginIconComponent: mockPluginIconComponent,
}));
mock.module(path.join(appSrc, "plugins/actions.ts"), () => ({
  createPluginCapabilities: () => ({}),
  openPluginPanelFromLegacyCommand: () => {},
}));
mock.module(path.join(appSrc, "plugins/workspace-layout/index.ts"), () => ({
  pluginWorkspaceLayoutSource: () => ({ layout: () => ({}) }),
}));
mock.module(path.join(appSrc, "plugins/shortcuts/index.ts"), () => ({
  pluginRegistryId,
}));

const { buildPluginCommandCenterContributions } =
  await import("../paseo/packages/app/src/plugins/command-center/contributions.ts");

function baselineShortcutKeysOrNothing(keys: ShortcutKey[][] | null): {
  shortcutKeys?: ShortcutKey[][];
} {
  return keys ? { shortcutKeys: keys } : {};
}

/** Exact pre-optimization `buildPluginCommandCenterContributions` baseline. */
function baselineBuildPluginCommandCenterContributions(
  source: PluginCommandCenterSource,
): CommandCenterContribution[] {
  const contributions: CommandCenterContribution[] = [];
  for (const plugin of source.plugins) {
    for (const [rank, item] of plugin.commandCenterItems.entries()) {
      if ("action" in item) {
        const action = plugin.actions.find((candidate) => candidate.id === item.action);
        if (!action) continue;
        if (action.context === "workspace" && !source.workspaceId) continue;
        if (action.context === "agent" && (!source.workspaceId || !source.agentId)) continue;
        const actionId = pluginRegistryId(plugin.id, action.id);
        if (!source.canDispatch(actionId)) continue;
        contributions.push({
          id: `${plugin.id}:${item.id}`,
          group: `plugin:${plugin.id}`,
          groupRank: 5,
          rank,
          keywords: item.keywords ?? [],
          visibility: "always",
          presentation: {
            kind: "action",
            title: plugin.i18n.resolve(action.title, plugin.locale),
            sectionTitle: source.pluginName(plugin.id),
            ...(action.icon !== undefined
              ? {
                  icon: mockGetCommandCenterIcon(
                    mockPluginIconComponent(action.icon),
                  ) as CommandCenterContribution["presentation"]["icon"],
                }
              : {}),
            ...baselineShortcutKeysOrNothing(source.shortcutKeys(actionId)),
          },
          run: () => source.dispatch(actionId),
        });
        continue;
      }
      if (item.context === "workspace" && !source.workspaceId) continue;
      if (item.context === "agent" && (!source.workspaceId || !source.agentId)) continue;
      const run = async () => {};
      contributions.push({
        id: `${plugin.id}:${item.id}`,
        group: `plugin:${plugin.id}`,
        groupRank: 5,
        rank,
        keywords: item.keywords ?? [],
        visibility: "always",
        presentation: {
          kind: "action",
          title: plugin.i18n.resolve(item.title, plugin.locale),
          sectionTitle: source.pluginName(plugin.id),
          icon: mockGetCommandCenterIcon(
            mockPluginIconComponent(item.icon),
          ) as CommandCenterContribution["presentation"]["icon"],
        },
        run,
      });
    }
  }
  return contributions;
}

const ICONS = ["Scan", "Folder", "Search", "Terminal", "GitBranch", "FileText"] as const;
const CONTEXTS = ["global", "workspace", "agent"] as const;

function buildPlugins(options: {
  pluginCount: number;
  actionsPerPlugin: number;
  itemsPerPlugin: number;
}): InstalledPlugin[] {
  const plugins: InstalledPlugin[] = [];
  const sharedI18n = new PluginTranslationRuntime({
    getLocale: () => "en",
    subscribe: () => () => {},
  });

  for (let p = 0; p < options.pluginCount; p++) {
    const pluginId = `plugin-${String(p).padStart(2, "0")}`;
    const actions: PluginActionEntry[] = [];
    for (let a = 0; a < options.actionsPerPlugin; a++) {
      // Introduce occasional duplicate action IDs to verify first-match preservation.
      const id = a > 0 && a % 97 === 0 ? `action-${a - 97}` : `action-${a}`;
      actions.push({
        id,
        title: `Plugin ${p} Action ${a}`,
        ...(a % 5 !== 0 ? { icon: ICONS[a % ICONS.length] } : {}),
        context: CONTEXTS[a % CONTEXTS.length]!,
      });
    }

    const commandCenterItems: InstalledPlugin["commandCenterItems"] = [];
    for (let i = 0; i < options.itemsPerPlugin; i++) {
      if (i % 15 === 0) {
        commandCenterItems.push({
          id: `legacy-${i}`,
          title: `Legacy ${p}-${i}`,
          icon: ICONS[i % ICONS.length]!,
          context: CONTEXTS[i % CONTEXTS.length]!,
          keywords: [`legacy-${i}`],
          onSelect: () => {},
        });
      } else if (i % 23 === 0) {
        commandCenterItems.push({
          id: `missing-${i}`,
          action: `nonexistent-${i}`,
        });
      } else {
        // Reverse-biased lookup index so linear scan hits the tail of `plugin.actions` regularly.
        const actionIdx = options.actionsPerPlugin - 1 - (i % options.actionsPerPlugin);
        commandCenterItems.push({
          id: `item-${i}`,
          action: `action-${actionIdx}`,
          ...(i % 2 === 0 ? { keywords: [`kw-${p}-${i}`] } : {}),
        });
      }
    }

    plugins.push({
      id: pluginId,
      serverId: "host-1",
      clientBundle: "bundle",
      lifetime: new AbortController(),
      locale: "en",
      i18n: sharedI18n,
      actions,
      commandCenterItems,
    } as unknown as InstalledPlugin);
  }
  return plugins;
}

function buildSource(plugins: readonly InstalledPlugin[]): PluginCommandCenterSource {
  const names = new Map(plugins.map((p, idx) => [p.id, `Plugin Display ${idx}`]));
  return {
    plugins,
    state: {
      subscribe: () => () => {},
      getSnapshot: () => ({ workspaces: [], agents: [], projects: [], terminals: [] }),
      getProject: () => null,
      getTerminal: () => null,
      getWorkspace: () => null,
      getAgent: () => null,
    },
    workspaceId: "ws-1",
    agentId: "agent-1",
    navigation: {
      openSettings() {},
      openSurface() {},
      openWorkspacePanel() {},
      openAgentPanel() {},
    },
    reportError() {},
    pluginName: (pluginId) => names.get(pluginId) ?? pluginId,
    shortcutKeys: (actionId) => (actionId.endsWith("0") ? [["mod", "shift", "p"]] : null),
    canDispatch: (actionId) => !actionId.endsWith("9"),
    dispatch() {},
  };
}

function normalizeContributions(rows: readonly CommandCenterContribution[]) {
  return rows.map(({ run: _run, presentation, ...rest }) => ({
    ...rest,
    presentation,
    presentationKeys: Object.keys(presentation).sort(),
  }));
}

function measureMedianMs(runs: number, fn: () => unknown): number {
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
  pluginCount: number;
  actionsPerPlugin: number;
  itemsPerPlugin: number;
  coldActionsArray?: boolean;
  warmupRuns: number;
  runs: number;
}

const scenarios: Scenario[] = [
  {
    name: "20 plugins x 200 actions/items (warm WeakMap)",
    pluginCount: 20,
    actionsPerPlugin: 200,
    itemsPerPlugin: 200,
    warmupRuns: 3,
    runs: 15,
  },
  {
    name: "20 plugins x 500 actions/items (warm WeakMap)",
    pluginCount: 20,
    actionsPerPlugin: 500,
    itemsPerPlugin: 500,
    warmupRuns: 3,
    runs: 11,
  },
  {
    name: "20 plugins x 1,000 actions/items (warm WeakMap)",
    pluginCount: 20,
    actionsPerPlugin: 1_000,
    itemsPerPlugin: 1_000,
    warmupRuns: 2,
    runs: 9,
  },
  {
    name: "20 plugins x 1,000 actions/items (cold WeakMap, fresh actions arrays)",
    pluginCount: 20,
    actionsPerPlugin: 1_000,
    itemsPerPlugin: 1_000,
    coldActionsArray: true,
    warmupRuns: 2,
    runs: 9,
  },
];

console.log(
  "App plugin command-center buildPluginCommandCenterContributions benchmark (baseline vs optimized)\n",
);

for (const scenario of scenarios) {
  const plugins = buildPlugins({
    pluginCount: scenario.pluginCount,
    actionsPerPlugin: scenario.actionsPerPlugin,
    itemsPerPlugin: scenario.itemsPerPlugin,
  });
  const source = buildSource(plugins);

  const baselineResult = baselineBuildPluginCommandCenterContributions(source);
  const optimizedResult = buildPluginCommandCenterContributions(source);
  assert.deepEqual(
    normalizeContributions(optimizedResult),
    normalizeContributions(baselineResult),
    `Equivalence mismatch for scenario: ${scenario.name}`,
  );

  for (let i = 1; i < scenario.warmupRuns; i++) {
    baselineBuildPluginCommandCenterContributions(source);
    buildPluginCommandCenterContributions(source);
  }

  const baselineMs = measureMedianMs(scenario.runs, () =>
    baselineBuildPluginCommandCenterContributions(source),
  );
  const optimizedMs = measureMedianMs(scenario.runs, () => {
    if (scenario.coldActionsArray) {
      const freshPlugins = plugins.map((plugin) => ({
        ...plugin,
        actions: plugin.actions.slice(),
      }));
      return buildPluginCommandCenterContributions({ ...source, plugins: freshPlugins });
    }
    return buildPluginCommandCenterContributions(source);
  });

  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);
  console.log(
    `${scenario.name}: rows=${optimizedResult.length} baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
  );
}
