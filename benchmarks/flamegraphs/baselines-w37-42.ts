/**
 * Exact v0.22.1 (81466668f) pre-optimization baselines for Waves 37-42 profiling
 * and 10^0..10^11 scaling verification.
 *
 * `paseo/` is kept strictly read-only; these baselines mirror the exact v0.22.1
 * algorithms so BEFORE and AFTER can be compared side-by-side with parity checks.
 */

import equal from "fast-deep-equal";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmTable } from "micromark-extension-gfm-table";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import type { Nodes, Root } from "mdast";
import type {
  ScriptStatusUpdateMessage,
  SessionOutboundMessage,
} from "../../paseo/packages/protocol/src/messages.ts";
import { findBlockMathSpans } from "../../paseo/packages/app/src/components/markdown/math.ts";
import type {
  StreamingMarkdownParser,
  StreamingMarkdownSplit,
} from "../../paseo/packages/app/src/components/markdown/streaming.ts";
import { parseObjectId } from "../../paseo/packages/server/src/git-metadata/internal/ref-name.ts";
import {
  normalizeProjectDescriptor,
  normalizeWorkspaceDescriptor,
  useSessionStore,
  type ProjectDescriptor,
  type WorkspaceDescriptor,
} from "../../paseo/packages/app/src/stores/session-store.ts";
import { useWorkspaceSetupStore } from "../../paseo/packages/app/src/stores/workspace-setup-store.ts";
import {
  clearWorkspaceArchivePending,
  shouldSuppressWorkspaceForLocalArchive,
  shouldSuppressWorkspaceRemovalForLocalUndo,
} from "../../paseo/packages/app/src/contexts/session-workspace-upserts.ts";
import { resolveWorkspaceMapKeyByIdentity } from "../../paseo/packages/app/src/utils/workspace-identity.ts";
import type { DirectoryReplicaMutation } from "../../paseo/packages/app/src/runtime/replica-cache.ts";
import type {
  WorkspaceDirectoryDelta,
  WorkspaceDirectorySnapshot,
} from "../../paseo/packages/app/src/runtime/directory-sync/workspace-replica.ts";

// ---------------------------------------------------------------------------
// 1. markdown-streaming-splitter (v0.22.1 81466668f: streaming.ts)
// ---------------------------------------------------------------------------

const HEAD_PART_LENGTH = 2000;

const baselineParseBlocks: StreamingMarkdownParser = (completeLines) =>
  fromMarkdown(completeLines, {
    extensions: [gfmTable()],
    mdastExtensions: [gfmTableFromMarkdown()],
  });

function baselineNeedsDocumentContext(node: Nodes): boolean {
  if (node.type === "html") return true;
  return "children" in node && node.children.some(baselineNeedsDocumentContext);
}

function baselineHasDefinition(node: Nodes): boolean {
  if (node.type === "definition") return true;
  return "children" in node && node.children.some(baselineHasDefinition);
}

export function createBaselineStreamingMarkdownSplitter(
  parse: StreamingMarkdownParser = baselineParseBlocks,
): (text: string) => StreamingMarkdownSplit {
  let completeLines = "";
  let boundary = 0;
  let partStarts = [0];
  let hasDefinitions = false;

  function advance(lines: string) {
    if (lines === completeLines) return;
    if (!lines.startsWith(completeLines)) {
      boundary = 0;
      partStarts = [0];
      hasDefinitions = false;
    }
    completeLines = lines;
    if (hasDefinitions) return;
    const open = lines.slice(boundary);
    const tree = parse(open);
    if (tree.children.some(baselineHasDefinition)) {
      hasDefinitions = true;
      boundary = 0;
      partStarts = [0];
      return;
    }
    const mathSpans = findBlockMathSpans(open);
    let settled = 0;
    for (let index = 0; index < tree.children.length - 1; index++) {
      if (baselineNeedsDocumentContext(tree.children[index])) break;
      const nextStart = tree.children[index + 1].position!.start.offset!;
      const splitAt = open.lastIndexOf("\n", nextStart - 1) + 1;
      let crossesMath = false;
      let insideUnclosedMath = false;
      for (const span of mathSpans) {
        if (splitAt > span.start && splitAt < span.end) {
          crossesMath = true;
          if (span.end === Number.POSITIVE_INFINITY) insideUnclosedMath = true;
          break;
        }
      }
      if (insideUnclosedMath) break;
      if (!crossesMath) settled = splitAt;
    }
    if (settled === 0) return;
    if (boundary - partStarts[partStarts.length - 1] >= HEAD_PART_LENGTH) partStarts.push(boundary);
    boundary += settled;
  }

  return (text) => {
    advance(text.slice(0, text.lastIndexOf("\n") + 1));
    if (boundary === 0) return { head: [], tail: text };
    const ends = [...partStarts.slice(1), boundary];
    return {
      head: partStarts.map((start, index) => text.slice(start, ends[index])),
      tail: text.slice(boundary),
    };
  };
}

