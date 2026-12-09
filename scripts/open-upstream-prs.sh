#!/usr/bin/env bash
# Open upstream pull requests on getpaseo/paseo for all verified perf/* branches
# pushed to maci0/paseo (based on upstream/main).
#
# Usage:
#   ./scripts/open-upstream-prs.sh              # open all PRs not yet open on getpaseo/paseo
#   ./scripts/open-upstream-prs.sh --dry-run    # print commands and compare URLs without creating PRs
#   ./scripts/open-upstream-prs.sh --only perf/git-branch-suggestions
#
# Requirements:
#   - `gh` CLI authenticated with a user token that has `public_repo` scope.

set -euo pipefail

UPSTREAM_REPO="getpaseo/paseo"
FORK_OWNER="maci0"
BASE_BRANCH="main"
DRY_RUN=0
ONLY_BRANCH=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --only)
      ONLY_BRANCH="${2:-}"
      shift 2
      ;;
    -h|--help)
      sed -n '2,12p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

EXISTING_BRANCHES=""
if command -v gh >/dev/null 2>&1; then
  EXISTING_BRANCHES="$(gh pr list -R "$UPSTREAM_REPO" --author "$FORK_OWNER" --state all --limit 200 --json headRefName --jq '.[].headRefName' 2>/dev/null || true)"
fi

is_already_opened() {
  local branch="$1"
  grep -Fxq "$branch" <<<"$EXISTING_BRANCHES"
}

OPENED=0
SKIPPED=0

open_pr() {
  local branch="$1"
  local title="$2"
  local draft="$3"
  local body="$4"

  if [[ -n "$ONLY_BRANCH" && "$branch" != "$ONLY_BRANCH" ]]; then
    return 0
  fi

  local compare_url="https://github.com/${UPSTREAM_REPO}/compare/${BASE_BRANCH}...${FORK_OWNER}:${branch}?expand=1"

  if is_already_opened "$branch"; then
    echo "[skip] $branch (PR already exists on ${UPSTREAM_REPO})"
    SKIPPED=$((SKIPPED + 1))
    return 0
  fi

  local draft_flag=()
  if [[ "$draft" == "true" ]]; then
    draft_flag=(--draft)
  fi

  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "[dry-run] gh pr create -R ${UPSTREAM_REPO} --base ${BASE_BRANCH} --head ${FORK_OWNER}:${branch} ${draft_flag[*]:-} --title $(printf '%q' "$title")"
    echo "          Compare URL: ${compare_url}"
    OPENED=$((OPENED + 1))
    return 0
  fi

  echo "[open] ${branch} — ${title}"
  gh pr create \
    -R "$UPSTREAM_REPO" \
    --base "$BASE_BRANCH" \
    --head "${FORK_OWNER}:${branch}" \
    "${draft_flag[@]}" \
    --title "$title" \
    --body "$body"
  OPENED=$((OPENED + 1))
}

# ==============================================================================
# Server optimizations (13 branches)
# ==============================================================================

