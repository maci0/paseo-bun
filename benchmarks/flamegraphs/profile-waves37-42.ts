/**
 * Paseo Waves 37-42 CPU Profiling Driver
 *
 * Exercises 4 headline Wave 37-42 hot paths in BEFORE (v0.22.1 81466668f baseline)
 * and AFTER (current 0.22.1-bun HEAD) variants using identical workloads & verified
 * assert.deepEqual parity:
 *   - `markdown-streaming`: v0.22.1 fromMarkdown per line vs Wave 37/42 fast-settle + HTML/table/code/math streaming
 *   - `packed-refs`: v0.22.1 forward line scan vs Wave 42 backward native Buffer.lastIndexOf
 *   - `agent-subscriptions`: v0.22.1 O(E^2) scans + Set cloning + queue.shift() vs Wave 38 indexed graph + backtracking DFS + head-pointer BFS
 *   - `workspace-replica`: v0.22.1 full O(N) rebuild vs Wave 39-40 incremental delta commit
 *
 * Usage:
 *   node --experimental-transform-types --import ./ts-resolve-hook.mjs \
 *     --cpu-prof --cpu-prof-dir=. --cpu-prof-name=cpuprof-packed-refs-after.cpuprofile \
 *     profile-waves37-42.ts --kernel packed-refs --variant after --mode cpuprof
 *   node --experimental-transform-types --import ./ts-resolve-hook.mjs \
 *     profile-waves37-42.ts --kernel all --verify-parity
 */

import assert from "node:assert/strict";
import { createStreamingMarkdownSplitter } from "../../paseo/packages/app/src/components/markdown/streaming.ts";
import { normalizeMarkdownHtml } from "../../paseo/packages/app/src/components/markdown/html.ts";
import { prepareMarkdownSource } from "../../paseo/packages/app/src/components/markdown/source.ts";
import {
  useSessionStore,
  type ProjectDescriptor,
  type WorkspaceDescriptor,
} from "../../paseo/packages/app/src/stores/session-store.ts";
import {
  WorkspaceDirectoryReplica,
  type WorkspaceDirectorySnapshot,
} from "../../paseo/packages/app/src/runtime/directory-sync/workspace-replica.ts";
import { scanPackedRefsBufferForRef } from "../../paseo/packages/server/src/git-metadata/internal/packed-refs.ts";
import {
  BaselineWorkspaceDirectoryReplica,
  baselineScanPackedRefsBufferForRef,
  createBaselineStreamingMarkdownSplitter,
  createBaselineSubscriptionGraph,
  createOptimizedSubscriptionGraph,
} from "./baselines-w37-42.ts";

type KernelName =
  | "markdown-streaming"
  | "packed-refs"
  | "agent-subscriptions"
  | "workspace-replica";
type Variant = "before" | "after";
type RunMode = "cpuprof" | "callgrind";

// ---------------------------------------------------------------------------
// 1. markdown-streaming (Wave 37 + Wave 42)
//    Stateful line-by-line streaming across a realistic doc mixing prose,
//    GFM table, fenced code block, math, and an HTML details block.
// ---------------------------------------------------------------------------

function buildStreamingFrames(): string[] {
  const lines: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    lines.push(`## Section ${i + 1}: Architecture Overview`);
    lines.push("");
    lines.push(
      `This paragraph explains step ${i + 1} with plain prose describing streaming markdown performance and bounded tail parsing across multiple frames.`,
    );
    lines.push("");
    lines.push("| Metric | Before | After | Speedup |");
    lines.push("| --- | ---: | ---: | ---: |");
    lines.push(`| Splitter ${i} | 120 ms | 0.2 ms | 600x |`);
    lines.push(`| Tail parse ${i} | 45 ms | 2.5 ms | 18x |`);
    lines.push("");
    lines.push("```ts");
    lines.push(`export function computeMetric${i}(n: number): number {`);
    lines.push(`  return n > 0 ? n * ${i + 2} : 0;`);
    lines.push("}");
    lines.push("```");
    lines.push("");
    lines.push("$$");
    lines.push(`\\sum_{k=1}^{n} k^${(i % 2) + 1} = \\text{closed form ${i}}`);
    lines.push("$$");
    lines.push("");
  }
  lines.push("<details><summary>Diagnostics</summary>");
  lines.push("");
  for (let i = 0; i < 16; i += 1) {
    lines.push(`Diagnostic line ${i}: cache hit rate improved on frame batch ${i} with zero drift.`);
    lines.push("");
  }
  lines.push("</details>");
  lines.push("");

  const frames: string[] = [];
  let acc = "";
  for (const line of lines) {
    acc += `${line}\n`;
    frames.push(acc);
  }
  return frames;
}