// ---------------------------------------------------------------------------
// 2. packed-refs-scan (v0.22.1 81466668f: packed-refs.ts)
// ---------------------------------------------------------------------------

function isAsciiWhitespaceByte(byte: number): boolean {
  return byte === 0x20 || (byte >= 0x09 && byte <= 0x0d);
}

function bufferSliceEquals(buf: Buffer, start: number, end: number, expected: Buffer): boolean {
  const len = expected.length;
  if (end - start !== len) {
    return false;
  }
  for (let index = 0; index < len; index += 1) {
    if (buf[start + index] !== expected[index]) {
      return false;
    }
  }
  return true;
}

function parsePackedRefLineRange(
  buf: Buffer,
  lineStart: number,
  lineEnd: number,
): { readonly separator: number; readonly refStart: number; readonly refEnd: number } | null {
  if (lineEnd <= lineStart) {
    return null;
  }
  const firstByte = buf[lineStart];
  if (firstByte === 0x23 || firstByte === 0x5e) {
    return null;
  }
  const separator = buf.indexOf(0x20, lineStart);
  if (separator <= lineStart || separator >= lineEnd) {
    return null;
  }
  let refStart = separator + 1;
  let refEnd = lineEnd;
  while (refStart < refEnd && buf[refStart] <= 0x20) {
    refStart += 1;
  }
  while (refEnd > refStart && buf[refEnd - 1] <= 0x20) {
    refEnd -= 1;
  }
  return { separator, refStart, refEnd };
}

function matchPackedRefLine(
  buf: Buffer,
  lineStart: number,
  lineEnd: number,
  targetBytes: Buffer,
): number {
  const parsed = parsePackedRefLineRange(buf, lineStart, lineEnd);
  if (!parsed) {
    return -1;
  }
  return bufferSliceEquals(buf, parsed.refStart, parsed.refEnd, targetBytes)
    ? parsed.separator
    : -1;
}

export function baselineScanPackedRefsBufferForRef(
  buf: Buffer,
  targetRef: string,
):
  | { readonly kind: "oid"; readonly oid: string }
  | { readonly kind: "missing" }
  | { readonly kind: "invalid_format" } {
  const targetBytes = Buffer.from(targetRef, "utf8");
  const len = buf.length;
  let lineStart = 0;
  while (lineStart < len && isAsciiWhitespaceByte(buf[lineStart])) {
    lineStart += 1;
  }

  let matchedOidStart = -1;
  let matchedOidEnd = -1;

  while (lineStart < len) {
    const nextNewline = buf.indexOf(0x0a, lineStart);
    const lineEnd = nextNewline === -1 ? len : nextNewline;
    const separator = matchPackedRefLine(buf, lineStart, lineEnd, targetBytes);
    if (separator !== -1) {
      matchedOidStart = lineStart;
      matchedOidEnd = separator;
    }
    lineStart = nextNewline === -1 ? len : nextNewline + 1;
  }

  if (matchedOidStart === -1) {
    return { kind: "missing" };
  }

  const oidText = buf.toString("ascii", matchedOidStart, matchedOidEnd);
  const oid = parseObjectId(oidText);
  if (!oid) {
    return { kind: "invalid_format" };
  }
  return { kind: "oid", oid };
}

