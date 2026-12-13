import assert from "node:assert/strict";
import type { WorkspaceScriptPayload } from "@getpaseo/protocol/messages";
import type { PaseoConfig } from "@getpaseo/protocol/paseo-config-schema";
import type { ScriptHealthState } from "../paseo/packages/server/src/server/script-health-monitor.ts";
import { buildWorkspaceScriptPayloads } from "../paseo/packages/server/src/server/script-status-projection.ts";
import {
  buildServiceTunnelExposureId,
  toWorkspaceScriptTunnel,
  type TunnelExposure,
  type TunnelManager,
} from "../paseo/packages/server/src/server/tunnels/index.ts";
import { WorkspaceScriptRuntimeStore } from "../paseo/packages/server/src/server/workspace-script-runtime-store.ts";
import { getScriptConfigs, isServiceScript } from "../paseo/packages/server/src/utils/worktree.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation of buildWorkspaceScriptPayloads
// ---------------------------------------------------------------------------

interface BaselineOptions {
  workspaceId: string;
  paseoConfig: PaseoConfig | null;
  runtimeStore: WorkspaceScriptRuntimeStore;
  tunnelManager?: Pick<TunnelManager, "getExposure"> | null;
  resolveHealth?: (scriptName: string) => ScriptHealthState | null;
}

type RuntimeEntry = ReturnType<WorkspaceScriptRuntimeStore["listForWorkspace"]>[number];

interface BaselineBuildPayloadContext {
  workspaceId: string;
  tunnelManager?: Pick<TunnelManager, "getExposure"> | null;
  resolveHealth?: (scriptName: string) => ScriptHealthState | null;
}

function baselineToWireHealth(health: ScriptHealthState | null): WorkspaceScriptPayload["health"] {
  if (health === "pending" || health === null) {
    return null;
  }
  return health;
}

function baselineSortPayloads(payloads: WorkspaceScriptPayload[]): WorkspaceScriptPayload[] {
  return payloads.sort((left, right) =>
    left.scriptName.localeCompare(right.scriptName, undefined, {
      numeric: true,
      sensitivity: "base",
    }),
  );
}

function baselineProjectServiceTunnel(
  ctx: BaselineBuildPayloadContext,
  scriptName: string,
): {
  tunnel: NonNullable<WorkspaceScriptPayload["tunnel"]> | null;
  activeReadyTunnelUrl: string | null;
} {
  const exposure =
    ctx.tunnelManager?.getExposure(buildServiceTunnelExposureId(ctx.workspaceId, scriptName)) ??
    null;
  if (!exposure) {
    return { tunnel: null, activeReadyTunnelUrl: null };
  }
  return {
    tunnel: toWorkspaceScriptTunnel(exposure),
    activeReadyTunnelUrl: exposure.state === "ready" ? exposure.url : null,
  };
}

function baselineBuildConfiguredPlainScriptPayload(
  scriptName: string,
  runtimeEntry: RuntimeEntry | null,
): WorkspaceScriptPayload {
  return {
    scriptName,
    type: "script",
    hostname: scriptName,
    port: null,
    localProxyUrl: null,
    publicProxyUrl: null,
    proxyUrl: null,
    tunnel: null,
    lifecycle: runtimeEntry?.lifecycle ?? "stopped",
    health: null,
    exitCode: runtimeEntry?.exitCode ?? null,
    terminalId: runtimeEntry?.terminalId ?? null,
  };
}

function baselineBuildConfiguredScriptPayload(
  scriptName: string,
  config: ReturnType<typeof getScriptConfigs> extends Map<string, infer V> ? V : never,
  runtimeEntry: RuntimeEntry | null,
  ctx: BaselineBuildPayloadContext,
): WorkspaceScriptPayload {
  if (!isServiceScript(config)) {
    return baselineBuildConfiguredPlainScriptPayload(scriptName, runtimeEntry);
  }

  const lifecycle = runtimeEntry?.lifecycle ?? "stopped";
  const isRunning = lifecycle === "running";
  const configuredPort = config.port ?? null;
  const port = isRunning ? (runtimeEntry?.port ?? configuredPort) : configuredPort;
  const { tunnel, activeReadyTunnelUrl } = isRunning
    ? baselineProjectServiceTunnel(ctx, scriptName)
    : { tunnel: null, activeReadyTunnelUrl: null };

  return {
    scriptName,
    type: "service",
    hostname: scriptName,
    port,
    localProxyUrl: null,
    publicProxyUrl: activeReadyTunnelUrl,
    proxyUrl: activeReadyTunnelUrl,
    tunnel,
    lifecycle,
    health: isRunning ? baselineToWireHealth(ctx.resolveHealth?.(scriptName) ?? null) : null,
    exitCode: runtimeEntry?.exitCode ?? null,
    terminalId: runtimeEntry?.terminalId ?? null,
  };
}