const STREAMING_FRAMES = buildStreamingFrames();

function runMarkdownStreaming(variant: Variant, iterations: number): {
  checksum: number;
  lastSplit: { head: string[]; tail: string };
} {
  let checksum = 0;
  let lastSplit: { head: string[]; tail: string } = { head: [], tail: "" };
  for (let i = 0; i < iterations; i += 1) {
    const splitter =
      variant === "before"
        ? createBaselineStreamingMarkdownSplitter()
        : createStreamingMarkdownSplitter();
    for (let f = 0; f < STREAMING_FRAMES.length; f += 1) {
      const split = splitter(STREAMING_FRAMES[f]!);
      lastSplit = split;
      checksum += split.head.length * 13 + split.tail.length;
    }
    // Exercise the tail HTML/source normalization once per doc for E2E coverage
    const prepared = prepareMarkdownSource(lastSplit.tail);
    checksum += prepared.render().length;
  }
  return { checksum, lastSplit };
}

// ---------------------------------------------------------------------------
// 2. packed-refs (Wave 42)
//    Raw Buffer scan across a 100K-line packed-refs file (~9 MiB) for refs
//    near the end, middle, and missing.
// ---------------------------------------------------------------------------

function buildPackedRefsBuffer(lineCount: number): {
  buf: Buffer;
  hitLateRef: string;
  hitMidRef: string;
  missRef: string;
} {
  const parts: string[] = ["# pack-refs with: peeled fully-peeled sorted \n"];
  const padHex = (n: number) => n.toString(16).padStart(40, "0");
  for (let i = 0; i < lineCount; i += 1) {
    const oid = padHex(i + 1);
    parts.push(`${oid} refs/heads/feature/branch-${String(i).padStart(6, "0")}\n`);
    if (i % 5 === 0) {
      parts.push(`^${padHex(i + 1000000)}\n`);
    }
  }
  const hitLateRef = `refs/heads/feature/branch-${String(lineCount - 3).padStart(6, "0")}`;
  const hitMidRef = `refs/heads/feature/branch-${String(Math.floor(lineCount * 0.65)).padStart(6, "0")}`;
  const missRef = "refs/heads/nonexistent/branch-999999";
  return { buf: Buffer.from(parts.join(""), "utf8"), hitLateRef, hitMidRef, missRef };
}

const PACKED_REFS = buildPackedRefsBuffer(100_000);

function runPackedRefs(variant: Variant, iterations: number): {
  checksum: number;
  results: Array<ReturnType<typeof scanPackedRefsBufferForRef>>;
} {
  const scan = variant === "before" ? baselineScanPackedRefsBufferForRef : scanPackedRefsBufferForRef;
  const targets = [PACKED_REFS.hitLateRef, PACKED_REFS.hitMidRef];
  let checksum = 0;
  let results: Array<ReturnType<typeof scanPackedRefsBufferForRef>> = [];
  for (let i = 0; i < iterations; i += 1) {
    const r0 = scan(PACKED_REFS.buf, targets[0]!);
    const r1 = scan(PACKED_REFS.buf, targets[1]!);
    if (i === iterations - 1) {
      results = [r0, r1, scan(PACKED_REFS.buf, PACKED_REFS.missRef)];
    }
    checksum += (r0.kind === "oid" ? r0.oid.length : 0) + (r1.kind === "oid" ? r1.oid.length : 0);
  }
  return { checksum, results };
}

