import assert from "node:assert/strict";
import {
  isSessionServerInfoUnchanged,
  projectAgentMapWithOverlays,
  type Agent,
  type AgentOverlay,
  type DaemonServerInfo,
} from "../paseo/packages/app/src/stores/session-store";

// ---------------------------------------------------------------------------
// Baseline (pre-optimization) implementations for apples-to-apples comparison
// ---------------------------------------------------------------------------

function baselineDeepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!baselineDeepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (
      !Object.prototype.hasOwnProperty.call(b, key) ||
      !baselineDeepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])
    ) {
      return false;
    }
  }
  return true;
}

function baselinePreserveAgentFieldIdentity(previous: Agent | undefined, incoming: Agent): Agent {
  if (!previous || previous === incoming) return incoming;
  const next = { ...incoming };
  let changed = Object.keys(previous).length !== Object.keys(next).length;
  for (const key of Object.keys(next) as (keyof Agent)[]) {
    if (next[key] === previous[key]) continue;
    if (key in previous && baselineDeepEqual(next[key], previous[key])) {
      Object.assign(next, { [key]: previous[key] });
    } else {
      changed = true;
    }
  }
  return changed ? next : previous;
}

function baselineBuildServerBaseView(
  current: Map<string, Agent>,
  bases: Map<string, Agent>,
): Map<string, Agent> {
  let baseView = current;
  let copied = false;
  for (const [id, base] of bases) {
    if (!current.has(id)) continue;
    if (!copied) {
      baseView = new Map(current);
      copied = true;
    }
    baseView.set(id, base);
  }
  return baseView;
}

function baselineShouldDropOverlay(
  serverAgent: Agent | undefined,
  oldBase: Agent | undefined,
): serverAgent is undefined {
  if (!serverAgent) return true;
  if (serverAgent.archivedAt != null) return true;
  return oldBase !== undefined && serverAgent.provider !== oldBase.provider;
}

function baselineProjectAgentMapWithOverlays(input: {
  current: Map<string, Agent>;
  otherMap: Map<string, Agent>;
  updater: Map<string, Agent> | ((prev: Map<string, Agent>) => Map<string, Agent>);
  overlays: Map<string, AgentOverlay>;
  bases: Map<string, Agent>;
}): {
  agents: Map<string, Agent>;
  overlays: Map<string, AgentOverlay>;
  bases: Map<string, Agent>;
} | null {
  if (input.overlays.size === 0) {
    const next = typeof input.updater === "function" ? input.updater(input.current) : input.updater;
    return next === input.current
      ? null
      : { agents: next, overlays: input.overlays, bases: input.bases };
  }

  const baseView =
    typeof input.updater === "function"
      ? baselineBuildServerBaseView(input.current, input.bases)
      : input.current;
  const rawNext = typeof input.updater === "function" ? input.updater(baseView) : input.updater;
  if (rawNext === baseView) return null;

  const nextAgents = new Map(rawNext);
  let nextOverlays = input.overlays;
  let nextBases = input.bases;
  for (const [id, overlay] of input.overlays) {
    const serverAgent = rawNext.get(id);
    const oldBase = input.bases.get(id);
    if (baselineShouldDropOverlay(serverAgent, oldBase)) {
      if (!serverAgent && input.otherMap.has(id)) continue;
      if (oldBase && !input.current.has(id)) continue;
      if (nextOverlays === input.overlays) nextOverlays = new Map(input.overlays);
      if (nextBases === input.bases) nextBases = new Map(input.bases);
      nextOverlays.delete(id);
      nextBases.delete(id);
      continue;
    }
    if (nextBases === input.bases) nextBases = new Map(input.bases);
    nextBases.set(id, serverAgent);
    nextAgents.set(
      id,
      baselinePreserveAgentFieldIdentity(input.current.get(id), overlay(serverAgent)),
    );
  }
  return { agents: nextAgents, overlays: nextOverlays, bases: nextBases };
}