function baselineBuildOrphanRuntimePayload(
  runtimeEntry: RuntimeEntry,
  ctx: BaselineBuildPayloadContext,
): WorkspaceScriptPayload {
  const isService = runtimeEntry.type === "service";
  const port = isService ? (runtimeEntry.port ?? null) : null;
  const { tunnel, activeReadyTunnelUrl } = isService
    ? baselineProjectServiceTunnel(ctx, runtimeEntry.scriptName)
    : { tunnel: null, activeReadyTunnelUrl: null };

  return {
    scriptName: runtimeEntry.scriptName,
    type: runtimeEntry.type,
    hostname: runtimeEntry.scriptName,
    port,
    localProxyUrl: null,
    publicProxyUrl: isService ? activeReadyTunnelUrl : null,
    proxyUrl: isService ? activeReadyTunnelUrl : null,
    tunnel: isService ? tunnel : null,
    lifecycle: runtimeEntry.lifecycle,
    health:
      isService && port !== null
        ? baselineToWireHealth(ctx.resolveHealth?.(runtimeEntry.scriptName) ?? null)
        : null,
    exitCode: runtimeEntry.exitCode,
    terminalId: runtimeEntry.terminalId,
  };
}

function baselineBuildWorkspaceScriptPayloads(options: BaselineOptions): WorkspaceScriptPayload[] {
  const workspaceId = options.workspaceId;
  const scriptConfigs = getScriptConfigs(options.paseoConfig);
  const runtimeEntries = new Map(
    options.runtimeStore
      .listForWorkspace(workspaceId)
      .map((entry) => [entry.scriptName, entry] as const),
  );
  const ctx: BaselineBuildPayloadContext = {
    workspaceId,
    tunnelManager: options.tunnelManager,
    resolveHealth: options.resolveHealth,
  };

  const payloads: WorkspaceScriptPayload[] = [];

  for (const [scriptName, config] of scriptConfigs.entries()) {
    const runtimeEntry = runtimeEntries.get(scriptName) ?? null;
    payloads.push(baselineBuildConfiguredScriptPayload(scriptName, config, runtimeEntry, ctx));
  }

  for (const runtimeEntry of runtimeEntries.values()) {
    if (scriptConfigs.has(runtimeEntry.scriptName) || runtimeEntry.lifecycle !== "running") {
      continue;
    }
    payloads.push(baselineBuildOrphanRuntimePayload(runtimeEntry, ctx));
  }

  return baselineSortPayloads(payloads);
}

// ---------------------------------------------------------------------------
// Fixture generator & paired benchmark harness
// ---------------------------------------------------------------------------

interface Scenario {
  name: string;
  configuredScripts: number;
  orphanScripts: number;
  withTunnels: boolean;
  warmup: number;
  runs: number;
}

function healthStateForIndex(index: number): ScriptHealthState {
  if (index % 9 === 0) return "pending";
  if (index % 6 === 0) return "unhealthy";
  return "healthy";
}

function populateOrphanScripts(
  workspaceId: string,
  orphanScripts: number,
  runtimeStore: WorkspaceScriptRuntimeStore,
  healthMap: Map<string, ScriptHealthState>,
): void {
  for (let i = 0; i < orphanScripts; i += 1) {
    const scriptName = `orphan-${(i * 29) % 50}-${i}`;
    const isService = i % 2 === 0;
    const isRunning = i % 4 !== 0;
    runtimeStore.set({
      workspaceId,
      scriptName,
      type: isService ? "service" : "script",
      lifecycle: isRunning ? "running" : "stopped",
      terminalId: `term-orphan-${i}`,
      exitCode: isRunning ? null : 1,
      port: isService ? 6000 + i : undefined,
    });
    if (isService && isRunning) {
      healthMap.set(scriptName, "healthy");
    }
  }
}

