import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import pino from "../paseo/node_modules/pino/pino.js";
import {
  agentCatalogSchema,
  SqliteAgentCatalog,
} from "../paseo/packages/server/src/server/agent/agent-catalog-storage.ts";
import {
  AgentStorage,
  type StoredAgentRecord,
} from "../paseo/packages/server/src/server/agent/agent-storage.ts";
import {
  AgentDirectory,
  type AgentDirectoryCandidate,
} from "../paseo/packages/server/src/server/agent/directory.ts";
import {
  collectAgentDirectoryBatches,
  collectAgentDirectoryPage,
  collectAgentDirectorySearchPage,
} from "../paseo/packages/server/src/server/agent/directory-page.ts";
import { SortablePager } from "../paseo/packages/server/src/server/pagination/sortable-pager.ts";
import type {
  AgentSnapshotPayload,
  ProjectPlacementPayload,
} from "../paseo/packages/server/src/server/messages.ts";
import { createRestartRecovery } from "../paseo/packages/server/src/server/agent/restart-recovery/index.ts";
import { timelineSchema } from "../paseo/packages/server/src/server/agent/timeline/internal/sqlite-backend.ts";
import { openDaemonDatabase } from "../paseo/packages/server/src/server/database/index.ts";

const count = Number(process.argv[2] ?? 100_000);
if (!Number.isSafeInteger(count) || count < 1) throw new Error("Expected a positive agent count");
const mostlyArchived = process.argv.includes("--mostly-archived");
const providerHandles = process.argv.includes("--provider-handles");
const historyMigration = process.argv.includes("--history-migration");
const titleIndexMigration = process.argv.includes("--title-index-migration");
const decimalIdIndexMigration = process.argv.includes("--decimal-id-index-migration");
const scanHistoryTies = process.argv.includes("--scan-history-ties");
const decimalHistoryTies = process.argv.includes("--decimal-history-ties");
const historyTies = decimalHistoryTies || process.argv.includes("--history-ties");
const historyIndex = historyTies || process.argv.includes("--history-index");
const fixtureId = (index: number) =>
  decimalHistoryTies
    ? String(index).padStart(12, "0")
    : historyTies
      ? `00000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`
      : String(index);
const archivedPage = process.argv.includes("--archived-page");
const archivedSearch = process.argv.includes("--archived-search");
const archivedPlacementSearch = process.argv.includes("--archived-placement-search");
const denseArchivedSearch = process.argv.includes("--dense-archived-search");
if (archivedPlacementSearch && (!archivedSearch || count < 2)) {
  throw new Error("A placement match needs an archived search with at least two records");
}
if (denseArchivedSearch && (!archivedSearch || archivedPage || archivedPlacementSearch)) {
  throw new Error("A dense search requires --archived-search without another archive mode");
}
const searchBaseline = process.argv.includes("--search-baseline");
const scanUntitled = process.argv.includes("--scan-untitled");
const abortArchivePreflight = process.argv.includes("--abort-archive-preflight");
const abortArchivedSearch =
  process.argv.includes("--abort-archived-search") || abortArchivePreflight;
if (
  abortArchivePreflight &&
  (!archivedSearch || scanUntitled || searchBaseline || archivedPlacementSearch)
) {
  throw new Error("Preflight cancellation requires indexed archived search");
}
const archivedListing = process.argv.includes("--archived-listing");
const catalogUpserts = process.argv.includes("--catalog-upserts");
const importList = process.argv.includes("--import-list");
const mixedImportProviders = process.argv.includes("--mixed-import-providers");
const importBaseline = process.argv
  .find((arg) => arg.startsWith("--import-baseline="))
  ?.slice("--import-baseline=".length);
const executionLookup = process.argv.includes("--execution-lookup");
const executionOwner = {
  kind: "daemon",
  daemonId: "fixture-daemon",
  executionId: "fixture-execution",
} as const;
const sparseWorkspaceArg = process.argv.find(
  (arg) => arg === "--sparse-workspace-request" || arg.startsWith("--sparse-workspace-request="),
);
const sparseWorkspaceCount = sparseWorkspaceArg
  ? Number(sparseWorkspaceArg.split("=")[1] ?? 1_000_000)
  : 0;