// ---------------------------------------------------------------------------
// 3. agent-subscriptions-graph (v0.22.1 81466668f: agent-subscriptions/index.ts)
//    Exact pre-Wave-38 linear watch scans, Set cloning DFS, queue.shift() BFS,
//    and JSON.stringify target keys.
// ---------------------------------------------------------------------------

export interface BaselineWatchEdge {
  subscriberAgentId: string;
  targetAgentId: string;
  targetServerId: string | null;
  pendingHandoff: boolean;
  activeDeliveries: number;
  remoteActive: boolean;
  awaitingInitialRun: boolean;
}

export function createBaselineSubscriptionGraph(deps: {
  hasLocalRootWork: (agentId: string, visited?: ReadonlySet<string>) => boolean;
}) {
  const watches = new Map<string, BaselineWatchEdge>();
  const lastAwaitedCounts = new Map<string, number>();

  function edgeKey(
    subscriberAgentId: string,
    targetAgentId: string,
    targetServerId: string | null,
  ): string {
    return JSON.stringify([subscriberAgentId, targetAgentId, targetServerId ?? ""]);
  }

  function outgoingWatches(subscriberAgentId: string): BaselineWatchEdge[] {
    const matching: BaselineWatchEdge[] = [];
    for (const watch of watches.values()) {
      if (watch.subscriberAgentId === subscriberAgentId) {
        matching.push(watch);
      }
    }
    return matching;
  }

  function incomingLocalWatches(targetAgentId: string): BaselineWatchEdge[] {
    const matching: BaselineWatchEdge[] = [];
    for (const watch of watches.values()) {
      if (watch.targetAgentId === targetAgentId && watch.targetServerId === null) {
        matching.push(watch);
      }
    }
    return matching;
  }

  function canWatchReachWork(
    watch: BaselineWatchEdge,
    visited: Set<string>,
    options?: { localOnly?: boolean },
  ): boolean {
    const { targetAgentId, targetServerId } = watch;
    if (targetServerId !== null) {
      if (options?.localOnly) return false;
      if (watch.awaitingInitialRun) return true;
      return watch.remoteActive || watch.activeDeliveries > 0;
    }
    if (visited.has(targetAgentId)) return false;
    if (watch.pendingHandoff || watch.activeDeliveries > 0) return true;
    if (deps.hasLocalRootWork(targetAgentId, visited)) return true;
    const nextVisited = new Set(visited);
    nextVisited.add(targetAgentId);
    for (const childWatch of outgoingWatches(targetAgentId)) {
      if (canWatchReachWork(childWatch, nextVisited, options)) return true;
    }
    return false;
  }

  function awaitedCount(agentId: string): number {
    const activeTargets = new Set<string>();
    const visited = new Set<string>([agentId]);
    for (const watch of outgoingWatches(agentId)) {
      if (canWatchReachWork(watch, visited)) {
        activeTargets.add(JSON.stringify([watch.targetAgentId, watch.targetServerId ?? ""]));
      }
    }
    return activeTargets.size;
  }

  function localAwaitedCount(agentId: string): number {
    const activeTargets = new Set<string>();
    const visited = new Set<string>([agentId]);
    for (const watch of outgoingWatches(agentId)) {
      if (watch.targetServerId !== null) continue;
      if (canWatchReachWork(watch, visited, { localOnly: true })) {
        activeTargets.add(watch.targetAgentId);
      }
    }
    return activeTargets.size;
  }

  function refreshAwaitedCounts(seedAgentIds?: readonly string[]): number {
    const candidates = new Set<string>();
    if (seedAgentIds) {
      const queue = [...seedAgentIds];
      const seen = new Set<string>(queue);
      while (queue.length > 0) {
        const current = queue.shift()!;
        candidates.add(current);
        for (const watcher of incomingLocalWatches(current)) {
          const subscriber = watcher.subscriberAgentId;
          if (!seen.has(subscriber)) {
            seen.add(subscriber);
            queue.push(subscriber);
          }
        }
      }
    } else {
      for (const id of lastAwaitedCounts.keys()) candidates.add(id);
      for (const watch of watches.values()) candidates.add(watch.subscriberAgentId);
    }

    let total = 0;
    for (const subscriberId of candidates) {
      const next = awaitedCount(subscriberId);
      const nextLocal = localAwaitedCount(subscriberId);
      if (next === 0) lastAwaitedCounts.delete(subscriberId);
      else lastAwaitedCounts.set(subscriberId, next);
      total += next + nextLocal;
    }
    return total;
  }

  return {
    addEdge(edge: BaselineWatchEdge) {
      watches.set(edgeKey(edge.subscriberAgentId, edge.targetAgentId, edge.targetServerId), edge);
    },
    refreshAwaitedCounts,
    awaitedCount,
    localAwaitedCount,
  };
}

