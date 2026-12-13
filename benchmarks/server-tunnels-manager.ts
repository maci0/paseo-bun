import assert from "node:assert/strict";
import type { TunnelProviderStatus } from "@getpaseo/plugin/server";
import type { TunnelExposure, TunnelProviderInfo } from "@getpaseo/protocol/tunnels";
import {
  TunnelManager,
  type RegisteredTunnelProvider,
} from "../paseo/packages/server/src/server/tunnels/manager.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline (per-comparison localeCompare + double array)
// ---------------------------------------------------------------------------

function baselineCloneExposure(exposure: TunnelExposure): TunnelExposure {
  return {
    ...exposure,
    target: { ...exposure.target },
  };
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

class BaselineTunnelListings {
  private readonly providers = new Map<string, RegisteredTunnelProvider>();
  private readonly exposures = new Map<string, { snapshot: TunnelExposure }>();

  addProvider(provider: RegisteredTunnelProvider): void {
    this.providers.set(provider.id, { ...provider, id: provider.id });
  }

  deleteProvider(providerId: string): void {
    this.providers.delete(providerId);
  }

  addExposure(snapshot: TunnelExposure): void {
    this.exposures.set(snapshot.id, { snapshot: baselineCloneExposure(snapshot) });
  }

  deleteExposure(exposureId: string): void {
    this.exposures.delete(exposureId);
  }

  async listProviders(options?: { signal?: AbortSignal }): Promise<TunnelProviderInfo[]> {
    const registered = [...this.providers.values()].sort((left, right) =>
      left.id.localeCompare(right.id),
    );
    return Promise.all(
      registered.map(async (provider): Promise<TunnelProviderInfo> => {
        let availability: TunnelProviderStatus;
        try {
          availability = await provider.status({ signal: options?.signal });
        } catch (error) {
          availability = {
            status: "unavailable",
            reason: describeError(error),
          };
        }
        const info: TunnelProviderInfo = {
          id: provider.id,
          pluginId: provider.pluginId,
          label: provider.label,
          availability,
        };
        if (provider.description !== undefined) info.description = provider.description;
        if (provider.docsUrl !== undefined) info.docsUrl = provider.docsUrl;
        return info;
      }),
    );
  }

  listExposures(): TunnelExposure[] {
    return [...this.exposures.values()]
      .map((entry) => baselineCloneExposure(entry.snapshot))
      .sort(
        (left, right) =>
          left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id),
      );
  }
}

// ---------------------------------------------------------------------------
// Deterministic data generators & paired harness
// ---------------------------------------------------------------------------

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function makeProvider(index: number, rng: () => number): RegisteredTunnelProvider {
  const prefix = ["cloudflared", "ngrok", "tailscale", "bore", "localtunnel", "frp"][
    Math.floor(rng() * 6)
  ]!;
  const suffix = Math.floor(rng() * 1_000_000)
    .toString(36)
    .padStart(4, "0");
  const id = `${prefix}-${suffix}-${index}`;
  const availableStatus: TunnelProviderStatus = { status: "available", detail: "ok" };
  return {
    id,
    pluginId: `plugin-${index % 16}`,
    label: `Provider ${id}`,
    ...(index % 3 === 0 ? { description: `Tunnel provider ${index}` } : {}),
    ...(index % 4 === 0 ? { docsUrl: `https://docs.example.test/${id}` } : {}),
    async status() {
      return availableStatus;
    },
    open() {
      return { close: async () => undefined };
    },
  };
}

async function seedExposures(
  count: number,
  distinctTimestamps: number,
  seed: number,
): Promise<{ manager: TunnelManager; baseline: BaselineTunnelListings }> {
  const rng = createRng(seed);
  const baseEpoch = Date.parse("2026-06-01T00:00:00.000Z");
  const timestamps: Date[] = [];
  for (let i = 0; i < count; i += 1) {
    const bucket = Math.floor(rng() * distinctTimestamps);
    timestamps.push(new Date(baseEpoch + bucket * 1_000));
  }

  let tick = 0;
  const manager = new TunnelManager({
    now: () => timestamps[Math.min(tick++, timestamps.length - 1)]!,
  });
  const baseline = new BaselineTunnelListings();

  const provider = makeProvider(0, rng);
  manager.registerProvider(provider);
  baseline.addProvider(provider);

  for (let i = 0; i < count; i += 1) {
    const randTag = Math.floor(rng() * 1_000_000)
      .toString(36)
      .padStart(4, "0");
    const id = `tun_${randTag}_${i}`;
    const exposure = await manager.expose({
      id,
      providerId: provider.id,
      host: "127.0.0.1",
      port: 3000 + (i % 10_000),
      label: `Service ${i}`,
      slug: `svc-${i}`,
      waitForReady: false,
    });
    baseline.addExposure(exposure);
  }

  return { manager, baseline };
}