// ---------------------------------------------------------------------------
// 3. agent-subscriptions (Wave 38)
//    Multi-level agent subscription DAG (1,200 nodes, ~1,800 edges) with
//    repeated transitive refreshAwaitedCounts BFS + backtracking DFS.
// ---------------------------------------------------------------------------

function buildSubscriptionGraphFixture(nodeCount: number) {
  const rootWork = new Set<string>();
  const edges: Array<{
    subscriberAgentId: string;
    targetAgentId: string;
    targetServerId: string | null;
    pendingHandoff: boolean;
    activeDeliveries: number;
    remoteActive: boolean;
    awaitingInitialRun: boolean;
  }> = [];

  for (let i = 0; i < nodeCount; i += 1) {
    if (i % 19 === 0) rootWork.add(`agent-${i}`);
    if (i > 0) {
      edges.push({
        subscriberAgentId: `agent-${Math.floor((i - 1) / 3)}`,
        targetAgentId: `agent-${i}`,
        targetServerId: i % 23 === 0 ? `remote-${i % 3}` : null,
        pendingHandoff: i % 37 === 0,
        activeDeliveries: i % 41 === 0 ? 1 : 0,
        remoteActive: i % 29 === 0,
        awaitingInitialRun: false,
      });
    }
    if (i >= 10 && i % 4 === 0) {
      edges.push({
        subscriberAgentId: `agent-${i - 7}`,
        targetAgentId: `agent-${i}`,
        targetServerId: null,
        pendingHandoff: false,
        activeDeliveries: 0,
        remoteActive: false,
        awaitingInitialRun: false,
      });
    }
  }

  const seeds: string[] = [];
  for (let i = nodeCount - 1; i >= 0 && seeds.length < 40; i -= Math.max(1, Math.floor(nodeCount / 40))) {
    seeds.push(`agent-${i}`);
  }
  return { rootWork, edges, seeds };
}

const SUB_FIXTURE = buildSubscriptionGraphFixture(1_200);

function runAgentSubscriptions(variant: Variant, iterations: number): {
  checksum: number;
  sampleCounts: number[];
} {
  const createGraph =
    variant === "before" ? createBaselineSubscriptionGraph : createOptimizedSubscriptionGraph;
  const graph = createGraph({
    hasLocalRootWork: (agentId) => SUB_FIXTURE.rootWork.has(agentId),
  });
  for (const edge of SUB_FIXTURE.edges) {
    graph.addEdge(edge);
  }
  let checksum = 0;
  const sampleCounts: number[] = [];
  for (let i = 0; i < iterations; i += 1) {
    const seed = SUB_FIXTURE.seeds[i % SUB_FIXTURE.seeds.length]!;
    const count = graph.refreshAwaitedCounts([seed]);
    checksum += count;
    if (i < 16) sampleCounts.push(count);
  }
  return { checksum, sampleCounts };
}

// ---------------------------------------------------------------------------
// 4. workspace-replica (Waves 39-40)
//    Initial snapshot hydration of 5,000 workspaces across 100 projects,
//    followed by incremental 2-workspace change snapshots vs full O(N) rebuild.
// ---------------------------------------------------------------------------

function makeProject(i: number): ProjectDescriptor {
  return {
    projectId: `proj-${i}`,
    projectKey: `key-${i}`,
    projectDisplayName: `Project ${i}`,
    projectCustomName: null,
    projectRootPath: `/repos/project-${i}`,
    projectKind: "git",
  };
}

