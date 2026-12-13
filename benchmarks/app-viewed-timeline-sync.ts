import assert from "node:assert/strict";
import {
  planTimelineCatchUpAfter,
  planTimelineCatchUpPastApplied,
  planTimelineResumeFetch,
  type ProjectedTimelineForwardFetchPlan,
} from "../paseo/packages/app/src/timeline/timeline-sync-plan.ts";
import {
  createViewedTimelineSync,
  FRESHNESS_CHECK_QUIET_MS,
  type TimelineFreshness,
  type ViewedTimelineMembership,
  type ViewedTimelineStatus,
  type ViewedTimelineSyncPorts,
} from "../paseo/packages/app/src/timeline/viewed-timeline-sync.ts";

const MAX_HIDDEN_CATCH_UPS = 2;

type CatchUpStatus = "running" | "complete" | "error";
type FreshnessCheckReason = "open" | "reconnect" | "resume";

interface CatchUpRequest {
  page: ProjectedTimelineForwardFetchPlan;
  kind: "resume" | "gap";
}

interface CatchUpState {
  generation: number;
  status: CatchUpStatus;
  request?: CatchUpRequest;
}

function planCatchUpRequest(
  request: CatchUpRequest | undefined,
  applied: { epoch: string; endSeq: number } | undefined,
): CatchUpRequest {
  if (!request) return { page: planTimelineResumeFetch(applied), kind: "resume" };
  return { ...request, page: planTimelineCatchUpPastApplied(request.page, applied) };
}

function isSameCatchUpRequest(
  left: ProjectedTimelineForwardFetchPlan | undefined,
  right: ProjectedTimelineForwardFetchPlan | undefined,
): boolean {
  if (!left || !right || left.direction !== right.direction) return false;
  if (left.direction !== "after" || right.direction !== "after") return true;
  return left.cursor.epoch === right.cursor.epoch && left.cursor.seq === right.cursor.seq;
}

function decideCatchUp(input: {
  current: CatchUpState | undefined;
  request: ProjectedTimelineForwardFetchPlan;
  supersede: boolean;
}): "keep" | "keep-and-park" | "replace" {
  if (!input.current) return "replace";
  if (input.supersede) {
    if (
      input.current.status === "running" &&
      isSameCatchUpRequest(input.current.request?.page, input.request)
    ) {
      return "keep";
    }
    if (input.current.status === "running" && input.current.request?.page.direction === "tail") {
      return "keep-and-park";
    }
    return "replace";
  }
  return "keep";
}

function normalizeAgentIds(agentIds: string[]): string[] {
  return [...new Set(agentIds)].filter(Boolean).sort();
}

function sameAgentIds(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((agentId, index) => agentId === right[index]);
}