open_pr \
  "perf/index-plugin-hook-subscribers" \
  "perf(server): index plugin hook subscribers and worktree managers" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`PluginRuntime\` previously scanned every loaded plugin on every \`emit()\`, \`wait()\`, \`before()\`, and \`hasWorktreeManager()\` call, and sorted all plugins with \`localeCompare\` on every \`wait()\`/\`before()\` dispatch. This PR maintains pre-sorted copy-on-write \`hooksByName\` and \`worktreeManagers\` indexes updated on plugin registration/unregistration.

### Goals

- Dispatch plugin hooks and worktree manager capability checks in \`O(subscribers)\` / \`O(1)\` instead of \`O(plugins log plugins)\`.
- Preserve exact \`localeCompare\` invocation order and return-value semantics.

### Non-goals

- Changing plugin lifecycle or hook wire contracts.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run -t \"indexed|worktree|hook\" src/server/plugins/runtime.posix.test.ts\`: 9/9 passed (including building and loading the \`worktree-placement\` plugin example).
- Paired benchmark (\`benchmarks/server-plugin-hook-dispatch.ts\`, asserting exact call counts, order, and return values):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| \`hasWorktreeManager\` (0 mgrs) · 10k plugins × 10k calls | 3,814.86 ms | 0.34 ms | 11,204.1× |
| \`hasWorktreeManager\` (0 mgrs) · 1k plugins × 1M calls | 16,284.93 ms | 2.78 ms | 5,848.2× |
| \`emit\` (0 subs) · 10k plugins × 10k calls | 4,327.80 ms | 1.49 ms | 2,906.4× |
| \`wait\` / \`before\` (2 subs) · 10k plugins × 100 calls | 689.57 / 742.78 ms | 0.97 / 2.80 ms | 709.2× / 265.0× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/server-websocket-runtime-metrics" \
  "perf(server): bound websocket runtime metrics reservoirs and top-K selection" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`WebSocketRuntimeMetricsWindow\` previously appended unbounded sample arrays and performed full \`O(N log N)\` sorts on every snapshot, causing unbounded memory growth and multi-second snapshot stalls under high streaming volume. This PR bounds sample storage with fixed-capacity typed-array reservoirs and uses a bounded top-K min-heap for top-N metric counts/latencies.

### Goals

- Bound memory and snapshot latency to \`O(1)\` reservoir size and \`O(K log M)\` top-K selection.
- Preserve exact small-sample quantiles up to reservoir capacity and exact insertion-order tie-breaking.

### Non-goals

- Changing the WebSocket runtime metrics snapshot schema.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/server/websocket/runtime-metrics.test.ts\`: 12/12 passed.
- Paired benchmark (\`benchmarks/websocket-runtime-metrics.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Record + snapshot · 5M ops (total / snapshot) | 10,758.8 ms / 9,895.9 ms | 756.2 ms / 1.618 ms | 14.2× / 6,114.9× |
| Select top-20 counts · 250k distinct keys | 395.52 ms | 29.73 ms | 13.3× |
| 1,000,000,000 ops streaming (optimized) | — | 41.84 s (23.9M ops/s), 0.470 ms snapshot, 82.91 MiB peak RSS | — |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/server-git-command-runtime-metrics" \
  "perf(server): bounded reservoir and top-K min-heap in git command runtime metrics" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`GitCommandRuntimeMetricsWindow\` previously stored unbounded duration arrays and sorted all count keys on every snapshot. This PR bounds duration sampling with a typed-array reservoir and replaces full sorting in \`topCounts\` with a bounded top-K min-heap.

### Goals

- Bound git command runtime metrics memory and snapshot latency.
- Preserve exact small-sample stats and exact \`topCounts\` tie-breaking.

### Non-goals

- Changing git metrics snapshot fields.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/utils/git-command-runtime-metrics.test.ts\`: 8/8 passed.
- Paired benchmark (\`benchmarks/server-git-command-runtime-metrics.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Snapshot phase · 1M / 5M ops | 655.3 ms / 3,696.0 ms | 0.954 ms / 4.440 ms | 686.8× / 832.5× |
| \`topCounts\` top-12 · 100k / 250k keys | 150.94 ms / 547.18 ms | 13.44 ms / 9.30 ms | 11.2× / 58.9× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/server-claude-subagent-replay" \
  "perf(server): indexed worklist resolution for Claude subagent replay" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

Claude subagent replay resolution previously ran repeated full-list passes over unresolved subagents until fixed point, causing \`O(N²)\` behavior on deep chains or wide subagent fanout trees. This PR builds parent/child indexes and resolves subagent relationships in a linear worklist pass.

### Goals

- Reduce Claude subagent replay resolution from \`O(N²)\` to \`O(N)\`.
- Preserve 100% identical resolved ancestry and ordering.

### Non-goals

- Changing Claude transcript parsing or replay semantics.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/server/agent/providers/claude/subagents/replay-source.test.ts\`: 41/41 passed.
- Paired benchmark (\`benchmarks/server-claude-subagent-replay.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 1k deep chains | 13,041.51 ms | 11.06 ms | 1,178.80× |
| 10k wide fanout | 20,412.37 ms | 174.14 ms | 117.22× |
| 10k mixed tree | 18,232.40 ms | 117.93 ms | 154.61× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/server-checkout-status-dedup" \
  "perf(server): deduplicate checkout status updates via structural equality" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`CheckoutSession.emitStatusUpdate\` previously constructed payload objects and ran \`JSON.stringify\` on every status poll to detect duplicates. This PR adds an \`O(1)\` snapshot reference fast path and zero-allocation structural equality (\`matchesEmittedStatusUpdate\` / \`jsonValuesEqual\`).

### Goals

- Eliminate \`JSON.stringify\` allocation churn on repeated unchanged checkout status updates.
- Preserve exact emitted frame deduplication semantics.

### Non-goals

- Changing checkout status payload structure or polling cadence.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/server/session/checkout/checkout-session.test.ts\`: 44/44 passed.
- Paired benchmark (\`benchmarks/server-checkout-status-dedup.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 250k calls (10 cwds, same snapshot ref) | 2,116.47 ms | 5.93 ms | 356.98× |
| 100k calls (alternating structurally equal clones) | 836.36 ms | 75.27 ms | 11.11× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/server-omp-session-ranking" \
  "perf(server): bounded top-K min-heap for OMP session ranking" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

OMP importable session discovery sorted all discovered session descriptors in \`O(N log N)\` before taking the top \`limit\`. This PR replaces full sorting with a bounded top-K min-heap.

### Goals

- Bound OMP session ranking to \`O(N log K)\` while preserving exact ordering and tie-breaking.

### Non-goals

- Changing OMP session descriptor parsing or filtering rules.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/server/agent/providers/omp/session-descriptor.test.ts\`: 15/15 passed (1 Windows-only skipped).
- Paired benchmark (\`benchmarks/server-omp-session-ranking.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100k random (\`limit=20\`) | 81.99 ms | 0.81 ms | 101.72× |
| 500k random (\`limit=20\`) | 649.14 ms | 3.69 ms | 175.72× |
| 1M random (\`limit=20\`) | 1,710.38 ms | 7.07 ms | 241.75× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/server-claude-session-candidates" \
  "perf(server): bounded top-K min-heap for Claude session candidate selection" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`collectRecentClaudeSessions\` previously sorted all discovered transcript candidates in \`O(N log N)\` before slicing to \`limit\`. This PR uses a typed-array (\`Float64Array\`/\`Uint32Array\`) bounded min-heap to select the top \`limit\` candidates in \`O(N log K)\`.

### Goals

- Bound Claude session candidate selection to \`O(N log K)\` with exact output parity.

### Non-goals

- Changing transcript discovery or session ranking criteria.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/server/agent/providers/claude/agent.session-candidates.test.ts\`: 6/6 passed.
- Paired benchmark (\`benchmarks/server-claude-session-candidates.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100k random transcripts (\`limit=20\`) | 100.27 ms | 0.64 ms | 156.66× |
| 1M random transcripts (\`limit=20\`) | 3,827.70 ms | 16.66 ms | 229.82× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/server-opencode-importable-sessions" \
  "perf(server): bounded top-K min-heap for OpenCode importable session selection" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

OpenCode importable session listing sorted all candidates in \`O(N log N)\` before taking the top \`limit\`. This PR replaces full sorting with a bounded top-K min-heap.

### Goals

- Bound OpenCode importable session selection to \`O(N log K)\` with exact output parity.

### Non-goals

- Changing OpenCode session discovery semantics.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/server/agent/providers/opencode-agent.session-selection.test.ts\`: all passed.
- Paired benchmark (\`benchmarks/server-opencode-sessions.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100k ties (\`limit=50\`) | 95.24 ms | 0.81 ms | 117.78× |
| 500k random (\`limit=20\`) | 904.41 ms | 5.34 ms | 169.43× |
| 1M random (\`limit=20\`) | 2,235.70 ms | 10.79 ms | 207.26× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/server-agent-manager-importable" \
  "perf(server): bounded top-K merge in AgentManager.listImportableSessions" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`AgentManager.listImportableSessions\` concatenated all provider session lists and ran a full \`O(N log N)\` sort before slicing to \`limit\`. This PR merges provider session lists with a bounded top-K min-heap.

### Goals

- Bound multi-provider importable session merging to \`O(N log K)\` with exact output parity.

### Non-goals

- Changing session ranking or provider query concurrency.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/server/agent/agent-manager-importable-sessions.test.ts\`: 7/7 passed.
- Paired benchmark (\`benchmarks/server-manager-importable-sessions.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100k unsorted (\`limit=20\`) | 170.14 ms | 0.93 ms | 183.13× |
| 1M unsorted (\`limit=20\`) | 4,203.48 ms | 28.36 ms | 148.24× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/git-branch-suggestions" \
  "perf(server): bounded top-K heap and cached collator in git branch suggestions" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

When opening or typing in the branch/ref picker on a repository with many branches or refs, \`checkout-git.ts\` previously materialized all matching candidates into an array and ran \`localeCompare\` inside every sort comparison, even though only the top \`limit\` (default 50) suggestions are returned. This PR replaces full sorting with a single-pass bounded top-K max-heap and a module-level \`Intl.Collator\`.

### Goals

- Bound branch/ref suggestion selection to \`O(N log K)\` for both default and exact modes.
- Reuse a cached \`Intl.Collator\` instead of per-comparison \`localeCompare\`.

### Non-goals

- Changing branch ranking rules or wire protocol.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/utils/checkout-git.branch-suggestions.test.ts\`: 5/5 passed.
- Paired benchmark (\`benchmarks/server-git-branch-suggestions.ts\`, \`limit=50\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Default · 100k branches, \`query='feat'\` | 562.52 ms | 7.22 ms | 77.92× |
| Exact · 100k refs, no query | 97.96 ms | 0.97 ms | 101.09× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/server-provider-importable-sessions" \
  "perf(server): bounded top-K min-heap in listImportableProviderSessions" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`listImportableProviderSessions\` collected all filtered provider sessions and ran a full \`O(N log N)\` sort before slicing to \`limit\`. This PR uses a typed-array bounded min-heap (\`selectTopImportableSessions\`) with scalar fast paths.

### Goals

- Bound provider importable session selection to \`O(N log K)\` with exact output parity.

### Non-goals

- Changing session filtering semantics.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/server/agent/import-sessions.test.ts\`: 26/26 passed.
- Paired benchmark (\`benchmarks/server-import-sessions.ts\`, \`limit=20\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100k unfiltered | 103.23 ms | 1.56 ms | 66.10× |
| 1M unfiltered | 1,580.34 ms | 18.07 ms | 87.44× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/versioned-collection-sync" \
  "perf(server): maintain sequence-ordered lists in versioned collection sync" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`VersionedCollection\` previously scanned and sorted the entire collection on \`readAfter()\` and \`readSnapshot()\`, and re-allocated unchanged entries during \`replaceAll()\`. This PR maintains sequence-ordered doubly-linked lists so \`readAfter\` reads only items after the cursor and \`replaceAll\` skips unchanged items.

### Goals

- Make \`readAfter\` proportional to changed entries instead of total collection size.
- Speed up \`readSnapshot\` and unchanged \`replaceAll\` while preserving exact sync semantics.

### Non-goals

- Changing the sync wire protocol or persistence format.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/server/sync/versioned-collection.test.ts\`: 9/9 passed.
- Paired benchmark (\`benchmarks/versioned-collection-sync.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| \`readAfter\` (>8,192 seqs behind) · 1M items | 66.80 ms | 2.75 ms | 24.3× |
| \`replaceAll\` unchanged · 1M items | 4,468.39 ms | 754.87 ms | 5.9× |
| \`readSnapshot\` · 1M items | 386.61 ms | 161.08 ms | 2.4× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/server-timeline-projection" \
  "perf(server): eliminate redundant sorts in timeline projection and selection" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

Timeline projection and selection previously re-sorted already-monotonic entry arrays and copied full histories even when returning a small tail \`limit\`. This PR detects already-ordered inputs in a single pass and avoids unnecessary full sorts.

### Goals

- Skip redundant \`O(N log N)\` sorts on monotonic timeline inputs and accelerate bounded tail selection.

### Non-goals

- Changing timeline projection semantics or cursor formats.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/server/agent/timeline-projection.test.ts\`: 31/31 passed.
- Paired benchmark (\`benchmarks/server-timeline-projection.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Select projected entries · 1M ordered / interleaved (\`limit=40\`) | 115.30 / 234.56 ms | 22.83 / 25.80 ms | 5.1× / 9.1× |
| Build \`sourceRanges\` · 1M ordered entries | 209.09 ms | 46.35 ms | 4.5× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

# ==============================================================================
# Client optimizations (5 branches)
# ==============================================================================

open_pr \
  "perf/client-collection-reducer" \
  "perf(client): copy-on-write version table and incremental sorted updates in createCollectionReducer" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`createCollectionReducer\` previously cloned the full \`versions\` and \`byId\` Maps and re-sorted all items on every delta, even for stale/no-op replays, meta-only updates, or single-item upserts. This PR adds copy-on-write \`byId\` + 2-level \`VersionTable\`, zero-allocation stale/meta-only fast paths, and incremental sorted array patching.

### Goals

- Make stale/meta-only deltas \`O(1)\` and single-item live deltas avoid full \`O(N log N)\` re-sorts.
- Preserve exact immutable state transitions and ordering.

### Non-goals

- Changing the sync reducer API.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/sync/collection-reducer.test.ts\`: 9/9 passed (including randomized differential equivalence).
- Paired benchmark (\`benchmarks/client-collection-reducer.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100 stale/no-op deltas · 100k items | 1,354.46 ms | 13.2 µs | 102,471.22× |
| 100 meta-only deltas · 100k items | 7,025.61 ms | 70.8 µs | 99,299.07× |
| 100 single-item live deltas · 100k items | 7,074.50 ms | 653.14 ms | 10.83× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/client-legacy-workspaces" \
  "perf(client): incrementally maintain legacy workspace projections without full rebuilds" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

Legacy workspace projection previously rebuilt the entire workspace catalog twice and ran \`JSON.stringify\` diffing on every \`agent_update\`, and scanned the full catalog on paginated \`read()\`. This PR maintains an incremental \`agentsByWorkspace\` index, cached per-workspace winners, direct field equality, and \`O(|pageIds|)\` paginated reads.

### Goals

- Make per-agent updates \`O(workspace_agents)\` instead of \`O(total_agents)\`.
- Preserve exact workspace projection and pagination output.

### Non-goals

- Changing legacy client protocol compatibility.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/connection/legacy-workspaces.test.ts\`: 5/5 passed (including 600 randomized ops equivalence).
- Paired benchmark (\`benchmarks/client-legacy-workspaces.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| \`update()\` · 10k agents / 1,000 updates | 6,277.40 ms | 0.88 ms | 7,135.98× |
| \`update()\` · 100k agents / 50 updates | 4,580.57 ms | 0.19 ms | 23,904.93× |
| \`read(page, false)\` · 100k agents / 20 reads | 435.74 ms | 1.11 ms | 392.75× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/client-diff-stream-same-file" \
  "perf(client): zero-allocation structural equality for DiffStream sameFile" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`DiffStream.sameFile()\` previously compared diff hunks via \`JSON.stringify(a.hunks) === JSON.stringify(b.hunks)\`, allocating huge strings on every diff refresh. This PR replaces it with direct zero-allocation structural equality that short-circuits on the first mismatch.

### Goals

- Eliminate \`JSON.stringify\` overhead on diff stream refreshes while preserving exact equality semantics.

### Non-goals

- Changing diff stream protocol or hunk types.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/diff/stream.test.ts\`: 11/11 passed.
- Paired benchmark (\`benchmarks/client-diff-stream-same-file.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Tokenized 20×40h unchanged clone (1k refreshes) | 1,806.32 ms | 186.84 ms | 9.67× |
| Tokenized 20×40h changed at start (1k refreshes) | 1,620.97 ms | 0.16 ms | 10,271.76× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/client-legacy-dispatch" \
  "perf(client): index legacy subscription dispatch by message target and event" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

Legacy client subscription dispatch previously scanned all registered interests on every incoming message (\`owns\` and \`receive\`) and spread \`[...interests.values()]\`. This PR adds targeted routing indexes by \`subscriptionId\`, \`terminalId\`, \`cwd\`, \`agentId\`, and \`event\` with zero-allocation order-preserving delivery.

### Goals

- Replace \`O(interests)\` per-message scans with \`O(matching)\` indexed dispatch.
- Preserve exact registration-order delivery semantics.

### Non-goals

- Changing legacy subscription APIs.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/connection/legacy.test.ts\`: 6/6 passed (including randomized equivalence trace).
- Paired benchmark (\`benchmarks/client-legacy-dispatch.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| \`owns()\` · 10k interests × 10k msgs | 5,406.35 ms | 1.04 ms | 5,189.99× |
| \`receive()\` · 10k interests × 10k msgs | 3,908.84 ms | 3.52 ms | 1,111.81× |
| \`release()\` · 2k terminal releases / 10k interests | 695.79 ms | 1.16 ms | 600.75× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/client-runtime-metrics" \
  "perf(client): swap metric buckets in O(1) and use bounded top-K selection" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

Client daemon runtime metrics previously cloned all 6 Maps on flush, pruned buckets with \`Array.shift()\`, and sorted all keys in \`O(N log N)\` for top-20 summaries. This PR uses \`O(1)\` Map reference swaps, amortized head-pointer pruning, and a bounded \`TopKMinHeap\`.

### Goals

- Eliminate flush allocations and bound top-K selection to \`O(N log K)\`.

### Non-goals

- Changing client runtime metrics reporting format.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/runtime-metrics.test.ts\`: all passed.
- Paired benchmark (\`benchmarks/client-daemon-runtime-metrics.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Full \`flush()\` · 1M distinct keys | 1,289.15 ms (+102.52 MiB) | 58.12 ms (0.00 MiB) | 22.2× |
| \`getTopCounts\` top-20 · 1M keys | 2,121.00 ms | 140.51 ms | 15.1× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

# ==============================================================================
# Protocol optimizations (2 branches)
# ==============================================================================

open_pr \
  "perf/protocol-related-plugins" \
  "perf(protocol): use bounded top-K selection and prefix checks for related plugins" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

Selecting related plugins and counting plugins by author previously filtered, mapped, and sorted the entire plugin registry in \`O(N log N)\` with per-item allocations. This PR uses bounded top-K selection and direct prefix checks.

### Goals

- Bound related-plugin selection to \`O(N log K)\` and avoid intermediate array allocations.

### Non-goals

- Changing plugin registry ranking rules.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/plugin-registry.test.ts\`: 27/27 passed.
- Paired benchmark (\`benchmarks/protocol-related-plugins.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Select top-6 related plugins · 1M plugins (3×) | 9,555.11 ms | 212.88 ms | 44.9× |
| Count plugins by author prefix · 1M plugins (5×) | 5,820.23 ms | 151.21 ms | 38.5× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/protocol-tool-detail-sections" \
  "perf(protocol): WeakMap order/key caches and collator in tool detail sections" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`buildPaseoToolDetailSections\` previously rebuilt order rank maps and called uncached \`localeCompare\` on every tool payload render. This PR caches order rank maps in a \`WeakMap\` and reuses a module-level \`Intl.Collator\`.

### Goals

- Avoid repeated rank-map allocations and uncached \`localeCompare\` during tool-call detail formatting.

### Non-goals

- Changing tool detail formatting or section ordering.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/paseo-tool-presentation/detail-sections.test.ts\`: 13/13 unit tests passed.
- Paired benchmark (\`benchmarks/protocol-tool-detail-sections.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| \`buildPaseoToolDetailSections\` · 100k payloads | 772.79 ms | 316.37 ms | 2.44× |
| \`buildPaseoToolDetailSections\` · 1M payloads | 7,037.97 ms | 1,728.65 ms | 4.07× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

# ==============================================================================
# App optimizations (20 branches — opened as --draft where UI visual QA applies)
# ==============================================================================

open_pr \
  "perf/sidebar-selection-reconcile" \
  "perf(app): avoid Set copy and skip inactive work in sidebar selection reconcile" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`reconcileWorkspaceSelection\` previously copied the full selection \`Set\` and iterated every key on every sidebar update, even when all keys remained valid or selection was inactive. This PR avoids copying when unchanged and skips inactive work.

### Goals

- Eliminate redundant \`Set\` copies during sidebar workspace updates.

### Non-goals

- Changing sidebar multi-select UX.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/components/sidebar/sidebar-selection.test.ts\`: 15/15 passed.
- Paired benchmark (\`benchmarks/sidebar-selection-reconcile.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100k keys (50 updates, active retained) | 2,520.42 ms | 0.06 ms | 44,296.30× |
| 1M keys (5 updates, active retained) | 4,967.78 ms | 0.02 ms | 256,719.76× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/draft-store-persistence" \
  "perf(app): cache draft store persistence validation, serialization, and attachment GC" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

Editing a single composer draft previously re-validated and re-serialized every stored draft and rescanned all drafts and session streams during attachment GC. This PR caches per-draft validation/serialization and incremental attachment reference tracking.

### Goals

- Make single-draft edits and warm attachment GC proportional to changed drafts rather than total stored drafts.

### Non-goals

- Changing draft storage format or GC retention policy.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/stores/draft-store/{state,persistence,gc}.test.ts\`: 22/22 passed.
- Paired benchmark (\`benchmarks/draft-store-persistence.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Persist draft store after 1 edit · 100k drafts | 668.40 ms | 135.54 ms | 4.9× |
| Collect referenced attachment IDs · 100k drafts (warm) | 147.50 ms | 0.375 ms | 393.7× |
| Prune finalized drafts no-op · 100k drafts (warm) | 36.36 ms | 0.0003 ms | 112,555.7× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/slash-command-autocomplete" \
  "perf(app): partition empty slash-command queries in O(N) and scan backward without slicing" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

Composer slash-command autocomplete previously sliced the entire input buffer on every keystroke to detect an active slash command and ran a full sort on empty queries. This PR scans backward without slicing and partitions empty queries in \`O(N)\`.

### Goals

- Make active slash-command detection \`O(token)\` instead of \`O(input_length)\` and speed up empty-query ranking.

### Non-goals

- Changing slash-command ranking or trigger syntax.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/components/composer/slash-commands.test.ts\`: all passed.
- Paired benchmark (\`benchmarks/composer-slash-commands.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Detect active slash command on non-slash tail · 1 MB (3×) | 98.98 ms | 0.01 ms | 7,890.97× |
| Rank slash commands on empty query · 100k (10×) | 939.88 ms | 87.39 ms | 10.76× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/diff-document-cache" \
  "perf(app): cache diff document palette, typography, and review geometry keys" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

Diff document rendering previously rebuilt palette, typography, and \`reviewGeometryKey\` strings by walking all review comments on every frame. This PR caches palette/typography objects and incrementally computes review geometry keys.

### Goals

- Eliminate per-frame \`O(comments)\` key serialization in diff document rendering.

### Non-goals

- Changing diff document visual layout or review comment behavior.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/git/diff-document/workspace-cache.test.ts\`: 15/15 passed.
- Paired benchmark (\`benchmarks/diff-document-cache.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| \`reviewGeometryKey\` · 10k frames, 10k comments | 140,213.95 ms (projected) | 61.31 ms | 2,287.1× |
| \`workspaceCache.buildModel\` hit (1k comments) · 100k frames | 112,993.46 ms (projected) | 92.82 ms | 1,217.3× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/markdown-source-edits" \
  "perf(app): apply markdown source edits in linear time with monotonic math cursor" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`prepareMarkdownSource().render()\` previously applied edits via descending string slicing (\`O(E × L)\`), causing multi-second stalls on large Markdown documents with many edits. This PR assembles edited output in a single linear \`O(E + L)\` pass with a monotonic math cursor.

### Goals

- Eliminate quadratic string slicing when preparing large Markdown documents.
- Preserve exact byte-for-byte output equivalence.

### Non-goals

- Changing Markdown syntax or math rendering rules.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/components/markdown/source.test.ts\`: 10/10 passed.
- Paired benchmark (\`benchmarks/markdown-source-render.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Render Markdown source edits · 500 KB (6,342 edits) | 911.22 ms | 3.00 ms | 304.0× |
| Render Markdown source edits · 1 MB (12,528 edits) | 12,434.66 ms | 10.14 ms | 1,226.1× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/file-panel-resolution" \
  "perf(app): index file panel candidates in WeakMap for O(1) resolution" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`resolveFilePanel\` previously linearly scanned all file panel candidates and lowercased extensions on every call (\`O(C × E)\`). This PR indexes candidates by filename, extension, and \`\"all\"\` in a \`WeakMap\` keyed by the candidate array.

### Goals

- Make repeated file panel lookups \`O(1)\` in candidate count while preserving exact catalog order and built-in floor semantics.

### Non-goals

- Changing file panel matching precedence.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/file-panels/resolve.test.ts\`: 19/19 passed.
- Paired benchmark (\`benchmarks/file-panel-resolution-indexed.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 128 candidates × 10k lookups | 89.64 ms | 8.23 ms | 10.9× |
| 10k candidates × 10k lookups | 7,631.96 ms | 10.17 ms | 750.5× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/terminal-local-link-parser" \
  "perf(app): eliminate quadratic scans and merges in terminal local link parser" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`detectTerminalLocalLinks\` previously compiled new regexes per call, scanned every line even without path/digit characters, and merged matches quadratically. This PR hoists regexes, adds fast character guards, and merges non-conflicting ranges linearly.

### Goals

- Eliminate quadratic link-merging stalls on dense compiler/log output and skip unnecessary regex passes on plain terminal lines.

### Non-goals

- Changing which terminal links are recognized.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/terminal/local-links/terminal-local-link-parsing.test.ts\`: 12/12 passed.
- Paired benchmark (\`benchmarks/terminal-local-link-parsing.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Compiler line · 5,000 matches (78 KB) | 12,870.22 ms | 29.12 ms | 442.0× |
| Plain lines with no links · 1,000,000 lines | 59,732.38 ms | 116.38 ms | 513.3× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/chat-find-dom-ranges" \
  "perf(app): resolve chat-find DOM ranges in linear O(M + P) pass" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

In-chat find (\`findRenderedMatches\`) previously called \`points.find()\` twice per match (\`O(M × P)\`) and rebuilt the query regex for every message row. This PR caches compiled query patterns and advances two monotonic pointers across text nodes in \`O(M + P)\`.

### Goals

- Make in-chat find range resolution linear in text nodes and matches.

### Non-goals

- Changing in-chat find matching or highlighting UI.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/agent-stream/chat-find/ranges.web.test.ts\`: 9/9 passed.
- Paired benchmark (\`benchmarks/chat-find-dom-ranges.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 20k text nodes, 20k matches | 7,570.42 ms | 26.37 ms | 287.0× |
| 50k text nodes, 50k matches | 22,178.09 ms | 58.01 ms | 382.3× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/streaming-markdown-splitter" \
  "perf(app): eliminate quadratic prefix scans and reuse head arrays in streaming markdown splitter" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

While streaming a long Markdown reply, the splitter previously rescanned the growing prefix and reallocated head arrays on every incoming chunk (\`O(N²)\`). This PR tracks incremental split state and reuses head arrays.

### Goals

- Keep streaming Markdown splitting bounded per frame regardless of reply length.
- Preserve identical incremental vs from-scratch split boundaries.

### Non-goals

- Changing Markdown block splitting rules.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/components/markdown/streaming.test.ts\`: 46/46 passed.
- Paired benchmark (\`benchmarks/streaming-markdown-splitter.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100 KB Markdown (64-char chunks, 1,574 frames) | 548.14 ms | 1.88 ms | 292.0× |
| 1 MB Markdown (64-char chunks, 15,636 frames) | 6,323.24 ms | 38.63 ms | 163.7× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/sidebar-workspace-placements" \
  "perf(app): precompute host prefixes and incremental WeakMap selector for sidebar placements" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`buildSidebarWorkspacePlacementModel\` previously rebuilt the entire placement model across all hosts and projects whenever a single project updated. This PR precomputes host prefixes and caches per-project/host placement projections incrementally via \`WeakMap\`.

### Goals

- Make single-project updates incremental instead of rebuilding all sidebar placements.

### Non-goals

- Changing sidebar workspace grouping or placement rules.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/hooks/sidebar-workspaces-view-model.test.ts\`: 51/51 passed.
- Paired benchmark (\`benchmarks/sidebar-workspace-placements.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 10k projects / 100k ws (8 hosts) · cold | 187.06 ms | 65.28 ms | 2.87× |
| 10k projects / 100k ws (8 hosts) · 1-project update | 354.90 ms | 1.53 ms | 232.37× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/keybinding-dispatch-index" \
  "perf(app): index keybinding dispatch, conflicts, and display keys" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

Keybinding dispatch, conflict detection, and display-key lookups previously scanned all registered bindings linearly on every keydown event and settings render. This PR indexes bindings by normalized chord/action/scope for \`O(1)\` dispatch and conflict lookups.

### Goals

- Make keyboard shortcut dispatch and conflict lookup \`O(1)\` while preserving exact precedence and scope matching.

### Non-goals

- Changing default keybindings or chord syntax.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/keyboard/internal/keybinding-registry.test.ts\`: 29/29 passed.

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/model-browser-search" \
  "perf(app): cached single-pass model browser, profile, and panes search with Intl.Collator" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

Model browser search (\`provider-selection.ts\`, \`model-browser-view.ts\`, and \`model-browser-panes-view.ts\`) previously re-tokenized queries for every row, allocated per-row scoring objects, and called uncached \`localeCompare\` inside sort comparators. This PR combines prepared single-pass scoring, \`WeakMap\` prefix-narrowing caches, and a cached \`Intl.Collator\`.

### Goals

- Accelerate incremental typing and repeated queries across model rows, profiles, and model picker panes.
- Preserve exact ranking and tie-breaking parity.

### Non-goals

- Changing model search scoring weights or UI layout.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/provider-selection/provider-selection.test.ts src/components/model-browser-view.test.ts src/components/model-browser-panes-view.test.ts\`: 104/104 passed.
- Paired benchmarks (\`benchmarks/model-browser-search.ts\`, \`benchmarks/model-browser-panes-search.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Model rows · 10k / 100k incremental typing | 642.66 / 3,456.76 ms | 50.10 / 604.46 ms | 12.83× / 5.72× |
| Model profiles · 10k / 100k mixed queries | 300.33 / 1,220.14 ms | 19.93 / 219.38 ms | 15.07× / 5.56× |
| Panes search · 10k typing / 100k \`projectModelPicker\` | 2,753.79 / 10,592.01 ms | 88.52 / 1,023.24 ms | 31.11× / 10.35× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/provider-catalog-search" \
  "perf(app): pre-tokenize provider catalog queries and reuse Intl.Collator" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`rankProviderCatalog\` previously re-tokenized queries per entry and called uncached \`localeCompare\` inside sort comparators. This PR pre-tokenizes queries once and reuses a cached \`Intl.Collator\`.

### Goals

- Speed up provider catalog sorting and multi-token search with exact output parity.

### Non-goals

- Changing provider catalog ranking rules.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/components/provider-catalog-search.test.ts\`: 8/8 passed.
- Paired benchmark (\`benchmarks/provider-catalog-search.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Empty-query sort · 10k (5×) / 100k (2×) | 6,358.27 / 22,178.80 ms | 228.03 / 960.89 ms | 27.88× / 23.08× |
| Multi-token queries · 100k entries (7 queries) | 1,120.40 ms | 316.22 ms | 3.54× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/sidebar-workspace-label-filter" \
  "perf(app): zero-allocation sidebar workspace label filtering" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

Sidebar workspace label filtering previously allocated temporary arrays/sets per workspace check. This PR filters workspaces with zero per-item allocations.

### Goals

- Eliminate per-workspace allocations when filtering by labels or \`Unlabelled\`.

### Non-goals

- Changing label filter semantics.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/components/sidebar/sidebar-labels.test.ts\`: 5/5 passed.
- Paired benchmark (\`benchmarks/sidebar-label-filter.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Filter \`Unlabelled\` · 100k / 1M workspaces | 66.28 / 657.11 ms | 2.82 / 50.97 ms | 23.47× / 12.89× |
| Filter 10 labels · 100k / 1M workspaces | 73.43 / 726.87 ms | 6.18 / 71.00 ms | 11.88× / 10.24× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/markdown-html-normalization" \
  "perf(app): linear mergeRanges and sticky-regex single-pass HTML normalization" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

Markdown HTML normalization previously merged sorted ranges with \`O(N log N)\` re-sorting and ran multiple regex passes over HTML content. This PR merges sorted ranges in linear \`O(N)\` time and normalizes HTML in a single sticky-regex pass.

### Goals

- Speed up HTML range merging and normalization with exact output parity.

### Non-goals

- Changing HTML sanitization or Markdown rendering behavior.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/components/markdown/html.test.ts\`: all passed.
- Paired benchmark (\`benchmarks/markdown-html-normalize.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| \`mergeRanges\` · 10k+10k / 100k+100k | 6.39 / 38.68 ms | 0.49 / 8.60 ms | 13.01× / 4.50× |
| Normalize HTML-dense (101 KB) / code-only (91 KB) | 1,679.87 / 705.17 ms | 940.94 / 444.02 ms | 1.79× / 1.59× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/sidebar-pinned-groups" \
  "perf(app): single-pass sidebar pinned groups and ISO-UTC sort fast-path" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`splitPinnedSidebarGroups\` and \`collectSidebarPinServerIds\` previously ran multiple passes and uncached \`localeCompare\` comparisons. This PR uses a single-pass partition, preserves untouched project references, and adds an ISO-8601 UTC timestamp fast path.

### Goals

- Reduce allocations and sorting overhead when building pinned sidebar groups.

### Non-goals

- Changing sidebar pin ordering semantics.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/hooks/use-sidebar-pins.test.ts\`: 11/11 passed.
- Paired benchmark (\`benchmarks/sidebar-pinned-groups.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| \`collectSidebarPinServerIds\` · 10k / 100k | 0.67 / 5.53 ms | 0.08 / 0.83 ms | 8.06× / 6.65× |
| \`splitPinnedSidebarGroups\` · 10k / 100k | 0.95 / 7.71 ms | 0.30 / 2.43 ms | 3.16× / 3.17× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/provider-model-ranking" \
  "perf(app): single-pass cached model ranking and Set lookup in provider settings" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`rankModels\` in provider settings previously performed multiple filter/map passes, linear membership checks, and uncached \`localeCompare\` calls on every keystroke. This PR uses single-pass cached ranking and \`Set\` lookups.

### Goals

- Speed up incremental typing and repeated model queries in provider settings.

### Non-goals

- Changing provider model ranking weights.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/components/provider-settings-models.test.ts\`: all passed.
- Paired benchmark (\`benchmarks/provider-settings-model-search.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Incremental typing · 10k / 100k models | 823.30 / 5,986.30 ms | 134.26 / 1,308.77 ms | 6.13× / 4.57× |
| Repeated mixed queries · 10k / 100k models | 814.34 / 5,009.26 ms | 279.89 / 1,480.44 ms | 2.91× / 3.38× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/cwd-suggestions-dedup" \
  "perf(app): dedup-first worktree guard and cached collation in cwd suggestions" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`collectAgentWorkingDirectorySuggestions\` previously checked worktree predicates before deduplicating repeated agent cwds and used uncached \`localeCompare\`. This PR deduplicates cwds first and reuses a cached \`Intl.Collator\`.

### Goals

- Avoid redundant worktree checks and uncached collation on large agent catalogs.

### Non-goals

- Changing working directory suggestion ordering.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/utils/agent-working-directory-suggestions.test.ts\`: 7/7 passed.
- Paired benchmark (\`benchmarks/cwd-suggestions.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 500k agents (5k dirs) / 1M agents (1k dirs) | 247.70 / 331.88 ms | 41.40 / 54.90 ms | 5.98× / 6.05× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/entity-mutation-queue" \
  "perf(app): ordered slot array and zero-allocation reconcile in EntityMutationQueue" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`EntityMutationQueue\` previously allocated intermediate arrays/maps during \`publish()\` and \`reconcile()\`. This PR maintains an ordered slot array and reconciles mutations without per-call allocations.

### Goals

- Reduce allocation overhead and latency on high-frequency entity mutation publishing and reconciliation.

### Non-goals

- Changing mutation queue ordering or conflict semantics.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/runtime/entity-mutation-queue.test.ts\`: 11/11 passed.
- Paired benchmark (\`benchmarks/entity-mutation-queue.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| \`reconcile\` · 1k×3 / 10k×2 (1M checks) | 726.85 / 2,080.14 ms | 166.12 / 345.65 ms | 4.38× / 6.02× |
| \`publish\` · 5-slot | 922.44 ms | 531.75 ms | 1.73× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/timeline-history-page-merge" \
  "perf(app): fast-path monotonic timeline history page merges" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

Prepending timeline history pages previously re-sorted the entire timeline array in \`O(N log N)\` on every page load. This PR adds linear fast paths for non-overlapping and monotonic merges.

### Goals

- Eliminate \`O(N log N)\` re-sorts when scrolling back through chat timeline history.

### Non-goals

- Changing timeline item ordering or deduplication semantics.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/stores/timeline-history-pages.test.ts\`: all passed.
- Paired benchmark (\`benchmarks/timeline-history-page-merge.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 50 non-overlapping prepend pages · 10k / 100k tail | 67.54 / 369.13 ms | 12.21 / 126.52 ms | 5.5× / 2.9× |
| 50 overlapping interleaved pages · 10k / 100k tail | 77.84 / 583.49 ms | 21.54 / 180.42 ms | 3.6× / 3.2× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/replica-cache-row-store" \
  "perf(app): group-before-sort and cached collation in web replica cache row-store" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`groupAndSortRowSizes\` in the web replica cache row-store previously sorted all rows across hosts with uncached \`localeCompare\` before grouping. This PR groups rows by host first and sorts with a cached \`Intl.Collator\`.

### Goals

- Speed up replica cache row-size grouping and sorting with exact output parity.

### Non-goals

- Changing web replica cache eviction or storage schema.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/runtime/replica-cache/row-store.web.test.ts\`: 20/20 passed.
- Paired benchmark (\`benchmarks/replica-cache-row-store.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| \`groupAndSortRowSizes\` · 10k (8h) / 100k (1k h) | 80.59 / 427.09 ms | 32.31 / 139.29 ms | 2.49× / 3.07× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

# ==============================================================================
# Wave 13–14 Server optimizations (4 branches)
# ==============================================================================

open_pr \
  "perf/server-task-execution-order" \
  "perf(server): O((V+E) log V) Kahn min-heap execution order and cached collator in task-graph" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`computeExecutionOrder\` previously ran an \`O(N² log N)\` loop, scanning, filtering, and sorting all remaining tasks with uncached \`localeCompare\` on every single iteration just to pop one task. This PR replaces the loop with Kahn's algorithm (\`Int32Array\` remaining-blocker counts, reverse blocker adjacency list, and a binary min-heap ordered by \`sortByPriorityThenCreated\` with a cached \`Intl.Collator\`).

### Goals

- Reduce task graph execution ordering from \`O(N² log N)\` to \`O((V + E) log V)\`.
- Preserve 100% identical \`{ timeline, orderMap, blocked }\` output across chains, wide fanout, nested scopes, cycles, and priority/created ties.

### Non-goals

- Changing task scheduling rules or graph semantics.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/tasks/execution-order.test.ts\`: 18/18 passed (including 40-trial randomized equivalence fuzzing).
- Paired benchmark (\`benchmarks/server-task-execution-order.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 5k layered DAG (200 layers × 25) | 1,744.77 ms | 12.96 ms | 134.61× |
| 20k chain with trailing cycle | 34,852.81 ms | 42.64 ms | 817.43× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/server-usage-sources-sort" \
  "perf(server): memoize canonicalJson and cache collator in usage-sources compareTargetReports" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`compareTargetReports\` previously recomputed \`canonicalJson(report)\` (with \`Object.entries\`/\`Object.fromEntries\` sorting) and called uncached \`localeCompare\` on every tied sort comparison. This PR memoizes \`canonicalJson\` per report in a \`WeakMap\`, optimizes \`canonicalJson\` to avoid unnecessary object-key sorts/allocations, and reuses a cached \`Intl.Collator\`.

### Goals

- Compute canonical JSON at most once per tied report and eliminate per-comparison \`localeCompare\` overhead.

### Non-goals

- Changing usage report ranking or tie-breaking order.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/server/plugins/usage-sources/compare-target-reports.test.ts\`: 4/4 passed.
- Paired benchmark (\`benchmarks/server-usage-sources-sort.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 10k tied reports · cold / warm \`WeakMap\` | 583.67 / 631.99 ms | 110.24 / 8.99 ms | 5.29× / 70.27× |
| 25k / 100k mixed-rank · cold \`WeakMap\` | 2,876.93 / 7,516.37 ms | 347.83 / 1,479.15 ms | 8.27× / 5.08× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/server-diff-highlight-sources" \
  "perf(server): 3-tier sequential/collator/lazy-Map lookup in diff HighlightSources" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

Every \`HighlightSources.read(file)\` call previously binary-searched \`this.options.files\` using uncached \`localeCompare\` on every probe and tie scan. This PR adds an \`O(1)\` sequential/repeat cursor, a cached-collator / simple-ASCII binary search for early random reads, and a lazy \`Map<string, number>\` for repeated random reads, while also eliminating per-page \`.slice()\` allocations in \`load()\`.

### Goals

- Make sequential and repeated random \`HighlightSources.findIndex\` lookups \`O(1)\` with exact duplicate/collation-equal path parity.

### Non-goals

- Changing diff source loading or syntax highlighting behavior.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/server/diff/sources.test.ts\`: 8/8 passed.
- Paired benchmark (\`benchmarks/server-diff-highlight-sources.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100k files / 10k sequential | 20.99 ms | 3.19 ms | 6.57× |
| 1M files / 100k random (steady-state) | 1,108.35 ms | 73.53 ms | 15.07× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/server-sortable-pager" \
  "perf(server): cached collator, simple-ASCII fast path, and direct batch scanner in SortablePager" \
  "false" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`SortablePager\` previously invoked uncached \`localeCompare\` across 6 hot comparison paths and ran a generator state machine (\`function* scanSingleKey\`) per batch. This PR reuses a module-level cached \`Intl.Collator\` with a locale-guarded simple-ASCII fast path and replaces the generator with a direct synchronous batch scanner preserving exact \`RANK_BATCH_SIZE\` yielding and \`AbortSignal\` semantics.

### Goals

- Reduce collation and generator overhead across cursor-paged server queries while preserving 100% identical ordering and cursors.

### Non-goals

- Changing pagination cursor encoding or sort semantics.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run src/server/pagination/sortable-pager.test.ts\`: 21/21 passed.
- Paired benchmark (\`benchmarks/server-sortable-pager-collation.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 1M UUID tied \`ordered\` (\`limit=50\`) | 133.42 ms | 85.62 ms | 1.56× |
| 1M string \`take\` (\`limit=50\`) | 97.17 ms | 70.37 ms | 1.38× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

open_pr \
  "perf/file-panel-settings-rows" \
  "perf(app): O(C*E) candidate indexing and sorted index merge in buildFilePanelSettingsRows" \
  "true" \
  "### Linked issue

N/A

### Type of change

- [x] Enhancement

### Reasoning

\`buildFilePanelSettingsRows\` previously ran \`O(K × C²)\` work: for each selector key, \`offeredCandidates\` scanned all candidates to collect claimants, then scanned all candidates again with \`claiming.includes(candidate)\`, and \`compareSelectorKeys\` re-parsed both keys with uncached \`localeCompare\` on every sort comparison. This PR builds a single \`O(C × E)\` inverted candidate index, merges sorted candidate indices, skips filtered-out rows before sorting, and sorts pre-parsed keys with a cached \`Intl.Collator\`.

### Goals

- Reduce Settings → Files panel association row building from \`O(K × C²)\` to \`O(C × E + K log K)\`.
- Preserve 100% identical \`FilePanelSettingsRow[]\` output and ordering.

### Non-goals

- Changing Settings → Files panel association semantics or UI.

### QA

- \`oxlint\` + \`oxfmt --check\`: 0 warnings, 0 errors.
- \`vitest run --project unit src/file-panels/settings/rows.test.ts\`: 15/15 passed (including 30-seed randomized equivalence).
- Paired benchmark (\`benchmarks/app-file-panel-settings-rows.ts\`):

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 1k candidates / 5k selector keys | 1,895.06 ms | 12.92 ms | 146.73× |
| 2k candidates / 10k selector keys | 8,994.04 ms | 26.84 ms | 335.11× |

### Checklist

- [x] One focused change
- [x] \`npm run lint\` passes
- [x] \`npm run format\` passes
- [x] QA evidence
- [x] Tests added or updated where it made sense"

echo ""
echo "Summary: opened/planned=${OPENED}, skipped=${SKIPPED}"
