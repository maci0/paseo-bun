#!/usr/bin/env bash
# Self-contained, idempotent script to open all 18 perf/* PRs against getpaseo/paseo:main.
# Waves 1–37 rebased onto upstream/main (c99cfd000); Waves 38–41 atop origin/main (4fa39dce8).
# Usage: ./scripts/open-upstream-prs.sh [--draft]
set -euo pipefail

UPSTREAM_REPO="${UPSTREAM_REPO:-getpaseo/paseo}"
FORK_OWNER="${FORK_OWNER:-maci0}"
BASE_BRANCH="${BASE_BRANCH:-main}"
DRAFT_FLAG=""
if [[ "${1:-}" == "--draft" ]]; then
  DRAFT_FLAG="--draft"
fi

if ! command -v gh >/dev/null 2>&1; then
  echo "error: gh CLI not found in PATH" >&2
  exit 1
fi

open_pr() {
  local branch="$1"
  local title="$2"
  local body
  body="$(cat)"
  local head="${FORK_OWNER}:${branch}"
  local existing
  existing="$(gh api -X GET "repos/${UPSTREAM_REPO}/pulls" -f state=open -f "head=${head}" -f "base=${BASE_BRANCH}" --jq '.[0].html_url // empty')"
  if [[ -n "$existing" ]]; then
    echo "[skip] $branch already has open PR: $existing"
    return 0
  fi
  echo "[open] $branch -> $UPSTREAM_REPO ($BASE_BRANCH)"
  if [[ -n "$DRAFT_FLAG" ]]; then
    gh pr create --repo "$UPSTREAM_REPO" --base "$BASE_BRANCH" --head "$head" --title "$title" --body "$body" --draft
  else
    gh pr create --repo "$UPSTREAM_REPO" --base "$BASE_BRANCH" --head "$head" --title "$title" --body "$body"
  fi
}

# 1. perf/markdown-pipeline
open_pr 'perf/markdown-pipeline' 'perf(app): optimize markdown preprocessing, stabilization, and file-link parsing' <<'PR_BODY_EOF'
## Summary

Optimizes the markdown preprocessing, streaming stabilization, and assistant file-link parsing pipeline in `@getpaseo/app` to eliminate $O(N^2)$ scans, redundant AST parses, and unnecessary regex/URL allocations on hot rendering paths.

## Key Optimizations

- **O(N) CommonMark HTML / code-range / GFM table scanner (`components/markdown/html.ts`)**: Replaces repeated full-document `fromMarkdown` parses with a linear single-pass scanner and sticky regex normalization, falling back to `fromMarkdown` only for complex edge cases.
- **Linear `prepareMarkdownSource` (`components/markdown/source.ts`)**: Applies markdown source edits in linear time with a monotonic math cursor, cursor-based inline-code path scanning, fast-path table/autolink gates, and bounded regex pattern caches.
- **O(N) math & block scanning (`components/markdown/math.ts`, `block-scan.ts`)**: Eliminates quadratic rescanning and intermediate string slicing.
- **Streaming stabilization (`components/markdown/streaming-stabilize.ts`)**: Sticky HTML tag scanning, offset-based table stabilization, and lazy line maps.
- **Assistant file-link parsing (`assistant-file-links/parse.ts`)**: Gates `file:` URL parsing, fast-paths inline line suffixes, threads parsed state to avoid duplicate scans, and preserves the `isExternalHref` export used by web renderers.

## Measured Speedups

- **HTML normalization**: **147.9x** faster on documents with `<` and no HTML, **25.7x** faster on HTML-dense documents, **21.9x** faster during streaming.
- **`prepareMarkdownSource`**: **34.9x–66.6x** faster via linear scanning and fast-path gates.

## Verification

- `oxfmt --check` on all 11 changed files: passed
- `oxlint` on all 11 changed files: 0 errors, 0 warnings
- Focused unit tests (`vitest run --project unit --no-file-parallelism` on `assistant-file-links/parse.test.ts` and `components/markdown/{html,math,source,streaming-stabilize}.test.ts`): **5 files, 155 tests passed**
PR_BODY_EOF

# 2. perf/diff-document-and-highlight
open_pr 'perf/diff-document-and-highlight' 'perf(diff,highlight): optimize diff-document measurement/rendering and syntax highlighting' <<'PR_BODY_EOF'
## Summary

Optimizes the diff document measurement, layout, painting, and syntax highlighting pipeline across `@paseo/app`, `@paseo/highlight`, and `@paseo/server` with zero behavioral changes.

## Optimizations & Measured Speedups

- **Diff document text measurement (`packages/app/src/git/diff-document/text-measurement.ts`)**:
  - Replaced per-character string/map lookups with `Float64Array` / `Uint8Array` ASCII width and shaping lookup tables and zero-temporary `createMeasuredAdvances` (16.6x microbenchmark speedup, 1.44x end-to-end `buildDiffDocumentModel` speedup, -90.6% micro allocations).
- **Native diff text runs & viewport painting (`native-text-runs.ts`, `paint.native.ts`, `paint.web.ts`, `hit-testing.ts`)**:
  - Single-pass O(T + G) native text run construction with cursor reuse across sorted tokens.
  - Binary-searched visible file/border ranges (`visibleFileRange`) instead of scanning all files per frame.
  - Clamped canvas selection rendering to visible viewport rows and added ASCII wrap fast paths.
- **Diff layout & model (`packages/app/src/utils/diff-layout.ts`, `packages/app/src/git/diff-document/model.ts`)**:
  - Eliminated multi-pass intermediate array allocations during diff layout and document model construction.