function baselineIsSessionServerInfoUnchanged(
  input: Parameters<typeof isSessionServerInfoUnchanged>[0],
): boolean {
  const { currentServerInfo } = input;
  if (!currentServerInfo) {
    return false;
  }
  const prevHostname = currentServerInfo.hostname?.trim() || null;
  const prevVersion = currentServerInfo.version?.trim() || null;
  const prevMachineKind = currentServerInfo.machineKind?.trim() || null;
  const permsEqual =
    currentServerInfo.permissions === input.nextPermissions ||
    (Boolean(currentServerInfo.permissions) &&
      Boolean(input.nextPermissions) &&
      currentServerInfo.permissions!.length === input.nextPermissions!.length &&
      currentServerInfo.permissions!.every(
        (permission, index) => permission === input.nextPermissions![index],
      ));
  return (
    currentServerInfo.serverId === input.nextServerId &&
    prevHostname === input.nextHostname &&
    prevVersion === input.nextVersion &&
    prevMachineKind === input.nextMachineKind &&
    currentServerInfo.desktopManaged === input.nextDesktopManaged &&
    currentServerInfo.passwordConfigured === input.nextPasswordConfigured &&
    currentServerInfo.passwordManagedByEnv === input.nextPasswordManagedByEnv &&
    currentServerInfo.localCredentialAuth === input.nextLocalCredentialAuth &&
    permsEqual &&
    JSON.stringify(currentServerInfo.capabilities ?? null) ===
      JSON.stringify(input.nextCapabilities ?? null) &&
    JSON.stringify(currentServerInfo.features ?? null) === JSON.stringify(input.nextFeatures ?? null)
  );
}

// ---------------------------------------------------------------------------
// Fixtures & helpers
// ---------------------------------------------------------------------------

const EPOCH = new Date(0);
const SHARED_CAPS = {
  supportsStreaming: true,
  supportsSessionPersistence: true,
  supportsDynamicModes: false,
  supportsMcpServers: false,
  supportsReasoningStream: false,
  supportsToolInvocations: false,
};
const SHARED_TURN = { phase: "idle" as const, cancellationRequestId: null };
const SHARED_EMPTY_MODES: Agent["availableModes"] = [];
const SHARED_EMPTY_PERMS: Agent["pendingPermissions"] = [];
const SHARED_EMPTY_LABELS: Agent["labels"] = {};

function makeAgent(id: string, title: string | null = null): Agent {
  return {
    serverId: "srv-bench",
    id,
    provider: "codex",
    status: "idle",
    turn: SHARED_TURN,
    createdAt: EPOCH,
    updatedAt: EPOCH,
    lastUserMessageAt: null,
    lastActivityAt: EPOCH,
    capabilities: SHARED_CAPS,
    currentModeId: null,
    availableModes: SHARED_EMPTY_MODES,
    pendingPermissions: SHARED_EMPTY_PERMS,
    persistence: null,
    title,
    cwd: "/repo",
    model: null,
    thinkingOptionId: "low",
    parentAgentId: null,
    labels: SHARED_EMPTY_LABELS,
  };
}

function buildAgentFixture(count: number, overlayCount: number): {
  current: Map<string, Agent>;
  overlays: Map<string, AgentOverlay>;
  bases: Map<string, Agent>;
} {
  const current = new Map<string, Agent>();
  const overlays = new Map<string, AgentOverlay>();
  const bases = new Map<string, Agent>();

  for (let i = 0; i < count; i += 1) {
    const id = `agent-${i}`;
    const agent = makeAgent(id, `title-${i}`);
    if (i < overlayCount) {
      const overlay: AgentOverlay = (a) => ({ ...a, thinkingOptionId: "high" });
      overlays.set(id, overlay);
      bases.set(id, agent);
      current.set(id, overlay(agent));
    } else {
      current.set(id, agent);
    }
  }

  return { current, overlays, bases };
}

