import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  compareMatchClasses,
  textFieldsMatchClass,
  type MatchClass,
} from "../paseo/packages/protocol/src/search/text-match.ts";
import {
  getWorkspaceStateBucketPriority,
  type WorkspaceStateBucket,
} from "../paseo/packages/protocol/src/agent-state-bucket.ts";
import {
  expandUserPath,
  isSameOrDescendantPath,
} from "../paseo/packages/server/src/server/path-utils.ts";
import { SortablePager } from "../paseo/packages/server/src/server/pagination/sortable-pager.ts";
import {
  extractMetadataSearchFields,
  resolveWorkspaceRecencyMs,
  WorkspaceDirectory,
} from "../paseo/packages/server/src/server/workspace-directory.ts";
import {
  createPersistedWorkspaceRecord,
  resolveProjectDisplayName,
  resolveWorkspaceDisplayName,
  type PersistedProjectRecord,
  type PersistedWorkspaceRecord,
  type WorkspaceActivityRecord,
} from "../paseo/packages/server/src/server/workspace-registry.ts";
import type {
  SessionInboundMessage,
  WorkspaceDescriptorPayload,
} from "../paseo/packages/server/src/server/messages.ts";

type FetchWorkspacesRequestMessage = Extract<
  SessionInboundMessage,
  { type: "fetch_workspaces_request" }
>;
type FetchWorkspacesRequestFilter = NonNullable<FetchWorkspacesRequestMessage["filter"]>;
type FetchWorkspacesRequestSort = NonNullable<FetchWorkspacesRequestMessage["sort"]>[number];

const MATCH_CLASS_CURSOR_ORDER: Record<MatchClass, number> = {
  word: 0,
  "inside-word": 1,
  scattered: 2,
};

interface WorkspaceDiscoveryCursor {
  mode: "workspace_discovery";
  hasQuery: boolean;
  matchClassRank: number | null;
  recencyMs: number;
  id: string;
}