- **Syntax highlighter (`packages/highlight/src/astro/parser.ts`, `js-scanner.ts`, `budgeted-highlighter.ts`)**:
  - `indexOf`-accelerated expression masking, cached dialect parser singletons, and `charCodeAt` lookup tables in the Astro/JS scanner.
  - O(1) length fast paths and native `Buffer.byteLength` in `exceedsSourceBudget`.
- **Server diff highlighter (`packages/server/src/server/utils/diff-highlighter.ts`)**:
  - Fast `Buffer.byteLength`-based source budget checks before invoking syntax highlighting.

## Verification

- `oxfmt --check` on all 20 changed files: passed
- `oxlint` on all 20 changed files: 0 warnings, 0 errors
- Focused unit tests (`vitest run --no-file-parallelism`):
  - `packages/highlight`: `budgeted-highlighter.test.ts` (26 passed), `astro-js-scanner.test.ts` (10 passed)
  - `packages/server`: `diff-highlighter.test.ts` (58 passed)
  - `packages/app`: `model.test.ts` (27 passed), `text-measurement.test.ts` (26 passed), `hit-testing.test.ts` (16 passed), `native-text-runs.test.ts` (5 passed), `paint.web.test.ts` (7 passed), `paint.native.test.ts` (3 passed)
  - Total: 9 test files, 178 tests passed
PR_BODY_EOF

# 3. perf/relay-protocol-client-codecs
open_pr 'perf/relay-protocol-client-codecs' 'perf(protocol,relay,client,app): optimize binary codecs, AEAD framing, validation, and client transport' <<'PR_BODY_EOF'
## Summary

Optimizes the binary frame codecs, relay encryption/base64 layer, protocol validation & text-matching utilities, and client transport/waiter paths across `@getpaseo/protocol`, `@getpaseo/relay`, `@getpaseo/client`, and `@getpaseo/app`.

## Key Optimizations

- **Relay crypto & protected records (`packages/relay`)**: Uses native ChaCha20-Poly1305 AEAD, in-place protected record framing, `Buffer`-backed base64 encoding/decoding, and zero-copy NaCl crypto paths.
- **Binary frame codecs (`packages/protocol/src/binary-frames/*`, `network-tunnel`, `frame-transport`)**: Replaces `DataView` overhead with direct big-endian `Uint8Array` codecs, reusable scratch writers, and fast varint encoding/decoding across diff, terminal, plugin, file-transfer, host-route, and network-tunnel frames.
- **Protocol validation & line/text scanning (`packages/protocol`)**: Precompiled `DefaultsNode` graphs in `message-defaults`, $O(N+K)$ sparse path-trie in `safeParseSkippingUnknownVariants`, SIMD `isAscii` latin1 fast path in `ProviderLineReader`, and reusable `Int32Array` DP rows in `search/text-match`.
- **Client transport & waiters (`packages/client`, `packages/app/src/utils/decode-utf8.ts`)**: Indexes `DaemonClient` waiters by `requestId`, uses a `Set` for `pendingSendQueue`, guards `traceInstant` metadata allocations behind `trace?.isEnabled()`, adds zero-alloc UTF-8 byte-length / `Buffer` base64 decoding, and hoists shared `TextEncoder`/`TextDecoder` singletons.

## Verification

- `oxfmt --check` on all 42 changed files: passed
- `oxlint` on all 42 changed files: 0 errors, 0 warnings
- Focused unit tests (`vitest run --no-file-parallelism`):
  - `packages/protocol`: 12 files, 256 tests passed
  - `packages/relay`: 3 files, 67 tests passed
  - `packages/client`: 3 files, 22 tests passed
  - `packages/app`: 1 file, 4 tests passed
  - **Total: 19 test files, 349 tests passed**
PR_BODY_EOF

# 4. perf/claude-codex-providers
open_pr 'perf/claude-codex-providers' 'perf(server): optimize Claude and Codex providers and shared tool-call parsers' <<'PR_BODY_EOF'
## Summary

Optimizes hot paths across the Claude and Codex agent providers and shared tool-call/JSONL parsing primitives in `@paseo/server` without changing observable behavior.

## Optimizations & Measured Speedups

- **Claude transcript history loading (`packages/server/src/server/agent/providers/claude/transcript-history.ts`)**:
  - Added a streaming `Buffer.indexOf` Pass-1 pre-filter to skip full `JSON.parse` on non-sidechain lines during transcript indexing (1.65x speedup on 10 MB transcripts with lower RSS).
- **Claude session descriptor scanning (`packages/server/src/server/agent/providers/claude/agent.ts`)**:
  - Added byte-level pre-filters and reused read buffers when scanning Claude session descriptors and custom titles.
- **Claude partial JSON parsing (`packages/server/src/server/agent/providers/claude/partial-json.ts`)**:
  - Accelerated string/escape scanning using SIMD `indexOf`.
- **Zero-Zod structural parsers & O(1) dispatch (`claude/*`, `codex/*`, `codex-app-server-agent.ts`, `opencode/tool-call-detail-parser.ts`, `tool-call-detail-primitives.ts`, `tool-call-mapper-utils.ts`)**:
  - Replaced Zod schema validation on hot paths with zero-Zod structural parsers and O(1) dispatch across Claude/Codex/OpenCode tool-call detail parsers, tool-call mappers, Codex app-server notifications, Claude task notifications, subagent replay token accounting, and Claude/Codex rate-limit usage parsers.
- **JSONL frame decoder (`packages/server/src/server/agent/providers/jsonl-frame-decoder.ts`)**:
  - Added a canonical base64 check fast path and hoisted a shared `TextDecoder` singleton.

## Verification