const compareSparseStorageOrder = process.argv.includes("--compare-sparse-storage-order");
const sparseSecondMatch = process.argv.includes("--sparse-second-match");
const sparsePromptRequest = process.argv.includes("--sparse-prompt-request");
const loadedSparseWorkspaces = process.argv.includes("--loaded-sparse-workspaces");
if (
  sparseWorkspaceArg &&
  (!Number.isSafeInteger(sparseWorkspaceCount) || sparseWorkspaceCount < 1)
) {
  throw new Error("Expected a positive sparse workspace request size");
}
if (sparseSecondMatch && sparseWorkspaceCount < 2) {
  throw new Error("A second match requires at least two requested workspaces");
}
const logger = pino({ level: "silent" });
const open = (directory: string, migrations = agentCatalogSchema.migrations) =>
  openDaemonDatabase({
    path: join(directory, "paseo.db"),
    logger,
    modules: [timelineSchema, { ...agentCatalogSchema, migrations }],
  });

function* fixture(): Iterable<StoredAgentRecord> {
  const timestamp = "2026-01-01T00:00:00.000Z";
  for (let i = 0; i < count; i++) {
    const provider = mixedImportProviders && i >= 32 ? "claude" : "codex";
    yield {
      id: fixtureId(i),
      provider,
      cwd: "/fixture",
      workspaceId:
        archivedPlacementSearch && i === count - 1
          ? "matching-workspace"
          : abortArchivePreflight
            ? String(i % 64)
            : "0",
      createdAt: timestamp,
      updatedAt:
        historyIndex && !historyTies
          ? new Date(Date.parse(timestamp) + i * 1000).toISOString()
          : timestamp,
      lastUserMessageAt: timestamp,
      lastStatus: "closed",
      labels: {},
      ...(archivedSearch && i === 0 ? { title: "Needle" } : {}),
      ...(providerHandles
        ? {
            persistence: { provider, sessionId: `session-${i}` },
            previousSessions: [
              { provider: i === 32 ? "codex" : provider, sessionId: `previous-${i}` },
            ],
          }
        : {}),
      ...(executionLookup && i === count - 1 ? { owner: executionOwner } : {}),
      archivedAt: (mostlyArchived ? i >= 32 : i % 4 !== 0) ? timestamp : undefined,
    };
  }
}