function makeServerInfoFixture(): DaemonServerInfo {
  return {
    serverId: "srv-bench-1",
    hostname: "devbox.local",
    version: "0.20.2",
    machineKind: "cloud",
    desktopManaged: false,
    passwordConfigured: true,
    passwordManagedByEnv: false,
    localCredentialAuth: true,
    permissions: ["daemon.manage", "access.manage"],
    capabilities: {
      voice: {
        dictation: { enabled: true, reason: "" },
        voice: { enabled: false, reason: "voice provider not configured" },
      },
    },
    features: {
      agentRequestReceipts: true,
      workspaceRequestReceipts: true,
      creationLifecycle: true,
      hubAgentRpc: true,
      internalAgents: true,
      internalWorkspaces: true,
      backgroundWorkspaces: true,
      backgroundAgents: true,
      providersSnapshot: true,
      connectedHosts: true,
      hostMultiplexing: true,
      usageSetting: true,
      usageSources: true,
      daemonToolsConfig: true,
      providerInstallation: true,
      directorySync: true,
      workspaceLabels: true,
      terminalCollection: true,
      workspaceBaseBranch: true,
      checkoutWorktreeList: true,
      worktreeRefActions: true,
      workspaceSetupRun: true,
      workspaceTerminals: true,
      checkoutForgeSetAutoMerge: true,
      forgeCheckDetails: true,
      forgeSearch: true,
      tailscale: false,
      connectedClients: true,
      daemonConfigReload: true,
      daemonPasswordManagement: true,
      speechSettings: true,
      pushNotificationPreferences: true,
      plugins: true,
      pluginManagement: true,
      pluginLogs: true,
      pluginGitManagement: true,
      pluginRegistry: true,
      pluginRegistryScorecards: true,
      pluginThemes: true,
      pluginSettings: true,
      pluginTimelineItems: true,
      pluginSubscriptions: true,
      pluginNotifications: true,
      tunnelProviders: true,
      workspaceScriptTunnels: true,
      frameCodecs: ["zstd", "gzip"],
    },
  };
}

function cloneServerInfoInput(
  currentServerInfo: DaemonServerInfo,
  overrides?: Partial<Parameters<typeof isSessionServerInfoUnchanged>[0]>,
): Parameters<typeof isSessionServerInfoUnchanged>[0] {
  return {
    currentServerInfo,
    nextServerId: currentServerInfo.serverId,
    nextHostname: currentServerInfo.hostname,
    nextVersion: currentServerInfo.version,
    nextMachineKind: currentServerInfo.machineKind ?? null,
    nextDesktopManaged: currentServerInfo.desktopManaged,
    nextPasswordConfigured: currentServerInfo.passwordConfigured,
    nextPasswordManagedByEnv: currentServerInfo.passwordManagedByEnv,
    nextLocalCredentialAuth: currentServerInfo.localCredentialAuth,
    nextPermissions: currentServerInfo.permissions
      ? [...currentServerInfo.permissions]
      : undefined,
    nextCapabilities: currentServerInfo.capabilities
      ? {
          voice: currentServerInfo.capabilities.voice
            ? {
                dictation: { ...currentServerInfo.capabilities.voice.dictation },
                voice: { ...currentServerInfo.capabilities.voice.voice },
              }
            : undefined,
        }
      : undefined,
    nextFeatures: currentServerInfo.features
      ? {
          ...currentServerInfo.features,
          frameCodecs: currentServerInfo.features.frameCodecs
            ? [...currentServerInfo.features.frameCodecs]
            : undefined,
        }
      : undefined,
    ...overrides,
  };
}

function forceGC(): void {
  if (typeof Bun !== "undefined" && typeof Bun.gc === "function") {
    Bun.gc(true);
  }
}

function formatRatio(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "inf";
  return `${(beforeMs / afterMs).toFixed(2)}x`;
}