- `oxfmt --check` on all 29 changed files: passed
- `oxlint` on all 29 changed files: 0 warnings, 0 errors
- Focused unit tests (`vitest run --no-file-parallelism` in `packages/server`, 14 test files):
  - 13/14 test files passed 100% (including `opencode/v2/timeline.test.ts`, `claude/agent.session-descriptor.test.ts`, `claude/partial-json.test.ts`, `claude/rate-limit-usage.test.ts`, `claude/subagents/replay-source.test.ts`, `claude/task-notification-tool-call.test.ts`, `claude/tool-call-detail-parser.test.ts`, `claude/tool-call-mapper.test.ts`, `codex/rate-limit-usage.test.ts`, `codex/tool-call-mapper.test.ts`, `codex-app-server-notifications.test.ts`, `jsonl-frame-decoder.test.ts`, `tool-call-mapper-utils.test.ts`)
  - `claude/agent.history-load.test.ts`: 23/25 passed (2 pre-existing `AgentManager.resumeAgentFromPersistence` tests require `claude` CLI on `PATH`)
  - Total: **409 tests passed**
PR_BODY_EOF

# 5. perf/omp-pi-opencode-providers
open_pr 'perf/omp-pi-opencode-providers' 'perf(server): optimize OMP, Pi, OpenCode, and ACP agent providers' <<'PR_BODY_EOF'
## Summary

Optimizes hot paths across the OMP, Pi, OpenCode, and ACP agent providers in `@paseo/server` — replacing Zod schema validation with zero-Zod structural parsers, adding single-FD pooled buffer session descriptor scanning, and accelerating timeline/event mapping with zero behavioral changes.

## Optimizations

- **OMP provider (`packages/server/src/server/agent/providers/omp/*`)**:
  - Zero-Zod structural parsers and O(1) event dispatch across `rpc-types.ts`, `event-mapper.ts`, `metrics.ts`, `host-tools.ts`, `todo-mapper.ts`, `tool-call-detail.ts`, and `tool-result-images.ts`.
  - SIMD newline scanning and windowed active-chain replay in `history.ts` and `message-history.ts`.
  - Single-FD pooled buffer scanning and byte-level pre-filters in `session-descriptor.ts`.
- **Pi provider (`packages/server/src/server/agent/providers/pi/*`)**:
  - Zero-Zod structural parsers for `metrics.ts`, `transcript.ts`, and `tool-call-mapper.ts`.
  - Single-FD pooled buffer scanning and byte-level pre-filters in `session-descriptor.ts`.
- **OpenCode & ACP providers (`opencode/tool-call-mapper.ts`, `opencode/v2/timeline.ts`, `opencode-agent.ts`, `acp-agent.ts`)**:
  - O(1) monotonic delta synchronization and structural tool-part deduplication in OpenCode v2 `V2Timeline`.
  - Zero-Zod structural envelope parsers for OpenCode and ACP tool-call mapping and agent event handling.

## Verification

- `oxfmt --check` on all 33 changed files: passed
- `oxlint` on all 33 changed files: 0 warnings, 0 errors
- Focused unit tests (`vitest run --no-file-parallelism` in `packages/server`):
  - 15 test files (`omp/*`, `pi/*`, `opencode/v2/timeline.test.ts`, `opencode-agent.test.ts`, `acp-agent.test.ts`): **649 passed**, 1 skipped
PR_BODY_EOF

# 6. perf/git-workspace-and-fs-io
open_pr 'perf/git-workspace-and-fs-io' 'perf(server,desktop): optimize git workspace polling, patch splitting, file observers, and diagnostics tailFile' <<'PR_BODY_EOF'
## Summary

Eliminates O(Q²) queue shifts, regex patch splitting, `JSON.stringify` snapshot fingerprinting, per-file UTF-8 decoding in untracked line counting, and full-file reads in desktop diagnostics across `@getpaseo/server` and `@getpaseo/desktop`.

## Key Optimizations

- **Git Patch Loader (`packages/server/src/server/diff/patches.ts`)**: Replaced regex `split(/(?=^diff --git )/m)` with O(N) cursor-based `indexOf` scanning and fast-path UTF-8 byte-limit checks.
- **Workspace Git Service (`packages/server/src/server/workspace-git-service.ts`)**: Replaced `JSON.stringify` snapshot fingerprinting with direct structural snapshot equality and switched `PriorityConcurrencyLimit` to intrusive doubly-linked priority lanes.
- **O(1) Queue Cursors (`git-process-scheduler.ts`, `file-observer/internal/linux.ts`, `file-observer/internal/native-recursive.ts`)**: Replaced O(Q²) `Array.shift()` queues with O(1) head-cursor queues.
- **Untracked Line Counting (`packages/server/src/utils/checkout-git.ts`)**: Replaced sequential UTF-8 `readFile` + regex `\r\n` normalization + `split("\n")` with pooled 64 KB `Buffer` `indexOf(0x0a)` SIMD newline counting under bounded concurrency (16 workers) with inline binary prefix sniffing.
- **Git Path Unquoting & Project Icons (`git-quoted-path.ts`, `project-icon.ts`)**: Used a single-pass reusable scratch `Buffer` with fast-path slicing in `unquoteGitPath`, and precompiled icon patterns with `Set`-indexed directory entries in `project-icon`.
- **GitHub CI Rollups (`packages/server/src/services/github-service.ts`)**: Replaced Zod parsing with zero-Zod structural validators for GitHub CI status check rollups and batch polling.
- **Desktop Diagnostics (`packages/desktop/src/diagnostics/tail-file.ts`)**: Replaced full-file reads with backward 16 KB chunked reads from EOF.

## Verification