// ---------------------------------------------------------------------------
// 3b. Optimized Wave 38 mirror of the exact same graph kernel (matching
//     packages/server/src/server/agent/agent-subscriptions/index.ts lines 250-430)
//     used so both BEFORE and AFTER run identical synchronous workloads.
// ---------------------------------------------------------------------------

const EMPTY_WATCH_SET: ReadonlySet<BaselineWatchEdge> = new Set();

function targetKey(targetAgentId: string, targetServerId: string | null): string {
  return targetServerId === null ? targetAgentId : `${targetServerId}\0${targetAgentId}`;
}

export function createOptimizedSubscriptionGraph(deps: {
  hasLocalRootWork: (agentId: string, visited?: ReadonlySet<string>) => boolean;
}) {
  const watches = new Map<string, BaselineWatchEdge>();
  const outgoingBySubscriber = new Map<string, Set<BaselineWatchEdge>>();
  const incomingLocalByTarget = new Map<string, Set<BaselineWatchEdge>>();
  const lastAwaitedCounts = new Map<string, number>();

  function edgeKey(
    subscriberAgentId: string,
    targetAgentId: string,
    targetServerId: string | null,
  ): string {
    return targetServerId === null
      ? `${subscriberAgentId}\0\0${targetAgentId}`
      : `${subscriberAgentId}\0${targetServerId}\0${targetAgentId}`;
  }

  function indexWatch(watch: BaselineWatchEdge): void {
    let outgoing = outgoingBySubscriber.get(watch.subscriberAgentId);
    if (!outgoing) {
      outgoing = new Set();
      outgoingBySubscriber.set(watch.subscriberAgentId, outgoing);
    }
    outgoing.add(watch);
    if (watch.targetServerId === null) {
      let incoming = incomingLocalByTarget.get(watch.targetAgentId);
      if (!incoming) {
        incoming = new Set();
        incomingLocalByTarget.set(watch.targetAgentId, incoming);
      }
      incoming.add(watch);
    }
  }

  function outgoingWatches(subscriberAgentId: string): ReadonlySet<BaselineWatchEdge> {
    return outgoingBySubscriber.get(subscriberAgentId) ?? EMPTY_WATCH_SET;
  }

  function incomingLocalWatches(targetAgentId: string): ReadonlySet<BaselineWatchEdge> {
    return incomingLocalByTarget.get(targetAgentId) ?? EMPTY_WATCH_SET;
  }

  function canWatchReachWork(
    watch: BaselineWatchEdge,
    visited: Set<string>,
    localOnly = false,
  ): boolean {
    const { targetAgentId, targetServerId } = watch;
    if (targetServerId !== null) {
      if (localOnly) return false;
      if (watch.awaitingInitialRun) return true;
      return watch.remoteActive || watch.activeDeliveries > 0;
    }
    if (visited.has(targetAgentId)) return false;
    if (watch.pendingHandoff || watch.activeDeliveries > 0) return true;
    if (deps.hasLocalRootWork(targetAgentId, visited)) return true;
    visited.add(targetAgentId);
    try {
      for (const childWatch of outgoingWatches(targetAgentId)) {
        if (canWatchReachWork(childWatch, visited, localOnly)) return true;
      }
      return false;
    } finally {
      visited.delete(targetAgentId);
    }
  }

  function awaitedCount(agentId: string): number {
    const outgoing = outgoingWatches(agentId);
    if (outgoing.size === 0) return 0;
    const activeTargets = new Set<string>();
    const visited = new Set<string>([agentId]);
    for (const watch of outgoing) {
      if (canWatchReachWork(watch, visited)) {
        activeTargets.add(targetKey(watch.targetAgentId, watch.targetServerId));
      }
    }
    return activeTargets.size;
  }

  function localAwaitedCount(agentId: string): number {
    const outgoing = outgoingWatches(agentId);
    if (outgoing.size === 0) return 0;
    const activeTargets = new Set<string>();
    const visited = new Set<string>([agentId]);
    for (const watch of outgoing) {
      if (watch.targetServerId !== null) continue;
      if (canWatchReachWork(watch, visited, true)) {
        activeTargets.add(watch.targetAgentId);
      }
    }
    return activeTargets.size;
  }

  function refreshAwaitedCounts(seedAgentIds?: readonly string[]): number {
    const candidates = new Set<string>();
    if (seedAgentIds) {
      const queue: string[] = [];
      for (const seed of seedAgentIds) {
        if (!candidates.has(seed)) {
          candidates.add(seed);
          queue.push(seed);
        }
      }
      let head = 0;
      while (head < queue.length) {
        const current = queue[head++]!;
        for (const watcher of incomingLocalWatches(current)) {
          const subscriber = watcher.subscriberAgentId;
          if (!candidates.has(subscriber)) {
            candidates.add(subscriber);
            queue.push(subscriber);
          }
        }
      }
    } else {
      for (const id of lastAwaitedCounts.keys()) candidates.add(id);
      for (const id of outgoingBySubscriber.keys()) candidates.add(id);
    }

    let total = 0;
    for (const subscriberId of candidates) {
      const next = awaitedCount(subscriberId);
      if (next === 0) lastAwaitedCounts.delete(subscriberId);
      else lastAwaitedCounts.set(subscriberId, next);
      const nextLocal = next === 0 ? 0 : localAwaitedCount(subscriberId);
      total += next + nextLocal;
    }
    return total;
  }

  return {
    addEdge(edge: BaselineWatchEdge) {
      const key = edgeKey(edge.subscriberAgentId, edge.targetAgentId, edge.targetServerId);
      watches.set(key, edge);
      indexWatch(edge);
    },
    refreshAwaitedCounts,
    awaitedCount,
    localAwaitedCount,
  };
}