function buildFixture(
  configuredScripts: number,
  orphanScripts: number,
  withTunnels: boolean,
): BaselineOptions {
  const workspaceId = `ws-bench-${configuredScripts}-${orphanScripts}`;
  const runtimeStore = new WorkspaceScriptRuntimeStore();
  const scripts: NonNullable<PaseoConfig["scripts"]> = {};
  const exposures = new Map<string, TunnelExposure>();
  const healthMap = new Map<string, ScriptHealthState>();

  const prefixes = ["api", "API", "worker", "Worker", "svc", "SVC", "lint", "test", "db", "web"];

  for (let i = 0; i < configuredScripts; i += 1) {
    const prefix = prefixes[i % prefixes.length]!;
    const numericSuffix = (i * 73 + 11) % Math.max(20, configuredScripts);
    const padded = i % 7 === 0 ? String(numericSuffix).padStart(4, "0") : String(numericSuffix);
    const scriptName = `${prefix}-${padded}-${i}`;
    const isService = i % 2 === 0;
    const isRunning = i % 3 === 0;

    scripts[scriptName] = isService
      ? { type: "service", command: `npm run ${scriptName}`, port: 3000 + (i % 500) }
      : { command: `npm run ${scriptName}` };

    if (i % 2 === 0 || isRunning) {
      runtimeStore.set({
        workspaceId,
        scriptName,
        type: isService ? "service" : "script",
        lifecycle: isRunning ? "running" : "stopped",
        terminalId: `term-${i}`,
        exitCode: isRunning ? null : 0,
        port: isService ? 4000 + (i % 500) : undefined,
      });
    }

    if (isService && isRunning) {
      healthMap.set(scriptName, healthStateForIndex(i));
      if (withTunnels && i % 4 === 0) {
        const id = buildServiceTunnelExposureId(workspaceId, scriptName);
        const ready = i % 8 === 0;
        exposures.set(id, {
          id,
          providerId: "cloudflared",
          state: ready ? "ready" : "connecting",
          url: ready ? `https://${scriptName}.trycloudflare.com` : null,
          stability: ready ? "ephemeral" : null,
          detail: null,
          error: null,
        });
      }
    }
  }

  populateOrphanScripts(workspaceId, orphanScripts, runtimeStore, healthMap);

  const tunnelManager: Pick<TunnelManager, "getExposure"> | null = withTunnels
    ? {
        getExposure(id: string) {
          return exposures.get(id) ?? null;
        },
      }
    : null;

  return {
    workspaceId,
    paseoConfig: { scripts },
    runtimeStore,
    tunnelManager,
    resolveHealth: (scriptName) => healthMap.get(scriptName) ?? null,
  };
}

function benchSync(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i += 1) fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

const scenarios: Scenario[] = [
  {
    name: "100 scripts (90 cfg + 10 orphan)",
    configuredScripts: 90,
    orphanScripts: 10,
    withTunnels: true,
    warmup: 5,
    runs: 25,
  },
  {
    name: "250 scripts (225 cfg + 25 orphan)",
    configuredScripts: 225,
    orphanScripts: 25,
    withTunnels: true,
    warmup: 5,
    runs: 21,
  },
  {
    name: "500 scripts (450 cfg + 50 orphan)",
    configuredScripts: 450,
    orphanScripts: 50,
    withTunnels: true,
    warmup: 3,
    runs: 15,
  },
  {
    name: "1,000 scripts (900 cfg + 100 orphan)",
    configuredScripts: 900,
    orphanScripts: 100,
    withTunnels: true,
    warmup: 3,
    runs: 11,
  },
  {
    name: "2,000 scripts (1800 cfg + 200 orphan)",
    configuredScripts: 1800,
    orphanScripts: 200,
    withTunnels: true,
    warmup: 2,
    runs: 9,
  },
];

console.log("Server Script Status Projection Benchmark (median ms)");
console.log("=".repeat(84));

for (const scenario of scenarios) {
  const fixture = buildFixture(
    scenario.configuredScripts,
    scenario.orphanScripts,
    scenario.withTunnels,
  );

  const baselineOut = baselineBuildWorkspaceScriptPayloads(fixture);
  const optimizedOut = buildWorkspaceScriptPayloads(fixture);
  assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

  const baseMs = benchSync(
    () => baselineBuildWorkspaceScriptPayloads(fixture),
    scenario.warmup,
    scenario.runs,
  );
  const optMs = benchSync(
    () => buildWorkspaceScriptPayloads(fixture),
    scenario.warmup,
    scenario.runs,
  );
  const speedup = baseMs / optMs;

  console.log(
    `${scenario.name.padEnd(38)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
  );
}