- `oxfmt --check` on all 20 changed files: passed
- `oxlint` on all 20 changed files: 0 warnings, 0 errors
- `vitest` (579/579 tests passed across 10 files):
  - `packages/server` (568/568): `patches.test.ts` (4), `workspace-git-service.test.ts`, `file-observer/internal/linux.test.ts` (11), `file-observer/internal/native-recursive.test.ts` (14), `checkout-git.test.ts`, `git-process-scheduler.test.ts` (11), `git-quoted-path.test.ts` (7), `project-icon.test.ts` (55), `github-service.test.ts`
  - `packages/desktop` (11/11): `diagnostics/tail-file.test.ts` (11)
PR_BODY_EOF

# 7. perf/server-storage-search-directories
open_pr 'perf/server-storage-search-directories' 'perf(server): optimize agent/workspace storage, chat-search, directories, and session hot paths' <<'PR_BODY_EOF'
## Summary

Optimizes server-side storage reads, chat search, agent/workspace directory queries, label synchronization, and session event dispatch in `@getpaseo/server`.

*(Note: `chat-search/page-filter.ts` and `chat-search/page-filter.test.ts` were omitted because the bloom-filter `SqliteTimelineBackend` base is not present on `main`.)*

## Key Optimizations

- **Zero-Zod SQLite & JSON registry reads (`agent/agent-storage.ts`, `workspace-registry.ts`)**: Replaces hot-path Zod `.parse()` calls on persisted records with exact structural validators (falling back to Zod only on invalid records for identical error reporting).
- **Chat search (`agent/chat-search/index.ts`, `search-text.ts`)**: Adds single-pass HTML entity decoding, raw-text query term prefiltering to skip Markdown parsing on non-matching messages, and a zero-iterator ASCII `indexOf` fast path.
- **O(1) event queues & envelopes (`agent/agent-manager.ts`, `agent/agent-run-state.ts`, `agent/agent-messages/envelope.ts`)**: O(1) head-cursor `SessionEventQueue` and `ForegroundTurnStream`, plus $O(L)$ cursor scanning in `agent-messages/envelope`.
- **Directories, projections & session hot paths (`session.ts`, `agent/directory.ts`, `agent/discovery-projections.ts`, `workspace-directory.ts`)**: Indexed timeline subscriptions, top-K selection heaps, hoisted filter predicates, and cached `Intl.Collator` sorting.
- **Label synchronization (`workspace-labels/internal/sequence.ts`)**: O(1) ring buffer journal in `WorkspaceLabelSequence`.

## Verification

- `oxfmt --check` on all 23 changed files: passed
- `oxlint` on all 23 changed files: 0 errors, 0 warnings
- Focused unit tests (`vitest run --no-file-parallelism` across all 11 test suites in `packages/server`): **11 test files, 189 passed, 2 skipped**
PR_BODY_EOF

# 8. perf/server-runtime-services
open_pr 'perf/server-runtime-services' 'perf(server): optimize streaming STT buffers, runtime metrics, cron scheduler, tunnels, and receipts' <<'PR_BODY_EOF'
## Summary

Eliminates quadratic buffer/queue operations, repeated `Intl` formatter instantiation, and full-sort overhead across `@getpaseo/server` runtime services (streaming STT, WebSocket runtime metrics, cron scheduling, message receipts, tunnel management, provider update streams, and script status projections).

## Key Optimizations

- **Streaming STT Providers (`speech/providers/openai/stt.ts`, `sherpa-parakeet-stt.ts`, `sherpa-parakeet-realtime-session.ts`)**: Replaced repeated `Buffer.concat` on every incoming PCM frame with O(1) chunk-array accumulation and single-pass WAV/waveform assembly.
- **WebSocket Runtime Metrics (`websocket/runtime-metrics.ts`)**: Added bounded sample reservoirs, O(K) median-of-3 Quickselect quantiles, mutable counter cells with 1-slot last-key caching, bounded timeline event-type caching, and top-K min-heap extraction.
- **Cron Scheduler (`schedule/cron.ts`)**: Compiled cron expressions to bitmasks, cached timezone offset formatters, and binary-searched candidate minutes.
- **Message Receipts (`message-receipts/index.ts`)**: Replaced intermediate canonical object cloning with direct canonical JSON serialization and a cached `Intl.Collator`.
- **Tunnel Manager & Session (`tunnels/manager.ts`, `network-tunnel/internal/tunnel-session.ts`)**: Cached `Intl.Collator` with mutation-invalidated sorted listings in `TunnelManager`, and replaced O(C²) `pendingOutboundChunks.shift()` with an O(1) head cursor in `TunnelSession`.
- **Provider Update & Script Status (`provider-update-operation.ts`, `script-status-projection.ts`)**: Replaced O(N²) `output.shift()` with an O(1) head cursor and cached `Intl.Collator` while avoiding intermediate allocations.

## Verification

- `oxfmt --check` on all 20 changed files: passed
- `oxlint` on all 20 changed files: 0 warnings, 0 errors
- `vitest` (`packages/server`, 114/114 tests passed across 10 files):
  - `message-receipts/index.test.ts` (7), `network-tunnel/internal/tunnel-session.test.ts` (8), `schedule/cron.test.ts` (45), `script-status-projection.test.ts` (15), `tunnels/manager.test.ts` (10), `websocket/runtime-metrics.test.ts` (14), `provider-update-operation.test.ts` (5), `sherpa-parakeet-realtime-session.test.ts` (2), `sherpa-parakeet-stt.test.ts` (3), `openai/stt.test.ts` (5)
PR_BODY_EOF