function seedProviders(
  count: number,
  seed: number,
): { manager: TunnelManager; baseline: BaselineTunnelListings } {
  const rng = createRng(seed);
  const manager = new TunnelManager();
  const baseline = new BaselineTunnelListings();
  for (let i = 0; i < count; i += 1) {
    const provider = makeProvider(i, rng);
    manager.registerProvider(provider);
    baseline.addProvider(provider);
  }
  return { manager, baseline };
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

async function benchAsync(
  fn: () => Promise<unknown>,
  warmup: number,
  runs: number,
): Promise<number> {
  for (let i = 0; i < warmup; i += 1) await fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

interface ExposureScenario {
  name: string;
  count: number;
  distinctTimestamps: number;
  warmup: number;
  runs: number;
  seed: number;
}

interface ProviderScenario {
  name: string;
  count: number;
  warmup: number;
  runs: number;
  seed: number;
}

const exposureScenarios: ExposureScenario[] = [
  {
    name: "listExposures 500 (unique ts)",
    count: 500,
    distinctTimestamps: 500,
    warmup: 5,
    runs: 15,
    seed: 101,
  },
  {
    name: "listExposures 500 (tied ts)",
    count: 500,
    distinctTimestamps: 10,
    warmup: 5,
    runs: 15,
    seed: 102,
  },
  {
    name: "listExposures 2,000 (mixed ties)",
    count: 2_000,
    distinctTimestamps: 100,
    warmup: 3,
    runs: 11,
    seed: 103,
  },
  {
    name: "listExposures 5,000 (unique ts)",
    count: 5_000,
    distinctTimestamps: 5_000,
    warmup: 2,
    runs: 9,
    seed: 104,
  },
  {
    name: "listExposures 5,000 (tied ts)",
    count: 5_000,
    distinctTimestamps: 25,
    warmup: 2,
    runs: 9,
    seed: 105,
  },
];

const providerScenarios: ProviderScenario[] = [
  { name: "listProviders 500", count: 500, warmup: 5, runs: 15, seed: 201 },
  { name: "listProviders 2,000", count: 2_000, warmup: 3, runs: 11, seed: 202 },
  { name: "listProviders 5,000", count: 5_000, warmup: 2, runs: 9, seed: 203 },
];

async function main(): Promise<void> {
  console.log("Server TunnelManager Listings Benchmark (median ms)");
  console.log("=".repeat(82));

  for (const scenario of exposureScenarios) {
    const { manager, baseline } = await seedExposures(
      scenario.count,
      scenario.distinctTimestamps,
      scenario.seed,
    );

    const baselineOut = baseline.listExposures();
    const optimizedOut = manager.listExposures();
    assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

    const baseMs = benchSync(() => baseline.listExposures(), scenario.warmup, scenario.runs);
    const optMs = benchSync(() => manager.listExposures(), scenario.warmup, scenario.runs);
    const speedup = baseMs / optMs;

    console.log(
      `${scenario.name.padEnd(34)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
        .toFixed(2)
        .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
    );
  }

  for (const scenario of providerScenarios) {
    const { manager, baseline } = seedProviders(scenario.count, scenario.seed);

    const baselineOut = await baseline.listProviders();
    const optimizedOut = await manager.listProviders();
    assert.deepEqual(optimizedOut, baselineOut, `Equivalence failed for: ${scenario.name}`);

    const baseMs = await benchAsync(() => baseline.listProviders(), scenario.warmup, scenario.runs);
    const optMs = await benchAsync(() => manager.listProviders(), scenario.warmup, scenario.runs);
    const speedup = baseMs / optMs;

    console.log(
      `${scenario.name.padEnd(34)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
        .toFixed(2)
        .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
    );
  }

  // Cold-sort benchmarks: invalidate cache before every list call via a 1-item churn
  {
    const { manager, baseline } = await seedExposures(2_000, 100, 301);
    const providerId = (await manager.listProviders())[0]!.id;
    let seq = 0;

    const coldBaseMs = await benchAsync(
      async () => {
        const id = `tun-churn-${seq++}`;
        const exp = await manager.expose({
          id,
          providerId,
          host: "127.0.0.1",
          port: 9000,
          waitForReady: false,
        });
        baseline.addExposure(exp);
        baseline.listExposures();
        await manager.close(id);
        baseline.deleteExposure(id);
      },
      2,
      7,
    );
    const coldOptMs = await benchAsync(
      async () => {
        const id = `tun-churn-${seq++}`;
        const exp = await manager.expose({
          id,
          providerId,
          host: "127.0.0.1",
          port: 9000,
          waitForReady: false,
        });
        baseline.addExposure(exp);
        manager.listExposures();
        await manager.close(id);
        baseline.deleteExposure(id);
      },
      2,
      7,
    );
    console.log(
      `${"listExposures 2,000 (cold sort)".padEnd(34)} | base: ${coldBaseMs
        .toFixed(2)
        .padStart(8)}ms | opt: ${coldOptMs.toFixed(2).padStart(7)}ms | ${(coldBaseMs / coldOptMs)
        .toFixed(1)
        .padStart(6)}x`,
    );
  }

  {
    const { manager, baseline } = seedProviders(2_000, 302);
    const rng = createRng(303);
    let seq = 0;

    const coldBaseMs = await benchAsync(
      async () => {
        const provider = makeProvider(100_000 + seq++, rng);
        manager.registerProvider(provider);
        baseline.addProvider(provider);
        await baseline.listProviders();
        await manager.unregisterProvider(provider.id);
        baseline.deleteProvider(provider.id);
      },
      2,
      7,
    );
    const coldOptMs = await benchAsync(
      async () => {
        const provider = makeProvider(100_000 + seq++, rng);
        manager.registerProvider(provider);
        baseline.addProvider(provider);
        await manager.listProviders();
        await manager.unregisterProvider(provider.id);
        baseline.deleteProvider(provider.id);
      },
      2,
      7,
    );
    console.log(
      `${"listProviders 2,000 (cold sort)".padEnd(34)} | base: ${coldBaseMs
        .toFixed(2)
        .padStart(8)}ms | opt: ${coldOptMs.toFixed(2).padStart(7)}ms | ${(coldBaseMs / coldOptMs)
        .toFixed(1)
        .padStart(6)}x`,
    );
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