async function reopen(directory: string) {
  const start = performance.now();
  const usage = process.cpuUsage();
  const database = open(directory);
  const openWallMs = performance.now() - start;
  try {
    const catalog = new SqliteAgentCatalog(database);
    const storage = new AgentStorage(join(directory, "agents"), logger, catalog);
    await storage.initialize();
    if (catalogUpserts) {
      let reads = 0;
      const find = catalog.find.bind(catalog);
      catalog.find = (id) => {
        reads++;
        return find(id);
      };
      const writes = Math.min(10_000, count);
      let completed = 0;
      const started = performance.now();
      const cpuStarted = process.cpuUsage();
      for (const record of fixture()) {
        await storage.upsert({ ...record, title: "Replaced" });
        if (++completed === writes) break;
      }
      const upsertWallMs = performance.now() - started;
      const cpu = process.cpuUsage(cpuStarted);
      const upsertCpuMs = (cpu.user + cpu.system) / 1000;
      const upsertReads = reads;
      if ((await storage.get(fixtureId(writes - 1)))?.title !== "Replaced") {
        throw new Error("Expected a persisted replacement");
      }
      console.log(JSON.stringify({ count, writes, reads: upsertReads, upsertWallMs, upsertCpuMs }));
      return;
    }
    if (archivedSearch || archivedPage) {
      let indexedRows = 0;
      let unrankedRows = 0;
      const cancellation = abortArchivedSearch ? new AbortController() : undefined;
      let abortAt = 0;
      const readBatch = catalog.readHistoryBatch.bind(catalog);
      catalog.readHistoryBatch = (...args) => {
        const rows = readBatch(...args);
        indexedRows += rows.length;
        return rows;
      };
      for (const method of ["readBatch", "readSparseSearchBatch"] as const) {
        const read = catalog[method].bind(catalog);
        catalog[method] = (...args) => {
          const rows = read(...args);
          if (cancellation && !abortArchivePreflight && rows.length > 0 && unrankedRows === 0) {
            setImmediate(() => {
              abortAt = performance.now();
              cancellation.abort();
            });
          }
          unrankedRows += rows.length;
          return rows;
        };
      }
      if (scanHistoryTies) catalog.hasUnorderedHistoryIds = () => true;
      const agents = new AgentDirectory({
        manager: { listAgents: () => [] },
        storage,
        workspaces: { get: async () => null },
        projectLive: async () => {
          throw new Error("Unexpected live agent");
        },
        projectStored: (record) => record as unknown as AgentSnapshotPayload,
        isProviderVisible: () => true,
        registeredProviders: () => ["codex"],
      });
      const row = (candidate: AgentDirectoryCandidate) =>
        "stored" in candidate ? candidate.stored : candidate;
      const pager = new SortablePager<AgentDirectoryCandidate, "updated_at">({
        label: "bench",
        validKeys: ["updated_at"],
        defaultSort: [{ key: "updated_at", direction: "desc" }],
        getId: (candidate) => row(candidate).id,
        getSortValue: (candidate) => Date.parse(row(candidate).updatedAt),
      });
      const sort = pager.normalizeSort(undefined);
      const filter = { includeArchived: true };
      const placement = {
        workspaceName: denseArchivedSearch ? "Needle" : "Fixture",
        projectName: "Fixture",
        checkout: { currentBranch: "main" },
      } as ProjectPlacementPayload;
      const matchingPlacement = { ...placement, workspaceName: "Needle" };
      const options = {
        getPlacement: (id: string | undefined) =>
          id === "matching-workspace" ? matchingPlacement : placement,
        search: archivedPage ? undefined : "needle",
        filter,
        limit: 200,
        pager,
        sort,
        signal: cancellation?.signal,
      };
      let placementReads = 0;
      let workspacePositionsRead = 0;
      if (abortArchivePreflight) {
        const readPositions = catalog.searchWorkspacePositions.bind(catalog);
        catalog.searchWorkspacePositions = (...args) => {
          const positions = readPositions(...args);
          workspacePositionsRead += positions.length;
          return positions;
        };
      }
      const indexedSearch =
        options.search && !scanUntitled
          ? {
              query: options.search,
              getPlacement: abortArchivePreflight
                ? async () => {
                    await delay(1);
                    if (++placementReads === 1) {
                      abortAt = performance.now();
                      cancellation!.abort();
                    }
                    return matchingPlacement;
                  }
                : options.getPlacement,
            }
          : undefined;
      const fillsPage = archivedPage || denseArchivedSearch;
      const started = performance.now();
      const heartbeat = new Promise<number>((resolve) =>
        setImmediate(() => resolve(performance.now() - started)),
      );
      let result;
      if (searchBaseline) {
        const candidates = await agents.listCandidates(filter);
        result = archivedPage
          ? await collectAgentDirectoryPage({
              ...options,
              candidates: await pager.prepareOrdered(candidates, sort, (options.limit + 1) * 2),
            })
          : await collectAgentDirectorySearchPage({ ...options, candidates });
      } else {
        try {
          result = await collectAgentDirectoryBatches({
            ...options,
            batches: (await agents.archivedCandidateBatches(
              filter,
              historyIndex ? {} : undefined,
              indexedSearch,
              cancellation?.signal,
            ))!,
          });
        } catch (error) {
          if (!cancellation?.signal.aborted || error !== cancellation.signal.reason) throw error;
          console.log(
            JSON.stringify({
              count,
              cancelled: true,
              rowsRead: indexedRows + unrankedRows,
              placementReads: abortArchivePreflight ? placementReads : undefined,
              workspacePositionsRead: abortArchivePreflight ? workspacePositionsRead : undefined,
              beforeAbortMs: abortAt - started,
              afterAbortMs: performance.now() - abortAt,
            }),
          );
          return;
        }
      }
      if (cancellation) throw new Error("Expected archive search to stop after cancellation");
      const searchWallMs = performance.now() - started;
      const firstPageRowsRead = indexedRows + unrankedRows;
      if (
        result.length !==
          (fillsPage ? Math.min(count, options.limit + 1) : 1 + Number(archivedPlacementSearch)) ||
        result[0]!.agent.id !== fixtureId(fillsPage && historyIndex && !historyTies ? count - 1 : 0)
      ) {
        throw new Error("Unexpected archive search results");
      }
      if (
        archivedPlacementSearch &&
        !result.some(({ agent }) => agent.id === fixtureId(count - 1))
      ) {
        throw new Error("Missing archived workspace-name match");
      }
      if (archivedPage && historyIndex && !searchBaseline) {
        for (const [offset, { agent }] of result.entries()) {
          const expected = fixtureId(historyTies ? offset : count - 1 - offset);
          if (agent.id !== expected) {
            throw new Error(`First page row ${offset}: expected ${expected}, got ${agent.id}`);
          }
        }
      }
      let deepPageMs: number | undefined;
      let deepPageRowsRead: number | undefined;
      if (fillsPage && historyIndex && !searchBaseline && count > 402) {
        const middle = Math.floor(count / 2);
        const through = Date.parse("2026-01-01T00:00:00.000Z") + (historyTies ? 0 : middle * 1000);
        const deepStarted = performance.now();
        const deep = await collectAgentDirectoryBatches({
          ...options,
          batches: (await agents.archivedCandidateBatches(
            filter,
            { through, id: fixtureId(middle) },
            indexedSearch,
          ))!,
          cursor: { id: fixtureId(middle), sort, values: { updated_at: through } },
        });
        deepPageMs = performance.now() - deepStarted;
        deepPageRowsRead = indexedRows + unrankedRows - firstPageRowsRead;
        if (deep.length !== options.limit + 1) {
          throw new Error("Unexpected indexed cursor results");
        }
        for (const [offset, { agent }] of deep.entries()) {
          const expected = fixtureId(middle + (historyTies ? offset + 1 : -offset - 1));
          if (agent.id !== expected) {
            throw new Error(`Midpoint page row ${offset}: expected ${expected}, got ${agent.id}`);
          }
        }
      }
      if (
        historyTies &&
        !scanHistoryTies &&
        !searchBaseline &&
        fillsPage &&
        (archivedPage || count > 4096) &&
        count > 512 &&
        new Intl.Collator().resolvedOptions().locale === "en-US" &&
        (firstPageRowsRead !== 256 || deepPageRowsRead !== 256)
      ) {
        throw new Error("A tied page should use one index batch");
      }
      console.log(
        JSON.stringify({
          count,
          archivedPage,
          denseArchivedSearch: denseArchivedSearch || undefined,
          historyIndex,
          historyTies,
          scanHistoryTies,
          firstPageRowsRead,
          deepPageRowsRead,
          openWallMs,
          searchBaseline,
          searchWallMs,
          deepPageMs,
          heartbeatMs: await heartbeat,
          peakRssKiB: process.resourceUsage().maxRSS,
        }),
      );
      return;
    }
    if (archivedListing) {
      const started = performance.now();
      const records = await storage.listActive({ includeArchived: true });
      const archiveWallMs = performance.now() - started;
      if (records.length !== count || records.at(-1)?.id !== String(count - 1)) {
        throw new Error("Unexpected archive results");
      }
      const activeStarted = performance.now();
      const active = await storage.listActive();
      const activeWallMs = performance.now() - activeStarted;
      if (active.length !== Math.min(count, 32)) throw new Error("Unexpected active results");
      console.log(
        JSON.stringify({
          count,
          archiveWallMs,
          activeWallMs,
          peakRssKiB: process.resourceUsage().maxRSS,
        }),
      );
      return;
    }
    if (importList) {
      const { listImportableProviderSessions: list } = (
        importBaseline
          ? await import(importBaseline)
          : await import("../paseo/packages/server/src/server/agent/import-sessions.ts")
      ) as typeof import("../paseo/packages/server/src/server/agent/import-sessions.ts");
      let listingLimit: number | undefined;
      const started = performance.now();
      const result = await list({
        request: {
          type: "fetch_recent_provider_sessions_request",
          providers: ["codex"],
          requestId: "bench",
        },
        agentStorage: storage,
        agentManager: {
          listAgents: () => [],
          listImportableSessions: async (options) => {
            listingLimit = options?.limit;
            return { sessions: [], providerErrors: [] };
          },
        },
        providerSnapshotManager: { getProviderLabel: () => "Codex" },
      });
      const importListWallMs = performance.now() - started;
      const activeCount = mixedImportProviders ? Math.min(count, 32) : count;
      const active = mostlyArchived ? Math.min(activeCount, 32) : Math.ceil(activeCount / 4);
      const switched = mixedImportProviders && !mostlyArchived && count > 32 ? 1 : 0;
      if (
        listingLimit !== 20 + (providerHandles ? active * 2 + switched : 0) ||
        result.entries.length !== 0
      ) {
        throw new Error("Unexpected imported-session deduplication result");
      }
      console.log(
        JSON.stringify({
          count,
          importListWallMs,
          listingLimit,
          peakRssKiB: process.resourceUsage().maxRSS,
        }),
      );
      return;
    }
    const reopenWallMs = performance.now() - start;
    const cpu = process.cpuUsage(usage);
    const peakRssKiB = process.resourceUsage().maxRSS;
    const recovery = createRestartRecovery({
      storage,
      settings: () => ({ enabled: false, prompt: "" }),
      eligible: async () => true,
      dispatch: async () => {
        throw new Error("Unexpected recovery dispatch");
      },
      report: () => {},
    });
    const recoveryStart = performance.now();
    await recovery.prepareStartup();
    const recoveryWallMs = performance.now() - recoveryStart;
    const unassignedStart = performance.now();
    if ((await storage.listWithoutWorkspace()).length !== 0) {
      throw new Error("Unexpected unassigned records");
    }
    const unassignedWallMs = performance.now() - unassignedStart;
    const promptLookupStart = performance.now();
    const promptTimes = await storage.lastUserMessageAtByWorkspace(["0"]);
    const promptLookupWallMs = performance.now() - promptLookupStart;
    if (promptTimes.get("0") !== "2026-01-01T00:00:00.000Z") {
      throw new Error("Missing workspace prompt time");
    }
    const globalPromptStart = performance.now();
    const globalPromptTimes = await storage.lastUserMessageAtByWorkspace();
    const globalPromptLookupWallMs = performance.now() - globalPromptStart;
    if (globalPromptTimes.size !== 1 || globalPromptTimes.get("0") !== promptTimes.get("0")) {
      throw new Error("Unexpected global workspace prompt times");
    }
    const workspaceQuerySamples = [];
    const expectedActive = mostlyArchived ? Math.min(count, 32) : Math.ceil(count / 4);
    for (let i = 0; i < 6; i++) {
      const started = performance.now();
      const records = await storage.listByWorkspaces(["0"]);
      const elapsed = performance.now() - started;
      if (records.length !== expectedActive || records.some((record) => record.archivedAt)) {
        throw new Error("Unexpected active workspace rows");
      }
      if (i > 0) workspaceQuerySamples.push(elapsed);
    }
    if (
      (await storage.count()) !== count ||
      (await storage.get(String(count - 1)))?.workspaceId !== "0"
    ) {
      throw new Error("Incomplete agent catalog");
    }
    let sparseWorkspaceLookupWallMs: number | undefined;
    let sparseStorageOrderWallMs: number | undefined;
    let logicalScopeStorageOrderMs: number | undefined;
    let sparsePromptLookupWallMs: number | undefined;
    let sparsePromptStorageOrderMs: number | undefined;
    let logicalPromptScopeMs: number | undefined;
    if (sparseWorkspaceCount > 0) {
      const requested = new Set<string>();
      for (let i = 1; i < sparseWorkspaceCount; i++) requested.add(String(i));
      requested.add("0");
      const secondWorkspace = String(sparseWorkspaceCount - 1);
      if (sparseSecondMatch) {
        const record = await storage.get(fixtureId(0));
        if (!record) throw new Error("Missing record for the second matching workspace");
        catalog.upsert({ ...record, id: "sparse-second-agent", workspaceId: secondWorkspace });
      }
      if (loadedSparseWorkspaces) await storage.listAll();
      const samples: number[] = [];
      for (let sample = 0; sample < 5; sample++) {
        const lookupStarted = performance.now();
        const records = await storage.listByWorkspaces(requested);
        samples.push(performance.now() - lookupStarted);
        if (
          records.length !== expectedActive + Number(sparseSecondMatch) ||
          records[0]?.workspaceId !== (sparseSecondMatch ? secondWorkspace : "0")
        ) {
          throw new Error("Unexpected sparse workspace results");
        }
      }
      sparseWorkspaceLookupWallMs = samples.sort((a, b) => a - b)[2];
      if (compareSparseStorageOrder) {
        const reference = (await storage.listByWorkspaces(requested))
          .map(({ id }) => id)
          .toSorted();
        const scopedSamples: number[] = [];
        for (let sample = 0; sample < 5; sample++) {
          const started = performance.now();
          const records = await storage.listByWorkspaces(requested, { workspaceOrder: "storage" });
          scopedSamples.push(performance.now() - started);
          if (
            JSON.stringify(records.map(({ id }) => id).toSorted()) !== JSON.stringify(reference)
          ) {
            throw new Error("Workspace scope changed the selected agents");
          }
        }
        sparseStorageOrderWallMs = scopedSamples.sort((a, b) => a - b)[2];
        class LogicalWorkspaceScope extends Set<string> {
          override get size() {
            return 100_000_000;
          }
          override [Symbol.iterator](): SetIterator<string> {
            throw new Error("The storage read iterated the logical scope");
          }
        }
        const logicalScope = new LogicalWorkspaceScope(
          sparseSecondMatch ? ["0", secondWorkspace] : ["0"],
        );
        const started = performance.now();
        const records = await storage.listByWorkspaces(logicalScope, { workspaceOrder: "storage" });
        logicalScopeStorageOrderMs = performance.now() - started;
        if (JSON.stringify(records.map(({ id }) => id).toSorted()) !== JSON.stringify(reference)) {
          throw new Error("Logical workspace scope changed the selected agents");
        }
        if (sparsePromptRequest) {
          const orderedTimes = await storage.lastUserMessageAtByWorkspace(requested);
          const assertSameTimes = (times: ReadonlyMap<string, string>) => {
            if (
              times.size !== orderedTimes.size ||
              [...times].some(([id, at]) => orderedTimes.get(id) !== at)
            ) {
              throw new Error("Workspace scope changed prompt recency");
            }
          };
          const promptSamples: number[] = [];
          for (let sample = 0; sample < 5; sample++) {
            const started = performance.now();
            const times = await storage.lastUserMessageAtByWorkspace(requested, {
              workspaceOrder: "storage",
            });
            promptSamples.push(performance.now() - started);
            assertSameTimes(times);
          }
          sparsePromptStorageOrderMs = promptSamples.sort((a, b) => a - b)[2];
          const started = performance.now();
          const times = await storage.lastUserMessageAtByWorkspace(logicalScope, {
            workspaceOrder: "storage",
          });
          logicalPromptScopeMs = performance.now() - started;
          assertSameTimes(times);
        }
      }
      if (sparsePromptRequest) {
        const promptSamples: number[] = [];
        for (let sample = 0; sample < 5; sample++) {
          const started = performance.now();
          const times = await storage.lastUserMessageAtByWorkspace(requested);
          promptSamples.push(performance.now() - started);
          if (
            times.size !== 1 + Number(sparseSecondMatch) ||
            times.keys().next().value !== (sparseSecondMatch ? secondWorkspace : "0")
          ) {
            throw new Error("Unexpected sparse prompt results");
          }
        }
        sparsePromptLookupWallMs = promptSamples.sort((a, b) => a - b)[2];
      }
    }
    let executionLookupWallMs: number | undefined;
    if (executionLookup) {
      const lookupStarted = performance.now();
      const record = await storage.findByDaemonExecution(executionOwner);
      executionLookupWallMs = performance.now() - lookupStarted;
      if (record?.id !== String(count - 1)) throw new Error("Unexpected execution owner match");
    }
    let providerLookupWallMs: number | undefined;
    if (providerHandles) {
      const handleStarted = performance.now();
      const records = await storage.listByProviderSession("codex", `previous-${count - 1}`, {
        includePreviousSessions: true,
      });
      providerLookupWallMs = performance.now() - handleStarted;
      if (records.length !== 1 || records[0]!.id !== String(count - 1)) {
        throw new Error("Unexpected provider handle match");
      }
    }
    console.log(
      JSON.stringify({
        count,
        reopenWallMs,
        reopenCpuMs: (cpu.user + cpu.system) / 1000,
        peakRssKiB,
        activeWorkspaceRows: expectedActive,
        workspaceQueryMedianMs: workspaceQuerySamples.sort((a, b) => a - b)[2],
        recoveryWallMs,
        unassignedWallMs,
        promptLookupWallMs,
        globalPromptLookupWallMs,
        providerLookupWallMs,
        executionLookupWallMs,
        sparseWorkspaceCount: sparseWorkspaceCount || undefined,
        sparseSecondMatch: sparseSecondMatch || undefined,
        loadedSparseWorkspaces: loadedSparseWorkspaces || undefined,
        sparseWorkspaceLookupWallMs,
        sparseStorageOrderWallMs,
        logicalScopeStorageOrderMs,
        sparsePromptLookupWallMs,
        sparsePromptStorageOrderMs,
        logicalPromptScopeMs,
      }),
    );
  } finally {
    database.close();
  }
}