// ---------------------------------------------------------------------------
// 1. Exact equivalence assertions
// ---------------------------------------------------------------------------
{
  const fixture = buildAgentFixture(100, 3);
  const emptyOther = new Map<string, Agent>();

  // Unrelated update (with changedAgentId)
  const targetId = "agent-50";
  const updater = (prev: Map<string, Agent>) => {
    const existing = prev.get(targetId)!;
    const next = new Map(prev);
    next.set(targetId, { ...existing, title: "updated-50" });
    return next;
  };
  const baseRes = baselineProjectAgentMapWithOverlays({
    current: fixture.current,
    otherMap: emptyOther,
    updater,
    overlays: fixture.overlays,
    bases: fixture.bases,
  });
  const optRes = projectAgentMapWithOverlays({
    current: fixture.current,
    otherMap: emptyOther,
    updater,
    overlays: fixture.overlays,
    bases: fixture.bases,
    changedAgentId: targetId,
  });
  assert.ok(baseRes && optRes);
  assert.equal(optRes.agents.size, baseRes.agents.size);
  assert.deepEqual([...optRes.agents.entries()], [...baseRes.agents.entries()]);
  assert.deepEqual([...optRes.bases.entries()], [...baseRes.bases.entries()]);
  assert.equal(optRes.overlays.size, baseRes.overlays.size);
  assert.equal(optRes.agents.get("agent-0"), fixture.current.get("agent-0"));
  assert.equal(optRes.bases, fixture.bases);

  // Overlaid agent update
  const overlaidUpdater = (prev: Map<string, Agent>) => {
    const existing = prev.get("agent-0")!;
    assert.equal(existing.thinkingOptionId, "low");
    const next = new Map(prev);
    next.set("agent-0", { ...existing, title: "updated-0" });
    return next;
  };
  const baseOverlaidRes = baselineProjectAgentMapWithOverlays({
    current: fixture.current,
    otherMap: emptyOther,
    updater: overlaidUpdater,
    overlays: fixture.overlays,
    bases: fixture.bases,
  });
  const optOverlaidRes = projectAgentMapWithOverlays({
    current: fixture.current,
    otherMap: emptyOther,
    updater: overlaidUpdater,
    overlays: fixture.overlays,
    bases: fixture.bases,
    changedAgentId: "agent-0",
  });
  assert.ok(baseOverlaidRes && optOverlaidRes);
  assert.deepEqual([...optOverlaidRes.agents.entries()], [...baseOverlaidRes.agents.entries()]);
  assert.deepEqual([...optOverlaidRes.bases.entries()], [...baseOverlaidRes.bases.entries()]);

  // No-op update
  const noopResBase = baselineProjectAgentMapWithOverlays({
    current: fixture.current,
    otherMap: emptyOther,
    updater: (prev) => prev,
    overlays: fixture.overlays,
    bases: fixture.bases,
  });
  const noopResOpt = projectAgentMapWithOverlays({
    current: fixture.current,
    otherMap: emptyOther,
    updater: (prev) => prev,
    overlays: fixture.overlays,
    bases: fixture.bases,
  });
  assert.equal(noopResBase, null);
  assert.equal(noopResOpt, null);

  // Server-info equality equivalence
  const serverInfo = makeServerInfoFixture();
  const cases = [
    cloneServerInfoInput(serverInfo),
    cloneServerInfoInput(serverInfo, { nextVersion: "0.20.3" }),
    cloneServerInfoInput(serverInfo, { nextPermissions: ["daemon.manage"] }),
    cloneServerInfoInput(serverInfo, {
      nextCapabilities: {
        voice: {
          dictation: { enabled: false, reason: "off" },
          voice: { enabled: false, reason: "voice provider not configured" },
        },
      },
    }),
    cloneServerInfoInput(serverInfo, {
      nextFeatures: { ...serverInfo.features, plugins: false },
    }),
    cloneServerInfoInput(serverInfo, {
      nextFeatures: { ...serverInfo.features, frameCodecs: ["gzip", "zstd"] },
    }),
    cloneServerInfoInput(serverInfo, { nextCapabilities: undefined }),
    cloneServerInfoInput(serverInfo, { nextFeatures: undefined }),
  ];
  for (const testCase of cases) {
    assert.equal(
      isSessionServerInfoUnchanged(testCase),
      baselineIsSessionServerInfoUnchanged(testCase),
    );
  }
}
console.log("Equivalence assertions passed.");