// ---------------------------------------------------------------------------
// 4. workspace-replica-incremental (v0.22.1 81466668f: workspace-replica.ts)
// ---------------------------------------------------------------------------

interface WorkspaceDeltaBatchState {
  upsertedWorkspaces: Map<string, WorkspaceDescriptor>;
  removedWorkspaceIds: Set<string>;
  upsertedProjects: Map<string, ProjectDescriptor>;
  removedProjectIds: Set<string>;
  mutationsByKey: Map<string, DirectoryReplicaMutation>;
}

export class BaselineWorkspaceDirectoryReplica {
  private workspaces = new Map<string, WorkspaceDescriptor>();
  private projects = new Map<string, ProjectDescriptor>();
  private workspaceIdsByProject = new Map<string, Set<string>>();

  constructor(private readonly serverId: string) {}

  applyDeltas(deltas: readonly WorkspaceDirectoryDelta[]): DirectoryReplicaMutation[] {
    if (deltas.length === 0) return [];
    const batch: WorkspaceDeltaBatchState = {
      upsertedWorkspaces: new Map(),
      removedWorkspaceIds: new Set(),
      upsertedProjects: new Map(),
      removedProjectIds: new Set(),
      mutationsByKey: new Map(),
    };
    for (const delta of deltas) {
      this.applyDeltaToBatch(delta, batch);
    }
    const store = useSessionStore.getState();
    for (const projectId of batch.removedProjectIds) store.removeProject(this.serverId, projectId);
    for (const project of batch.upsertedProjects.values()) {
      store.upsertProject(this.serverId, project);
    }
    for (const workspaceId of batch.removedWorkspaceIds) {
      store.removeWorkspace(this.serverId, workspaceId);
    }
    if (batch.upsertedWorkspaces.size > 0) {
      store.mergeWorkspaces(this.serverId, batch.upsertedWorkspaces.values());
    }
    return Array.from(batch.mutationsByKey.values());
  }

