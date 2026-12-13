# Performance workloads

See the [before-and-after performance table](../PERFORMANCE.md) and [detailed results](results.md#detailed-results-by-workload).

Run these from the distribution root after initializing the `paseo/` submodule
and installing, patching, and building its dependencies. The [build guide](../docs/bun.md)
has the setup commands. Run one workload at a time and use the same Bun version,
machine, and sample sizes when comparing two source pins.

For the layout persistence benchmark, set `PASEO_BENCH_LAYOUT_METADATA_ONLY=1`
to update sidebar widths while retaining the workspace layouts.
`PASEO_BENCH_LAYOUT_PERSISTENCE_COMPARE` accepts an absolute path to a
second `workspace-layout-storage.ts` for an A/B comparison. Set
`PASEO_BENCH_LAYOUT_PERSISTENCE_BASELINE` to override the checkout used as
the baseline. The round-trip median includes parsing the produced JSON.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/history.ts
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-tab-focus.ts
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-layout-persistence.ts
PASEO_BENCH_FOCUS_HISTORY=1 bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-tab-focus.ts 10000 100000 1000000
PASEO_BENCH_TAB_LOOKUP=1 bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-tab-focus.ts 1000000
PASEO_BENCH_PANE_DERIVATION=1 bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-tab-focus.ts
bun benchmarks/worktrees.ts
bun benchmarks/worktree-discovery.ts 10000000
bun benchmarks/workspace-pages.ts
bun benchmarks/workspace-pages.ts 10000000 --synthetic
bun benchmarks/workspace-registry.ts 10000000
bun benchmarks/workspace-registry.ts 10000000 --sqlite
bun benchmarks/workspace-registry.ts 1000000 --sqlite --label-rewrite
bun benchmarks/git-tree-changes.ts 1000 10000
bun benchmarks/git-tree-changes.ts 1000 10000 --file-only
bun benchmarks/git-tree-changes.ts 10000 10000 --file-only
bun benchmarks/git-tree-changes.ts 10000 10000 --file-only --parallel=16
bun benchmarks/git-tree-changes.ts 10000 10000 --file-only --attributes
bun benchmarks/git-tree-changes.ts 10000 10000 --file-only --parent
bun benchmarks/git-tree-changes.ts 10000 10000 --file-only --parent --parallel=16
bun benchmarks/git-tree-changes.ts 1000 10000 --file-only --rename
bun benchmarks/git-tree-changes.ts 10000 10000 --file-only --rename
bun benchmarks/git-tree-changes.ts 10000 10000 --file-only --rename --rename-pairs=32
bun benchmarks/git-tree-changes.ts 10000 10000 --file-only --rename --rename-pairs=256 --edited-renames
bun benchmarks/git-tree-changes.ts 10000 10000 --file-only --rename --rename-pairs=256 --edited-renames --parallel=16
bun benchmarks/git-tree-changes.ts 10000 10000 --file-only --rename --rename-pairs=4 --large-renames --parallel=4
bun benchmarks/git-tree-changes.ts 10000 10000 --file-only --rename --rename-pairs=4 --large-renames --parallel=4 --rename-hint
bun benchmarks/git-tree-changes.ts 10000 10000 --file-only --rename --rename-pairs=4 --large-renames --parallel=4 --rename-hint --typescript
bun benchmarks/diff-stream.ts 10000000 --wire
bun benchmarks/sqlite-history.ts
bun benchmarks/sqlite-history.ts 10000000 --paged-search --search-samples=3
bun benchmarks/timeline-search-index.ts /tmp/paseo-search.sqlite
bun benchmarks/prompt-outline.ts
bun benchmarks/history-search.ts
bun benchmarks/text-substring.ts 1000000
bun benchmarks/history-rewind.ts
bun benchmarks/chat-find.ts
bun benchmarks/chat-find.ts 10000000 --previous
bun benchmarks/changes.ts
bun benchmarks/change-discovery.ts 10000000
bun benchmarks/change-discovery.ts 10000000 --stream
bun benchmarks/directory-churn.ts
bun benchmarks/git-metadata.ts
bun benchmarks/git-metadata.ts 10000000
bun benchmarks/git-metadata.ts 10000000 --main
bun benchmarks/git-metadata.ts 10000000 --local-ref
bun benchmarks/subagents.ts
bun benchmarks/subagents.ts 10000000 --activity
bun benchmarks/subagents.ts 100000000 --activity
bun benchmarks/conversations.ts
bun benchmarks/agent-directory.ts 10000000
bun benchmarks/agent-directory.ts 10000000 1
bun benchmarks/agent-directory.ts 100000000 100000000 --scoped
bun benchmarks/agent-directory.ts 10000000 10000000 --workspace-only
bun benchmarks/conversation-pages.ts
bun benchmarks/conversation-pages.ts 10000000 --ordered
bun benchmarks/conversation-pages.ts 10000000 --bounded
bun benchmarks/conversation-pages.ts 10000000 --prefix
bun benchmarks/conversation-pages.ts 1000000 --legacy-cursor
bun benchmarks/conversation-pages.ts 100000000 --cursor --lazy --once
bun benchmarks/conversation-pages.ts 100000000 --cursor --lazy --cooperative --once
bun benchmarks/conversation-pages.ts 100000000 --cursor --lazy --cooperative --ascending --once
bun benchmarks/conversation-pages.ts 100000000 --cursor --lazy --cooperative --tied --once
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/live-groups.ts
```

The lazy conversation fixture generates each row on indexed access and
verifies the exact cursor page independently. It uses numeric timestamps
and works with bounded ranking modes. The cooperative mode runs the same
bounded ranking with scheduled yields and records lateness of a 5 ms timer.
Set `PASEO_BENCH_CONVERSATION_PAGER` to the absolute path of another
`sortable-pager.ts` to compare implementations with the same fixture.
Use `--cursor-offset=4294537798` to start near the newest end of the
permuted timestamp range or `--cursor-offset=429497` near its oldest end.
`--ascending` feeds the lazy fixture in oldest-first order. `--tied`
gives every row the same timestamp and pages through its sortable IDs.

- History hydrates a canonical transcript with prompts, tool calls, and replies.
  It accepts optional turn counts, for example `benchmarks/history.ts 100 1000 5000`.
- Worktrees lists 12, 120, and 480 real Git worktrees through both daemon worktree
  listing paths. It also checks ownership of each checkout against one shared
  registration snapshot. Pass counts to test larger fixtures, such as
  `worktrees.ts 1200`.
- Worktree discovery generates synthetic Git porcelain in chunks and feeds
  the production reader. Pass `--buffered` to assemble the complete output
  first. The benchmark excludes Git execution and checkout filesystem reads.
- Workspace pages requests ten entries from 12, 120, and 480 workspace
  records and counts the script configuration reads needed for each page.
  Pass counts and `--synthetic` to exercise larger in-memory registries without
  creating checkout directories or reading script files. Pass
  `--full-descriptors` to build descriptors for every candidate and compare
  that path with hydrating just the requested page.
- Workspace registry seeds a JSON snapshot, measures startup and one
  persisted title update, then checks the updated snapshot. The ten-million
  case uses several GiB of temporary disk space for both snapshots during
  the replacement.
- SQLite history reads tail and forward catch-up pages with two stored chunks
  per assistant reply. Default sizes also read full transcripts. Larger fixtures
  use a temporary database on disk and keep reads paginated. Reconnect replay
  walks up to 2,000 missed turns in 40-row pages and validates every cursor.
  The outline case measures the indexed SQLite read and serialization of the latest prompt page.
  Pass `--search` to compare loading the full transcript against scanning bounded
  pages for a first page, a miss, a rare final-turn hit, and a deep cursor.
  Use `--search-kind=missing` (or `common`, `rare`, `deep-cursor`, or `near-miss`) to
  time one query case, `--search-samples=N` to control repetitions, and `--paged-search` to
  measure the production scan alone on large fixtures. Pass
  `--search-fixture=/tmp/paseo-search.sqlite` with a single turn count
  to create or reuse the same synthetic database across separate processes.
  The near-miss query puts two words in reverse order so every reply passes
  the substring prefilter and still yields zero matches.
  Use `--paged-search --cached-search` on a fresh fixture copy to measure
  the first scan that learns the SQLite page filters and subsequent warm
  scans. The first pass writes cache pages into the fixture database.
  Add `--search-concurrency=16` to fan out identical paged searches on the
  same daemon database. It verifies every response and reports burst latency,
  CPU use, and the first timer delay. Add `--share-searches` to use the daemon's
  in-flight sharing and verify the burst performs one underlying scan.
  Add `--distinct-searches --search-kind=missing` to give each caller a
  different query and verify that separate searches stay independent.
  Pass `--seed-only` to measure building a new SQLite fixture without searches.
  Pass `--live-append`
  to measure a new turn streamed in 64 separate 2 KiB writes over an existing
  transcript. It checks sequence advancement and the assembled reply.
- Timeline search index builds a separate SQLite trigram index from an existing
  synthetic `--search-fixture` of at least 101 turns. It measures index size,
  build time, and query latency, and validates hits through the existing
  history matcher. Seed a new fixture with `--varied-text` to add unique
  deterministic suffixes to assistant replies and stress index size.
  Pass the same option when reopening that fixture with the scan benchmark.
  Pass a page count as the second argument to test larger index transactions.
  The default commits each page separately.
  Pass `--maintenance` after the page count to use a deletable index and time
  replacing a reply and retiring 90% of the indexed history. It checks that
  replacements roll back and retired entries disappear from search.
  Pass `--page-index` after the page count to try a trigram bitmap per
  source page. It skips pages missing a query trigram and runs the existing
  history matcher on every candidate page. Pass `--page-role-index` to keep
  separate bitmaps for prompts and replies, so terms in different roles do
  not admit the page on their own. The query result also records source pages read.
  Pass `--page-long-index` to test compact per-role Bloom filters that use
  five-character substrings for longer query terms and trigrams for shorter ones.
  The index trial handles the fixture's plain ASCII messages and query terms
  of at least three characters.
- Prompt outline builds and serializes all prompt previews with the daemon
  builder. It reports the response size and whether it fits the wire limit.
- History search tests common, rare, absent, and deep-cursor matches in mixed
  transcripts. The first timer delay reports how long search defers other work
  on the event loop.
- History rewind retires 90% of a mixed prompt and streamed-reply history. It
  validates the retained row count and rejection of late events from retired turns.
  Pass `--full` to time opening and completing a rewind through the daemon
  timeline API when only the latest turn is removed. Pass `--children=3000`
  to give that turn 3,000 spawning calls, 3,000 direct children, a chain 3,000
  scopes deep, and 3,000 unrelated scopes. The workload checks which scopes
  survive and reports opening and completion separately. Pass `--after`
  to model a provider that reports the last retained prompt instead of the
  first removed prompt. Add `--upgrade-indexes` to seed an older disk database
  and time opening it with the current prompt indexes.
- Chat find measures first reveal and counts page requests against a synthetic
  million-hit response. The timing starts after the input debounce. Pass
  `--previous` to measure wrapping from the first hit to the last, with
  three timed samples after warm-up and no network or browser.
  Add `--latency-ms=5` to simulate delay on each host round trip, or
  `--legacy-pages` to simulate a host that only returns 200 results per page.
- Changes lists changes and opens one diff body from repositories with 12, 120,
  and 480 modified files. Pass `--untracked` to use newly created files. Pass
  `--large-patch` to exercise rejecting an oversized selected file after listing.
  Pass counts to test larger fixtures, such as `changes.ts --untracked 5000`.
  Git subprocess counts come from the warm-up, outside the timed samples.
- Change discovery isolates parsing, sorting, and deduplication of synthetic
  tracked and untracked Git output. Pass `--split` for the previous parser
  layout and run each mode in a fresh process to compare peak memory.
  Pass `--stream` to generate and decode one chunk at a time, with fixture
  generation included in that measurement.
- Live groups projects 200 live tool updates over 100, 1,000, or 10,000 retained
  tool groups. Retained history preparation is outside the timed work.
- Directory churn measures watcher bookkeeping for up to 10,000 known directories
  and a batch of 500 deleted paths, without starting a watcher.
- Git metadata routes up to 500 private index changes across synthetic registered
  worktrees. It checks that only the affected worktrees receive a refresh.
  At one million worktrees and above it takes three timed samples after warm-up.
  The fixture bypasses filesystem discovery and watcher setup.
  Pass `--main` to route one shared Git directory index event to the main
  checkout. Registration, first-batch, and repeated-batch timings are reported
  separately.
  Pass `--local-ref` to isolate branch dependency matching when one checkout
  uses the updated ref.
- Subagents lists up to 10,000 children, opens one descriptor by ID, and queues
  timeline updates from up to 1,000 children of the same parent. Pass
  `--activity` to measure reads of 12 running children from a disk-backed
  catalog of the requested size. It seeds descriptors in bulk without
  running the provider or ingesting child transcripts.
- Conversations reopens a disk catalog with 75% archived records, checks the
  active and total counts, and times direct lookup and one workspace read.
  Pass `1000000` or `10000000` for the larger conversation cases. Setup and
  cleanup are outside the timed work and filesystem caches may be warm.
  Pass the conversations-per-workspace count as the second argument to
  concentrate the fixture. The benchmark also times 64 deletions from its
  first workspace with tied latest prompt timestamps.
  Add `--migrate` after both counts to exercise the one-time JSON import.
- Agent catalog uses the SQLite-backed daemon storage and measures a reopen
  in a fresh process, followed by restart recovery. Run
  `bun benchmarks/agent-catalog.ts 10000000` for ten million pre-seeded rows.
  Use `bun benchmarks/agent-catalog.ts 100000000 --mostly-archived` to measure cold
  startup and a workspace read with 32 active conversations. Add
  `--provider-handles` to seed current and previous provider sessions and time
  a cold lookup by previous session ID. Add `--sparse-workspace-request` to
  measure a request for one million workspace IDs with 32 active conversations.
  Add `--execution-lookup` to time a cold lookup for one daemon-owned execution.
- Conversation pages isolates the sort used for the first 200 catalog
  results from unsorted candidates. Pass `--ordered` for the incremental path
  used by large catalog reads without a search query.
- Workspace registry creates a legacy snapshot and measures loading it and
  changing one title. With `--sqlite`, it measures the daemon's migration,
  verifies the update after reopening the database, and times title updates,
  archive, ancestor lookup, and label assignment. The ten-million-record
  fixture needs several gigabytes of temporary disk space and memory.
- Git tree changes creates a real commit with the requested number of
  directories and paths per directory. It lists changes from the empty tree
  and reads one patch through the production comparison code. It reuses tree
  and blob objects and leaves the files in Git instead of checking them out.
  Use `--file-only` to request one patch directly through the commit-file API.
  Use `--attributes` to give every path three Git attributes.
- Diff stream times client assembly with omitted patch bodies. Use `--codec`
  for one encode/decode pair or `--wire` to send bounded manifest frames
  through the transport in-process. The wire fixture exercises message
  admission and client assembly without a network socket or browser.

Each workload validates the result and reports median wall time and benchmark
process CPU time from nine samples after one warm-up. Wall time includes Git
subprocesses. CPU time excludes them. Fixture creation is outside the timed
work. The Git fixtures use temporary directories and the workloads require
neither a running daemon nor a browser.

The default 10,000-turn run includes plain history, reasoning rows, eight tools
per turn, long replies, client-ID-only prompts, page metrics, and reopening a
loaded transcript. To run just one case, pass a turn count and a variant.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/history.ts 10000 --variant=reasoning
```

Run million-turn fixtures individually. The client benchmark hydrates the full
history in memory. The database benchmark measures bounded reads after seeding
in batches.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/history.ts 1000000 --variant=basic
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/history.ts 1000000 --variant=reasoning
bun benchmarks/sqlite-history.ts 1000000
bun benchmarks/prompt-outline.ts 1000000
bun benchmarks/history-rewind.ts 1000000 --samples=1
bun benchmarks/history-rewind.ts 1000000 --full --samples=1
bun benchmarks/history-rewind.ts 1000000 --after --upgrade-indexes --samples=1
bun benchmarks/sqlite-history.ts 1000000 --live-append
```

The million-turn rewind uses a temporary database on disk. Reported peak RSS
includes fixture setup and the warm-up.

Compare the latest-turn rewind with and without child scopes on the same history.

```sh
bun benchmarks/history-rewind.ts 10000 --full --samples=3
bun benchmarks/history-rewind.ts 10000 --children=3000 --samples=3
```

## Sidebar browser interactions

Run the production-mode Chromium profile against an isolated daemon with 100
Git workspaces and eight chats. The test reports renderer task, script, layout,
and style time for pointer entry into workspace rows and chat tabs, menus,
and chat and workspace navigation. Workspace switcher measurements cover
the first open, four reopens, and cancellation without a route change.
Opening also verifies that the five candidate rows are present.
Its automation wall time also includes Playwright and condition polling.

```sh
cd paseo/packages/app
CI=1 E2E_WORKERS=1 E2E_METRO_PRODUCTION=1 \
  PASEO_SIDEBAR_INTERACTION_PERF_E2E=1 \
  PASEO_SIDEBAR_INTERACTION_WORKSPACES=100 \
  PASEO_SIDEBAR_INTERACTION_CPU_PROFILE=1 \
  npm run test:e2e -- --retries=0 e2e/browser/sidebar-interaction-performance.spec.ts
```

Set `PASEO_SIDEBAR_INTERACTION_STATUS_GROUPING=1` to profile the status
grouping. Set `PASEO_SIDEBAR_INTERACTION_CHATS=128` to seed 128 chats in
the active workspace through the isolated daemon. Set `PASEO_SIDEBAR_INTERACTION_CACHED_LAYOUTS=1000` to load saved
layouts for 1,000 additional workspaces. Chrome DevTools can open the CPU
profile from the Playwright output.

With cached layouts enabled, `cachedLayoutRestoreMs` records browser
navigation start to the selected tab's DOM update for three reloads.
Each sample includes page startup and hydration. `restoredChatTabs`
reports how many chat tabs are mounted after those reloads.

Run `bun benchmarks/tab-presentation-batches.ts` to isolate the cost of
copying the tab presentation map during restore. This uses synthetic map
entries and excludes rendering and browser startup.

Set `PASEO_BENCH_PARENT_LINKS=1` when running
`bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-tab-focus.ts`
to measure focus changes with one parent link per child tab. Set
`PASEO_BENCH_PARENT_LINKS_COMPARE` to the absolute path of a second
`workspace-layout-actions.ts` to compare implementations.
Add `PASEO_BENCH_PARENT_LINKS_RESTORE=1` to time layout normalization
instead of focus changes.

Set `PASEO_SIDEBAR_INTERACTION_PROFILE_ACTION=workspace-switch` to capture
one CPU profile per workspace switch. The value can be any action name in
`byAction`. This option replaces whole-run CPU profiling for that run.

Set `PASEO_SIDEBAR_INTERACTION_GC_CHECKPOINTS=1` to record Chromium heap,
DOM node, and document counts immediately before and after forced garbage
collection. The harness writes `interaction-memory-checkpoints.jsonl`.
Use the default collection schedule for timing comparisons. The diagnostic
was added to the fork after the .25 release pin.
[Harness commit](https://github.com/maci0/paseo/commit/70c3b749e)

Set `PASEO_SIDEBAR_INTERACTION_LAYOUT_RELOADS=1` to run the interaction
sweep after a single saved-layout restore with normal garbage collection.
The default is three reloads for repeated-restore stress.

The `explorer-resize-drag` action uses four 12-step pointer drags by default.
Set `PASEO_EXPLORER_RESIZE_STEPS=120` to exercise finer pointer input. After
each drag the scenario verifies that the visible width changed and that
the width in local storage matches. The renderer action sample ends at
pointer release. Set `PASEO_EXPLORER_RESIZE_SPLIT=1` to add a horizontal
and a vertical split before the Explorer drags.

The profile reports `seedWorkspacesMs` separately from browser interaction
timings. Workspace setup uses one connection to the isolated daemon and
creates each Git fixture without retrieving the full project catalog.

| Interaction | Status grouping median / max | Project grouping median / max |
| --- | ---: | ---: |
| Pointer enters workspace row | 3.46 / 4.27 ms | 8.78 / 39.93 ms |
| Open workspace context menu | 18.22 / 38.20 ms | 23.81 / 49.43 ms |
| Switch chat tab | 85.06 / 185.85 ms | 66.26 / 83.82 ms |
| Switch workspace | 101.18 / 183.70 ms | 112.38 / 129.74 ms |

These revision 4 runs sampled 12 pointer moves and four operations per other
interaction. The timings are renderer task time on the test host. They include
background renderer work during each sample and do not measure display latency.

Run `bun benchmarks/diff-highlight.ts 100000` to measure highlighting a
one-line edit in line-dense TypeScript and verify the returned tokens.

## Background agent updates

Run the Chromium profile with one idle chat open and 1,024 background
agents across 32 workspaces on the isolated daemon. During each load
window 64 agents run mock turns. The report records renderer work and
React commits per received update, with an idle window for comparison.

```sh
cd paseo/packages/app
CI=1 E2E_WORKERS=1 E2E_METRO_PRODUCTION=1 \
  PASEO_AGENT_UPDATE_WORKSPACES=32 PASEO_AGENT_UPDATE_AGENTS=32 \
  PASEO_AGENT_UPDATE_RUNNING=64 PASEO_AGENT_UPDATE_WINDOW_MS=10000 \
  npm run test:e2e:agent-update-cost -- --retries=0
```

Set `PASEO_AGENT_UPDATE_OUT` to save the JSON report and
`PASEO_AGENT_UPDATE_CPU_PROFILE` to save the first load window's CPU profile.

Run `bun benchmarks/managed-subagent-index.ts 100000000` to measure a cold
parent-index build and verify 1,000 subsequent unrelated updates reuse the
same index. The fixture generates rows on demand. Set `PASEO_BENCH_FORK` to
the path of a checkout containing the
[parent index change](https://github.com/maci0/paseo/commit/206362754)
when the distribution submodule predates it.

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-agent-activity.ts 100000000`
to alternate the leading agent in one workspace after indexing a generated
directory. It verifies that each update preserves the workspace's status
timestamp and avoids scanning the directory. Until the distribution submodule
includes the [incremental activity change](https://github.com/maci0/paseo/commit/311a42322),
set `PASEO_BENCH_FORK` and the TypeScript config path to a checkout containing it.

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-agent-visibility.ts 1000000`
to measure the first tab-visibility calculation and verify that 1,000 usage
updates reuse it. The fixture generates one local agent and gives the other
agents permuted creation timestamps. If the submodule predates the
[visibility reuse change](https://github.com/maci0/paseo/commit/689b73b0a),
set `PASEO_BENCH_FORK` and use that checkout's TypeScript config.

On a checkout with [on-demand foreign ownership](https://github.com/maci0/paseo/commit/3c23b3f71), add `--lookup-foreign` and
use a count of `100000000` to exercise initial visibility without allocating
a set of foreign agents. The benchmark still walks the generated catalog
once and checks membership by ID for local and foreign agents.

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-tab-reconciliation.ts 1000000`
to measure tab reconciliation with generated input. Add `--canonical`
and use 100 million to verify reconciliation only checks the two open tabs.
If the submodule predates the [membership change](https://github.com/maci0/paseo/commit/b64aa5869),
set `PASEO_BENCH_FORK` and use that checkout's TypeScript config.

## UI action coverage

Enable the shared browser recorder to measure trusted events against production
web bundles. It covers hover and pointer movement, clicks, keyboard and text
input, touch, scrolling, drag and drop, focus, clipboard, and composition in
scenarios that reach those controls. It writes a recording per test, including
failed tests.

```sh
cd paseo/packages/app
npm run test:e2e -- --list --reporter=json > /tmp/paseo-ui-inventory.json
CI=1 E2E_WORKERS=1 E2E_METRO_PRODUCTION=1 \
  PASEO_UI_ACTION_TIMING=1 PASEO_SIDEBAR_INTERACTION_PERF_E2E=1 \
  npm run test:e2e -- --retries=0 --output=/tmp/paseo-ui-actions
cd ../../..
bun benchmarks/ui-actions.ts /tmp/paseo-ui-actions /tmp/paseo-ui-inventory.json \
  > /tmp/paseo-ui-action-summary.json
```

The summary counts missing, failed, empty, and untimed scenarios against the
Playwright inventory. It groups latency samples by spec, event, and target
test ID. Elements without a test ID fall back to role or tag and can share a
bucket. Dispatch time measures from the DOM event timestamp to capture.
Next-frame time measures to the next animation frame callback. Events
without a callback are counted separately. Chromium may invoke that callback
before layout and paint, and it can run before an async action completes.
Measure click-to-result separately for operations such as changing workspaces
or waiting for search results. The inventory describes browser scenarios.
Native surfaces and actions absent from those scenarios require their own
recordings.

Run `TZ=America/New_York bun benchmarks/history-date-sections.ts 100000000`
to compare History date grouping across 100 million classifications.
Set `TZ` to exercise other local calendar boundaries.

Run `PASEO_BENCH_TAB_CREATE=1 bun benchmarks/workspace-tab-focus.ts 100000 1000000`
to benchmark inserting a draft into dense workspace panes.

Run the closed project picker benchmark from `paseo/packages/app` with
`PASEO_BENCH_PROJECT_PICKER=1 ../../node_modules/.bin/vitest run src/screens/new-workspace/project-picker.test.tsx`.
It verifies the selected project and counts options with 100,000 projects.

Run `bun benchmarks/combobox-options.ts 100000000` to check empty-query
option preparation at scale. Run
`bun benchmarks/combobox-options.ts 1000000 --legacy` to reproduce the
former oversized argument call in the local benchmark.

Add `/absolute/path/to/baseline/combobox-options.ts --refine-custom` after
the option count to compare a cached query refinement with custom values
enabled. If the baseline is outside the checkout, point its matcher import
at the current protocol's `text-match.ts`.

Run `bun benchmarks/combobox-search.ts 1000000` to measure search while
refining a query. An optional second argument takes a baseline
`combobox-options.ts` next to the current module for an ordered-results
comparison.

The sidebar interaction profile also reports `globalNewWorkspaceVisibleMs`.
It measures from the native click event timestamp to the first animation-frame
check where the project picker trigger is visible, with one first open and
three repeat opens.

Run `bun benchmarks/worktree-discovery.ts 100000000 --branch=branch-99999999`
to exercise the checkout guard with the match in the last streamed record.
Use `--branch=missing` to exercise a complete scan without a match.

Run `bun benchmarks/worktree-branch-name.ts 100000000` to resolve a
worktree branch name with 100 million packed Git refs. The temporary
fixture uses about 7.7 GB. Run with one million refs and `--baseline` to
also check whether the previous full listing detects the conflict.

The 2,000-host picker check runs with the combobox browser tests from
`paseo/packages/app`.

```sh
../../node_modules/.bin/vitest run src/components/ui/combobox.browser.test.tsx -t 'large host picker'
```

To exercise repeated host latency refresh requests with the initial network
probe held pending, run this from `paseo/packages/app`.

```sh
PASEO_BENCH_LATENCY_REFRESH=100000000 ../../node_modules/.bin/vitest run \
  --disableConsoleIntercept src/runtime/host-runtime.test.ts -t 'shares an on-demand probe'
```

Run `bun benchmarks/directory-suggestions.ts 20000` to search a flat tree
of weak fuzzy file matches followed by an exact match. An optional second
argument points to a baseline copy of `directory-suggestions.ts` beside
the production module. The benchmark verifies identical ordered results.

Run `bun benchmarks/file-panel-resolution.ts 128 1000` for file panel
lookups against 128 candidates. Pass `10000 10000` for 100 million
candidate checks per sample. An optional third argument points to a
baseline copy of `file-panels/resolve.ts`.

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/replica-timeline-tail.ts 100000000`
to persist the recent turn after 100 million logical history items.
An optional baseline path points to a copy of the old replica cache
`index.ts` beside the production module.

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/replica-budget.ts 100000 1000`
to flush 1,000 individual timeline updates against a 100,000-row
replica index. Pass a baseline `index.ts` as the final argument.

Run `bun benchmarks/terminal-coalescer.ts 500000` to exercise the
100-million-byte timed coalescing fixture. Pass an optional path to an
older `terminal-output-coalescer.ts` to compare scheduled delays.
Pass `50000000` to exercise 100 million emitted frames.

Run `node --experimental-strip-types benchmarks/terminal-worker-frames.ts 1000000 100`
to decode 100 million payload bytes in 16 KiB socket fragments. Pass
`100000000 1` for one 100-million-byte payload. An optional final
argument points to a baseline `terminal-worker-frames.ts`.

To recover an interrupted sweep, pass `--test-list` after the inventory
argument. It emits only unrecorded or interrupted scenarios in Playwright
test-list format.

```sh
bun benchmarks/ui-actions.ts /tmp/paseo-ui-actions /tmp/paseo-ui-inventory.json --test-list \
  > /tmp/paseo-ui-resume-list.txt
cd paseo/packages/app
npm run test:e2e -- --list --test-list /tmp/paseo-ui-resume-list.txt
```

Use the same test list with a fresh output directory when running the
remainder. Keep the partial run's output for comparison.
Set `E2E_METRO_WORKERS=2` when running a batch under a hard memory
cap. It limits bundler workers independently of `E2E_WORKERS`.

Pass `--limit=8` with `--test-list` to resume eight scenarios at a time.
Add `--include=/path/to/batch-output` once for each completed batch when
generating the next list or a combined coverage report. Each scenario
contributes a single recording. A passing run with frame samples takes
precedence over a failed or untimed attempt. The last directory wins
when the recordings have equal coverage quality. Use runs from the same
source revision when comparing latency. Rerun older recordings from
scenarios that install Playwright's clock. The recorder now uses the
browser clock. When the simulated clock was installed before the
recorder starts, it retains event counts without latency samples.

Run `agent-stream-smoothness.spec.ts` in development mode with
`PASEO_AGENT_STREAM_PERF_E2E=1` when collecting its React commit metrics.
The regular production web bundle does not provide the React Profiler
callbacks those assertions require.

Run `bun benchmarks/command-center-workspace-search.ts 100000` to rank a
workspace whose title matches the query and whose agent catalog is large.
An optional second argument points to a baseline copy of `workspace-search.ts`
beside the production module.

Pass a baseline module path followed by `--search-agents` to benchmark a
query completed by the final agent's title. When comparing with revision
48 or earlier, copy its `results.ts` beside the baseline and update the
baseline's `./results` import to point to that copy.

Use `--refine-agents` in place of `--search-agents` to prime a shorter
query and time appending the final digit. For revision 49, only the
workspace-search baseline copy is required.

Use `--weak-workspace-match` to put an inside-word workspace token before
a token required in the agent title. For this comparison, keep the
baseline `workspace-search.ts` and `results.ts` from the same revision
beside each other.

For a shared matcher comparison, also copy the baseline protocol
`text-match.ts` alongside those modules and point their matcher imports
at that copy. Build the current protocol package before timing, since
the current ranker imports its compiled matcher.

The substring workload includes repeated whole-word hits, a late
whole-word hit, inside-word hits, and misses. To compare 100 million
evaluations per version, run
`bun benchmarks/text-substring.ts 100000000 /path/to/baseline/text-match.ts 1`.
The last argument selects the number of timed samples.

The field-scoring workload covers exact hits in early and late fields, mixed
match tiers, and misses across four fields. Compare full scores and a streamed
100-million-row checksum with
`bun benchmarks/text-field-scoring.ts 100000000 /path/to/baseline/text-match.ts`.

Run `bun benchmarks/command-center-recent-workspaces.ts 1000000` to
compare the old full sort with bounded selection. Add `--stream` at
100 million rows to generate the fixture lazily and verify the same
top three as the reference sort on the repeating fixture pattern.

Run `bun benchmarks/search-highlights.ts 100000` to measure repeated match
highlighting for History search. An optional second argument points to a
baseline copy of `highlighted-text-segments.ts` beside the production file.

For an end-to-end scorer comparison, point the baseline module at the old
protocol matcher. Use `--mixed` for exact, overlapping and disjoint spans and
misses. At 100 million fields, add `--single-sample` for a warmed pair of runs.

Run `bun benchmarks/agent-history-matching.ts 100000` to compare History
metadata matching with query preparation per row and per request.

Use `--clustered` for groups of eight records sharing a title and placement,
or `--unique-titles` for distinct titles in one placement. To compare against
a baseline, pass `--baseline=/absolute/path/to/baseline/agent-history-search.ts`
and point that copy's matcher import at the same compiled protocol module.
Use `--single-sample` for a paired large run.

Run `bun benchmarks/history-search-batches.ts 100000000 /absolute/path/to/baseline/directory-page.ts`
to measure search collection with state retained between batches. Rewrite
the baseline module's relative imports to point at the current server
modules. Optional arguments after the baseline select batch size and the
number of recurring placements, respectively.

Run `bun benchmarks/agent-structural-filter.ts 100000000 /absolute/path/to/baseline/agent-updates-service.ts`
to compare status, project, and label filter decisions. Point the baseline
copy's runtime import at the current agent projections module.

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/project-equivalence.ts 100000`
to time selection among equivalent projects. Pass the prior
`host-project-model.ts` as the second argument to compare the selected
project by identity and report before-and-after timings.

Add `--exact` after the baseline path to benchmark a missing host
placement followed by a view match at the end of the catalog.

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/new-workspace-host.ts 1000000`
to select the initial host with an empty online host ahead of a populated
one. A baseline copy of `new-workspace-initial-context.ts` can be passed
as the second argument. For revisions that import from
`@/projects/host-projects`, point the copied module at
`@/projects/host-project-model` to run the same pure helpers in Bun.

Pass `--remembered` after the baseline path to measure the case where the
previous project already has an eligible online host.

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/diff-model-retention.ts 10000000`
to check model reuse for a file with ten million row slots. To compare
against an earlier model, copy its `model.ts` alongside the current
module and pass its absolute path as the second argument.

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/import-directory-labels.ts 100000`
to measure preparing folder labels for 200 Import Session rows. Pass an
absolute path to the previous `import-session-sheet-view-model.ts` as
the second argument to compare label results and timings.

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/import-session-aggregation.ts 1000`
to benchmark deduplication and ordering across four synthetic provider
pages. Pass the previous view-model module as the second argument to
compare the exact entry order and timings.

Run `bun benchmarks/agent-catalog.ts 1000000 --mostly-archived --provider-handles --import-list`
for a cold Import Session listing backed by SQLite. A provider stub
isolates catalog work. Add `--import-baseline=/absolute/path/to/module.ts`
to run a previous implementation. Put that module beside
`import-sessions.ts` so its relative imports resolve.

Add `--mixed-import-providers` to the import-list workload to put most
active records on another provider. It includes a switched session
whose previous handle belongs to the requested provider.

Run `bun benchmarks/project-suggestion-roots.ts 500` to resolve 500
session directories into a shared repository root. Pass an absolute
path to a baseline copy of `project-suggestions.ts` as the second
argument. Keep that copy alongside its original module so relative
imports resolve. The fixture uses real directory checks and a stub
checkout reader.

### Workspace service summaries

From the distribution root, extract the pre-change selector and run both
versions on 100 million generated service visits per sample.

```sh
baseline=$(mktemp -d)/service-summary.ts
git -C paseo show 400976b4e:packages/app/src/components/sidebar/workspace-meta-row/service-summary.ts > "$baseline"
bun benchmarks/workspace-service-summary.ts "$baseline" 10000 10000 5
```

### Sidebar label definition lookup

Run `bun benchmarks/workspace-label-definitions.ts 10000 10000 5` to
compare rebuilding a host's catalog map on each workspace row with reusing
one index. The first arguments set the label and row counts. The first
indexed lookup is timed separately from the warm samples.

### Pending workspace label picker mutations

Pass the old workflow model from a checkout with its dependencies installed.
Run this command from the distribution root to compare 1,000 pending and
settled toggles over 50,000 generated labels.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-label-picker-pending.ts \
  /absolute/path/to/baseline/packages/app/src/workspace-labels/internal/workflow-model.ts 50000 1000
```

### Workspace label cursor catch-up

Run both versions of the production label sequence over 1,000 catch-ups
against 100,000 generated labels. The harness models the catalog store's
snapshot copy and checks that each response contains the expected delta.

```sh
baseline=$(mktemp -d)/sequence.ts
git -C paseo show c6cf7bf81216667dd18305e8fb352956151fbbf5:packages/server/src/server/workspace-labels/internal/sequence.ts > "$baseline"
bun benchmarks/workspace-label-catchup.ts "$baseline" 100000 1000
```

### Unchanged workspace label assignments

Run this from the distribution root with the old labelling service and its
dependencies available. The harness creates a temporary registry. It times
10,000 no-op assignments against a catalog of 10,000 labels.

```sh
bun benchmarks/workspace-label-assignment-noop.ts \
  /absolute/path/to/baseline/packages/server/src/server/workspace-labels/index.ts 10000 10000
```

Pass `toggle` after an even request count to benchmark changes to an
existing label with real workspace and transaction writes. Compare against
the fork source at `54b96479a` for the catalog-write change.

```sh
bun benchmarks/workspace-label-assignment-noop.ts \
  /absolute/path/to/baseline/packages/server/src/server/workspace-labels/index.ts 10000 100 toggle
```

For the compact-journal comparison, use fork source `2f4953c2c` as the
baseline and run the toggle workload with either 10,000 or 100,000 labels.
The output includes the serialized size of the final committed marker.

### Unchanged client label catalog catch-up

Run `bun benchmarks/workspace-label-replica-catchup.ts /absolute/path/to/baseline/host-replica.ts`
with the pre-change replica from a checkout with dependencies. The default
fixture applies 500 empty responses to a 100,000-label catalog per sample.
Pass the label, response and sample counts to change the workload.

### Cold SQLite workspace lookups

Use separate invocations to compare the old eager hydration with indexed
lookups. This seeds real database rows into a temporary on-disk database.
The 10-million-row fixture uses about 5.77 GB before temporary SQLite
files. The script removes its own fixture on completion.

```sh
bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --hydrate
bun benchmarks/workspace-registry-cold-lookups.ts 1000000
bun benchmarks/workspace-registry-cold-lookups.ts 10000000
```

Add `--active` to list and update workspaces in a registry with one active
record per 100,000 rows. The active fixture seeds the pre-index schema and
reports the one-time index migration separately. With the current registry,
`--hydrate` explicitly loads and lists the full registry before the timed
operation completes.

```sh
bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --active --hydrate
bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --active
bun benchmarks/workspace-registry-cold-lookups.ts 10000000 --active
```

Use `--project` to compare full materialization with indexed selection while selecting one
project from an all-active registry, with ten selected workspaces per
million rows. With `--project`, `--hydrate` selects the list-and-filter
baseline. Use `--warm` to load the registry before either timed read.

```sh
bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --project --hydrate
bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --project
```

Use `--batch` to compare individual and batched reads of the same 10,000
workspace IDs. The fixture tests both orders and verifies request order
in each result. Add `--warm` to hydrate the registry before timing.

```sh
bun benchmarks/workspace-registry-cold-lookups.ts 10000000 --batch
bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --batch --warm
```

To isolate project lookup during a targeted workspace descriptor refresh,
compare a full file-backed project list with a point read.

```sh
bun benchmarks/workspace-project-lookups.ts 100000
```

Use `--project-page` to run the directory pager over the same active
SQLite project fixture. Add `--hydrate` to exercise the full-list fallback.

```sh
bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --project-page --hydrate
bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --project-page
```

Add `--single-project` to place every active row in the selected project
and measure paging when the project filter is broad.

```sh
bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --project-page --single-project
bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --project-page --single-project --second-page
bun benchmarks/workspace-rank-latency.ts 10000000
```

### Recent directory sync cursor reads

Read one changed entity from a million-entry versioned collection. Pass
a path to the previous `versioned-collection.ts` to compare implementations.

```sh
bun benchmarks/directory-sync-cursor.ts 1000000
```

### Content-equal workspace store updates

Time a content-equal descriptor merge in the production app store.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-store-merge.ts 1000000
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-store-merge.ts 1000000 --snapshot
```

### Plugin gallery category indexing and installed search

Benchmark `filterDirectory` category buckets, `categoryLabel` maps,
`filterInstalledPlugins`, and `installedPluginsById` at 10,000 and 100,000
entries with equivalence assertions.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/plugin-gallery-installed-and-category.ts
```

### Keybinding registry dispatch, conflicts, and display keys

Benchmark `dispatchKeyDown`, `getConflicts`, `findConflictsForBinding`,
`checkCapture`, and `getDisplayKeys` across 2,000–5,000 bindings with
equivalence assertions.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/keybinding-registry-dispatch.ts
```

### Sequence-ordered versioned collection sync

Benchmark `VersionedCollection` `replaceAll`, `readAfter` (>8,192 sequences
behind), `readSnapshot`, and mixed operations at 100,000 and 1,000,000 items.

```sh
bun benchmarks/versioned-collection-sync.ts
```

### Draft store persistence and attachment GC

Benchmark draft persistence validation/serialization, referenced attachment
collection, no-op finalized pruning, and session stream image scanning at
10,000–100,000 drafts and 100,100 stream items.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/draft-store-persistence.ts
```

### Terminal local link parsing

Benchmark `detectTerminalLocalLinks()` on long compiler/mixed lines (1,000–10,000
matches) and 100,000–1,000,000 plain lines with exact equivalence assertions.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/terminal-local-link-parsing.ts
```

### WebSocket runtime metrics

Benchmark `WebSocketRuntimeMetricsWindow` and `getTopCounts()` at 1M–5M
baseline-vs-optimized ops, 100M–1B optimized ops with RSS tracking, and
100k–250k high-cardinality top-K snapshots.

```sh
bun benchmarks/ws-runtime-metrics.ts
```

### Chat Find DOM range resolution

Benchmark `findRenderedMatches()` on dense syntax-highlighted code blocks
(5,000–50,000 text nodes and 5,000–50,000 single- and multi-node matches)
with exact `(startContainer, startOffset, endContainer, endOffset)` equivalence.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/chat-find-dom-ranges.ts
```

### Session store overlay projection and server-info equality

Benchmark `projectAgentMapWithOverlays()` across 100,000–500,000 agents with
active overlays and `isSessionServerInfoUnchanged()` across 100,000 checks.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/session-store-overlay-and-server-info.ts
```

### Diff document workspace cache and review geometry keys

Benchmark `reviewGeometryKey()` and `workspaceCache.buildModel()` cache hits
across 10,000–100,000 frames with 1,000–10,000 PR review comments.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/diff-document-cache-keys.ts
```

### Protocol related-plugin selection and author count

Benchmark `selectRelatedPlugins()` and `pluginAuthorCount()` across 100,000
and 1,000,000 plugin listings with exact equivalence assertions.

```sh
bun benchmarks/protocol-related-plugins.ts
```

### Streaming Markdown splitter

Benchmark `createStreamingMarkdownSplitter()` streaming 100 KB–1 MB Markdown
replies in 32-char and 64-char chunks with frame-by-frame equivalence checks.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/streaming-markdown-splitter.ts
```

### Client daemon runtime metrics

Benchmark `DaemonClientRuntimeMetrics`, `getTopCounts()`, and
`getTopHandlerTimings()` across 100k–1M distinct keys and 10M–100M messages.

```sh
bun benchmarks/client-daemon-runtime-metrics.ts
```

### Timeline history page merge

Benchmark `mergeTimelineHistoryPage()` prepending 50 × 200-item pages (both
non-overlapping and interleaved) into 10,000 and 100,000 tail items.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/timeline-history-page-merge.ts
```

### Server timeline projection

Benchmark `selectProjectedEntriesAfter()` and `TimelineProjection`
`sourceRanges` construction across 100,000 and 1,000,000 ordered and
interleaved entries (`limit=40` and `limit=0`).

```sh
bun benchmarks/server-timeline-projection.ts
```

### Server plugin hook dispatch

Benchmark `PluginRuntime` `emit()`, `wait()`, `before()`, `hasWorktreeManager()`,
and `createWorktree()` across 1,000–10,000 plugins and up to 1,000,000 calls.

```sh
bun benchmarks/server-plugin-hook-dispatch.ts
```

### Server agent list selection

Benchmark `selectAgentListItems()` across 100,000 and 1,000,000 agents
(mixed unfiltered, `cwd`+`status`+`sinceHours` filtered, and worst-case uniform
idle) with exact equivalence checks.

```sh
bun benchmarks/server-agent-list-selection.ts
```

### Server Git diff inputs

Benchmark `quotePath()`, `readInterpretation()` attribute fingerprinting, and
end-to-end interpretation + `identityFor()` across 100,000–1,000,000 paths and
100,000–250,000 attributes.

```sh
bun benchmarks/server-diff-inputs.ts
```

### Client legacy subscription dispatch

Benchmark `LegacySubscriptions` `owns()`, `receive()`, and `release()` across
1,000–10,000 interests and up to 1,000,000 messages with exact equivalence
checks.

```sh
bun benchmarks/client-legacy-dispatch.ts
```

### Client legacy workspace projections

Benchmark `LegacyWorkspaces.update()` and paginated `read()` across 10,000 and
100,000 agents with exact `assert.deepEqual` equivalence checks.

```sh
bun benchmarks/client-legacy-workspaces.ts
```

### Markdown source render

Benchmark `prepareMarkdownSource().render()` and `applyMarkdownEdits()` on
200 KB, 500 KB, and 1 MB Markdown documents with exact byte-for-byte checks.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/markdown-source-render.ts
```

### Provider model search

Benchmark `rankModels()` on 10,000 and 100,000 models across cold, incremental
typing, and repeated mixed queries with `assert.deepEqual` checks.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/provider-model-search.ts
```

### Composer slash-command autocomplete

Benchmark `filterAndRankCommandAutocompleteEntries()` across 10k–100k commands
and `findActiveSlashCommand()` on 100 KB–1 MB prompts.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/composer-slash-command-autocomplete.ts
```

### Markdown HTML normalization

Benchmark `mergeRanges()` across 10k–100k ranges and `normalizeMarkdownHtml()`
on large HTML-dense, table, and code-only Markdown documents.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/markdown-html-normalize.ts
```

### Protocol text match

Benchmark `compareMatchClasses()`, `textFieldsMatchClass()`,
`prepareTextFieldsMatchClass()`, and `prepareTextFieldsScorer()` across 50M
comparisons and 1M multi-token/subsequence match calls.

```sh
bun benchmarks/protocol-text-match.ts
```

### Model browser search

Benchmark `filterAndRankModelRows()` and `filterAndRankProfileRows()` across
10,000 and 100,000 models and profiles for cold, incremental typing, and
repeated mixed queries.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/model-browser-search.ts
```

### Provider catalog search

Benchmark `rankProviderCatalog()` across 10,000 and 100,000 catalog entries for
empty-query alphabetical sorting and multi-token search queries.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/provider-catalog-search.ts
```

### Sidebar label filter

Benchmark `filterWorkspacesByLabels()` across 100,000 and 1,000,000 workspaces
with 1 label, `Unlabelled` only, and 10 selected labels.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/sidebar-label-filter.ts
```

### Server checkout status deduplication

Benchmark `CheckoutSession.emitStatusUpdate` deduplication across 100,000–250,000
status updates with identical snapshot references, structurally equal clones,
and periodic mutations.

```sh
bun benchmarks/server-checkout-status-dedup.ts
```

### Sidebar pinned groups

Benchmark `splitPinnedSidebarGroups()` and `collectSidebarPinServerIds()` across
10,000 and 100,000 workspaces with 10 to 10,000 pinned entries.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/sidebar-pinned-groups.ts
```

### Sidebar status groups

Benchmark `buildStatusGroups()` across 10,000, 50,000, and 100,000 workspaces
covering distinct timestamps, mixed timestamps, heavy ties, and all-null
tiebreakers.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/sidebar-status-groups.ts
```

### Multi-host aggregated agents

Benchmark `aggregateAgents()` across 10,000, 40,000, and 100,000 agents over 4
hosts for cold loads and steady single-agent update ticks.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/aggregated-agents.ts
```

### Sidebar selection reconcile

Benchmark `reconcileWorkspaceSelection()` and `keepAvailableKeys()` across
1,000 to 1,000,000 workspace keys for inactive, retained, and partially removed
selections.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/sidebar-selection-reconcile.ts
```

### Server git command runtime metrics

Benchmark `GitCommandRuntimeMetrics` across 1M–5M full lifecycle ops, 100M–1B
reservoir ops, 150k pending commands, and 100k–250k `topCounts` keys.

```sh
bun benchmarks/server-git-command-metrics.ts
```

### Server git branch suggestions

Benchmark `sortBranchSuggestions` / `selectBranchSuggestionNames` across
10,000–100,000 branches and refs in default and exact modes.

```sh
bun benchmarks/server-git-branch-suggestions.ts
```

### Client DiffStream sameFile

Benchmark `sameFile()` hunk equality across 1,000–10,000 refreshes of tokenized
and plain multi-hunk diff files.

```sh
bun benchmarks/client-diff-stream-same-file.ts
```

### Client sync collection reducer

Benchmark `createCollectionReducer` across 10,000 and 100,000 sorted items for
snapshots, stale/no-op replays, meta-only deltas, and single/multi-item live
updates.

```sh
bun benchmarks/client-collection-reducer.ts
```

### Indexed file panel resolution

Benchmark `resolveFilePanel()` across 25, 128, and 10,000 candidates × 10,000
lookups.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/file-panel-resolution-indexed.ts
```

### Agent history page merge

Benchmark `mergeAgentHistoryPages()` across 10,000–100,000 rows over 4–100
non-overlapping and interleaved pages.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/agent-history-page-merge.ts
```

### Command Center group workspace agents

Benchmark `groupWorkspaceAgents()` across 100,000–1,000,000 agents and
10,000–100,000 workspaces.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/command-center-group-agents.ts
```

### Agent grouping

Benchmark `groupAgents()` across 10,000–100,000 agents and 100–1,000 projects
(mixed, recent-heavy, inactive-heavy, tied, and `getRemoteUrl` workloads).

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/agent-grouping.ts
```

### Workspace structure build

Benchmark `buildWorkspaceStructureProjects()` across 10,000–100,000 workspaces
and 1,000–10,000 projects across `lastPrompt`, `created`, and default sorts.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-structure-build.ts
```

### Server import sessions top-K

Benchmark `selectTopImportableSessions()` across 100,000–1,000,000 provider
sessions (`limit=20`, unfiltered, filtered, and heavy timestamp ties).

```sh
bun benchmarks/server-import-sessions.ts
```

### Server AgentManager importable sessions merge

Benchmark `mergeTopImportableProviderSessions()` across 100,000–1,000,000
sessions over 4–8 providers (`limit=20`, sorted, unsorted, and heavy ties).

```sh
bun benchmarks/server-manager-importable-sessions.ts
```

### Server Claude session candidate selection

Benchmark `selectRecentClaudeSessionCandidates()` across 100,000–1,000,000
transcript candidates (`limit=20` and `limit=50`).

```sh
bun benchmarks/server-claude-session-candidates.ts
```

### Project list & host sort

Benchmark `compareHosts`, `sortProjects`, and `buildProjects` across
10,000–100,000 hosts and projects.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/project-list-sort.ts
```

### Sidebar workspace placement

Benchmark `buildSidebarWorkspacePlacementModel` and
`createSidebarWorkspacePlacementSelector` across 1k–10k projects / 10k–100k
workspaces (1–8 hosts).

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/sidebar-workspace-placement.ts
```

### Working directory suggestions

Benchmark `collectAgentWorkingDirectorySuggestions` across 100,000–1,000,000
agent sources and 1k–10k unique directories.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/working-directory-suggestions.ts
```

### Protocol tool-call detail sections

Benchmark `buildPaseoToolDetailSections` and `orderedEntries` across
100,000–1,000,000 tool-call payloads.

```sh
bun benchmarks/protocol-tool-detail-sections.ts
```

### Server Claude subagent replay

Benchmark `observeReplaySubagents()` across 1,000–10,000 subagents (wide
fanout, deep chains, mixed trees, and ambient sidecars).

```sh
bun benchmarks/server-claude-subagent-replay.ts
```

### Server Pi session ranking

Benchmark `selectTopRankedSessionFiles()` across 100,000–1,000,000 Pi session
files (`limit=20`, `limit=500`, and unbounded).

```sh
bun benchmarks/server-pi-session-ranking.ts
```

### Server OpenCode session selection

Benchmark `selectTopOpenCodeSessions()` across 100,000–1,000,000 OpenCode
sessions (`limit=20` and `limit=50`).

```sh
bun benchmarks/server-opencode-sessions.ts
```

### Server OMP session ranking

Benchmark `selectTopRankedOmpSessionFiles()` across 100,000–1,000,000 OMP
session files (`limit=20`, `limit=500`, and unbounded).

```sh
bun benchmarks/server-omp-session-ranking.ts
```

### Server git diff comparison

Benchmark `sortComparisonFiles()` and `partitionWorktreeInputs()` across
50,000–250,000 changed files.

```sh
bun benchmarks/server-diff-git-comparison.ts
```

### Web replica cache row-store

Benchmark `groupAndSortRowSizes()` and `sortReplicaRows()` across
10,000–100,000 replica rows and 8–1,000 hosts.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/replica-cache-row-store.ts
```

### Command Center results

Benchmark `buildContributionSections()` and `projectCommandCenterRows()` across
10,000–100,000 contributions with multi-token queries.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/command-center-results.ts
```

### EntityMutationQueue publish & reconcile

Benchmark `EntityMutationQueue` `publish()` (1/2/5 slots) and `reconcile()`
across 1k–10k active entities and 100k–1M checks.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/entity-mutation-queue.ts
```

### Model browser panes search

Benchmark `rankSearchMatches()` and `projectModelPicker()` across 10,000 and
100,000 model candidates for cold, incremental typing, and repeated mixed
queries.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/model-browser-panes-search.ts
```

### Server usage-sources report sorting

Benchmark `compareTargetReports()` across 10,000–100,000 usage reports with tied
ranks/timestamps (cold and warm `WeakMap` passes).

```sh
bun benchmarks/server-usage-sources-sort.ts
```

### Server SortablePager collation

Benchmark `SortablePager` (`take`, `ordered`, and `sorted`) across
100,000–1,000,000 tied-timestamp, UUID, and string-sorted rows.

```sh
bun benchmarks/server-sortable-pager-collation.ts
```

### Server task execution order

Benchmark `computeExecutionOrder()` across 1,000–20,000 tasks (wide fanouts,
nested epic scopes, layered DAGs, and chains with trailing cycles).

```sh
bun benchmarks/server-task-execution-order.ts
```

### Server file-explorer service

Benchmark `resolveDirectoryOrder()`, `sortDirectoryEntries()`, `DirectoryPage`,
and `listDirectoryEntries()` across 5,000 real files and 10,000–100,000
synthetic entries.

```sh
bun benchmarks/server-file-explorer-service.ts
```

### Server diff HighlightSources lookup

Benchmark `HighlightSources.findIndex()` across 100,000–1,000,000 comparison
files for sequential streaming, steady-state random, and cold random lookups.

```sh
bun benchmarks/server-diff-highlight-sources.ts
```

### Server directory-suggestions sorting

Benchmark `sortRawChildEntries()`, `compareRank()`, and `compareBrowseRank()`
across 50,000–500,000 simple-ASCII and mixed-Unicode entries.

```sh
bun benchmarks/server-directory-suggestions-sort.ts
```

### App file-panel settings rows

Benchmark `buildFilePanelSettingsRows()` across 1,000–10,000 candidates and
500–50,000 selector keys.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-file-panel-settings-rows.ts
```

### App file-explorer tree

Benchmark `indexExplorerTree()` and `indexOfPath()` across 10,000–250,000
unsorted, already-sorted, and mixed Unicode + ASCII nodes.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-file-explorer-tree.ts
```

### App provider snapshot cache

Benchmark `reconcileCache` and `writeRecord` across 1,000–10,000 cached provider
snapshot records with equivalence assertions on storage state, index JSON, and
`multiRemove` batches.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-provider-snapshot-cache.ts
```

### Protocol binary diff frames

Benchmark `encodeDiffFrame` and `encodeDiffFrameChunks` across 10,000 highlighted
lines (pure ASCII and mixed UTF-8) and 20,000-entry manifests (including
budget-split chunks) with byte-for-byte equivalence checks.

```sh
bun benchmarks/protocol-diff-frames.ts
```

### App viewed timeline sync

Benchmark `createViewedTimelineSync` across 200–1,000 opened agents and 20–200
visible agents with equivalence assertions on port calls, statuses, visibility,
and listener notifications.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-viewed-timeline-sync.ts
```

### Server AgentDirectory queries

Benchmark `AgentDirectory.queryAgents()` across 5,000–20,000 agents for default
sort, attention sort, text queries, `cwd` filters, and cursor pagination.

```sh
bun benchmarks/server-agent-directory.ts
```

### Server WorkspaceDirectory queries

Benchmark `WorkspaceDirectory` across 5,000–20,000 workspaces for `query+cwd`,
unfiltered discovery, cold project activity, and multi-key sorted pages with
cursor pagination.

```sh
bun benchmarks/server-workspace-directory.ts
```

### Protocol ProviderLineReader and bounded NDJSON stream

Benchmark `ProviderLineReader` (64 KiB chunks) and `createBoundedNdJsonStream`
(single-chunk bursts) across 5,000–50,000 mixed LF/CRLF JSONL lines.

```sh
bun benchmarks/protocol-provider-line-reader.ts
```

### App archived-workspace host merging

Benchmark `mergeHostArchives()` and `latestArchiveFirst()` across 8 hosts ×
2,000 archived workspaces (presorted, unsorted, tied timestamps, and `limit=1`).

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-archived-workspace-hosts.ts
```

### App PluginRegistry catalog installs

Benchmark `PluginRegistry.installCatalog()` (steady-state reconnect and ~5%
partial churn) and `publish()` across 200–2,000 plugins.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-plugin-registry.ts
```

### Server archived workspace list

Benchmark `listArchivedWorkspaces()` across 5,000–20,000 archived workspaces
for `!query` (`limit=50`), workspace-name queries, and rare agent-title queries.

```sh
bun benchmarks/server-workspace-archive-list.ts
```

### Server discovery-projections compat selectors

Benchmark `selectCompatWorkspaceMcpList()` and `selectCompatAgentMcpList()`
across 5,000–20,000 workspaces and agents with `cwd`, text query, label, and
status filters.

```sh
bun benchmarks/server-discovery-projections.ts
```

### Server terminal worker reaper

Benchmark `collectDescendants()` and `collectTerminalCleanupCandidates()` across
5,000–10,000 process table entries and 1–100 terminal roots.

```sh
bun benchmarks/server-terminal-worker-reaper.ts
```

### Server ForegroundTurnStream queue drain

Benchmark `ForegroundTurnStream.events` draining 5,000–50,000 burst and
interleaved turn events (run with `tsx` on Node/V8 to observe the `.shift()`
Large Object Space cliff).

```sh
npx --prefix paseo tsx benchmarks/server-agent-run-state-stream.ts
```

### App plugin Command Center contributions

Benchmark `buildPluginCommandCenterContributions()` across 20 plugins ×
200–1,000 actions/items (warm and cold `WeakMap`).

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-plugin-cc-contributions.ts
```

### Server file-observer classification queue

Benchmark draining 2,000–16,000 queued filesystem classifications and
interleaved `discardIgnoredClassifications()` calls on Node/V8.

```sh
npx --prefix paseo tsx benchmarks/server-file-observer-queue.ts
```

### Server plugin session attachments

Benchmark `PluginSessionAttachments.open()` and `refresh()` across 50–100
plugins × 30–50 tools (collision-free, tool handoff, and stealing).

```sh
bun benchmarks/server-plugin-session-attachments.ts
```

### Server TunnelSession outbound queue flush

Benchmark `TunnelSession.flushStreamOutbound()` draining 5,000–30,000 backlogged
outbound chunks (single-window and incremental split flushes) on Node/V8.

```sh
npx --prefix paseo tsx benchmarks/server-tunnel-session-flush.ts
```

### Server GitProcessScheduler priority queue

Benchmark `GitProcessScheduler` draining 5,000–30,000 mixed-priority jobs
(balanced and 85% background fan-out) on Node/V8.

```sh
npx --prefix paseo tsx benchmarks/server-git-process-scheduler.ts
```

### App recent project combos

Benchmark `selectRecentProjectCombos()` across 2,000–10,000 placements and
workspaces (`limit=3`, `20`, `50`, with/without MRU and heavy ties).

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-recent-project-combos.ts
```

### App native terminal output drain

Benchmark `createNativeTerminalOutputDrain()` across 8–32 MB bursts, streaming
backlogs, and 10,000–30,000 interleaved operations and flush waiters.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-terminal-output-drain.ts
```

### Server WorkspaceGitService priority queue

Benchmark `PriorityConcurrencyLimit` across 2,000–20,000 queued refreshes,
priority promotions, drains, and `clearQueue()` calls on Node/V8.

```sh
npx --prefix paseo tsx benchmarks/server-workspace-git-queue.ts
```

### App workspace label catalog merge

Benchmark `mergeWorkspaceLabelCatalogs()` across 1–8 hosts × 100–1,000 labels
(single-host fast path and multi-host deduplication).

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-workspace-labels-merge.ts
```

### Server ProviderUpdateOperation output queue

Benchmark `ProviderUpdateOperation.append()` and `snapshot()` across 5,000–50,000
streamed output chunks on Node/V8.

```sh
npx --prefix paseo tsx benchmarks/server-provider-update-op.ts
```

### App usage preferences

Benchmark `arrangeUsageReports()` and `effectiveUsagePins()` across 500–5,000
usage reports.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-usage-preferences.ts
```

### Server chat search

Benchmark `normalizeSearchText()` and transcript search across 2,000–10,000 mixed
Markdown, HTML-entity, and Unicode messages.

```sh
bun benchmarks/server-chat-search.ts
```

### Server schedule cron

Benchmark `computeNextRunAt()` across 1,000–10,000 mixed UTC, IANA timezone,
and sparse/leap-day cron schedules on Node/V8.

```sh
npx --prefix paseo tsx benchmarks/server-schedule-cron.ts
```

### App sidebar archived row height recording

Benchmark `recordRowHeight()` across 200–2,000 measured rows (in-view and
off-screen height changes).

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-sidebar-archived-rows.ts
```

### Server script status projection

Benchmark `buildWorkspaceScriptPayloads()` across 100–2,000 configured and
orphan workspace scripts.

```sh
bun benchmarks/server-script-status-projection.ts
```

### App provider update progress

Benchmark `applyProviderUpdateProgress()` across 1,000–20,000 chunk bursts and
10,000 rolling batches at the 64 KiB output limit.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-provider-update-progress.ts
```

### Server message receipts digest

Benchmark `MessageReceipts` canonical JSON SHA-256 digest generation across
1,000–10,000 nested unsorted, already-sorted, and Unicode/`toJSON` payloads.

```sh
bun benchmarks/server-message-receipts-digest.ts
```

### Server TunnelManager listings

Benchmark `TunnelManager.listExposures()` and `listProviders()` across
500–5,000 exposures/providers (steady-state and cold-sort churn).

```sh
bun benchmarks/server-tunnels-manager.ts
```

### Server streaming STT PCM chunk accumulation

Benchmark `SherpaParakeetSTT`, `OpenAISTT` WAV assembly, and
`SherpaParakeetRealtimeTranscriptionSession` across 500–4,000 × 640 B PCM16 chunks
on Node/V8.

```sh
./paseo/node_modules/.bin/tsx benchmarks/server-speech-stt-buffers.ts
```

### Protocol binary-frame codecs

Benchmark `demux`, `host-route`, `file-transfer-wire`, `plugin`, `terminal`, and
`assertPluginWireValue` across 100k mixed binary frames and 500-key × 5k wire checks.

```sh
bun benchmarks/protocol-binary-codecs.ts
```

### Protocol `FrameTransport`

Benchmark `FrameTransport` across 10k text frames (1–256 KB), 1k compressed frames,
500 × 1 MB chunked frames (64 KB chunks), and 5k host-routed encoded frames.

```sh
bun benchmarks/protocol-frame-transport.ts
```

### Protocol `message-defaults`

Benchmark `applySessionOutboundDefaults` across 5k `timeline_response`, 1k
`fetch_agents_response`, and 50k `agent_stream` messages (complete/no-op and sparse
defaults).

```sh
bun benchmarks/protocol-message-defaults.ts
```

### Client `DaemonClient` waiters and send queue

Benchmark `DaemonClient` waiter dispatch (200 concurrent RPC waiters + 10k stream burst)
and `pendingSendQueue` batch timeouts (1k–4k queued sends).

```sh
bun benchmarks/client-daemon-waiters.ts
```

### App `utils/time` formatting

Benchmark `describeTimeAgo` and `formatMessageTimestamp` across 10k mixed, weekday,
and `>7d` dates with `assert.deepEqual` equivalence checks.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-utils-time.ts
```

### App stream reducer (`types/stream`)

Benchmark `reduceStreamUpdate` (250–600 tool calls × 2 lifecycle events) and
`flushHeadToTail` (1-item and 3-item heads into 500–2,000-item tails).

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-stream-reducer.ts
```

### App usage formatting (`usage/format`)

Benchmark `formatPct`, `formatAmount`, `formatShortAmount`, `formatResetTime`, and
`formatResetLabel`/`formatAgo` across 10k calls and `en`/`fr`/`ja` locales.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-usage-format.ts
```

### App assistant file links (`assistant-file-links/parse`)

Benchmark `classifyAssistantFileLink`, `parseAssistantFileLink`, `parseFileProtocolUrl`,
and `parseInlinePathToken` across 2,000 mixed tokens in POSIX and Windows modes.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-assistant-file-links.ts
```

### App markdown streaming stabilization (`streaming-stabilize`)

Benchmark `stabilizeStreamingMarkdown` across `<T>`-heavy TypeScript prose, 150-row
streaming GFM tables, 60-line plain paragraphs, and mixed documents.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-markdown-stabilize.ts
```

### Protocol `TerminalInputModeTracker`

Benchmark `TerminalInputModeTracker` across 10,000 × 4,096 B PTY chunks (plain output,
dense SGR logs, and mixed SGR + input modes + split-boundary chunks).

```sh
bun benchmarks/protocol-terminal-input-mode.ts
```

### Server `AgentManager` session event queue

Benchmark `SessionEventQueue` draining 1k, 10k, and 50k mixed stream + subagent timeline
events on Node/V8.

```sh
./paseo/node_modules/.bin/tsx benchmarks/server-agent-manager-queue.ts
```

### Server `WorkspaceGitService` snapshot deduplication

Benchmark `rememberSnapshot` structural equality vs `JSON.stringify` fingerprinting across
10,000 calls with 20, 50, and 100 PR checks (unchanged deep-clone, mixed 10% changed, and
git-only shared forge).

```sh
bun benchmarks/server-workspace-git-snapshot.ts
```

### Server `PluginRuntime` output capture and log ring buffer

Benchmark `PluginOutputCapture` and `appendLog`/`getLogs` across 50k batched lines,
130k fragmented chunks, and 50k mixed UTF-8 + `>16 KiB` overflow lines.

```sh
bun benchmarks/server-plugin-runtime-logs.ts
```

### Server `Session` stream fanout, top-K `fetchAgents`, and project mutations

Benchmark `forwardAgentStream`, `listSortedFetchAgents`, `handleProjectMutation`, and
`workspace.mark_unread` across 200–10,000 items.

```sh
bun benchmarks/server-session-hotpaths.ts
```

### 1 to 100B logarithmic scaling suite (`10^0..10^11`)

Run the 12-decade logarithmic scaling suite across 6 core Paseo hot paths (results
recorded in [`scale-100b-results.md`](scale-100b-results.md)).

```sh
bun benchmarks/scale-100b-suite.ts
```

### Server `project-icon` candidate pattern matching

Benchmark `collectIconCandidatePaths` across 200, 500, and 1,000 directory entries
(miss, exact hit, wildcard hit, and priority tie) on Node/V8.

```sh
node --experimental-strip-types benchmarks/server-project-icon.ts
```

### Server `unquoteGitPath` C-escape and octal UTF-8 decoding

Benchmark `unquoteGitPath` across 1,000 paths × 50 repetitions (mixed, quoted-plain,
octal CJK/emoji, and mixed UTF-8 escapes).

```sh
bun benchmarks/server-git-quoted-path.ts
```

### Server `WorkspaceLabelSequence` ring buffer and delta sync

Benchmark `publish` (50k ops) and `synchronize` (head cursor, 1-delta, small delta, and
full window) against the reference array implementation.

```sh
bun benchmarks/server-workspace-label-sequence.ts
```

### App `agent-heartbeats` selection and locale date formatting

Benchmark `selectAgentHeartbeats` (400 schedules → 100/200 matches) and
`formatHeartbeatRunTime` (10,000 calls, single and rotating locales).

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-agent-heartbeats.ts
```

### Client `daemon-client-transport-utils` UTF-8 encode/decode

Benchmark `decodeMessageData` (`Buffer`, sliced `Uint8Array`, sliced `DataView`, browser
fallback) and `encodeUtf8String` (short JSON and 4 KiB UTF-8).

```sh
bun benchmarks/client-transport-utils.ts
```

### Protocol `unknown-variants` sparse path-trie pruning

Benchmark `safeParseSkippingUnknownVariants` across flat and nested N=5,000, K=500
unknown-variant payloads (fast AOT-style and Zod schemas) plus K=0 valid happy path.

```sh
bun benchmarks/protocol-unknown-variants.ts
```

### Server `agent-messages/envelope` marked message parsing

Benchmark `parseAgentMessages` / `projectAgentMessages` across single messages (×5k),
M=50 batches (×200), and M=500 plain and XML-escaped batches (×20).

```sh
bun benchmarks/server-agent-message-envelope.ts
```

### Server `jsonl-frame-decoder` chunked V2 RPC base64 decoding

Benchmark `chunkBytes` and end-to-end `JsonlFrameDecoder` across 16–64 MiB valid V2
chunked frames and 128 invalid 256 KiB chunks.

```sh
bun benchmarks/server-jsonl-frame-decoder.ts
```

### Server `omp/history` branching JSONL transcript replay

Benchmark `readActiveOmpEntryChain` across 20 MB branching transcripts (default leaf and
mid-file explicit branch) and 16 MB multi-chunk UTF-8 + CRLF transcripts.

```sh
bun benchmarks/server-omp-history.ts
```

### App native terminal `headless-terminal-state` viewport extraction

Benchmark `getViewportState` and `getBufferWindow` across 50×200 viewports (mixed ANSI,
mostly plain + blank padding, dense ANSI, and scrollback window).

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-terminal-viewport.ts
```

### Server `claude/task-notification-tool-call` parsing and replay IDs

Benchmark `assignTaskNotificationReplayIds`, `mapTaskNotificationUserContentToToolCall`,
and `readTaskNotificationOutcomeFromHistoryRecord` across 25,000 mixed Claude transcript
records.

```sh
bun benchmarks/server-claude-task-notification.ts
```

### Server `pi/transcript` JSONL transcript reading

Benchmark `readPiTranscript` across v3 branching (5k, 10k, 20k lines) and v1 legacy linear
(10k lines) transcripts.

```sh
bun benchmarks/server-pi-transcript.ts
```

### Server `claude/tool-call-detail-parser` tool-call detail parsing

Benchmark `parseClaudeToolCallDetail` across 10k partial streaming (`input: {}`), complete
all-branch, mixed partial+complete, and unknown/MCP tool calls.

```sh
bun benchmarks/server-tool-call-detail-parser.ts
```

### App `replica-cache` stored-row hydration

Benchmark `parseStoredPayload` across stored `agents`, `workspaces`, `projects`,
`timelines` (10k and 20k items), and mixed 8k cold-start hydration (both parse+validate and
validate-only).

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-replica-cache-hydrate.ts
```

### Server Codex app-server notification dispatch

Benchmark `parseCodexNotification` vs `CodexNotificationSchema.parse` across 20k high-frequency
streaming deltas, mixed all 28 known notifications, and unknown/invalid payloads.

```sh
bun benchmarks/server-codex-notifications.ts
```

### Server Codex and OpenCode tool-call detail parsers and mapper

Benchmark `parseCodexToolCallDetail`, `parseOpencodeToolCallDetail`, and
`mapOpencodeToolCall` across 2k known, partial streaming, and unknown/MCP/edge tool calls.

```sh
bun benchmarks/server-codex-opencode-tool-detail.ts
```

### Highlight `budgeted-highlighter` source byte budget

Benchmark `exceedsSourceBudget` and its `utf8ExceedsBudget` fallback across ASCII and
multi-byte UTF-8 payloads (50 KB to 1 MB) against `HIGHLIGHT_MAX_SOURCE_BYTES`.

```sh
bun benchmarks/highlight-source-budget.ts
```

### Relay base64 and NaCl crypto

Benchmark `arrayBufferToBase64`, `base64ToArrayBuffer`, and NaCl `encrypt`/`decrypt`
roundtrips across 1 KB, 64 KB, and 1 MB binary and string payloads.

```sh
bun benchmarks/relay-base64-crypto.ts
```

### Protocol terminal binary frame decoding

Benchmark `decodeTerminalSnapshotPayload` (24×80, 50×200+1,000 scrollback, and unknown-key
stripping) and `decodeTerminalResizePayload` (10k frames).

```sh
bun benchmarks/protocol-terminal-binary-decode.ts
```


### Plugin provider event and ACP JSON validation

Benchmark `parseProviderEvent`, `parseStrictProviderEvent`, `jsonValue`, and `jsonRecord`
across 5,000 mixed/timeline provider events and 500 × 4.3 KB nested JSON payloads.

```sh
bun benchmarks/plugin-acp-event-validation.ts
```

### App markdown math and block scanner

Benchmark `adaptMarkdownMath`, `scanMarkdownMath`, and `findBlockMathSpans` across `<`-heavy
docs, adversarial unclosed delimiters, currency `$` prose, and 101-frame streaming docs.

```sh
bun benchmarks/app-markdown-math-scan.ts
```

### App diff-document canvas selection and wrapping

Benchmark visible-row clamped `selectionRectangles` (10k selected rows, 40 visible) and
`measureFragments` across wrapped ASCII and Unicode+emoji+ligature lines.

```sh
bun run --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-diff-document-canvas.ts
```

### Server tool-call output normalizers

Benchmark `extractCodexShellOutput` and `stripReadLineNumberGutter` across 50 KB and 1 MB
non-matching, Codex `Chunk ID:`, and line-number-guttered payloads.

```sh
bun benchmarks/server-tool-call-output-normalizers.ts
```

### App timeline prompt-window and canonical stream reconciliation

Benchmark `reconcilePromptWindowItems` and `replaceWithCanonicalStream` across N=500, 2,000,
and 5,000 timeline items.

```sh
bun benchmarks/app-timeline-reconcile.ts
```

### Server OMP and Pi tool-call mappers

Benchmark OMP and Pi tool-call parsing/detail mapping (12 cases × 2,000), `toolFailureMessage` on
large error outputs (200×), and `OmpHistoryMapper.mapMessages` across 40 tool calls including 3 MB
non-error outputs.

```sh
bun run benchmarks/server-omp-pi-tool-mappers.ts
```

### Server unified diff parser and Git patch loader

Benchmark `parseDiff` and `Patches.load` section splitting across 100 KB, 1 MB, and 5 MB unified
diffs.

```sh
bun run benchmarks/server-unified-diff-parse.ts
```

### Server Claude streaming partial JSON parser

Benchmark `parsePartialJson` across 10 KB Write streams, 50 KB Edit streams, 50 KB unescaped Write
streams, and dense literal/number streams.

```sh
bun run benchmarks/server-claude-partial-json.ts
```

### Server Claude session descriptor and custom-title scanners

Benchmark `parseClaudeSessionDescriptor` and `readLastClaudeCustomTitle` across 2 MB and 10 MB
Claude JSONL transcripts with EOF and mid-file custom titles.

```sh
bun run benchmarks/server-claude-session-descriptor.ts
```

### Server OpenCode v2 timeline streaming and tool-part dedup

Benchmark `V2Timeline` 5,000-token monotonic `delta()` streams and 500 unsettled `toolPart()` polls
(5 tools per poll).

```sh
bun run benchmarks/server-opencode-v2-timeline.ts
```

### App diff layout and diff-document model building

Benchmark `buildNumberedDiffHunks`, `buildUnifiedDiffLines`, `buildSplitDiffRows`,
`buildDiffDocumentModel` (unified wrapped, split wrapped, split unwrapped), and
`resolveScrollAnchor` across 50 files × 200 lines (10,000 lines).

```sh
bun run benchmarks/app-diff-layout-build.ts
```

### Protocol network-tunnel binary frame codec

Benchmark `encodeNetworkTunnelFrame` and `decodeNetworkTunnelFrame` across 100k control frames
(ping/pong/close) and 256 B / 16 KB data frames.

```sh
bun run benchmarks/protocol-network-tunnel-codec.ts
```

### App draft-store hydration and attachment validation

Benchmark `parsePersistedDraftEnvelope` across 100 and 1,000 persisted drafts with mixed
attachments and `plugin_resource` + `agent_attachment` payloads.

```sh
bun run benchmarks/app-draft-store-hydrate.ts
```

### App tool-call word scanner and task entry parser

Benchmark `splitIntoWords` (10k code lines) and `extractTaskEntriesFromToolCall` (20k mixed calls
and 5k `TodoWrite`/`update_plan` calls).

```sh
bun run benchmarks/app-tool-call-parsers.ts
```

### Desktop diagnostics log tailing

Benchmark `tailFile` reading the last 50 non-empty lines from 1 MB and 20 MB diagnostic log files.

```sh
bun run benchmarks/desktop-cli-io.ts
```

### Relay Noise AEAD and protected record framing

Benchmark `CipherState` and `ProtectedRecord` encrypt+decrypt round-trips across 256 B, 4 KB, and
64 KB payloads with bit-exact parity verification under both Node.js (native `node:crypto`
ChaCha20-Poly1305) and Bun (portable `@noble/ciphers` fallback).

```sh
npx --prefix paseo tsx benchmarks/relay-noise-records.ts
bun run benchmarks/relay-noise-records.ts
```

### Desktop-Bun UI host and streaming updater

Benchmark SPA `indexResponse` serving (1,000 requests), mixed static+SPA serving (1,000 requests),
and 32 MiB streaming SHA-256 archive verification (elapsed time, peak RSS delta, and max
event-loop lag).

```sh
bun run benchmarks/desktop-bun-ui-host.ts
```

### Bun node-pty readstream adaptive polling

Benchmark interactive burst delivery latency (3×40 chunks with 1–5 ms varied gaps) and 1-second
idle `fs.read` syscall counts (initial second from active and steady-state idle).

```sh
bun run benchmarks/bun-pty-readstream.ts
```

### OMP RPC event stream parsing and telemetry mapping

Benchmark `parseOmpRuntimeEvent` and `mapOmpRuntimeEventToTimelineItem` across 10,000 streaming
RPC frames and 10,000 telemetry events covering all 8 schemas with `assert.deepEqual` parity
verification.

```sh
bun run benchmarks/server-omp-rpc-events.ts
```

### SQLite agent catalog and workspace registry record parsing

Benchmark `JSON.parse` + validation and validation-only paths across 5,000 stored agent records
and 2,000 workspace registry records with `assert.deepEqual` equivalence verification.

```sh
bun run benchmarks/server-sqlite-record-parse.ts
```

### Plugin process IPC protocol validation

Benchmark `parsePluginProcessMessage` and `parsePluginProcessRequest` across 20,000 mixed IPC
frames (`paseo_frame`, `provider.event`, and bidirectional workloads) with `assert.deepEqual`
parity verification.

```sh
bun run benchmarks/server-plugin-ipc-protocol.ts
```

### Native diff text runs and viewport border scan

Benchmark `nativeTextRuns` (200 lines × 200 syntax tokens) and `paintNativeRange` viewport border
scanning (1,000 files × 1,000 frames) with `assert.deepEqual` equivalence verification.

```sh
bun run benchmarks/app-native-diff-text-runs.ts
```

### Markdown inline-code path scanning and source preparation

Benchmark `collectInlineCodePaths` and `prepareMarkdownSource` across 60 streaming frames for
code-fence-heavy replies, table-free prose with inline paths, and plain prose with `assert.deepEqual`
equivalence verification on every frame.

```sh
bun run benchmarks/app-markdown-source-paths.ts
```

### Pi and OMP session descriptor scanning

Benchmark `listPiImportableSessions`, `listOmpImportableSessions`, and combined scanning across 100
session files (50 small + 50 ~1 MB) with `assert.deepEqual` list and config verification.

```sh
bun run benchmarks/server-pi-omp-session-descriptors.ts
```

### Codex and Claude tool-call mappers and patch helpers

Benchmark `mapCodexToolCallFromThreadItem`, `mapCodexToolCallEnvelope`, `mapClaudeToolCall`,
`readClaudeMcpTool`, `codexApplyPatchToUnifiedDiff`, `contentToDeletionDiff`, and patch path
detection with `assert.deepEqual` equivalence verification.

```sh
bun run benchmarks/server-codex-claude-tool-mappers.ts
```

### Untracked git line counting and terminal tail extraction

Benchmark `countUntrackedAdditions` (50×100 KB + 1 MB), `extractLastOutputLines` (10k rows,
limit=20), and `extractLastOutputLinesFromText` (10k lines, limit=20) with `assert.deepEqual`
equivalence verification.

```sh
bun run benchmarks/server-git-untracked-and-terminal-tail.ts
```

### Pi turn metrics and chat-search bloom filter

Benchmark `piReplyStep` (10k messages), `piReplayedTurns` (10k messages),
`buildSearchPageFilter` (5k messages), and `compileSearchPageFilter` (50k checks) with
`assert.deepEqual` bit-exact parity verification.

```sh
bun run benchmarks/server-pi-metrics-and-bloom.ts
```

### Ungrouped sidebar workspace sorting

Benchmark `sortUngroupedWorkspaces` across 200, 1,000, and 5,000 workspaces and all 5 sort modes
(`status`, `statusChange`, `created`, `lastPrompt`, `undefined`) with `assert.deepEqual`
equivalence verification.

```sh
bun run benchmarks/app-sidebar-ungrouped-sort.ts
```

### App store buckets and hydration Zod removal

Benchmark `encodeBucket` (500 buckets × 50 paths), `normalizePersistedState` (500 review comments),
and `migrateSidebarOrderState` (500 workspaces) with `assert.deepEqual` equivalence verification.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-store-buckets-hydration.ts
```

### Astro/Vue expression masking and JS regex scanner

Benchmark `maskExpressions` (static and dynamic 50 KB × 200), `isRegexStart` (dense `/` 50 KB × 200),
`findClosingBrace` (JS+Vue 50 KB × 200), and `astroParser.parse` (dynamic 50 KB × 20) with
`assert.deepEqual` equivalence verification.

```sh
bun run benchmarks/highlight-astro-js-scanner.ts
```

### Timeline overlap reconciliation and page retirement

Benchmark `reconcileOverlappingProjectedStreamItems` and `retireForPage` across N=200, 1,000, and
3,000 stream items with `assert.deepEqual` equivalence and immutability verification.

```sh
bun run benchmarks/app-timeline-overlap-reconcile.ts
```

### Client base64 decode, UTF-8 frame sizing, and TextDecoder reuse

Benchmark `decodeBase64ToBytes` (64 KB and 1 MB), `assertTransportFrameFits` (10 KB, 256 KB, and
1 MB near-limit), and `decodeUtf8` (10k chunks) with `assert.deepEqual` equivalence verification.

```sh
bun run benchmarks/client-base64-utf8-frame.ts
```

### Collator vs `localeCompare` sort hotpaths and gallery recent sort

Paired benchmark of ISO 8601 `<`/`>` vs `localeCompare` in `gallery/listing` (`sort:recent`) and
zero-argument `localeCompare` vs cached `Intl.Collator.compare` across `file-explorer`,
`gallery/listing` (`sort:name`), `agent-command-autocomplete`, and `workspace-switcher` with
`assert.deepEqual` equivalence verification.

```sh
npx --prefix paseo tsx benchmarks/collator-sort-hotpaths.ts
```

### OMP metrics, todo mapper, tool-result images, and host-tools dispatch

Benchmark `ompReplyStep` (10k messages), `ompReplayedTurns` (10k messages), `todo-mapper`
(5k todo lists × 3), `tool-result-images` (10k blocks), and `host-tools` dispatch (10k events)
with `assert.deepEqual` equivalence verification.

```sh
bun run benchmarks/server-omp-metrics-and-helpers.ts
```

### OpenCode and ACP tool-call envelope extraction

Benchmark OpenCode envelope parsing and `mapOpenCodeToolPart` (10,000 parts) plus ACP tool name
extraction and `readToolIdentity` (10,000 frames) with `assert.deepEqual` equivalence verification.

```sh
bun run benchmarks/server-opencode-acp-tool-envelopes.ts
```

### GitHub CI status check rollup and batch polling

Benchmark `parseStatusCheckRollup` and `fullBatchPollCycle` across 50 PRs × 60 check-run/status-context
nodes × 200 cycles (600,000 nodes) with `assert.deepEqual` equivalence verification.

```sh
bun run benchmarks/server-github-ci-rollup.ts
```

### Server subagent replay, rate-limit usage, and diff-highlighter budgets

Benchmark `readTotalTokens`, `parseClaudeSubagentMeta`, `readClaudeRateLimitUsage`,
`readCodexRateLimitUsage` (10k entries/events), and `exceedsSourceBudget`, `hasOversizedLine`,
and `buildFileContent` (200 KB × 200) with `assert.deepEqual` equivalence verification.

```sh
npx --prefix paseo tsx benchmarks/server-subagent-ratelimit-diffhl.ts
```