function encodeDiscoveryCursor(input: {
  hasQuery: boolean;
  matchClass: MatchClass | null;
  recencyMs: number;
  id: string;
}): string {
  const payload: WorkspaceDiscoveryCursor = {
    mode: "workspace_discovery",
    hasQuery: input.hasQuery,
    matchClassRank: input.matchClass ? MATCH_CLASS_CURSOR_ORDER[input.matchClass] : null,
    recencyMs: input.recencyMs,
    id: input.id,
  };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeDiscoveryCursor(token: string): WorkspaceDiscoveryCursor {
  return JSON.parse(Buffer.from(token, "base64url").toString("utf8")) as WorkspaceDiscoveryCursor;
}

/** Exact pre-optimization baseline for cursor check (uncached localeCompare). */
function baselineIsAfterDiscoveryCursor(
  item: {
    matchClass: MatchClass | null;
    recencyMs: number;
    workspace: Pick<WorkspaceActivityRecord, "workspaceId">;
  },
  cursor: WorkspaceDiscoveryCursor,
): boolean {
  if (cursor.hasQuery) {
    const itemRank = item.matchClass
      ? MATCH_CLASS_CURSOR_ORDER[item.matchClass]
      : Number.MAX_SAFE_INTEGER;
    const cursorRank = cursor.matchClassRank ?? Number.MAX_SAFE_INTEGER;
    if (itemRank !== cursorRank) {
      return itemRank > cursorRank;
    }
  }
  if (item.recencyMs !== cursor.recencyMs) {
    return item.recencyMs < cursor.recencyMs;
  }
  return item.workspace.workspaceId.localeCompare(cursor.id) > 0;
}

/** Exact pre-optimization baseline for cwd matching (unhoisted expandUserPath). */
function baselineMatchesWorkspaceCwd(filterCwd: string | undefined, candidateCwd: string): boolean {
  const trimmed = filterCwd?.trim();
  if (!trimmed) return true;
  return isSameOrDescendantPath(expandUserPath(trimmed), expandUserPath(candidateCwd));
}

/** Exact pre-optimization baseline for filter evaluation (unhoisted textFieldsMatchClass & cwd). */
function baselineEvaluateFilter(
  workspace: PersistedWorkspaceRecord,
  project: PersistedProjectRecord | undefined,
  filter: FetchWorkspacesRequestFilter | undefined,
): { matched: boolean; matchClass: MatchClass | null } {
  const queryFilter = filter?.query?.trim() ?? "";
  if (
    workspace.background === true &&
    filter?.includeBackground !== true &&
    queryFilter !== workspace.workspaceId
  ) {
    return { matched: false, matchClass: null };
  }
  if (!filter) {
    return { matched: true, matchClass: null };
  }
  const projectIdFilter = filter.projectId?.trim();
  if (projectIdFilter && projectIdFilter.length > 0 && workspace.projectId !== projectIdFilter) {
    return { matched: false, matchClass: null };
  }
  if (!baselineMatchesWorkspaceCwd(filter.cwd, workspace.cwd)) {
    return { matched: false, matchClass: null };
  }
  if (queryFilter.length > 0) {
    const fields = [
      resolveWorkspaceDisplayName(workspace),
      workspace.title ?? "",
      workspace.branch ?? "",
      project ? resolveProjectDisplayName(project) : "",
      workspace.projectId,
      workspace.cwd,
      workspace.workspaceId,
      ...(workspace.labels ?? []),
      ...extractMetadataSearchFields(workspace.metadata),
    ];
    const matchClass = textFieldsMatchClass(queryFilter, fields);
    return { matched: matchClass !== null, matchClass };
  }
  return { matched: true, matchClass: null };
}

function activeWorkspaceRecords(
  workspaces: PersistedWorkspaceRecord[],
  projects: PersistedProjectRecord[],
): PersistedWorkspaceRecord[] {
  const archivedProjects = new Set(
    projects.filter((project) => project.archivedAt).map((project) => project.projectId),
  );
  return workspaces.filter(
    (workspace) => !workspace.archivedAt && !archivedProjects.has(workspace.projectId),
  );
}

const baselineRecordPager = new SortablePager<
  {
    workspace: PersistedWorkspaceRecord;
    status: WorkspaceStateBucket;
    name: string;
    recencyMs: number;
  },
  FetchWorkspacesRequestSort["key"]
>({
  validKeys: ["status_priority", "activity_at", "name", "project_id"] as const,
  defaultSort: [{ key: "activity_at", direction: "desc" }],
  label: "fetch_workspaces",
  getId: (item) => item.workspace.workspaceId,
  getSortValue: (item, key) => {
    switch (key) {
      case "status_priority":
        return getWorkspaceStateBucketPriority(item.status);
      case "activity_at":
        return item.recencyMs > 0 ? item.recencyMs : null;
      case "name":
        return item.name;
      case "project_id":
        return item.workspace.projectId.toLocaleLowerCase();
    }
  },
});

interface PageSummary {
  ids: string[];
  totalCount: number;
  hasMore: boolean;
  nextCursor: string | null;
  prevCursor: string | null;
}

/**
 * Exact pre-optimization `WorkspaceDirectory` subset for paired apples-to-apples benchmarking:
 * unhoisted `textFieldsMatchClass` + unhoisted `expandUserPath(filterCwd)` + uncached `.localeCompare`
 * + full O(N log N) sort before cursor filtering and slicing.
 */
class BaselineWorkspaceDirectory {
  constructor(
    private readonly deps: {
      projects: PersistedProjectRecord[];
      projectsById: ReadonlyMap<string, PersistedProjectRecord>;
      workspaces: PersistedWorkspaceRecord[];
      workspaceById: ReadonlyMap<string, PersistedWorkspaceRecord>;
      coldByProject: ReadonlyMap<string, WorkspaceActivityRecord[]>;
      lastUserMessageTimes: ReadonlyMap<string, string>;
      buildDescriptors: (
        records: PersistedWorkspaceRecord[],
      ) => Promise<Map<string, WorkspaceDescriptorPayload>>;
    },
  ) {}

  async listFetchEntries(request: FetchWorkspacesRequestMessage): Promise<PageSummary> {
    const filter = request.filter;
    const limit = request.page?.limit ?? 200;
    const cursorToken = request.page?.cursor;
    const coldProjectId =
      !request.sort?.length && !filter?.query?.trim() && !filter?.cwd?.trim()
        ? filter?.projectId?.trim()
        : undefined;

    if (coldProjectId) {
      const projected = this.deps.coldByProject.get(coldProjectId) ?? [];
      const includeBackground = filter?.includeBackground === true;
      const candidates = projected.filter(
        (workspace) => includeBackground || !workspace.background,
      );
      const cursor = cursorToken ? decodeDiscoveryCursor(cursorToken) : null;
      const candidatesWithRecency = candidates.map((workspace) => ({
        workspace,
        matchClass: null,
        recencyMs: resolveWorkspaceRecencyMs(
          workspace,
          this.deps.lastUserMessageTimes.get(workspace.workspaceId),
        ),
      }));
      const eligible = cursor
        ? candidatesWithRecency.filter((row) => baselineIsAfterDiscoveryCursor(row, cursor))
        : candidatesWithRecency;
      eligible.sort(
        (left, right) =>
          right.recencyMs - left.recencyMs ||
          left.workspace.workspaceId.localeCompare(right.workspace.workspaceId),
      );
      const hasMore = eligible.length > limit;
      const selected = eligible.slice(0, limit);
      const ids = selected.map(({ workspace }) => workspace.workspaceId);
      const records = ids.flatMap((id) => {
        const found = this.deps.workspaceById.get(id);
        return found ? [found] : [];
      });
      await this.deps.buildDescriptors(records);
      const last = selected.at(-1);
      const nextCursor =
        hasMore && last
          ? encodeDiscoveryCursor({
              hasQuery: false,
              matchClass: null,
              recencyMs: last.recencyMs,
              id: last.workspace.workspaceId,
            })
          : null;
      return {
        ids,
        totalCount: candidates.length,
        hasMore,
        nextCursor,
        prevCursor: cursorToken ?? null,
      };
    }

    const activeRecords = activeWorkspaceRecords(this.deps.workspaces, this.deps.projects);
    if (!request.sort?.length) {
      const hasQuery = Boolean(filter?.query?.trim());
      const decodedCursor = cursorToken ? decodeDiscoveryCursor(cursorToken) : null;
      const matched: Array<{ workspace: PersistedWorkspaceRecord; matchClass: MatchClass | null }> =
        [];
      for (const workspace of activeRecords) {
        const evaluation = baselineEvaluateFilter(
          workspace,
          this.deps.projectsById.get(workspace.projectId),
          filter,
        );
        if (evaluation.matched) {
          matched.push({ workspace, matchClass: evaluation.matchClass });
        }
      }
      const totalCount = matched.length;
      if (totalCount === 0) {
        return {
          ids: [],
          totalCount: 0,
          hasMore: false,
          nextCursor: null,
          prevCursor: cursorToken ?? null,
        };
      }
      const ranked = matched
        .map((entry) => ({
          workspace: entry.workspace,
          matchClass: entry.matchClass,
          recencyMs: resolveWorkspaceRecencyMs(
            entry.workspace,
            this.deps.lastUserMessageTimes.get(entry.workspace.workspaceId),
          ),
        }))
        .sort((left, right) => {
          if (hasQuery && left.matchClass && right.matchClass) {
            const classDelta = compareMatchClasses(left.matchClass, right.matchClass);
            if (classDelta !== 0) return classDelta;
          }
          if (right.recencyMs !== left.recencyMs) {
            return right.recencyMs - left.recencyMs;
          }
          return left.workspace.workspaceId.localeCompare(right.workspace.workspaceId);
        });
      const afterCursor = decodedCursor
        ? ranked.filter((item) => baselineIsAfterDiscoveryCursor(item, decodedCursor))
        : ranked;
      const sliced = afterCursor.slice(0, limit);
      const hasMore = sliced.length < afterCursor.length;
      const lastSelected = sliced.at(-1);
      const nextCursor =
        hasMore && lastSelected
          ? encodeDiscoveryCursor({
              hasQuery,
              matchClass: lastSelected.matchClass,
              recencyMs: lastSelected.recencyMs,
              id: lastSelected.workspace.workspaceId,
            })
          : null;
      const slicedRecords = sliced.map((entry) => entry.workspace);
      await this.deps.buildDescriptors(slicedRecords);
      return {
        ids: slicedRecords.map((workspace) => workspace.workspaceId),
        totalCount,
        hasMore,
        nextCursor,
        prevCursor: cursorToken ?? null,
      };
    }

    const normalizedSort = baselineRecordPager.normalizeSort(request.sort);
    const candidateRecords = activeRecords.filter(
      (workspace) =>
        baselineEvaluateFilter(workspace, this.deps.projectsById.get(workspace.projectId), filter)
          .matched,
    );
    const totalCount = candidateRecords.length;
    const decodedCursor = cursorToken
      ? baselineRecordPager.decode(cursorToken, normalizedSort)
      : null;
    const needsActivity = normalizedSort.some((spec) => spec.key === "activity_at");
    const needsName = normalizedSort.some((spec) => spec.key === "name");
    const sortableItems = candidateRecords.map((workspace) => ({
      workspace,
      status: "done" as WorkspaceStateBucket,
      name: needsName ? resolveWorkspaceDisplayName(workspace).toLocaleLowerCase() : "",
      recencyMs: needsActivity
        ? resolveWorkspaceRecencyMs(
            workspace,
            this.deps.lastUserMessageTimes.get(workspace.workspaceId),
          )
        : 0,
    }));
    sortableItems.sort((left, right) => baselineRecordPager.compare(left, right, normalizedSort));
    const afterCursor = decodedCursor
      ? sortableItems.filter(
          (item) => baselineRecordPager.compareWithCursor(item, decodedCursor, normalizedSort) > 0,
        )
      : sortableItems;
    const pagedItems = afterCursor.slice(0, limit);
    const hasMore = afterCursor.length > limit;
    const nextCursor =
      hasMore && pagedItems.length > 0
        ? baselineRecordPager.encode(pagedItems[pagedItems.length - 1]!, normalizedSort)
        : null;
    const pagedRecords = pagedItems.map((item) => item.workspace);
    await this.deps.buildDescriptors(pagedRecords);
    return {
      ids: pagedRecords.map((workspace) => workspace.workspaceId),
      totalCount,
      hasMore,
      nextCursor,
      prevCursor: cursorToken ?? null,
    };
  }
}

function buildDataset(count: number) {
  const home = homedir();
  const projects: PersistedProjectRecord[] = Array.from({ length: 8 }, (_, idx) => ({
    projectId: `prj_${String(idx).padStart(2, "0")}`,
    rootPath: join(home, "dev", `repo-${idx}`),
    kind: "git",
    displayName: `Repo ${idx}`,
    customName: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    archivedAt: null,
  }));
  const projectsById = new Map(projects.map((p) => [p.projectId, p] as const));

  // Deliberately create many timestamp ties (~20 distinct timestamps across thousands of workspaces)
  const timestamps = Array.from({ length: 20 }, (_, i) =>
    new Date(Date.UTC(2026, 5, 1, 0, i * 15, 0)).toISOString(),
  );
  const namePatterns = [
    "relay-worker",
    "unrelayed-sync",
    "r-e-l-a-y-pipeline",
    "billing-service",
    "auth-gateway",
    "frontend-shell",
  ];

  let state = 0x51a7c3d9;
  const nextInt = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  };

  const workspaces: PersistedWorkspaceRecord[] = [];
  const lastUserMessageTimes = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    const project = projects[i % projects.length]!;
    const rand = nextInt();
    const id = `wks_${String(rand % 1_000_000).padStart(6, "0")}_${String(i).padStart(5, "0")}`;
    const ts = timestamps[rand % timestamps.length]!;
    const pattern = namePatterns[i % namePatterns.length]!;
    workspaces.push(
      createPersistedWorkspaceRecord({
        workspaceId: id,
        projectId: project.projectId,
        cwd: join(project.rootPath, "worktrees", `${pattern}-${i}`),
        kind: "worktree",
        displayName: `${pattern}-${i % 97}`,
        branch: `feat/${pattern}-${i % 41}`,
        background: i % 17 === 0,
        createdAt: ts,
        updatedAt: ts,
      }),
    );
    if (i % 3 === 0) {
      lastUserMessageTimes.set(id, timestamps[(rand + 3) % timestamps.length]!);
    }
  }

  const workspaceById = new Map(workspaces.map((w) => [w.workspaceId, w] as const));
  const coldByProject = new Map<string, WorkspaceActivityRecord[]>();
  for (const w of workspaces) {
    let list = coldByProject.get(w.projectId);
    if (!list) {
      list = [];
      coldByProject.set(w.projectId, list);
    }
    list.push({
      workspaceId: w.workspaceId,
      projectId: w.projectId,
      background: w.background,
      createdAt: w.createdAt,
      updatedAt: w.updatedAt,
    });
  }

  const buildDescriptor = async (workspace: PersistedWorkspaceRecord) => {
    const projectRecord = projectsById.get(workspace.projectId) ?? null;
    return {
      id: workspace.workspaceId,
      projectId: workspace.projectId,
      projectDisplayName: projectRecord?.displayName ?? workspace.projectId,
      projectCustomName: null,
      projectRootPath: projectRecord?.rootPath ?? workspace.cwd,
      workspaceDirectory: workspace.cwd,
      projectKind: "git",
      workspaceKind: workspace.kind,
      background: workspace.background,
      name: workspace.displayName,
      archivingAt: null,
      status: "done",
      activityAt: null,
      diffStat: null,
      scripts: [],
      gitRuntime: null,
      githubRuntime: null,
    } satisfies WorkspaceDescriptorPayload;
  };

  const logger = {
    debug() {},
    info() {},
    warn() {},
    error() {},
    trace() {},
    fatal() {},
    child() {
      return this;
    },
  } as unknown as ConstructorParameters<typeof WorkspaceDirectory>[0]["logger"];

  const directory = new WorkspaceDirectory({
    workspacePagePreview: true,
    logger,
    getArchivingAt: () => null,
    projectRegistry: {
      list: async () => projects,
      get: async (id) => projectsById.get(id) ?? null,
    },
    workspaceRegistry: {
      listActive: async () => workspaces,
      get: async (id) => workspaceById.get(id) ?? null,
      getMany: async (ids) =>
        ids.flatMap((id) => {
          const found = workspaceById.get(id);
          return found ? [found] : [];
        }),
      listColdProjectActivity: (projectId) => coldByProject.get(projectId) ?? [],
    },
    listAgentPayloads: async () => [],
    workspaceLastUserMessageTimes: async () => lastUserMessageTimes,
    listProviderSubagentActivity: async () => [],
    listTerminalActivityContributions: async () => [],
    isProviderVisibleToClient: () => true,
    resolveWorkspaceName: (workspace) => resolveWorkspaceDisplayName(workspace),
    buildWorkspaceDescriptor: ({ workspace }) => buildDescriptor(workspace),
  });

  const baseline = new BaselineWorkspaceDirectory({
    projects,
    projectsById,
    workspaces,
    workspaceById,
    coldByProject,
    lastUserMessageTimes,
    buildDescriptors: async (records) => {
      const descriptors = await Promise.all(records.map((workspace) => buildDescriptor(workspace)));
      return new Map(descriptors.map((d) => [d.id, d] as const));
    },
  });

  return { projects, coldByProject, directory, baseline };
}