function makeWorkspace(i: number, rev: number): WorkspaceDescriptor {
  const projIdx = i % 100;
  return {
    id: `ws-${i}`,
    projectId: `proj-${projIdx}`,
    projectDisplayName: `Project ${projIdx}`,
    projectCustomName: null,
    projectRootPath: `/repos/project-${projIdx}`,
    workspaceDirectory: `/repos/project-${projIdx}/wt-${i}`,
    projectKind: "git",
    workspaceKind: "worktree",
    name: `ws-${i}-r${rev}`,
    title: `Workspace ${i} rev ${rev}`,
    branch: `feat/ws-${i}`,
    status: rev % 2 === 0 ? "idle" : "running",
    statusEnteredAt: null,
    createdAt: null,
    lastUserMessageAt: null,
    scripts: [],
  };
}

function buildWorkspaceSnapshot(count: number): {
  baseWorkspaces: Map<string, WorkspaceDescriptor>;
  baseProjects: Map<string, ProjectDescriptor>;
} {
  const baseProjects = new Map<string, ProjectDescriptor>();
  for (let p = 0; p < 100; p += 1) {
    baseProjects.set(`proj-${p}`, makeProject(p));
  }
  const baseWorkspaces = new Map<string, WorkspaceDescriptor>();
  for (let i = 0; i < count; i += 1) {
    baseWorkspaces.set(`ws-${i}`, makeWorkspace(i, 0));
  }
  return { baseWorkspaces, baseProjects };
}

function runWorkspaceReplica(variant: Variant, iterations: number): {
  checksum: number;
  finalWorkspaceCount: number;
  finalProjectCount: number;
  sampleName: string;
} {
  const serverId = `srv-${variant}-${Math.random().toString(36).slice(2, 8)}`;
  const { baseWorkspaces, baseProjects } = buildWorkspaceSnapshot(5_000);
  const workspaces = new Map(baseWorkspaces);
  const projects = new Map(baseProjects);

  // Initialize session store slot
  useSessionStore.setState((prev) => ({
    ...prev,
    sessions: {
      ...prev.sessions,
      [serverId]: {
        ...(prev.sessions[serverId] as any),
        workspaces: new Map(),
        projects: new Map(),
        restoringWorkspaces: new Map(),
        hasHydratedWorkspaces: false,
        hasWorkspaceDirectorySnapshot: false,
      },
    },
  }));

  const replica =
    variant === "before"
      ? new BaselineWorkspaceDirectoryReplica(serverId)
      : new WorkspaceDirectoryReplica(serverId);

  // Initial full snapshot hydration
  replica.commitSnapshot(
    { workspaces: new Map(workspaces), projects: new Map(projects) },
    [],
  );

  let checksum = 0;
  for (let i = 0; i < iterations; i += 1) {
    const idA = `ws-${(i * 17) % 5_000}`;
    const idB = `ws-${(i * 31 + 7) % 5_000}`;
    const wsA = makeWorkspace((i * 17) % 5_000, i + 1);
    const wsB = makeWorkspace((i * 31 + 7) % 5_000, i + 1);
    workspaces.set(idA, wsA);
    workspaces.set(idB, wsB);

    const snap: WorkspaceDirectorySnapshot =
      variant === "before"
        ? { workspaces, projects }
        : {
            workspaces,
            projects,
            syncModes: { workspaces: "changes", projects: "changes" },
            touchedWorkspaceIds: new Set([idA, idB]),
            touchedProjectIds: new Set(),
          };
    const muts = replica.commitSnapshot(snap, []);
    checksum += muts.length + wsA.name.length;
  }

  const finalSnap = replica.snapshot();
  return {
    checksum,
    finalWorkspaceCount: finalSnap.workspaces.size,
    finalProjectCount: finalSnap.projects.size,
    sampleName: finalSnap.workspaces.get("ws-0")?.name ?? "",
  };
}

// ---------------------------------------------------------------------------
// Parity Verification & CLI Dispatch
// ---------------------------------------------------------------------------