// ---------------------------------------------------------------------------
// 2. Benchmark: projectAgentMapWithOverlays (100k & 500k agents, with changedAgentId)
// ---------------------------------------------------------------------------
for (const { agentCount, updates } of [
  { agentCount: 100_000, updates: 40 },
  { agentCount: 500_000, updates: 10 },
]) {
  const emptyOther = new Map<string, Agent>();
  const baseFixture = buildAgentFixture(agentCount, 5);
  const optFixture = buildAgentFixture(agentCount, 5);

  forceGC();
  let curBase = baseFixture.current;
  let basesBase = baseFixture.bases;
  let overlaysBase = baseFixture.overlays;
  const t0 = performance.now();
  for (let i = 0; i < updates; i += 1) {
    const targetId = `agent-${10 + i}`;
    const res = baselineProjectAgentMapWithOverlays({
      current: curBase,
      otherMap: emptyOther,
      updater: (prev) => {
        const existing = prev.get(targetId)!;
        const next = new Map(prev);
        next.set(targetId, { ...existing, title: `v-${i}` });
        return next;
      },
      overlays: overlaysBase,
      bases: basesBase,
    })!;
    curBase = res.agents;
    basesBase = res.bases;
    overlaysBase = res.overlays;
  }
  const baselineMs = performance.now() - t0;

  forceGC();
  let curOpt = optFixture.current;
  let basesOpt = optFixture.bases;
  let overlaysOpt = optFixture.overlays;
  const t1 = performance.now();
  for (let i = 0; i < updates; i += 1) {
    const targetId = `agent-${10 + i}`;
    const res = projectAgentMapWithOverlays({
      current: curOpt,
      otherMap: emptyOther,
      updater: (prev) => {
        const existing = prev.get(targetId)!;
        const next = new Map(prev);
        next.set(targetId, { ...existing, title: `v-${i}` });
        return next;
      },
      overlays: overlaysOpt,
      bases: basesOpt,
      changedAgentId: targetId,
    })!;
    curOpt = res.agents;
    basesOpt = res.bases;
    overlaysOpt = res.overlays;
  }
  const optimizedMs = performance.now() - t1;

  assert.equal(curOpt.size, curBase.size);
  assert.equal(curOpt.get("agent-0")?.thinkingOptionId, "high");
  assert.equal(curOpt.get(`agent-${10 + updates - 1}`)?.title, `v-${updates - 1}`);

  console.log(
    `[overlay projection w/ changedAgentId | ${agentCount.toLocaleString()} agents x ${updates} updates] ` +
      `baseline=${baselineMs.toFixed(1)}ms, optimized=${optimizedMs.toFixed(1)}ms (${formatRatio(baselineMs, optimizedMs)})`,
  );
}