/** Exact pre-optimization `createViewedTimelineSync` baseline. */
function baselineCreateViewedTimelineSync(
  ports: ViewedTimelineSyncPorts,
): ViewedTimelineMembership {
  const sources = new Map<string, string[]>();
  const catchUps = new Map<string, CatchUpState>();
  const catchUpGenerations = new Map<string, number>();
  const inFlightCatchUps = new Set<{ agentId: string }>();
  const pendingCatchUps = new Map<string, CatchUpRequest>();
  const visibilityCatchUpPending = new Set<string>();
  const visibilityCatchUpErrors = new Map<string, string>();
  const manualRetries = new Set<string>();
  const loadedCache = new Set<string>();
  const cacheLoads = new Map<string, Promise<void>>();
  const freshnessChecks = new Map<
    string,
    {
      reason: FreshnessCheckReason;
      quiet: boolean;
      timer: ReturnType<typeof setTimeout> | null;
    }
  >();
  const openCatchUpQuiet = new Map<string, ReturnType<typeof setTimeout>>();
  const listeners = new Set<() => void>();
  let active = true;
  let connected = false;
  let observation: {
    handle: ReturnType<ViewedTimelineSyncPorts["observe"]>;
    generation: number;
  } | null = null;
  let disposed = false;
  let desired: string[] = [];
  let acknowledged: string[] = [];
  let membershipGeneration = 0;
  let membershipNeedsRetry = false;
  let freshnessCheckOwed = false;
  let openedAgentIds: string[] = [];

  const visibleAgentIds = () => normalizeAgentIds([...sources.values()].flat());

  const rememberOpenedAgentIds = (agentIds: string[]) => {
    if (agentIds.length === 0) return;
    const next = normalizeAgentIds([...openedAgentIds, ...agentIds]);
    if (sameAgentIds(next, openedAgentIds)) return;
    openedAgentIds = next;
  };

  const isAcknowledged = (agentId: string) => acknowledged.includes(agentId);
  const isDesired = (agentId: string) => desired.includes(agentId);
  const canCatchUp = (agentId: string) =>
    !disposed && connected && isDesired(agentId) && isAcknowledged(agentId);
  const ownsCatchUp = (agentId: string, generation: number) =>
    canCatchUp(agentId) && catchUps.get(agentId)?.generation === generation;

  const notifyListeners = () => {
    for (const listener of listeners) listener();
  };

  const startOpenCatchUpQuiet = (agentId: string) => {
    if (openCatchUpQuiet.has(agentId)) return;
    const timer = setTimeout(() => {
      openCatchUpQuiet.delete(agentId);
      notifyListeners();
    }, FRESHNESS_CHECK_QUIET_MS);
    openCatchUpQuiet.set(agentId, timer);
  };

  const endOpenCatchUpQuiet = (agentId: string) => {
    const timer = openCatchUpQuiet.get(agentId);
    if (!timer) return;
    clearTimeout(timer);
    openCatchUpQuiet.delete(agentId);
  };

  const endAllOpenCatchUpQuiet = () => {
    for (const agentId of openCatchUpQuiet.keys()) endOpenCatchUpQuiet(agentId);
  };

  const setVisibilityCatchUpReady = (agentId: string) => {
    endOpenCatchUpQuiet(agentId);
    const wasPending = visibilityCatchUpPending.delete(agentId);
    const hadError = visibilityCatchUpErrors.delete(agentId);
    const wasRetrying = manualRetries.delete(agentId);
    ports.onCatchUpSettled(agentId);
    ports.onCatchUpEnded(agentId);
    if (wasPending || hadError || wasRetrying) notifyListeners();
  };

  const setVisibilityCatchUpError = (agentIds: string[], error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    let changed = false;
    for (const agentId of agentIds) {
      endOpenCatchUpQuiet(agentId);
      ports.onCatchUpSettled(agentId);
      if (manualRetries.delete(agentId)) changed = true;
      if (visibilityCatchUpPending.delete(agentId)) changed = true;
      if (visibilityCatchUpErrors.get(agentId) !== message) {
        visibilityCatchUpErrors.set(agentId, message);
        changed = true;
      }
    }
    if (changed) notifyListeners();
  };

  const markCatchUpOwed = (agentId: string) => {
    visibilityCatchUpPending.add(agentId);
    ports.onCatchUpOwed(agentId);
  };

  const startFreshnessCheck = (agentId: string, reason: FreshnessCheckReason = "open") => {
    if (freshnessChecks.has(agentId)) return;
    freshnessChecks.set(agentId, { reason, quiet: true, timer: null });
  };

  const startFreshnessCheckDelay = (agentId: string) => {
    const check = freshnessChecks.get(agentId);
    if (!check || check.timer || check.reason !== "open") return;
    check.timer = setTimeout(() => {
      check.quiet = false;
      notifyListeners();
    }, FRESHNESS_CHECK_QUIET_MS);
  };

  const endFreshnessCheck = (agentId: string) => {
    const check = freshnessChecks.get(agentId);
    if (!check) return;
    if (check.timer) clearTimeout(check.timer);
    freshnessChecks.delete(agentId);
  };

  const endAllFreshnessChecks = () => {
    for (const agentId of freshnessChecks.keys()) endFreshnessCheck(agentId);
  };

  const cancelCatchUp = (agentId: string) => {
    catchUpGenerations.set(agentId, (catchUpGenerations.get(agentId) ?? 0) + 1);
    catchUps.delete(agentId);
    pendingCatchUps.delete(agentId);
  };

  const fetchUntilCurrent = async (
    agentId: string,
    generation: number,
    request: CatchUpRequest,
    fallbackToLatestTailOnOverflow: boolean,
  ): Promise<void> => {
    if (!ownsCatchUp(agentId, generation)) return;

    try {
      const page = await ports.fetchPage(agentId, request.page);
      if (!ownsCatchUp(agentId, generation)) return;
      if (page.hasNewer && page.endCursor) {
        if (request.page.direction === "after" && fallbackToLatestTailOnOverflow) {
          await ports.fetchLatestTail(agentId);
          if (!ownsCatchUp(agentId, generation)) return;
          catchUps.set(agentId, { generation, status: "complete" });
          setVisibilityCatchUpReady(agentId);
          return;
        }
        await fetchUntilCurrent(
          agentId,
          generation,
          {
            ...request,
            page: planTimelineCatchUpPastApplied(
              planTimelineCatchUpAfter(page.endCursor),
              ports.readCursor(agentId),
            ),
          },
          false,
        );
        return;
      }
      if (page.hasNewer) {
        throw new Error(`Timeline page for ${agentId} hasNewer without an end cursor`);
      }
      catchUps.set(agentId, { generation, status: "complete" });
      if (!pendingCatchUps.has(agentId)) setVisibilityCatchUpReady(agentId);
    } catch (error) {
      if (catchUps.get(agentId)?.generation === generation) {
        pendingCatchUps.delete(agentId);
        catchUps.set(agentId, { generation, status: "error", request });
        setVisibilityCatchUpError([agentId], error);
        ports.reportError(error);
      }
    }
  };

  const ensureCacheLoaded = (agentId: string): void => {
    if (loadedCache.has(agentId) || cacheLoads.has(agentId)) return;
    const load: Promise<void> = ports
      .prepare(agentId)
      .catch((error) => ports.reportError(error))
      .finally(() => {
        if (cacheLoads.get(agentId) !== load) return;
        cacheLoads.delete(agentId);
        loadedCache.add(agentId);
        const pending = pendingCatchUps.get(agentId);
        startCatchUp(agentId, { request: pending, supersede: Boolean(pending) });
      });
    cacheLoads.set(agentId, load);
  };

  const shouldWaitForVisibleCatchUp = (agentId: string) => {
    if (!active || catchUps.has(agentId)) return false;
    const visible = visibleAgentIds();
    return (
      !visible.includes(agentId) &&
      visible.some((id) => {
        const status = catchUps.get(id)?.status;
        return isDesired(id) && (status === undefined || status === "running");
      })
    );
  };

  const hiddenCatchUpSlotsAreFull = (agentId: string) => {
    const visible = new Set(visibleAgentIds());
    if (visible.has(agentId)) return false;
    let hidden = 0;
    for (const attempt of inFlightCatchUps) {
      if (!visible.has(attempt.agentId)) hidden += 1;
    }
    return hidden >= MAX_HIDDEN_CATCH_UPS;
  };

  const startCatchUp = (
    agentId: string,
    options: {
      request?: CatchUpRequest;
      supersede?: boolean;
    } = {},
  ) => {
    const { request, supersede = false } = options;
    if (
      freshnessChecks.has(agentId) ||
      !canCatchUp(agentId) ||
      shouldWaitForVisibleCatchUp(agentId)
    ) {
      if (request) pendingCatchUps.set(agentId, request);
      return;
    }
    if (!loadedCache.has(agentId)) {
      if (request) pendingCatchUps.set(agentId, request);
      ensureCacheLoaded(agentId);
      return;
    }
    const applied = ports.readCursor(agentId);
    const nextRequest = planCatchUpRequest(request, applied);
    const current = catchUps.get(agentId);
    const decision = decideCatchUp({ current, request: nextRequest.page, supersede });
    if (decision === "keep-and-park") {
      pendingCatchUps.set(agentId, nextRequest);
      return;
    }
    if (decision === "keep") {
      return;
    }
    if (hiddenCatchUpSlotsAreFull(agentId)) {
      if (request) pendingCatchUps.set(agentId, request);
      return;
    }
    const generation = (catchUpGenerations.get(agentId) ?? 0) + 1;
    catchUpGenerations.set(agentId, generation);
    catchUps.set(agentId, { generation, status: "running", request: nextRequest });
    pendingCatchUps.delete(agentId);
    const attempt = { agentId };
    inFlightCatchUps.add(attempt);
    if (current?.status === "error" && !manualRetries.has(agentId)) {
      visibilityCatchUpErrors.delete(agentId);
      markCatchUpOwed(agentId);
      notifyListeners();
    }
    void fetchUntilCurrent(
      agentId,
      generation,
      nextRequest,
      nextRequest.kind === "resume" || !applied,
    ).finally(() => {
      inFlightCatchUps.delete(attempt);
      startAcknowledgedCatchUps();
    });
  };

  const startAcknowledgedCatchUps = () => {
    const visible = visibleAgentIds();
    const ordered = [
      ...visible.filter(isAcknowledged),
      ...acknowledged.filter((id) => !visible.includes(id)),
    ];
    for (const agentId of ordered) {
      const pendingCatchUp = pendingCatchUps.get(agentId);
      const current = catchUps.get(agentId);
      if (current?.status === "running" || (current && !pendingCatchUp)) continue;
      startCatchUp(agentId, {
        request: pendingCatchUp,
        supersede: Boolean(pendingCatchUp),
      });
    }
  };

  const retryFailedCatchUp = (agentId: string) => {
    const catchUp = catchUps.get(agentId);
    if (catchUp?.status === "error") {
      startCatchUp(agentId, { request: catchUp.request, supersede: true });
    }
  };

  const membershipIsCovered = (generation: number, requested: string[]) =>
    !membershipNeedsRetry &&
    !freshnessCheckOwed &&
    (observation ? observation.generation === generation : requested.length === 0);

  const collectFreshnessCursors = (requested: string[]) => {
    const cursors: Record<string, { epoch: string; seq: number }> = {};
    for (const agentId of requested) {
      if (catchUps.has(agentId) || pendingCatchUps.has(agentId)) continue;
      const cursor = ports.readCursor(agentId);
      if (cursor) cursors[agentId] = { epoch: cursor.epoch, seq: cursor.endSeq };
    }
    return cursors;
  };

  const completeCurrentCatchUp = (agentId: string) => {
    const generation = (catchUpGenerations.get(agentId) ?? 0) + 1;
    catchUpGenerations.set(agentId, generation);
    catchUps.set(agentId, { generation, status: "complete" });
    ports.applyCurrentTimeline(agentId);
    setVisibilityCatchUpReady(agentId);
  };

  const applyFreshnessAnswer = (
    checked: string[],
    timelines: Record<string, TimelineFreshness> | undefined,
  ) => {
    for (const agentId of checked) {
      endFreshnessCheck(agentId);
      if (timelines?.[agentId] === "current" && !pendingCatchUps.has(agentId)) {
        completeCurrentCatchUp(agentId);
      }
    }
    if (checked.length > 0) notifyListeners();
  };

  const isReconcileSuperseded = (generation: number) =>
    disposed || !connected || generation !== membershipGeneration;

  const askDaemonAboutFreshness = (checked: string[]) => {
    for (const agentId of checked) {
      endOpenCatchUpQuiet(agentId);
      startFreshnessCheck(agentId);
      startFreshnessCheckDelay(agentId);
    }
    for (const [agentId, check] of freshnessChecks.entries()) {
      if (checked.includes(agentId)) continue;
      const shouldKeepOpenQuiet = check.reason === "open" && check.quiet;
      endFreshnessCheck(agentId);
      if (shouldKeepOpenQuiet) startOpenCatchUpQuiet(agentId);
    }
  };

  const reconcileMembership = async (): Promise<void> => {
    if (disposed || !connected) return;
    const generation = membershipGeneration;
    const requested = desired;
    if (membershipIsCovered(generation, requested)) return;
    const canCheck = ports.canCheckFreshness();
    if (canCheck) {
      await Promise.all(requested.map((agentId) => cacheLoads.get(agentId)));
      if (isReconcileSuperseded(generation)) return;
      if (membershipIsCovered(generation, requested)) return;
    }
    membershipNeedsRetry = false;
    freshnessCheckOwed = false;
    const cursors = canCheck ? collectFreshnessCursors(requested) : undefined;
    const checked = Object.keys(cursors ?? {});
    askDaemonAboutFreshness(checked);
    notifyListeners();
    let timelines: Record<string, TimelineFreshness> | undefined;
    try {
      const previous = observation;
      const handle = ports.observe(requested, cursors);
      observation = { handle, generation };
      const answer = await handle.ready.finally(() => {
        void previous?.handle.release().catch(ports.reportError);
      });
      timelines = answer ? answer.timelines : undefined;
    } catch (error) {
      if (isReconcileSuperseded(generation)) return;
      membershipNeedsRetry = true;
      acknowledged = [];
      for (const agentId of checked) endFreshnessCheck(agentId);
      for (const agentId of requested) cancelCatchUp(agentId);
      setVisibilityCatchUpError(requested, error);
      ports.reportError(error);
      return;
    }
    if (isReconcileSuperseded(generation)) return;
    acknowledged = requested;
    applyFreshnessAnswer(checked, timelines);
    startAcknowledgedCatchUps();
  };

  const retryVisibleAgentTimeline = (agentId: string) => {
    if (!connected || !isDesired(agentId) || manualRetries.has(agentId)) return;
    const catchUp = catchUps.get(agentId);
    const membershipRetryable = membershipNeedsRetry && connected;
    if (catchUp?.status !== "error" && !membershipRetryable) return;
    manualRetries.add(agentId);
    notifyListeners();
    if (membershipRetryable) {
      void reconcileMembership();
      return;
    }
    retryFailedCatchUp(agentId);
  };

  const commitDesiredMembership = (
    nextDesired: string[],
    options: { resetCatchUpStatus?: boolean } = {},
  ) => {
    let statusChanged = false;
    if (options.resetCatchUpStatus) {
      for (const agentId of nextDesired) {
        if (!visibilityCatchUpPending.has(agentId)) {
          markCatchUpOwed(agentId);
          statusChanged = true;
        }
        if (visibilityCatchUpErrors.delete(agentId)) statusChanged = true;
        if (manualRetries.delete(agentId)) statusChanged = true;
      }
    }
    if (sameAgentIds(nextDesired, desired)) {
      if (statusChanged) notifyListeners();
      return;
    }

    const released: string[] = [];
    for (const agentId of desired) {
      if (!nextDesired.includes(agentId)) {
        cancelCatchUp(agentId);
        endFreshnessCheck(agentId);
        endOpenCatchUpQuiet(agentId);
        visibilityCatchUpPending.delete(agentId);
        visibilityCatchUpErrors.delete(agentId);
        manualRetries.delete(agentId);
        ports.onCatchUpOwed(agentId);
        released.push(agentId);
      }
    }
    for (const agentId of nextDesired) {
      if (!desired.includes(agentId)) {
        markCatchUpOwed(agentId);
        visibilityCatchUpErrors.delete(agentId);
        manualRetries.delete(agentId);
        if (connected && ports.canCheckFreshness()) startFreshnessCheck(agentId);
        ensureCacheLoaded(agentId);
      }
    }
    desired = nextDesired;
    ports.replaceDemandedAgentIds(desired);
    membershipGeneration += 1;
    for (const agentId of released) ports.onCatchUpEnded(agentId);
    notifyListeners();
    void reconcileMembership();
  };

  const getUnconfirmedStatus = (agentId: string): ViewedTimelineStatus => {
    const check = freshnessChecks.get(agentId);
    if (check) {
      if (check.reason === "reconnect") return "reattaching";
      return check.quiet ? "checking" : "pending";
    }
    if (openCatchUpQuiet.has(agentId)) return "checking";
    if (!ports.canCheckFreshness()) return "pending";
    if (!connected) return "reattaching";
    return isDesired(agentId) ? "pending" : "checking";
  };

  const publishVisibleMembership = () => {
    const visible = visibleAgentIds();
    const kept = openedAgentIds.filter(
      (agentId) => visible.includes(agentId) || !ports.isArchived(agentId),
    );
    if (kept.length !== openedAgentIds.length) {
      for (const agentId of openedAgentIds) {
        if (kept.includes(agentId)) continue;
        loadedCache.delete(agentId);
        cacheLoads.delete(agentId);
      }
      openedAgentIds = kept;
    }
    commitDesiredMembership(normalizeAgentIds([...openedAgentIds, ...visible]));
  };

  return {
    isVisible(agentId) {
      for (const agentIds of sources.values()) if (agentIds.includes(agentId)) return true;
      return false;
    },
    archiveChanged() {
      publishVisibleMembership();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getAgentTimelineStatus(agentId) {
      if (manualRetries.has(agentId)) return "retrying";
      if (visibilityCatchUpErrors.has(agentId)) return "error";
      if (isDesired(agentId) && !visibilityCatchUpPending.has(agentId)) return "ready";
      return getUnconfirmedStatus(agentId);
    },
    getAgentTimelineError(agentId) {
      return visibilityCatchUpErrors.get(agentId) ?? null;
    },
    replaceOpenTabAgentIds(agentIds) {
      const openTabs = new Set(agentIds);
      const next = openedAgentIds.filter((agentId) => openTabs.has(agentId));
      if (sameAgentIds(next, openedAgentIds)) return;
      openedAgentIds = next;
      publishVisibleMembership();
    },
    replaceVisibleAgentIds(sourceId, agentIds) {
      const previouslyVisible = new Set(visibleAgentIds());
      const normalized = normalizeAgentIds(agentIds);
      if (normalized.length === 0) sources.delete(sourceId);
      else sources.set(sourceId, normalized);
      rememberOpenedAgentIds(normalized);
      publishVisibleMembership();
      if (active) {
        for (const agentId of normalized) {
          if (!previouslyVisible.has(agentId)) retryFailedCatchUp(agentId);
        }
      }
      startAcknowledgedCatchUps();
    },
    setActive(nextActive) {
      if (active === nextActive) return;
      active = nextActive;
      publishVisibleMembership();
      if (!active) {
        startAcknowledgedCatchUps();
        return;
      }
      const canCheck = connected && ports.canCheckFreshness();
      for (const agentId of visibleAgentIds()) {
        if (visibilityCatchUpErrors.has(agentId)) {
          retryFailedCatchUp(agentId);
          continue;
        }
        markCatchUpOwed(agentId);
        if (
          canCheck &&
          catchUps.get(agentId)?.status === "complete" &&
          !pendingCatchUps.has(agentId) &&
          ports.readCursor(agentId)
        ) {
          catchUps.delete(agentId);
          startFreshnessCheck(agentId, "resume");
          freshnessCheckOwed = true;
          continue;
        }
        startCatchUp(agentId, { supersede: true });
      }
      if (freshnessCheckOwed) {
        membershipGeneration += 1;
        void reconcileMembership();
      }
      notifyListeners();
    },
    setConnected(nextConnected) {
      if (connected === nextConnected) return;
      connected = nextConnected;
      if (!connected) {
        commitDesiredMembership(desired, { resetCatchUpStatus: true });
        void observation?.handle.release().catch(ports.reportError);
        observation = null;
        acknowledged = [];
        membershipGeneration += 1;
        freshnessCheckOwed = false;
        endAllFreshnessChecks();
        endAllOpenCatchUpQuiet();
        for (const agentId of desired) cancelCatchUp(agentId);
        return;
      }
      if (ports.canCheckFreshness()) {
        for (const agentId of desired) {
          if (visibilityCatchUpPending.has(agentId)) startFreshnessCheck(agentId, "reconnect");
        }
      }
      membershipGeneration += 1;
      notifyListeners();
      void reconcileMembership();
    },
    recoverGap(agentId, cursor) {
      if (!isDesired(agentId) || catchUps.get(agentId)?.status === "error") return;
      startCatchUp(agentId, {
        request: {
          page: planTimelineCatchUpAfter({ epoch: cursor.epoch, seq: cursor.endSeq }),
          kind: "gap",
        },
        supersede: true,
      });
    },
    dispose() {
      disposed = true;
      void observation?.handle.release().catch(ports.reportError);
      observation = null;
      membershipNeedsRetry = false;
      sources.clear();
      membershipGeneration += 1;
      for (const agentId of desired) cancelCatchUp(agentId);
      desired = [];
      ports.replaceDemandedAgentIds([]);
      acknowledged = [];
      openedAgentIds = [];
      loadedCache.clear();
      cacheLoads.clear();
      visibilityCatchUpPending.clear();
      visibilityCatchUpErrors.clear();
      manualRetries.clear();
      endAllFreshnessChecks();
      endAllOpenCatchUpQuiet();
      notifyListeners();
      listeners.clear();
    },
    retryVisibleAgentTimeline,
  };
}

interface Scenario {
  name: string;
  openedCount: number;
  visibleCount: number;
  baselineRuns: number;
  optimizedRuns: number;
}

interface WorkloadTrace {
  demandedCalls: string[][];
  observeCalls: Array<{
    agentIds: string[];
    cursorCount: number;
  }>;
  prepareCalls: string[];
  fetchCalls: Array<{ agentId: string; direction: string }>;
  appliedCurrent: string[];
  owedCalls: string[];
  settledCalls: string[];
  endedCalls: string[];
  statusSnapshots: ViewedTimelineStatus[][];
  visibleSnapshots: boolean[][];
  listenerCount: number;
  errors: string[];
}

async function flushMicrotasks(rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

async function runWorkload(
  factory: (ports: ViewedTimelineSyncPorts) => ViewedTimelineMembership,
  openedCount: number,
  visibleCount: number,
  captureTrace: boolean,
): Promise<WorkloadTrace | null> {
  const allIds = Array.from(
    { length: openedCount },
    (_, i) => `agent-${String(i).padStart(4, "0")}`,
  );
  const visibleLeft = allIds.slice(0, Math.floor(visibleCount / 2));
  const visibleRight = allIds.slice(Math.floor(visibleCount / 2), visibleCount);
  const hiddenIds = allIds.slice(visibleCount);

  const archivedSet = new Set<string>();
  const cursors = new Map<string, { epoch: string; endSeq: number }>();
  // Half the agents have cached cursors; half are cold (testing freshness + catch-up drain).
  for (let i = 0; i < allIds.length; i += 1) {
    if (i % 2 === 0) {
      cursors.set(allIds[i]!, { epoch: "ep-1", endSeq: 100 + i });
    }
  }

  const trace: WorkloadTrace | null = captureTrace
    ? {
        demandedCalls: [],
        observeCalls: [],
        prepareCalls: [],
        fetchCalls: [],
        appliedCurrent: [],
        owedCalls: [],
        settledCalls: [],
        endedCalls: [],
        statusSnapshots: [],
        visibleSnapshots: [],
        listenerCount: 0,
        errors: [],
      }
    : null;

  const pendingFetches: Array<{
    agentId: string;
    resolve: (result: { hasNewer: boolean; endCursor: { epoch: string; seq: number } }) => void;
  }> = [];

  let observeResolved: (() => void) | null = null;
  let observeReady = new Promise<void>((resolve) => {
    observeResolved = resolve;
  });

  const sync = factory({
    prepare: async (agentId) => {
      trace?.prepareCalls.push(agentId);
    },
    isArchived: (agentId) => archivedSet.has(agentId),
    replaceDemandedAgentIds: (agentIds) => {
      trace?.demandedCalls.push([...agentIds]);
    },
    canCheckFreshness: () => true,
    observe: (agentIds, reqCursors) => {
      trace?.observeCalls.push({
        agentIds: [...agentIds],
        cursorCount: reqCursors ? Object.keys(reqCursors).length : 0,
      });
      const timelines: Record<string, TimelineFreshness> = {};
      if (reqCursors) {
        let idx = 0;
        for (const id of Object.keys(reqCursors)) {
          // Mark 1 in 4 cursor-backed chats as current, the rest behind so catch-up drains heavily.
          timelines[id] = idx % 4 === 0 ? "current" : "behind";
          idx += 1;
        }
      }
      const ready = Promise.resolve({ timelines }).then((res) => {
        observeResolved?.();
        return res;
      });
      return {
        ready,
        release: async () => undefined,
      };
    },
    applyCurrentTimeline: (agentId) => {
      trace?.appliedCurrent.push(agentId);
    },
    readCursor: (agentId) => cursors.get(agentId),
    fetchPage: (agentId, request) => {
      trace?.fetchCalls.push({ agentId, direction: request.direction });
      return new Promise((resolve) => {
        pendingFetches.push({ agentId, resolve });
      });
    },
    fetchLatestTail: async (agentId) => ({
      hasNewer: false,
      endCursor: { epoch: `ep-${agentId}`, seq: 1 },
    }),
    onCatchUpEnded: (agentId) => {
      trace?.endedCalls.push(agentId);
    },
    onCatchUpOwed: (agentId) => {
      trace?.owedCalls.push(agentId);
    },
    onCatchUpSettled: (agentId) => {
      trace?.settledCalls.push(agentId);
    },
    reportError: (error) => {
      trace?.errors.push(error instanceof Error ? error.message : String(error));
    },
  });

  sync.subscribe(() => {
    if (trace) trace.listenerCount += 1;
  });

  // 1. Open hidden chats earlier in session, then show split panes.
  sync.replaceVisibleAgentIds("earlier", hiddenIds);
  sync.replaceVisibleAgentIds("earlier", []);
  sync.replaceVisibleAgentIds("left", visibleLeft);
  sync.replaceVisibleAgentIds("right", visibleRight);

  // 2. Connect -> triggers freshness check + membership ack + catch-up drain.
  sync.setConnected(true);
  await observeReady;
  await flushMicrotasks(8);

  // Drain all fetches (visible first, then hidden 2 at a time).
  let drainedCount = 0;
  while (pendingFetches.length > 0) {
    const batch = pendingFetches.splice(0, pendingFetches.length);
    for (const item of batch) {
      drainedCount += 1;
      item.resolve({ hasNewer: false, endCursor: { epoch: "ep-1", seq: 200 } });
    }
    await flushMicrotasks(6);
  }
  assert.ok(
    drainedCount >= Math.floor(openedCount * 0.7),
    `Expected at least 70% of opened agents to fetch, got ${drainedCount}/${openedCount}`,
  );

  // 3. Query status & visibility across all agents (simulating UI selector passes).
  const statuses1 = allIds.map((id) => sync.getAgentTimelineStatus(id));
  const visible1 = allIds.map((id) => sync.isVisible(id));
  trace?.statusSnapshots.push(statuses1);
  trace?.visibleSnapshots.push(visible1);

  // 4. Archive 1/4 of hidden agents and notify archiveChanged -> publishVisibleMembership + commitDesiredMembership.
  observeReady = new Promise<void>((resolve) => {
    observeResolved = resolve;
  });
  for (let i = 0; i < hiddenIds.length; i += 4) {
    archivedSet.add(hiddenIds[i]!);
  }
  sync.archiveChanged();
  await observeReady;
  await flushMicrotasks(6);

  // 5. Close another 1/4 of tabs via replaceOpenTabAgentIds.
  observeReady = new Promise<void>((resolve) => {
    observeResolved = resolve;
  });
  const keptTabs = allIds.filter((_, i) => i % 5 !== 0);
  sync.replaceOpenTabAgentIds(keptTabs);
  await observeReady;
  await flushMicrotasks(6);

  // 6. Final status & visibility snapshot.
  const statuses2 = allIds.map((id) => sync.getAgentTimelineStatus(id));
  const visible2 = allIds.map((id) => sync.isVisible(id));
  trace?.statusSnapshots.push(statuses2);
  trace?.visibleSnapshots.push(visible2);

  sync.dispose();
  return trace;
}

async function measureMedianMs(runs: number, fn: () => Promise<unknown>): Promise<number> {
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

const scenarios: Scenario[] = [
  {
    name: "200 opened / 40 visible",
    openedCount: 200,
    visibleCount: 40,
    baselineRuns: 3,
    optimizedRuns: 7,
  },
  {
    name: "500 opened / 100 visible",
    openedCount: 500,
    visibleCount: 100,
    baselineRuns: 1,
    optimizedRuns: 5,
  },
  {
    name: "1000 opened / 20 visible",
    openedCount: 1000,
    visibleCount: 20,
    baselineRuns: 1,
    optimizedRuns: 5,
  },
  {
    name: "1000 opened / 200 visible",
    openedCount: 1000,
    visibleCount: 200,
    baselineRuns: 0,
    optimizedRuns: 5,
  },
];

console.log("App timeline createViewedTimelineSync benchmark (baseline vs optimized)\n");

for (const scenario of scenarios) {
  // Warmup optimized once before timing.
  await runWorkload(createViewedTimelineSync, scenario.openedCount, scenario.visibleCount, false);

  const optimizedMs = await measureMedianMs(scenario.optimizedRuns, () =>
    runWorkload(createViewedTimelineSync, scenario.openedCount, scenario.visibleCount, false),
  );

  if (scenario.baselineRuns > 0) {
    // Exact behavioral equivalence check (port call sequences, statuses, visibility, notifications).
    const optimizedTrace = await runWorkload(
      createViewedTimelineSync,
      scenario.openedCount,
      scenario.visibleCount,
      true,
    );
    const baselineStart = performance.now();
    const baselineTrace = await runWorkload(
      baselineCreateViewedTimelineSync,
      scenario.openedCount,
      scenario.visibleCount,
      true,
    );
    const baselineTraceMs = performance.now() - baselineStart;
    assert.deepEqual(
      optimizedTrace,
      baselineTrace,
      `Equivalence mismatch for scenario: ${scenario.name}`,
    );

    const baselineMs =
      scenario.baselineRuns === 1
        ? baselineTraceMs
        : await measureMedianMs(scenario.baselineRuns, () =>
            runWorkload(
              baselineCreateViewedTimelineSync,
              scenario.openedCount,
              scenario.visibleCount,
              false,
            ),
          );

    const speedup = baselineMs / Math.max(optimizedMs, 1e-6);
    console.log(
      `${scenario.name}: baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x (assert.deepEqual passed)`,
    );
  } else {
    console.log(
      `${scenario.name}: optimized=${optimizedMs.toFixed(2)}ms (full baseline skipped: cubic O(A*V*D))`,
    );
  }
}