function verifyParity(): void {
  const mdBefore = runMarkdownStreaming("before", 1);
  const mdAfter = runMarkdownStreaming("after", 1);
  assert.deepEqual(mdAfter.lastSplit, mdBefore.lastSplit, "markdown-streaming split parity");
  assert.equal(mdAfter.checksum, mdBefore.checksum, "markdown-streaming checksum parity");

  const prBefore = runPackedRefs("before", 1);
  const prAfter = runPackedRefs("after", 1);
  assert.deepEqual(prAfter.results, prBefore.results, "packed-refs lookup parity");
  assert.equal(prAfter.checksum, prBefore.checksum, "packed-refs checksum parity");

  const subBefore = runAgentSubscriptions("before", 20);
  const subAfter = runAgentSubscriptions("after", 20);
  assert.deepEqual(subAfter.sampleCounts, subBefore.sampleCounts, "agent-subscriptions count parity");
  assert.equal(subAfter.checksum, subBefore.checksum, "agent-subscriptions checksum parity");

  const wsBefore = runWorkspaceReplica("before", 10);
  const wsAfter = runWorkspaceReplica("after", 10);
  assert.equal(wsAfter.finalWorkspaceCount, wsBefore.finalWorkspaceCount, "workspace-replica ws count");
  assert.equal(wsAfter.finalProjectCount, wsBefore.finalProjectCount, "workspace-replica proj count");
  assert.equal(wsAfter.sampleName, wsBefore.sampleName, "workspace-replica sample name");

  console.log("PARITY OK: all 4 Waves 37-42 workloads match assert.deepEqual");
}

const DEFAULT_ITERS: Record<RunMode, Record<KernelName, number>> = {
  cpuprof: {
    "markdown-streaming": 40,
    "packed-refs": 350,
    "agent-subscriptions": 250,
    "workspace-replica": 40,
  },
  callgrind: {
    "markdown-streaming": 2,
    "packed-refs": 5,
    "agent-subscriptions": 5,
    "workspace-replica": 2,
  },
};

function runKernel(name: KernelName, variant: Variant, iters: number): number {
  switch (name) {
    case "markdown-streaming":
      return runMarkdownStreaming(variant, iters).checksum;
    case "packed-refs":
      return runPackedRefs(variant, iters).checksum;
    case "agent-subscriptions":
      return runAgentSubscriptions(variant, iters).checksum;
    case "workspace-replica":
      return runWorkspaceReplica(variant, iters).checksum;
  }
}

function parseArgs() {
  const argv = process.argv.slice(2);
  let kernel = "packed-refs";
  let variant: Variant = "after";
  let mode: RunMode = "cpuprof";
  let iterations: number | undefined;
  let verify = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--kernel" && argv[i + 1]) kernel = argv[++i]!;
    else if (arg === "--variant" && argv[i + 1]) variant = argv[++i] as Variant;
    else if (arg === "--mode" && argv[i + 1]) mode = argv[++i] as RunMode;
    else if (arg === "--iterations" && argv[i + 1]) iterations = Number(argv[++i]);
    else if (arg === "--verify-parity") verify = true;
  }
  return { kernel, variant, mode, iterations, verify };
}

const { kernel, variant, mode, iterations, verify } = parseArgs();
if (verify) {
  verifyParity();
  process.exit(0);
}

const ALL_KERNELS: KernelName[] = [
  "markdown-streaming",
  "packed-refs",
  "agent-subscriptions",
  "workspace-replica",
];
const targets: KernelName[] = kernel === "all" ? ALL_KERNELS : [kernel as KernelName];

for (const name of targets) {
  const iters = iterations ?? DEFAULT_ITERS[mode][name];
  const warmupIters =
    mode === "callgrind"
      ? Math.max(1, Math.floor(iters / 10))
      : Math.max(1, Math.floor(iters / 20));
  runKernel(name, variant, warmupIters);

  const t0 = performance.now();
  const checksum = runKernel(name, variant, iters);
  const ms = performance.now() - t0;
  console.log(
    JSON.stringify({
      kernel: name,
      variant,
      mode,
      iterations: iters,
      ms: Number(ms.toFixed(2)),
      checksum,
      maxRssKiB: process.resourceUsage().maxRSS,
    }),
  );
}