// ---------------------------------------------------------------------------
// 3. Benchmark: projectAgentMapWithOverlays (100k agents, WITHOUT changedAgentId: cached base view & no-ops)
// ---------------------------------------------------------------------------
{
  const agentCount = 100_000;
  const updates = 30;
  const emptyOther = new Map<string, Agent>();
  const baseFixture = buildAgentFixture(agentCount, 5);
  const optFixture = buildAgentFixture(agentCount, 5);

  // Warm cached base view once (simulates setAgentOverlay populating cache)
  const warm = projectAgentMapWithOverlays({
    current: optFixture.current,
    otherMap: emptyOther,
    updater: (prev) => prev,
    overlays: optFixture.overlays,
    bases: optFixture.bases,
  });
  assert.equal(warm, null);

  forceGC();
  const t0 = performance.now();
  for (let i = 0; i < updates; i += 1) {
    const res = baselineProjectAgentMapWithOverlays({
      current: baseFixture.current,
      otherMap: emptyOther,
      updater: (prev) => prev,
      overlays: baseFixture.overlays,
      bases: baseFixture.bases,
    });
    assert.equal(res, null);
  }
  const baselineNoopMs = performance.now() - t0;

  forceGC();
  const t1 = performance.now();
  for (let i = 0; i < updates; i += 1) {
    const res = projectAgentMapWithOverlays({
      current: optFixture.current,
      otherMap: emptyOther,
      updater: (prev) => prev,
      overlays: optFixture.overlays,
      bases: optFixture.bases,
    });
    assert.equal(res, null);
  }
  const optimizedNoopMs = performance.now() - t1;

  console.log(
    `[overlay projection no-op w/o changedAgentId | ${agentCount.toLocaleString()} agents x ${updates} calls] ` +
      `baseline=${baselineNoopMs.toFixed(1)}ms, optimized=${optimizedNoopMs.toFixed(3)}ms (${formatRatio(baselineNoopMs, optimizedNoopMs)})`,
  );

  // Repeated unrelated updates WITHOUT changedAgentId (cached base view eliminates buildServerBaseView)
  forceGC();
  let curBase = baseFixture.current;
  let basesBase = baseFixture.bases;
  let overlaysBase = baseFixture.overlays;
  const t2 = performance.now();
  for (let i = 0; i < updates; i += 1) {
    const targetId = `agent-${10 + i}`;
    const res = baselineProjectAgentMapWithOverlays({
      current: curBase,
      otherMap: emptyOther,
      updater: (prev) => {
        const existing = prev.get(targetId)!;
        const next = new Map(prev);
        next.set(targetId, { ...existing, title: `u-${i}` });
        return next;
      },
      overlays: overlaysBase,
      bases: basesBase,
    })!;
    curBase = res.agents;
    basesBase = res.bases;
    overlaysBase = res.overlays;
  }
  const baselineMutMs = performance.now() - t2;

  forceGC();
  let curOpt = optFixture.current;
  let basesOpt = optFixture.bases;
  let overlaysOpt = optFixture.overlays;
  const t3 = performance.now();
  for (let i = 0; i < updates; i += 1) {
    const targetId = `agent-${10 + i}`;
    const res = projectAgentMapWithOverlays({
      current: curOpt,
      otherMap: emptyOther,
      updater: (prev) => {
        const existing = prev.get(targetId)!;
        const next = new Map(prev);
        next.set(targetId, { ...existing, title: `u-${i}` });
        return next;
      },
      overlays: overlaysOpt,
      bases: basesOpt,
    })!;
    curOpt = res.agents;
    basesOpt = res.bases;
    overlaysOpt = res.overlays;
  }
  const optimizedMutMs = performance.now() - t3;

  assert.equal(curOpt.get("agent-0")?.thinkingOptionId, "high");
  console.log(
    `[overlay projection w/o changedAgentId | ${agentCount.toLocaleString()} agents x ${updates} updates] ` +
      `baseline=${baselineMutMs.toFixed(1)}ms, optimized=${optimizedMutMs.toFixed(1)}ms (${formatRatio(baselineMutMs, optimizedMutMs)})`,
  );
}

// ---------------------------------------------------------------------------
// 4. Benchmark: isSessionServerInfoUnchanged (100k checks)
// ---------------------------------------------------------------------------
{
  const iterations = 100_000;
  const serverInfo = makeServerInfoFixture();
  const equalInput = cloneServerInfoInput(serverInfo);

  // Warmup
  for (let i = 0; i < 1_000; i += 1) {
    baselineIsSessionServerInfoUnchanged(equalInput);
    isSessionServerInfoUnchanged(equalInput);
  }

  forceGC();
  let baseTrue = 0;
  const t0 = performance.now();
  for (let i = 0; i < iterations; i += 1) {
    if (baselineIsSessionServerInfoUnchanged(equalInput)) baseTrue += 1;
  }
  const baselineMs = performance.now() - t0;

  forceGC();
  let optTrue = 0;
  const t1 = performance.now();
  for (let i = 0; i < iterations; i += 1) {
    if (isSessionServerInfoUnchanged(equalInput)) optTrue += 1;
  }
  const optimizedMs = performance.now() - t1;

  assert.equal(baseTrue, iterations);
  assert.equal(optTrue, iterations);

  console.log(
    `[isSessionServerInfoUnchanged (equal cloned) | ${iterations.toLocaleString()} checks] ` +
      `baseline=${baselineMs.toFixed(1)}ms, optimized=${optimizedMs.toFixed(1)}ms (${formatRatio(baselineMs, optimizedMs)})`,
  );
}