  private applyDeltaToBatch(delta: WorkspaceDirectoryDelta, batch: WorkspaceDeltaBatchState): void {
    if (delta.kind === "script_status") {
      this.applyScriptStatusToBatch(delta.update, batch);
      return;
    }
    if ("projectId" in delta || "project" in delta) {
      this.applyProjectDeltaToBatch(delta, batch);
      return;
    }
    if (delta.kind === "remove") {
      this.applyWorkspaceRemoveToBatch(delta, batch);
      return;
    }
    const workspace = normalizeWorkspaceDescriptor(delta.workspace);
    if (shouldSuppressWorkspaceForLocalArchive({ serverId: this.serverId, workspace })) {
      if (this.workspaces.has(workspace.id)) this.recordBatchWorkspaceDelete(workspace.id, batch);
      return;
    }
    this.recordBatchWorkspaceUpsert(workspace, batch);
  }

  private applyScriptStatusToBatch(
    update: ScriptStatusUpdateMessage["payload"],
    batch: WorkspaceDeltaBatchState,
  ): void {
    const workspaceId = resolveWorkspaceMapKeyByIdentity({
      workspaces: this.workspaces,
      workspaceId: update.workspaceId,
    });
    const workspace = workspaceId ? this.workspaces.get(workspaceId) : undefined;
    if (!workspace || equal(workspace.scripts, update.scripts)) return;
    this.recordBatchWorkspaceUpsert(
      {
        ...workspace,
        scripts: update.scripts.map((script) => ({ ...script })),
      },
      batch,
    );
  }

  private applyProjectDeltaToBatch(
    delta: Extract<SessionOutboundMessage, { type: "project.update" }>["payload"],
    batch: WorkspaceDeltaBatchState,
  ): void {
    if (delta.kind === "remove") {
      this.recordBatchProjectDelete(delta.projectId, batch);
      for (const workspaceId of Array.from(this.workspaceIdsByProject.get(delta.projectId) ?? [])) {
        this.recordBatchWorkspaceDelete(workspaceId, batch);
      }
      return;
    }
    const project = normalizeProjectDescriptor(delta.project);
    this.recordBatchProjectUpsert(project, batch);
    for (const workspaceId of this.workspaceIdsByProject.get(project.projectId) ?? []) {
      const workspace = this.workspaces.get(workspaceId);
      if (!workspace) continue;
      this.recordBatchWorkspaceUpsert(
        {
          ...workspace,
          projectDisplayName: project.projectDisplayName,
          projectCustomName: project.projectCustomName,
          projectCustomIconRevision: project.projectCustomIconRevision,
          projectRootPath: project.projectRootPath,
          projectKind: project.projectKind,
        },
        batch,
      );
    }
  }

  private applyWorkspaceRemoveToBatch(
    delta: Extract<SessionOutboundMessage, { type: "workspace_update" }>["payload"] & {
      kind: "remove";
    },
    batch: WorkspaceDeltaBatchState,
  ): void {
    if (
      shouldSuppressWorkspaceRemovalForLocalUndo({
        serverId: this.serverId,
        workspaceId: delta.id,
      })
    ) {
      return;
    }
    this.recordBatchWorkspaceDelete(delta.id, batch);
    if (delta.emptyProject) {
      this.recordBatchProjectUpsert(normalizeProjectDescriptor(delta.emptyProject), batch);
    }
    if (delta.removedProjectId) {
      this.recordBatchProjectDelete(delta.removedProjectId, batch);
    }
    clearWorkspaceArchivePending({ serverId: this.serverId, workspaceId: delta.id });
    useWorkspaceSetupStore
      .getState()
      .removeWorkspace({ serverId: this.serverId, workspaceId: delta.id });
  }