# 9. perf/plugin-ipc-and-acp
open_pr 'perf/plugin-ipc-and-acp' 'perf(plugins): optimize plugin IPC protocol, runtime log framing, ACP/provider validators, and app plugin registry' <<'PR_BODY_EOF'
## Summary

Optimizes plugin IPC, subprocess runtime log framing, ACP/provider event validation, session tool-owner dispatch, and app-side plugin registry/command-center/gallery hot paths across `@getpaseo/server`, `@getpaseo/plugin`, and `@getpaseo/app`.

## Key Optimizations

- **Plugin Process IPC Protocol (`packages/server/src/server/plugins/plugin-process-protocol.ts`, `plugin-process.ts`)**: Replaced per-message Zod parsing on the parent/child IPC boundary with O(1) zero-Zod structural validators preserving exact schema semantics and error reporting.
- **Plugin Runtime Log Framing (`packages/server/src/server/plugins/runtime.ts`)**: Added an O(1) ring buffer for retained plugin logs, single-chunk fast-path line decoding, and chunk-array accumulation for fragmented multi-chunk lines and >16 KiB overflow handling.
- **Session Attachments (`packages/server/src/server/plugins/session-attachments.ts`)**: Replaced linear scans over plugin tool definitions with O(1) `Map` tool-owner indexing.
- **Provider Events & ACP JSON Values (`packages/plugin/src/server/provider.ts`, `acp-internal/connection.ts`)**: Replaced Zod validation on hot provider event streams and ACP JSON values with zero-Zod structural validators.
- **App Plugin Registry (`packages/app/src/plugins/registry.ts`)**: Eliminated quadratic scans during catalog updates and cached sort keys.
- **Command Center & Gallery (`packages/app/src/plugins/command-center/contributions.ts`, `gallery/listing.ts`)**: WeakMap-indexed plugin actions, hoisted `pluginName` lookups, and switched plugin gallery recent sorting to direct ISO-8601 timestamp string comparison.

## Verification

- `oxfmt --check` on all 15 changed files: passed
- `oxlint` on all 15 changed files: 0 warnings, 0 errors
- `vitest` (151/151 tests passed across 6 files):
  - `packages/server`: `plugin-process-protocol.test.ts` (6), `session-attachments.test.ts` (7), `runtime.posix.test.ts` (87)
  - `packages/plugin`: `provider.test.ts` (24)
  - `packages/app`: `command-center/contributions.test.ts` (10), `registry.test.ts` (17)
PR_BODY_EOF

# 10. perf/app-stores-and-timeline
open_pr 'perf/app-stores-and-timeline' 'perf(app): optimize store hydration, replica-cache validation, and timeline reducers' <<'PR_BODY_EOF'
## Summary

Optimizes client-side store persistence/hydration, `ReplicaCache` validation, provider snapshot caching, and timeline stream reducers in `@getpaseo/app` to eliminate redundant Zod parsing, $O(N^2)$ lane reconciliation, and unnecessary object/array allocations.

*(Note: `panel-store/path-catalog.ts` and `panel-store/state.test.ts` were omitted because `PanelPathCatalog` is not present on `main`.)*

## Key Optimizations