async function summarizeOptimized(
  directory: WorkspaceDirectory,
  request: FetchWorkspacesRequestMessage,
): Promise<PageSummary> {
  const result = await directory.listFetchEntries(request);
  return {
    ids: result.entries.map((entry) => entry.id),
    totalCount: result.pageInfo.totalCount,
    hasMore: result.pageInfo.hasMore,
    nextCursor: result.pageInfo.nextCursor,
    prevCursor: result.pageInfo.prevCursor,
  };
}

async function measureMedianMs(runs: number, fn: () => Promise<unknown>): Promise<number> {
  await fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

async function runSuite(count: number) {
  const { projects, coldByProject, directory, baseline } = buildDataset(count);
  const limit = 50;
  const runs = count >= 20_000 ? 5 : 7;

  const benchCase = async (label: string, request: FetchWorkspacesRequestMessage) => {
    const baseResult = await baseline.listFetchEntries(request);
    const optResult = await summarizeOptimized(directory, request);
    assert.deepEqual(optResult, baseResult, `${count} ${label} mismatch`);

    const baseMs = await measureMedianMs(runs, () => baseline.listFetchEntries(request));
    const optMs = await measureMedianMs(runs, () => summarizeOptimized(directory, request));
    const speedup = baseMs / Math.max(optMs, 1e-6);
    console.log(
      `${count} workspaces, ${label}: baseline=${baseMs.toFixed(2)}ms optimized=${optMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
    );
    return optResult;
  };

  // 1. queryFromLoadedRecords with query + cwd filter + ties
  const q1 = await benchCase(`query+cwd page 1 (limit=${limit})`, {
    type: "fetch_workspaces_request",
    requestId: "bench-q1",
    filter: { query: "relay", cwd: "~/dev/repo-0" },
    page: { limit },
  });
  if (q1.nextCursor) {
    await benchCase(`query+cwd page 2 (cursor, limit=${limit})`, {
      type: "fetch_workspaces_request",
      requestId: "bench-q2",
      filter: { query: "relay", cwd: "~/dev/repo-0" },
      page: { limit, cursor: q1.nextCursor },
    });
  }

  // 2. queryFromLoadedRecords unfiltered with ties
  const u1 = await benchCase(`unfiltered discovery page 1 (limit=${limit})`, {
    type: "fetch_workspaces_request",
    requestId: "bench-u1",
    page: { limit },
  });
  await benchCase(`unfiltered discovery page 2 (cursor, limit=${limit})`, {
    type: "fetch_workspaces_request",
    requestId: "bench-u2",
    page: { limit, cursor: u1.nextCursor! },
  });

  // 3. readColdProjectActivityPage
  const projectId = projects[0]!.projectId;
  const projectCount = coldByProject.get(projectId)!.length;
  const c1 = await benchCase(
    `cold project activity (${projectCount} in project) page 1 (limit=${limit})`,
    {
      type: "fetch_workspaces_request",
      requestId: "bench-cold-1",
      filter: { projectId },
      page: { limit },
    },
  );
  await benchCase(
    `cold project activity (${projectCount} in project) page 2 (cursor, limit=${limit})`,
    {
      type: "fetch_workspaces_request",
      requestId: "bench-cold-2",
      filter: { projectId },
      page: { limit, cursor: c1.nextCursor! },
    },
  );

  // 4. listSortedRecordsPage (multi-key sort: project_id asc + name asc)
  const sort: FetchWorkspacesRequestSort[] = [
    { key: "project_id", direction: "asc" },
    { key: "name", direction: "asc" },
  ];
  const s1 = await benchCase(`sorted (project_id+name) page 1 (limit=${limit})`, {
    type: "fetch_workspaces_request",
    requestId: "bench-sorted-1",
    sort,
    page: { limit },
  });
  await benchCase(`sorted (project_id+name) page 2 (cursor, limit=${limit})`, {
    type: "fetch_workspaces_request",
    requestId: "bench-sorted-2",
    sort,
    page: { limit, cursor: s1.nextCursor! },
  });
}

for (const count of [5_000, 20_000]) {
  await runSuite(count);
}