  private recordBatchWorkspaceUpsert(
    workspace: WorkspaceDescriptor,
    batch: WorkspaceDeltaBatchState,
  ): void {
    this.applySetupStatus(workspace);
    this.reindexWorkspace(this.workspaces.get(workspace.id), workspace);
    this.workspaces.set(workspace.id, workspace);
    batch.removedWorkspaceIds.delete(workspace.id);
    batch.upsertedWorkspaces.set(workspace.id, workspace);
    batch.mutationsByKey.set(`workspace:${workspace.id}`, {
      kind: "workspace",
      type: "upsert",
      id: workspace.id,
      value: workspace,
    });
  }

  private recordBatchWorkspaceDelete(workspaceId: string, batch: WorkspaceDeltaBatchState): void {
    const workspace = this.workspaces.get(workspaceId);
    if (workspace) this.unindexWorkspace(workspace);
    this.workspaces.delete(workspaceId);
    batch.upsertedWorkspaces.delete(workspaceId);
    batch.removedWorkspaceIds.add(workspaceId);
    batch.mutationsByKey.set(`workspace:${workspaceId}`, {
      kind: "workspace",
      type: "delete",
      id: workspaceId,
    });
  }

  private recordBatchProjectUpsert(
    project: ProjectDescriptor,
    batch: WorkspaceDeltaBatchState,
  ): void {
    this.projects.set(project.projectId, project);
    batch.removedProjectIds.delete(project.projectId);
    batch.upsertedProjects.set(project.projectId, project);
    batch.mutationsByKey.set(`project:${project.projectId}`, {
      kind: "project",
      type: "upsert",
      id: project.projectId,
      value: project,
    });
  }

  private recordBatchProjectDelete(projectId: string, batch: WorkspaceDeltaBatchState): void {
    this.projects.delete(projectId);
    batch.upsertedProjects.delete(projectId);
    batch.removedProjectIds.add(projectId);
    batch.mutationsByKey.set(`project:${projectId}`, {
      kind: "project",
      type: "delete",
      id: projectId,
    });
  }

  commitSnapshot(
    snapshot: WorkspaceDirectorySnapshot,
    deltas: readonly WorkspaceDirectoryDelta[],
  ): DirectoryReplicaMutation[] {
    this.replace(snapshot);
    const mutations = this.applyDeltas(deltas);
    useSessionStore.getState().setHasHydratedWorkspaces(this.serverId, true);
    return mutations;
  }

  snapshot(): WorkspaceDirectorySnapshot {
    return { workspaces: this.workspaces, projects: this.projects };
  }

  private replace(snapshot: WorkspaceDirectorySnapshot): void {
    this.workspaces = new Map(snapshot.workspaces);
    this.projects = new Map(snapshot.projects);
    this.workspaceIdsByProject.clear();
    for (const workspace of this.workspaces.values()) {
      this.applySetupStatus(workspace);
      this.reindexWorkspace(undefined, workspace);
    }
    const store = useSessionStore.getState();
    store.setWorkspaces(this.serverId, this.workspaces);
    store.setProjects(this.serverId, this.projects.values());
  }

  private applySetupStatus(workspace: WorkspaceDescriptor): void {
    useWorkspaceSetupStore.getState().applySetupStatus({
      serverId: this.serverId,
      workspaceId: workspace.id,
      status: workspace.setupStatus,
    });
  }

  private reindexWorkspace(
    previous: WorkspaceDescriptor | undefined,
    next: WorkspaceDescriptor,
  ): void {
    if (previous && previous.projectId !== next.projectId) {
      this.unindexWorkspace(previous);
    }
    let ids = this.workspaceIdsByProject.get(next.projectId);
    if (!ids) {
      ids = new Set();
      this.workspaceIdsByProject.set(next.projectId, ids);
    }
    ids.add(next.id);
  }

  private unindexWorkspace(workspace: WorkspaceDescriptor): void {
    const ids = this.workspaceIdsByProject.get(workspace.projectId);
    if (!ids) return;
    ids.delete(workspace.id);
    if (ids.size === 0) this.workspaceIdsByProject.delete(workspace.projectId);
  }
}