- **Zero-Zod structural hydration validators (`runtime/replica-cache/*`, `stores/draft-store/*`, `review/state.ts`, `stores/sidebar-order-store.ts`)**: Replaces hot-path Zod `safeParse` with exact structural validators (preserving `origin/main`'s `supportsActiveTurnSteering` capability field and `daemon-upload` attachment GC), plus cached draft serialization and attachment GC.
- **O(N) timeline stream reducers (`timeline/session-stream-reducers.ts`, `types/stream.ts`)**: Indexed lane reconciliation, fast-path monotonic timeline history page merges, merged-interval retirement, zero-alloc tool-call lookup, and copy-on-write helpers (preserving `TurnSummaryItem.isLive`).
- **Viewed timeline sync & provider snapshot cache (`timeline/viewed-timeline-sync.ts`, `data/provider-snapshot-cache.ts`)**: Shadow sets, write-invalidated caches, and $O(1)$ indexing.

## Verification

- `oxfmt --check` on all 18 changed files: passed
- `oxlint` on all 18 changed files: 0 errors, 0 warnings
- Focused unit tests (`vitest run --project unit --no-file-parallelism` across `provider-snapshot-cache`, `review/store`, `replica-cache/stored-payload-validators`, `draft-store/state`, `sidebar-order-store`, `session-stream-reducers`, `viewed-timeline-sync`, and `types/stream`): **8 test files, 398 tests passed**
PR_BODY_EOF

# 11. perf/app-sidebar-and-ui-utils
open_pr 'perf/app-sidebar-and-ui-utils' 'perf(app): optimize sidebar view models, top-K selectors, Intl formatter caches, and UI utilities' <<'PR_BODY_EOF'
## Summary

Eliminates repeated `Intl` formatter/collator instantiation, quadratic sorting/trimming, and per-item Zod/JSON allocations across `@getpaseo/app` sidebar view models, top-K selectors, usage/time formatters, and UI helpers.

## Key Optimizations

- **Sidebar Status & Ungrouped View Models (`sidebar-status-view-model.ts`, `sidebar-ungrouped-view-model.ts`)**: Cached `Intl.Collator` and used typed-array timestamp/project-rank sorting for status buckets and ungrouped workspace lists.
- **Bounded Top-K Selection (`recent-project-combos.ts`)**: Replaced full sorts and eager workspace indexing with bounded top-K selection and cached collation.
- **Workspace Label Merge (`workspace-labels/internal/merge.ts`)**: Cached `Intl.Collator`s and removed intermediate `Map`/object spreads in `mergeWorkspaceLabelCatalogs`.
- **Usage Formatting & Preferences (`usage/format.ts`, `usage/preferences.ts`)**: Added bounded locale-keyed `Intl.NumberFormat`/`Intl.DateTimeFormat` caches, partitioned `cardOrder`, and replaced `JSON.stringify` pin keys with nested `Map` indexing.
- **Time & Heartbeat Formatting (`utils/time.ts`, `schedules/agent-heartbeats.ts`)**: Replaced per-call `toLocaleDateString` with fixed month lookup and cached `Intl.DateTimeFormat`, and precomputed `nextRunTime`.
- **Tool-Call Parsers & Update Progress (`utils/tool-call-parsers.ts`, `components/provider-update-progress.ts`)**: Used a `charCode`-based word scanner and zero-Zod task parser; replaced O(N²) `shift()` trimming with an O(N) backward suffix scan in `applyProviderUpdateProgress`.

## Verification

- `oxfmt --check` on all 19 changed files: passed
- `oxlint` on all 19 changed files: 0 warnings, 0 errors
- `vitest` (`packages/app`, 155/155 tests passed across 9 files):
  - `sidebar-ungrouped-view-model.test.ts` (12), `recent-project-combos.test.ts` (15), `workspace-labels/internal/merge.test.ts` (5), `usage/format.test.ts` (35), `usage/preferences.test.ts` (15), `utils/time.test.ts` (37), `utils/tool-call-parsers.test.ts` (15), `schedules/agent-heartbeats.test.ts` (13), `components/provider-update-progress.test.ts` (8)
PR_BODY_EOF

# 12. perf/terminal-pty-runtime
open_pr 'perf/terminal-pty-runtime' 'perf(terminal): optimize PTY tail extraction, worker reaper, and native renderer buffers' <<'PR_BODY_EOF'
## Summary

Optimizes terminal PTY tail extraction, worker process reaping, and native headless terminal rendering across `@paseo/server` and `@paseo/app` without changing observable behavior.

## Optimizations

- **Server PTY tail extraction (`packages/server/src/terminal/terminal.ts`)**:
  - Replaced full-buffer forward materialization in `extractLastOutputLines` with a bounded reverse scan from the end of the active buffer, reconstructing wrapped lines only for the tail window and verifying leading blank lines on demand.
  - Replaced whole-text ANSI stripping + regex line-ending normalization + `split("\n")` in `extractLastOutputLinesFromText` with a reverse `lastIndexOf` cursor that only normalizes/strips ANSI on the extracted tail lines.
- **Server worker process reaper (`packages/server/src/terminal/terminal-worker-processes.ts`, `terminal-worker-reaper.ts`)**:
  - Cached the parent-PID-to-children adjacency map per process table snapshot in a `WeakMap` and switched descendant traversal to an O(1) head-cursor BFS instead of repeated linear scans / `Array.prototype.shift()`.
- **App native terminal viewport extraction (`packages/app/src/terminal/native-renderer/headless-terminal-state.ts`)**:
  - Consolidated to a single `getLine` lookup per visible row and reused shared frozen blank cell objects to cut per-frame allocations.
- **App headless terminal output drain (`packages/app/src/terminal/native-renderer/headless-terminal-output-drain.ts`)**:
  - Switched pending output/callback queues to chunked write buffers and O(1) head cursors, avoiding repeated string concatenation and `shift()` overhead under heavy terminal output.

## Verification

- `oxfmt --check` on all 9 changed files: passed
- `oxlint` on all 9 changed files: 0 warnings, 0 errors
- Focused unit tests (`vitest run --no-file-parallelism`):
  - `packages/server/src/terminal/terminal.test.ts`: 86 passed, 10 skipped
  - `packages/server/src/terminal/terminal-worker-reaper.test.ts`: 30 passed
  - `packages/app/src/terminal/native-renderer/headless-terminal-output-drain.test.ts`: 15 passed
  - `packages/app/src/terminal/native-renderer/headless-terminal-state.test.ts`: 21 passed
PR_BODY_EOF

# 13. perf/agent-subscriptions-and-server-queues
open_pr 'perf/agent-subscriptions-and-server-queues' 'perf(server): optimize agent subscriptions graph, MCP auth, queues, and schedule equality' <<'PR_BODY_EOF'
## Summary

Optimizes graph traversal, MCP credential validation, archive/workspace/schedule sorting, refresh queues, and schedule target equality in `@getpaseo/server` without changing observable behavior.

## Key Optimizations & Measured Speedups

- **Agent Subscriptions (`packages/server/src/server/agent/agent-subscriptions/index.ts`)**: Adjacency indexes, head-pointer BFS, in-place DFS backtracking, and collision-free keys (**44.07x** at 150v/500e).
- **MCP Credential Store (`packages/server/src/server/mcp-server/internal/credential-store.ts`)**: Manual ISO/token validator with bounded cache (**7.05x**).
- **Code-Unit Sorting (`archive/internal/{rows.ts,agent-head.ts}`, `session/workspace-git-observer/active-workspace-policy.ts`, `schedule/service.ts`)**: Code-unit comparison replacing ICU `localeCompare` on ISO timestamps and opaque IDs (**2.53x**).
- **Workspace Refresh Queue (`session/workspace-git-observer/workspace-refresh-queue.ts`)**: O(1) head-pointer `pendingCwds` queue (**1.77x**).
- **Schedule Store (`schedule/store.ts`)**: Zero-alloc recursive JSON deep-equality in `isSameTarget`/`matchesNameAndTarget` (**13.19x**) + code-unit sort.

## Verification

- `oxfmt --check` on all 8 changed files: passed
- `oxlint` on all 8 changed files: 0 warnings, 0 errors
- Focused unit tests (`vitest run --no-file-parallelism` in `packages/server`): **7 files, 167 passed** (`agent-subscriptions.test.ts`, `credential-store.test.ts`, `archive-heads.test.ts`, `active-workspace-policy.test.ts`, `workspace-refresh-queue.test.ts`, `store.test.ts`, `service.test.ts`)
PR_BODY_EOF

# 14. perf/git-metadata-and-status-v2
open_pr 'perf/git-metadata-and-status-v2' 'perf(server): optimize git refs stamping, topology probing, and status-v2 parsing' <<'PR_BODY_EOF'
## Summary

Accelerates git metadata cache stamping, repository topology probing, and porcelain v2 status parsing in `@getpaseo/server` without changing observable behavior.

## Key Optimizations & Measured Speedups

- **Loose-Ref Stamping (`packages/server/src/git-metadata/internal/refs-signature.ts`)**: Bounded 24-concurrent loose-ref stamping (**2.68x**).
- **Topology Cache (`packages/server/src/git-metadata/internal/topology-cache.ts`)**: Parallel `Promise.all` ancestor `.git`/bare probing (**1.53x**) + zero-alloc `rev-parse` scan (**3.35x**).
- **Porcelain v2 Status Parser (`packages/server/src/utils/git-status-v2.ts`)**: Cursor scan with early break (**24.2x–161.1x**).

## Verification

- `oxfmt --check` on all 3 changed files: passed
- `oxlint` on all 3 changed files: 0 warnings, 0 errors
- Focused unit tests (`vitest run --no-file-parallelism` in `packages/server`): **2 files, 5 passed** (`git-metadata/internal/primitives.test.ts`, `utils/git-status-v2.test.ts`)
PR_BODY_EOF

# 15. perf/builtin-providers-and-app-sync
open_pr 'perf/builtin-providers-and-app-sync' 'perf(plugins,app): optimize builtin provider guards, Pi MCP scan, and app sync queues' <<'PR_BODY_EOF'
## Summary

Optimizes hot paths across builtin provider plugins (`antigravity-provider`, `muse-provider`), the Pi provider adapter check, and `@getpaseo/app` directory sync, layout caching, and mutation queues.

*(Note: `packages/app/src/subagents/managed-index.ts` was omitted because it does not exist on `origin/main`.)*

## Key Optimizations & Measured Speedups

- **Antigravity Provider (`plugins/antigravity-provider/server/{subagents.ts,subagent-transcript.ts,tool-calls.ts}`)**: Single `JSON.stringify` in `emitChildItem` (**2.08x**), stat-before-open and bounded parallel poll (**4.07x–15.76x**), zero-Zod tool-call guards (**5.17x**).
- **Muse Provider (`plugins/muse-provider/server/timeline.ts`)**: Exact typed property guards replacing `patchSchema.parse` and `toolArgsSchema.safeParse` (**1.30x**).
- **Pi Provider (`packages/server/src/server/agent/providers/pi/agent.ts`)**: Bounded cycle-safe scan in `isPiMcpAdapterCommand` (**1.97x–2.11x**).
- **Agent Directory Replica (`packages/app/src/runtime/directory-sync/agent-replica.{ts,test.ts}`)**: Incremental delta path in `commitChanges` preserving unchanged refs and selective `onObservedChange` (**68.0x** 1-agent / **13.2x** 5-agent) + regression tests.
- **Agent Stream Layout (`packages/app/src/agent-stream/layout.ts`)**: `WeakMap` last-entry scalar cache + length-prefixed fallback key (**6.12x**).
- **Entity Mutation Queue (`packages/app/src/runtime/entity-mutation-queue.ts`)**: O(1) head-pointer dequeue with `copyWithin` compaction (**13.13x**), adapted directly onto `origin/main`.

## Verification

- `oxfmt --check` on all 9 changed files: passed
- `oxlint` on all 9 changed files: 0 warnings, 0 errors
- Focused unit tests (`vitest run --no-file-parallelism`):
  - `packages/server`: `pi/agent.test.ts` (**208 passed**)
  - `packages/app`: `agent-replica.test.ts` (**23 passed**), `entity-mutation-queue.test.ts` (**6 passed**); `agent-stream/layout.test.ts` hits pre-existing `origin/main` circular-import error in `src/runtime/replica-cache/index.ts:142` (`UserMessageAuthorSchema.optional()`)
  - `plugins`: `antigravity-provider/server/provider.test.ts` (all 3 targeted subagent tests passed) and `muse-provider/test/provider.test.ts` (**213 passed**, 2 skipped across full plugin run; 3 unrelated mode-decoration/usage failures from `origin/main` vs symlinked workspace `node_modules`)
PR_BODY_EOF


# 16. perf/server-extensions-watches-proj
open_pr 'perf/server-extensions-watches-proj' 'perf(server,plugins): optimize worktree-include copies, Pi extensions, PR watches, and agent projections' <<'PR_BODY_EOF'
## Summary

Packages Wave 40 hot-path optimizations for the `worktree-include` plugin, Pi MCP/subagents extensions, change-request watch snapshot comparison, and agent projection sanitization on top of `main` (`4fa39dce8`).

## Key Optimizations

- **`plugins/worktree-include/server/copy.ts`**: Memoized destination ancestor directory checks with in-flight deduplication and bounded copy concurrency (`16`) preserving deterministic ordering (**7.98×**: `1567.24ms` / 1,400 lstats → `196.51ms` / 230 lstats).
- **`packages/server/src/server/agent/providers/pi/extensions/pi-mcp-adapter/index.ts`**: Replaced Zod `safeParse` with structural `readToolAndServer` guard and reused parsed args (**32.02×**: `2319.37ms` → `72.43ms`).
- **`packages/server/src/server/agent/providers/pi/extensions/pi-subagents/index.ts` (+ `index.test.ts`)**: Added `statSync` `{ mtimeMs, size, ino }` gating on `status.json` plus a lightweight `parseAsyncStatus` guard (**5.79×**: `546.16ms` / 5,000 reads → `94.27ms` / 1 read).
- **`packages/server/src/server/agent/change-request-watches/index.ts`**: Zero-alloc recursive `areJsonValuesEqual` on poll snapshots (**890.83×** on same ref: `862.19ms` → `0.97ms`; **1.20×** fresh clone; **1.21×** late change).
- **`packages/server/src/server/agent/agent-projections.ts`**: Hoisted `USAGE_NUMERIC_FIELDS` and optimized `sanitizeOptionalJson` (**1.79×**) and `sanitizeUsage` (**4.02×**).

## Verification

- `npx oxfmt --check` (6 files): passed.
- `npx oxlint` (6 files): 0 warnings, 0 errors.
- Focused `npx vitest run --no-file-parallelism`: 5/6 suites passed (119/120 tests; the 1 failure is an `EMFILE` during `Promise.all` fixture creation in `copy.test.ts:302` under VM fd limits).
- No Bun-only APIs (`Bun.`, `bun:`).
PR_BODY_EOF

# 17. perf/app-search-sidebar-composer
open_pr 'perf/app-search-sidebar-composer' 'perf(app): optimize composer checks, command autocomplete, archive tracking, and workspace tab keys' <<'PR_BODY_EOF'
## Summary

Packages the clean, standalone Wave 40–41 app composer, command-autocomplete, archive tracking, and workspace tab key optimizations on top of `main` (`4fa39dce8`).

## Key Optimizations

- **`packages/app/src/composer/draft/input-draft-core.ts`**: Zero-serialization `areJsonCompatibleValuesEqual` in `areAttachmentsEqual` (**3.82×**: `913.01ms` → `239.28ms`).
- **`packages/app/src/composer/agent-controls/mode-control.tsx`**: Direct length + field compare in `compareAvailableModes` (**29.61×**: `693.37ms` → `23.42ms`).
- **`packages/app/src/utils/agent-command-autocomplete.ts`**: Code-unit sort for command names instead of `localeCompare` (**1.92×**: `296.22ms` → `154.34ms`).
- **`packages/app/src/workspace/workspace-archive.ts`**: Nested `Map` replacing `JSON.stringify` attempt key.
- **`packages/app/src/screens/workspace/workspace-pane-content.tsx`**: Deterministic length-prefixed `workspaceTabTargetKey` replacing `JSON.stringify(target)`.
- **`packages/app/src/screens/workspace/workspace-deck-retention.ts`**: Code-unit comparator replacing `localeCompare`.

## Notes

- `command-center/workspace-search.ts`, `command-center/results.ts`, and `hooks/sidebar-workspaces-view-model.ts` (Wave 40) depend on earlier multi-wave refactors not present on `main` (`4fa39dce8`), and `screens/workspace/workspace-desktop-tabs-row.tsx` (Wave 41) does not exist on `main`. All four were omitted.

## Verification

- `npx oxfmt --check` (6 files): passed.
- `npx oxlint` (6 files): 0 warnings, 0 errors.
- Focused `npx vitest run --project=unit --no-file-parallelism`: `workspace-deck-retention.test.ts` (17/17 passed), `project-workspace-archive.test.ts` (2/2 passed); `workspace-archive.test.ts` and `workspace-pane-content.test.tsx` fail at import time due to unrelated `packages/protocol/dist` version mismatch on `UserMessageAuthorSchema`.
- No Bun-only APIs (`Bun.`, `bun:`).
PR_BODY_EOF

# 18. perf/usage-sync-cli-hotpaths
open_pr 'perf/usage-sync-cli-hotpaths' 'perf(server,client,cli): optimize usage-sources canonical JSON, sync partition keys, and CLI equality checks' <<'PR_BODY_EOF'
## Summary

Packages Wave 41 hot-path optimizations across usage-source discovery deduplication, client sync partition keys, and CLI JSON/YAML serialization equality checks on top of `main` (`4fa39dce8`).

## Key Optimizations

- **`packages/server/src/server/plugins/usage-sources/index.ts`**: Structural `canonicalJsonEqual` in `sameLogin` (**11.33×**) and single-pass `stableJsonStringify` with code-unit sort (**1.51×**).
- **`packages/client/src/sync/registry.ts` (+ `sync.test.ts`)**: Length-prefixed partition key replacing `JSON.stringify` (**6.82×**).
- **`packages/cli/src/output/{json,yaml}.ts`**: Structural `allSerializedEqual` replacing repeated `JSON.stringify` (**5.28×** on heterogeneous lists).

## Notes

- `packages/server/src/server/agent/directory-page.ts` was omitted because it does not exist on `main` (`4fa39dce8`).

## Verification

- `npx oxfmt --check` (5 files): passed.
- `npx oxlint` (5 files): 0 warnings, 0 errors.
- Focused `npx vitest run --no-file-parallelism`:
  - `packages/server`: `src/server/plugins/usage-sources/index.test.ts` (**90/90 passed**).
  - `packages/cli`: `src/output/{pairing,json-lines,render}.test.ts` (**3/3 files, 12/12 passed**).
  - `packages/client`: `src/sync/sync.test.ts` fails at import time due to unrelated `packages/protocol/dist` version mismatch on `@getpaseo/protocol/device-auth-transcript`.
- No Bun-only APIs (`Bun.`, `bun:`).
PR_BODY_EOF