if (process.argv[3] === "--reopen" && process.argv[4]) {
  await reopen(process.argv[4]);
} else {
  const directory = mkdtempSync(join(tmpdir(), "paseo-agent-catalog-"));
  try {
    const started = performance.now();
    const migrations = agentCatalogSchema.migrations;
    const seedSchemaVersion = historyMigration
      ? 5
      : titleIndexMigration
        ? 6
        : decimalIdIndexMigration
          ? 7
          : migrations.length;
    const database = open(directory, migrations.slice(0, seedSchemaVersion));
    try {
      new SqliteAgentCatalog(database).importSnapshot(fixture());
    } finally {
      database.close();
    }
    const seedWallMs = performance.now() - started;
    const output = execFileSync(
      process.execPath,
      [
        fileURLToPath(import.meta.url),
        String(count),
        "--reopen",
        directory,
        ...(mostlyArchived ? ["--mostly-archived"] : []),
        ...(providerHandles ? ["--provider-handles"] : []),
        ...(executionLookup ? ["--execution-lookup"] : []),
        ...(sparseWorkspaceArg ? [sparseWorkspaceArg] : []),
        ...(sparseSecondMatch ? ["--sparse-second-match"] : []),
        ...(compareSparseStorageOrder ? ["--compare-sparse-storage-order"] : []),
        ...(sparsePromptRequest ? ["--sparse-prompt-request"] : []),
        ...(loadedSparseWorkspaces ? ["--loaded-sparse-workspaces"] : []),
        ...(historyMigration ? ["--history-migration"] : []),
        ...(scanHistoryTies ? ["--scan-history-ties"] : []),
        ...(historyTies ? ["--history-ties"] : []),
        ...(decimalHistoryTies ? ["--decimal-history-ties"] : []),
        ...(historyIndex ? ["--history-index"] : []),
        ...(archivedPage ? ["--archived-page"] : []),
        ...(archivedSearch ? ["--archived-search"] : []),
        ...(archivedPlacementSearch ? ["--archived-placement-search"] : []),
        ...(denseArchivedSearch ? ["--dense-archived-search"] : []),
        ...(searchBaseline ? ["--search-baseline"] : []),
        ...(scanUntitled ? ["--scan-untitled"] : []),
        ...(abortArchivedSearch ? ["--abort-archived-search"] : []),
        ...(abortArchivePreflight ? ["--abort-archive-preflight"] : []),
        ...(archivedListing ? ["--archived-listing"] : []),
        ...(catalogUpserts ? ["--catalog-upserts"] : []),
        ...(importList ? ["--import-list"] : []),
        ...(mixedImportProviders ? ["--mixed-import-providers"] : []),
        ...(importBaseline ? [`--import-baseline=${importBaseline}`] : []),
      ],
      { encoding: "utf8" },
    );
    console.log(JSON.stringify({ seedWallMs, ...JSON.parse(output) }));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
