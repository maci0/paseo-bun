# Paseo Bun performance results

The benchmark results cover changes across the 0.19.3 and 0.20.0 release
lines. Each before-and-after comparison uses its own fixture and baseline.
The linked sections retain the workload sizes, sample counts, memory figures,
browser timings, and cases where a change had little measurable effect.

See the [complete comparison table](../PERFORMANCE.md) for the indexed results.

## Speedups at a glance

| Workload | Before | After | Details |
| --- | ---: | ---: | --- |
| List 5,000 untracked files and open a patch | 1,720.3 ms | 362.8 ms | [Paired release comparison](#paired-release-comparison) |
| Hydrate 5,000 turns with 15,000 rows | 1,547 ms | 45.6 ms | [History and workspace workloads](#history-and-workspace-workloads) |
| Apply 200 updates across 10,000 retained tool groups | 24.1 ms | 0.19 ms | [History and workspace workloads](#history-and-workspace-workloads) |
| Rewind 900,000 turns from SQLite | 9.28 s | 6.81 s | [Million-turn workloads](#million-turn-workloads) |
| Delete 64 records with tied latest-prompt timestamps across a million conversations | 22.05 s | 17.96 ms | [Conversation catalogs and watcher bursts](#conversation-catalogs-subagent-fan-out-and-watcher-bursts) |
| Navigate backward across ten million Chat Find matches | 469.27 ms | 286.15 ms | [Chat Find](#chat-find-with-ten-million-matching-messages) |
| Derive descriptors after tab focus with 100,000 tabs | 17.67 ms | 0.00033 ms | [Tab descriptor reuse](#reusing-workspace-tab-descriptors-across-focus-changes) |
| Save a changed layout among 10,000 workspaces | 90.81 ms | 8.45 ms | [Workspace layout persistence](#saving-one-changed-workspace-layout) |
| Rank a 200-row midpoint page across 100 million conversations | 21.39 s | 13.73 s | [Conversation paging](#conversation-paging-at-100-million-records) |
| List 32 active conversations in a workspace with one million records | 99.87 ms | 0.0032 ms | [Active workspace reads](#active-workspace-reads-with-deep-archives) |
| Open a ten million-record catalog for startup reads | 33.16 s | 1.49 ms | [Indexed catalog startup](#active-workspace-reads-with-deep-archives) |
| Read global prompt recency across one million conversations in one workspace | 3.17 s | 0.034 ms | [Indexed prompt recency](#active-workspace-reads-with-deep-archives) |
| Find a previous provider session across one million records | 4.25 s | 0.216 ms | [Provider session lookups](#provider-session-lookups) |
| Resolve active conversations for one million requested workspaces | 5.68 s | 35.98 ms | [Sparse workspace queries](#sparse-workspace-queries) |
| Find a daemon execution across one million records | 2.82 s | 0.148 ms | [Execution ownership](#daemon-execution-ownership) |

## Detailed results by workload

- **Agent history and chat** [Streamed writes and rewinds](#streamed-writes-and-latest-turn-rewinds) · [Ten-million-turn append](#ten-million-turn-append) · [SQLite history search](#ten-million-turn-sqlite-history-search) · [Batched timeline writes](#batched-timeline-writes) · [Concurrent search](#concurrent-searches-of-one-ten-million-turn-history)
- **Conversation discovery** [Catalogs, subagents, and watcher bursts](#conversation-catalogs-subagent-fan-out-and-watcher-bursts) · [Ten-million-conversation discovery](#ten-million-conversation-discovery) · [100 million-record paging](#conversation-paging-at-100-million-records) · [Active workspace reads](#active-workspace-reads-with-deep-archives) · [Provider session lookups](#provider-session-lookups)
- **Git and workspaces** [Worktree ownership](#worktree-ownership-lookup) · [Large change lists](#large-change-lists) · [Large workspace registries](#large-workspace-registries) · [Revision diffs and workspace pages](#revision-15-revision-diffs-and-workspace-pages) · [Worktree parsing](#ten-million-worktree-parser) · [Git metadata routing](#ten-million-worktree-git-metadata-routing)
- **Desktop and browser** [Open-tab selection](#selecting-an-open-tab) · [Workspace layout persistence](#saving-one-changed-workspace-layout) · [Tab descriptors and browser timings](#reusing-workspace-tab-descriptors-across-focus-changes) · [Chat Find](#chat-find-with-ten-million-matching-messages)

## Paired release comparison

These paired runs compared fork commits `2ad1fe30a` (before the sweep) and
`6badaf826` (the revision 5 source pin). Both used the same fixtures on Linux
x64, a Ryzen 9 9950X, Bun 1.4.5, and Git 2.56.1. The harness ran one workload at
a time and reports medians from nine samples. Process CPU excludes Git children.

| Workload | Wall before | Wall after | Process CPU before | Process CPU after |
| --- | ---: | ---: | ---: | ---: |
| List all 1,200 worktrees plus the primary checkout | 31.6 ms | 31.4 ms | 29.6 ms | 26.6 ms |
| List 1,200 managed worktrees | 53.1 ms | 33.4 ms | 36.2 ms | 27.3 ms |
| List 5,000 tracked changes and open one patch | 223.3 ms | 186.8 ms | 107.1 ms | 90.4 ms |
| List 5,000 untracked files and open one patch | 1,720.3 ms | 362.8 ms | 450.9 ms | 201.8 ms |
| Rewind 90,000 turns from a 100,000-turn SQLite history | 835.0 ms | 509.7 ms | 904.3 ms | 531.6 ms |

The untracked case dropped from 89 to 20 Git processes per run. Base-tree
lookups accounted for 79 processes before and 10 after. The tracked case
used 11 Git processes in both runs.

## History and workspace workloads

Each row compares the implementation immediately before and after its own
change. These are separate experiments and should not be combined into one
speedup. They ran outside the browser and excluded fixture construction.

| Workload | Median wall before | Median wall after |
| --- | ---: | ---: |
| Hydrate 5,000 turns with 15,000 rows | 1,547 ms | 45.6 ms |
| Reopen a loaded 10,000-turn transcript | 250.7 ms | 26.2 ms |
| Read a full 10,000-turn SQLite transcript | 181.9 ms | 100.4 ms |
| Apply 200 live tool updates over 10,000 retained groups | 24.1 ms | 0.19 ms |
| Load a 10-entry page from 480 workspaces | 6.62 ms | 0.89 ms |
| Rewind 9,000 turns from a 10,000-turn SQLite history | 66.0 ms | 47.2 ms |

The workspace page read 10 script configs after the change, down from 480.
Pruning 500 deleted subtrees from a 10,000-directory inventory took 5.2 ms
of process CPU, down from 7,871 ms.

## Million-turn workloads

- SQLite catch-up replayed 4,000 projected rows near the end of the transcript
  in 43 ms median wall time. The benchmark validates cursor coverage on each page.
- The latest 120-prompt outline page read and serialized in 0.27 ms median on
  the SQLite fixture with short prompts. A separate benchmark of the previous
  unbounded outline with long previews generated a 181 MiB logical response,
  exceeding the 100 MiB message limit.
- Indexed search returned the first page of common matches in 1.2 ms and a
  page from a deep cursor in 0.096 ms. A missing query still scans the history
  and took 3.38 seconds. Its first scheduled timer fired after 1.7 ms, so the
  scan yielded to other work.
- A disk-backed rewind retired 900,000 turns in 6.81 seconds after the daemon
  stopped materializing retired message text, down from 9.28 seconds. Peak process
  memory fell from 5.58 GiB to 0.89 GiB. Each result is one measured sample after
  a warm-up. Peak memory includes seeding.
- The client-only harness resolved the first match from a synthetic
  million-hit result after one request, down from 5,000. This isolates the
  search model and excludes network, input debounce, and browser rendering.

See the [benchmark commands](README.md) for fixture sizes and options.

## Streamed writes and latest-turn rewinds

Baselines from revision 6 source pin `9fd676901` on Linux x64 with Bun 1.4.5.
The streamed append result is the median of nine runs. The 10,000-turn rewind
results are medians of three runs. The disk-backed million-turn rewind reports
one sample after a warm-up. Fixture setup is excluded from wall and CPU times.

| Workload | Wall | Process CPU |
| --- | ---: | ---: |
| Append a prompt and 64 separate 2 KiB reply chunks after 1,000,000 turns | 2.88 ms | 3.36 ms |
| Open a rewind at the last of 1,000,000 turns | 921 ms | 1,193 ms |
| Complete that rewind, retiring one turn | 828 ms | 829 ms |
| Complete a one-turn rewind over 10,000 turns with no child scopes | 8.84 ms | 8.77 ms |
| Complete a one-turn rewind over 10,000 turns with 9,000 child scopes | 46.3 ms | 60.6 ms |

The million-turn rewind reached 3.61 GiB peak process RSS, including setup and
warm-up. Opening and completing the rewind both read the full prompt history
even though the recorded provider cut already points to the target turn.

Skipping the prompt read when completing an at-target cut (`ed9e7b753`) brought
million-turn completion from 828 ms to 12.5 ms wall time and from 829 ms to
2.84 ms process CPU. This is one sample after warm-up, using the same disk-backed
fixture. Opening the rewind still read the prompt history in this intermediate
revision.

With the SQLite prompt index (`836016910`), opening a rewind at the last of a
million turns took 0.30 ms wall and 0.31 ms process CPU. Completion took 0.44 ms
wall and 0.44 ms process CPU in the same run. Peak process RSS was 104 MiB,
including fixture setup and warm-up, versus 3.61 GiB at the revision 6 source pin.
The disk-backed run reports one sample after warm-up. The fixture was seeded
with the index in place. It does not time index creation on an existing database.

The retained-prompt cut (`23f802fd3`) completed in 1.02 ms wall and 1.84 ms
process CPU after upgrading a disk fixture with one million identified prompts.
Opening the rewind took 7.47 ms wall and 1.06 ms process CPU. Creating both
indexes at database open took 1.43 seconds wall and 1.29 seconds process CPU.
These measurements each use one sample after warm-up.

The child-heavy fixture was rerun in alternating processes against `9fd676901`
and `c90769390`. Each process took the median of five samples after warm-up.
With 9,000 child scopes, completion took 44.9–45.3 ms wall and 57.8–59.7 ms
process CPU on the revision 6 source. Indexed traversal and batched writes
took 22.9–23.4 ms wall and 26.5–27.3 ms process CPU.

In alternating 100,000-turn disk runs with identified prompts, streamed writes
took 2.96–3.12 ms wall and 3.35–3.41 ms process CPU at the revision 6 source pin.
Revision 7 took 3.03–3.05 ms wall and 3.38–3.44 ms process CPU. Each run reports
the median of nine turns after a warm-up.

## Worktree ownership lookup

With 1,200 linked checkouts and one shared registration snapshot, checking all
registered paths took 45.7–47.4 ms wall and 51.4–54.8 ms process CPU at the
revision 7 source pin (`db446f1b2`). Indexing the registered paths brought the
same batch to 0.147–0.150 ms wall and 0.20–0.26 ms process CPU. The benchmark
alternated the two implementations in separate processes and measured nine
samples per run. Git listing and the one-time index build are outside the
ownership timing. Symlink aliases exercise the fallback in the worktree suite.

## Conversation catalogs, subagent fan-out, and watcher bursts

The disk fixture stored one million small JSON conversation records across
1,000 workspace directories. Opening a fresh storage instance after seeding
took 4.83 s wall and 21.0 s process CPU before bounding reads and storing path
sets only for duplicates. It took 4.48 s wall and 12.4 s process CPU afterward.
Peak RSS fell from 2.92 GiB to 1.47 GiB, including fixture creation. A warm read
of one workspace took about 0.02 ms. This is one startup sample per version,
with warm filesystem caches and no daemon or provider startup.

With 10,000,000 persisted conversation records across 10,000 workspace
directories, opening the catalog took 145.24 s wall and 467.64 s process CPU.
Peak RSS was 8.01 GiB through startup. Warm medians were 0.00089 ms for an
ID lookup and 0.020 ms to return one workspace's 1,000 conversations. The
benchmark validated the full catalog and active counts. Fixture generation
and cleanup were outside the timed operations.

Removing the duplicate workspace and prompt-time maps reduced the separate
million-record run from 4.39 s wall and 1.51 GiB peak RSS to 3.91 s and
1.23 GiB. In the ten-million-record rerun, opening the catalog took
72.91 s wall and 342.20 s process CPU with 6.77 GiB peak RSS. Checking for
legacy records without a workspace took 0.098 ms in the fully assigned
fixture. Warm reads took 0.0011 ms median for one ID and 0.037 ms median
for the workspace's 1,000 records. Startup timings are single samples with
separately seeded fixtures. Opening the catalog still reads every JSON file.

With 1,000,000 conversations in one workspace sharing their latest prompt
timestamp, deleting 64 conversations took 22.05 s before counting ties and
17.96 ms afterward. Each deletion still removes its JSON file. Both timings
use one sample and exclude catalog loading and fixture cleanup.

At 10,000,000 conversations in one workspace, the same 64 deletions took
14.75 ms and looking up the latest prompt while excluding one conversation
took 0.51 ms. Opening this single-directory catalog took 139.53 s, and
reading all ten million workspace records took 1.57 s median.

With 10,000 already-closed conversations in the JSON catalog, startup
recovery took 1.29 s and issued 10,000 record writes. Tracking candidates
and skipping unchanged records brought that recovery step to 0.26 ms
with zero writes. The timings exclude catalog loading.

An experimental SQLite catalog reopened the same ten-million-record shape
in 48.38 s wall and 66.88 s process CPU. Peak process RSS was 9.80 GiB across
seeding and reopening. The trial seeded the database directly in 38.10 s
and verified that a title change and deletion persisted. These results
measure the prototype with one sample. Revision .13 uses the JSON catalog.

The SQLite catalog promoted for revision .14 reopened 10,000,000 records
in a fresh process in 43.18 s wall and 56.91 s process CPU. Peak reopen RSS
was 7.64 GiB. Recovery of the entirely closed catalog took 0.34 ms and
issued no writes. The separate seed process took 57.57 s, including the
database close. The SQLite fixture seeds rows directly. A first upgrade
also reads and validates the legacy files before committing the catalog.

The first upgrade from 10,000,000 legacy JSON records across 10,000
workspace directories took 182.39 s wall and 519.66 s process CPU with
12.63 GiB peak RSS in one run. The harness verified the catalog count,
lookup, and 64 persisted deletions. Fixture creation and cleanup were
outside the timed interval. A repository commit hook overlapped the end
of the import, so this sample is a migration smoke result.

At 10,000 subagents, looking up one descriptor went from 11.2 ms wall to
0.0033 ms. Listing all 10,000 took 8.6 ms and processing 1,000 simultaneous
child updates took 24.6 ms in the SQLite memory fixture.

Routing 500 private Git index events across 1,200 worktrees took 781 ms
wall and 769 ms process CPU before indexing path ownership, and 1.50 ms wall
and 3.35 ms process CPU afterward. An earlier baseline took 440 ms wall.
The benchmark measures routing and excludes the work triggered by refreshes.

First-page ranking remains a separate hot path. Sorting one million
conversation candidates by most recent update for a 200-row page took
864 ms wall and 837 ms process CPU, the median of three runs after warm-up.
This isolates the pager and excludes discovery, projection, and serialization.

Paired first-page ranking results from separate processes on Linux x64:

| Candidates | Full sort wall | Incremental wall | Full sort CPU | Incremental CPU |
| --- | ---: | ---: | ---: | ---: |
| 1,000,000 | 452 ms | 175 ms | 472 ms | 186 ms |
| 10,000,000 | 6.63 s | 2.03 s | 6.63 s | 2.08 s |

The pager returned 201 candidates to cover a 200-row page and its lookahead.
For one million candidates the full-sort reference used the previous source.
For ten million candidates both modes used the same source. Peak process RSS
at ten million was 4.06 GiB for the full sort and 3.61 GiB for incremental
ranking, including synthetic fixture creation. The pager still materializes
all candidates and does not measure storage or daemon response latency.

### Sparse subagent activity

Reading 12 running child descriptors from 100,000 persisted children took
78.3 ms wall and 106 ms process CPU when it read and filtered the entire list.
The indexed query took 0.034 ms wall and 0.038 ms process CPU. At 10,000,000
persisted children under one parent it took 0.050 ms wall and 0.057 ms process
CPU. Each result is the median of nine page reads after warm-up. The disk
fixture seeds descriptors directly into SQLite, and timings exclude setup,
provider activity, child transcripts, and wire serialization.

## Ten-million-turn append

On a SQLite timeline with 10,000,000 seeded turns, appending one new prompt
and 64 reply chunks of 2,048 bytes took 6.56 ms wall and 6.62 ms process CPU.
The result is the median of nine requests after one warm-up. It excludes
database seeding, provider calls, and client rendering. The harness verifies
the stitched reply and source sequence after every append.

## Large change lists

Alternating fresh processes parsed, sorted, and deduplicated ten million
synthetic tracked and untracked changes. Splitting the Git output and
deduplicating with a path map took 4.87–5.35 s wall and peaked at 2.83–2.95 GiB
RSS. Scanning the NUL separators and deduplicating the sorted array in place
took 0.84–0.94 s wall and peaked at 1.59–1.62 GiB. Each process measured one
sample. Peak RSS includes fixture creation. The fixture excludes Git
subprocesses, patch generation, and protocol serialization.

In alternating runs with 5,000 real untracked files, bounding pending
metadata reads brought median listing and single-file patch wall time from
445–494 ms to 407–452 ms. The Git command count stayed at 20.

### Streaming worktree discovery

The streaming Git porcelain parser returned ten million synthetic worktree
records in 2.82 s wall and 5.55 s process CPU. Peak RSS was 4.18 GiB,
including retained entries and fixture chunks. It no longer buffers the
entire Git output or allocates a token array. Filesystem checks operate in
bounded batches. The measurement includes synthetic output generation but
excludes Git execution, actual checkout reads, and response serialization.

In the lower-load paired run with 1,200 real worktrees, listing all
worktrees took 37.3 ms before and 39.4 ms with streaming, while managed
listing took 40.3 ms and 43.6 ms respectively. A second pair had a
substantially slower baseline. Streaming targets bounded intermediate
memory and complete listings above the old 20 MiB stdout cap.

Streaming ten million synthetic tracked and untracked records through the
shared Git field decoder took 1.71 s wall and 3.14 s CPU at 1.94 GiB peak RSS.
This single run includes generating the chunks, converting them to bytes,
decoding, sorting, and deduplicating. The earlier buffered-mode wall times
exclude fixture generation.

With 5,000 real tracked changes, alternating runs took 199–214 ms before
streaming and 194–201 ms after. Both ran 11 Git commands, and both read one
patch body after listing the changes.

The real Git fixture changed 10,000,000 paths in a root commit and reused one
blob and one subtree. The full list took 124.85 s wall and 42.96 s benchmark
process CPU. Reading one highlighted patch then took 526 ms. Peak benchmark
process RSS was 8.14 GiB, excluding Git subprocesses. The initial run hit
Git metadata's 30-second limit. A separate commit-file request on the same
size fixture took 31.94 ms after passing the requested root-commit path to Git.
Each timing is one sample. The fixture creates Git objects without checking
out the files.

A separate run returned attributes for all 1,000,000 paths with three
attributes per path. The streamed attribute parser accepted output beyond
the legacy 20 MiB Git stdout limit.

At 50,000 omitted patch bodies, replacing per-path scans reduced client
assembly from 2.84 s to 17.66 ms wall in separate processes. Assembling
10,000,000 entries and omissions then took 11.16 s wall and 12.77 s process
CPU. Encoding and decoding just the ten-million-entry manifest took 2.64 s
wall and 4.96 s process CPU and produced a 348,888,906-byte message.

With manifest chunks, all ten million entries and ten million omissions
passed through the in-process transport and committed in the client in
15.48 s wall and 18.86 s process CPU. The 637,794,895 bytes of encoded data
fit in messages of at most 286,727 bytes on this fixture. Peak RSS was
7.75 GiB including fixture creation and client assembly. These are single
samples and exclude real network transit and rendering.

A separate Linux integration run listed the ten-million-path Git fixture
and delivered the result through a test daemon and the SDK over a local
WebSocket. The client received exactly 10,000,000 entries and the omitted
body status. The test took 145.06 s including fixture setup and teardown.
It used one process for the test daemon and SDK and did not open a browser.

## Large workspace registries

The streamed registry loaded 10,000,000 workspace records in 39.17 s wall
and 71.20 s process CPU. A one-record title update took 10.20 s wall and
9.29 s process CPU and produced a 5.55 GB snapshot. Peak RSS was 14.22 GiB,
including fixture creation, the loaded registry, and the write. This was
one sample of each operation from the final implementation. The fixture
has one-quarter active records and no worktree or agent activity.

At 100,000 records, the previous implementation loaded the fixture in
174–196 ms and updated one record in 129–130 ms. The new small-file read
path took 160 ms to load it and 123 ms to update one record in a separate
run. Large reads no longer require the entire JSON source in a string.
The legacy registry rewrites the file for a single-record update.

With the path index, importing the ten-million-record snapshot into SQLite
took 106.36 s wall and 119.43 s process CPU. The first title update immediately
after the import took 760 ms wall and 444 ms process CPU. Reopening the
database and rebuilding the in-memory registry took 30.64 s wall and 38.73 s
process CPU and recovered the updated title. Peak RSS was 16.45 GiB across
fixture creation, import, update and reopen.

After reopening, a title update took 0.033 ms wall at the median of nine
samples after warm-up. An ancestor path lookup took 0.58 ms, an archive
took 0.31 ms, and a label assignment took 2.95 ms. Each of those operations
and the migration and recovery timings use one sample.

## Revision 15 revision diffs and workspace pages

The Git root-commit fixture listed paths with one combined raw and numstat
stream. A separate process listed the same one-million-path fixture using
revision 14. Both used Bun 1.4.5 and opened one patch after listing.

| One-million-path Git listing | Wall | Bun CPU | Peak Bun RSS |
| --- | ---: | ---: | ---: |
| Revision 14 | 12.44 s | 3.87 s | 990.55 MiB |
| Revision 15 | 10.82 s | 2.83 s | 840.55 MiB |

At ten million paths, revision 15 listed the full root commit in 99.63 s
wall and 23.80 s Bun CPU, with 8.53 GiB peak Bun RSS. The earlier release
sample took 124.85 s wall and 42.96 s Bun CPU with 8.14 GiB peak Bun RSS.
The ten-million figures are separate runs across revisions. RSS excludes
Git children. A separate request for one patch from the ten-million-path
root commit took 24.45 ms.

The synthetic workspace fixture requests ten rows and checks the page
order, lookahead and ten script reads. It runs the daemon directory service
with an in-memory registry and stub descriptors and scripts. Each result
uses the median of three samples after warm-up. Peak RSS includes fixture
construction and all samples.

| One-million-workspace page | Wall | Bun CPU | Peak Bun RSS |
| --- | ---: | ---: | ---: |
| Revision 14 | 2.06 s | 2.45 s | 3.46 GiB |
| Revision 15 | 1.21 s | 1.69 s | 2.68 GiB |

At ten million workspaces, the revision 15 ten-row page took 14.35 s
wall and 19.09 s Bun CPU, with 17.74 GiB peak RSS. The directory service
still projects every candidate before ranking. The benchmark excludes
storage loading, provider activity, Git and wire serialization.

## Ten-million-worktree parser

The worktree discovery harness fed ten million synthetic porcelain
records through the production parser. The streamed run took 3.51 s
wall and 8.25 s Bun CPU, with 3.98 GiB peak RSS. The buffered run took
2.66 s wall and 4.07 s Bun CPU, with 4.75 GiB peak RSS. Both timings
include generating the fixture chunks. The streamed fixture also
converts each chunk to bytes for the production stdout callback.
Neither sample runs Git or creates worktrees on disk.

A follow-up removed temporary arrays from descriptor selection and
empty-project discovery. In three sequential one-million-workspace
processes, the revision 15 runs bracketing the change took 2.22 and
2.18 s wall, while the changed path took 2.44 s. Bun CPU was 2.96 and
2.83 s in the baseline runs and 2.74 s for the changed path. Other CPU-intensive host jobs were active, so these samples establish
no request latency improvement. A bounded sorting trial was discarded
after a separate ten-million-workspace run took 18.90 s wall.

A subsequent change keeps only the fields needed for ranking and activity
aggregation before selecting the page. A ten-row page from one million
workspaces built ten full descriptors. The comparison path built one
million. In separate processes, median wall time fell from 1.94 to 1.29 s,
Bun CPU from 2.26 to 1.42 s, and peak RSS from 2.50 to 1.64 GiB. Each mode
ran three samples after warm-up and read exactly ten scripts. The fixture
uses synthetic workspaces and stub descriptor and script builders.

At ten million workspaces the full-descriptor path took 16.66 s wall and
21.92 s Bun CPU. Page-only hydration took 17.42 s wall and 23.66 s Bun CPU,
while reducing peak RSS from 23.28 to 16.69 GiB. It built ten full
descriptors. The synthetic workload still constructs one ranking row
and resolves the activity state of each workspace.

Keeping page previews synchronous and reusing status timestamps for
workspaces that stayed idle reduced the next ten-million-workspace run
to 10.57 s wall and 11.71 s Bun CPU, with 13.50 GiB peak RSS. This run
used the same synthetic fixture and request as the 17.42 s page-only
sample. Each sample is a separate process with three measured requests
after one warm-up, and both returned ten full descriptors.

Reusing the preview objects and resolving status directly from the
descriptor map reduced the next paired ten-million-workspace comparison
from 14.46 to 12.85 s wall and from 20.74 to 15.24 s Bun CPU. Peak RSS
increased from 13.03 to 13.96 GiB in that pair. In a separate
one-million-workspace comparison, the change took 1.07 s wall and 1.29 s
Bun CPU. The revision immediately before it took 1.36 and 1.46 s wall
in the runs on either side. These are medians of three requests per
process, with a single warm-up request in each mode.

Aggregating activity in a map that contains only workspaces with
contributions eliminated the per-request descriptor map from page
ranking. In the next ten-million-workspace synthetic run, the median
ten-row page took 5.80 s wall and 5.78 s Bun CPU, with 10.01 GiB peak RSS.
It still built ten full descriptors. The comparison sample above took
12.85 s wall and 15.24 s Bun CPU with 13.96 GiB peak RSS. These separate
processes used the same idle workspace fixture. Unit tests cover page
ranking and timestamps with active agents, terminals and provider
subagents.

With the default workspace sort and no text query, deferring names until
hydration removed all ten million candidate name lookups. In a paired
ten-million-workspace run, median wall time went from 6.42 to 5.97 s and
Bun CPU went from 7.19 to 6.28 s. Peak RSS went from 10.19 to 10.58 GiB.
The ten returned descriptors still contained their names. The fixture
uses a lightweight resolver that reads the display name from the record.
Tests cover name sort, cursor, and query behavior.

Keeping only the leading single-key ranking rows in a bounded buffer
changed the ten-million-workspace median from 12.77 to 5.86 s wall
and 11.60 to 6.30 s Bun CPU in two sequential processes. Peak RSS went
from 10.61 to 9.81 GiB. The earlier 5.97 s baseline demonstrates the
variation in host load. Both paths built ten full descriptors and
performed zero candidate name lookups.

An isolated ranking workload returned the newest 201 of ten million
synthetic conversations with varied timestamps. The all-candidate heap
took 1.88 s wall and 1.98 s Bun CPU. Bounded ranking took 1.49 s wall
and 1.47 s Bun CPU. Peak RSS, including fixtures, went from 3.61 to
1.64 GiB. This isolates the ranker and excludes agent filtering,
placement checks, and daemon serialization.

## Ten-million-conversation discovery

The daemon directory fixture discovered ten million stored conversations,
kept snapshot projection lazy, and checked that the selected candidate
reused its snapshot. Each row compares separate processes. RSS includes
fixture allocation. Workspace lookups are asynchronous stubs. This
measures discovery and excludes ranking, storage I/O, and wire responses.

| Workspace distribution | Wall before → after | Bun CPU before → after | Peak RSS before → after |
| --- | ---: | ---: | ---: |
| One workspace per conversation | 8.79 → 4.87 s | 14.67 → 7.08 s | 6.56 → 3.99 GiB |
| Ten million in one workspace | 1.95 → 0.58 s | 4.93 → 1.67 s | 3.18 → 1.93 GiB |

The distinct-workspace workload still made ten million lookups. Peak
concurrent requests fell from ten million to 256. The shared-workspace
workload made one lookup in both runs.

The conversation endpoint now tries a bounded prefix for large single-key
pages without text search. If candidates fail placement or request filters
and exhaust the prefix, it continues in full cursor order without repeating
candidates. The regression test exhausts the prefix with missing placements
and checks both pages.

An isolated ten-million-candidate ranking run using the endpoint's 402-row
prefix returned the newest 201 candidates in 1.55 s wall and 1.53 s Bun CPU,
versus 2.12 s wall and 2.26 s Bun CPU for the all-candidate heap. Peak RSS
was 1.64 versus 3.61 GiB, including fixture allocation. The run isolates
candidate ranking with no rejections and excludes the daemon and wire.

## Ten-million-turn SQLite history search

The baseline search fixture held ten million turns, with one prompt and
two assistant chunks per turn. Timings are medians of nine paged searches
after one warm-up per case. Fixture creation is excluded.

| Query | Wall | Bun CPU | First timer delay |
| --- | ---: | ---: | ---: |
| Common term, first 200 hits | 1.87 ms | 3.34 ms | 1.89 ms |
| Missing term, entire history | 55.10 s | 55.53 s | 1.38 ms |
| Common term, cursor ten turns from the end | 0.36 ms | 0.37 ms | 1.06 ms |

The missing-query case still visited the full transcript. The harness
verified the empty result and checked hit counts and cursor coverage in
the other cases.

A separate 500,000-turn comparison reopened the same SQLite fixture in
two processes and took the median of three samples after warm-up. It
compared the baseline with the combined search join and text scan
changes. Results were mixed.

| Query | Wall before → after | Bun CPU before → after |
| --- | ---: | ---: |
| Common term, first page | 2.49 → 0.97 ms | 3.21 → 3.39 ms |
| Missing term | 2.02 → 1.96 s | 2.08 → 1.99 s |
| Rare final-turn hit | 1.93 → 2.44 s | 1.97 → 2.42 s |
| Deep cursor | 0.26 → 0.32 ms | 0.43 → 0.32 ms |

The rare-hit regression in this pair requires a repeat before claiming
a general search improvement.

Repeating the rare final-turn search in reverse order on the same 500,000-turn
fixture took 1.53 s wall with the changes and 2.96 s at baseline. Bun CPU was
1.58 and 2.99 s respectively. The two pairs disagree on which path is faster,
so the rare-hit result remains inconclusive.

## Batched timeline writes

Seeding one million turns in batches of 1,000 through the durable SQLite
timeline took 75.41 s wall and 66.61 s Bun CPU before reusing the last source
range within the transaction and checking assistant identity before querying
continuation coverage. With both changes it took 68.38 s wall and 48.85 s Bun
CPU. Peak RSS moved from 98.24 to 91.91 MiB. Each timing is one process with a
fresh database on the same local filesystem and excludes teardown.

On the preserved ten-million-turn database, the active-sequence join and
lower-cost text scan reduced the missing-query median from 53.10 to 41.40 s
wall and from 53.70 to 41.06 s Bun CPU. First timer delay was 1.77 ms before
and 1.78 ms after. The two processes each ran three measured samples after
warm-up, with no reseeding between them.

### Trigram index trial

On the 500,000-turn ASCII fixture, building a separate contentless index
over one million messages took 16.82 s wall and 4.48 s Bun CPU and used
41.25 MiB on disk. Query medians were 1.53 ms for the common first page,
0.027 ms for a missing term, 0.91 ms for a rare final-turn hit, and 0.32 ms
from the deep cursor. Queries still hydrated and verified matching
candidates with the daemon's history matcher.

On the ten-million-turn ASCII fixture, building the index over 20 million
messages took 421.25 s wall and 103.53 s Bun CPU and used 858.0 MiB on disk.
Median queries took 1.82 ms for the common first page, 0.037 ms for a miss,
234.78 ms for the rare final-turn hit, and 1.78 ms from the deep cursor.
Each query used three measured samples after warm-up. For the same preserved
fixture, the paged production scan took 41.40 s for a missing query.

On the separate 500,000-turn fixture with unique deterministic assistant reply
suffixes, building the index took 59.35 s wall and 10.17 s Bun CPU and used
106.38 MiB. Median indexed queries took 2.26 ms for the common first page,
0.033 ms for a miss, 4.15 ms for the rare final-turn hit, and 0.81 ms from
the deep cursor. The paged scan took 1.58 s for a miss and 1.70 s for the
final-turn hit on the same fixture. This varied fixture and the repeating
fixture ran in separate processes.

Seeding the varied fixture at ten million turns through the durable timeline
took 739.32 s wall and 662.42 s Bun CPU. The closed source database used
10.95 GiB, and the seed process peaked at 100.77 MiB RSS. This measures
fixture creation with streamed assistant chunks. It excludes indexing and
search.

With 32-page transactions, indexing the 20 million projected messages in
that fixture took 696.60 s wall and 275.66 s Bun CPU. The index used 2.09 GiB.
Median queries took 5.41 ms for the common first page, 0.121 ms for a miss,
318.63 ms for the rare final-turn hit, and 2.62 ms from the deep cursor.
All queries validated their results through the existing history matcher.
The production paged search took 40.53 s wall and 39.72 s Bun CPU for
the same missing query, with a 1.69 ms first timer delay. It ran in a
separate process with three measured samples after warm-up.

For a near miss whose words appear in every varied assistant reply in the
wrong order, skipping Markdown parsing on plain single-line replies reduced
the ten-million-turn scan median from 43.74 to 34.26 s wall and from 47.22
to 35.42 s Bun CPU. The first timer fired after 1.41 ms before and 1.22 ms
after. Both processes verified zero matches with three samples after warm-up.

The deletable FTS5 variant used 2.15 GiB on the same varied fixture. It
verified rollback and replacement of one projected reply, then physically
deleted 18 million entries to model a 90% rewind. A replacement took
0.135 ms and the delete took 162.11 s. The measurements exclude updating
the source timeline and any later WAL checkpoint or compaction.

A fixed trigram bitmap per source page built in 37.91 s wall and used
229.11 MiB. It returned a common first page in 1.68 ms, a miss in 67.09 ms,
and a deep-cursor page in 0.13 ms. The rare final-turn query took 23.93 s
because trigrams from different rows admitted many pages.

Keeping prompt and reply bitmaps separate built in 40.65 s and used
458.20 MiB. The rare query fell to 8.98 s and fetched 10,088 source pages.
The miss fetched no source pages and took 118.25 ms to scan the larger
index. Both variants returned the same verified results as the matcher.

Compact per-role Bloom filters with five-character substrings for longer
terms built in 44.08 s wall and used 171.73 MiB. The rare query fell to
797.95 ms across 816 source pages. The missing query took 68.37 ms and
read 17 false-positive pages, with zero confirmed matches. The common
and deep-cursor queries each read one source page and took 1.17 ms and
0.058 ms respectively.

The daemon's integrated SQLite experiment learns full source pages while
serving a search. On a copy of the ten-million-turn varied fixture, its first
missing query took 47.02 s and cached 39,062 page filters with 152.59 MiB of
bitmap payload. A warm miss initially took 570 ms. Reading consecutive
cached pages in groups of up to 64 reduced that median to 96.18 ms and
reduced the warm rare query from 1.18 s to 745.67 ms. The warm missing
query's first timer fired after 1.12 ms. Results were checked by the same
matcher, and the SQLite tests cover append, rewind, and replacement.
A fresh run on the final batched implementation took 48.25 s to learn
the filters and 105.84 ms median on subsequent misses. The uncached
production scan on the same fixture took 40.53 s.

On the same varied fixture, committing 32 source pages per transaction
reduced build time from 59.35 to 28.48 s wall and from 10.17 to 7.24 s Bun
CPU. Index size moved from 106.38 to 107.11 MiB. All four search cases
returned the same verified results.

On the repeating ten-million-turn fixture, 32-page transactions reduced
build wall time from 421.25 to 313.19 s. Bun CPU rose from 103.53 to
107.92 s and disk use rose from 858.0 to 873.2 MiB. All four indexed
queries returned the same verified results.

The trial covers the completed, unmodified fixture. It does not yet measure
index maintenance during appends or rewinds, or fallback for arbitrary
transcripts and short queries.

A small in-memory compatibility probe checked ASCII terms against projected
rows with a Kelvin sign, embedded carriage return, NUL, Markdown formatting,
entities, and malformed UTF-16. Candidate filtering followed by the existing
matcher preserved its results for all ten queries. Filtering raw source rows
before projection changed an assistant result because projection merged two
adjacent rows. An index must key the same projected messages the scan searches.

## Ten-million-worktree Git metadata routing

The fixture routes 500 private index updates over ten million registered
synthetic worktrees with distinct private Git directories. After the first
batch, reusing the ownership index reduced median wall time from 16.76 s to
2.41 ms and Bun CPU from 17.46 s to 2.79 ms. The first batch rose from
18.03 to 23.50 s. Whole-process peak RSS, including fixture allocation, fell
from 16.19 to 12.11 GiB. Each source ran three timed batches in its own
process. The Git observation suite also checks routing to a worktree
registered after the cache was populated.

A later v0.20.0 trial maintained the index as worktrees registered, moved, or
detached. It also indexed main-checkout ownership and removed per-checkout
arrays when matching refs. Each pair used independent processes and the same
ten-million-worktree fixture.

| Routing workload | First batch before → after | Repeated median before → after | Registration before → after |
| --- | ---: | ---: | ---: |
| 500 private index updates | 12.52 s → 7.51 ms | 9.87 s → 3.54 ms | 7.93 → 32.36 s |
| Main index update | 15.67 s → 2.38 ms | 19.24 s → 0.081 ms | 8.73 → 42.48 s |
| Local ref matching only | 1.98 → 1.25 s | 2.22 → 1.18 s | 19.39 → 11.58 s |

The local-ref fixture bypasses index setup and still scans Git facts. Its
registration timings reflect process variation. For the private and main
index cases, registration includes building the incremental index. Peak RSS
fell from 17.66 to 6.80 GiB for private routing and from 20.77 to 6.80 GiB for
main routing, including fixture allocation. The Git observation suite passed
all 54 tests on the incremental variant.

A second paired run removed the separate owner-to-path map and kept the
previous path on the registered workspace. Private index registration took
14.82 s with the second map and 14.37 s without it. Peak RSS fell from
6.81 to 5.79 GiB. The first private batch was 2.77 → 2.70 ms and the repeated
median was 0.80 → 1.11 ms. The compact main-index fixture registered in
14.87 s, routed its first update in 0.75 ms, and had a 0.009 ms median.
All 54 observation tests passed on the compact version.

## Chat Find with ten million matching messages

First reveal requested one page and took 0.17 ms after debounce. Previous
from the first match requested 49,999 additional pages and took 1.17 s
median after that first page. The backward run peaked at 2.25 GiB RSS
and verified both the final selection and the full ten-million count.
These in-process timings exclude the cost of network requests, daemon
search, and browser rendering.

On v0.20.0, avoiding match-list copies during ordinary reveals and tracking
the accumulated occurrence count cut backward-wrap median time from 612.66
to 387.63 ms. Peak process RSS fell from 2.84 to 2.45 GiB. Both variants still
made 49,999 additional requests and verified the exact final match and
count. The model's 16 navigation tests passed with the change.

Backward wrap now requests up to 4,096 results per page. With ten million
matches, the first reveal still requested one 200-result page, and the
wrap fell from 49,999 to 2,442 additional requests and from 469.27 to
286.15 ms in-process. With 100,000 matches and a simulated 5 ms delay per
request, the wrap fell from 499 to 25 requests and from 2.53 s to 131 ms.
Both modes checked the exact last match and count. The legacy-host case
still works when the host ignores the larger page size.

## Concurrent searches of one ten-million-turn history

With the SQLite page cache warm, independent searches for the same missing
query took 103 ms for one caller, 1.42 s for 16, and 12.86 s for 128. Sharing
the scan for identical in-flight requests reduced the 16- and 128-caller
bursts to 124 ms each, with one underlying scan in both cases. At 128
callers, the first timer delay fell from 15.40 to 1.33 ms. Each burst
verified every response. Cancellation tests cover a caller leaving while
another is waiting and abandonment of a scan with no remaining callers.
On separate cold copies, the 16-caller burst fell from 90.40 to 62.86 s
while learning the page filters. Its next warm burst fell from 1.46 s
to 123 ms.

In the warm run with 128 distinct missing queries, reusing the immutable
SQLite page masks reduced median burst wall time from 12.03 s to 795 ms
and CPU time from 13.61 s to 998 ms. The first timer delay fell from
22.37 ms to 1.51 ms. The run checked all 128 responses and still performed
128 independent searches.

## Selecting an open tab

| Tabs in one pane | Normalize before focusing | Reuse normalized layout |
| ---: | ---: | ---: |
| 1,000 | 0.149 ms | 0.003 ms |
| 10,000 | 1.742 ms | 0.016 ms |
| 100,000 | 27.738 ms | 0.189 ms |

These Bun medians isolate the layout focus operation and verify each selected
tab. The timing excludes browser rendering, focus history, and persistence.

Focus history also reuses the open-tab membership index while the pane's tabs
stay the same. The focused-tab check passed on every iteration.

| Tabs in one pane | Rebuild membership median | Reuse membership median |
| ---: | ---: | ---: |
| 10,000 | 0.248 ms | 0.00254 ms |
| 100,000 | 5.779 ms | 0.00083 ms |
| 1,000,000 | 189.034 ms | 0.00114 ms |

This run alternates between two focused tabs. It compares the membership cost
with a fresh tab ID array on each iteration against repeated focus on one array.
The reused timings exclude the initial index build.

Resolving a tab's pane now uses that same membership index when available.
For a lookup near the end of a one-million-tab pane, the median fell from
4.85 ms to below 0.001 ms. The index build took 207 ms in this run. A lookup
before focus history has built the index still scans the tab ID array.

With sparse history, the pane now checks just the IDs it needs. In the
million-tab benchmark, the first focus near the end of the pane took 4.24 ms,
replacing the 207 ms full index build. A repeated lookup for an already checked
ID remained below 0.001 ms. The production browser profile with 1,000 saved
layouts measured median renderer task times of 3.1 ms for pointer movement,
83.9 ms for chat switching, and 93.3 ms for workspace switching.

## Saving one changed workspace layout

Each saved workspace has eight tabs. The benchmark changes one focused tab per
write and checks the serialized value. Times include validation and JSON
encoding.

| Saved workspaces | Full validation and encoding | Cached validation | Cached validation and encoding |
| ---: | ---: | ---: | ---: |
| 1,000 | 7.58 ms | 1.81 ms | 0.50 ms |
| 10,000 | 90.81 ms | 43.71 ms | 8.45 ms |

The existing JSON format is preserved. Assembling and writing the complete
snapshot still grows with the catalog.

The browser run with 1,000 additional saved layouts recorded median renderer
task time of 67.7 ms for chat switches and 85.4 ms for workspace switches after
both caches. The earlier run recorded 83.9 ms and 93.3 ms. Each run sampled
four switches of each kind, so these figures describe the runs rather than a
stable speedup estimate.

A Chromium CPU profile of the same workload attributed 34 ms of sampled time
to synchronous local storage writes and 50 ms to transcript layout checks across
the interaction sequence. Filtering unrelated hosts before walking their tabs
and skipping empty transcript measurements left the small-run switch medians
around 62 ms for chats and 83 ms for workspaces.

Browser layout saves now coalesce for up to 48 ms and flush on page exit.
The production CPU trace places the sampled layout storage writes in the
deferred callback, outside the navigation stack. On the 1,000-layout fixture,
the browser run recorded 60.2 ms median renderer task time for chat switches
and 77.4 ms for workspace switches. The preceding run recorded 61.6 ms and
83.3 ms. The browser still writes a full snapshot, and a forced browser kill
can lose a layout change that has yet to flush.

Workspace catalog projection now waits until a queued write is flushed.
Superseded snapshots never walk the catalog, and a regression test verifies
that successive snapshots reuse the same catalog when only metadata changes.
The next run with 1,000 saved layouts sampled median renderer task times of
46.0 ms for chat switches and 73.1 ms for workspace switches. There were
four samples per action, so repeat runs are needed to estimate the speedup.

A focus-only transition now skips the open-chat observer's workspace scan.
The regression test verifies that a focus switch does not read another
workspace's layout and that closing a tab still publishes the updated IDs.
With 1,000 cached layouts on the active host, paired production browser runs
sampled chat switching at 46.1 ms before and 47.1 ms after, and workspace
switching at 67.2 ms before and 76.9 ms after. These four-sample medians did
not show an end-to-end speedup. This workload uses
`PASEO_SIDEBAR_INTERACTION_LOCAL_LAYOUTS=1` in the updated fork harness.

## Reusing workspace tab descriptors across focus changes

On a synthetic pane with 100,000 tabs, deriving descriptors from a fresh
tab array took a median 17.67 ms. Reusing its tab array and pane order took
0.00033 ms per focus change after the first pass. The benchmark verifies the
active tab on every sample.

The production browser fixture with 1,000 same-host saved layouts sampled
median renderer task times of 2.1 ms for workspace pointer entry, 38.7 ms for
chat switching, and 61.8 ms for workspace switching. The preceding browser
run measured 47.1 ms and 76.9 ms for the switches. Each switch median came
from four samples. This run predates the project-mode projection change.

Project grouping now skips enumeration of the workspace entry map. Its
regression test fails on any enumeration in project mode. The next browser
run sampled 3.0 ms for pointer entry, 40.9 ms for chat switching, and 69.9 ms
for workspace switching. Changes of this size across four samples do not
establish a speedup for the complete browser interaction.

## Conversation paging at 100 million records

`bun benchmarks/conversation-pages.ts 100000000 --bounded` took a median
13.29 s of wall time and 13.23 s of process CPU to select the first 200
conversations plus the next-page probe. Peak process RSS was 16.68 GiB,
including the synthetic in-memory fixture. This measures the pager's
bounded ranking pass in isolation. The daemon also has candidate discovery
and filtering costs, which are outside the benchmark.

Active-scoped requests now pass workspace IDs to indexed conversation discovery
and resolve project placement only for page candidates. A synthetic directory
with one million conversations in as many workspaces took 347.2 ms to discover
every conversation and 0.78 ms to discover conversations in 100 requested
workspaces. With 100 million logical conversations and workspaces, the scoped
path took 0.91 ms and issued 100 workspace lookups. The fixture generates only
selected rows for scoped reads. These measurements exclude storage startup,
active-workspace enumeration, and ranking in the daemon.

For pages after a cursor, bounded ranking now applies the cursor during the
ranking scan and reads each sort key once on the common path. Previously the
cursor filter allocated an array of eligible rows and each eligible sort key
was parsed again. The synthetic one million-row midpoint page took 216.3 ms
before and 142.6 ms after, using a 402-candidate prefix for a 200-row page.

At 100 million rows, the same midpoint page went from 21.39 s to 13.73 s
median wall time and from 18.17 GiB to 16.90 GiB peak process RSS, including
the fixture. The new path still reads every candidate in this benchmark.

## Active workspace reads with deep archives

With one million SQLite-backed conversations in one workspace and 32 active,
the median active workspace lookup took 99.87 ms before and 0.0032 ms after
adding the in-memory index. The measured lookup starts after loading the
catalog. Catalog startup still reads the full stored history.

With ten million SQLite-backed conversations and the same 32 active rows, the
indexed lookup took 0.0058 ms median. Reopening and loading the catalog took
33.16 s, with 7.41 GiB peak process RSS. These startup figures include the
whole catalog and expose a separate scaling limit.

An additive SQLite migration moves the startup recovery, unassigned-record
check, and scoped reads onto disk indexes. With ten million pre-seeded rows,
opening the indexed catalog took 1.49 ms, recovery took 0.29 ms, and the
unassigned-record check took 0.08 ms. The process peaked at 306 MiB during
reopen. A 32-row workspace lookup took 0.18 ms median on this cold store.
This run preceded the addition of the workspace prompt-time index. The
one-time index migration and full daemon startup are outside the timed
catalog reopen.

Reading the latest prompt for every workspace now seeks to each workspace's
leading index entry. With one million conversations in one workspace, this
read went from 3.17 s with catalog hydration to 0.034 ms. Global reads still
scale with the number of workspaces returned, and can read additional
entries when the newest prompts belong to excluded live agents.

## Provider session lookups

A cold lookup of one previous session across one million SQLite-backed
conversations fell from 4.25 s to 0.216 ms. The fixture has one current and
one previous provider session per conversation. The old path loaded and
scanned the catalog. The new SQLite index returns the matching record
directly. These are single samples from separate runs. Opening the database
and constructing the fixture are outside the lookup time. The one-time
migration builds the index from stored records. Older daemon writes update
the same index through SQLite triggers.


## Sparse workspace queries

With a prebuilt set of one million requested workspace IDs, a catalog of
one million records, and 32 active conversations in one matching workspace,
the cold storage read fell from 5.68 s to 35.98 ms. Each figure is one
sample. The new path uses a bounded probe of the active SQLite index before
reading candidates, then preserves the caller's workspace order. It still
walks the supplied ID set when needed for that ordering. Constructing the
requested set and starting the daemon are outside the measured interval.


## 100 million-record catalog reopen

The fixture seeded 100 million SQLite conversation records in 759.53 s.
Only 32 were active and all belonged to one workspace. With the startup and
prompt indexes already present, the cloned database reopened in 1.95 ms
and peaked at 105.5 MiB RSS through initialization. Restart recovery took
0.38 ms, the unassigned-record check 0.56 ms, the 32-row active workspace
lookup 0.317 ms median, and global prompt recency 0.376 ms. A row-count
verification ran outside those timings.

The original seeded database also exercised a provider-handle index upgrade.
That reopen, including the migration, took 64.97 s and peaked at 384 MiB
during initialization. On that run, the same workspace read took 0.144 ms
median and global prompt recency took 0.064 ms. These are separate runs on
one fixture and file caches may be warm. Neither measures end-to-end daemon
startup or a catalog with 100 million active conversations.

## Daemon execution ownership

A cold lookup for one daemon execution across one million SQLite-backed
conversations went from 2.82 s to 0.148 ms in paired single-sample runs.
The old path hydrated the entire catalog. The owner index now looks up the
daemon and execution IDs directly. Fixture creation and the one-time index
migration are outside the lookup timing.

## Open one Git patch among 100 million paths

A synthetic root commit referenced the same 10,000-file subtree from 10,000
directories. Opening the final path's one-line patch took 46.09 ms. A second
run with attributes took 39.26 ms. Each timing is a single sample, and the
difference between the runs is not a measured effect of enabling attributes.
The fixture exercises path lookup and patch rendering without materializing
an entire change list or writing 100 million physical files.

For a non-root commit, opening one modified file among one million changed
paths fell from 14.94 s to 14.22 ms. With 100 million changed paths, the
new path took 19.26 ms. The fixture uses shared Git trees and two commits
with different blob contents at every path. These are single-sample timings.
Ordinary modifications now use a literal pathspec for the change list and
reuse the resolved commit and parent. Additions, deletions, and type changes
can still take the full comparison path to preserve rename detection.

## Selected child activity across 100 million descriptors

A disk-backed timeline held 100 million persisted child descriptors for one
parent. The activity lookup requested 12 specific IDs and verified each
returned descriptor. Median wall time was 0.034 ms and median process CPU was
0.066 ms across nine samples after one warmup. The fixture bulk-seeded the
database outside the timed interval. This measures selected child reads.
Listing every child and ingesting provider events were outside this run.

## Open one rename in a large commit

The fixture changes every path in a shared Git subtree and renames one
additional file. At one million unrelated modifications, opening that
rename took 20.85 s before and 0.55 s after. At ten million modifications,
the new path took 4.50 s. These are individual samples. The daemon now
uses Git's global pairing, suppresses unrelated modified entries in its
output, and reads line counts and patch content only for the selected pair.
A 100 million-modification run hit the benchmark's 24 GiB memory cap while
Git was computing global rename pairing. The single-file rename path still
depends on Git's full comparison.

The next revision checks whether the commit has only one possible rename
pair by comparing distinct old and new subtree IDs. It skips identical
comparisons and leaves the final pairing to Git. The one-million and
ten-million change fixtures took 22.73 ms and 29.26 ms. Three runs at
100 million changes took 42.44, 61.27, and 64.00 ms. The previous
implementation hit 24 GiB before returning. The largest child process
in the 61.27 ms run peaked at 145 MiB RSS, including fixture setup.
Identical subtrees are deliberately shared in this fixture. Competing
rename candidates and wider sets of distinct changed subtrees can still
trigger Git's global comparison.

With 32 identical-content rename pairs competing for sources and destinations,
opening the selected rename among ten million unrelated modifications fell
from 3.35 s to 30.11 ms. With 100 million unrelated modifications it took
50.42 ms under the same 24 GiB limit. Each figure is a single sample on the
shared-subtree fixture. The bounded scan passes the complete candidate set
to Git, including files in added or removed directories. It falls back to a
global comparison for type changes and when the scan or pathspec reaches
its limit. A regression test compares Git's pairing for identical-content
renames with the full comparison.

The next pass separated Git's raw rename pairing from patch metadata and
raised the scan limit to 512 candidate paths. With 256 edited renames and
ten million unrelated changes, opening the selected patch fell from 2.69 s
to 41.50 ms. The same selected patch took 68.42 ms with 100 million unrelated
changes. These single samples verify both the rename and its changed hunk.
The fixture uses distinct contents for each rename source and modifies one
line at the destination, so Git exercises similarity matching. A 257-pair
fixture with one million changes exercised the global fallback in 287.58 ms.

Opening 16 different edited rename patches concurrently among 100 million
unrelated changes took 3.21 s before and 1.03 s after sharing overlapping
commit resolution and bounded rename pairing. This fixture contains 256
edited rename pairs and checks every requested file and hunk. The final
implementation also skips identity probes used for subscription reuse when
opening a one-shot commit patch. Single-file latency in the updated
implementation was 64.04 ms. These are single samples, and each individual
file still needs a patch read.

Combining rename metadata and the patch in one Git command cut the same
16-file benchmark from 1.03 s to 89.38 ms, with an 84.80 ms repeat. One
edited rename took 61.08 ms. Every run checks all requested paths and
hunk counts. Large or unrecognized combined output falls back to separate
metadata and patch reads, and the patch byte limit still applies.

## Concurrent root-commit patch reads

Opening 16 different patches in the synthetic 100 million-path root commit
took 34.85 ms before and 29.02 ms after combining metadata and patch output.
A separate Git Trace2 check counted 32 diff invocations before and 16 after.
These are single samples, and the one-file runs varied from 16.95 to 18.48 ms.
The same parser now retains metadata from oversized combined output when the
header is complete and the patch exceeds its byte budget. A regression test
checked that a root patch above 20 MiB keeps its exact addition count and
returns the omitted-body status.

## Concurrent modified file reads in non-root commits

Sixteen modified file opens in the 100 million-change fixture took 32.70 ms
before and 28.24 ms after bundling the scoped patch with its metadata.
Separate Git Trace2 runs counted 32 diff invocations before and 16 after.
A three-run check with 16 edited rename opens on the same fixture recorded
median times of 71.75 ms before and 71.25 ms after. The scoped patch can
be discarded when Git finds a rename partner elsewhere, so those samples
do not establish the cost for very large individual renames. The regression
test also verifies exact addition counts and an omitted body for an
over-budget modified patch.

## Opening large known renames

The checkout UI now sends an optional rename hint for files the commit list
already marks as renamed. When a bounded Git comparison confirms the pair,
the daemon skips building a provisional added-file patch. Four concurrent
edited renames of roughly 8 MiB apiece took 297.59 ms without the hint
and 270.76 ms with it. These are medians of three alternating runs on the
100 million-change fixture. Each run checks the requested path and its edited
hunk. Missing or stale hints still use the ordinary comparison, and global
rename detection remains available for larger candidate sets.

## Source reads for patch highlighting

Opening four edited plain-text renames of about 8 MiB each in the 100
million-change fixture fell from 204.51 ms to 150.58 ms median. The
highlighter now checks the language and diff line lengths before loading
Git source context. The three paired runs used the rename hint and verified
the selected patch hunks.

A separate experiment that lowered the Git blob output cap made the large
TypeScript fixture slower because it triggered extra per-file reads. That
change was reverted. A final TypeScript check took 231.20 ms, compared
with 229.41 ms median in the three baseline runs.

Checking object sizes before reading likely oversized TypeScript sources
reduced the median from 227.14 ms to 165.87 ms across three alternating pairs
of runs. Each run opened four concurrent edited renames of about 8 MiB each
with the rename hint on the 100 million-change fixture. Late or wide hunks
trigger a Git object-size check, and blobs above 768 KiB use reconstructed
hunk context. Git Trace2 recorded four size queries and zero blob-content
batch queries on the large fixture. The small edited-rename fixture used
four blob-content batch queries and zero size queries.

## Token lookup for line-dense source files

Reading token arrays by line number removes the two full-source maps
previously built after highlighting. The benchmark changes one line at
the end of a 100,000-line TypeScript source and asserts the removed and
added line tokens. Median highlighting time fell from 42.14 ms to 28.56 ms
across ten alternating runs per version after one warmup. The fixture
uses blank lines to isolate per-line bookkeeping.

## Pointer entry and navigation in production Chromium

With 100 workspaces, eight chats, and 1,000 cached layouts on the same
host, median renderer task times were 3.86 ms for workspace pointer
entry, 19.64 ms to open a workspace menu, 57.09 ms to switch chats, and
87.56 ms to switch workspaces. The two switches spent medians of 28.05 ms
and 64.45 ms in scripting. These are 12 pointer samples and four samples
per other action.

The expanded harness also moves the pointer over four chat tabs without
clicking. On an eight-workspace fixture, its 12 chat pointer samples took
7.27 ms median and 15.97 ms maximum in renderer tasks, including median
scripting time of 4.01 ms. These samples use Chromium and measure
renderer tasks around the input dispatch. They do not measure time to
present the frame in the desktop WebView.

## Browser-wide input timing

The first 33 completed scenarios of the production Chromium sweep recorded
1,730 trusted events in 439 spec/event/target groups, including 38 click
groups. The Playwright inventory lists 1,353 browser tests. The generated
report compares recordings with that inventory and retains missing,
failed, and empty cases.

For example, seven Settings clicks in the ACP provider catalog scenarios
had a median of 6.2 ms from event timestamp to capture and 65.1 ms to the
next animation frame callback, with a maximum of 140 ms to the callback.
This is a two-worker exploratory run. Events from a move and a click can
share a frame, and the callback can precede paint. Repeat slow groups with
isolated input and explicit outcome checks before attributing the cost.

## Moving onto a chat tab's close button

Close-button hover now updates the individual tab. Previously, enter and
leave updated workspace state and rebuilt tab descriptors across the
workspace. In production Chromium with eight workspaces, eight chats, and
1,000 cached layouts, 12 samples per transition measured these renderer
task times.

| Pointer transition | Before median / max | After median / max |
| --- | ---: | ---: |
| From tab body onto close button | 7.99 / 15.75 ms | 3.84 / 5.53 ms |
| From close button back to tab body | 8.23 / 13.56 ms | 4.01 / 6.39 ms |

These were single before and after runs. Renderer task time includes
browser work and does not measure when the desktop presents the frame.
The targeted browser run passed 14 scenarios, including Explorer,
terminal close after rename, and agent tab rename.

## History navigation and page projection

History pages now project directly into UI rows, without building the
pending-permission index used by the live agent directory. The batch
sets the host label during that projection. The screen reuses unchanged
rows and skips sorting the first page a second time.

In a local Node/Vitest microbenchmark with 40 mock hosts returning 200
entries each, median batch projection fell from 9.75 ms to 5.20 ms.
There were 20 alternating samples per version after five warmups. Each
sample checked the returned count and cross-host ordering.

The production Chromium profile now waits for a known History row after
the click. With eight workspaces and eight chats, the first opening took
65.74 ms in renderer tasks and 65.61 ms in automation wall time. Three
cached openings had medians of 53.84 ms and 53.68 ms, respectively.
These are post-change UI measurements. The projection microbenchmark
does not establish a browser navigation speedup.

## History date-section classification

History computes date cutoffs once per grouping pass and compares each row's
timestamp directly. In Bun with America/New_York local time, classifying
100 million dates took 13,217 ms before and 454 ms after. The benchmark
cycles through 1,024 input dates and counts every bucket. The baseline
uses a fixed clock reference and reconstructs date boundaries per row.
Both versions returned identical bucket counts.

A separate assertion compares every calendar day in 2026 and the prior
35 days under UTC, America/New_York, Australia/Lord_Howe, Pacific/Apia,
and America/Santiago. The Chromium sidebar profile and both desktop and
mobile History search scenarios passed. The classification benchmark
measures CPU work inside grouping and uses a small set of repeated
timestamps.

## Opening desktop Settings

The sidebar, keyboard shortcut, and Command Center open General directly on
desktop. Compact layouts still open the Settings index. The browser harness
now times the Settings click until the Language control is visible.

In a same-session production Chromium comparison with eight workspaces and
eight chats, repeated opens had 12 samples per path after two warmups.
Direct entry took 63.22 ms median automation wall time and 63.34 ms median
renderer task time. Entry through the redirect took 75.94 ms and 75.79 ms,
respectively. Separate cold runs varied substantially. The paired
comparison used a temporary route switch that was removed after the run.
Five targeted browser scenarios and 69 routing and shell-action tests
passed.

## Inserting a new workspace tab

Tab creation checks the preferred ID before constructing a set of all
occupied IDs. It also skips the insertion-anchor scan when appending and
only searches for a fallback pane when the requested pane cannot accept
the target. The benchmark verifies the created tab's identity and focus
and checks allocation when a sheet reserves a collision suffix.

| Existing tabs in synthetic pane | Before median | After median |
| --- | ---: | ---: |
| 100,000 | 24.51 ms | 11.68 ms |
| 1,000,000 | 293.94 ms | 102.02 ms |

These are seven alternating Bun samples per version after two warmups.
The app still copies and normalizes the modified pane on insertion.
The Chromium harness now samples the Agent menu click until the draft
and composer are visible. That took 142 ms in one post-change sample
with eight workspaces and eight existing chats. The microbenchmark does
not establish a speedup for the complete browser action.

### Reusing existing tab records during insertion

The next change normalizes the incoming tab and retains the existing
records in a previously normalized pane. The modified pane still copies
its tab array and rebuilds the ID array. Seven alternating Bun samples
per version after two warmups compared the change with revision 33.

| Existing tabs in synthetic pane | Revision 33 median | With record reuse |
| --- | ---: | ---: |
| 100,000 | 9.39 ms | 3.12 ms |
| 1,000,000 | 112.98 ms | 44.30 ms |
| 10,000,000 | 901.69 ms | 391.94 ms |

All 186 layout-store tests and three targeted Chromium scenarios passed.
On the small browser fixture, the single new-chat action took 157 ms
in automation wall time. The synthetic insertion improvement did not
show an end-to-end benefit on that sample.

## Project New Workspace action

Project rows now reveal their trailing actions without the 60 ms web hover
timer. The New Workspace icon's visibility controls hit testing and keyboard
focus, while loading controls whether it accepts a press. A production
Chromium trace had captured a click on the old control without any navigation.
All three targeted composer tests passed after the change, including the two
that had failed on an isolated rerun.

On the eight-workspace fixture, four action reveals had a median automation
wall time of 14.25 ms and median renderer task time of 11.37 ms. One click
through to the visible New Workspace form took 193.81 ms in automation wall
time. These are post-change samples, and automation wall time includes the
Playwright visibility checks.

## Opening New Workspace with its project picker closed

The closed picker leaves its option list and lookup table empty and subscribes
only to the selected project's icon. It builds the options on first open and
reuses them on subsequent opens while the project list is unchanged.

With 100,000 synthetic projects, the closed-picker mount in a Node/Vitest
profile fell from 75.55 ms to 5.26 ms median. Nine samples per version
alternated after two warmups and verified the initial project and option
count. This profile measures the hook mount, excluding rendering the complete
form and waiting for icon requests. The open picker still prepares all
eligible options and icon targets.

The targeted Chromium run passed five scenarios. Its single New Workspace
sample took 176.94 ms from click through the visibility check on the
eight-workspace fixture. That sample does not establish an end-to-end speedup.

## Preparing large combobox option lists

Empty-query option preparation now returns the original array for ordinary
ordering. A custom option uses concatenation, and above-search ordering
uses one reversal. The old empty-query implementation passed every row as
an argument to `push` and threw a RangeError with one million options in Bun.

Preparing an empty-query list of 100 million entries took 0.22 ms in the
Bun harness, after the test allocated the input array. The test repeats
shared records, checks the same array is returned, and verifies its length
and endpoints. The measurement covers preparation for unchanged ordering.
It excludes text search, reversing order, icon lookups, and drawing rows.
All 58 targeted option, keyboard, and browser tests passed.

## Desktop project picker rendering

The desktop web project picker windows large lists and loads icons through
mounted rows. The form keeps its selected icon available while the picker
is closed. Keyboard navigation keeps the active option mounted and scrolls
to distant selections.

In a Chromium combobox fixture with 2,000 options, six alternating samples
per version after one warmup measured 718.65 ms median before and 46.30 ms
with windowing from the click through the first option appearing. Mounted
rows fell from 2,000 to 13 on every sample. The separate 10,000-option
browser test verifies that fewer than 50 rows mount and that keyboard
selection works around option 9,000. A separate run with 100,000 options
passed the same checks around option 90,000. Four production browser scenarios
covered project-picker entry and retaining the selected project across hosts.

The comparison uses synthetic options and excludes real icon response time.
Search still reads the full option catalog. Native and compact pickers
still mount their ordinary lists.

## Refining a combobox query

With one million options, the Bun benchmark measured the following median
scoring and sorting times. It uses four measured runs after warmup and
asserts that both implementations return identical ordered option IDs.
The comparison uses the current protocol implementation for both versions.

| Query | Matches | Previous | Updated |
| --- | ---: | ---: | ---: |
| release | 10,000 | 487.70 ms | 467.48 ms |
| release 4 | 3,439 | 503.05 ms | 8.34 ms |
| release 41 | 523 | 522.54 ms | 3.15 ms |
| release 415 | 37 | 511.01 ms | 0.40 ms |

An appended query scores the previous matches and tokenizes the query once.
Deleting or replacing a query, or changing the option array, can require
scanning the full catalog. These timings exclude rendering and input dispatch.

## Browser action sweep checkpoint

A production Chromium checkpoint recorded 761 of 1,353 scenarios, with
53,495 trusted events and 53,147 next-frame samples across 13,042 groups.
The report flagged 592 unrecorded scenarios, 51 failed scenarios, 10 with
no trusted event, and eight with events but no next-frame timing.

Among clicks with at least five samples, these groups had the highest
next-frame p95 at this checkpoint.

| Action | Scenario file | Samples | Next-frame p95 |
| --- | --- | ---: | ---: |
| Open New Workspace | new-workspace-entry.spec.ts | 8 | 300.7 ms |
| Open new Agent tab | creation-idempotency.spec.ts | 9 | 288.8 ms |
| Select a file in the explorer | file-editing.spec.ts | 15 | 284.6 ms |

Each group needs an isolated repeat with a visible outcome assertion.
Results include samples from failed scenarios and can reflect contention
during the sweep.

## New Workspace click to visible controls

A production Chromium profile with eight workspaces and eight chats observed
the project picker trigger on the first animation frame where it was visible.
The first click took 97.7 ms and three repeat clicks took 76.5, 60.0, and
68.3 ms. Renderer scripting for the first click took 109.3 ms across the
longer automation measurement interval. These samples preceded the picker
changes below and were collected while the full suite was running.

The closed existing-worktree picker now skips building its option list.
Opening it builds a path lookup once, so rendering a row no longer scans
all worktrees. The closed ref picker also skips filtering its branch or
pull request list. The screen still prepares the selected ref and supporting
catalog data. The changes remove specific passes over those catalogs.

A targeted single-worker production Chromium rerun passed all 62 scenarios
in the New Workspace entry, creation idempotency, and file editing specs.
The click-to-next-frame p95s were 278.3 ms for the global New Workspace
button (8 samples), 175.7 ms for the Agent menu item (9 samples), and
47.8 ms for the file row (15 samples). The broad run continued on a separate
worker, and the three groups vary by scenario and starting state.

A follow-up New Workspace profile on the updated code observed
224.2–327.2 ms to visible project controls. The same run also saw median
repeat Settings renderer time rise from 70.9 to 213.5 ms. Both profiles
ran alongside other workloads. These samples do not isolate a before-and-after
effect of deferring picker rows.

## Streaming 100 million worktree records

The production porcelain parser retained all 100 million synthetic entries
and verified the first path and last branch. Streaming input took 57.41 s
wall, 121.31 s Bun CPU, and 40.02 GiB peak RSS. The command ran in a
48 GiB memory-limited scope without swap while the browser suite was active.
The measurement includes generating and encoding the input. It excludes
Git, filesystem discovery, RPC, and client rendering. Streaming currently
bounds input buffering while the complete parsed list stays in memory.

## Checked-out branch lookup across 100 million worktrees

The checkout guard now retains only the first matching worktree record.
A 100 million-record synthetic stream located the final branch in 40.25 s
wall and 67.60 s Bun CPU, with 402.72 MiB peak RSS. The previous guard
materialized the full list before checking the branch, the path measured
above at 57.41 s wall and 40.02 GiB peak RSS before the membership scan.

The selected run used a 4 GiB memory-limited scope without swap. Both runs
include synthetic stream generation and exclude Git execution. Git's output
is still drained and its exit status is checked. The worst-case lookup
remains linear in records streamed. All 42 worktree tests passed, including
the fallback from failed NUL mode to a successful line-delimited listing.

A separate 100 million-record scan for a missing branch correctly returned
false. It also peaked at 402.72 MiB RSS and took 59.84 s wall and 89.01 s
Bun CPU. The samples ran at different times on the shared host.

## Branch name conflicts across 100 million packed refs

Worktree creation now asks Git for one ref matching the candidate name or
its descendants, then checks exact ancestors as needed. The previous path
listed and retained every local branch and scanned the set again for each
suffix attempt. Beyond the Git command runner's output cap, it could miss
a conflict in the omitted tail.

With one million packed fixture refs plus a conflicting descendant at the
end, the old listing and collision check took 588 ms and missed the
conflict because its output was truncated. The new check finished in
11.0 ms and returned the expected suffixed name. With 100 million packed
fixture refs in a 7.7 GB file, it returned the same result in 9.0 ms.
Timings exclude fixture creation and use the filesystem cache warmed by
writing the packed-refs file. The benchmark runs real Git processes and
measures branch name resolution through the production helper.

Suffix retries and exact ancestor checks can start additional Git processes.
The packed-ref benchmark measures a collision at a flat branch name. It
does not establish a speedup for deep names or small repositories.

## Host picker open and search with 2,000 hosts

The closed picker skips sorting its host options and building its option
and appearance tables. Opening the desktop picker windows the host rows
and requests active latency per mounted row. The old open effect requested
a refresh for every supplied host in one batch.

A Chromium test with 2,000 host options verified zero refresh calls while
closed, fewer than 32 on initial open, and a refresh for the last host after
filtering it into view. The test uses synthetic host options and counts
refresh requests. It does not measure remote latency or wall-clock gains.

Three production Chromium settings scenarios passed and recorded 333
trusted events. The Settings picker trigger's three clicks took 22.2 ms
median and 37.1 ms maximum to the next frame callback. These tests cover
wide and compact Settings navigation, host selection, and return to the
Settings list. They use a small number of configured hosts.

Two more production Chromium scenarios passed for saving host appearance
and for opening Add Host or Manage Hosts with keyboard and pointer input.

## Repeated host latency refreshes

When a host row remounts before its active latency probe finishes, the
controller returns the same in-flight promise. On reconnect, the controller
invalidates the old probe, and a late response cannot update the replacement
connection or overwrite an available sample.

A simulated host handled 100 million refresh calls in 905 ms against one pending
probe. The test verifies promise identity on every call, exactly one network
measurement request, successful retry after a transient failure, and the
published latency sample after the probe completes. This stresses request
coalescing for one controller using a mock, with no remote round trips or
UI rendering.

## Desktop combobox search focus on open

Desktop combobox search now takes focus in the opening React commit, with
scroll prevention. The explicit autofocus previously ran from a 50 ms
timer. The shared overlay could focus the input earlier when it was the
first focusable element, so removing the timer does not imply a 50 ms
end-to-end speedup for every picker.

Chromium verifies the active element immediately after opening, before
waiting for a frame or timer. The combobox browser and option suites passed
all 25 tests.

Five production Chromium scenarios also passed, exercising project-search
shortcuts, typing and selecting branches by keyboard, returning focus to
the composer, and dismissing Settings dropdowns with Escape.

## Command Center focus when the surface opens

The web dialog uses its search input's autofocus, removing the additional
zero-delay timer. The native sheet uses autofocus on mount and retries
focus when the sheet reports its first open detent. This replaces the
fixed 300 ms retry. Moving between detents does not repeat the fallback.

All 19 sheet visibility tracker tests passed, including a check that the
presentation callback fires once and is skipped if the sheet was hidden
while opening. Twelve production Chromium scenarios passed for Command
Center, workspace results, and overlay interactions. A separate compact
web rerun verified that opening Search focuses the input and Escape
returns to the open sidebar. These tests do not time the native keyboard.

## Directory search with weak matches and a late exact result

With 20,000 real files whose names match weakly and an exact match at the
end, median search time fell from 1,472.7 ms to 249.6 ms over five
samples per version. Both versions returned the same 30 ranked results.
With 100,000 weak matches, the updated search took 1,003.0 ms median.

The daemon now records whether it has seen a confident result as it ranks
each match. It previously rescanned the accumulated matches after every
entry past the confidence threshold. It also formats only the results
that fit the response limit. This benchmark raises the scan budget to
include the entire fixture, excludes file creation and transport, and
uses the actual directory search function. Traversal and ranking can
still grow with the number of entries. The directory test suite passed
51 tests and skipped two that need a case-insensitive filesystem.

## Browser sweep interruption checkpoint

The interrupted sweep preserved 1,167 of 1,353 scenario recordings, with
84,217 trusted events and 83,792 next-frame samples. The report identifies
186 scenarios without recordings, 79 failures, 30 without a trusted event,
eight without next-frame timing, one skipped scenario, and one interruption.
The Android emulator, Gradle build, and browser sweep were stopped after
the host memory-pressure report.

## Command Center workspace matching with 100,000 agents

A workspace whose own text matches in the closest class now skips scoring
its agents, since an agent cannot outrank that result. On a workspace
with 100,000 agent titles and the query `pay ref`, median ranking time
fell from 582.48 ms to 0.036 ms. Five measured runs per version returned
the same workspace object. Weaker and missing workspace matches can still
scan agents. The timings exclude rendering and transport.

Actions and Command Center sub-lists also skip preparing workspace rows
and requesting workspace directory data. All 75 ranking and section tests
passed. The full browser sweep remained stopped.

## Command Center queries completed by an agent title

For a workspace with 100,000 agents, a query combining the workspace title
and the final agent's title fell from 1,164.52 ms to 102.96 ms median.
Five measured runs per revision selected the same workspace and agent.
The ranker now tokenizes once per query and scores each workspace's common
fields once. Each agent adds only the scores from its own title.
The search still scans agent titles when needed. These measurements cover
ranking in Bun, with no rendering or transport. All 75 targeted tests passed.

## Refining a selective Command Center agent query

Appending the final digit of an agent query took 66.74 ms before and
0.227 ms after, median over five samples against a 100,000-agent workspace.
Both versions selected the same agent. Each run used a fresh ranker and
issued the shorter query before starting the timer.

The ranker retains at most 256 matching agents per large workspace.
Extending the same token prefix can reuse those candidates in their
original order. Edits that can introduce new candidates and searches
with broader matches still use a full scan. The benchmark times the
refinement only. It does not time the first scan or browser rendering.
All 76 ranking and section tests passed.

## Opening Command Center with a large workspace catalog

The empty All tab selects three recent workspaces in one pass. The
selection preserves input order on timestamp ties and excludes the
open workspace and background rows. On a one-million-row fixture, the
full sort and filter took 783.1 ms and the bounded selection took 83.4 ms
in the same Bun process. Both returned identical ordered IDs.

A separate lazy stream of 100 million synthetic rows returned the
expected three IDs in 25.80 s under a 768 MiB memory cap. It includes
fixture generation and excludes workspace loading and rendering.
The selector keeps only its current top three rows. It still scans the
workspace view on each call. All ten section tests passed.

With an unchanged catalog, Command Center now keeps a weakly keyed
shortlist of four recent rows. Changing the active workspace filters
that shortlist and supplies the next eligible workspace. A new catalog
still needs a scan. On one million rows, a fresh bounded selection took
17.07 ms and a cached selection after changing the active workspace
took 0.046 ms. The result order matched the reference sort in both cases.
All 78 ranking and section tests passed.

## Command Center project icons

Project icon queries now come from mounted workspace result rows. Opening
Command Center previously prepared icon queries for every project placement,
including projects outside the visible list. A result keeps the selected
icon target and renders the same fallback while its icon loads. Icon data
changes update the row without rebuilding the catalog used for search.
The browser row test verifies that a mounted workspace requests its target.
All 81 targeted tests passed. No end-to-end timing was collected for this
change.

## Reusing query preparation across search highlights

Highlighting fields for the same query now reuses its tokens and matching
options. The cache retains one query and rebuilds its tokens when the
query or matching policy changes. With 100,000 field evaluations using
a typo-tolerant History query, median time fell from 113.57 ms to 95.85 ms
across five measured runs, with identical spans. This measures span
calculation in Bun, separately from UI painting. All 17 targeted tests
passed.

## History metadata matching

The daemon prepares query tokens and typo policies once per History page.
Each token can stop at the first matching field since the page preserves
recency order and needs only a match decision.

Across 100,000 predicate calls on a repeating fixture, the typo-tolerant
query `stripe bulling` fell from 233.13 ms to 142.40 ms median. A query
with no matches fell from 162.99 ms to 155.25 ms. Five measured runs per
version verified identical match decisions and counts. These timings
exclude placement lookup, storage, and transport. The 15 selected
matcher and session tests passed with one test worker under a 4 GiB cap.

History search now checks stored titles and workspace metadata before
constructing agent snapshots. The pagination regression checks that a
nonmatching stored row causes zero snapshot projections across two pages
while the visible results retain their chronological order.
All 16 targeted matcher, History, and agent-list tests passed.

## Workspace-inclusive agent discovery

When workspace visibility is inclusive, the daemon can skip workspace
lookups while still hiding internal and agent-level background agents.
In a generated one-million-conversation fixture spanning one million
workspaces, lookups fell from one million to zero. Median wall time
across five runs fell from 260.51 ms to 56.10 ms, and median peak RSS
fell from 412,664 KiB to 262,244 KiB.

A full 10-million-row fixture took 472.66 ms and peaked at 1,995,264 KiB.
A scoped request against a simulated 100-million-row catalog selected
100 workspaces and took 0.45 ms. The scoped fixture generated only the
selected rows. Both used a 4 GiB memory cap with swap disabled. These
measure discovery with synthetic storage, excluding persisted reads,
sorting, transport, and UI rendering. All 48 directory tests passed.

## Command Center split workspace and agent queries

The ranker checks tokens absent from workspace text before checking
whether the agent title can improve a token that already matched.
In a one-million-agent fixture searching `ments 999999` in Payments,
median time across five runs fell from 315.88 ms to 167.95 ms. Both
versions selected the same final agent. A workspace-prefix control
was 165.07 ms before and 168.21 ms after. Refining an already narrowed
agent result set stayed below 0.1 ms in both versions.

At ten million agents the same benchmark fell from 3,553.23 ms to
2,466.91 ms median and returned the same agent. That run used a 3 GiB
hard cap with swap disabled. These are in-process ranking timings.
All 67 targeted Command Center tests passed.

## Shared subsequence matching

When contiguous matching misses, the shared scorer jumps to the first
possible character of a subsequence. After a partial match ends at
whitespace, it jumps to the next possible start. Case folding, match
offsets, and the restriction to a single word are unchanged. A
differential check compared 671,671 complete scores, including Unicode
whitespace and case folding, with identical results.

Against revision 58, the one-million-agent split-query median fell from
161.38 ms to 91.01 ms. The workspace-prefix control fell from 168.25 ms
to 72.51 ms. Both returned the same agent.
The 10-million-agent split-query median fell from 1,921.39 ms to
939.08 ms under a 3 GiB hard cap with swap disabled. These timings
cover ranking in Bun and exclude browser event handling and paint.

Revision 60 also bounds the subsequence scan by the last occurrence of
the final required character. The matcher rejects a title immediately
when the available span is too short. Compared with revision 59 in the
same run, the one-million-agent split-query median fell from 72.60 ms to
53.83 ms and the 10-million-agent median fell from 918.65 ms to 716.14 ms
under the same 3 GiB cap. The one-million-agent workspace-prefix control
fell from 72.61 ms to 52.80 ms. The selected agent and all 671,671
differential scores were identical. All 110 targeted tests passed.

## Shared substring matching

The matcher stops at the first whole-word hit, which has the best
substring tier and the earliest offset in that tier. It also skips the
trailing boundary test when the leading boundary already failed and
allocates only the final substring score.

Five samples of one million evaluations each fell from 150.14 ms to
81.04 ms median. A single sample of 100 million evaluations per version
fell from 15.06 s to 8.09 s, with 52,336 KiB peak RSS across both versions
on that run. The workload repeats four title strings and checks match
tiers and offsets. A differential check over another 671,671 query/title
pairs found identical complete scores. All 110 targeted tests passed.

## Revision 61 browser coverage

Thirteen production-mode Chromium scenarios passed with one worker, a
5 GiB hard memory cap, and swap disabled. They recorded 942 trusted events
and 933 next-frame samples. Four agent-profile cases filled gaps in the
earlier inventory, bringing combined coverage to 1,171 of 1,353 scenarios
with a recording. The combined inventory spans revisions and is used for
coverage only.

The sidebar scenario had 24 Git workspaces and eight chats. Workspace-title
pointer entry reached the next animation-frame callback in 14.2 ms median
and 270.3 ms p95 across 21 events. For 29 chat-tab entries, those values were
14.7 ms and 38.1 ms. These callbacks are a proxy for frame scheduling and
do not measure display presentation.

Median renderer task time was 2.41 ms for workspace pointer entry (12
samples), 3.84 ms for chat pointer entry (12), 14.08 ms for opening a workspace
menu (4), 40.61 ms for switching chats (4), and 337.86 ms for switching
workspaces (4). The global workspace picker trigger became visible after
60.6 ms to 5,480.1 ms across four opens. The sidebar run exceeded its soft
memory threshold while staying below the hard cap, so the wall-clock
tails need a repeat before attributing them to application code.

The sidebar repeat kept the 5 GiB hard cap and disabled swap, with no soft
memory threshold. The picker trigger appeared in 64.1–87.1 ms over four
opens. Median renderer task time was 2.32 ms for workspace pointer entry,
4.26 ms for chat pointer entry, and 68.16 ms for switching workspaces.
The repeat and four more agent-profile scenarios passed, bringing
combined recording coverage to 1,175 of 1,353 scenarios. The change in
test memory settings and prior scenario order makes this a repeat
measurement, without an isolated application speedup estimate.

## Equivalent project selection

Selecting the preferred equivalent project now finds the minimum in one
pass using the same name, local ID, and view key ordering. The resolver
allocates no intermediate candidate list. Across five samples with
100,000 synthetic equivalent projects, median selection time fell from
341.42 ms to 14.59 ms and both versions chose the same object. All 30
targeted project-model and project-picker tests passed. This fixture
isolates selection and excludes route rendering.

## Exact project fallback

The resolver checks host placement and view identity in one pass while
preserving placement precedence and first-view tie behavior. When a
view match is at the end of a one-million-project catalog and the old
host placement is absent, median time fell from 19.84 ms to 10.70 ms.
All 31 targeted project tests passed.

The next eight streamed-code Chromium scenarios passed with one worker,
a 5 GiB cap, and swap disabled. Four produced trusted input samples and
four validated rendering without trusted input. The combined inventory
now contains recordings for 1,183 of 1,353 scenarios.

## Initial workspace host selection

The empty-host check now tests project eligibility once per project
instead of repeatedly filtering and resolving the entire catalog.
Initial selection stops at the first online host with an eligible
project. With two online hosts and 5,000 projects on only the second,
the median fell from 241.70 ms to 0.086 ms across five samples. A
one-million-project catalog took 7.70 ms median after the change, and
ten million took 80.66 ms under a 3 GiB cap with swap disabled.
Both versions chose the populated host in the comparison. The
benchmark excludes route rendering.

The eight-scenario production browser batch finished with five passes,
two missing React Profiler failures, and one pre-existing FIXME skip.
Both streaming scenarios passed when rerun with development profiling,
along with all six new-workspace preselection scenarios. The mixed
browser inventory contains recordings for 1,190 of 1,353 scenarios.

## Remembered workspace host

New Workspace now checks the remembered project's eligibility directly
before touching the project catalog. If the remembered placement is
ineligible, one pass checks for an eligible placement or equivalent
project. In a one-million-project fixture with an eligible remembered
host, the median of five samples fell from 11.58 ms to 0.007 ms. Both
versions chose the same host. All 40 targeted project and host selection
tests passed.

Eight production-mode Chromium compatibility scenarios passed against
published daemons 0.2.5, 0.7.2, and 0.8.0 under the 5 GiB cap. Six were
protocol-only checks, and two exercised browser input. The combined
coverage inventory now contains recordings for 1,198 of 1,353 scenarios.

## Diff model retention

The diff model checks row ranges in place instead of copying them before
looking for measured rows. A first build also skips the reuse index when
there are no previous models. The synthetic retention fixture shares
placeholder row objects and puts measured content at the beginning of
the range. At one million row slots the median fell from 7.83 ms to
0.011 ms, and at ten million from 81.01 ms to 0.023 ms under a 2 GiB cap.
Both versions retained the same models. All 42 targeted model, cache,
and measurement tests passed.

The preceding Chromium batch recorded eight additional scenarios under
a 5 GiB cap. Six passed. The review-editor scenario did not find the
editor, and the continuous diff-scroll scenario recorded 240 React
commits against its limit of 30. The 2,000-file header scenario passed
with 41.1 ms p95 frame time and no blank header frames. Combined coverage
reached 1,206 of 1,353 scenarios with recordings. The browser batch
preceded the retention change.

## Web diff scroll commits

The web diff surface derives interactive file sections directly from the
current model and scroll window. It skips duplicate window updates and
the review-row scan when there are no comments or editor. On two
production Chromium runs with the same large-diff fixture and CPU
throttle, the measured scroll sequence produced 120 React commits each,
down from 240. DOM additions and removals stayed at 34 each. The
30-commit gate still failed. Measured-cycle p95 frame times were
78.2–84.9 ms on the first run and 53.8–58.9 ms on the repeat, compared
with 61.7–63.4 ms before the change. The frame timing did not reproduce
consistently across runs.

The review-opening measurement now hovers over a reviewable line and
clicks the actual Add review comment control. The editor opened and the
test passed with the same latency threshold.

Revision 68 widens the web materialization window when the diff has four
files or fewer. The scroll sequence used 24 React commits in unified
unwrapped mode, down from 120 in revision 67. Under the existing CPU
throttle, p95 frame times in the two measured unwrapped cycles were
65.2 ms and 60.3 ms. The same scenario passed the 30-commit gate,
frame budgets, and canvas checks in unified wrapped and split layouts.
The review editor and 2,000-file header checks passed as well.
The combined runner hit its 5 GiB memory cap during the last test.
The wrap-toggle test passed when run alone in a fresh 5 GiB scope.

## Import Session folder labels

The host-wide import sheet indexes project roots once and resolves each
row through its directory ancestors. Scoped and hidden sheets skip the
catalog lookup used for folder labels. The indexed resolver keeps the
deepest match and first-project precedence for duplicate roots.

For 200 synthetic rows against 100,000 projects, median folder labeling
fell from 836.10 ms to 9.21 ms, including index construction. The same
operation at one million projects took 212.35 ms after the change. These
are Bun timings and exclude React rendering. Match names and relative
paths were identical, and all 82 targeted tests passed.

The four-case resumed Chromium batch passed. Three additional
production checks on the new code passed, covering host switching,
import into a new workspace, and pagination through 200 rows in desktop
and compact layouts. The combined browser inventory contains recordings
for 1,213 of 1,353 scenarios.

## Import Session entry ordering

Import Session uses structurally shared provider entry pages as the
dependency for sorting. Query status updates can reuse the ordered list.
A changed list parses each entry's activity timestamp once before sorting.

Across five samples, 1,000 synthetic entries took 2.59 ms before and
0.34 ms after. At 100,000 entries the median fell from 524.06 ms to
35.35 ms. At one million entries the new path took 675.91 ms. The
before-and-after cases returned the same entry objects in the same
order. The larger fixtures exceed the sheet's normal paging limits.

Both four-case capped Chromium batches passed, including provider
retry, import pagination, and New Workspace dictation checks. Six
previously unrecorded cases brought browser recording coverage to 1,219
of 1,353 scenarios.

## Cold Import Session catalog lookup

The daemon reads only active stored agents and looks up live agent
records by ID to detect archived sessions still loaded in memory.
An archived provider session remains eligible for reimport. Switch
history and native-handle deduplication still use active records.

On a cold SQLite fixture with 100,000 records and 32 active agents,
listing fell from 392.91 ms to 2.60 ms in a single sample per version.
Child peak RSS fell from 277,788 to 157,800 KiB. At one million rows
with the same active set, the new run took 2.66 ms under the 3 GiB
cap. Both variants requested 84 provider rows after counting the 64
active current and previous handles. The benchmark excludes external
provider listing and UI rendering. All 27 targeted server tests passed.

Four additional capped Chromium workspace and terminal cases passed,
bringing combined browser recording coverage to 1,223 of 1,353.

Revision 72 streams only the persistence fields needed for import
deduplication. With one million SQLite records and 250,000 active
agents, a cold single-sample comparison fell from 991.05 ms to
845.47 ms and peak child RSS fell from 468,468 to 327,584 KiB. Both
runs requested 500,020 rows from the stub provider. The benchmark
excludes provider access and UI rendering. All 30 targeted server
checks passed, including the WebSocket request tests.

Four more capped Chromium onboarding scenarios passed, bringing
the combined browser recording inventory to 1,227 of 1,353.

## Provider-scoped import catalog projection

SQLite filters active persistence records by current or previous
provider before returning them to the daemon. In a cold fixture with
one million records and 250,000 active agents, most belonging to a
different provider, a single sample fell from 438.09 ms to 245.44 ms.
Both runs requested 37 rows from the provider stub, including allowance
for a previously switched session. Peak RSS stayed near 190 MiB.
A separate 100,000-record control with all active agents on the
requested provider took 62.04 ms before and 62.81 ms after. These
measurements exclude external provider access and rendering.

All 30 targeted server checks and four capped Chromium onboarding
scenarios passed. Combined recordings now cover 1,231 of 1,353
browser scenarios.

## Project suggestion directory checks

Project suggestions share an in-flight directory check when multiple
session directories resolve to the same repository root. When no usable
root remains, the daemon skips the project registry read. In nine
samples of 500 directories resolving to a shared root, median time fell
from 5.09 ms to 4.55 ms and the suggestion was identical. The benchmark
uses real filesystem checks and a stub checkout reader. All four
targeted server tests passed.

Six more capped Chromium onboarding scenarios passed. The combined
inventory has recordings for 1,237 of 1,353 scenarios.

## Browser timing with simulated clocks

The recorder preserves the browser's native event timestamps and frame
scheduler when Playwright replaces the page clock. After a simulated
three-minute jump, the agent relative-time scenario passed with 41
samples and a 36.6 ms maximum to the next frame. The older recorder
reported a 180,007 ms maximum for this scenario. Both values measure
the browser recorder's next-frame proxy.

Three old-daemon and plugin file-panel scenarios and the plugin
lifecycle scenario added frame recordings for four previously
unrecorded cases. The lifecycle scenario passed after the npm registry
fixture began reading all archives written by npm 12.

Seven more Chromium plugin scenarios passed, including npm installs at
390 px and 1,280 px and a reload held past its former request deadline.
The combined inventory now has recordings for 1,248 of 1,353 scenarios.

## File-panel path parsing

The resolver extracts the filename and extension once for each open.
In five samples of 1,000 lookups against 128 candidates, median
resolution time fell from 41.01 ms to 1.91 ms. The fixture checks the
selected panel and extension key for both Unix and mixed Windows paths.
At 10,000 candidates and 10,000 opens, the new version took 1.55 s
median for 100 million candidate checks per sample under a 512 MiB
memory cap. These measurements cover panel selection before file reads
and rendering. All 26 resolver and catalog tests passed.

Eight provider scenarios and three recovery and empty-session scenarios
added passing recordings. The PDF and Markdown plugin integration also
passed on the updated resolver. The recovery retry used two Metro workers
and peaked at 4.4 GiB under the 5 GiB cap.

The opt-in replica-cache scenario exceeded its write and character
budgets. A rerun attributed 141,128 of 151,538 serialized characters to
11 timeline writes during an 11.1-second stream. The remaining 12 writes
were agent, checkpoint, and workspace rows. Combined browser recordings
cover 1,260 of 1,353 scenarios, including this failing measurement.

## Deep timeline replica persistence

The replica cache selects the most recent canonical items by walking
backward to the retained turn boundary. The browser passes live stream
items separately so it can queue persistence without copying the loaded
history. On a synthetic history with one million older items and
a 60-item recent turn, median cache commit and flush time fell from
58.56 ms to 0.06 ms over five samples. With 100 million logical older
items it took 0.09 ms under a 1 GiB cap. The fixture shares the older
item's backing object and uses a stub row store, so it measures tail
selection, serialization, and cache bookkeeping. All 135 targeted
replica and timeline tests passed.

The sustained-stream check still failed its storage budgets after the
change, with 23 writes and 151,068 serialized characters. The change
reduces work to select the tail before each write.

Eight more browser scenarios passed and six recorded frame timings.
The Welcome-screen module inventory ran with Metro's development
bundle to obtain module names. The combined inventory has recordings
for 1,268 of 1,353 scenarios.

## Terminal output coalescing deadline

Trailing PTY output waits for the remainder of the current coalescing
window. A 100-million-byte fixture with output arriving four
milliseconds after each leading flush scheduled a one-millisecond
delay per pair, down from five milliseconds. Both implementations
delivered one million frames and every input byte. The fixture uses
a deterministic clock and measures the scheduled delay.
Both implementations emitted 100 million frames totaling 10 billion
bytes under a 512 MiB cap. The scheduled delay stayed at five
milliseconds before and one millisecond after.

The browser probes count JSON terminal input as well as binary frames
and check the retained suffix after rendering 50,000 numbered lines.
The concurrent terminal and agent load scenario opens both panes and
waits for the agent timeline subscription before producing load.
The large-payload fixture uses an assistant image because live tool
details have a smaller wire budget. Its passing run observed a
246,103-byte agent message and all 600 terminal inputs. The rebuilt
daemon passed the 50,000-line throughput and keystroke tests at
141 ms and 15.3 ms p95 respectively. Across the targeted server
suites, 111 tests passed and one was skipped.
Five additional terminal-profile and conversation scenarios passed,
bringing recorded browser coverage to 1,276 of 1,353.

## Replica cache byte accounting

Replica writes charge the byte deltas of changed rows. When the result
fits in the cache, the write also skips building an eviction order.
Flushing 1,000 individual timeline changes against 100,000 existing
rows took 833.45 ms before and 5.31 ms after in one sample per version.
The fixture warms the index before timing, uses a stub row store, and
checks the write count and final payload. All 72 cache tests passed.

Five turn-collapse scenarios passed, bringing browser recordings to
1,281 of 1,353. The streaming cache check still issued 23 writes,
including 11 timeline rows. The isolated two-daemon subagent scenario
reached its 5 GiB limit with one Metro worker and a 768 MiB Node
old-generation heap limit.

## Fragmented terminal worker frames

The worker socket decoder grows partial payload storage as bytes arrive
and reads complete frames directly from the input chunk. Decoding
100 one-million-byte payloads in 16 KiB fragments fell from 251.68 ms
to 33.52 ms. A single 100-million-byte payload decoded in 27.00 ms
under a 1 GiB cap. In the small-frame control, one million complete
32-byte payloads took 693.38 ms before and 698.56 ms after. These
single-run decoder measurements include V8 deserialization and byte
verification and exclude socket I/O.

## Two-daemon browser fixture memory

The fixture now uses mock providers on both daemons. Disabling
unrelated provider discovery kept peak memory at 3.1 GiB for the three
production-bundle fleet scenarios, all passing. The previous isolated
retry reached the 5 GiB cap with the same Metro worker and Node heap
settings. Five conversation and provider-usage scenarios also passed,
bringing recorded browser coverage to 1,289 of 1,353.

## Open-turn replica checkpoints

The cache batches open-turn snapshots for up to 5.5 seconds. Settled
updates use the regular one-second timer, and explicit cache flushes
persist pending work immediately. Two browser runs of the
sustained-stream check passed with 12 writes and 41,226–44,011
serialized characters, down from 23 writes and 150,003 characters.
Timeline writes fell from 11 to two. An abrupt exit can leave a
partial-turn checkpoint up to 5.5 seconds behind the live state
before the daemon catches the browser up. All 73 targeted cache tests
passed.

Seven usage scenarios passed and the freshness tooltip scenario failed.
Combined browser recordings now cover 1,297 of 1,353 scenarios.

## Usage card hover and keyboard focus

Web Usage cards reveal the reorder handle through CSS hover and focus
states. Moving the pointer no longer schedules a React update to
reveal the grip. Chromium verified that the handle becomes visible
without changing its class or inline style, and that keyboard reveal,
drag order, and reload persistence still work.

The freshness tooltip passed after its browser fixture advanced the
mocked hover timer. The quota timeout test now targets the seeded
account, allowing unrelated reports to appear in the same modal.
Sixteen new scenarios passed, bringing recordings to 1,313 of 1,353.
All three targeted draggable-list browser tests passed.

## Indexed quota summary pins

The sidebar uses indexed membership for source and window ID pairs, and
default pin deduplication uses the same keys. Default pin discovery and
matching now take linear time in the reports, windows, and pins examined.
Visible reports still sort, and each visible window still needs formatting.

Run the synthetic fixture with
`bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/usage-pins.ts 10000`.
Five timed runs after a warmup used two windows per source, one selected
by default. The fixture verifies that every expected summary row appears.

| Reports | Median before | Median after | Peak RSS after |
| ---: | ---: | ---: | ---: |
| 1,000 | 20.60 ms | 17.29 ms | 76 MiB |
| 10,000 | 475.47 ms | 167.89 ms | 95 MiB |
| 100,000 | — | 1,890.05 ms | 411 MiB |

All 26 pin and preference tests passed. The eight restart and workspace
setup browser scenarios also passed, bringing recorded coverage to
1,321 of 1,353. The quota fixture measures data preparation and excludes
browser paint.

## Reusing the pin index across Usage cards

Each Usage display builds its pin index on the first lookup and reuses it
across cards until its report or preference input changes. Previously each
card window recomputed the default selection and scanned it.

In a fixture with 1,000 reports and 2,000 window lookups, half hits and
half misses, the previous path took 187.11 ms and the indexed path took
0.94 ms including index construction. A separate run served 100 million
lookups against 10,000 reports in 5.28 s. The systemd scope peaked at
41.3 MiB for that run. These are lookup timings without rendering.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/usage-pins.ts 1000 --lookup-baseline 2000
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/usage-pins.ts 1000 --lookup 2000
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/usage-pins.ts 10000 --lookup 100000000
```

All 38 targeted unit tests passed. The browser pin persistence test
passed, and eight newly recorded workspace scenarios passed, bringing
coverage to 1,329 of 1,353. The first browser scope hit its 5 GiB cap.
The remaining tests passed in a fresh scope with one Metro worker.

## Sparse quota summaries and allocation-free pin lookups

The sidebar excludes sources without a selected pin and disabled cards
before sorting. The selected window IDs are grouped by source ID, so
checking a pin no longer constructs a serialized pair. A visible pinned
window's percentage and translated label are each resolved once.

One selected source among 100,000 reports with scrambled labels took
0.88 ms at the median, down from 105.77 ms at revision 83. The
one-million-report fixture took 13.85 ms after the change. Both
comparisons exclude report creation. The separate benchmark of
100 million lookups against 10,000 reports fell from 5.28 s in the
revision 83 run to 1.07 s.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/usage-pins.ts 100000 '' --sparse
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/usage-pins.ts 10000 --lookup 100000000
```

All 38 targeted unit tests passed. Seven new workspace and archive
scenarios passed with a production bundle. The workspace render-count
check passed in a development bundle after its production run failed
to record renders. Coverage reached 1,337 of 1,353 browser scenarios.

Both focused production browser checks passed for pin persistence and pushed quota updates.

## Batching streamed quota reports

The first streamed report publishes immediately. Later arrivals are grouped
in a 16 ms window, and completion or failure flushes any pending reports.
Cancellation discards pending work. Each batch merges against the latest
query contents, preserving display order and newer concurrent refreshes.

In a synthetic burst of 20,000 reports, list updates took 2.33 ms as one
merge, down from 607.07 ms using individual immutable upserts. One
million reports merged in 207.83 ms under a 1 GiB scope. These timings
cover the list update only, with prebuilt reports and no rendering.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/usage-pins.ts 20000 --merge-baseline
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/usage-pins.ts 20000 --merge
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/usage-pins.ts 1000000 --merge
```

All 53 usage-model tests and both focused quota browser checks passed.
Eight newly recorded workspace and worktree scenarios also passed,
bringing coverage to 1,345 of 1,353. The first sweep reached the 5 GiB
scope limit, and two smaller scopes completed its remaining cases.

## Bulk clearing workspace attention

Clear-attention requests group eligible agent IDs by owning workspace in
one pass. Each workspace then reads its own list directly. The daemon
still checks workspace state and applies agent and terminal updates in
request order.

| Agents | Workspace lookups | Repeated scan | Indexed |
| ---: | ---: | ---: | ---: |
| 10,000 | 10,000 | 171.87 ms | 1.27 ms |
| 1,000,000 | 100,000,000 | — | 5.10 s |

The benchmark measures selection and checks each result. The baseline is
a workspace-only scan over eligible agents. Timings exclude storage,
terminal updates, network delivery, and browser paint.

```sh
bun benchmarks/workspace-attention.ts 10000 10000 --baseline
bun benchmarks/workspace-attention.ts 10000 10000
bun benchmarks/workspace-attention.ts 1000000 100000000
```

All 17 attention policy tests and seven targeted daemon tests passed,
including independent subscribers and live and closed agents. The final
eight worktree restore browser scenarios passed in three capped scopes.
Rebuilding the browser ledger from the available raw artifacts recovered
1,352 of 1,353 inventoried scenarios, including 1,292 passes, 59 failures,
and one skip. One composer-attachments case remains marked fixme and has
no available artifact. Among passes, 48 had no trusted UI event and
eight lacked next-frame timing. The selected artifacts contained
106,617 event samples, of which 106,061 had next-frame timings.

## Direct terminal inventory reads

Global terminal reads copy the manager's existing inventory instead of
asking for every directory and scanning for descendants each time.
Nested terminals appear once. Bulk clear-attention takes one inventory
snapshot per request, groups terminals by owner, and checks each
terminal's current attention reason before clearing it.

A synthetic inventory with 2,000 directories and one terminal in
each took 278.47 ms with repeated descendant queries and 0.055 ms
with direct enumeration. One million inventory entries took 5.94 ms
to enumerate. The benchmark excludes PTYs and worker startup.

```sh
bun benchmarks/terminal-inventory.ts 2000 --baseline
bun benchmarks/terminal-inventory.ts 2000
bun benchmarks/terminal-inventory.ts 1000000
```

All 35 terminal controller tests and eight focused workspace and worker
tests passed. The Explorer resize profiling scenario also passed when
rerun with the development bundle that exposes render counts. The
rebuilt browser ledger now has 1,293 passes, 58 failures, and one skip,
with 106,114 next-frame timings.

## Workspace-owned terminal lookups

The local and worker terminal managers maintain an index by workspace ID.
Workspace-scoped listings, archive cleanup, and clearing finished
terminal attention read that index. Ownership remains independent of
the terminal's working directory, and the index removes entries on exit.

Ten thousand workspace lookups across 10,000 terminals took 1.70 ms,
down from 186.35 ms scanning the full inventory per lookup. The
one-million-terminal fixture completed 100 million lookups in 12.35 s.
These timings exclude index construction, PTYs, and RPC delivery.

```sh
bun benchmarks/terminal-inventory.ts 10000 --owned-baseline 10000
bun benchmarks/terminal-inventory.ts 10000 --owned 10000
bun benchmarks/terminal-inventory.ts 1000000 --owned 100000000
```

All 91 tests in the terminal controller, workspace archive, and
auto-archive suites passed, along with 12 targeted worker, local-terminal,
and attention tests. The composer recipient-menu scenario passed on
production retry. The browser ledger now has 1,294 passes, 57 failures,
and one skip, with 106,240 next-frame timings.

## Owner-aware terminal directory subscriptions

Workspace-scoped terminal requests check directory containment only for
terminals owned by that workspace. Scoped subscriptions skip the global
workspace-root lookup. Legacy directory-only clients still resolve the
deepest matching workspace root.

For 2,000 directory-scoped queries over 2,000 synthetic terminals,
lookup time fell from 280.43 ms to 0.72 ms. A separate capped run
completed 100 million directory-scoped queries over a one-million-terminal
inventory in 32.99 s. The fixture excludes index construction, terminal
processes, RPC delivery, and browser paint.

```sh
bun benchmarks/terminal-inventory.ts 2000 --scoped-baseline 2000
bun benchmarks/terminal-inventory.ts 2000 --scoped 2000
bun benchmarks/terminal-inventory.ts 1000000 --scoped 100000000
```

All 75 terminal controller and manager tests selected for this change
passed. Production browser checks passed for terminal rename and the
workspace isolation preference. The browser ledger includes 1,295
passes, 56 failures, one skip, and 106,315 next-frame timings.

## Routing terminal directory changes by workspace

Terminal creation, exit, activity, and title events identify the owning
workspace. The controller refreshes subscribers for that workspace and
matching legacy directory subscriptions. Events without ownership
metadata, such as a recovered worker's directory snapshot, retain
directory-wide routing.

In the same-directory test fixture, a single change fell from 2,000
directory reads to one. Median controller delivery fell from 1.03 ms to
0.003 ms. With 100,000 subscriptions, delivery still made one read and
took 0.0057 ms at the median. The benchmark registers actual controller
subscriptions and measures delivery to an in-process callback. It
excludes subscription setup, terminal processes, network I/O, and paint.

```sh
bun benchmarks/terminal-event-fanout.ts 2000 --broadcast
bun benchmarks/terminal-event-fanout.ts 2000
bun benchmarks/terminal-event-fanout.ts 100000
```

The terminal controller and manager suites passed 141 tests with one
skip. The production project removal retry passed. The latest browser
ledger has 1,296 passes, 55 failures, one skip, and 106,344 next-frame
timings.

## Legacy subscription registration and release

Legacy delivery indexes subscriptions by slot on each source. A new
subscription checks only owners of the slot it replaces. Releasing a
legacy slot also looks it up directly. Pending and failed teardowns
remain registered so disconnect and close can report their outcome.

| Legacy subscriptions | Register before | Register after | Release before | Release after |
| ---: | ---: | ---: | ---: | ---: |
| 20,000 | 565.25 ms | 15.20 ms | 1,193.23 ms | 32.09 ms |
| 250,000 | — | 262.43 ms | — | 476.78 ms |
| 1,000,000 | — | 1,314.53 ms | — | 2,223.47 ms |

The benchmark registers distinct slots on a single legacy source and
releases them in reverse order. It uses real delivery lifecycle code
without network sends or terminal processes. The million-subscription
run used a 3 GiB scope with swap disabled.

```sh
bun benchmarks/legacy-subscriptions.ts 20000
bun benchmarks/legacy-subscriptions.ts 1000000
```

All 44 owned-delivery and terminal-controller tests passed. The production
launch-target memory retry passed. The browser ledger now has 1,297
passes, 54 failures, one skip, and 106,516 next-frame timings.

## Releasing legacy subscriptions by response ID

Legacy response aliases are indexed per source. Release by a server
subscription ID still takes precedence, and duplicate aliases preserve
registration order. Failed teardown stays registered for close to report.

For 20,000 client-assigned aliases, release time fell from 1,213.80 ms
to 35.49 ms. Registration rose from 17.49 ms to 21.29 ms. One million
aliased registrations and releases took 1.69 s and 2.28 s respectively,
peaking at 3 GiB in a 4 GiB scope. The fixture excludes network delivery
and terminal processes.

```sh
bun benchmarks/legacy-subscriptions.ts 20000 '' --alias
bun benchmarks/legacy-subscriptions.ts 1000000 '' --alias
```

All 45 targeted tests passed. The host restart browser scenario passed
after the fixture waited for the Help menu's version text. It verified
the new daemon version in both the host page and Help menu without
reloading the page. The browser ledger now has 1,298 passes, 53 failures,
one skip, and 106,583 next-frame timings.

## Constant-time subscription demand checks

The daemon tracks active subscriptions by family. Workspace and agent
event delivery can check for demand without scanning connections and
subscriptions. Release removes demand before invoking teardown, and
detaching a source removes that source's demand before abort callbacks run.
Failed teardown remains registered for cleanup diagnostics.

With 10,000 subscriptions and 20,000 alternating hit and miss checks,
the lookup loop dropped from 926.06 ms to 0.29 ms. With one million
subscriptions registered, 100 million checks took 285.96 ms. The
complete run peaked at 2.3 GiB in a 4 GiB scope. Timings exclude
registration, teardown, event delivery, and UI work.

```sh
bun benchmarks/subscription-demand.ts 10000 20000
bun benchmarks/subscription-demand.ts 1000000 100000000
```

All 55 owned-subscription tests passed, including live daemon tests.
The production workspace composer spacing retry passed. The browser
ledger now has 1,299 passes, 52 failures, and one skip.

## Subscription family membership lookups

Each session source indexes its subscriptions by family. Listing IDs
reads only the requested family, and bulk release reads each source's
matching family bucket. Pending cleanup stays available to teardown
while inactive owners drop out of ID results. Detecting whether any
legacy source is active also uses a count.

With 10,000 distinct subscriptions and 20,000 alternating lookups for
a one-member family and a missing family, ID lookup fell from 946.92 ms
to 0.89 ms. With one million subscriptions, 100 million lookups took
1.93 s. The complete run peaked at 2.6 GiB in a 4 GiB scope. Lookup
timing excludes registration, teardown, and network delivery.

```sh
bun benchmarks/subscription-demand.ts 10000 20000 '' --ids
bun benchmarks/subscription-demand.ts 1000000 100000000 '' --ids
```

The production live-workspace-pin retry passed. The browser ledger now
has 1,300 passes, 51 failures, one skip, and 106,613 next-frame timings.

All 56 owned-subscription tests passed, including the daemon suite.

## Changes tree selection updates

The Changes rail and compact Jump to file sheet subscribe to selection
by path. Selecting a file updates its row and the previously selected
row. Diff scroll requests use separate props and keep the tree's action
configuration stable.

With 10,000 simulated mounted rows and 20,000 selection changes, the
notification benchmark fell from 200 million callbacks in a broadcast
model to 39,999 keyed callbacks, or 428.79 ms versus 1.31 ms. The
one-million-listener fixture completed 100 million changes in 11.45 s
under a 1 GiB cap, with a 584 MiB peak. The fixture uses the actual
selection store and synthetic listeners without rendering React rows.

```sh
bun benchmarks/changed-file-selection.ts 10000 20000 --broadcast
bun benchmarks/changed-file-selection.ts 10000 20000
bun benchmarks/changed-file-selection.ts 1000000 100000000
```

Production browser checks passed for tree selection and diff focus,
compact Jump to file, and contextual file actions. The context-menu
check waits for the anchored position before checking its coordinates.
The click-to-next-frame samples in these runs were too sparse to establish
an end-to-end speedup.

## Changes collapse checks and directory totals

The Collapse all control and diff document share a set of collapsed
paths. The control recalculates only when the changed-file list or
collapse state changes. The tree computes directory totals once for
each tree and reuses them across folder toggles.

Checking whether 20,000 files were collapsed took 1.87 ms, including
set construction, down from 337.51 ms using array membership. One
hundred checks across one million paths performed 100 million
membership tests in 3.73 s, with a 282 MiB peak.

For 500 projections of a collapsed folder holding 100,000 files,
reusing totals cut projection time from 106.33 ms to 0.74 ms. The cached
run excludes the one-time aggregation. Both fixtures exclude rendering.

```sh
bun benchmarks/diff-collapse.ts 20000 1 --files-baseline
bun benchmarks/diff-collapse.ts 20000 1 --files
bun benchmarks/diff-collapse.ts 100000 500 --folders-baseline
bun benchmarks/diff-collapse.ts 100000 500 --folders
bun benchmarks/diff-collapse.ts 1000000 100
```

All 45 targeted unit tests passed. Production browser checks passed
for collapse and expand controls, recursive folder collapse, and the
workspace composer draft retry. The browser ledger now has 1,301
passes, 50 failures, one skip, and 106,646 next-frame timings.

## Recursive Changes folder collapse

The Changes tree records each compressed folder's contiguous subtree
range. Recursive collapse reads just that range and preserves
previously collapsed paths. A subtree that is already fully collapsed
skips the state update.

For 2,000 subtree lookups in a fixture with 100,000 sibling folders,
lookup time fell from 880.62 ms to 0.48 ms. Preparing the path list or
index took 1.22 ms and 13.64 ms respectively. With one million folders,
100 million small-subtree lookups took 11.70 s after 246 ms of index
construction. That run peaked at 607 MiB under a 1 GiB cap. These
numbers exclude updating the persisted collapsed-path list and rendering.

```sh
bun benchmarks/diff-folder-index.ts 100000 2000 --scan
bun benchmarks/diff-folder-index.ts 100000 2000
bun benchmarks/diff-folder-index.ts 1000000 100000000
```

All 17 diff-tree tests and the production recursive collapse and compact
Jump to file checks passed.

The metadata model picker retry passed after scoping the provider
click to its tab. The browser ledger has 1,302 passes, 49 failures, one
skip, and 106,681 next-frame timings.

## Ordering diffs without rendering intermediate rows

Tree construction splits each path at its last separator instead of
allocating an array of segments. Legacy diff snapshots walk the sorted
tree directly to produce document order. That walk uses the same
directory-first sort and avoids calculating display totals or allocating
folder and file rows for a list that only needs file records.

| Fixture | Before | After |
| --- | ---: | ---: |
| Build tree for 100,000 files | 31.29 ms | 16.21 ms |
| Order 100,000 files | 44.15 ms | 17.91 ms |
| Order one million files | 408.98 ms | 266.17 ms |

One hundred ordering passes over the same million-file input took
22.33 s at 1.2 GiB peak memory under a 2 GiB cap. That is 100 million
file visits across passes. Timings exclude input creation, transfer,
and rendering.

```sh
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/diff-order.ts 100000 '' --tree
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/diff-order.ts 1000000
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/diff-order.ts 1000000 '' --order 100
```

All 41 targeted unit tests passed. Production browser scenarios passed
for streamed changes, legacy comparisons, document and tree ordering,
and the New agent tab transition retry. The browser ledger now has
1,303 passes, 48 failures, one skip, and 106,679 next-frame timings.

## Reusing streamed diff files on refresh

The client matches a manifest entry to the previous file at the same
position when their paths agree. It builds a path lookup only when
positions differ. Inherited files with matching metadata reuse their
file objects and hunks. Identical snapshots keep the previous files
array, which lets the Changes tree retain its existing input.

| Manifest | Refreshes | Before | After |
| ---: | ---: | ---: | ---: |
| 100,000 files | 5 | 104.67 ms | 34.00 ms |
| 1,000,000 files | 5 | 2.89 s | 0.77 s |

One hundred refreshes of a million-file manifest took 14.89 s at
1.2 GiB peak memory under a 2 GiB cap. Each refresh supplied one changed
body. Timing includes client manifest validation and assembly and
excludes wire transport, the initial snapshot, and rendering.

```sh
bun benchmarks/diff-refresh.ts 1000000 5
bun benchmarks/diff-refresh.ts 1000000 100
```

All ten client diff tests passed, including reorder, inherited metadata
changes, and unchanged array identity. The two streamed Changes
browser checks and the submitted draft retry passed. The browser
ledger has 1,304 passes, 47 failures, one skip, and 106,731 next-frame timings.

## Indexing streamed manifest chunks once

The client tracks manifest paths and expected body paths as each chunk
arrives. It reuses the entry index for duplicate checks across chunks
and builds the body lookup from the candidate paths when the first
body frame arrives. Omission-only diffs avoid building a body set.

| Manifest | Chunked refreshes | Before | After |
| ---: | ---: | ---: | ---: |
| 100,000 files | 5 | 47.82 ms | 38.10 ms |
| 1,000,000 files | 5 | 1.04 s | 0.76 s |

One hundred refreshes of a million-entry manifest took 17.79 s and
peaked at 1.1 GiB under a 2 GiB cap. Each refresh splits the manifest
in two and supplies one changed body. Timing covers validation and
assembly, excluding wire decoding and rendering.

```sh
bun benchmarks/diff-refresh.ts 100000 5 '' --chunks
bun benchmarks/diff-refresh.ts 1000000 100 '' --chunks
```

All 12 targeted client tests passed, including duplicate manifests,
duplicate bodies, and bodies without a corresponding manifest entry.
Production browser checks passed for one-file streamed refresh, compact
Changes reopening, and the fullscreen workspace creation retry. The
browser ledger has 1,305 passes, 46 failures, one skip, and 106,777
next-frame timings.

### Revision 101 diff file retention

Five passes over a million files with one changed file and stable path order
took 1,508 ms before the change and 57 ms after it. The 2 GiB, swap-disabled
Bun benchmark measured client-side structural sharing and verified that the
updated file survived. The common case now avoids building a path index and
allocates a replacement array only on the first changed file.

### Revision 102 Changes tree refresh

Run `bun benchmarks/diff-tree-refresh.ts 1000000 5 --baseline` and repeat
without the flag. In separate Bun processes within a 3 GiB, swap-disabled
scope, five body-only updates took 619 ms with five tree rebuilds and 127 ms
with zero rebuilds. The timed loop includes file sharing and tree construction,
folder totals, and row flattening when the file header array changes. One
hundred updates of the same million-file fixture took 2.20 seconds with zero
rebuilds. The fixture stays at one million resident files, and the benchmark
excludes initial tree load and rendering.

### Revision 103 Changes tree compression

On 100 million resident file references spread across 100 leaf directories,
compressing the tree took 258 ms before and 76 ms after. It previously copied
all 100 million references and now reuses the child arrays. The processes ran
separately with a 3 GiB cap and no swap. Each array uses a shared file node to
isolate compression and keep memory bounded. This fixture excludes building
the tree from distinct paths, row flattening, and browser painting.

The desktop Changes rail now keeps its file menu mode stable during inline
review edits. The compact Jump to file sheet uses the same stable header array
as the rail, so body-only refreshes can skip its tree work too.

### Revision 104 indexed Changes tree rows

Twenty toggles of a small folder beside one million distinct file rows took
320 ms with eager flattening and 0.40 ms with the visible-row index. One hundred
toggles took 0.52 ms with the index. Run `bun benchmarks/diff-collapse.ts
1000000 20 --flat-toggle` and repeat with `--indexed-toggle`. Both runs used a
3 GiB cap with swap disabled. Timing includes row layout data construction and
edge lookups, and excludes initial tree construction and browser rendering.

The desktop/web list ranks file rows on demand instead of allocating one row
per file on each toggle. Folder-heavy trees still pay work proportional to
visible folders. Native mobile keeps its sheet-aware list.

The shared-node fixture in `diff-tree-compression.ts 100000000` also measured
100 folder toggles over 100 million resident file references in 1.56 ms.
Each collapse hides one million rows. The timed portion excludes compression,
folder totals, and painting.

### Revision 105 initial Changes tree build

The tree builder reuses the previous file's directory lookup and skips
sorting sibling arrays already in order. With one million grouped,
ascending paths, the median of three cold construction runs dropped from
116 ms to 85 ms. With interleaved, descending paths, the corresponding
median was 221 ms before and 222 ms after. Each process ran with a 3 GiB
memory cap and swap disabled.

One cold run with ten million distinct grouped paths took 2.27 seconds
before and 1.87 seconds after, within a 4 GiB cap. Run
`bun benchmarks/diff-order.ts 10000000 - --tree 1 --grouped` and pass a
path to the previous diff-tree module in place of `-` for a baseline.
Timings cover tree construction and exclude fixture creation and UI paint.

### Revision 106 Changes toolbar on body-only refreshes

Twenty body-only revisions of a million-file fixture with every file collapsed
took 951 ms of toolbar computation before and 45 ms after. The new path
computed the totals and collapse status once, including the initial scan.
One hundred revisions took 49 ms with the same single scan. The 3 GiB,
swap-disabled benchmark models the toolbar's reference dependencies, and
excludes diff sharing, tree construction, and paint. Run
`bun benchmarks/diff-toolbar.ts 1000000 20 --baseline` and repeat without
`--baseline`.

### Revision 107 diff viewport cache

The viewport cache no longer sorts every collapsed path and serializes it
into a key on scroll. It compares the immutable set reference first, then
uses membership for distinct sets. Exact cache hits also reuse an unchanged
source file array without checking each file reference.

In a fixture with one live file and saved collapse paths from previous
diffs, 20 viewport positions with one million saved paths took 1.41 s before
and 1.02 ms after within a 3 GiB cap. Five positions with ten million saved
paths took 5.27 s before and 0.69 ms after within a 4 GiB cap. Both caps
disabled swap. These timings cover calls to the model cache after creating
the saved set, and exclude drawing and large live-file model construction.

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json
benchmarks/diff-viewport-cache.ts 1000000 20`. To compare a baseline, save
the previous workspace cache module beside the current one and pass its
absolute path as the third argument.

### Revision 108 collapsed diff document builds

Five rebuilds of a fully collapsed million-file model dropped from 2.42 s to
0.61 s in a 4 GiB, swap-disabled scope. The fixture shares a 100-hunk array
across the million file bodies, so it stresses 100 million logical hunk
references per rebuild. The model skips reading hidden hunks, and only
indexes reusable body rows when an expanded file needs them. The benchmark
excludes the initial model, collapse-state persistence, and painting.

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json
benchmarks/diff-viewport-cache.ts 1000000 5 - --collapsed-model`. For a
baseline, place the previous model module beside the current one and pass
its absolute path in place of `-`.

### Revision 109 collapsed diff viewport reuse

Five viewport changes on a fully collapsed million-file diff went from
1,281 ms and five model rebuilds to 0.22 ms and no rebuilds. One hundred
viewport changes took 0.46 ms with the initial model retained. The desktop
and web cache can reuse that model because it contains no body rows to
materialize. A file, collapse selection, typography, or review geometry
change can still invalidate the model.

The initial model is built before timing within a 4 GiB, swap-disabled
scope. Run `bun --tsconfig-override paseo/packages/app/tsconfig.json
benchmarks/diff-viewport-cache.ts 1000000 5 - --collapsed-viewport`, or
supply the previous workspace cache module in place of `-`. These timings
are model-cache calls and exclude painting.

### Revision 110 project resolution for active conversation pages

A warm registry with one million projects, 32 active projects, and 64 active
workspaces took 127 ms before and 0.62 ms after for ten calls to the project
placement prefilter. Project reads dropped from ten million to 320. The
daemon now reads each distinct project referenced by an active workspace
once, excluding archived or missing projects before querying conversations.

A 100-million-project logical fixture generated records only for point
lookups. It resolved 100 calls in 4.73 ms with 3,200 lookups. Both fixtures
ran under a 3 GiB cap with swap disabled. Timings exclude registry loading,
workspace discovery, and conversation ranking and delivery.

Run `bun benchmarks/active-project-workspaces.ts 1000000 10 --baseline`
and repeat without `--baseline`. Run
`bun benchmarks/active-project-workspaces.ts 100000000 100 --logical`
for the lazy fixture.

### Revision 111 stored conversation recency ranking

The daemon now retains the numeric timestamp when choosing between a
stored conversation's metadata update and last activity. Ranking and
snapshot projection can consume it directly, eliminating a third parse
when both inputs differ. Invalid and legacy timestamp formats retain
their existing Date.parse behavior.

Three top-200 rankings over one million distinct records took 885 ms
before and 802 ms after. A 100-million-record run took 28.55 s before and
27.81 s after, with a 3 GiB cap and no swap. The harness generates
million-row batches and merges their top 200 to verify the global result.
It times ranking and merging, and excludes record generation, catalog
reads, and delivery. This ascending fixture makes most rows challenge
the rank boundary. Run `bun benchmarks/conversation-recency.ts 100000000
1` and add `--baseline` to measure the previous timestamp calculation.

### Revision 112 conversation history text matching

History search caches which query terms are already satisfied by a project's
workspace name, branch, and project name. It evaluates each conversation's
title against the remaining terms. The cache is request-local, bounded to
512 placements, and a placement must repeat before its computed matches are
cached.

With one million matches cycling through four placements, the median
`stripe bulling` check fell from 1,112 ms to 494 ms and `missing result`
fell from 1,108 ms to 489 ms. With 100,000 distinct placement objects the
same checks rose from 114 ms to 122 ms and from 116 ms to 123 ms. At 100
million checks cycling the four placements, `payments` took 27.12 s under
a 3 GiB cap with swap disabled. The timings measure the predicate and
exclude candidate discovery, ranking, and delivery.

Run `bun benchmarks/agent-history-matching.ts 1000000
--baseline=/tmp/previous-agent-history-search.ts --runs=4` with a copy of
the previous matcher. Use `--distinct` for unique placement identities or
`100000000 --query=payments --stress` to time a single stress pass.

### Revision 113 conversation placement and scan fairness

A page now uses resolved workspace placements directly. Cold placements
still start in ordered batches of at most 25. Every 8,192 candidates the
scan yields to the daemon event loop, and the collector stops after the
next-page probe.

In a 3 GiB, swap-disabled scope, a search that rejects 100 million distinct
generated rows in one workspace before finding its sole match went from
10.10 s to 3.88 s. A queued immediate callback ran after 2.17 ms instead
of waiting about 10.10 s for the scan. There was one placement lookup.
The benchmark includes row generation and the page collector. It excludes
catalog discovery, ranking, and delivery. Run
`bun benchmarks/conversation-page-placement.ts 100000000 --distinct` and
add `--baseline` for the previous collector.

### Revision 114 bounded conversation ranking and event-loop latency

The daemon's large, single-key conversation pages now scan ranking candidates
in batches of 8,192 and yield between batches. Ranking uses the same bounded
prefix, timestamp ordering, ID tie-break and cursor checks.

On one million candidates, a queued immediate callback ran after 3.73 ms
with cooperative ranking and after 283.33 ms with synchronous ranking.
Total ranking time was 296 ms and 283 ms, respectively. Across 100 million
distinct candidates generated in million-row batches, total ranking and
merge time was 29.56 s cooperative and 28.55 s synchronous. The global top
200 matched in both cases. These were 3 GiB, swap-disabled runs.
Fixture generation and discovery are outside the timed ranking work, and
full-sort fallbacks stay synchronous.

Run `bun benchmarks/conversation-recency.ts 1000000 1` and repeat with
`--cooperative`. Use `100000000 1` for the batched stress run.

### Revision 115 bounded conversation history search

For large single-key searches, the daemon checks a bounded ranked prefix
first. If that fills the page and next-page probe, the request skips the
remaining candidates. Otherwise it scans the tail and only ranks matching
rows, keeping at most twice the remaining page size in the rank buffer.
Legacy invalid keys and multi-key sorts still use the existing full sort.

On a million-row fixture with about one match per 10,003 rows, filtering
and ranking dropped from 301 ms to 51 ms. A query matching every row went
from 212 ms to 21 ms. For 100 million distinct generated rows in million-row
batches, the sparse case dropped from 33.98 s to 4.13 s and returned the
same global top 200. Runs were capped at 3 GiB with swap disabled. Timings
exclude fixture generation, catalog discovery, global merge, and delivery.

Run `bun benchmarks/conversation-search-page.ts 100000000` and repeat
with `--baseline`. Use `1000000 --dense` to check the broad-query path.

### Revision 116 deferred stored conversation snapshots

Search tail filtering now uses stored visibility, label, status, attention,
and project fields when the filter can be answered from those fields.
It builds the full stored snapshots for the selected page and next-page
probe. Filters with a thinking option still use the projected value.

In a 3 GiB, swap-disabled scope, a million stored candidates with a
nonmatching prefix and a dense matching tail went from 1,138 ms and
999,500 snapshot projections to 296 ms and 201 projections. A
100-million-candidate run in million-row batches took 32.96 s, projected
201 rows per batch, and verified the global top 200. Timing covers
filtering, ranking, and projection and excludes fixture generation,
catalog reads, global merge, and delivery.

Run `bun benchmarks/conversation-search-page.ts 1000000 --stored-tail`.
For the previous bounded search, save the previous directory-page module
beside the current module and pass its absolute path as `--previous=...`.

### Revision 117 provider settings list rendering

The provider list now renders directly from the ordered snapshot. It visits
each entry once and skips building mode definitions that the list never reads.
With 30,000 distinct providers, the previous list preparation performed
450,015,000 provider comparisons. The current path visits 30,000 entries.
A one-off Bun array benchmark of the previous lookup pattern took 650 ms at
that size and verified identical output order. It excluded React rendering,
installation probes, and daemon traffic.

### Revision 118 split pane drag previews

Split groups compute child visibility when the layout tree or maximized pane
changes. Drag previews reuse those results instead of recursively traversing
the same subtrees twice per update. Group rendering also reuses the first and
last visible child indices for the window chrome.

A synthetic Bun check ran the previous and current flex calculations for
5,000 preview sizes against a subtree with 10,000 hidden leaves preceding a
visible leaf. Both returned the same aggregate flex. Calculation time fell
from 127 ms to 2.3 ms in a 256 MiB scope with swap disabled. The timed loop
excludes the one-time visibility calculation, React, and browser layout.

The divider-tracking browser cases passed. Across 162 pointer moves per run,
p95 dispatch was 12.5 ms in the earlier recording and 13.6 ms after this change.
The p95 next-frame measurement was 16.3 ms and 17.3 ms respectively.
These single runs show no browser-level latency improvement.

### Revision 119 qualified worktree base refs

Explicit local and remote-tracking branch refs now use one exact Git lookup.
At one million packed refs the lookup returned the requested branch in 6.1 ms.
The listing-based path, exercised with the equivalent unqualified name,
took 2.13 s and missed the branch near the end of the truncated output.
At 100 million packed refs (7.70 GB), the exact lookup found the target in
10.5 ms. Fixture generation and worktree creation were outside the timer.
Both runs used a 3 GiB scope with swap disabled.

Run `bun benchmarks/worktree-branch-name.ts 1000000 --exact-base --baseline`
and `bun benchmarks/worktree-branch-name.ts 100000000 --exact-base`.

Re-running the 100-million-ref lookup after the v0.20.1 rebase returned the
same target in 9.7 ms under the same memory cap.

### Paseo Bun 0.20.1-bun.2 named worktree base refs

Unqualified branch names now use exact lookups for candidate refs and read
upstream metadata only for the named local branch. A named local branch at
the end of 100 million packed refs resolved in 11.5 ms under a 3 GiB memory cap
with swap disabled. The timer excludes fixture generation and worktree creation.
This fixture has no configured remotes. Automatic default-branch selection
still enumerates refs.

At one million refs, the named lookup took 8.1 ms. The original listing and
ref-name extraction took 2.21 s and truncated before reaching the target.

Run `bun benchmarks/worktree-branch-name.ts 100000000 --named-base` or
`bun benchmarks/worktree-branch-name.ts 1000000 --named-base --baseline`.

### Paseo Bun 0.20.1-bun.3 cached origin default branch

Repositories with a valid cached origin HEAD now resolve the default branch
through exact Git lookups. Checkout metadata also uses this path and reads
tracking metadata for the relevant local branches only. Repositories without
a valid cached origin HEAD still use the existing fallback.

The cached origin default resolved in 7.9 ms with one million packed refs
and 8.1 ms with 100 million packed refs. At one million refs the old listing
and ref-name extraction took 2.23 s and truncated before the target.
Runs used a 3 GiB cap with swap disabled. The timer excludes fixture
generation, checkout metadata assembly, and worktree creation.

Run `bun benchmarks/worktree-branch-name.ts 100000000 --origin-default` or
`bun benchmarks/worktree-branch-name.ts 1000000 --origin-default --baseline`.

### Paseo Bun 0.20.1-bun.4 workspace timestamp hover

The web sidebar now applies timestamp contrast in the same CSS hover rule
as the row background. The color no longer waits for the 60 ms action-button
timer. The plugin theme regression reads both computed colors during the
pointer-over event, and it also checks selected colors and theme overrides.

With 48 seeded workspaces and six visible rows, Chromium reported up to
4.65 ms of main-thread task time per sampled workspace pointer enter and
7.16 ms per chat pointer enter across 12 samples each. The test used a
development Metro bundle. It measured browser task time and did not compare
against an earlier build or measure frame presentation.

### UI timing recorder teardown

The recorder now waits up to 100 ms for an already-pending animation frame
before flushing a visible page at test teardown. If no frame arrives, the
event keeps a null next-frame measurement.

Nine focused Chromium tests passed. The rerun recovered next-frame evidence
for all eight scenarios that previously had trusted events but no frame
sample. The cumulative ledger has 109,784 events and 109,216 next-frame
samples across recordings from multiple revisions. It still lists 48 scenarios
without trusted events, one fixme, and one skip.

### Paseo Bun 0.20.1-bun.5 divider hover feedback

Fine-pointer web dividers now paint the accent highlight via CSS, removing
the 150 ms timer and React hover state update. The browser regression checks
opacity inside the pointer-over handler, before a delayed update could run.
Native fine-pointer handlers now set the highlight on entry without a timer.

Five Chromium cases passed across four-pane resize, fine and coarse pointer
tracking, and the Explorer divider. The Explorer test verified no pane
renders or shared stylesheet mutations during the drag preview. The 150 ms
figure is the removed delay, with no claim about physical frame presentation.

### Paseo Bun 0.20.1-bun.6 repeated divider previews

A divider calculates the adjacent pane bounds once per drag. When the
calculated size stays the same, it reuses the previous preview and skips
the preview callback. A pointer returning to the movable range previews
again, and release commits the final size.

In a synthetic 32-pane workload with 100 million moves, all but the last
beyond the clamp, preview callbacks dropped from 100 million
to two. The loop went from 1.40 s to 0.49 s, with identical committed sizes.
The alternating in-range workload retained every preview and went from
1.44 s to 1.88 s, approximately 4.5 ns added per move. Both samples ran in
512 MiB scopes with swap disabled and exclude DOM and layout work.
Four Chromium drag cases and eight resize unit tests passed.

Run `bun benchmarks/resize-handle-previews.ts 100000000` and repeat with
`--moving` for the in-range case.

### Paseo Bun 0.20.1-bun.7 terminal touch focus

The terminal now attaches a passive move listener only while a primary touch
can become a tap. It detaches at the drag threshold, on release or cancel,
or when the terminal stream changes. Mouse moves and sustained drags no
longer enter the React tap-to-focus handler.

Across four matched Chromium touch scenarios, 98 terminal pointer moves per
run had p95 dispatch of 39.4 ms before and 32.8 ms after. The p95 next-frame
measurement was 40.7 ms before and 33.3 ms after. Both runs used one browser
worker, a development Metro bundle, and a 7 GiB cap with swap disabled.
This is one before-and-after run of the browser harness. Five terminal
cases passed, including alternate-screen and mouse-mode input.

### Paseo Bun 0.20.1-bun.8 terminal swipe tracking

The terminal now attaches its swipe listener only during a candidate gesture.
A recognized horizontal swipe, a vertical gesture, or pointer end removes
the listener. Each move in the recognition window computes its horizontal
and vertical distance once.

Six focused Chromium cases passed, including new left and right swipes that
move Explorer and the sidebar into the viewport. The four matched vertical
scenarios recorded 98 terminal pointer-move samples per run. Their p95
next-frame timing was 33.3 ms before and 33.0 ms after, with no established
browser-level improvement from this single comparison.

### Paseo Bun 0.20.1-bun.9 Import Session initialization

The Import Session component defers mounting its provider, query, and list
consumers until the sheet first opens. It stays mounted afterward so closing
and reopening keeps its existing reset and cache-refresh behavior. The
regression test renders an unopened sheet without query context to verify it
never initializes those consumers.

In paired 48-workspace Chromium profiles, task time to open History was
143.6 ms before and 146.7 ms after for the first open. The median of three
cached opens was 98.2 ms before and 103.5 ms after. These runs show no
measured History navigation speedup. Twenty-eight unit tests and compact,
desktop Command Center, and New Workspace import journeys passed.

### Paseo Bun 0.20.1-bun.10 History date section index

History uses the chronological ordering it already receives to find date
section boundaries by binary search. The virtual list reads agents directly
from the sorted array and inserts section headers by index. It saves a
full date-classification pass and a second array of row objects.

With 100 million generated sorted rows, section indexing took 104 row
reads and 0.32 ms. The previous classification pass took 100 million
reads and 3.81 s before materializing the rows. The fixture generates rows
on access and uses a 512 MiB scope with swap disabled. Querying, sorting,
fetching additional pages, and rendering were outside that timer.

In one matched 48-workspace Chromium comparison, first History open
took 146.7 ms before and 145.4 ms after in browser task time. The median of
three cached opens was 103.5 ms and 99.0 ms. This small comparison does
not establish a browser-level speedup. Nineteen unit tests and five
History browser cases passed.

Run `bun benchmarks/history-date-index.ts 100000000 --baseline`.

### Paseo Bun 0.20.1-bun.11 chronological History page index

History now indexes non-overlapping chronological pages without flattening
or sorting their conversations. The virtual list reads rows from their
original pages and applies current host labels on access. Overlapping page
ranges still use a stable sort with the same tie order.

In a generated fixture with 200 rows per page, one million rows took
1.8 ms to index and 9,998 row reads. The earlier flatten-and-sort model
took 78 ms and one million row reads. The 100-million-row fixture indexed
500,000 pages in 61 ms with 999,998 boundary reads and verified row access
across the page boundary. Both runs used a 512 MiB scope with swap disabled.
The timer excludes fixture setup, network delivery, and rendering. The
fixture creates rows on access, so this does not measure the memory needed
to retain 100 million real session records.

Twenty-one unit tests and five Chromium History cases passed. Run
`bun benchmarks/history-page-rows.ts 1000000 --baseline` or
`bun benchmarks/history-page-rows.ts 100000000`.

### Paseo Bun 0.20.1-bun.12 overlapping History pages

History merges intersecting chronological ranges and stable-sorts each
affected group once. Pages outside those groups keep their original row
arrays, and equal activity times keep the same order as the global sort.

With one overlapping pair of 200-row pages in a one-million-row fixture,
preparation took 2.5 ms and 10,400 row reads. Flattening and stable-sorting
the complete fixture took 65.9 ms and one million row reads. At 100 million
generated rows, the same overlap took 71 ms and 1,000,400 reads. The
ordered 100-million-row control took 72 ms, versus 61 ms in the previous
revision's single run. The extra indexing overhead is traded for keeping
sparse overlaps from triggering a global sort.

The fixture generates rows on access. The timer excludes fixture setup,
network delivery, and UI rendering. All 22 unit tests and five Chromium
History cases passed, and 10,000 generated page arrangements matched the
global stable sort.

Run `bun benchmarks/history-page-rows.ts 1000000 --overlap --baseline` or
`bun benchmarks/history-page-rows.ts 100000000 --overlap`.

### Paseo Bun 0.20.1-bun.13 History page index allocation

The page index now builds one segment array. It retains boundary rows only
for overlapping groups and materializes rows only in those groups.
Updating host labels also reuses the page index.

For 100 million generated rows in 500,000 pages, median index time across
three runs fell from 73.5 ms to 61.8 ms for ordered pages and from 71.5 ms to
65.2 ms with one overlapping page pair. Both paths ran under the same
512 MiB cap with swap disabled. The timings exclude query delivery and
rendering. Another 10,000 generated page arrangements matched a global
stable sort, including the order of tied rows.

### Paseo Bun 0.20.1-bun.14 History revisits

Reopening History reuses the ordered page index while the query cache holds
the same page snapshot. Overlapping groups remain scoped to the mounted
screen so sorted row copies can be reclaimed on exit.

With 100 million logical rows in 500,000 generated pages, the median of
three runs was 75.0 ms to build the index and 0.22 µs per cached lookup.
Each run performed 100 cached lookups with zero additional row reads.
These measurements cover index work only under a 512 MiB memory cap
with swap disabled. Run `bun benchmarks/history-page-rows.ts 100000000 --revisit`.

### Paseo Bun 0.20.1-bun.15 History date boundaries

Date headers now bound the search to the sections represented in the
ordered snapshot. A 100-million-row history containing only older sessions
dropped from 108 row reads to one. A snapshot entirely from today takes
two reads. A fixture spanning all five date sections took 106 reads,
up from 104 because the two endpoint reads establish the section range.
Both 100-million-row fixtures ran under a 512 MiB memory cap with swap disabled.
Run `bun benchmarks/history-date-index.ts 100000000 --older` and
`bun benchmarks/history-date-index.ts 100000000`.

### Paseo Bun 0.20.1-bun.16 History placement cache

History search limits the per-request workspace placement cache to 4,096
entries. Pending lookups can still be shared, and a completion after
eviction cannot replace a newer result for the same workspace.

With one million candidates in distinct synthetic workspaces and one
final match, the collector went from 444 ms to 166 ms and from 197 MiB
to 46.5 MiB peak cgroup memory. With 100 million candidates it returned
the same expected result in 15.7 seconds and peaked at 471 MiB under
a 512 MiB cap with swap disabled. The first scheduled heartbeat ran
after 3.1 ms. The harness generates candidates lazily and returns mock
workspace lookups, so these figures cover the scan and cache only.
A workspace revisited after eviction can require another lookup.

Run `bun benchmarks/conversation-page-placement.ts 100000000 --unique-workspaces`.

### Paseo Bun 0.20.1-bun.17 archived catalog reads

An archived listing from a reopened SQLite catalog no longer populates the
daemon's mutable agent and workspace indexes. With 500,000 stored records
and 32 active sessions, a single cold listing went from 1,348 to 887 ms
and from 533 to 410 MiB peak process RSS. The follow-up active read went
from 0.07 to 0.41 ms because it used the catalog instead of the previously
hydrated in-memory state. Both runs used a 768 MiB cap with swap disabled.

At one million records, the revised listing took 1.88 seconds and peaked at
717 MiB RSS under a 1 GiB cap with swap disabled. The benchmark reads real
SQLite records and measures the storage call. It excludes request ranking,
placement, network, and rendering. Each archived listing still materializes
the returned records and a repeat listing rereads them from SQLite.

Run `bun benchmarks/agent-catalog.ts 500000 --mostly-archived --archived-listing`.

### Paseo Bun 0.20.1-bun.18 archived search batches

Archived History search reads the SQLite catalog in 2,048-row batches,
yields between batches, and keeps only the best page between batches.
The existing rank and cursor comparisons still break timestamp ties.
An in-flight scan has an upper position bound. Edits and deletions can
affect batches that have yet to be read.

In a sparse search over 500,000 SQLite records, elapsed time fell from
1,002 to 795 ms, peak process RSS fell from 426 to 214 MiB, and the first
event-loop heartbeat fell from 930 to 10 ms. At one million records the
search took 1.59 seconds and peaked at 217 MiB RSS. At ten million records
it took 16.88 seconds, the first heartbeat ran after 10.35 ms, and peak
RSS was 220 MiB. The benchmarks ran with a 1 GiB cap and swap disabled.
They exercise real catalog reads, candidate filtering and page ranking
with fixture workspace lookups. They exclude transport and UI rendering.

Indexed candidate selection is still needed to reduce scan time at scale.
An unfiltered History listing still uses the array-backed path.

Run `bun benchmarks/agent-catalog.ts 10000000 --mostly-archived --archived-search`.
For a matched baseline, use 500,000 records and add `--search-baseline`.

### Paseo Bun 0.20.1-bun.19 unfiltered History batches

Opening History without a query now uses the bounded SQLite scan as well.
The daemon ranks each batch, stops resolving placements after collecting a
page of eligible candidates from that batch, and merges it into the best
page seen so far. Cursor ordering and placement filters still apply.

In a cold 500,000-record SQLite fixture, the first-page request went from
1,004 to 963 ms, peak process RSS from 430 to 216 MiB, and time to the first
event-loop heartbeat from 951 to 11 ms. At ten million records, the scan
took 17.26 seconds, peaked at 224 MiB RSS, and the first heartbeat took 10.6 ms.
The fixture gives all rows the same activity timestamp and uses mock
workspace placement. Runs used a 1 GiB cap with swap disabled.
The first page still requires scanning the archive.

Run `bun benchmarks/agent-catalog.ts 10000000 --mostly-archived --archived-page`.
For a matched baseline, use 500,000 records and add `--search-baseline`.

### Paseo Bun 0.20.1-bun.20 indexed History pages

History's default newest-first order can now seek by the later of the stored
update and activity timestamps. The daemon keeps SQLite positions internal to
its scan and preserves the public cursor's locale-aware conversation-ID tie
order. It stops after a complete page only once the next unread timestamps
are strictly older than the last selected row. Catalogs with timestamps
outside the supported UTC formats use the bounded scan.

On a one-million-record SQLite fixture with distinct activity times, the
first 200-row page plus lookahead took 5.39 ms and a page halfway through
took 1.82 ms. Migrating that existing catalog took 1.82 seconds under a
512 MiB cap with swap disabled. At ten million records, the first and
midpoint pages took 5.46 and 3.49 ms, with 192 MiB peak process RSS under
a 1 GiB cap. The fixture uses mock workspace placement. Timings exclude
transport and rendering. Sparse queries and very large timestamp tie
groups can still require a long scan.

Run `bun benchmarks/agent-catalog.ts 10000000 --mostly-archived --archived-page --history-index`.
To time index creation on an existing catalog, add `--history-migration`.

### Paseo Bun 0.20.1-bun.21 History timestamp ties

For catalogs of fixed-width lowercase UUIDs under the default en-US
collation, SQLite now seeks within a timestamp tie by conversation ID.
History still honors the public cursor and keeps the timestamp-only
cutoff for catalogs or locales where binary ID order differs.

At 500,000 records sharing one timestamp, the first and midpoint pages
fell from 870 and 863 ms with the tie scan to 5.03 and 1.43 ms with the
UUID seek. Both pages read 256 catalog rows instead of 500,000. At ten
million tied records, the first and midpoint pages took 7.14 and 2.23 ms
and still read 256 rows each. The ten-million-record run peaked at 192 MiB
process RSS under a 1 GiB cap with swap disabled. The fixture uses mock
workspace placements and excludes transport and UI rendering.

Run `bun benchmarks/agent-catalog.ts 10000000 --mostly-archived --archived-page --history-ties`.
For the matched 500,000-row tie scan, add `--scan-history-ties`.

At 100 million tied records, the first page took 7.12 ms and the midpoint page
took 2.45 ms. Both read 256 rows. The benchmark process peaked at 306 MiB RSS,
under a 1 GiB cgroup cap with swap disabled. Creating the fixture took 57.6
minutes. The page timings begin after fixture creation and exclude transport
and rendering.

Run `bun benchmarks/agent-catalog.ts 100000000 --mostly-archived --archived-page --history-ties`.

The harness now checks every returned ID in indexed archive pages, including
the lookahead row. At one million SQLite records, both the first and midpoint
pages returned all 201 IDs in order and read 256 rows each. With tied timestamps
and fixed-width decimal IDs (`--decimal-history-ties`), the pages took 6.18 and
1.80 ms. With distinct timestamps (`--history-index`), they took 6.84 and 1.98 ms.
Each run used a 1 GiB cgroup with swap disabled. These timings exclude seeding,
transport, and rendering.

At 100 million persisted records with distinct timestamps, the first page
took 7.65 ms and the midpoint page took 4.57 ms. Each read 256 SQLite rows and
returned all 201 expected IDs in order. The fresh fixture took 37.5 minutes
to seed and the reopened process peaked at 359 MiB RSS. The whole run stayed
within a 1 GiB cgroup with swap disabled. The request measurements exclude
fixture creation, transport, and rendering.

Run `bun benchmarks/agent-catalog.ts 100000000 --mostly-archived --archived-page --history-index`.

### Paseo Bun 0.20.1-bun.22 fuzzy History scoring

The shared fuzzy matcher limits edit-distance work to the permitted band,
reuses three rows of the calculation, and stops at the earliest fuzzy word
because word position outranks edit count. A generated 100,000-case
comparison matched the prior scorer, including exact tiers, offsets,
transpositions, and edit distances.

A one-million-score fixture went from 1.60 seconds to 477 ms with the same
result checksum. The new scorer processed 100 million fixture scores in
41.62 seconds under a 512 MiB cap with swap disabled. This measures shared
text scoring used by History search and highlights, with no database or
UI rendering in the timer.

Run `bun benchmarks/fuzzy-text.ts 100000000`. To compare an earlier scorer,
pass the path of its `text-match.ts` as `--baseline=/path/to/text-match.ts`.

### Paseo Bun 0.20.1-bun.23 clearing History search

Clearing the query now restores the unfiltered result immediately when its
page is cached. Nonempty queries still debounce while the user types.

With the same seeded History dataset and production Chromium exports,
clear-click to restored-row DOM insertion fell from 206.6 to 6.2 ms at
1440 px and from 205.2 to 4.9 ms at 390 px. Each viewport passed on both
revisions. The measure ends at DOM insertion and does not include compositor
presentation. The standalone production export runs with a single browser
worker and no live bundler.

The measurement is in `sessions-search.spec.ts`. Run the cases matching
`restores all History rows` to capture it.

### History navigation phases on Paseo Bun 0.20.1-bun.23

The 48-workspace Chromium interaction fixture now records time from the
browser click to the search-field and first-row DOM insertions. It retains
the existing scripting, layout, style, and automation timings alongside them.

In one production Chromium run, the first open reached the search field at
61.8 ms and the seeded row at 83.7 ms. Across three cached opens, the median
was 60.0 ms to the field and 60.1 ms to the row. Both became available in
the same DOM update on each cached open. These measurements end before
compositor presentation.

The matched row-rendering experiment showed no repeatable improvement across
two test orders and was reverted. The cached result puts the delay before
the row becomes available, with no separate multi-frame wait for cached rows.

Run `sidebar-interaction-performance.spec.ts` with
`PASEO_SIDEBAR_INTERACTION_PERF_E2E=1` and
`PASEO_SIDEBAR_INTERACTION_WORKSPACES=48`. Read `historyOpenTimings` in the
JSON attachment.

### Paseo Bun 0.20.1-bun.24 reselecting History

Pressing the active History item was pushing a second copy of the
screen and clearing the search. The sidebar now skips the duplicate
push while still dismissing an overlay sidebar when applicable.

The Chromium regression reproduced the cleared query on revision 23.
The revised production bundle preserved the input value, matching row,
and browser history length. Seven History cases passed, including
search and host filtering on desktop and mobile viewports.

A separate shell memoization experiment was reverted after two runs in
each order. Median cached History click-to-row time was 58.0 ms before
and 59.3 ms after with the 48-workspace fixture.

### Exact token matches in multi-field search

The shared scorer can stop examining fields for a token once it finds an exact
match. It still checks the other tokens. An exact score has offset zero and no
spread, so a later field cannot outrank it.

On Linux x64, one streaming run over 100 million rows with four fields each
went from 29.40 s to 27.95 s. Both variants returned a checksum of
475,000,000, and the four fixture scores matched individually. This measures
text scoring only. It excludes ranking, rendering, and data retrieval.

Run `bun benchmarks/text-field-scoring.ts 100000000 /path/to/baseline/text-match.ts`.

### Combobox custom-value checks after query refinement

A repeated catalog of 100 million options put the only matching option at the
end. The benchmark primed both implementations with the same shorter query.
Completing that query took 3,429 ms before and 0.110 ms after. Both variants
returned the same existing option and suppressed a duplicate custom row.

This times the refinement after candidate selection is already cached. Opening
a new catalog or starting an unrelated query still searches the catalog.
Run `bun benchmarks/combobox-options.ts 100000000 /absolute/path/to/baseline/combobox-options.ts --refine-custom`.

### Search result highlight spans

History rows without a query skip highlight preparation. With a query, the
renderer returns zero or one span directly and merges longer span lists in
place. Exact and substring ranges avoid lowercasing the display text again.

On Linux x64, a single warmed run across 100 million mixed fields went from
9.14 s to 7.47 s under a 512 MiB cgroup cap. Median times across five pairs at
one million fields were 93.1 to 76.2 ms for mixed matches and 459.4 to 430.0 ms
for the typo-tolerant fixture. The comparison checked each fixture's spans
and the aggregate span count. It measures computation before DOM rendering.

Run `bun benchmarks/search-highlights.ts 100000000 /absolute/path/to/baseline/highlighted-text-segments.ts --mixed --single-sample`.

### Repeated titles in History search

Archived search can reuse the last title match when the same placement
leaves the same query tokens to check. The cache holds one title per prepared
matcher. First-time placement checks also avoid constructing a temporary field
array for each record.

On Linux x64, the predicate took 25.99 s before and 4.00 s after for 100 million
checks in synthetic groups of eight identical titles per placement. A
one-million-record control with unique titles in the same placement took
96.5 ms before and 54.1 ms after, the median of five runs with a query that
required a title match. Both variants returned the same results. The
100-million-check pair ran under a 512 MiB cap with swap disabled.

A separate 500,000-record sparse SQLite search took 1.11 s and had a 15.8 ms
first heartbeat under a 1 GiB cap. That run measured the current catalog
search without a paired baseline. Search still scans candidate batches and
its end-to-end cost grows with the number of candidates.

Run `bun benchmarks/agent-history-matching.ts 100000000 --baseline=/absolute/path/to/baseline/agent-history-search.ts --clustered --single-sample --query='stripe bulling'`.

### Reusing History search state across batches

A History collector prepares one matcher per request and retains bounded
placement and title state between archive batches and between the ranked
prefix and the remaining candidates.

One capped run over 100 million generated candidates took 54.50 s before
and 38.79 s after. The fixture reuses 256 placements in 2,048-row batches
and places its only match in the final batch. Both variants return the same
single result. In a one-million-row control with 2,048 placements, above
the matcher cache capacity, three pairs varied in both directions with
medians of 844 and 873 ms. The timer covers collection and ranking with
synthetic placements. It excludes SQLite reads, transport, and rendering.
The runs used a 512 MiB cap with swap disabled.

Seven Chromium History scenarios on the production web export passed and
recorded 229 trusted events with first-frame callbacks across 94 action
groups. Click to the restored History row took 6.0 ms at 1440 px and 4.4 ms
at 390 px in that run. These measurements end at DOM insertion.

Run `bun benchmarks/history-search-batches.ts 100000000 /absolute/path/to/baseline/directory-page.ts`.
Give the baseline copy absolute imports to the current server modules.

### Status, project, and label filters

Agent directory and subscription filtering now checks the existing status
and project lists directly, without building temporary sets for each row.
Label filtering reads own enumerable keys without building entry tuples.
Blank project keys remain ignored, and matching keys retain their original
whitespace and case.

One warmed pair over 100 million mixed filter checks on Linux x64 took
4.19 s before and 1.29 s after on Bun. The fixture includes label hits and
misses, status misses, and single, multiple, and blank project keys. It
checks each fixture decision and the total match count. The run used a
512 MiB cap with swap disabled and excludes storage, transport, and rendering.

Run `bun benchmarks/agent-structural-filter.ts 100000000 /absolute/path/to/baseline/agent-updates-service.ts`.
Point the baseline copy's runtime import at the current agent projections module.

### Browser sidebar hover feedback

Simple sidebar header rows now use browser CSS for hover and press colors.
Rows that reveal a shortcut or have a trailing control keep their existing
interaction state.

Eight pointer entry and exit cycles over History produced 96 row-subtree DOM
attribute mutations before and zero after in production Chromium. Both builds
changed the fill, text, and icon colors on hover and restored them on leave.
The final build also passed the pointer press and Enter navigation checks.
Nine pointer-entry samples had median next-frame times of 14.1 ms before and
15.2 ms after. The run shows less DOM work without establishing a lower
frame latency.

Run `e2e/browser/sidebar-header-hover.spec.ts` on the production web export
with `PASEO_UI_ACTION_TIMING=1`. The regression test logs the mutation count
before asserting zero, so the earlier build reports its count and fails that
assertion.

In a separate production Chromium profile with 200 seeded Git workspaces and
eight chats, the action recorder captured 480 events with frame callbacks.
The first History open reached the search field at 487.7 ms and the seeded
row at 579.8 ms. Across three cached opens the medians were 164.1 ms to the
field and 164.4 ms to the row. The global New Workspace picker appeared at
250.8 ms on the first open and at a median of 152.7 ms across three repeats.
These are click-to-DOM timings under load. This run used one browser worker
under a 5 GiB cap and establishes a new 200-workspace reference, with no
matched baseline for this workload.

### Sidebar selection during History navigation

Project blocks now use their resolved selection to decide whether to render
again when a workspace route loses or gains focus. An unrelated project keeps
its previous render.

A paired production Chromium CPU profile used 200 seeded Git workspaces,
eight chats, and six visible sidebar rows. The first History row reached the
DOM in 652.7 ms before and 334.7 ms after. Across three cached opens, the median
fell from 367.0 to 254.4 ms. The search field medians fell from 366.4 to
254.3 ms. Chrome reported 575.0 to 297.0 ms of script time for the first open
and 371.7 to 257.3 ms for the median cached open.

These are one profiled run per build with separate fixture seeds. Timing
varies with profiling and host load. The measurements end at DOM insertion.
A separate Chromium test verified that History clears the selected workspace,
Back restores it, and an unrelated workspace stays unselected.

Run the sidebar browser profile with
`PASEO_SIDEBAR_INTERACTION_WORKSPACES=200` and
`PASEO_SIDEBAR_INTERACTION_CPU_PROFILE=1`.

### Populated sidebar benchmark setup

The sidebar profile now seeds all workspaces through one isolated daemon
connection and skips fetching the full project catalog after each create.
At 200 workspaces, this removes 200 catalog reads and 199 seed connections.
Both Chromium profiles passed against the same production export. Seed wall
time was 93.5 s before and 93.7 s after in one run per version. Git repository
creation and workspace creation remain part of setup. The profile records
setup time separately from browser interaction timings.

## Reusing automatically ordered workspace project arrays

Automatic workspace ordering now returns the ordered project array directly.
At one million prebuilt project descriptors and no saved project order, 100
paired samples took 14.83 ms median and 22.10 ms p95 with the previous copy
loop, versus 0.0056 ms median and 0.0136 ms p95 with reuse. The benchmark
exercises the old copy loop through manual ordering with an empty preference
map. These figures measure composition only.

```sh
cd paseo
PASEO_BENCH_WORKSPACE_COMPOSE=1 npm -w @getpaseo/app test -- src/stores/session-store-hooks/selectors.test.ts
```

## Sidebar browser profile with 500 workspaces

The isolated Chromium run passed with 500 workspaces, project grouping, six
visible rows, and no preloaded layouts. Fixture seeding took 243.2 s. This
profile used the static build from before the project array reuse change.

| Interaction | Metric | Time |
| --- | --- | ---: |
| Hover workspace row | Median Chromium task time, 12 samples | 16.94 ms |
| Hover chat row | Median Chromium task time, 12 samples | 5.38 ms |
| Switch chat | Median Chromium task time, 4 samples | 132.54 ms |
| Switch workspace | Median Chromium task time, 4 samples | 301.05 ms |
| Open History | First row visible, first open | 535.90 ms |
| Reopen History | First row visible, median of 3 cached opens | 326.20 ms |
| Open New Workspace | Dialog visible, first open | 440.80 ms |
| Reopen New Workspace | Dialog visible, median of 3 reopens | 367.50 ms |

## Reopening the host project catalog

New Workspace and Import Session reuse the selector across mounts for the same
host IDs. The selector checks the current project and workspace maps before
reusing its result. In 12 paired samples with 100,000 projects and one workspace
per project, median catalog selection fell from 203.36 ms with a fresh selector
to 0.022 ms with a warmed selector. The benchmark measures catalog selection
with unchanged data.

```sh
cd paseo
PASEO_BENCH_HOST_CATALOG=1 npm -w @getpaseo/app test -- src/stores/session-store-hooks/selectors.test.ts
```

Two source-mapped Chromium runs with 200 workspaces measured New Workspace
dialog visibility. The first open took 334.9 ms in the baseline run and
176.3 ms in the candidate. The median of three reopens was 258.2 ms in the
baseline and 166.3 ms in the candidate. Workspace switching, which does not
use the shared picker selector, also varied between the runs (167.8 ms vs
117.3 ms median renderer task time). Treat the dialog timings as observations
from two runs. The paired selector benchmark isolates the cache's effect.

A repeat of the 500-workspace profile with CPU sampling scoped to workspace
switches captured four switches. Median renderer task time was 198.11 ms,
including 118.54 ms of script time and 16.76 ms of style recalculation.
The repeat used the same static build as the earlier run and shows
run-to-run variation. In a separate source-mapped 200-workspace capture,
React context propagation was the largest named JavaScript cost across the
four switch profiles, at 88.73 ms of sampled self time in total.

## Push subscription reconciliation with retained query caches

The push router keeps track of queries with observers and uses that set for
subscription reconciliation and terminal payload delivery. In the opt-in
benchmark, a QueryClient retained 100,000 inactive queries while a terminal
observer attached and detached 333 times. Timed work fell from 1,961 ms to
4.16 ms on the fork and from 3,558 ms to 6.29 ms in a separate upstream run.
Both baselines scanned the full cache 1,000 times, visiting 100 million
inactive entries in total. Both candidates performed zero full-cache reads
during the timed loop. The router's initial scan and fixture construction
are outside the timed interval.

```sh
cd paseo
PASEO_BENCH_PUSH_ROUTER=1 npm -w @getpaseo/app test -- src/data/push-router.test.ts
```

The isolated 200-workspace Chromium smoke run passed after this change.
Median workspace-switch renderer task time was 117.32 ms in the preceding
run and 114.86 ms with observed-query reconciliation. That small difference
is within the run-to-run variation seen in this harness.

### Checkout diff push delivery across retained workspaces

The diff push router indexes cache destinations by normalized checkout and
comparison, and by subscription ID for explicitly routed queries. Matching
retained scopes still receive the snapshot. In a separate paired test, 1,000
pushes with a cache containing 100,000 inactive diff queries took 17.25 s
with full-cache scans and 6.83 ms with the index. The timed loop excludes the
one-time index build. A separate candidate run measured 147.77 ms to mount
the router with the pre-populated cache.

```sh
cd paseo
PASEO_BENCH_DIFF_PUSH=1 npm -w @getpaseo/app test -- src/data/push-router.test.ts
```

The release-34 implementation passed all 64 isolated Chromium tests in
`changes-first-edit.spec.ts` and `changes-pane.spec.ts`. A follow-up stores
the first query for each destination directly and allocates a set only when
a second query shares the destination. In five paired runs with 100,000
retained diffs, median router mount fell from 136.29 to 126.00 ms, and
median post-GC heap growth at mount fell from 67.62 to 54.04 MiB. The
1,000-push loop remained free of full-cache reads in both variants.

```sh
cd paseo/packages/app
PASEO_BENCH_DIFF_PUSH=1 node --expose-gc ../../node_modules/vitest/vitest.mjs \
  run src/data/push-router.test.ts -t 'updates retained diff scopes' --maxWorkers=1
```

## Batching SQLite agent catalog snapshot imports

Legacy catalog import now sends up to 256 records per SQLite statement and
flushes when the accumulated bindings reach 1 Mi UTF-16 code units. It still
uses one transaction, so an interrupted import rolls back completed batches
and leaves the import marker unset. A single oversized record is accepted.
Repeated IDs retain their last input value.

In the capped one-million-record fixture, the final batched implementation
seeded and closed the database in 12.32 s, down from 17.01 s in the preceding
single-row run. Initial trials also favored batching, with wall time varying
between runs. Both final runs reopened the catalog, verified the record count,
read 32 active workspace entries, and completed a sparse request spanning
one million workspace IDs.

```sh
bun benchmarks/agent-catalog.ts 1000000 --mostly-archived --sparse-workspace-request
```

The bounded batch implementation also imported ten million records and
closed the database in 126.26 s with a 2 GiB cgroup limit. The benchmark
reopened the finished catalog and verified all ten million records and
32 active workspace entries.

## Sparse requests with one matching workspace

When the indexed active scan finds zero or one matching workspace, the
result already has the required order. The catalog can return it without
iterating the requested set. Requests matching multiple locations retain
their original workspace order.

With 100,000 catalog records and 32 active conversations in one requested
workspace, five lookup samples per run measured these medians. Creating
the requested set and seeding the catalog are outside the lookup timer.

| Requested workspace IDs | Before | After |
| ---: | ---: | ---: |
| 1,000,000 | 14.47 ms | 0.132 ms |
| 10,000,000 | 114.50 ms | 0.174 ms |

```sh
bun benchmarks/agent-catalog.ts 100000 --mostly-archived --sparse-workspace-request=10000000
```

For multiple matches the lookup still follows requested order. It now skips
result assembly and map deletion for each miss. With two matching workspaces
near the end of the same request and 100,000 catalog records, five samples
per run measured these medians.

| Requested workspace IDs | Before | After |
| ---: | ---: | ---: |
| 1,000,000 | 14.52 ms | 6.74 ms |
| 10,000,000 | 134.01 ms | 52.60 ms |

```sh
bun benchmarks/agent-catalog.ts 100000 --mostly-archived \
  --sparse-workspace-request=10000000 --sparse-second-match
```

A combined ten-million-record fixture and ten-million-ID single-match
request also completed under a 2 GiB cgroup limit. Seeding and closing the
database took 128.46 s. After reopen, the median lookup returned 32 active
records in 0.163 ms, excluding creation of the requested ID set.

```sh
bun benchmarks/agent-catalog.ts 10000000 --mostly-archived \
  --sparse-workspace-request=10000000
```

## Prompt recency for sparse workspace requests

The catalog can seek between populated workspace groups on the prompt index.
For wide requests it tries a bounded number of distinct groups and falls
back to per-workspace probes if the catalog is dense relative to the
request. Matching results retain request order, and excluded agents still
use the next eligible prompt in their workspace.

With 100,000 catalog records and one matching workspace, the median of five
profiled prompt lookups across one million requested IDs fell from 6,522.61
ms to 0.0112 ms. Across ten million IDs, the paired median fell from
70.19 s to 0.0089 ms. These figures exclude construction of the request
set and catalog fixture.

```sh
bun benchmarks/agent-catalog.ts 100000 --mostly-archived \
  --sparse-workspace-request=10000000 --sparse-prompt-request
```

## Sparse requests against loaded workspace indexes

The loaded agent store checks its smaller workspace index for wide Set
requests. If zero or one indexed workspace matches, it can return results
without walking the request. Multiple matches still follow request order.

The benchmark loaded 100,000 records before measuring either lookup. Five
samples per run used one matching workspace with 32 active conversations.
Request creation and catalog loading are outside the lookup timer.

| Requested workspace IDs | Conversation lookup before | After | Prompt lookup before | After |
| ---: | ---: | ---: | ---: | ---: |
| 1,000,000 | 11.95 ms | 0.0088 ms | 3.97 ms | 0.0036 ms |
| 10,000,000 | 105.68 ms | 0.0091 ms | 37.20 ms | 0.0040 ms |

```sh
bun benchmarks/agent-catalog.ts 100000 --mostly-archived \
  --sparse-workspace-request=10000000 --sparse-prompt-request --loaded-sparse-workspaces
```

The portable loaded-index change was also measured on upstream Node with
ten million requested IDs, two indexed workspaces, and one match.
Conversation lookup took 657.09 ms before and 0.0095 ms after. Prompt
recency took 141.43 ms before and 0.0056 ms after. The conversation
baseline copies the input Set.
[Upstream PR #12477](https://github.com/getpaseo/paseo/pull/12477).

## Archived search over 100 million persisted records

The complete Bun run against a disposable, mostly archived catalog passed
under a 1 GiB cgroup limit. Import and close took 50 min 18 s. Reopening
the database took 1.70 ms, and the selective archived search took 240.93 s.
The benchmark reported a 16.46 ms timer heartbeat and 286,708 KiB peak
RSS for the child run. The search still traverses retained data at this
scale.

```sh
bun benchmarks/agent-catalog.ts 100000000 --mostly-archived --archived-search
```

## Pruning untitled records from archived History search

History search can match a workspace name, project name, or branch without
a conversation title. For catalogs with few titled records and at most 64
workspace IDs, the server checks those placement fields first. If none can
match, it visits only rows in the partial title index. Other searches keep
the existing path. A catalog write invalidates the preflight.

For a mostly archived catalog with one million conversations and one title
match, streamed search took 3,925 ms when it visited untitled rows and
3.37 ms with pruning. Both runs used the same schema and returned the same
record. In an upgrade run, reopening a previously seeded
one-million-record catalog, including index creation, took 246.93 ms. That run read one
candidate and found it in 4.05 ms.

```sh
bun benchmarks/agent-catalog.ts 1000000 --mostly-archived --archived-search --scan-untitled
bun benchmarks/agent-catalog.ts 1000000 --mostly-archived --archived-search
bun benchmarks/agent-catalog.ts 1000000 --mostly-archived --archived-search --title-index-migration
```

With ten million records, the pruned search read one candidate and took
3.90 ms after a 1.34 ms reopen. Catalog import and close took 118.82 s
under a 2 GiB cgroup limit.

At 100 million persisted records under the same 1 GiB cgroup limit as the
baseline, the indexed search read one candidate and returned it in 4.24 ms.
The earlier full scan took 240.93 s. This run spent 35 min 8 s seeding and
closing the catalog and 22.07 s reopening it. Both stages are outside the
search timer. The child reported 343,556 KiB peak RSS and a 4.29 ms timer
heartbeat. The fixture has one titled conversation and a workspace name that
cannot match the query.

### Sparse archived search with a workspace-name match

The indexed path can also include sparse placement matches. It combines
matching positions from the workspace index with titled positions and
deduplicates them before applying the existing matcher. The general
paging path still handles dense matches and unbounded workspace inventories.

In a one-million-record catalog with a single matching title and a separate
untitled record whose workspace name matched, search fell from 3,441.86 ms
to 4.51 ms. Both paths returned the same two records. Candidate reads fell
from one million to two.

```sh
bun benchmarks/agent-catalog.ts 1000000 --mostly-archived --archived-search \
  --archived-placement-search --scan-untitled
bun benchmarks/agent-catalog.ts 1000000 --mostly-archived --archived-search \
  --archived-placement-search
```

At ten million records, the same mixed title and workspace-name search read
two candidates and returned both in 4.86 ms. The database reopened in
1.63 ms after a 120.08 s import and close under a 2 GiB cgroup limit.

## Tied History pages with decimal conversation IDs

Canonical UUIDs and decimal IDs can use the same SQL seek under standard
en-US collation. The catalog checks a partial index for IDs outside that
set. With an unsupported ID or collation, History keeps the existing
timestamp-tie fallback.

At one million records sharing the same timestamp, each optimized page
read 256 rows. The fallback read one million rows per page. Both paths
returned matching first and midpoint pages.

| Workload | First page before | After | Midpoint before | After |
| --- | ---: | ---: | ---: | ---: |
| Archived History listing | 2,368.71 ms | 5.21 ms | 2,310.54 ms | 1.51 ms |
| Dense workspace-name search | 2,543.88 ms | 7.84 ms | 2,324.08 ms | 2.72 ms |

```sh
bun benchmarks/agent-catalog.ts 1000000 --mostly-archived --archived-page \
  --decimal-history-ties --scan-history-ties
bun benchmarks/agent-catalog.ts 1000000 --mostly-archived --archived-page \
  --decimal-history-ties
bun benchmarks/agent-catalog.ts 1000000 --mostly-archived --archived-search \
  --decimal-history-ties --dense-archived-search
```

At ten million tied decimal-ID records, the first page took 7.10 ms and the
midpoint page took 2.85 ms. Both still read exactly 256 rows.

Reopening a previously seeded one-million-record catalog took 160.10 ms
including creation of the new partial index. The first and midpoint
pages still read 256 rows each.

```sh
bun benchmarks/agent-catalog.ts 1000000 --mostly-archived --archived-page \
  --decimal-history-ties --decimal-id-index-migration
```

## Cancelling superseded History searches

A newer request in the same History view can stop an older request on the
same connection. The database reader checks for cancellation between batches.
The app also cancels its wait when the query is replaced. Independent History
views and separate connections keep their own requests.

The benchmark deliberately used the full archived scan and scheduled
cancellation after the first fetched batch. Both catalog sizes read exactly
2,048 records before stopping. These figures exclude catalog seeding.

| Catalog records | Search start to abort | Abort to stop |
| ---: | ---: | ---: |
| 1,000,000 | 10.93 ms | 0.047 ms |
| 10,000,000 | 12.68 ms | 0.047 ms |

```sh
bun benchmarks/agent-catalog.ts 10000000 --mostly-archived --archived-search \
  --scan-untitled --abort-archived-search
```

When a placement lookup finishes after cancellation, the SQLite preflight now
stops before reading that workspace's candidate positions. It also stops
preflight if a catalog write has invalidated the plan.

In a one-million-record catalog spread over 64 workspaces, the fixture
canceled the search as its first matching placement resolved. Each run
resolved one placement and read zero conversation records. The old path
still read 4,097 workspace positions after cancellation and returned after
0.743 ms. The updated path read zero positions and returned after 0.267 ms.
These are single runs with an artificial 1 ms delay per placement lookup.
Compare fork commits `afcfbce23` and `9f65f11aa` with the same harness.

```sh
bun benchmarks/agent-catalog.ts 1000000 --mostly-archived --archived-search \
  --abort-archive-preflight
```

## Replacing existing agent catalog records

A full upsert supplies the entire record. It now uses the existing per-agent
write queue without selecting and decoding the previous row. Snapshot merges
and title edits still read the latest queued record.

In three paired Bun runs, replacing 10,000 records in a cold, pre-seeded
100,000-record catalog made 10,000 previous-row reads before the change and
zero after it. Median wall time fell from 387.10 ms to 296.98 ms. The
verified replacement after the timed loop is excluded from the read count.
Compare fork commits `afcfbce23` and `fb6a950e6` with the same harness.

At one million records, three alternating pairs again went from 10,000
previous-row reads to zero. Median process CPU time fell from 376.56 ms to
274.99 ms, and median wall time fell from 395.40 ms to 361.63 ms. An earlier
single pair had a slower candidate wall time, 928.41 ms versus 457.68 ms,
so the wall-clock result varies with system activity.

```sh
bun benchmarks/agent-catalog.ts 100000 --mostly-archived --catalog-upserts
```

## New-tab launcher focus

The browser profile recorded 14.78 ms of sampled self time in the launcher's
native focus call across four workspace switches. The launcher now selects its
first row directly, skips focusing a row that already has focus, and uses the
active row directly for Enter. Unrelated keys never scan rows. Arrow keys
still enumerate the current rows to preserve wrapping and keyboard order.

A synthetic Chromium fixture measured the selector and row lookup only.
Each figure is the median of five batches of 200 lookups. The direct first-row
lookup took less than 0.1 ms per batch at 10,000 and 100,000 rows. The full
query and array copy took 16.9 ms and 558.4 ms, respectively. With 100,000
rows, the Enter target lookup dropped from 534.9 ms to below 0.1 ms per
batch. Focus, rendering, and catalog setup are outside these timers.

```sh
bun benchmarks/new-tab-focus.ts
```

## Collapsed project status during workspace updates

The sidebar now folds workspace status lazily and stops at `needs_input`,
the highest-priority badge. It also reuses the last badge across store
notifications when the project's workspace and agent-activity maps are
unchanged. A new project or pending-create snapshot starts a new selector.

The Bun fixture generated distinct workspace IDs and modeled direct hits in
the workspace index. It did not hold 100 million workspace objects in memory.
For one million placements, a first-row `needs_input` reduced workspace reads
from 1,000,000 to 1 and elapsed time from 141.10 ms to 0.229 ms. With no urgent
row, all one million statuses still had to be checked, in 73.86 ms compared
with 122.97 ms before. A first-row match at 100 million placements read one
workspace in 0.224 ms. A cold scan with no urgent row took 7.57 s.

In the warmed test, 100 unrelated notifications for a project with one
million all-done workspaces used 100 million workspace reads and 9.63 s
before caching. With caching, they used zero reads and 0.058 ms. At 100
million generated placements, the same warmed notifications used zero reads
and 0.064 ms. The warmed timings exclude the initial project scan and
selector setup. These are single synthetic runs, and changes to a relevant
host map can still trigger a project scan.

```sh
bun benchmarks/sidebar-project-status.ts 1000000 first
bun benchmarks/sidebar-project-status.ts 100000000 none 100
```

## Pending-create workspace status lookup

The status reader indexes the latest pending create attempt by host and
workspace once per immutable create-flow snapshot. Subsequent status reads
reuse that index, including misses. Abandoned attempts are excluded.

A Linux Bun run used distinct pending workspaces and alternated 128 hits and
misses after the first lookup. Snapshot allocation is outside these timings.
Index construction moves work into the first lookup and retains one numeric
timestamp per indexed workspace while the snapshot is reachable.

| Pending attempts | First lookup before | First lookup after | 128 later lookups before | 128 later lookups after |
| ---: | ---: | ---: | ---: | ---: |
| 100,000 | 1.43 ms | 19.63 ms | 39.34 ms | 0.107 ms |
| 1,000,000 | 11.24 ms | 240.78 ms | 1,049.10 ms | 0.128 ms |

The benchmark captures the trade-off for large snapshots. A new snapshot
still needs an index build even when very few rows subsequently read it.

```sh
bun benchmarks/pending-workspace-status.ts 1000000 128
```

## Pending draft notifications on the workspace screen

The screen subscribes to whether one of its draft tabs has an active create
attempt on the current host. It reuses the draft ID list when focus changes
keep the same tab snapshot. Unrelated draft updates leave the selected
boolean unchanged. Tab reconciliation still runs when that boolean changes.

In a Bun fixture with one million generated tab positions and one draft,
100 unrelated notifications previously changed the selected snapshot
identity 100 times. Rechecking the active draft scanned 100 million tab
positions in 311.10 ms. The new selector changed its result zero times and
took 0.253 ms across the notifications. The initial tab pass took 11.08 ms.

At 100 million generated tab positions, the new selector took 0.352 ms
across 100 notifications after a 239.58 ms setup pass. The fixture reuses
tab objects and excludes React rendering, reconciliation and input latency.

```sh
bun benchmarks/workspace-pending-draft.ts 1000000 100 --compare
bun benchmarks/workspace-pending-draft.ts 100000000 100
```

## Focused browser lookup across split panes

Browser focus reads the focused pane's tabs directly. On web and mobile,
workspace focus skips browser synchronization, which is used by Electron.
The lookup still scans the focused pane when it needs to find its active tab.

In a Bun fixture with one browser tab in the focused pane and one million
resident tab references in a different pane, 30 browser-focus lookups fell
from 747.90 ms to 0.167 ms. Reads of the unrelated pane fell from 30 to zero.
With 100 million resident references in the unrelated pane, 30 lookups took
0.367 ms and still read that pane zero times. The fixture repeats a tab
object to isolate the cost of copying and traversing tab references. The
timer excludes allocation, React rendering and browser focus. Run the fixture
with a fork checkout that includes the pane-local lookup.

```sh
bun benchmarks/focused-browser.ts 1000000 30 --compare
bun benchmarks/focused-browser.ts 100000000 30
```

### Repeated focus inside one large pane

Tab membership checks now record the position they found. Browser focus
reuses up to 32 positions per tab-list snapshot, and reordering gives the
pane a different snapshot. The existing membership checks still determine
which tabs remain open.

In a Linux Bun run with two browser tabs at the end of a million-entry pane,
30 alternating lookups went from 78.06 ms to 0.621 ms after membership was
checked. With 100 million resident entries in one pane, the two initial
membership scans took 230.92 ms and 30 warmed browser lookups took 0.459 ms.
The 100-million-entry run peaked at 1.5 GiB under a 2.2 GB cgroup cap. The
fixture repeats an agent tab reference and ID to exercise both arrays. It
excludes allocation, rendering and browser focus.

```sh
bun benchmarks/pane-tab-position.ts 1000000 30 --compare
bun benchmarks/pane-tab-position.ts 100000000 30
```

### Closing, moving, and splitting tabs beside a large pane

`bun benchmarks/tab-departure.ts 1000000 10` times layout actions against the
same input layout and checks the focus successor and unchanged pane identity.
The unrelated pane holds repeated references to a synthetic tab to isolate the
cost of traversing and copying the arrays.

| Action | Before, 1M entries | After, 1M entries | After, 100M entries |
| --- | ---: | ---: | ---: |
| Close | 405.63 ms | 0.87 ms | 1.24 ms |
| Move | 224.13 ms | 0.30 ms | 0.43 ms |
| Split | 151.13 ms | 0.42 ms | 0.44 ms |

Each measurement covers ten actions. The 100M run peaked at 1.5 GiB.
Relocation only needs source-pane membership. Close looks up a parent lazily
and skips parent-map validation when the layout has no parent map, as in this
fixture. Existing parent maps can still require scanning the layout. These
measurements cover layout computation and exclude rendering and persistence.

The `--parent` variant retains one parent relationship in the two small panes
and asserts that each operation preserves it. For up to eight relationships,
validation now checks those endpoints directly. Larger maps build a membership
set to limit repeated scans.

| Action | Before, 1M entries | After, 1M entries | After, 100M entries |
| --- | ---: | ---: | ---: |
| Close | 211.31 ms | 0.97 ms | 1.31 ms |
| Move | 204.64 ms | 0.37 ms | 0.77 ms |
| Split | 170.89 ms | 0.35 ms | 0.61 ms |

Each result covers ten actions. The 100M run peaked at 1.5 GiB. The baseline
includes the preceding optimization for layouts without parent relationships.

The `--dense-parents` variant uses nine valid relationships to exercise the
membership set. Building the set directly from panes removes the full tab-list
copies. At one million unrelated entries, peak process memory fell from
191.5 MiB to 32.9 MiB.

| Action | Before, 1M entries | After, 1M entries | After, 100M entries |
| --- | ---: | ---: | ---: |
| Close | 406.81 ms | 74.84 ms | 6198.06 ms |
| Move | 180.53 ms | 31.33 ms | 3104.20 ms |
| Split | 156.25 ms | 32.50 ms | 3066.55 ms |

Each result covers ten actions. The 100M run peaked at 1.5 GiB. This path
still scans every tab per action, and this fixture repeats references in the
unrelated pane, so it does not measure memory for 100M distinct set entries.

Dense-map validation now tracks only the tab IDs referenced by the map and
stops when it finds all of them. With nine valid links in the small panes,
the backing list in the third pane is never scanned.

| Action | Before, 1M entries | After, 1M entries | After, 100M entries |
| --- | ---: | ---: | ---: |
| Close | 98.40 ms | 1.64 ms | 1.72 ms |
| Move | 51.45 ms | 0.64 ms | 0.65 ms |
| Split | 46.62 ms | 0.46 ms | 0.59 ms |

Each result covers ten actions. The 100M run peaked at 1.5 GiB. The
`--removed-parent-link` case makes the departing tab the parent of another
tab and verifies that closing it removes the link. With 100M entries, ten
closes took 2609.91 ms because a missing endpoint still requires a full scan.
Ten moves took 0.60 ms and ten splits took 0.44 ms in that case.

For one unresolved endpoint, validation uses the pane's membership lookup.
Each large immutable tab ID list retains its latest miss, so subsequent
operations can skip a repeated lookup. In the 100M
`--removed-parent-link` case, the first close fell from 316.12 ms to
46.98 ms. Ten closes fell from 3202.56 ms to 47.39 ms. The first uncached
miss still scans the list. Peak memory was 1.5 GiB in both runs.

A production Expo web export of fork commit `a76159381` passed five Chromium
checks covering draft close confirmation, side-by-side split resize and close,
stacked splits, keyboard tab navigation, and middle-click close with terminal
focus. The one-worker run used a disposable daemon and a static bundle server.
It took 18.9 seconds with a 3.5 GiB peak. These were functional checks.

### Production sidebar profile with saved layouts

Chromium ran the project-grouped sidebar scenario against the production web
export of fork commit `a76159381`. The isolated daemon held 100 Git workspaces,
and the browser held eight chats in the active workspace and 1,000 saved
layouts. The recorder captured 481 trusted events with next-frame callbacks
in 151 event-and-target groups.

| Interaction | Samples | Renderer task median | Maximum |
| --- | ---: | ---: | ---: |
| Workspace row pointer entry | 12 | 4.71 ms | 15.28 ms |
| Chat tab pointer entry | 12 | 5.08 ms | 7.25 ms |
| Chat close button pointer entry | 12 | 2.18 ms | 3.24 ms |
| Workspace menu open | 4 | 22.34 ms | 45.91 ms |
| Chat switch | 4 | 70.44 ms | 84.97 ms |
| Workspace switch | 4 | 91.66 ms | 112.89 ms |
| Cached history open | 3 | 103.19 ms | 114.74 ms |
| Repeat global workspace launcher open | 3 | 150.24 ms | 156.78 ms |

Workspace seeding took 45.89 seconds. The test passed and peaked at 2.3 GiB.
Renderer task time includes background activity during the sample. The
workspace launcher became visible 116.40 to 151.40 ms after the click. This
run provides a baseline for the production bundle without an A/B comparison.

### Reusing the launcher project filter

`bun benchmarks/launcher-project-filter.ts 100000000 10` uses a catalog
with repeated remote project references and one eligible local project.
Ten repeated filters fell from 5083.68 ms to 0.023 ms after memoizing
the latest host and eligibility policy for each immutable catalog.
The first filter still scans the catalog and took 230.38 ms, compared to
215.12 ms in the baseline. The fixture also checks that a changed policy or
catalog returns fresh results.

The production Chromium scenario with 100 workspaces and 1,000 saved
layouts passed with the change. Repeat launcher click-to-visible median
was 180.10 ms in this run versus 140.20 ms in the earlier baseline, with
three repeat samples per run. These runs show no browser speedup from the
isolated filter improvement.

### Deferring closed workspace pickers

Three click-to-visible profiles per production bundle used 24 Git workspaces
and 1,000 saved layouts. With source maps, the baseline profiles attributed
10.92 ms of aggregate inclusive sampled time to the combobox component.
After deferring four pickers until first open, that component did not appear
in the launcher-open samples. The pickers remain mounted after first use
so existing close and focus effects still run.

The first launcher click took 142.70 ms in the baseline run and 85.00 ms in
the candidate run. The repeat median moved from 82.90 ms to 81.20 ms, and
the repeat maximum rose from 86.70 ms to 103.20 ms. One first-open sample
per build is insufficient to establish a repeatable improvement. Five
functional Chromium checks passed for project setup, default selection,
existing worktrees, and keyboard selection and dismissal.

### Empty composer measurement

The web composer skips creating a hidden measurement textarea when its empty
line and padding fit the minimum input height. The Chromium component test
verifies the empty mount has no mirror and still measures a 9,000-line edit
with a bounded prefix. The production blank-line sizing check passed.

Under the 24-workspace launcher profile, first click-to-visible moved from
85.00 ms to 80.60 ms. The three repeat opens had a 72.10 ms median and
164.10 ms maximum, versus 81.20 ms and 103.20 ms in the preceding run.
The source-mapped profiles attributed about 7.4 ms to height measurement in
both runs, so the avoided DOM setup does not establish a launcher speedup.

### Provider subagent activity beside idle agents

`bun benchmarks/provider-subagent-activity.ts 100000 10` calls the agent
manager's activity reader with one running public parent, one internal
parent, one unloaded parent in the running index, and a synthetic iterator
of idle parents. The store stub returns both a running and a completed child,
and the harness checks that only the running child is returned.

At 100,000 idle entries, ten reads fell from 176.81 ms to 0.25 ms and
peak process memory fell from 190.7 MiB to 71.1 MiB. Idle-parent visits fell
from one million to zero. With the idle iterator sized to 100M entries,
ten candidate reads took 0.26 ms with ten store calls and zero idle visits.
The 100M entries were available through a generator. This isolates the
manager's dispatch and excludes database I/O and the cost of retaining agents.

The `--scoped` variant reads one parent while the running index exposes
100,000 other active parents. Ten scoped calls fell from 479.38 ms to
0.52 ms, with store requests falling from 1,000,010 to 10 and peak memory
falling from 251.6 MiB to 71.8 MiB. With 100M other active parents available
through the synthetic iterator, ten calls took 0.26 ms and made ten store
requests. Scoped workspace refreshes derive parent IDs from the same agent
payloads they use to aggregate activity. Unscoped refreshes still read the
full running index. The fixture uses a store stub and excludes database I/O.

### Streaming fallback workspace path resolution

`bun benchmarks/workspace-path-fallback.ts 1000000` exercises the fallback
resolver used by registries without an indexed path lookup. The generator
yields repeated unrelated records. The exact-match case puts an archived
match and then an active match first. The ancestor case puts the matching
ancestor last and uses unrelated paths that share its textual prefix.

| Fallback lookup | Before, 1M entries | After, 1M entries | After, 100M entries |
| --- | ---: | ---: | ---: |
| Early active exact match | 26.06 ms | 0.14 ms | 0.20 ms |
| Enclosing directory at the end | 60.93 ms | 17.53 ms | 1404.57 ms |

The early exact match now reads two records. The ancestor lookup still visits
every record but uses one pass and keeps no copy of the catalog. Peak process
memory for the two 1M lookups fell from 78.5 MiB to 22.8 MiB. The 100M run
peaked at 24 MiB. Indexed path lookups and registry loading were outside this
benchmark.

### Streaming workspace label counts and rewrites

`bun benchmarks/workspace-label-scan.ts 1000000` runs the label service's
count and delete planners over a generated stream of unlabeled workspace
records and one archived workspace tagged Blocked and Other. The count
and deletion both return one, and the deletion stage retains the Other label.

| Operation | Before, 1M entries | After, 1M entries | After, 100M entries |
| --- | ---: | ---: | ---: |
| Count affected workspaces | 35.55 ms | 11.10 ms | 170.06 ms |
| Stage label deletion | 35.93 ms | 6.95 ms | 146.02 ms |

Peak process memory fell from 72.8 MiB to 26.2 MiB at 1M entries and was
26 MiB at 100M. Both planners still scan every record. The fixture isolates
the scan and excludes catalog locking, durable writes, and broadcasts.

With the optional repeat count, the label benchmark also measures warm
counts after the registry builds its assignment index. Ten repeat counts
over 1M generated entries fell from 25.51 ms to 0.054 ms. The first count
took 11.96 ms and still scanned the catalog. At 100M generated entries, the
first count took 169.97 ms, ten warm counts took 0.049 ms, and peak process
memory was 29 MiB. Label deletion still scans the catalog. The registry
tests cover count updates after deletion, a direct assignment with duplicate
normalized names, and workspace removal.

The assignment index now retains workspace IDs, so rename and delete stage
only records assigned the requested label. In the warm fixture with one
matching archived record, deletion planning fell from 11.24 ms to 1.11 ms
at 1M entries and took 1.21 ms at 100M entries. The first count at 100M
still scanned the generator and took 186.68 ms. The 100M run peaked at
28.3 MiB. The fixture measures one indexed assignment and excludes durable
writes. Memory for the ID index grows with the number of assignments.

The durable variant `bun benchmarks/workspace-registry.ts 1000000 --sqlite
--label-rewrite` imports 1M distinct workspace IDs and paths into SQLite,
assigns a label, archives that workspace, and times the durable rename and
delete. It reopens the registry after deletion and verifies the archived
workspace and its empty assignment list.

| Operation | Count index only | Assignment ID index |
| --- | ---: | ---: |
| First affected-workspace count | 11.93 ms | 10.09 ms |
| Ten warm counts | 0.096 ms | 0.112 ms |
| Rename one label assignment | 14.04 ms | 4.12 ms |
| Delete one label assignment | 15.64 ms | 2.04 ms |

These are single-run samples, including the label catalog's compound
transaction and workspace persistence. Both full workload processes used
2.3 GiB peak cgroup memory while importing and reopening the catalog. The
100M timing above still describes the synthetic planner fixture.

### Collapsed sidebar visibility with a populated backend

`bun benchmarks/collapsed-sidebar-visibility.ts 1000000 10` renders the
same visibility hook used by the pinned, project, and status groups.
Ten collapsed renders fell from 38.07 ms and 9,999,930 status reads to
3.56 ms and zero status reads. With 100M repeated entries, ten collapsed
renders took 4.39 ms and still read no statuses. The benchmark also opens
the group and checks the seven-row limit. Opening the group still scans
its entries to retain workspaces with active statuses.

The production Chromium status-grouped scenario used 160 Git workspaces
served by an isolated daemon, eight chats, and 2,000 saved layouts for
that host. Each run recorded 472 trusted events with next-frame callbacks
across 166 event-and-target groups.

| Action | Samples per build | Before median / max | After median / max |
| --- | ---: | ---: | ---: |
| Pointer enters workspace row | 12 | 3.25 / 4.37 ms | 2.24 / 6.32 ms |
| Pointer enters chat tab | 12 | 5.94 / 9.66 ms | 4.53 / 9.06 ms |
| Open workspace menu | 4 | 13.70 / 27.92 ms | 11.03 / 24.65 ms |
| Switch chat | 4 | 38.88 / 51.43 ms | 39.52 / 49.63 ms |
| Switch workspace | 4 | 74.25 / 84.88 ms | 56.42 / 107.45 ms |
| Open cached history | 3 | 44.81 / 45.43 ms | 36.70 / 41.24 ms |
| Reopen settings | 3 | 51.61 / 58.11 ms | 44.44 / 46.15 ms |
| Reopen global workspace launcher | 3 | 81.17 / 110.78 ms | 56.10 / 62.70 ms |

These are renderer task-time samples from one run per build. They include
background activity and do not establish an end-to-end speedup for each
action. The workspace-switch maximum regressed in this sample.

The larger chat scenario used 128 chats and 64 Git workspaces created
through the daemon, alongside 2,000 single-tab cached layouts. It passed
in 50.5 seconds and recorded 472 trusted events across 166 groups.
Renderer task medians were 2.74 ms for workspace hover, 7.87 ms for chat
hover, 89.55 ms for chat switching, and 233.31 ms while waiting for the
specific older row tracked by the cached History scenario.
The first launcher took 588.30 ms from click to visible, and repeat opens
took 59.70 to 65.10 ms. This run peaked at 2.4 GiB. The first attempt hit
Chromium's localStorage quota because the harness cloned the 128-tab
layout into every cached workspace. Cached layouts now use a separate
single-tab fixture.

### Web History render window

The History benchmark now measures the first row on open. The older
scenario waited for a seeded chat that could be below the viewport.
Mount counts are sampled separately after the list's initial render batches.

One Chromium run per build used 128 chats, 64 workspaces served by an
isolated daemon, and 2,000 cached layouts.

| Metric | Before | After |
| --- | ---: | ---: |
| Mounted History rows on all four opens | 128 | 46 |
| First row on cold open | 48.60 ms | 51.40 ms |
| First row on cached open, median of three | 25.50 ms | 32.20 ms |
| Renderer task time on cached open, median of three | 49.13 ms | 41.81 ms |

The smaller web window reduced mounted rows by 64%. In this sample the
renderer spent less time on tasks during cached open, and the first row
appeared later. Seven Chromium tests covered History search, including
two-host results and the mobile-width layout. A separate run with the same
workload scrolled to an older chat and verified it entered the viewport.

### Chat selection with overflowing web tabs

Chromium sampled four chat selections per build with 128 backend chats,
64 backend workspaces, and 2,000 cached layouts. The previous build spent
54.76 ms across the four profiles in geometry reads called by the tab strip's
layout effect. The candidate had 3.17 ms of geometry-read samples across
all callers within the same selection measurement.

| Chat selection metric | Before | After |
| --- | ---: | ---: |
| Renderer task time, median | 83.62 ms | 80.89 ms |
| Renderer task time, maximum | 87.07 ms | 85.53 ms |
| Automation wall time, median | 82.87 ms | 80.25 ms |

The action sample ends when the new tab is selected. The candidate gives
the selection a frame to paint before measuring and revealing an offscreen
tab, so the action sample excludes some deferred scroll work. The populated
scenario and two existing overflow tests passed, including wheel panning,
keyboard wrapping, and revealing a newly opened tab after a resize.

### Batched chat tab presentations

Tab presentation slots can report every restored tab in one React commit.
The experimental build combined those reports and copied its presentation
map once per batch rather than once for each changed tab.

| Synthetic entries reported together | Copy per report | Copy per batch |
| ---: | ---: | ---: |
| 256 | 0.562 ms | 0.013 ms |
| 2,048 | 6.252 ms | 0.090 ms |
| 8,192 | 123.803 ms | 0.186 ms |

These are medians from five timed samples of the map update algorithms in
Bun. The baseline copies a growing map and the candidate performs one
batch update. Actual tab restore also includes React, DOM layout, and
browser startup.

In Chromium both builds restored all 256 chats with 64 backend workspaces
and 2,000 cached layouts. The baseline reloads took 1,208, 1,013, and 1,173
ms through observing the selected tab. The batched reloads took 2,265,
2,059, and 1,099 ms. Both builds passed the populated interaction scenario
and the two overflow tests. Keep the batch experiment out of the release
pending an explanation for the slower restore measurements.

The browser-side restore mark separates navigation-to-selection from
Playwright polling. With the same workload the baseline recorded 1,170,
1,121, and 1,081 ms. The synchronous batch experiment recorded 1,425,
1,479, and 1,165 ms. Both restored 256 tabs and passed the populated
interaction scenario. The experiment remains outside the release.

### Focus changes with parent-tab links

Focus-only changes reuse the validated parent map. Layouts that change
membership continue to validate links. The benchmark times 15 focus changes
after constructing a normalized layout with one parent link per child tab.

| Tabs | Before median | After median |
| ---: | ---: | ---: |
| 1,000 | 0.224 ms | 0.000722 ms |
| 10,000 | 2.131 ms | 0.001022 ms |
| 100,000 | 28.186 ms | 0.001593 ms |
| 1,000,000 | 682.875 ms | 0.001283 ms |

These are layout-action timings in Bun. They exclude hydration, persistence,
and rendering. The million-tab run peaked at 1.5 GiB within a 3 GiB cap.
The pinned .7 History date index also passed a separate 100-million-row
synthetic boundary check with 106 reads.

### Restoring parent-linked tabs with unique IDs

Layout normalization now skips duplicate-ID link cleanup after tab repair
finds no ambiguities. The first normalization pass still validates every
parent and child endpoint. A layout with ambiguous IDs still uses the
existing cleanup.

| Tabs | Baseline median | Median with cleanup skipped |
| ---: | ---: | ---: |
| 10,000 | 4.71 ms | 4.59 ms |
| 100,000 | 62.63 ms | 49.35 ms |
| 1,000,000 | 1,040.76 ms | 869.41 ms |

Five normalizations per build used synthetic tabs with one parent link per
child and stayed below 1.8 GiB in a 3 GiB transient unit. Results exclude
browser startup and painting. An additional experiment that also replaced
entry enumeration with a key lookup loop took 1,295 ms at one million
tabs against 1,222 ms for its baseline and was dropped.

### Persisting sidebar width with an unchanged layout catalog

Write validation now reuses a previously validated layout catalog when the
write only modifies metadata. The metadata itself is still validated and
the existing JSON envelope is still serialized. The workload uses eight
tabs per workspace and changes one sidebar width on each write.

| Layouts | Baseline median | Catalog validation cached |
| ---: | ---: | ---: |
| 1,000 | 0.460 ms | 0.237 ms |
| 10,000 | 8.818 ms | 4.221 ms |
| 100,000 | 144.437 ms | 83.957 ms |

Medians are from 20 measured writes per build after four warmups. The
timings include validation and encoding. They exclude browser storage I/O.
The run stayed within a 3 GiB transient unit with a 2.6 GiB peak. A
separate 100,000-layout control changed a focused tab each time and
measured 159.95 ms before and 159.30 ms after. Caching complete individual
JSON entries alone regressed at 100,000 layouts, so that experiment was
dropped.

### Reusing the encoded layout catalog

The write serializer now retains the latest encoded layout catalog and
reuses it while the catalog identity is unchanged. Metadata and version
are encoded on each write.

| 100,000 layouts with eight tabs each | Validation and encoding before / after | Including JSON parse before / after |
| --- | ---: | ---: |
| Change one sidebar width | 51.944 / 0.107 ms | 202.149 / 115.163 ms |
| Change one focused tab | 105.685 / 110.093 ms | 250.645 / 214.292 ms |

Both builds reused validated catalogs. Each median covers 20 measured
writes after four warmups. The focus-write control rebuilt the encoded
catalog every time. The run peaked at 2.4 GiB within a 3 GiB transient
unit. Results exclude browser storage I/O and rendering.

### Explorer sidebar drag with populated layouts

Chromium drove four 12-step Explorer resize drags in a workspace with
256 backend chats. The isolated daemon served 64 workspaces and the
browser held 2,000 inactive cached layouts. The width changed to 380,
350, 380, and 320 pixels and each value was verified in local storage
on both builds.

| Drag metric, median of four | .7-era web build | .9 web build |
| --- | ---: | ---: |
| Renderer task time | 524.00 ms | 375.34 ms |
| Script time | 317.23 ms | 229.50 ms |
| Style recalculation time | 91.90 ms | 65.68 ms |
| Automation wall time | 622.69 ms | 479.34 ms |

These are single-run samples per build. The comparison includes other
changes between the builds and the timer ends at pointer release. It does
not measure the deferred write or attribute the drag difference to the
persistence changes.

A separate .9 run collected source-mapped CPU profiles across the four
drags. Inclusive samples attributed 335.46 ms to
`workspace-desktop-tabs-row.tsx`, 226.66 ms to `resize-handle.tsx`, and
192.67 ms to `use-file-tab-menu.tsx`. Inclusive timings can overlap.
The scenario passed in the profiled run as well.

### Mounting file actions from desktop file-tab menus

Desktop tab chips now build file actions inside the file-menu entry.
The baseline ran the file-action hooks even while rendering agent tabs.
In source-mapped Chromium runs with 256 backend chats, 64 workspaces,
and 2,000 cached layouts, the four Explorer drags gave these medians.

| Metric | Before | After |
| --- | ---: | ---: |
| Renderer task time | 372.41 ms | 339.99 ms |
| Script time | 240.25 ms | 173.77 ms |
| Style recalculation | 63.68 ms | 71.89 ms |
| Automation wall time | 473.92 ms | 458.83 ms |

The baseline attributed 192.67 ms of inclusive drag samples to
`use-file-tab-menu.tsx`. The same file had no samples in the desktop-only
candidate. The populated scenario and the focused file-tab context menu
test passed. The latter also passed on an upstream-main build and exercised
the Reveal in Files action. These are single runs with four drags per build.
An intermediate change that also modified compact tabs yielded higher total
drag task time and was dropped.

### Explorer resize scroll correction

During a web pointer resize, the handle now checks for horizontal window
scroll when a scroll event occurs, at pointer down, and at cleanup. A
pointer move can update the resize preview without first reading the
window scroll position.

| Median of four 12-step drags | Before | After |
| --- | ---: | ---: |
| Renderer task time | 339.99 ms | 286.43 ms |
| Script time | 173.77 ms | 150.32 ms |
| Style recalculation | 71.89 ms | 65.76 ms |
| Automation wall time | 458.83 ms | 391.49 ms |

The production Chromium run restored 256 backend chats across a 64-workspace
fixture with 2,000 cached layouts. All four widths still persisted.
Source-mapped samples at the scroll reset fell from 256.79 ms to 226.86 ms
across the four drags. These are single runs per build and exclude the
deferred persistence write.

A separate Chromium component test forces the document to scroll 80 pixels
during a drag with the pointer held still. It failed on upstream main with
the document still at 80 pixels and passed with the event-driven correction.
The test also checks that the resize commits the expected width.

### Reusing the layout of overflowing pointer tabs

Pointer-mode tabs preserve their natural widths while the row is too
narrow to fit their minimum widths. The layout hook now shares one
memoized width input throughout that range. It uses the actual viewport
width once the row can fit the minimum widths.

| Median of four 12-step Explorer drags | Before | After |
| --- | ---: | ---: |
| Renderer task time | 286.43 ms | 196.67 ms |
| Script time | 150.32 ms | 67.41 ms |
| Style recalculation | 65.76 ms | 63.65 ms |
| Automation wall time | 391.49 ms | 283.22 ms |

The source-mapped production Chromium fixture used 256 backend chats,
64 workspaces, and 2,000 cached layouts. Inclusive samples in the desktop
tab row fell from 147.78 ms to 28.47 ms across the four drags. All widths
persisted. Two Chromium overflow tests verified wheel panning and active
tab reveal. Twenty-two unit tests passed, including the fit boundary.
An upstream-main build with the equivalent patch passed its overflow
Playwright test and 22 unit tests.

An independent Open with menu experiment eliminated its hook samples,
but median renderer time was 291.34 ms against 286.43 ms. The experiment
passed the file-panel picker test and was left out.

### Tab width changes and measured labels

Once the container has a measured width, changing that width does not
invalidate the natural label measurements. Key the measured-track effect
on the presence of a measured width so repeated resize events skip the
label scan. Changes to the label widths, label text, tab order, or
measurement readiness still update the track.

The populated Chromium scenario and both overflow tests passed. In the
same 256-chat, 64-workspace, and 2,000-layout scenario, median task time
across four drags was 196.67 ms before and 172.35 ms after. Median script
time went from 67.41 ms to 57.21 ms. Every resize width persisted.
These are single runs per build. The upstream overflow Playwright test
also passed with both tab-layout changes.

### Bounded-memory cursor paging over 100 million synthetic conversations

The benchmark generates each candidate on indexed access. It verifies all
201 returned IDs by inverting the fixture permutation. It avoids allocating
a 100-million-record array and uses numeric timestamps for the lazy mode.

| One cursor page | Wall time | Transient unit peak memory |
| --- | ---: | ---: |
| Bounded synchronous scan | 6.70 s | 68 MiB |
| Cooperative bounded scan | 14.09 s | 54.1 MiB |

The cooperative scan recorded 2,392 samples from a 5 ms timer. Lateness
was 2.22 ms at p95 and 34.88 ms at the maximum. Both runs used a 512 MiB
memory cap and a one-CPU quota. These are synthetic ranking workloads
that exclude record loading, network, and browser rendering.

### Yield cadence over 100 million conversation candidates

Two matched comparisons used the same lazy cursor page, a one-CPU quota,
and a 512 MiB memory cap. Each scan verified the exact 201 returned IDs.

| Yield experiment | Baseline / candidate wall time | Baseline / candidate timer p95 lateness | Baseline / candidate timer max lateness |
| --- | ---: | ---: | ---: |
| 2 ms adaptive slice | 7.13 / 6.91 s | 0.63 / 2.33 ms | 1.44 / 3.99 ms |
| 0.75 ms adaptive slice | 8.29 / 8.25 s | 0.80 / 1.25 ms | 13.03 / 5.71 ms |

The adaptive variants kept the first yield and checked cancellation each
batch. The two timing budgets both raised measured p95 timer lateness.
The existing 8,192-row yield cadence remains in the build. Each table
entry is a single scan, under host load that varied between pairs.

### Cursor position and insertion order at 100 million conversations

The lazy fixture now supports near-newest, midpoint, and near-oldest
cursors. It also accepts oldest-first input, where newer candidates keep
displacing rows in the retained prefix. All scans checked every returned ID.

Checking the page boundary before the cursor lowered the near-newest
sample from 7.03 s to 6.69 s. Midpoint and near-oldest samples were slower
and overlapped other runs, so they do not establish a regression size.
A separate numeric-range shortcut was slower in both sequential pairs:
10.59 to 11.64 s at the midpoint and 9.21 to 10.61 s near the oldest end.
The existing ranker remains in the build.

The oldest-first cooperative scan took 6.74 s, peaked at 49.1 MiB in a
512 MiB transient unit, and recorded 0.65 ms p95 and 2.43 ms maximum
lateness on the 5 ms timer. It used one CPU and excludes storage,
network, and UI rendering.

### Paging 100 million conversations with tied timestamps

The tied fixture gives every synthetic conversation the same timestamp
and verifies the exact page following an ID cursor in the middle of
the catalog. Ranking remains cooperative and uses the 512 MiB cap.

| Experiment | Baseline / candidate wall time | Baseline / candidate p95 timer lateness |
| --- | ---: | ---: |
| Replace already-dominated prefixes in oldest-first input | 6.44 / 6.45 s | 0.57 / 0.83 ms |
| Replace already-dominated prefixes in permuted input | 7.42 / 7.37 s | 0.64 / 0.69 ms |
| Reuse a collator in tied-timestamp input | 7.72 / 9.01 s | 0.72 / 0.83 ms |

The tied baseline verified all 201 returned IDs and peaked at 69.6 MiB.
Both experiments preserved the page. Neither is in the build. These are
single production-ranker runs with synthetic rows and exclude storage I/O.

### Explorer resize with fine pointer steps

On the .11 web build, four 120-step drags with 256 chats, 64 workspaces,
and 2,000 cached layouts persisted widths of 380, 350, 380, and 320 px.
Median renderer task time was 1,191.28 ms per drag, including 531.54 ms
of script time. Median automation wall time was 2,101.61 ms.
These timings cover the complete 120-step drag through pointer release.
The full Chromium scenario passed and peaked at 2.5 GiB in a 3 GiB
transient unit with swap disabled. This run collected an individual CPU
profile for each drag.

The finer input option is available in the [fork benchmark branch](https://github.com/maci0/paseo/commit/6cd6388c3).

Using the web resize observer's width for the desktop tab container removes
one React Native Web offset measurement per container resize. The first
candidate run reduced median renderer task time from 1,191.28 to 1,045.51 ms
and scripting from 531.54 to 462.98 ms. A repeat after extracting the
observer into a local hook measured 1,117.72 ms of task time and 470.79 ms
of script time. The same four widths persisted in both runs. Wheel panning
and active-tab reveal passed, as did the drag preview check for pane renders
and shared stylesheet mutations. The preview test now resets the reason
counters directly so it also works with production React, where the
Profiler commit callback is disabled. These are complete drag samples
from one baseline and two candidate runs on Linux Chromium.

A follow-up replaced both scroll-shade layout measurements with web resize
observer entries. The same fixture passed all four Chromium scenarios,
including the visible overflow shade. Median renderer task time rose from
1,117.72 to 1,125.92 ms and script time from 470.79 to 486.35 ms. The
experiment was dropped. The profile after the tab container width change
still attributed 865.63 ms across four drags to React Native Web's offset
reads, down from 1,040.05 ms in the baseline.

### Explorer resize alongside a three-pane split

A horizontal and a vertical split were present before the four 120-step
Explorer drags. The fixture used 256 chats, 64 workspaces, and 2,000 cached
layouts. On web, split groups now measure the relevant axis once when a
divider drag begins. This avoids measuring them during Explorer resizing.

| Median per Explorer drag | Before | After |
| --- | ---: | ---: |
| Renderer task time | 1,217.57 ms | 1,138.43 ms |
| Script time | 556.58 ms | 487.54 ms |
| Automation wall time | 2,087.04 ms | 2,088.26 ms |

Both runs persisted all four Explorer widths. The candidate passed the
eight Chromium scenarios covering the populated workload, Explorer preview,
and split divider dragging. These figures cover one run per build on Linux
Chromium. Run with `PASEO_EXPLORER_RESIZE_SPLIT=1` and
`PASEO_EXPLORER_RESIZE_STEPS=120` using the
[fork benchmark](https://github.com/maci0/paseo/commit/260474870).

### Background agent updates with 1,024 agents

Production Chromium displayed one idle chat while 64 background agents
ran mock turns across 32 workspaces of 32 agents each. Across three
ten-second load windows, it received 320, 384, and 384 agent updates.
The median was 38.4 updates per second, 1.04 ms of renderer task time
per update, and 0.82 React commits per update. The idle window received
zero updates and recorded 11 ms of renderer task time. The isolated
test peaked at 1.7 GiB under a 3 GiB limit with swap disabled.

In the first load window, source-mapped CPU samples attributed 34.90 ms
of self time to the managed subagent selector and 30.35 ms to the
workspace activity index. Both traverse the agent directory when its
map changes. Timings cover the idle-chat workload and include the
React render instrumentation.

### Managed subagent lookup during background updates

The managed subagent selector now looks up child IDs by parent address.
Single-agent updates carry the existing index forward when membership stays
the same. The three-window Chromium comparison used the same 1,024-agent
fixture and received a median 38.4 updates per second on both builds.

| Median per received update | Before | After |
| --- | ---: | ---: |
| Renderer task time | 1.04 ms | 0.89 ms |
| Renderer CPU time | 2.81 ms | 2.42 ms |
| React commits | 0.82 | 0.77 |

On the 100-million-entry generated directory, initial indexing took 2.50 s.
The next 1,000 unrelated index updates and lookups took 0.75 ms total and read
zero directory entries. The benchmark peaked at 62.5 MiB under a 512 MiB cap
and covers the parent index. It excludes the store's agent map copy, workspace
activity calculations, transport, and rendering. Reparenting an existing
agent can rebuild the index to preserve order for tied timestamps.

### Workspace activity updates with a stable status

The incremental update matched the original reducer through 100,000
generated changes covering timestamp ties, workspace moves, archive changes,
and parent dependencies. The 100-million-agent fixture placed all agents in
one workspace and alternated the leader without changing its status. The
initial index took 3.33 s. The next 1,000 updates took 0.84 ms total and
retained the original workspace status timestamp without scanning the
directory. The synthetic run peaked at 67.9 MiB under a 512 MiB cap with swap
disabled. It excludes creating the agent snapshots, transport, and rendering.

In the first 1,024-agent Chromium comparison, source-mapped self time in
the workspace activity functions fell from 24.41 to 1.57 ms in the first
10-second load window. Median renderer task time per received update rose
from 0.89 to 0.99 ms across three windows, and median delivery fell from
38.4 to 32 updates per second. The renderer result needs a matched repeat.

A sequential repeat ran five 15-second windows per build. Both medians
were 29.87 delivered updates per second. Median renderer task time fell
from 1.01 to 0.95 ms per update and renderer CPU time from 3.19 to 3.16 ms.
Source-mapped self time in the activity module fell from 32.54 to 4.57 ms
in the first profiled window of each build. The profiles come from Linux
Chromium with React render instrumentation enabled.

### Legacy workspace matching during agent updates

Agent-directory deltas now inspect workspace paths only for legacy hosts
when neither the incoming nor the prior agent supplies a workspace ID.
The upstream regression tests recorded a workspace iteration on a modern
host and an extra one for a legacy update with an explicit ID. The patch
eliminated both iterations. An ID-less legacy update with the first
workspace matching consumed exactly one iterator entry, independent of
the number of following workspaces. The focused agent replica and directory
sync suite passed all 58 tests on upstream with the patch applied.

### Workspace tab visibility with unrelated agent updates

The agent-directory update path now carries visibility forward when the
changed agent keeps the same ownership, parent, archive state, background
state, and creation time. On the 1,024-agent fleet, both builds received
a median 29.87 updates per second across five 15-second windows. Median
renderer task time fell from 0.95 to 0.88 ms per update. Renderer CPU time
fell from 3.16 to 3.01 ms per update. These are separate Chromium runs with
React render instrumentation.

The follow-up only sorts active agents owned by the open workspace. In a
one-million-agent generated directory with one local agent and permuted
creation timestamps, the first visibility calculation took 1,135.17 ms
before and 449.70 ms after. Cgroup peak memory fell from 311.7 to 187.1 MiB
under a 768 MiB cap. In the candidate, 1,000 subsequent updates took 0.60 ms
total in the selector and read zero directory entries. The fixture excludes
agent map construction, transport, and rendering.

### Foreign workspace ownership without a catalog-sized set

Layout reconciliation only needs foreign ownership for explicitly pinned
chats. It now checks their IDs against the current session directory and
historical details. Directory ownership takes precedence, and a pinned tab
whose ownership is unknown remains open.

With the one-million-agent generated fixture, the first visibility calculation
took 98.30 ms and the transient unit peaked at 26.5 MiB. The preceding
materialized-set run took 449.70 ms and peaked at 187.1 MiB. At 100 million
generated agents, the initial scan took 13.42 s and peaked at 68.3 MiB
under a 512 MiB cap with swap disabled. The next 1,000 usage updates took
0.54 ms total in the selector and read no catalog rows. These runs exclude
creation of the in-memory agent map, transport, and browser rendering.

The candidate production web bundle passed four Chromium tests using
the upstream test harness and isolated daemon. The tests covered archive
and retry for managed subagents, detaching a child into a workspace tab,
and panning and revealing overflowing tabs. The harness served the
candidate bundle at a dedicated port. The app unit suites also passed all
221 tests covering agent visibility and layout reconciliation.

The follow-up scopes the visibility snapshot to pinned agent IDs. An
unrelated ownership change now reuses the previous visibility when the
active workspace and pinned membership are unchanged. Reconciliation
still checks live ownership of the actual pinned tabs. The updated
100-million-agent synthetic run peaked at 65.3 MiB and read no directory
rows during 1,000 usage-only updates. Its first scan was 10.57 s in this
run. Both samples are single runs under varying host load.

On the upstream port, a matched one-million-agent generated fixture with
one pinned foreign chat reduced the materialized foreign set from 999,999
IDs to one. Initial visibility took 378.76 ms in full-set mode and 50.96 ms
with pinned candidates. Peak transient-unit memory fell from 159 to 23.4 MiB.
At 100 million generated agents, the pinned lookup preserved that single
foreign ID, took 5.39 s for the first scan, and peaked at 64.4 MiB. These
single runs compare modes in the same implementation and exclude rendering,
transport, and construction of an agent map.

### Reconciling open tabs against active-agent membership

The workspace now hands reconciliation a reusable membership set when the
agent IDs are already canonical. Open tabs and sheets check that set
directly. Other iterable inputs still get normalized.

The generated fixture began with two open tabs, retained the live tab, and
closed the stale one. At one million active IDs, iterable normalization took
343.22 ms and peaked at 204 MiB. With canonical membership available,
reconciliation took 0.21 ms and peaked at 13.8 MiB. At 100 million logical
IDs it took 0.21 ms and peaked at 14.0 MiB. Both membership runs made two
lookups and enumerated zero directory entries. This measures reconciliation
with an existing membership view and excludes building the agent set,
auto-opening additional chats, transport, and browser rendering.

The fork passed 226 focused unit tests and four Chromium scenarios against
the verified production bundle.

### Large workspace layout restores

A single production Chromium baseline at 128 Git workspaces, 256 backend
chats, and 4,096 locally keyed saved layouts restored all 256 chat tabs.
Three reload-to-selected-tab samples were 1,235, 1,030, and 995 ms. The four
global New Workspace clicks reached the visible launcher in 122–133 ms.
The isolated browser, test runner, and fixture daemon peaked at 2.6 GiB.

At 256 workspaces, 512 chats, and 10,000 saved layouts the fixture seeded
successfully, then the benchmark's 3 GiB cgroup hit its memory limit during
reload. This workload yielded no action latency data.

Workspace layout hydration now reuses the output of storage validation.
A matched 11-sample Vitest fixture decoded and restored 10,000 one-tab saved
layouts on each iteration. Median hydration on the upstream base changed
from 121.05 to 104.73 ms. On the Bun fork it changed from 156.68 to 151.78 ms,
with individual samples varying substantially across both runs. The fixture
uses an in-memory JSON adapter and excludes browser startup, rendering,
and disk I/O. The upstream change and measurements are in
[getpaseo/paseo#12509](https://github.com/getpaseo/paseo/pull/12509).

The Bun hydration candidate reached the explorer resize step at
256 workspaces, 512 chats, and 10,000 saved layouts with the same 3 GiB
cap. The unit peaked at 2.8 GiB and exited after the harness timed out
waiting for the explorer width to persist. This run used an Electron-target
web export in Chromium and did not finish collecting action timings.

### Reusing normalized split groups on restore

`bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-split-restore.ts 10000 9`
runs the real restore function on a reusable depth-three fixture with seven
split groups, eight panes, and parked focus. Each sample verifies that
every restore places focus in the first pane. On the upstream base, the
median over nine Vitest samples for the same workload fell from 53.65 to
41.44 ms. Under Bun, one million restores took 3.96 s in a transient unit
capped at 512 MiB. These runs measure repeated restores, without storing a
million distinct layouts or running a browser. The patch was submitted as
[getpaseo/paseo#12510](https://github.com/getpaseo/paseo/pull/12510).

A follow-up production web run with 128 workspaces, 256 chats, and 10,000
saved layouts confirmed that the explorer visibly resized but its saved
width did not update. The isolated unit peaked at 2.4 GiB. In a store
reproduction the first resize after restore grew the saved JSON from
2,088,935 to 6,728,053 ASCII characters. At 4,096 layouts the equivalent
write was 2,754,661 characters. A separate Chromium storage check accepted
the smaller values and rejected the 6,728,053-character value with
`QuotaExceededError`, leaving the previous snapshot in place.

The streaming split restore benchmark completed 100 million iterations in
320.80 seconds, with a 44.8 MiB peak across the capped transient unit.
This exercised the same eight-pane fixture repeatedly, verifying focus
in every iteration.

The revised resize check passed at 128 workspaces, 256 chats, and 4,096 saved
layouts and reproduced the missing persisted width at 10,000. In the
successful run, New Workspace became visible in 118–130 ms. Across the three
repeated-launch Chromium CPU profiles, React DOM's
`propagateParentContextChanges` was the largest source-mapped JavaScript
self-time sample at 45.2 ms total. This identifies a renderer investigation
target without attributing the entire launcher delay to context propagation.

### Browser layout storage overflow

The browser now stores a layout snapshot in IndexedDB when a localStorage
write exceeds quota. The previous local snapshot stays readable until the
database write commits. The production Chromium suite passed at 128 Git
workspaces, 256 chats, and 10,000 saved layouts, retaining all 10,000 layouts
and persisting four explorer widths of 380, 350, 380, and 320 px. The test
unit peaked at 2.4 GiB under its 3 GiB cap. Three reload-to-selected-tab
samples were 1,550, 1,567, and 1,218 ms. New Workspace became visible in
136–160 ms. The adapter still saves a full snapshot, so these results verify
durability past the localStorage limit without establishing load-independent
persistence latency. See [upstream PR #12512](https://github.com/getpaseo/paseo/pull/12512).

With the same candidate, doubling both backend axes to 256 workspaces and
512 chats while retaining 10,000 saved layouts reached the isolated unit's
3 GiB memory cap during reload. The live daemon recorded zero restarts.
This run produced no interaction latency measurements.

### Browser tab label measurement

At 128 workspaces, 512 chats, and 10,000 saved layouts, the previous bundle
also hit the isolated 3 GiB limit. During reload, sampled Chromium renderer
RSS grew from about 480 MiB to 1.57 GiB while fixture daemon RSS remained
near 600 MiB. RSS is sampled process memory and includes shared pages.
The live daemon was outside the test unit.

`node benchmarks/tab-label-collections.ts 512 25` and
`node benchmarks/tab-label-collections.ts 10000 5` model a cold batch of
label updates in the tab rail. The synthetic V8 median for 512 labels
changed from 3.08 ms with one copy per label to 0.038 ms with one batch.
At 10,000 labels it changed from 1,687.48 ms to 0.645 ms. These samples
isolate map updates and exclude DOM measurement and rendering.

React Native Web schedules a timer per layout callback and computes
ancestor offsets. The tab rail now reads only the required border-box
width using a shared ResizeObserver and publishes the measurements in a
single map update per batch. The microtask batch alone, still behind React
Native Web's per-label timers, also hit the 3 GiB limit at 512 chats.

With the shared observer, the matched 128-workspace, 512-chat,
10,000-layout run passed at a 2.5 GiB unit peak. It restored all 512 tabs,
retained all saved layouts, and persisted all four explorer resizes.
The reload-to-selected-tab samples were 3.17, 5.15, and 8.71 seconds.
New Workspace was visible after 143–167 ms across four attempts.
These browser timings remain far above the isolated map timings.
See [upstream PR #12515](https://github.com/getpaseo/paseo/pull/12515).

The shared observer alone still reached the 3 GiB test limit at 256
workspaces, 512 chats, and 10,000 saved layouts. The larger workspace
fixture seeded successfully before the test unit was killed during
reload. Smaller samples and the local desktop daemon remain separate
from this outcome.

### Desktop tab presentation and file menu work

The tab rail now collects presentation updates before copying its presentation
map. Chat tabs also skip the Open with file-panel registry subscription.
`bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/file-panel-choice-notifications.ts 1000000 16 50`
uses the production registry with one million simulated chat listeners and
16 file listeners. Fifty file registrations and removals drove 100,001,600
callbacks in the previous subscription topology and 1,600 with only file
listeners. The notification-and-lookup loop took 22.05 s and 0.19 ms
respectively under a 512 MiB unit cap. This isolates notification fan-out
using generated subscriptions, without mounting those tabs.

The combined Bun candidate completed all three reload-to-selected-tab
measurements at 128 workspaces, 512 chats, and 10,000 saved layouts in
1.43, 1.56, and 1.70 seconds. The previous successful shared-observer run
measured 3.17, 5.15, and 8.71 seconds. The combined candidate later hit the
same 3 GiB cap and did not finish the full interaction suite. Presentation
batching alone also hit the cap at 256 workspaces and 512 chats. The file
link, file panel picker, and mock-agent rename browser scenarios passed.

The combined candidate passed the full Chromium suite with 128 workspaces,
256 chats, and 10,000 saved layouts at a 2.8 GiB unit peak. Its reload
samples were 1.06, 0.92, and 0.93 seconds. New Workspace became visible
after 109–140 ms. The earlier overflow build measured reloads at 1.55,
1.57, and 1.22 seconds on that workload. These are separate runs with
several intervening changes, including the shared label observer.

### Shared measurements for externally dragged tabs

Each workspace tab registered with the outer drag scope now shares the rail's
ID array. The internal sortable path still owns its normal transforms.
The previous external path built a suffix for each item even while idle.
At 14,142 tabs that is 100,005,153 logical reference entries across the
suffixes. The new path shares 14,142 IDs across the rail while retaining a
draggable and droppable registration for each tab.

Running the real component through static React rendering in separate
Node/V8 processes produced median times of 692.04 ms before and 152.20 ms
after across five samples per version. The transient units peaked at
238.3 and 182.7 MiB. The 2 GiB-capped run renders markup with lightweight
tab buttons and excludes browser layout and pointer dispatch. Run it from
the distribution root with the baseline and candidate source directories.

```sh
paseo/node_modules/.bin/tsx --tsconfig paseo/packages/app/tsconfig.json benchmarks/external-tab-sortable-render.ts 14142 5 paseo
```

The production Chromium candidate passed seven targeted pointer-drag,
placement, and tab-scroll scenarios. At 128 workspaces, 256 chats, and
10,000 saved layouts, it completed the interaction suite at a 2.8 GiB
unit peak. Reload-to-selection samples were 1.10, 1.68, and 1.35 seconds,
compared with 1.06, 0.92, and 0.93 seconds in the previous successful
run. These single browser runs show no end-to-end reload speedup.

At 512 chats, the test restored all three selections, finished chat
switching and four Explorer drags, and completed the first Settings
open before hitting the 3 GiB unit cap. The sweep now records action
checkpoints and CDP heap, document, and node counts so those measurements
survive a later OOM. The keyboard pickup and reorder probes failed on
both the previous release and the candidate. See
[upstream PR #12519](https://github.com/getpaseo/paseo/pull/12519).

### Browser heap after cached layout reloads

The production .25 Chromium sweep with 128 workspaces, 512 chats, and
10,000 same-host cached layouts reached its second Settings Back attempt
before the isolated 3 GiB unit was killed. Heap usage rose from 736 MiB at
the first workspace hover to about 1,120 MiB at the second Settings open.
The browser reported eight documents throughout these samples.

A rerun of the same build used
`PASEO_SIDEBAR_INTERACTION_GC_CHECKPOINTS=1` to collect garbage outside
timed actions. The sweep completed in 1.5 minutes at a 2.4 GiB unit
peak with swap disabled. CDP reported the following values immediately
before and after collection at each checkpoint.

| Checkpoint | JavaScript heap, MiB | DOM nodes | Documents |
| --- | ---: | ---: | ---: |
| Ready after three measured reloads | 722 → 191 | 93,830 → 23,504 | 8 → 2 |
| First Explorer resize | 326 → 211 | 24,469 → 24,006 | 2 → 2 |
| First workspace switch | 292 → 214 | 24,281 → 24,228 | 2 → 2 |
| First History scroll | 317 → 230 | 32,307 → 27,113 | 2 → 2 |
| First Settings Back | 253 → 226 | 27,246 → 25,062 | 2 → 2 |

Most of the heap at the first checkpoint was collectible. Later checkpoints
kept two documents and at most 230 MiB of post-collection JavaScript heap.
These snapshots exclude memory outside the reported JavaScript heap. This
diagnostic changes the browser's garbage collection schedule and does not
measure a product speedup.

### Stable desktop tab chips during focus updates

An experimental web build memoized tab chips, presentation slots, and hidden
label measurements, and kept the external drag-handle props stable. Four
Chromium runs used the 128-workspace, 512-chat, 10,000-layout fixture with
normal garbage collection and a 3 GiB unit cap. The table gives the range of
the two run medians for each action. All four runs reached these actions.

| Renderer task time | .25 baseline | Candidate |
| --- | ---: | ---: |
| Chat switch | 171.39–195.52 ms | 141.85–142.29 ms |
| Explorer resize drag | 353.09–368.77 ms | 244.02–257.46 ms |
| Workspace pointer entry | 3.04–3.62 ms | 4.16–4.50 ms |
| Workspace menu open | 24.56–25.09 ms | 28.52–30.66 ms |

One baseline run and one candidate run passed, at 2.6 and 2.5 GiB peak
respectively. The other run for each build was killed at the 3 GiB cap
during the second Settings Back attempt. Renderer task time includes all
work in the measured window and can vary with garbage collection.

A separate comparison used one reload before the timed sweep. Both builds
completed the interaction sweep at 2.7 GiB peak with the same 128 workspaces,
512 chats, 10,000 layouts, and normal browser garbage collection. These are
one run per build. Reload-to-selection took 3,955.90 ms and 1,575.10 ms.
At the first hover the builds reported five documents and 385 and 373 MiB
of JavaScript heap respectively.

| Action | Samples per build | Baseline renderer task median, ms | Candidate renderer task median, ms | Ratio |
| --- | ---: | ---: | ---: | ---: |
| Enter workspace row | 12 | 12.28 | 4.03 | 3.05× |
| Enter chat tab | 12 | 21.11 | 9.26 | 2.28× |
| Enter chat close button | 12 | 12.29 | 5.81 | 2.12× |
| Leave chat close button | 12 | 9.17 | 5.46 | 1.68× |
| Open workspace menu | 4 | 41.97 | 24.96 | 1.68× |
| Close workspace menu | 4 | 38.01 | 30.58 | 1.24× |
| Switch chat | 4 | 267.37 | 144.96 | 1.84× |
| Drag Explorer resize handle | 4 | 772.70 | 320.88 | 2.41× |
| Switch workspace | 4 | 239.17 | 102.95 | 2.32× |
| Open History for the first time | 1 | 400.48 | 373.81 | 1.07× |
| Open cached History | 3 | 171.42 | 248.79 | 0.69× |
| Scroll History | 1 | 108.47 | 67.51 | 1.61× |
| Open Settings for the first time | 1 | 545.41 | 186.22 | 2.93× |
| Return from Settings | 4 | 231.18 | 332.23 | 0.70× |
| Reopen Settings | 3 | 198.28 | 223.80 | 0.89× |
| Open global New Workspace for the first time | 1 | 211.04 | 284.08 | 0.74× |
| Reopen global New Workspace | 3 | 154.08 | 133.76 | 1.15× |
| Reveal project New Workspace | 4 | 13.26 | 17.49 | 0.76× |
| Open project New Workspace | 1 | 402.00 | 158.78 | 2.53× |
| Open New Chat | 1 | 240.21 | 431.40 | 0.56× |

Chat switching and Explorer dragging improved under both reload protocols.
Workspace hover and workspace menu timings reversed direction between the
three-reload and one-reload runs. The isolated baseline test unit reported a
failure in the separate tooltip test because OpenCode was unavailable. The
candidate passed that test after changing its fixture to the existing mock provider.

### Workspace-menu style cleanup profile

Four right-click workspace-menu opens in the .26 Chromium export were
profiled after one saved-layout reload at 128 workspaces, 512 chats and
10,000 saved layouts. The sum of sampled self time for the Unistyles
style-registry cleanup's document-wide `querySelector` was 54.01 ms.
The Playwright locator engine separately accounted for 24.43 ms in DOM
queries and 26.09 ms reading element attributes across the four profiles.
The instrumented sweep passed under the isolated 3 GiB cap. These are CPU
profile samples from the automation workload.

A standalone Chromium probe cycled 200 temporary classes on a document
with 50,000 attached elements. It exercised both retained and removed
classes. Across four runs per implementation, median probe time was
19.25 ms for `querySelector` and 33.10 ms for
`getElementsByClassName(...).item(0)`. The class-collection replacement
was slower in this fixture and was discarded.

A second probe replaced individual queries with one combined selector.
For 200 selectors its median was 80.60 ms, compared with 21.15 ms for
individual queries on the same 50,000-element document. An idle-drain
prototype moved cleanup after the next animation callback but registered
similar median callback times of 16.60 and 16.70 ms over four attempts.
Median cleanup elapsed time rose from 16.60 to 392.00 ms. Neither
alternative was shipped.

### Workspace service summaries during row interactions

The workspace sidebar now reuses its service summary when the scripts
snapshot is unchanged. The selector also keeps a reference to the first
running service during the scan and only creates the returned summary.
An unhealthy running service still takes priority.

The Bun fixture reads 10,000 synthetic healthy services for 10,000 scans
per sample, for 100 million script visits each time. Five alternating
measured samples after warm-up gave a median of 474.09 ms for the baseline
and 304.94 ms for the candidate, a 1.55× speedup. The combined benchmark
unit peaked at 104.3 MiB. Each baseline scan constructs a summary for
every running service, while the candidate constructs one per scan.
This isolates the production selector on a generated workload and
excludes React, browser paint and daemon traffic. The row memoization
was not timed by this benchmark.

### Sidebar label definitions by host catalog

Sidebar rows subscribe to the label catalog of their own host. The first
row lookup indexes its immutable catalog snapshot. Other rows reuse that
index, and an unrelated host update cannot invalidate their subscription.
The existing lookup keeps workspace assignment order, normalized matching,
and each host's own label colors. A replacement catalog gets a new index.

The Bun fixture resolves two assignments for each of 10,000 generated rows
against one 10,000-label catalog, with one hit and one miss per row.
The previous implementation rebuilds a 10,000-entry map for every row,
visiting 100 million catalog entries in each sample. Five alternating
samples gave 25,715.33 ms before and 1.576 ms with a warm index. The first
indexed lookup, including one full index build, measured 1.784 ms.
The benchmark unit peaked at 38.6 MiB. The isolated benchmark excludes
React and browser rendering. All three Chromium label workflows passed
on the production candidate.

### Pending workspace label picker mutations

The picker retains its derived rows while a mutation starts, settles, or
fails. An updated assignment list or catalog still produces new rows.
Unchanged row components keep their props across pending state changes.

The Bun benchmark drives the actual model with 50,000 generated labels
and 1,000 sequential toggles. A stub mutation resolves immediately and
the catalog and assignments stay constant. Each toggle publishes a
pending and a settled snapshot, so the baseline rebuilds 2,000 arrays
and visits 100 million labels. The candidate rebuilds zero arrays during
the timed mutations. A single measured run took 11,752.27 ms before and
1.016 ms after. The combined unit peaked at 145.9 MiB. The timers exclude
the initial rows computation, network and rendering. The harness asserts
the pending transitions and row-array counts.

### Workspace label cursor catch-up

The server loads a label snapshot only when the caller's cursor needs a
full response. A retained cursor uses the journal for list and subscription
catch-up. Snapshot responses still copy the catalog, once in the catalog
store.

The isolated Bun fixture builds a 100,000-label catalog, publishes one
upsert and catches up 1,000 times from the cursor immediately before that
upsert. The baseline copies 100 million label definitions and takes
1,988.60 ms in the measured run. The candidate copies zero catalog labels
and takes 0.909 ms. Each catch-up returns the one upsert. The combined
capped unit peaked at 93.1 MiB. The test excludes network, durable storage
and initial snapshot construction.

### Unchanged workspace label assignments

The server reuses a normalized-name index while the label catalog snapshot
is unchanged. A no-op assignment returns the current definition and
assignments without constructing transaction images. Changes still use the
existing storage and recovery path. An older catalog with equivalent names
uses the first matching definition, as before.

A single Bun comparison seeded a temporary registry with one workspace and
a catalog of 10,000 generated labels. Each of 10,000 timed requests repeated
the existing assignment to the last label. The baseline scanned 100 million
label entries for those lookups, plus the comparisons and clones used to
stage the catalog. Warm time fell from 9,470.19 ms to 17.47 ms. The first
request took 1.77 ms and 1.85 ms respectively, including index construction
in the candidate. The combined unit peaked at 184.5 MiB. Both runs assert
the target color and the original workspace timestamp. The benchmark stubs
marker removal and fails on any catalog or transaction write.

### Existing-label assignment writes

Assigning or removing an existing label now skips the unchanged catalog
file write. The prepared and committed transaction markers retain their
current format and the workspace record still persists through the registry.

Five Bun comparisons toggled one existing label 100 times against a
10,000-definition catalog, using temporary files and real atomic file
writes. The baseline rewrote the catalog 100 times per sample and the
candidate wrote it zero times. Median elapsed time was 453.90 ms and
352.39 ms, a 1.29× ratio. Elapsed time varied from 363.48 to 591.95 ms
before and 264.49 to 525.37 ms after. The candidate was slower in two
pairs. The combined test unit peaked at 224.1 MiB. The benchmark excludes
client rendering and normal daemon load.

### Compact workspace-only label journals

Assignment changes that leave the catalog unchanged record only workspace
images. A pair of null catalog images tells recovery to leave the catalog
on disk as it is. Catalog-changing transactions retain both catalog images.
The new reader accepts both formats. An older build cannot read an
outstanding compact journal. Recover it with the new build before
downgrading after an interrupted assignment.

The same temporary-file toggle harness compared the compact journal against
the preceding revision that already skips the catalog-file rewrite.
Each sample toggled an existing label 100 times. Times exclude fixture setup
and the initial index-building lookup.

| Generated catalog definitions | Samples per build | Previous elapsed | Compact elapsed | Previous committed marker | Compact committed marker |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 10,000 | 5 | 1,185.18 ms median | 69.69 ms median | 1,238,148 bytes | 368 bytes |
| 100,000 | 1 | 11,862.84 ms | 61.04 ms | 12,578,149 bytes | 369 bytes |

Both versions still write the prepared and committed markers and the
workspace update. The 100,000-label cold index lookup took 63.60 ms before
and 59.02 ms after. The combined unit peaked at 427.5 MiB under a 512 MiB cap.
The targeted suite covers recovery from older markers and restart recovery
of a compact prepared marker without a catalog write.

### Unchanged client label catalog catch-up

The host replica now reuses its label array until a response changes the
catalog. Reading its cursor does not read the catalog. The workspace-label
store suppresses publications when the catalog reference, host status and
error are unchanged. A status or error change still publishes.

The Bun fixture hydrates 100,000 generated definitions and applies 500
empty catch-up responses per sample. The previous controller path copied
the catalog when reading the cursor and when publishing, for 100 million
copied label references per sample. The candidate made neither copy.
Five alternating samples gave 880.55 ms baseline median and 0.07472 ms
candidate median. The combined unit peaked at 193.7 MiB. Fixture hydration,
the store's React subscribers, and network traffic are outside the timer.

### Cold SQLite workspace lookups

When the SQLite migration marker is present and the registry cache has
never started loading, lookups by workspace ID and exact canonical path
read only matching persisted rows. A lookup that encounters an in-flight
load waits for it. Legacy registries still migrate through the existing
path and bulk requests still use the registry cache. Restart recovery can
use this path before the workspace registry bootstrap runs.

The isolated Bun fixture seeds real rows in bounded SQLite transactions
using the production table and indexes. It opens the database and creates
a new registry for each lookup. The comparison with `--hydrate` includes
materializing the registry as the old lookup did. Each number below is a
single sample. Database seeding and the open call are outside the timer.

| Rows | Lookup | With hydration | Indexed cold lookup |
| ---: | --- | ---: | ---: |
| 1,000,000 | Workspace ID | 4,189.39 ms | 0.417 ms |
| 1,000,000 | Exact workspace path | 4,257.47 ms | 0.381 ms |
| 10,000,000 | Workspace ID | — | 0.388 ms |
| 10,000,000 | Exact workspace path | — | 0.368 ms |
| 100,000,000 | Workspace ID | — | 1.782 ms |
| 100,000,000 | Exact workspace path | — | 1.114 ms |

The 10-million-row database occupied 5.77 GB. The indexed run reported
56.2 MiB process RSS after each lookup. The combined comparison unit hit
its 3 GiB memory accounting cap without an OOM. That peak includes
database seeding, filesystem pages, and both hydrated runs. The fixture
does not measure full daemon startup or bulk active workspace listing.

The 100-million-row database occupied 58.19 GB and took 710.38 seconds
to seed under a 2 GiB unit memory cap with swap disabled. After each
lookup, process RSS was 61.8 MiB. This run used the indexed lookup only.
The fixture was removed automatically.

### Cold active workspace lists and point writes

An already migrated SQLite workspace registry can initialize without
materializing workspace records in JavaScript. Cold active listings use a
partial index that contains only active rows, and single-record mutations
read and write their row under the existing mutation queue. Legacy import,
bulk listing and compound label mutations still use the full registry path.
The additive SQLite migration builds the active index once.

The disk-backed fixture leaves one active workspace per 100,000 rows.

| Total rows | Active rows | Hydrated active listing | Indexed cold initialization and list |
| ---: | ---: | ---: | ---: |
| 1,000,000 | 10 | 3,816.88 ms | 0.747 ms |
| 10,000,000 | 100 | — | 7.554 ms |

These are single samples. The open call, index creation, and seeding are
outside the list timer. The 10-million-row list reported 57.4 MiB process
RSS. A repeat under concurrent fixture seeding timed both listing and the
next update. At one million rows, the hydrated list and update took
11,684.44 and 8.63 ms, while the indexed list and cold update took 4.00 and
6.50 ms. This run separately timed the one-time index migration at 1.17 s.
The indexed update was verified through the registry. It kept the
registry cold rather than bringing in archived records.

A repeat at 10 million rows under concurrent fixture seeding built the
partial index in 20.15 s on a pre-index database. The subsequent cold
active listing took 30.83 ms and the point update took 7.27 ms. The process
reported 52.3 MiB RSS after the update.

### Project-scoped active workspace reads

Project mutation fan-out, rename, icon changes, removal and sibling checks
now use the active-workspace project index on SQLite. A migrated cold
registry reads only matching records. A hydrated registry uses the index
to find the matching IDs and returns records from its cache. The existing
file-backed fallback still lists and filters its active rows.

The temporary SQLite fixture distributes one million active workspace
rows over 100,000 project IDs. For a project with ten active workspaces,
one cold comparison took 15,732.63 ms to list all rows and filter in
JavaScript, and 4.024 ms with the project index. Process RSS after the
queries was 820.8 and 50.7 MiB respectively. The timer excludes seeding
and the additive index migration. In these two runs the index took 4.07 s
and 2.05 s to build at database open. This fixture measures selection
through the registry without API serialization or client rendering.

The same indexed selection returned 100 workspaces for one project from
10 million active rows in 14.75 ms, with 56.0 MiB process RSS after the read.
Index creation on the pre-index database took 13.09 s.

With the one-million-row registry already hydrated before timing, the
list-and-filter path took 193.69 ms and the indexed selection took
1.106 ms, a 175.09× ratio. These are single runs and output ten rows
each. The already loaded registry consumed about 1.01 GiB process RSS
in both cases.

### Batched workspace ID reads

A targeted descriptor refresh reads workspace records in one registry
call and fetches each referenced project once. On a migrated SQLite
registry, one read transaction retrieves the requested workspace IDs in
groups of up to 512. On an already loaded registry, the same call reads
the selected records directly from the cache. A project lookup that
returns no record is reused by every descriptor for that project.

A cold registry measured 10,000 evenly spaced ID lookups from a real
10-million-row SQLite database, with the database and registry opened
before timing each strategy. Both strategies returned the same 10,000
workspaces in request order.

| Registry rows | Requested IDs | Individual lookups | Batched lookup | Speedup |
| ---: | ---: | ---: | ---: | ---: |
| 10,000,000 | 10,000 | 2,695.40 ms | 305.83 ms | 8.81× |
| 100,000,000 · warmed filesystem pages | 10,000 | 111.21 ms | 77.78 ms | 1.43× |
| 1,000,000 · hydrated | 10,000 | 27.37 ms | 20.55 ms | 1.33× |

This first comparison ran individual lookups before the batch, so
filesystem caching can contribute to the ratio. The command now runs
both orders. The fixture measures registry selection, including record
validation, with descriptor construction and network traffic outside
its scope. Process RSS after the two reads was 73.8 and 84.4 MiB,
respectively, under a 2 GiB unit cap with swap disabled.

```sh
bun benchmarks/workspace-registry-cold-lookups.ts 10000000 --batch
bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --batch --warm
```

The hydrated figures are medians of two samples per strategy, measured
in both orders. Loading the registry is outside this timer.

At 100 million persisted rows, the fixture occupied 58.19 GB and seeded
in 926.84 s under a 2 GiB cap with swap disabled. The four timings in
execution order were 1,940.56 ms individual, 76.73 ms batched, 77.78 ms
batched, and 111.21 ms individual. The first read touched filesystem
pages before the other three. The table uses the last two samples, both
with a fresh registry and filesystem pages already touched by the first
pair. Process RSS after the second batch was 90.1 MiB. All four reads
verified that the returned IDs matched the request in order.

### Targeted workspace descriptor project lookups

A one-workspace descriptor refresh now reads the workspace's project
directly. The previous path loaded the full project list and built lookup
collections from it. Descriptors reuse a missing-project result within
the refresh, so an orphaned workspace does not trigger a second lookup.

The fixture loads 100,000 project records from a temporary JSON registry.
It times the production descriptor selection code and supplies a small
descriptor builder, with no Git, agent, or network activity. The fixture
checks that the scoped and full-list paths produce identical descriptors.
Each number is the median of 31 trials, alternating the execution order.

| Runtime and source | Full project list | Targeted lookup | Speedup |
| --- | ---: | ---: | ---: |
| Bun, distribution fork | 120.24 ms | 0.276 ms | 435× |
| Node, upstream candidate | 81.65 ms | 0.157 ms | 520× |

```sh
bun benchmarks/workspace-project-lookups.ts 100000
```

### Project-filtered workspace pages

The daemon now uses the active-workspace project index to select records
for a page with an explicit project filter. It also reads the requested
project directly. The same page logic applies the visibility rules,
sorting and cursor to those records.

The first-page fixture selects ten workspaces from a cold SQLite
registry with one million active rows across 100,000 project IDs. It
exercises the production directory pager and registry with a small
descriptor builder and no Git, agent, or network activity. Both runs
returned exactly ten rows from the selected project. Fixture seeding
and index migration are outside the timer.

| Strategy | Time | Process RSS after the page |
| --- | ---: | ---: |
| Load all active workspaces and filter | 6,322.17 ms | 891.3 MiB |
| Select the project using the SQLite index | 5.713 ms | 58.4 MiB |

The indexed page took 1,107× less time in this single paired comparison.
The fixture completed under a 3 GiB unit memory cap with swap disabled.
At ten million active rows, the indexed first page returned all 100
workspaces in 38.77 ms with 58.3 MiB process RSS. The additive index took
30.46 s to build outside the timer in that 2 GiB run.
At 100 million active rows the indexed first page returned 200 of
the project's 1,000 matching workspaces in 117.24 ms, with a next
page available and 73.7 MiB process RSS. The fixture used a 59.77 GB
SQLite database and ran under 2 GiB with swap disabled. Seeding took
710.79 s and the one-time index migration took 209.90 s, both outside
the page timer. This run used only the indexed path.

A separate two-page run against the same 100-million-row fixture shape
returned 200 rows per page. The first request took 172.69 ms (71.9 MiB
process RSS) and the second took 6.94 ms (74.9 MiB). The second used the
first page cursor and ran against the same open SQLite connection.
This run predates cold activity projection. The 178.27 s index build was
outside both page timers.

```sh
bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --project-page --hydrate
bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --project-page
bun benchmarks/workspace-registry-cold-lookups.ts 100000000 --project-page
```

### Terminal inventory during scoped workspace refreshes

Workspace descriptor refreshes now pass the requested workspace IDs to
the terminal inventory. Indexed terminal managers enumerate each
requested workspace's owned terminals and read activity only from those
terminals. The same-directory regression test verifies that a terminal
updates only its owning workspace and that no unscoped terminal listing
occurs during the update.

The synthetic terminal inventory fixture measures the indexed selection
used by this path. Across 100 lookups in a million-terminal inventory,
scanning the array took 919.53 ms and the terminal ownership index took
1.784 ms (515×). These are single runs. Terminals are records without PTYs.
The timer excludes index creation, worker routing, and descriptor assembly.

```sh
bun benchmarks/terminal-inventory.ts 1000000 --owned-baseline 100
bun benchmarks/terminal-inventory.ts 1000000 --owned 100
```

### Workspace response logging and subscription bootstrap

The workspace response log records entry and empty-project counts.
Previously it constructed one diagnostic object per returned entry,
plus status and project summaries, before calling the logger.

The bootstrap snapshot is built only when updates arrive during setup,
and records status metadata only for pending upserts. For a response of
`N` entries with no buffered updates, the diagnostic rows and bootstrap
timestamp records both go from `N` to zero. These counts follow from the
code paths. There is no paired timing. Focused tests passed for pending
update ordering, independent WebSocket subscriptions, and list replies.

### Recent directory sync cursor reads

The versioned collection keeps the last 8,192 sequence IDs in a bounded
ring. A recent cursor visits those sequence slots and checks the latest
value or tombstone for each ID. Superseded values and reinserted removals
are skipped. Older valid cursors scan current records and sort matching
values. Cursors that need expired tombstones still get a snapshot.

Reading one changed value after a recent cursor in a million-entity
collection dropped from **143.165 ms to 0.001733 ms (82,611×)** at the
median of 11 samples. Both runs execute the production collection code
with synthetic records and verify the exact result. The timer excludes
seeding, descriptor rebuilding, wire serialization, and UI work.
On the upstream checkout under Node 26.14.0, the same fixture measured
185.210 ms before and 0.001432 ms after (129,337×).
The indexed Bun read also ran against ten million retained entities.
Its median was 0.962 µs with about 2.76 GiB process RSS for the seeded
collection. The run used a 4 GiB memory cap with swap disabled. It had
no paired baseline at that size.

```sh
baseline=$(mktemp --suffix=.ts)
git -C paseo show ffec4cc0a:packages/server/src/server/sync/versioned-collection.ts > "$baseline"
bun benchmarks/directory-sync-cursor.ts 1000000 "$baseline"
bun benchmarks/directory-sync-cursor.ts 1000000
```

### Content-equal workspace store updates

An incoming workspace descriptor that matches the current store entry
now skips the full workspace map copy. An update that only clears restore
status also reuses the descriptor map.

In the Bun fixture, merging one content-equal descriptor into the actual
Zustand store containing one million synthetic workspaces took
17.825 ms before and 0.003597 ms after (4,956× median of 11 trials). Each
trial checks that the store retained the same map. The timing covers the
store call, without browser work or rendering.
The upstream checkout measured 16.717 ms before and 0.003587 ms after
under the same Bun harness (4,660×).
An isolated Chromium test with 100,000 workspaces measured a baseline
median of 1.802 ms per merge. With the change, a batch of 50 merges was
below the timer resolution at the median. The browser test asserted
that both revisions returned the original map.

```sh
baseline=$(mktemp "$PWD/paseo/packages/app/src/stores/.workspace-store-baseline.XXXXXX.ts")
git -C paseo show 73336730e:packages/app/src/stores/session-store.ts > "$baseline"
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-store-merge.ts 1000000 "$baseline"
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-store-merge.ts 1000000
unlink "$baseline"
```

### Unchanged workspace snapshots in the app store

Replacing a store snapshot with the same ordered descriptors retains
the existing map without constructing a temporary copy. If a
descriptor or its position differs, the store copies the matching
prefix and appends the remaining entries in incoming order. Unchanged
descriptors keep their references.

A replacement map holding the same one million descriptor references
took 305.37 ms before and 21.37 ms after (14.29× median of 11 trials).
The fixture times the production store call, with snapshot construction,
network activity and rendering outside the timer. The store still
checks each entry in an equal full snapshot.

```sh
baseline=$(mktemp "$PWD/paseo/packages/app/src/stores/.workspace-store-baseline.XXXXXX.ts")
git -C paseo show 419e3ee95:packages/app/src/stores/session-store.ts > "$baseline"
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-store-merge.ts 1000000 --snapshot "$baseline"
bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-store-merge.ts 1000000 --snapshot
unlink "$baseline"
```

### Prompt timestamp hydration for dense workspace pages

Project indexes help when projects each own a small fraction of the
workspace catalog. To exercise a different bottleneck, the dense fixture
puts all one million active SQLite records under the same project and
requests the first 200 rows. With the earlier pager, the benchmark took
2.97 s in one run and reported about 1 GiB process RSS.

The workspace preview now requests last-user-message timestamps only
after selecting the page. In a before/after check, the prompt timestamp
reader received 1,000,000 workspace IDs before and 200 after (5,000× fewer).
The fixture counts IDs with an empty prompt reader. It isolates request
scope, and the pager still processes the matching workspace records.

```sh
bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --project-page --single-project
```

### Cooperative ranking for workspace cursor pages

Large single-key workspace pages use the bounded pager to apply the
cursor and rank the next page in one pass. The ranker yields between
batches of 8,192 candidates, and keeps one extra result to compute
`hasMore`.

The isolated fixture ranks 200 results on the second page with every
activity timestamp tied. It checks that both paths return the same
rows. Service delay measures when a callback queued alongside ranking
first runs. Each timing is the median of seven runs.

| Candidates | Previous ranking | Cooperative ranking | Previous service delay | Cooperative service delay |
| ---: | ---: | ---: | ---: | ---: |
| 1,000,000 | 23.58 ms | 14.25 ms | 23.59 ms | 0.167 ms |
| 10,000,000 | 549.34 ms | 267.20 ms | 584.22 ms | 0.376 ms |

This isolates cursor selection and ranking. In the full dense fixture,
a project with one million active SQLite rows still took 2.98 s for
the first page and 3.34 s for the second. The SQL read and preview
construction still process the matching workspace records.
In a repeat that timed the stages separately, SQLite record retrieval
and validation inside the registry took 3.31 s of a 4.45 s first page
and 3.51 s of a 4.45 s second page. Those totals come from the
instrumented run and vary with the environment.

```sh
bun benchmarks/workspace-rank-latency.ts 10000000
bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --project-page --single-project --second-page
```

### Sparse terminal inventories on broad workspace pages

When a workspace scope is larger than the whole terminal inventory,
the daemon scans the inventory once and checks workspace membership.
Smaller scopes use the existing terminal ownership index. A known empty
inventory returns immediately.

With four synthetic terminal sessions and a million requested workspace
IDs, the production contribution selector went from one million indexed
lookups to one inventory read. Its median time fell from 77.88 ms to
0.003447 ms over 11 runs. The fixture checks that both paths return
the same four contributions. It measures inventory selection without
starting PTYs or building workspace descriptors.

```sh
bun benchmarks/workspace-terminal-scope.ts 1000000
```

### Hydrated workspace reads for dense projects

The hydrated SQLite registry probes the project index to choose which
read path to use. For a dense project it filters the in-memory active
records in registry order. For a sparse project it reads only the
matching IDs from SQLite and looks those IDs up in the existing cache.
Cold registries still read matching persisted records.

| Warm fixture | Previous | Adaptive | Speedup |
| --- | ---: | ---: | ---: |
| Select one million active workspaces in the same project | 1,163.94 ms | 133.61 ms | 8.71× |
| Fetch the first 200 workspaces in the same project | 2,701.28 ms | 1,830.48 ms | 1.48× |
| Registry read within that first page | 1,081.04 ms | 202.46 ms | 5.34× |

These are single paired runs against real SQLite fixtures. Seeding,
index creation, and registry hydration are outside the timer. The
page fixture verifies the page size and uses a lightweight descriptor
builder. In a separate run, a sparse project with ten matching
workspaces in a hydrated million-row registry took 0.486 ms.

The ID-only query on its own took 1,355.29 ms in the dense selection
trial. The adaptive path avoids a SQLite lookup for each matching row
when too much of the cache would be read that way.

A separate cold-registry experiment replaced the row iterator with
keyset batches of 1,024 full records inside a single SQLite read
transaction. On the million-row dense fixture, the iterator took
8,770.64 ms and the batched read took 9,178.48 ms in one paired run.
The experiment was discarded. The warm-path improvements above
continue to use the existing cold read.

```sh
bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --project --single-project --warm
bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --project-page --single-project --warm
```

### Rank activity pages before building workspace previews

Workspace previews use a null activity sort value. For a large
single-key activity page without a text query, the directory now ranks
the persisted workspace IDs and constructs previews only for the
returned rows. It still updates the off-page status history and applies
the same cursor and ID tie-breaker.

On a hydrated project with one million active SQLite records, the
first 200-row page took 1,943.53 ms before and 703.90 ms after (2.76×
in a single paired run). The page made 200 per-workspace archive-state
reads instead of one million, and the prompt timestamp request still
covered 200 workspaces. Both runs seeded actual SQLite rows and used
the same lightweight descriptor builder. Sorting still scans the
candidate IDs and this benchmark has no browser or network activity.

```sh
bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --project-page --single-project --warm
```

### Compact history for inactive workspace status

The directory retains the timestamp alone for workspaces in the done
bucket. Other buckets retain the status and timestamp together, so the
directory can still detect transitions and retain their times.

After a page from a hydrated million-workspace project with no running
agents or terminals, the directory retained one million history entries
in both versions. Those entries contained one million status objects
before and zero after. Bun's JavaScript heap growth across the page
fell from 145.09 MiB to 114.47 MiB in a paired run with garbage collection
before and after each timed read. These figures measure retained heap
growth from the whole page, including the status table.

```sh
bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --project-page --single-project --warm --retained-heap
```

### Projecting cold workspace activity pages

A cold SQLite registry with one million active workspaces in one project returned
the first 200 results sorted by activity. The 588 MB fixture and page size were
identical on both runs. Timings exclude seeding and index creation.

| Metric | Full registry records | Activity projection | Improvement |
| --- | ---: | ---: | ---: |
| First page elapsed | 2,546.70 ms | 1,509.69 ms | 1.69× |
| Registry reads | 2,040.63 ms | 936.39 ms | 2.18× |
| Full workspace records read | 1,000,000 | 200 | 5,000× fewer |
| Process RSS after the page | 833.8 MiB | 476.5 MiB | 1.75× lower |

The directory still scans all one million matching activity rows to rank the
page. The benchmark uses the server directory and a lightweight descriptor
builder. It measures the cold backend path.

### Covering index for cold workspace activity

`bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --compare-projection-index --single-project`
compares the shipped project index with a temporary covering expression index
on one million active workspaces. Both variants read and validate the same
projection in the same order. The run alternated the indexes after each pair.

| Metric | Shipped project index | Experimental covering index |
| --- | ---: | ---: |
| Scan one million projections, two runs | 883.06–938.45 ms | 286.78–287.05 ms |
| Additional storage | — | 21,681 SQLite pages (84.69 MiB at 4 KiB per page) |
| Additional index build | — | 1,097.97 ms |

Mean scan time improved 3.17×. This measures registry projection only.
The index is experimental. A production migration would need separate
large-registry disk usage, write overhead, and daemon startup measurements.

The `--compare-projection-writes` variant additionally times committed
10,000-row updates on the same fixture. It runs five batches per operation
with the shipped index, with both indexes, and again after dropping the
experimental index. Archive batches alternate archive and restore.

| Operation | Shipped index, median of 10 batches | Both indexes, median of 5 batches |
| --- | ---: | ---: |
| Update titles | 41.76 ms | 47.72 ms |
| Archive or restore | 34.39 ms | 42.20 ms |

The second shipped-index run was faster than the first for both operations.
These exploratory timings show the size of the possible write cost. Run
order and concurrent I/O are still sources of variance.

A second one-million-row run used `--compact-projection-index` to store a
boolean identity check in place of the duplicate JSON workspace ID. The
shipped index took 714.37–743.75 ms, while the compact expression index
took 142.89–152.27 ms (4.94× by mean). The compact index built in 949.03 ms
and used 17,533 additional pages (68.49 MiB), 19% fewer pages than the
first covering-index experiment on the same fixture. The timing ranges
are paired within each run.

At ten million active rows in one project, the compact index reduced
scan time from 8.75–8.93 s to 1.66–1.77 s (5.16× by mean). It added
179,136 pages (699.75 MiB at 4 KiB per page) and took 12.98 s to build.
With both indexes, median 10,000-row title updates rose from 21.55 ms
to 35.42 ms, and archive or restore batches rose from 21.60 ms to
38.62 ms. The fixture completed under a 2 GiB cap with swap disabled.

At 100 million rows, building the experimental covering index through
the runtime connection exceeded the 2 GiB memory cap after seeding
completed. The harness now builds that index through the migration
connection, which spills SQLite sort data to disk. Set
`PASEO_BENCH_REGISTRY_FIXTURE` to a benchmark fixture directory left after
an interrupted run to retry on its existing records. The experiment
modifies the fixture schema and keeps a reused fixture on disk.

The retry completed on the same 100-million-row fixture under the same
2 GiB cap. The shipped index scanned the project in 81.49–82.25 s and
the covering index in 22.03–23.52 s (3.59× by mean). The additional
index occupied 2,319,657 pages (8.85 GiB at 4 KiB per page). Building it
through the migration took 261.55 s with the existing project index
already present. The workload scans all 100 million matching records
and measures the SQL projection stage.

### Scoped workspace ID set allocation

A Bun microbenchmark collected one million unique workspace IDs into a
set. It ran twice per strategy in fresh processes and checked the set size.
The mapped-array strategy peaked at 280.89–281.66 MiB RSS. Direct insertion
peaked at 273.08–273.14 MiB RSS, eliminating the temporary array of one
million IDs. This measures allocation in isolation from SQLite and rendering.

### Event-loop delay during cold workspace pages

`bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --project-page --second-page --single-project`
queues an immediate callback just before each request. Both requests projected
one million candidates and hydrated 200 full records.

| Page | Page elapsed | Registry reads | Queued callback delay |
| --- | ---: | ---: | ---: |
| First | 1,696.64 ms | 993.32 ms | 1,005.96 ms |
| Second | 1,645.25 ms | 1,062.30 ms | 1,071.33 ms |

The callback delay captures work on the daemon event loop before the first
yield. Ranking already yields between batches, while the synchronous SQLite
projection occupies almost all of the initial delay. The process RSS after
the second page was 881.0 MiB and the memory-capped unit peaked at 1.1 GiB
with swap disabled.

With 8,192-row keyset batches and a yield between batches, the same
fixture serviced the queued callbacks in 7.14 ms on the first request
and 15.29 ms on the second. The full requests took 1,285.76 ms and
1,198.66 ms. Both variants still projected one million candidates per
request. These are single runs under a 1,200 MiB cap, and the callback
measures the initial stall only. The scan falls back if a concurrent
workspace write invalidates its snapshot.

The callback sampler now runs throughout the request. In a separate
batched run of the same workload, the first callbacks ran after 7.45 ms
and 9.37 ms, but the largest gaps between successive callbacks were
694.06 ms and 343.17 ms. Each page sampled 245 callbacks. These single
runs include garbage collection and scheduling, and the peak gaps do
not identify a code phase on their own.

CPU sampling identified scoped ID collection as a long synchronous phase
after the SQLite projection. In a follow-up run, yielding every 8,192 IDs
reduced the largest callback gaps from 694.06 to 268.23 ms on the first
page and from 343.17 to 192.04 ms on the second. Full page times were
1,536.75 and 1,400.50 ms respectively. These single-run peak comparisons
include scheduler and garbage collector variance.

### Idle workspace status history

A Bun microbenchmark isolated status history for one million idle workspaces
and 200 selected previews. It ran three times per strategy and verified
the history size and every selected timestamp. The idle path updates the
history directly and uses full preview updates only for the selected rows.

| Stage | General loop median | Idle loop median | Improvement |
| --- | ---: | ---: | ---: |
| Initialize history | 248.70 ms | 183.89 ms | 1.35× |
| Revisit existing history | 119.13 ms | 74.76 ms | 1.59× |

The synthetic timings isolate the history loop. A concurrent full SQLite
run showed substantial registry I/O variance, so these results do not
establish a full-request speedup.

### Workspace status ancestry in deep subagent chains

`bun benchmarks/workspace-agent-ancestry.ts 10000` resolves every agent
in a single same-workspace chain, starting with the deepest descendant.
The harness uses the production resolver and verifies that each agent
resolves to the same root. Uncached resolution took 1,370.10 ms, while
reusing roots within the snapshot took 1.34 ms (about 1,025×). A
one-million-agent cached-only run took 426.01 ms. These timings isolate
ancestry resolution and exclude building the input snapshot and index.

### Tab lookup before closing, moving, or splitting

`PASEO_BENCH_TAB_LOOKUP=1 bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-tab-focus.ts 100000 1000000`
looks up the last tab in a normalized pane. It compares flattening the
tab tree with the indexed pane lookup used by close, move, and split.
Both strategies return the same tab, and the harness also checks a miss.

| Tabs | Flatten and find, median | First indexed lookup | Repeated indexed lookup, median |
| ---: | ---: | ---: | ---: |
| 100,000 | 0.67 ms | 0.40 ms | <0.01 ms |
| 1,000,000 | 14.38 ms | 3.61 ms | <0.01 ms |

The lookup stage avoids allocating a full tab list. The numbers exclude
the action's layout mutation, persistence, and rendering.

The same harness also measures predicate lookup, used to locate existing
file, diff, and pull request tabs. At one million tabs, a match in the
first position took 4.08 ms with flattening and under 0.01 ms with an
early-exit tree walk. A match in the last position took 12.55 ms and
7.38 ms respectively (1.70×). These are medians from the lookup stage.

A file lookup across a pane containing one million unrelated agent
tabs took 12.27 ms when computing every resource key and 6.53 ms when
skipping other tab kinds first (1.88× by median). The file was absent
in both runs. This measures the lookup before opening a new file tab.

The earlier direct-ID and early-exit lookup changes also passed seven
isolated Chromium tests in the Explorer pane and file link suites.
The tests used a static Expo export and a separate daemon.

### Workspace status indexing for independent agents

A Bun microbenchmark prepares status input for one million agents in
10,000 workspaces. Two fresh processes per variant compared separate
filtering and indexing with a single grouping pass that skips the agent
ID index when there is no ancestry to resolve.

| Metric | Separate preparation | Single pass without ancestry |
| --- | ---: | ---: |
| Wall time | 225.00–236.31 ms | 43.38–43.78 ms |
| Peak process RSS | 427.53–427.86 MiB | 283.81–285.95 MiB |

The mean preparation time improved 5.29×. The branch that needs an
ancestry index still builds it without allocating an intermediate
array of ID and agent pairs. The workload measures preparation only.

### Selecting the newest workspace status timestamp

`bun benchmarks/workspace-status-timestamps.ts 1000000` exercises the
production timestamp selector with one million permuted agent timestamps
and one newer terminal timestamp. Set `PASEO_BENCH_TIMESTAMP_BASELINE` to
a baseline workspace directory module to compare both implementations.

The old path filtered, combined, and sorted the candidates in
160.99–176.09 ms. The one-pass selector took 8.93–12.08 ms, a 16.04×
improvement by mean. Both returned the same terminal timestamp.
Process RSS after selection was 252.26–252.75 MiB before and
178.58–178.79 MiB after. These results isolate timestamp selection.

### Expanding a folder beside a large file listing

`bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/file-explorer-expansion.ts 1000000`
alternates expanding and collapsing one small directory beside one
million visible files in a permuted root listing. The original path
sorted and rebuilt every row each time. The new path reuses rows for
unchanged listings and visits the tree by directory.

| Measurement | Previous | Reused rows |
| --- | ---: | ---: |
| First build | 655.09 ms | 716.69 ms |
| Subsequent rebuild, median of six | 666.61 ms | 26.35 ms |

Subsequent rebuilds were 25.30× faster in this synthetic run. The first
build still filters and sorts the root. The harness verifies the visible
row count and order at the expanded directory. Rendering is outside
the timer.

With the same fixture and the `modified` sort, parsing each entry's
date once brought the initial build from 8,154.64 ms to 957.62 ms
(8.52×), with directory row reuse enabled on both sides. The test suite
verifies directories stay first and files with equal instants keep
their original order, including timestamps with different offsets.

The isolated Chromium file Explorer collapse and filter suites also
passed all seven tests for the directory row reuse change.

### File Explorer reveal lookup on demand

`bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/file-explorer-expansion.ts 1000000 --reveal`
compares rebuilding the Explorer path array with reading rows only
when a reveal is pending. It uses one million list rows and checks
the selected index on every run.

| Lookup stage | Eager path array | On demand |
| --- | ---: | ---: |
| List update without a reveal | 9.06 ms | <0.01 ms |
| List update with a reveal targeting the last row | 12.38 ms | 8.36 ms |

Ordinary list updates no longer allocate a million-element path array.
Finding an explicit target was 1.48× faster in this fixture. Rendering
and scroll handling are outside the timer.

### Avoiding a second copy of visible Explorer entries

The name sort now reuses the filtered array when hidden entries are
excluded. With hidden entries shown, it still copies the source before
sorting. Two fresh one-million-file processes per variant measured a
first build of 1,423–1,555 ms before the change and 1,297–1,355 ms after.
Peak process RSS for the full harness fell from 467.0–471.7 MiB to
445.3–450.4 MiB. These runs compare against the cached Explorer path in
revision .43. Repeated rebuild timings varied and were higher in the
candidate runs.

### Reusing file filter matches while typing

`bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/file-explorer-filter.ts`
models 10,000 query updates that keep the same 100 visible matches while
the daemon answers. The old model projected the entries on each update.
The new model keeps the same match array until the entries or hidden
file preference changes.

The full sequence took 111.52–116.19 ms before and 0.33–0.46 ms after,
about 289× by mean. This isolates result projection, excluding network,
rendering, and query debounce. The test verifies that the displayed
match contents and order stay the same.

### Bounded metadata reads for large directory listings

`bun benchmarks/file-explorer-directory-listing.ts 100000` creates
100,000 empty files in one real directory. Listing time excludes
fixture creation and cleanup. The new implementation reads metadata
in batches of 64 and resolves the workspace root once. It still
checks the canonical path of every entry.

| Metric | Unbounded metadata work | Batches of 64 |
| --- | ---: | ---: |
| List 100,000 entries | 795.62 ms | 459.78 ms |
| Largest gap between scheduled callbacks | 783.98 ms | 31.00 ms |
| Process RSS after listing | 282.56 MiB | 125.93 MiB |

Both variants returned all 100,000 files. These are single paired runs
with the candidate reading second on the same open filesystem cache.

The candidate also listed one million actual files under a 1,200 MiB
unit cap with swap disabled. Listing took 10.53 s with a longest
callback gap of 430.84 ms and 502.53 MiB process RSS after the list.
This was a candidate-only run and excludes fixture creation and removal.

A paired one-million-file run compared the bounded metadata path with a
cooperative stable sort. Sorting 8,192-entry runs and yielding while
merging reduced the longest scheduled callback gap from 2,459.00 ms
to 32.28 ms. Both variants returned a million entries in the same
timestamp and name order. Full listing times were 9.77 s and 7.19 s,
respectively. These single-run figures include filesystem and runtime
scheduling variance. The paired run used a preallocated merge buffer.

A separate run of the committed sorter with a growing merge buffer
returned all one million entries in order in 9.14 s. Its longest
callback gap was 1,431.37 ms. The 32.28 ms result from the paired run
therefore does not establish a bound on listing stalls.

### Streaming directory enumeration

The one-million-file comparison used the same metadata batches and
cooperative sort on both sides. The candidate opened a directory
iterator and fed batches directly to the metadata reader.

| Metric | Whole-directory read | Streaming enumeration |
| --- | ---: | ---: |
| Full listing | 8,317.78 ms | 8,164.17 ms |
| Longest callback gap | 1,282.50 ms | 29.10 ms |
| Start of longest gap, after request start | 4,237.72 ms | 112.02 ms |
| Process RSS after listing | 472.73 MiB | 531.03 MiB |

The longest observed callback gap improved 44.07× in this paired run.
The baseline stall was midway through the request. The timings do not
attribute it to the initial directory read. Both variants verified one
million entries in order.

## Daemon-state filtering during directory enumeration

The Explorer previously ran synchronous daemon-state checks over every result
in one pass after listing and sorting. It now runs the same checks in existing
64-entry metadata batches, before adding entries to the sort buffer.

A paired Bun run created one million empty files and applied the real daemon-state
guard with owner permissions. Both runs returned one million sorted entries.
The longest queued callback gap fell from 12,329.37 ms to 619.56 ms (19.90×).
Total listing and filtering time fell from 18.19 s to 17.10 s (1.06×).
RSS sampled after listing fell from 768.0 MiB to 618.4 MiB. These measurements
cover enumeration, sorting, and filtering. They exclude WebSocket encoding and
rendering.

```sh
bun benchmarks/file-explorer-directory-listing.ts 1000000 --compare-guard
```

## Probing an inline link before opening the Explorer

Inline path links can point to files or directories. The client previously
requested a complete directory listing to distinguish the two. The probe now
checks the target and opens the directory to verify read access, then uses the
existing list response with zero entries. Older daemons can still return a
complete listing to the probe request.

In one paired Bun run against a directory with one million actual files, the
listing service took 15,525.96 ms to read and sort the entries. The probe took
5.29 ms (2,932× faster using unrounded times). This measures the service calls
before link routing. It excludes daemon-state filtering, network transfer,
and loading the Explorer after the folder opens.

```sh
bun benchmarks/file-explorer-directory-listing.ts 1000000 --compare-probe
```

## Bounded ranking for directory browse suggestions

Browsing one directory retained and sorted every matching candidate before
returning the requested number of suggestions. It now keeps a sorted buffer
bounded by the response limit. Ordinary children come from the resolved parent
already checked against the search root, and symlink targets still get their
own containment check.

In a paired Bun fixture with one million real files, browsing for 30 suggestions
took a median of 4,967.74 ms before and 1,480.40 ms after (3.36×). The three timed
calls per variant used the normal listing cache settings. The harness checked
that all 30 result paths and kinds matched on every run. Directory reading and
the raw directory cache still scale with the number of children.

```sh
bun benchmarks/directory-suggestions.ts 1000000 /absolute/path/to/baseline.ts --browse
```

## Streaming explicit directory browse suggestions

Explicit browse requests read directory entries in batches of 128 and keep
only the requested number of ranked suggestions. They skip the full sorted
directory cache. Blank browsing computes the rank fields shared by every
child once per request.

With one million real files and a 30-result limit, a paired Bun confirmation
run took a median of 1,792.62 ms with the previous bounded ranking and
1,299.06 ms with streaming and shared rank fields (1.38×). An earlier paired
run measured 774.48 ms and 547.81 ms (1.41×). All 30 paths and kinds matched
in both comparisons.
The benchmark includes opening and reading the directory and excludes
network transfer. The scan still visits every child to preserve ranking.

## Skipping unnecessary Explorer restore scans

Explorer restore now skips reading directory rows if only the root was saved
as expanded. When folders were saved, it stops scanning once they have all
been found. The scan checks hidden-file visibility only for saved directories
and does not allocate a filtered copy of the full listing.

In a paired Bun fixture that lazily yielded 100 million logical rows, the
root-only restore went from 100 million reads to zero and from 377.94 ms to
0.78 ms. With a single saved folder in the first row, it went from 100 million
reads to one and from 694.21 ms to 0.28 ms. These are single-call timings.
The fixture measures the restore routine with hidden files shown and the
folder request mocked. It excludes fetching and rendering the listing.
Missing saved paths can still require scanning a full listing.

```sh
PASEO_BENCH_FILE_EXPLORER_BASELINE=/absolute/path/to/baseline.ts \\
  bun benchmarks/file-explorer-expansion.ts 100000000 --restore
```

## Reusing cached ancestors when revealing files

File reveal can reuse an ancestor listing when it contains the next directory
in the requested path. It refreshes the file's parent so missing or newly
created files are checked against the daemon. An ancestor with a cache miss or
a missing connecting directory also gets refreshed.

With 15 cached ancestors and a mocked 10 ms delay per request, revealing the
file went from 16 requests and 163.18 ms to one request and 10.93 ms (14.92×).
Both runs expanded the same 16 paths. The absolute timings reflect the
simulated request delay. The benchmark excludes network transfer, directory
enumeration, and rendering.

```sh
PASEO_BENCH_FILE_EXPLORER_BASELINE=/absolute/path/to/baseline.ts \\
  bun benchmarks/file-explorer-expansion.ts 16 --reveal-cached
```

## Retaining only the requested Explorer listings on refresh

Refresh advances the listing generation and retains cached listings for the
root and expanded paths. It now looks up those keys directly when the retained
path list is smaller than the old cache. When the cache is smaller, it scans the
cache once without allocating intermediate entry arrays.

In a five-call paired Bun test with one million cached directories and two to
retain, median invalidation fell from 135.85 ms to 2.52 µs. Both versions
retained the original two listing objects and advanced the generation. A
separate 100-million-key logical cache test observed two lookups per call with
no iteration and a 3.72 µs median. The logical cache advertises its size
without materializing the collapsed entries. These timings cover invalidation
and exclude daemon fetches, rendering, and later garbage collection.

```sh
PASEO_BENCH_EXPLORER_REFRESH_BASELINE=/absolute/path/to/baseline.ts \\
  bun benchmarks/explorer-refresh-cache.ts 1000000
bun benchmarks/explorer-refresh-cache.ts 100000000 --logical
```

## Batching Explorer refresh replies

The Explorer refreshes the root immediately while a separate batch refreshes
expanded child directories. The batch issues at most eight requests at a time
and merges successful replies into the cache in one state update. A newer
refresh stops queued requests from the older generation. A newer individual
listing takes precedence over a reply held by the batch.

In a Bun fixture refreshing 10,000 expanded folders with immediately resolving
mock replies, the child refresh went from 20,000 state updates to one.
Processing time fell from 845.15 ms to 3.99 ms (211.76×). This measures reply
handling and state copying. It excludes the separate root request, daemon
and network time, and rendering. Child listings become visible when their
batch settles.

```sh
bun benchmarks/explorer-refresh-cache.ts 10001 --batch
```

## Publishing Explorer refresh replies while folders are still loading

The first batch implementation waited for all child replies before publishing.
The follow-up groups available replies on a 16 ms timer and flushes any
remaining replies when the batch finishes. It keeps the eight-request cap and
the checks for stale generations and newer individual listings.

In a three-call paired Bun fixture, one folder was ready immediately and the
other took a simulated 100 ms. The median time for the ready folder to reach
state fell from 100.44 ms to 16.38 ms (6.13×). The 10,000-folder fixture with
immediate replies still made one state update. These measurements cover
client reply handling and exclude filesystem work and rendering.

```sh
PASEO_BENCH_EXPLORER_REFRESH_BASELINE=/absolute/path/to/baseline.ts \\
  bun benchmarks/explorer-refresh-cache.ts 2 --staggered
```

## Indexing cached Explorer rows for the virtual list

The Explorer indexes contiguous ranges of cached directory rows. Expanding
a folder changes the ranges that describe the visible tree, and the virtual
list retrieves rows by index. The list also computes create and rename rows
on demand.

In a paired Bun test with one million generated files and one expanded
folder, median warm tree construction fell from 28.90 ms to 2.68 µs across
six alternating expand and collapse calls (about 10,780×). Both variants
returned the same row counts and checked positions. Cold construction took 748 ms
before and 649 ms after. The test times tree construction and includes
sorting on the cold path. It excludes daemon requests and browser rendering.

```sh
PASEO_BENCH_FILE_EXPLORER_BASELINE=/absolute/path/to/baseline.ts \\
  bun benchmarks/file-explorer-expansion.ts 1000000 name
```

## Allocating Explorer rows on demand

The indexed tree now caches sorted entries and creates render-row objects as
the virtual list asks for them. A directory keeps at most 2,048 render-row
objects for reuse. Index construction and path lookups can use the sorted
entries directly.

In isolated Bun processes with four million generated files, peak process
RSS fell from 1,684,980 KiB to 1,334,128 KiB (20.8%). Median warm tree
construction was 251.47 ms before and 5.25 µs after. Cold sorting times varied
across runs. The isolated lazy-row run took 7.13 s and its baseline 8.90 s,
while a prior isolated run of the first indexed implementation took 6.71 s
against a 3.92 s baseline. These fixtures exclude loading files and rendering.

```sh
PASEO_BENCH_FILE_EXPLORER_BASELINE=/absolute/path/to/baseline.ts \\
  bun benchmarks/file-explorer-expansion.ts 4000000 name --baseline-only
bun benchmarks/file-explorer-expansion.ts 4000000 name
```

## Reusing the daemon's requested Explorer sort order

The Explorer asks for its current name, modification-time, or size order.
The daemon sorts directories before files and reports which order it used.
Name sorting also reports the resolved collation locale. The Explorer skips
its own sort when the order and locale match. It can still sort replies from
older daemons and apply settings that changed while a request was in flight.

In a paired Bun fixture with four million generated files, cold tree
construction took 4,321.10 ms with client-side name sorting and 199.44 ms
with an acknowledged name-sorted listing (21.67×). The cold client workload
includes filtering hidden entries and indexing rows. The daemon's enumeration
and sort, transport, and rendering are outside the timed interval. The daemon
still reads the full directory for this request.

```sh
PASEO_BENCH_FILE_EXPLORER_BASELINE=/absolute/path/to/baseline.ts \\
  bun benchmarks/file-explorer-expansion.ts 4000000 name --server-sorted
```

The filesystem harness also compared the old two-sort path with the requested
name order over 100,000 actual empty files. In one paired Bun run, directory
enumeration and ordering took 455.56 ms with the old path and 443.27 ms with
the requested order. The longest sampled callback gap went from 12.64 ms to
4.29 ms. The benchmark checked all returned names were in order and excludes
WebSocket transfer and rendering.

```sh
bun benchmarks/file-explorer-directory-listing.ts 100000 --compare-name-order
```

## Skipping visibility scans for Explorer listings without hidden entries

For an ordered listing, the daemon also reports whether the returned entries
include a dotfile. The Explorer can use the original sorted array directly
when there are no hidden entries. Older replies and listings with hidden files
still use the existing visibility filter.

In a paired Bun fixture holding four million generated files in acknowledged
name order, cold client tree construction took 253.17 ms before and 0.154 ms
after adding the visibility metadata (about 1,644×). A separate 100-million-row
logical fixture built the index in 0.178 ms with zero entry reads. Looking up
the first and last rows then read two entries. That fixture generates rows on
access. These results cover construction after the listing reaches the
client and exclude directory reading, sorting, transfer, and rendering.

```sh
PASEO_BENCH_FILE_EXPLORER_BASELINE=/absolute/path/to/baseline.ts \\
  bun benchmarks/file-explorer-expansion.ts 4000000 name --server-visible
bun benchmarks/file-explorer-expansion.ts 100000000 --logical-visible
```

## Finding files in name-ordered Explorer listings

A reveal uses binary search to find the exact path in name-ordered directory
and file runs. The indexed tree uses that position to find the visible row
range. It checks the exact path when names collate equally. Older layouts and
paths whose names do not match the sort key can fall back to the linear scan.

With four million generated name-ordered files, a paired Bun fixture found the
last visible file in a median of 3.99 µs, down from 161.02 ms. A separate
100-million-row logical fixture read 55 entries to find the last visible row
and 55 entries to confirm the same file during reveal. These measurements
exclude directory fetches, rendering, and scrolling.

```sh
PASEO_BENCH_FILE_EXPLORER_BASELINE=/absolute/path/to/baseline.ts \\
  bun benchmarks/file-explorer-expansion.ts 4000000 name --server-visible --lookup
bun benchmarks/file-explorer-expansion.ts 100000000 --logical-visible
```

## Paging large directory responses

An opt-in daemon request returns up to the requested limit and a continuation
cursor. It scans the live directory on each request and keeps at most
`limit + 1` candidates. The desktop Explorer still uses the full-list request.

In a single paired run against 100,000 real files, the name-ordered full listing
took 415.95 ms and produced 11,277,867 bytes of serialized JSON. The first 200
entries took 394.09 ms and produced 22,726 bytes, a 496.25× reduction in
serialized size. Timing covers the service call and excludes serialization and
transport. The run did not isolate per-variant peak memory.

The production selector processed 100 million generated candidates in 4.36 s,
returned 200 entries, and reached 86 MiB peak process RSS. This workload
excludes filesystem I/O and transport.

```sh
bun benchmarks/file-explorer-directory-listing.ts 100000 --compare-page
bun benchmarks/explorer-directory-page.ts 100000000 200
```

## Reusing the directory path prefix

The daemon computes the parent-relative and canonical prefixes once per
listing. Child names can reuse the parent-relative prefix on POSIX. Symlink
targets still pass the workspace containment check, and names that require
legacy normalization use the existing path routine.

Across six paired Bun runs over 100,000 real files per variant, alternating
which implementation ran first, median listing time fell from 300.65 ms to
262.63 ms (1.14×). The median longest callback gap fell from 4.84 ms to
4.76 ms. This measures a service call, including filesystem metadata reads and
sorting. It excludes transport, serialization, and rendering.

The same alternating test on the upstream PR branch measured 560.37 ms to
421.36 ms (1.33×) and a median longest callback gap of 9.77 ms to 6.62 ms.

```sh
PASEO_BENCH_DIRECTORY_LISTING_BASELINE=/absolute/path/to/baseline.ts \
  bun benchmarks/file-explorer-directory-listing.ts 100000
PASEO_BENCH_DIRECTORY_LISTING_BASELINE=/absolute/path/to/baseline.ts \
  bun benchmarks/file-explorer-directory-listing.ts 100000 --candidate-first
```

## Scoring each directory suggestion once

The daemon uses one score to decide whether a fuzzy match qualifies and to
rank it. Suffix searches still check the suffix before scoring. The harness
compares ordered results and alternates which implementation runs first.

With the workspace scan budget and 100,000 real files in a flat directory,
median search time across five runs fell from 109.96 ms to 73.01 ms (1.51×).
This measures the daemon search helper, including filesystem access and
ranking, with the UI's traversal budget. It excludes the WebSocket and the
filter's debounce and rendering.

In a separate wide scan over one million real files, the median fell from
5,753.97 ms to 5,488.46 ms (1.05×). That run used the full fixture as its
scan budget, with the confidence threshold enabled.

```sh
bun benchmarks/directory-suggestions.ts 100000 /absolute/path/to/baseline.ts --workspace
bun benchmarks/directory-suggestions.ts 1000000 /absolute/path/to/baseline.ts
```

## Keeping only the top file suggestions during a search

A fuzzy tree search retains at most the requested number of ranked matches
while walking the directory. The scan budget and the order of the returned
matches stay the same. Directory enumeration and caching still have their
own memory costs.

Across five alternating before/after pairs using 100,000 real files and the
workspace scan budget, the median search time fell from 67.57 ms to 58.20 ms
(1.16×). The upstream branch measured 104.18 ms to 76.14 ms (1.37×) in a
separate run. The harness verifies the same ordered top 30 for each run.

In the wider one-million-file scan, the Bun median fell from 6,291.98 ms
to 4,144.25 ms (1.52×). The result was still capped at 30 suggestions.

```sh
bun benchmarks/directory-suggestions.ts 100000 /absolute/path/to/baseline.ts --workspace
bun benchmarks/directory-suggestions.ts 1000000 /absolute/path/to/baseline.ts
```

## Bounding the directory suggestion cache by child count

The cache charges one unit for each listed child and one for the directory
itself. Its budget is 200,000 units across at most 4,000 directory listings.
A directory that exceeds the budget is read as needed without retaining its
listing across requests. Directory metadata still validates cache hits.

In separate Bun processes, one search per directory across 20 directories
of 25,000 real files each left 36,841,254 bytes of incremental retained heap
before the change and 14,045,022 bytes after it (2.62× smaller). The harness
forces garbage collection before and after the searches and checks the first
match in each directory. Retained heap includes other search allocations.
A cold directory read still materializes a listing.

The upstream PR branch measured 52,024,464 bytes before and 18,824,928
bytes after (2.76× smaller) on the same workload.

```sh
bun benchmarks/directory-suggestion-cache.ts 20 25000 /absolute/path/to/baseline.ts
```

## Skipping traversal iterators for file results

The fuzzy search walk yields a file directly. Only directories below the depth
limit get queued iterators, and sibling rounds still share the scan budget.
A mixed file and directory fixture verifies the order at adjacent scan limits.

In five paired runs over 100,000 real files with the workspace scan budget,
median search time fell from 44.49 ms to 39.78 ms (1.12×) on the Bun branch.
Upstream main measured 70.71 ms to 64.36 ms (1.10×) in a separate run. Each
measurement checks the ordered top 30 against its baseline.

The wider one-million-file scan improved from 2,297.04 ms to 1,704.79 ms
(1.35×), with the same ordered top 30.

```sh
bun benchmarks/directory-suggestions.ts 100000 /absolute/path/to/baseline.ts --workspace
bun benchmarks/directory-suggestions.ts 1000000 /absolute/path/to/baseline.ts
```

## Sharing the sorted listing across overlapping cold searches

Overlapping fuzzy queries share directory enumeration, entry conversion, and
sorting. Each query still filters and ranks its own results. The Bun daemon
shares listings for the same directory and metadata version.

In a paired run of eight overlapping cold queries per directory, four
100,000-file directories took 421.67 ms before and 102.09 ms after (4.13×).
In a separate paired run of 64 overlapping cold queries per directory, two
100,000-file directories took 2,030.12 ms before and 72.12 ms after (28.15×).
Peak process RSS for that larger burst fell from 581.3 MiB to 92.6 MiB.
The harness checks every result and runs each variant in its own Bun process.
Timing covers all searches in a run. UI input and rendering are outside this
measurement.

The upstream PR branch measured 1,902.06 ms to 301.10 ms (6.32×) for
the 64-query burst, with peak RSS falling from 223.4 MiB to 153.4 MiB.

```sh
bun benchmarks/directory-suggestion-cache.ts 4 100000 /absolute/path/to/baseline.ts 8
bun benchmarks/directory-suggestion-cache.ts 2 100000 /absolute/path/to/baseline.ts 64
```

## Resolving ordinary search entries synchronously

The fuzzy tree walk iterates loaded children directly and awaits resolution
only for symlinks. When an ordinary entry's displayed parent matches its
resolved parent, the walk reuses the resolved child path.

Across five paired workspace-budget runs on 100,000 real files, the Bun
search median fell from 27.16 ms to 22.51 ms (1.21×). In a separate
one-million-file wide scan it fell from 1,526.59 ms to 1,335.28 ms (1.14×).
The first 30 results matched their respective baselines in both fixtures.

The smaller upstream variant that kept the child generator gave mixed
results across repeated workspace-budget runs. This change ships in Bun
while that variant remains unsubmitted.

```sh
bun benchmarks/directory-suggestions.ts 100000 /absolute/path/to/baseline.ts --workspace
bun benchmarks/directory-suggestions.ts 1000000 /absolute/path/to/baseline.ts
```

## Expanding a folder among millions of sibling folders

For a small set of expanded paths in name order, the row index looks up each
path by binary search. A miss can use the existing folder index, including
when legacy paths differ from the entry's name sort key.

Expanding the final folder among one million generated siblings read 22
entries, down from 1,000,001. In that Bun run, index construction fell from
437.03 ms to 0.41 ms. The 100-million-folder logical fixture generated rows
on demand and read 28 entries to expand the final folder. The upstream branch
with its row cache prewarmed took 248.33 ms before and 1.99 ms after in a
separate one-million-folder fixture. All runs checked the expected child row.
These measurements cover the Explorer row index. They exclude fetching files
and rendering a frame.

```sh
PASEO_BENCH_FILE_EXPLORER_BASELINE=/absolute/path/to/baseline.ts \
  bun benchmarks/file-explorer-expansion.ts 1000000 --logical-folder-expansion
bun benchmarks/file-explorer-expansion.ts 100000000 --logical-folder-expansion
```

## Switching an Explorer listing to modified-time order

The Explorer sorts canonical UTC timestamps from daemon listings directly.
Extended years and offset timestamps still use the date parser. The sort
keeps directory ordering and equal timestamps stable and leaves the loaded
listing intact.

Across three paired runs in fresh Bun processes, switching a name-ordered
listing with one million generated files to modified order took a median of
554.14 ms before and 355.65 ms after (1.56×). Median process peak RSS was
374.4 MiB before and 363.0 MiB after. Both variants used the same fixture and
validated the first and last files. Times cover local row index construction
and exclude input, network, and rendering.

```sh
PASEO_BENCH_FILE_EXPLORER_BASELINE=/absolute/path/to/baseline.ts \
  bun benchmarks/file-explorer-expansion.ts 1000000 modified --switch-modified --baseline-only
bun benchmarks/file-explorer-expansion.ts 1000000 modified --switch-modified
```

## Revealing a file without scanning unrelated Explorer folders

The row lookup starts with the indexed range for the target's parent folder.
Name-sorted ranges retain binary search. Size- and modified-sorted ranges
search within the parent first. A miss keeps the fallback for legacy paths.

With a target after an unrelated million-row directory, the Bun size-sorted
fixture went from 1,000,000 unrelated entry reads to zero. A 100-million-row
logical fixture also read zero unrelated entries. The upstream branch took
14.38 ms before and 0.25 ms after in a separate one-million-row lookup. These
benchmarks verify the flattened target row and exclude finding or loading the
file on the daemon and drawing its selection.

```sh
PASEO_BENCH_FILE_EXPLORER_BASELINE=/absolute/path/to/baseline.ts \
  bun benchmarks/file-explorer-expansion.ts 1000000 --logical-scoped-reveal
bun benchmarks/file-explorer-expansion.ts 100000000 --logical-scoped-reveal
```

## Checking hidden Explorer path components without splitting

Refresh, reveal, and filter results use the same hidden-path check. The new
check matches dot-prefixed components directly and treats `.` and `..` as
navigation components.

Two samples per variant, in alternating order, checked 100 million paths
per sample. The mean fell from 2,126.76 ms to 1,288.66 ms in Bun (1.65×) and
from 2,153.05 ms to 1,551.95 ms in headless Chromium (1.39×). Every sample
reported the same 37.5 million hidden paths. The benchmark repeats eight
representative paths and measures the helper alone.

```sh
bun benchmarks/explorer-path-visibility.ts 100000000 /absolute/path/to/baseline.ts
bun benchmarks/explorer-path-visibility.ts 100000000 /absolute/path/to/baseline.ts --chromium
```

## Discarding stale Explorer replies without copying workspace state

When a reply leaves its workspace state unchanged, the Explorer now returns
the original host cache. The existing store identity check then skips
publication. A changed workspace or a newly accessed workspace still creates
a new cache snapshot.

In a paired Bun microbenchmark with one million workspace keys, the
previous map clone took 16.37 ms and the unchanged update took 0.036 ms.
The logical 100-million-workspace fixture preserved the same map and
throws if the updater tries to iterate it. The benchmark isolates the
cache update and excludes the request and React rendering.

```sh
bun benchmarks/explorer-refresh-cache.ts 1000000 --stale-workspace
bun benchmarks/explorer-refresh-cache.ts 100000000 --logical --stale-workspace
```

## Updating one workspace without copying the Explorer host cache

The host cache uses a persistent hash trie. Updating one workspace copies
the maps along that key's hash path, and snapshots share every other branch.
A collision test verifies that distinct keys with the same hash remain
independent. Unchanged updates still return the original cache.

In one paired Bun sample with one million distinct workspace keys, changing
a selection took 16.28 ms with the previous host map clone and 0.036 ms with
the trie. The benchmark checks the returned selection, the prior snapshots,
and an unrelated workspace. This is update time only. Fixture construction
and other store subscribers are outside the measurement.

```sh
bun benchmarks/explorer-refresh-cache.ts 1000000 --changed-workspace
```

## Browser Explorer actions with 10,000 generated files

Explorer row hover uses CSS for the browser fill and label opacity. This
removes the Explorer row's own React hover state update on web. The native
hover handlers and the press and selection behavior are preserved.

In an isolated Chromium development build, the test added 10,000 real files
to a seeded local workspace. It measured from the browser input event to
the frame after an expected DOM or style change. Expand and collapse used
a warmed folder. Refresh verified a newly created file appeared. The
two recorded samples include browser frame scheduling. Refresh can also
include daemon work. The samples come from separate development sessions
and are a diagnostic baseline for subsequent work.

| Action | Input to observed frame, two samples |
| --- | ---: |
| Hover a folder | 8.8 / 29.8 ms |
| Expand a cached folder | 415.7 / 177.3 ms |
| Collapse the folder | 319.5 / 149.1 ms |
| Switch to modified order | 483.0 / 305.8 ms |
| Hide dot files | 196.3 / 215.0 ms |
| Show dot files | 346.5 / 204.5 ms |
| Refresh after creating a file | 819.0 / 478.3 ms |

```sh
cd paseo
PASEO_EXPLORER_LIST_PERF_FILES=10000 npm run test:e2e -w @getpaseo/app -- explorer-list-performance.spec.ts --workers=1
```

## Reusing unchanged listings after Explorer refresh

The Explorer reuses the prior entry array when a refreshed listing has
the same order and metadata. That preserves cached rows and their sort
order. Individual replies keep a distinct listing identity so an older
batch cannot overwrite a newer result. Unchanged batch results can keep
the existing directory map.

In a paired Bun sample over one million generated files, applying an
unchanged name-ordered reply and looking up the first size-sorted row
took 284.66 ms before and 16.60 ms after (17.15×). Both selected the
same file, and the candidate reused the existing row object. The
measurement excludes network and rendering.

The Chromium 10,000-file scenario completed all seven actions and passed
with video capture disabled. This diagnostic run recorded 16.7 ms hover,
72.6 ms expand, 98.1 ms collapse, 209.0 ms sort, 63.6 ms hide, 98.3 ms show,
and 277.1 ms refresh. The previous-implementation worktree timed out while
opening its workspace. These samples do not establish a browser speedup.

```sh
PASEO_BENCH_EXPLORER_REFRESH_BASELINE=/absolute/path/to/baseline.ts \
  bun benchmarks/explorer-refresh-cache.ts 1000000 --unchanged-listing
```

## Restoring a saved folder in a large Explorer listing

A loaded directory whose daemon metadata confirms the local name order can
find a small set of saved folder paths by binary search during restore.
Matches are processed in listing order, and the usual hidden-file and
depth rules still apply. A missing or legacy name key uses the existing scan.

Restoring the last saved folder among one million generated siblings
read 22 entries instead of one million. The paired Bun sample fell from
85.08 ms to 0.50 ms. A 100-million-sibling logical fixture read 28
entries. Both fixtures checked which folder was requested and stubbed
its listing. The measurements cover selection of saved folders from
already loaded rows, including the stubbed request, and exclude disk,
transfer, and rendering.

```sh
PASEO_BENCH_FILE_EXPLORER_BASELINE=/absolute/path/to/baseline.ts \
  bun benchmarks/file-explorer-expansion.ts 1000000 --restore --last-name-ordered
bun benchmarks/file-explorer-expansion.ts 100000000 --restore --last-name-ordered
```

## Deferring browser panel-state serialization

Browser panel updates reuse the existing deferred persistence adapter.
Rapid changes coalesce, and page hide initiates a write of the latest
snapshot. Validation and serialization still occur at flush, and the
persisted format stays the same.

In two alternating samples of eight updates with saved folders for
100,000 workspaces, synchronous work on the input path averaged 500.57 ms
before and 0.057 ms after. The deferred flush averaged 81.00 ms. Each
deferred sample wrote one value instead of eight and read back the same
final state. The harness uses an in-memory backing store, so these are
validation and JSON encoding measurements rather than browser storage I/O.

The updated 10,000-file Chromium Explorer scenario passed. The development
build recorded 15.4 ms for hover, 73.0 ms for cached expand, and 274.9 ms for
refresh in this diagnostic run.

```sh
bun benchmarks/panel-persistence.ts 100000
```

## Caching panel path validation

Run `bun benchmarks/panel-persistence.ts 100000 --compare-validation`. Each run primes storage, queues eight sidebar-width updates, and times the deferred flush against an in-memory storage adapter. Both variants write once and verify the restored state. The mean of two runs fell from 47.41 ms to 3.67 ms (12.9×). The flush still serializes the full panel state as JSON. This benchmark excludes browser storage I/O and first-write validation.

## Reusing panel path JSON

Run `bun benchmarks/panel-persistence.ts 1000000 --compare-serialization`.
Both variants cache write validation, prime storage, queue eight sidebar-width
changes, and write the same JSON fields once. The in-memory adapter checks the
byte length of the full payload to include traversal of the assembled string.
The mean of two runs fell from 42.94 ms to 20.54 ms (2.09×). The benchmark
does not measure browser storage I/O. A changed catalog still needs to be
encoded in full, and every save still writes the full snapshot.

## Chromium panel persistence

`bun benchmarks/panel-browser-storage.ts 50000` writes a 2,688,962-character
snapshot to Chromium localStorage. Across 20 warm flushes per variant, the
mean fell from 15.03 ms to 4.51 ms with cached JSON (3.33×). The localStorage
call itself averaged 3.71 ms before and 4.40 ms after. Both variants restored
the final settings from browser storage.

Without overflow storage, the same fixture at 100,000 workspaces fails its
first write with Chromium's quota error. With
`bun benchmarks/panel-browser-storage.ts 1000000 --overflow`, Chromium saved
and restored all one million workspaces through IndexedDB. The first write
took 1,052.70 ms including validation, encoding, and the IndexedDB transaction.
The fixture uses an isolated origin and does not connect to the Paseo daemon.

A second run confirmed the behavior. Warm flushes averaged 17.46 ms before
and 4.38 ms after, and the one-million-workspace first write took 1,139.90 ms.

## First panel save after browser restore

Run `bun benchmarks/panel-browser-storage.ts 1000000 --hydration`. The
Chromium fixture restores an IndexedDB snapshot with one million workspaces
through a new persistence adapter, changes only the sidebar width, times the
first save through transaction completion, and reads back the updated value.
Both variants use cached JSON and validate the disk snapshot on read.

Across two runs per variant, the first save averaged 2,243.30 ms before and
686.20 ms after (3.27×). Both variants still encode and write the entire
snapshot on the first save. Read timings varied from 1.27 to 2.04 seconds
across the four runs.

## Skipping unchanged workspace panel paths

Run `bun benchmarks/panel-path-update.ts 10000000`. The fixture replays a
fresh array with the same paths for an existing workspace. The previous setter
copied the entire catalog. The new path compares only the saved workspace's
paths and skips the state update and persistence entirely.

Across four samples, the baseline copy averaged 1,361.32 ms at 10 million
workspaces and 129.29 ms at one million. The average equality check was under
one microsecond at both sizes. This measures the update decision and catalog
copy in Bun. Actual path changes still copy the catalog.

## Updating one panel path bucket

Run `bun benchmarks/panel-path-update.ts 10000000 --changed`. A changed path
array for one workspace now replaces its bucket and two small maps. The
remaining workspaces keep their existing bucket references.

Across four samples at ten million workspaces, the mean update fell from
1,737.26 ms for the flat clone to 0.034 ms for the bucketed update (about
51,100×). The benchmark excludes initial bucket construction and snapshot
serialization. The disk format remains flat, so a changed catalog is still
materialized for a save. On web this happens when the deferred write flushes.

## Coalescing saves during an active browser write

Extract the baseline adapter and replay the same burst against both implementations.

```sh
git -C paseo show 2b546b126:packages/app/src/storage/deferred-web-persist-storage.ts > /tmp/paseo-deferred-baseline.ts
bun benchmarks/deferred-panel-burst.ts /tmp/paseo-deferred-baseline.ts 1000000
```

The fixture holds the first commit open and schedules eight updates 60 ms
apart. With a million saved workspaces, the old adapter wrote eight snapshots.
The new adapter writes the first and latest snapshots, and the harness checks
the final width. Mean elapsed JSON encoding time across two runs fell from
272.34 ms to 66.04 ms (4.12×). This models a slow commit using an in-memory
adapter. It excludes browser storage I/O and uses full JSON encoding for both
variants.

## Reusing encoded panel path buckets

```sh
git -C paseo show c603d1b3a:packages/app/src/stores/panel-store/path-catalog.ts > /tmp/paseo-panel-catalog-baseline.ts
bun benchmarks/panel-bucket-encoding.ts /tmp/paseo-panel-catalog-baseline.ts 1000000
```

The fixture primes persistence, edits one workspace four times, and checks
the full serialized payload's byte length and the final round trip. Across
eight warm saves per variant, the flat rebuild averaged 1,735.28 ms. Reusing
encoded buckets averaged 34.52 ms (50.27×). The first save averaged 1,332.40 ms
before and 928.20 ms after in two samples per variant.

This uses an in-memory adapter and excludes browser storage I/O and initial
catalog construction. The existing flat JSON stays readable. Every save
still assembles and transfers the full string, so its cost still depends on
snapshot size.

## Incremental IndexedDB panel commits in Chromium

Run `bun benchmarks/panel-browser-storage.ts 1000000 --parts`. Both variants
write through a real IndexedDB transaction, edit one workspace four times,
and restore the final snapshot through a fresh adapter. The baseline stores
the full snapshot as one value. The new adapter puts only changed fragments
and commits the manifest in the same transaction.

Across eight warm commits per variant, the mean fell from 77.10 ms to
1.125 ms (68.53×). The first save averaged 805.75 ms before and 698.30 ms
after across two samples per variant. The first save and restore still
process the whole catalog. Existing snapshots stay readable on upgrade.
Older builds cannot read the new large-snapshot marker.

## Restoring panel catalogs directly from IndexedDB fragments

Run `bun benchmarks/panel-browser-storage.ts 1000000 --restore-parts`. Both
variants commit the same incremental IndexedDB format and reopen it using a
fresh adapter. The baseline joins the fragments, parses one large snapshot,
validates the flat catalogs, and builds the runtime lookup tables. The new
path validates and imports each fragment without building the full string or
a flat record.

Across two restores per variant, mean Chromium restore time fell from
1,830.00 ms to 716.90 ms (2.55×) with one million saved workspaces. The fixture
checks both the edited workspace and an unrelated workspace. Restore still
reads all fragments and validates every saved path.

A single five-million-workspace run with `--restore-parts-only` restored the
catalog in 5,984.20 ms. The four warm-commit samples in that run
averaged 3.23 ms. The isolated benchmark unit peaked at 1.6 GiB.

At ten million workspaces, the same optimized-only run restored the catalog
in 12,012.80 ms and averaged 3.98 ms across four warm commits. The unit
peaked at 3.1 GiB. The original fixture hit Chromium's flat-object
enumeration limit at this size, so the harness now generates bounded batches
and imports them directly into the bucketed catalog.

## Browser responsiveness during panel restore

The restore now validates and imports entries in slices, yielding through the
browser timer queue between slices. The benchmark records the longest gap
between callbacks from a 16 ms heartbeat during restore.

```sh
baseline=$(mktemp -d)
for source in browser-persistence.ts path-catalog.ts; do
  git -C paseo show "a2c2dd5c8:packages/app/src/stores/panel-store/$source" > "$baseline/$source"
done
bun benchmarks/panel-browser-storage.ts 5000000 --restore-parts-only --baseline-sources "$baseline"
bun benchmarks/panel-browser-storage.ts 5000000 --restore-parts-only
```

In one Chromium run per variant at five million workspaces, the longest
heartbeat gap fell from 19,805.90 ms to 81.10 ms (244×). Full restore times
were 20,047.20 ms and 11,900.40 ms in those runs. Heartbeat gaps measure timer
scheduling during synthetic restore. They are not click-to-paint latency.
The browser still reads every fragment, and parsing an individual fragment
can exceed the slice target.

## Opening saved panel groups on demand

Use the same `--baseline-sources` procedure as the responsiveness benchmark,
with `5935de60a` as the baseline fork commit. Run both variants at five million
workspaces with `--restore-parts-only`. The fixture uses a fresh adapter,
opens one saved workspace, and then edits it and waits for commit.

In one Chromium run per variant, catalog availability improved from
7,914.00 ms to 153.90 ms (51.42×). The first lookup went from 0.10 ms after
eager decoding to 11.40 ms with on-demand decoding. The first edit went
from 2,204.60 ms to 18.90 ms. The benchmark unit peaked at 2.2 GiB before
and 1.3 GiB after.

The browser still fetches all encoded fragments during restore. The first
lookup parses its group and validates the requested workspace's paths. An
edit decodes and validates the rest of that group before rebuilding it.
Snapshots saved by older builds lack routing metadata and retain the eager
upgrade path until the next save.

In a separate optimized-only run at ten million workspaces, the catalog was
available in 242.70 ms. The first lookup took 18.10 ms and the first edit
committed in 27.90 ms. The isolated benchmark peaked at 2.2 GiB.

## Fetching panel path groups on workspace access

Run `bun benchmarks/panel-browser-storage.ts 10000000 --restore-parts-only`.
Startup reads the small IndexedDB manifest and settings. Opening a workspace
fetches its group. An edit writes the changed group and references untouched
groups already in IndexedDB.

At ten million saved workspaces, catalog availability was 2.50–2.60 ms in
two Chromium runs, compared with the previous 242.70 ms run that fetched
every encoded fragment. The first lookup took 26.20–26.40 ms. The first edit
committed in 44.80–53.60 ms. The round-trip run verified the edited workspace
and unrelated workspaces from a fresh adapter. Its isolated benchmark unit
peaked at 1.8 GiB, including initial fixture generation and storage.

The first lookup still decodes one group synchronously. The browser reads
the full set of paths only for snapshots without the hashed group index.

## Reading one saved path entry from its group

Use the `--baseline-sources` procedure from the responsiveness benchmark
with `ae5149913` as the baseline fork commit and run both variants at ten
million workspaces. The fixture measures a first lookup through IndexedDB
and the first edit through transaction commit, then reloads to check the
edit and unrelated workspaces.

In one Chromium run per variant, the lookup fell from 16.60 ms to 1.90 ms
(8.74×) and the edit fell from 32.50 ms to 5.00 ms (6.50×). The app still
reads and writes the encoded group. Existing entries only decode and replace
the selected workspace's JSON array. New entries still build the affected
group.

## Disk-backed Chromium fixture with 100 million panel entries

Run `bun benchmarks/panel-browser-storage-scale.ts 100000000`. The fixture
generates 100 million unique workspace keys in bounded buffers, streams 256
groups to a persistent Chromium context, and commits each group to IndexedDB.
Each entry has one saved path. It reopens the catalog, looks up the last
workspace, edits its paths, and reloads again to verify the edit and two
unrelated entries.

One run recorded 2.10 ms to open the catalog, 6.30 ms for the first lookup,
and 24.00 ms through the first edit commit. The entire isolated run took
2 minutes 9 seconds including fixture generation, storage, and cleanup.
It peaked at 2.9 GiB under a 3,000 MiB memory cap.

## Checking whether an archived workspace left its project empty

Run `bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --empty-project`.
This creates a SQLite registry with one million active workspaces and checks
a project with no active workspace. The old path loaded every active record
to decide whether to include that project in a removal event. The new path
seeks by project in the existing partial index and stops at the first
visible workspace. It ignores archived, background, and deferred records.

The full-registry read and check took 4,188.53 ms in one run. The median of
31 indexed checks was 0.009879 ms. The benchmark excludes fetching the project
descriptor and sending the removal event. A project with many background
or deferred workspaces can still require checking rows within that project.

The indexed-only run at ten million active workspaces reported a 0.006482 ms
median across 31 checks. The benchmark's on-disk fixture was 5.91 GB.

## Checking a project full of background workspaces

Run `bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --background-project`.
The same SQLite project contains one million active background workspaces.
The previous project index finds those rows and then inspects each record's
background flag. The new partial index excludes those rows. The test checks
that changing records to foreground makes the project visible again.

In the first run, the median check fell from 395.84 ms to 0.006823 ms.
Creating the additional index took 455.53 ms, measured separately from
building the previous indexes. In a separate run, changing 10,000 records
from background to foreground took 33.57 ms before and 45.40 ms after
(43.33 ms after reopening). This batch incurs the additional index writes.

At ten million background workspaces, the median fell from 6,701.51 ms to
0.013866 ms across three checks per variant. Reopening the indexed fixture
yielded a 0.010901 ms median. Building the additional index on the 5.91 GB
fixture took 7,840.18 ms once.

## Precomputing workspace observation sort keys

Run `bun benchmarks/workspace-observer-order.ts 1000000`. The server now
parses each candidate's activity timestamps once and sorts compact numeric
keys, preserving input order for ties. The observer also builds its
retention map directly from the input iterator.

Across two runs per variant at one million shuffled candidates, the mean
fell from 10,742.65 ms to 519.64 ms (20.67×). With `--ordered`, the mean
fell from 372.59 ms to 231.80 ms (1.61×). The harness checked identical IDs
in the same order.

A ten-million-candidate run with `--cached-only` took 4,992.18 ms and
checked the entire result against the existing comparator. The isolated
unit peaked at 1.7 GiB, including fixture construction and verification.
These timings cover ordering. Fetching candidates and registering
filesystem observers are outside the measured interval.

## Yielding while ranking workspace observations

Run `bun benchmarks/workspace-observer-order.ts 10000000 --cooperative`.
The harness records gaps in a 10 ms timer while ranking ten million
candidates. The new ranker uses stable radix passes and yields between
batches. A newer reconciliation cancels the previous ranking.

Across two final runs per variant, the synchronous sort peaked at a
7,328.54 ms timer gap. The batched sort peaked at 174.93 ms and its other
run peaked at 39.63 ms. Mean total ranking time fell from 6,772.74 ms to
4,407.01 ms. The isolated unit peaked at 2.5 GiB, including the fixture
and verification. These timings exclude workspace enumeration and
observer registration.

## Yielding during workspace watch reconciliation

Run `bun benchmarks/workspace-observer-reconcile.ts 1000000`. The fixture
registers one million workspace IDs sharing one checkout through injected
watch adapters, verifies all IDs are retained, and checks that the checkout
has one Git subscription.

Across two runs per variant, the longest 10 ms heartbeat gap fell from
2,260.96 ms to 194.96 ms. Mean reconciliation time rose from 2,157.25 ms
to 2,361.75 ms. A five-million-ID run with `--batched-only` finished in
11,220.24 ms, peaked at a 523.34 ms heartbeat gap, and used 2.3 GiB peak
memory. These timings cover daemon bookkeeping with mock watch adapters.
Real filesystem registration and large numbers of distinct checkouts
are outside the measured workload.

## Reading cold workspace observation records in SQLite batches

Run `bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --observation`.
The fixture reads one million active rows from a real SQLite registry. The
old path decodes and validates full workspace records. The new path reads
the observer fields in 8,192-row pages and yields between pages.

Across two runs per variant, mean read time fell from 4,435.04 ms to
1,889.12 ms (2.35×). The worst gap in a 10 ms timer fell from 4,926.97 ms
to 73.87 ms. Both paths returned the full ordered candidate count.
This benchmark excludes ranking and filesystem watch registration. A
concurrent registry change invalidates the paged snapshot and triggers the
existing full-record fallback.

An optimized-only run with ten million active rows read the projected
records in 62,840.29 ms and had a longest timer gap of 946.61 ms. The
isolated unit peaked at 4.5 GiB of memory and 695.8 MiB of swap. Retaining
the full projected list still incurs substantial memory pressure.

A follow-up retained numeric activity timestamps and pin flags in the
projected records and reused project IDs through a bounded cache. At ten
million rows, a single run per revision measured 62,840.29 ms before and
29,418.07 ms after (2.14×). The longest timer gap fell from 946.61 ms
to 201.98 ms (4.69×). Both runs peaked at 4.5 GiB of memory under the
same unit limit. Swap fell from 695.8 MiB to zero. Both runs used
`10000000 --observation --indexed-only`.

## Preparing workspace observer targets

Run `bun benchmarks/workspace-observer-targets.ts 10000000` with and
without `--eager`. Both variants retain 8,571,428 of ten million
in-memory candidates and verify the complete order. The revised path
filters the cold projection in place, yields between batches, and
constructs target descriptors as the reconciliation loop consumes them.

One run per variant measured 921.83 → 655.23 ms to first target availability
(1.41×) and 1,056.68 → 898.63 ms through full iteration (1.18×). The
longest gap in a 10 ms timer during preparation fell from 423.41 to
185.18 ms (2.29×). Unit peak memory fell from 2.1 to 1.9 GiB. Both runs
used a 3,500 MiB memory limit and a 175% CPU quota. SQLite reads and
filesystem watch registration are outside this fixture.

A follow-up tracked varying radix digits while building the sort keys and
skipped passes for invariant digits. Across three runs per version with the
same ten-million-candidate fixture, median preparation fell from 764.67 to
604.89 ms (1.26×) and full iteration from 1,007.76 to 793.12 ms (1.27×).
Peak unit memory was 1.9 GiB for both versions. The fixture's shared priority
and narrow timestamp range leave some digits invariant.

## Ranking workspace switcher backfill

Run `bun benchmarks/workspace-switcher-candidates.ts 1000000`. The fixture
supplies a million in-memory candidates without visit history and compares
the first five entries against the full-sort path. The mean of two
alternating samples per variant fell from 1,151.24 to 383.02 ms (3.01×).
The samples cover indexing and ranking. Live project assembly, rendering,
and browser input latency are outside the measurement.

## Assembling project summaries

Run `bun benchmarks/project-summary.ts 20000`. Both versions use one host
with empty projects and verify every project's display name and root.
Median summary assembly over three runs went from 381.37 to 77.90 ms
(4.90×). A revised-path-only run with one million projects reported a
6.21 s median and peaked at 2.8 GiB in a 3,400 MiB unit without swap.
This measures the project model shared by the workspace switcher and
project hook. Browser rendering and live workspace data are outside
this fixture.

## Reusing the workspace switcher index

Run `bun benchmarks/workspace-switcher-candidates.ts 1000000`. The warm
case verifies five eligible recent visits against one million prepared
candidates. Two alternating samples averaged 287.98 ms when rebuilding
the candidate index and 0.0125 ms when reusing it (about 23,000×). The
ratio describes the selection microbenchmark. It excludes the host
snapshot check and browser rendering. A changed workspace or project
map rebuilds the index. A request that still needs activity backfill can
scan the eligible candidates.

A second warm case fills four slots from activity after anchoring one active
workspace. With the same million-candidate index, the median of five runs
fell from 22.04 ms to 0.0021 ms (about 10,500×). Both variants were warmed
once and verified the same order. The revised path saves the best 32
candidates on the first backfill, then excludes already selected visits
from that prefix. This measures selection after the first backfill.

## Grouping project summary placements by host

Run `bun benchmarks/project-summary.ts 100000 1000` with and without
`--shared`. The fixture verifies all 100,000 placements, including each
display name and root. Across three runs per variant, the median fell
from 5,052.45 to 263.71 ms for distinct projects (19.16×), and from
2,190.66 to 162.06 ms for projects shared across all hosts (13.52×).
The revised distinct path also completed one million placements in a
median 3.66 s. The revised unit peaked at 2.8 GiB with a 3,500 MiB memory
limit. The fixtures use projects without workspaces and exclude rendering.

## Resolving legacy workspace keys

Run `bun benchmarks/workspace-switcher-identity.ts 20000`. All fixture
workspace IDs use alias keys. The mean across two alternating samples
fell from 1,807.05 to 5.57 ms (324.5×), including index construction and
verification of every result. At one million rows, the indexed-only
path finished in a median 820.44 ms over three runs. The unit peaked
at 522.9 MiB. Canonical keys still use direct lookup.

## Opening and cancelling the switcher in Chromium

The production sidebar profile used 100 Git workspaces, eight chats, and
1,000 cached layouts. It opened the hold-mode switcher five times and
checked both the five visible candidates and preservation of the current
route after every Escape cancellation.

| Action | Samples | Renderer task median | Script median |
| --- | ---: | ---: | ---: |
| First switcher open | 1 | 77.67 ms | 35.94 ms |
| Reopen switcher | 4 | 27.38 ms | 9.03 ms |
| Cancel switcher | 5 | 8.57 ms | 2.79 ms |
| Workspace pointer entry | 12 | 4.41 ms | 0.59 ms |
| Chat pointer entry | 12 | 5.49 ms | 2.85 ms |
| Switch chats | 4 | 41.55 ms | 20.18 ms |
| Switch workspaces | 4 | 66.33 ms | 47.00 ms |

This is a single-build baseline. Reopen automation wall time was 361.47 ms
median, which includes the 110 ms hold timer and Playwright polling. Task
duration sums renderer work within the sample window and does not measure
frame presentation. The first attempt exhausted Metro's Node heap while
bundling outbound validation. The successful run used one Metro worker, a
4 GiB Node heap limit, and a 6,500 MiB unit memory cap. The unit peaked at
4.6 GiB.

## Scoping host badge session lookups

Run `bun benchmarks/host-badge-subscription.ts 1000000`. Two full
selections averaged 314.12 ms and read one million generated hosts each.
One scoped selection read five preselected hosts and took 0.0397 ms.
The disabled path consumed zero entries from a separate logical
100-million-host iterable. The fixture isolates session selection after
the scope has been resolved. The mounted hook resolves host scope when
the registry or displayed rows change. No input-to-paint measurement
was taken for this change.

## Resolving host badge profiles by ID

Run `bun benchmarks/host-badge-scope.ts 1000000`. Two alternating
samples per variant selected the same five profiles from a million
in-memory profiles. Mean scope selection went from 4.7445 to 0.0257 ms
(about 185×). The index is rebuilt when the host registry changes.
Measurements exclude registry writes and index construction. The
`100000000 --logical` run verified exactly five index reads using a
generated lookup fixture without allocating the full registry.

## Reducing cold project page allocations

Run `bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --project-page --single-project`.
The revised path compacts the SQLite projection in place while collecting
workspace IDs and reuses repeated creation timestamps. This fixture uses
the same creation timestamp for all one million rows. Each run projected
all rows, hydrated 200 full records, and preserved the same history count.

Process RSS at the end of the request was 484.7 MiB in the baseline and
352.5–427.3 MiB in two revised runs. Unit peak was 1 GiB in all runs. Full
request time was 1,714.72 ms before and 1,344.82–1,941.38 ms after. The
longest callback gap was 297.60 ms before and 278.04–365.65 ms after.
These samples establish an ending RSS reduction in this fixture. Latency
varied with the SQLite read, and the page still scans every candidate.

## Validating project projection identity in SQLite

Run `bun benchmarks/workspace-registry-cold-lookups.ts 1000000 --project-page --single-project --second-page`.
The projected row carries the ID validation result instead of a second
ID string. The check preserves exact type matching. A registry test
covers a corrupt numeric JSON ID next to a matching string row ID.

The second page took 2,011.04 ms in the baseline and 1,573.55–1,663.81 ms
in two revised runs. Its longest callback gap fell from 291.77 ms to
160.05–201.89 ms. First-page latency was mixed at 1,553.61–1,855.83 ms
against 1,801.68 ms before. Each page still projected one million rows
and hydrated 200 records. These are preliminary measurements from one
baseline run and two revised runs.

## Reusing agent directory workspace scopes

Run `bun benchmarks/agent-directory-workspace-scope.ts 1000000`.
An existing set passes through to storage without being copied. Across
two alternating samples, scoped request preparation averaged 18.84 ms
with an equivalent copy and 0.014 ms when reusing the set. A logical
100-million-ID set rejects iteration and passed to the storage stub
untouched. The test measures request preparation with stub storage.
It excludes loading agent records and projecting payloads.

## Reading sparse activity agents

Run `bun benchmarks/agent-catalog.ts 1000 --mostly-archived --sparse-workspace-request=10000000 --sparse-second-match --compare-sparse-storage-order`
with and without `--loaded-sparse-workspaces`. Activity reduction can
consume matching agents in storage order, so this path walks the sparse
agent index. The ordered listing continues to follow the workspace scope.

Across five samples per variant, median cold SQLite lookup fell from
50.45 to 0.272 ms, and loaded catalog lookup from 48.24 to 0.0163 ms.
Both paths verified the same 33 agent IDs. A logical 100-million-ID
scope that throws on iteration returned the same 33 agents in 0.237 ms
cold and 0.0215 ms loaded. The fixture measures agent storage lookup
after receipt of the scope. It excludes workspace listing and browser work.

## Reading sparse workspace prompt times

Add `--sparse-prompt-request` to the sparse activity agent fixture. In
a ten-million-ID scope with two prompt matches, the median of five
cold SQLite lookups fell from 50.22 to 0.0245 ms. The loaded catalog
median fell from 49.42 to 0.0093 ms. All samples verified the same prompt
timestamps. The logical 100-million-ID scope passed without being iterated
in both modes, taking 0.0294 ms cold and 0.0233 ms loaded. These are
storage lookup timings with a prepared scope.

## Bounding provider subagent activity reads

Run `bun benchmarks/provider-subagent-activity.ts 100000 1 --active-parents`.
Two alternating samples per variant returned the same 100,000 child
descriptors in the same order. Peak in-flight store calls fell from
100,000 to 128. Wall time overlapped at 33.07–49.60 ms eager and
19.87–64.74 ms batched. The store is a mock with one child per parent.

The `--inactive-scope` fixture consumed all ten million generated
parent IDs in the baseline and zero in the revised path. At 100 million
logical parents, the revised path made zero visits and zero store
requests. Workspace activity supplies parent IDs lazily, so an empty
running index also avoids building a parent-ID array.

## Seeking one running provider child

Run `bun benchmarks/subagents.ts 1000000 --activity --running=1 --repeats=1000`.
With one million child descriptors for one parent, a singleton activity
lookup binds the child ID directly instead of serializing a one-item JSON
scope. Across nine measured samples per implementation, the median for
1,000 reads fell from 8.67 to 3.59 ms (2.42×), and median process CPU
from 14.28 to 6.54 ms. Both variants checked every returned ID. Bulk
seeding and ingesting provider events are outside the timing.

The revised singleton path also completed the same command with
`100000000` physical SQLite child rows. The median of nine samples was
3.23 ms wall and 6.15 ms process CPU per 1,000 reads. The isolated unit
peaked at 2.3 GiB with zero swap, including seeding. SQLite used
`timeline_scopes_child` with both parent and child IDs bound. The
harness removed the temporary database on completion. The 100-million-row
run measured only the revised implementation.

## Cancelling only running provider children on close

Run `bun benchmarks/subagents.ts 100000 --compare-close`. The fixture
cancels one tracked child and verifies an untracked child keeps its
status. Median cancellation time across five samples fell from 80.96 to
0.0272 ms. This compares the former full-list-and-filter approach with
the production scoped cancellation method and includes the SQLite status
write. With ten million descriptors, the revised path measured 0.0369 ms
median using `--scoped-close-only`. That unit peaked at 2.3 GiB with zero
swap, including seeding. Runtime shutdown outside child cancellation is
outside the measurement.

## Caching provider subagent membership

Run `bun benchmarks/provider-subagent-parent-index.ts 1000000`.
The fixture verifies one selected child in a map containing one million
descriptor keys. Two full scans took 5.73 and 17.08 ms, while two warm
reads took 0.0062 and 0.0054 ms. The first indexed read took 7.07 ms.
A status-only descriptor replacement reused the cached membership with
registry iteration disabled in the fixture. This isolates parent
membership lookup. The first lookup still scans the descriptor map, and
descriptor copying, row projection, and rendering are outside the timing.

## Updating provider descriptors by parent

Run `bun benchmarks/provider-subagent-parent-index.ts 1000000 --update`.
A point update copies the parent directory and the affected child bucket.
Unrelated parent buckets are shared with the previous snapshot. In the
two-parent fixture with one million descriptors, the median of five
alternating samples fell from 17.45 ms to 0.0062 ms. The logical
100-million-descriptor fixture completed in 0.0254 ms while forbidding
iteration of the unrelated bucket. Timings cover the descriptor data
structure and exclude separate timelines, row projection, and rendering.

## Updating provider descriptors across many parents

Run `bun benchmarks/provider-subagent-parent-index.ts 1000000 --many-parents`.
One million parent keys share a fixture child bucket. Updating one child
took 17.85 ms median with a full parent map copy and 0.0089 ms with
a sharded parent index over ten samples per path. The process peaked at
906.5 MiB under systemd unit memory accounting, including
both indexes and setup. The test checks that the previous snapshot and an
unrelated bucket still point to their original values. Each update copies
one shard and the affected child bucket. Rendering and separate timeline
storage are outside the measurement.

## Pruning provider timelines by parent

Run `bun benchmarks/provider-subagent-parent-index.ts 1000000 --many-parents --refresh`.
The fixture compares filtering and copying a flat map of one million child
keys with removing one parent bucket from a sharded index. Median latency
over ten runs per path was 214.74 ms versus 0.0098 ms. Peak memory was 1.3 GiB
under a 1.8 GiB cap with swap disabled, including both indexes and setup.
The fixture shares bucket contents across parents. The measurement covers
timeline index updates and excludes timeline payload processing and rendering.

## Clearing dismissed provider children

Run `bun benchmarks/provider-subagent-parent-index.ts 1000000 --dismissed`.
Each fixture parent has one distinct dismissed child. Clearing one entry
took 15.19 ms median when copying a flat set and 0.279 ms when replacing
the affected parent bucket. The ten samples per path were interleaved in
one process, so both paths share allocator and GC activity. The same
snapshot and unrelated-entry checks apply to both paths. Peak unit
memory was 1.4 GiB including both indexes, under a 1,800 MiB cap
with swap disabled. These timings cover dismissal storage.

## Finding tracked subagent parents on reconnect

Run `bun benchmarks/provider-subagent-reconnect.ts 1000000`. One of the
million tracked parents belongs to the reconnecting host. Finding it
took 7.05 ms median with a flat set scan and 0.0030 ms with a host
lookup over ten alternating samples per path. Peak unit memory was
298 MiB with a 900 MiB cap, including both indexes. The measurement
covers local selection. A store test separately verifies no more than
eight requests in flight per resync and continued recovery after a
request fails.

## Building the Nested Workspaces plugin tree

In the Nested Workspaces checkout, run:

```sh
git show aeb0adc96fe870634e31e407ee59b6d659fc8ebe:client/tree.ts > /tmp/paseo-nested-tree-baseline.ts
bun tests/benchmarks/nest.ts 10000 /tmp/paseo-nested-tree-baseline.ts
bun tests/benchmarks/nest.ts 10000
bun tests/benchmarks/nest.ts 1000000
```

The 10,000-entry fixture took 3,019.45 ms before and 3.67 ms after
(median of five). The new code processed one million entries in
866.33 ms median across three samples and peaked at 569 MiB under
systemd memory accounting with a 1,700 MiB cap and swap disabled.
The harness asserts parent and depth for every child. DOM traversal,
rendering, and project RPCs are outside the timed region.

## Skipping row-only sidebar mutations

In the Nested Workspaces checkout, run `bun tests/benchmarks/sidebar-mutations.ts`.
The fixture models a batch of 100 child mutations inside workspace rows
against 10,000 project directories. Median time across five samples
fell from 1.754 ms for the old refresh decision and tree build to
0.012 ms for the new decision. Mutation targets are mocks. The timed
old path runs the real tree builder. Native DOM selector cost, style
writes, and rendering are outside the measurement.

## Replaying Grok plugin transcripts

In the Grok plugin checkout, run `bun tests/benchmarks/replay.ts <jsonl-file>`.
For a baseline, extract `server/` from commit
`01b9aaebb3e242077bdb252d3ba0a7f29b5cfe43` and pass the absolute path to
its `transcript.ts` as the second argument. The fixture contains one
million compact JSONL records of the form
`{"params":{"update":{"sessionUpdate":"agent_message_chunk","messageId":"0","content":{"text":"fixture"}}}}`
with sequential message IDs. Each run validates that replay emits a
truncation notice and 600 messages. The median of five fresh processes
fell from 335.87 to 138.11 ms. Peak unit memory fell from 456 to 41 MiB
under the same 800 MiB cap with no swap. This includes file reading and
timeline item conversion. The file is still read sequentially.

## Seeking the Grok transcript tail

Use the Grok replay harness above with commit `2961e52` as the streaming
baseline. Five fresh processes per path under a 400 MiB cap measured
130.33 ms versus 2.44 ms median on the million-update file. A second file
held 100 million updates in 11,189,043,200 addressable bytes, made from
100 reflinked copies of the million-update fixture padded with blank
lines to align the extents. The same seek path took 2.62 ms median and
peaked at 31 MiB under systemd accounting with swap disabled.
The reader stops when it finds the 601st matching record. Sparse
matching updates can require reading further back.

## Listing Grok plugin sessions

Run `bun tests/benchmarks/session-list.ts <fixture-home> [baseline-module]`
in the Grok plugin checkout. The fixture has 10,000 summary files spread
across 100 directory groups, all matching the search term, with timestamps
spaced one second apart. The harness validates the first and last of the
100 returned entries. Median of five runs fell from 81.27 to 23.74 ms,
and peak unit memory fell from 36 to 25 MiB under a 500 MiB cap with swap
disabled. The new path batches 16 file reads and retains at most 100
matches for a 100-result query. It still reads all candidate summaries.

## Reading a Grok file window

Run `bun tests/benchmarks/read-file.ts <jsonl-file> [baseline-module]`
in the Grok plugin checkout with the transcript fixtures above.
Use the `server/files.ts` module from Grok commit `1dcc73f` for the
baseline. Each run verifies the four returned records. Five fresh
processes per path under a 600 MiB cap measured a 48.79 ms baseline
and 4.06 ms after on the million-line file. The 100-million-line
file took 4.05 ms and peaked at 25 MiB with swap disabled.
This measures an early line window. Late windows still scan the
prefix, and an unlimited line range still retains the returned text.

## Scanning a Grok file prefix as bytes

Run the Grok file-window benchmark with `999990` as its third argument
and pass an empty string as the second argument for the current build.
Use commit `c8a9045` as the baseline. Five fresh processes per path
measured 26.12 ms median with a decoded prefix, 22.39 ms with byte
scanning at the default stream size, and 18.90 ms at 256 KiB per chunk.
The final path decodes the output once and still scans line separators
before the requested line. Peak memory was 31 MiB under a 300 MiB cap.

## Aggregating Cleanup workspace activity

In the Cleanup plugin checkout, run
`bun tests/benchmarks/stale-workspaces.ts 25000 [baseline-module]`.
The baseline module is `client/stale-rules.ts` at tag `v0.1.0`.
With 25,000 agents sharing one workspace and directory, median of
five runs fell from 4.28 ms to 1.07 ms. At one million agents the
new implementation took 26.39 ms and peaked at 142 MiB including
fixture data, under a 400 MiB cap with swap disabled. The benchmark
exercises classification only and never archives anything.

## Seeking a Cleanup child transcript outcome

In the Cleanup checkout run `bun tests/benchmarks/transcript-status.ts
<fixture> [baseline-module]`. The baseline is `server/stuck.ts` at
`v0.1.1` with its `transcriptStatus` function exported. The fixtures
append an assistant completion and 71 progress rows of 4 KiB to the
million- and 100-million-record transcript files. This puts the outcome
past the old 256 KiB window. Median of five status reads fell from
674.55 ms to 1.67 ms on the million-record file. The 100-million-record
file took 1.03 ms median and peaked at 14.5 MiB. The old path peaked at
the 520 MiB unit limit with swap disabled. The scan is read-only and can
still read the whole transcript when it contains no decisive entry.

## Probing only Cleanup candidate paths

Run `bun tests/benchmarks/probe-paths.ts 100000` in the Cleanup checkout.
Add `--before` to model the previous probe-all call path. The benchmark
uses real filesystem probes and the shared classifier without RPC
transport. In five samples with one stale workspace, filesystem probes
fell from 100,000 to one and median time fell from 89.51 ms to 3.59 ms.
With one million workspaces the classifier still issued one probe and
took 20.31 ms median under a 400 MiB limit. Risk checks still run after
the directory probe and before a workspace is offered for archiving.

## Matching Cleanup parent outcomes in one pass

Run `bun tests/benchmarks/parent-outcomes.ts <path> [baseline-module]`
in the Cleanup checkout. The baseline is `server/stuck.ts` at
`v0.1.3` with `withoutParentOutcome` exported. The fixture appends
1,000 candidate ID declarations and 500 outcome tags to the transcript
files above. It asserts the exact 500 children with no parent outcome.
Median of three runs fell from 9,289.09 to 28.60 ms on the million-record
file. Systemd unit peak memory fell from 334 to 50 MiB under a 400 MiB
cap. The optimized 100-million-record scan took 6.32 seconds median.
The indexed scan still reads the whole file if any outcome is absent.
Nonstandard IDs retain the previous literal matching path.

## Scanning Cleanup parent transcripts as bytes

Re-run the parent-outcome harness above with v0.1.4 as the string
baseline. Three runs per path under a 400 MiB cap gave medians of
132.50 versus 40.92 ms at one million records and 7.89 versus 3.55 s
at 100 million. Both versions validate the exact 500 unresolved IDs.
These absolute times are from a fresh benchmark run. Only ASCII
Claude-style candidate IDs take the byte path. A scan with unresolved
outcomes still reads to EOF.

## Reusing unchanged Cleanup parent results

Run the parent-outcome harness above on the 100-million-record fixture
with and without `--cached`. The cached run takes one untimed initial
scan. Across three timed samples, median elapsed time fell from
3,491.30 ms to 0.0775 ms with the same 1,000 candidates and 500 verified
results. Warm listing calls stat the file and check the candidate IDs.
Changed files, changed candidate lists, and purge calls still scan.

## Expanding large plain alias prompts

Run `bun tests/benchmarks/expand.ts 1000000 [baseline-module]` in the
Alias checkout. The baseline is `shared/alias.ts` at v0.1.2. Each
sample checks 1,000 expansions of the same plain one-million-character
template. Median of five samples fell from 85.13 to 14.54 ms under a
200 MiB cap. Plain text skips command parsing, and each settings
snapshot retains the placeholder check for its last large template.
The benchmark excludes sending text to the agent and list rendering.

## Building bounded Alias previews

Run `bun tests/benchmarks/preview.ts 1000000` in the Alias checkout,
adding `--before` to run the previous normalization and truncation logic.
Median of five batches of 25 previews fell from 50.91 to 0.0262 ms.
At 100 million characters the new path took 0.0138 ms median on the
same fixture shape, under a 350 MiB cap. Both sizes reuse one template
of repeated words. Long whitespace runs still need to be traversed
before finding the next visible character.

## Isolating Alias editor keystrokes

Run `bun tests/benchmarks/edit-list.ts 100000` in the Alias checkout.
Add `--before` for the old list-level rerender workload. Across five
batches of 20 edits, the model took 768.77 ms median with key sorting
and row preview normalization and 0.0076 ms with editor-only validation.
This is a JavaScript workload model. React reconciliation, input dispatch,
layout, paint, and saving settings are outside the timed region.

## Mounting a virtualized Alias list

Run `bun benchmarks/alias-flat-list-browser.ts`. The Chromium fixture
uses the React Native Web renderer that backs Paseo's web list. With
10,000 rows, a ScrollView mounted all 10,000 before the first animation
frame with rows. The FlatList mounted 12 and median time over three
runs fell from 136.20 to 9.70 ms. At 100,000 rows it still mounted 12,
with a 9.30 ms median. The 600 px fixture uses simple rows and omits
plugin settings fetch, sorting, full screen layout, and interaction.

## Resolving Daybreak composer identity

The existing-agent composer now supplies its ID directly to plugins.
Daybreak v0.1.1 uses it to avoid the agent inventory subscription and
metadata writes used to discover which chat owns a control. Older apps
defer the fallback subscription until an existing Codex composer has no
known ID. This is a request-count difference from the implementation.
Startup and composer interaction latency were not benchmarked.

## Scanning Daybreak compatibility errors

Run `bun tests/unsupported-benchmark.js 6000` in the Daybreak checkout,
adding `--before` for the previous regex. Repeating the Daybreak marker
without an unsupported outcome on a single line forces the old pattern
to retry from each marker. Median of five scans fell from 162.12 ms to
0.0293 ms. Ten million markers took 47.62 ms median under a 350 MiB cap.
The fixture isolates the parser. It does not time a provider turn or a
reload.

## Skipping settled Daybreak toggle reconciliation

Run `bun tests/toggle-benchmark.js [baseline-module]` in the Daybreak
checkout. The baseline is `index.server.ts` at v0.1.2. The harness
calls the real registered handler with fake daemon methods and checks
their exact counts. Across five batches of 10,000 identical settled
toggles, median time fell from 5.35 to 1.48 ms. Refreshes fell from
20,000 to 10,000, and metadata writes fell from 20,000 to zero.
Pending or changed settings still take the reconciliation path.

## Marking only changed Win2K chrome

Run `bun benchmarks/win2k-chrome-mutations.ts <theme-checkout> v0.2.0`.
The harness runs both plugin implementations in Chromium and verifies
that each of 20 inserted buttons receives the push-button attribute.
Elapsed time includes insertion, mutation delivery, and the scheduled
marker callback. At 100,000 buttons the median fell from 8.00 to
0.90 ms. With 250,000 buttons it was 5.80 ms. Initial theme activation
still performs a full scan. A one-million-button fixture hit the
2,200 MiB unit cap during setup, so the harness uses 250,000 for the
larger case. Pointer-to-paint timing is outside this benchmark.

## Batching Win2K button style reads

Run `bun benchmarks/win2k-chrome-mutations.ts <theme-checkout> v0.2.1 100`.
The fixture uses the real palette variables and compares initial marking
of 100,000 buttons with the subsequent insertion of batches of 100.
Initial marking took 1,038.2 ms before and 410.0 ms after. The median
subsequent batch took 2.0 and 2.1 ms respectively. At 250,000 buttons the
new initial pass took 987.6 ms under a 2,000 MiB memory cap. Initial
marking still visits each rendered button.

## Walking Win2K dialogs lazily

Run `bun benchmarks/win2k-chrome-mutations.ts <theme-checkout> v0.2.2`.
The dialog has an opaque first child followed by 100,000 descendants.
With layout already calculated, the Chromium marking callback took
2.60 ms before and 1.70 ms after in the 100,000-button fixture. The
cold-layout comparison showed no speedup. A larger combined DOM hit
the browser's memory cap, so dialog fixture size is capped at 100,000
trailing descendants.

## Reusing nested project placements on folds

Run `bun tests/benchmarks/sidebar-fold.ts 100000` in Nested Workspaces.
Five alternating samples per path measured 69.31 ms rebuilding the
tree and computing hidden rows versus 7.84 ms using cached placements.
The fixture verifies every hidden descendant. Workspace-only mutations
reuse the tree. Project row changes and directory refreshes still rebuild
it. The timings exclude DOM observation, style updates, and rendering.

## Limiting folds to affected descendants

Run `bun tests/benchmarks/sidebar-fold-range.ts 1000000` in Nested
Workspaces. The fixture measures JavaScript traversal and uses the
production subtree boundaries. One fold with two descendants took
8.61 ms scanning all entries and 0.0025 ms visiting just the affected
range, median of five runs per path. Boundary construction, browser DOM
updates and painting are outside the measurements.

## Ignoring unchanged sidebar folds

Run `bun tests/benchmarks/sidebar-stable-fold.ts 100000000` in Nested
Workspaces. Five samples per path measured 94.74 ms scanning
99,999,999 modeled descendants versus 0.0332 ms checking one changed
group and finding no expanded-state transition. The fixture uses a
typed array for visibility and the real transition detector. This is
not a browser DOM workload. Actual fold transitions still visit
affected descendants.

## Verifying sidebar folds in Chromium

Run `bun benchmarks/nested-sidebar-fold-browser.ts <plugin-checkout> v0.3.1`
to compare the old and current plugin source in Chromium. The harness
runs the real plugin and native MutationObserver on 10,000 project
sections with one nested project. Twenty alternating folds verify
visibility, and a separately delivered project insertion verifies a
topology refresh while a fold is queued. Cleanup verifies style reset.

The fold callback fell from 13.6 to 0.1 ms median. Including a forced
browser layout raised the medians to 16.8 and 2.5 ms. The optimized
100,000-project fixture measured 0.2 ms in the callback and 82.8 ms
including layout. The run was capped at 1,600 MiB with no swap. It
uses simulated row insertions and removals, with a controlled frame
callback, and does not time input dispatch or paint.

## Folding a scrollable flex sidebar

The Chromium sidebar benchmark now uses a bounded scrolling flex column,
so project order participates in layout. It also focuses an offscreen
project button to check keyboard focus. With v0.3.1 versus v0.3.4, median
fold plus forced layout fell from 56.1 to 6.0 ms at 10,000 projects and
701.4 to 175.5 ms at 100,000 projects. The callback alone at 100,000 was
481.0 versus 0.3 ms. This was one paired run with 20 folds per fixture.

An experimental `content-visibility: auto` rule on project groups
improved one 100,000-project run and regressed a subsequent run against
the same v0.3.4 baseline. It was removed. The browser still lays out
all sibling positions in the shipping layout.

## Preparing an unchanged installed plugin catalog

Run `bun benchmarks/installed-plugin-catalog.ts`. This Bun microbenchmark repeats
the empty-query, no-updates preparation 1,000 times over 100,000 synthetic
plugins, or 100 million entries across the 1,000 runs. The baseline
filters the catalog and constructs an ID map each time. The updated path reuses
the plugin array and skips the map. This measures data preparation only.

| Before | After | Speedup |
| --- | --- | --- |
| 8,579.937 ms | 0.100 ms | ~85,800× |

Peak memory for both paths in one process was 95.4 MB with no swap.

## Reusing the featured plugin directory index

Run `bun benchmarks/plugin-directory-featured.ts`. The Bun microbenchmark
resolves the same featured IDs 1,000 times against a 100,000-entry catalog.
The baseline rebuilds the entire ID map on each lookup, visiting 100 million
entries. The updated path indexes the catalog once and reuses the map. The
timed runs begin after the initial lookup. The fixture checks that unknown IDs
are omitted and results retain the registry's featured order.

| Before | After | Speedup |
| --- | --- | --- |
| 8,465.663 ms | 0.317 ms | ~26,700× |

The process peaked at 267.4 MB with no swap. These are data lookup timings.

## Reusing ranked plugin search text

Run `bun benchmarks/plugin-directory-search.ts`. It alternates two broad
queries across 100,000 synthetic listings for 1,000 runs. Both paths return
the same listings in the same order. The baseline normalizes the listing
text and sorts results on every search. The updated path reuses the browse
ranking and the normalized text for the current language. The timing excludes
initial rank and search text preparation.

| Before | After | Speedup |
| --- | --- | --- |
| 20,253.181 ms | 1,315.867 ms | 15.39× |

The benchmark process peaked at 206.6 MB with no swap. Reusing rank order
alone took 48,584.252 ms in an earlier run because it rebuilt normalized
text while traversing the sorted list.

Run `bun benchmarks/plugin-directory-search.ts cold` to measure the first
search after Browse has ranked the catalog. For each query, the harness
creates a fresh catalog reference and reports the median of 11 comparisons.
The current cache pays to normalize all listings on the first search.

| First query | Before caching | Current cache |
| --- | --- | --- |
| `workflow` | 25.672 ms | 48.287 ms |
| `workflow 0` | 22.804 ms | 56.569 ms |
| `plugin-99999` | 19.835 ms | 54.795 ms |

An experiment normalized text in the original catalog order before gathering
the ranked strings. Its first searches took 27.605–35.739 ms in a second
run, but the 1,000 warm searches took 5,468.120 ms instead of 1,315.867 ms
with rank-order normalization. The distribution retains rank-order
normalization.

### Scheduling plugin search preparation outside input

Preparation now runs in short slices while Browse is mounted. Before it
finishes, a query filters the original catalog and ranks the matches.
With 100,000 synthetic listings, the initial selective query took
12.102 ms on the baseline and 12.427 ms before the new cache was ready.
After preparation, 1,000 broad searches fell from 19,809.671 ms to
1,369.179 ms (14.47×). The benchmark verifies result order and excludes
browser rendering and the scheduled preparation time.

## Plugin gallery category indexing and installed search

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/plugin-gallery-installed-and-category.ts`.
It compares pre-index linear scans against `WeakMap`-cached category buckets,
category label maps, prepared installed-plugin search text, and `installedPluginsById`
reuse at 10,000 (200 repeats) and 100,000 (50 repeats) synthetic listings/plugins,
asserting exact output equivalence (`assert.deepEqual`).

| Workload | Size | Before | After | Speedup |
| --- | ---: | ---: | ---: | ---: |
| Category filter (warm) | 10,000 | 74.845 ms | 0.580 ms | 129.0× |
| Category + query (warm) | 10,000 | 200.776 ms | 20.599 ms | 9.7× |
| `categoryLabel` (200,000×) | 10,000 | 59.446 ms | 11.274 ms | 5.3× |
| Installed search (warm) | 10,000 | 877.465 ms | 220.715 ms | 4.0× |
| `installedPluginsById` toggle (100×) | 10,000 | 126.194 ms | 0.134 ms | 939.4× |
| Category filter (warm) | 100,000 | 966.720 ms | 0.130 ms | 7,410.1× |
| Category + query (warm) | 100,000 | 1,320.738 ms | 65.586 ms | 20.1× |
| `categoryLabel` (200,000×) | 100,000 | 40.327 ms | 7.321 ms | 5.5× |
| Installed search (warm) | 100,000 | 2,205.764 ms | 564.053 ms | 3.9× |
| `installedPluginsById` toggle (20×) | 100,000 | 686.712 ms | 0.010 ms | 69,385.9× |

## Indexed keybinding dispatch, conflicts, and display keys

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/keybinding-registry-dispatch.ts`.
It compares linear registry scans against lazy `(platform, modMask)` dispatch
buckets, `(platform, modMask, code)` + scope-partitioned conflict indexes, and
per-action display-key caching across 2,000–5,000 bindings, asserting exact
behavioral equivalence on every operation.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `dispatchKeyDown` (2,000 bindings, 50,000 events) | 3,400.056 ms | 65.898 ms | 51.6× |
| `getConflicts` (2,000 bindings, 46 conflicts) | 352.761 ms | 11.505 ms | 30.7× |
| `findConflictsForBinding` (5,000 bindings, 1,000 queries) | 770.762 ms | 83.327 ms | 9.2× |
| `checkCapture` (5,000 bindings, 1,000 queries) | 600.173 ms | 11.181 ms | 53.7× |
| `getDisplayKeys` (5,000 bindings, 100,000 lookups) | 3,630.307 ms | 31.528 ms | 115.1× |

## Sequence-ordered versioned collection sync

Run `bun benchmarks/versioned-collection-sync.ts`. It compares the previous
map-plus-sort `VersionedCollection` against intrusive sequence-ordered doubly
linked lists, lazy fingerprinting, unchanged-reference fast paths, and
mark-based `replaceAll` at 100,000 and 1,000,000 items plus 100,000 mixed
operations, asserting exact order-sensitive output equivalence.

| Workload | Size | Before | After | Speedup |
| --- | ---: | ---: | ---: | ---: |
| `seed replaceAll` | 100,000 | 487.21 ms | 138.76 ms | 3.5× |
| `replaceAll` (unchanged refs) | 100,000 | 392.37 ms | 68.43 ms | 5.7× |
| `readAfter` (>8,192 behind) | 100,000 | 6.40 ms | 0.10 ms | 61.8× |
| `readSnapshot` (per call) | 100,000 | 36.44 ms | 3.88 ms | 9.4× |
| `seed replaceAll` | 1,000,000 | 7,619.64 ms | 2,330.97 ms | 3.3× |
| `replaceAll` (unchanged refs) | 1,000,000 | 4,468.39 ms | 754.87 ms | 5.9× |
| `readAfter` (>8,192 behind) | 1,000,000 | 66.80 ms | 2.75 ms | 24.3× |
| `readSnapshot` (per call) | 1,000,000 | 386.61 ms | 161.08 ms | 2.4× |
| High-op mixed throughput | 100,000 ops | 2,388.16 ms | 874.57 ms | 2.7× |

## Cached draft store persistence and attachment GC

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/draft-store-persistence.ts`.
It compares full-store Zod `safeParse` + `JSON.stringify`, full draft scans,
object-copy pruning, and full session-stream walks against `WeakSet`/`WeakMap`-cached
structural validation, incremental JSON serialization, zero-copy no-op pruning,
and 3-level cached session image scanning at 10,000 and 100,000 drafts plus
100,100 stream items, asserting exact byte-for-byte JSON and Set equivalence.

| Workload | Size | Before | After | Speedup |
| --- | ---: | ---: | ---: | ---: |
| Persist flush after single edit | 10,000 drafts | 35.208 ms | 7.466 ms | 4.7× |
| Collect referenced attachments (after edit / warm) | 10,000 drafts | 7.816 ms | 1.469 ms / 0.0768 ms | 5.3× / 101.8× |
| Prune finalized no-op (cold / warm) | 10,000 drafts | 4.003 ms | 1.084 ms / 0.0008 ms | 3.7× / 4,759.4× |
| Persist flush after single edit | 100,000 drafts | 668.398 ms | 135.538 ms | 4.9× |
| Collect referenced attachments (after edit / warm) | 100,000 drafts | 147.500 ms | 20.598 ms / 0.3747 ms | 7.2× / 393.7× |
| Prune finalized no-op (cold / warm) | 100,000 drafts | 36.355 ms | 29.455 ms / 0.0003 ms | 1.2× / 112,555.7× |
| Attachment GC stream scan (single-agent update / warm) | 100,100 items | 1.738 ms | 0.120 ms / 0.0669 ms | 14.5× / 26.0× |

## Linear terminal local link parsing

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/terminal-local-link-parsing.ts`.
It compares the baseline `detectTerminalLocalLinks()` (per-suffix `substring(0, index)`
prefix scans + O(N²) `insertNonConflicting` + unconditional regex passes) against
fast cue guards, single-pass forward delimiter scanning, and O(N + M) monotonic
interval merging across 28 edge cases, long compiler/mixed lines (1,000–10,000
matches), and 100,000–1,000,000 plain lines, asserting exact `assert.deepEqual`
output equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Compiler line (1,000 matches, 14,790 chars) | 593.91 ms | 14.02 ms | 42.4× |
| Compiler line (5,000 matches, 78,430 chars) | 12,870.22 ms | 29.12 ms | 442.0× |
| Mixed paths line (1,000 matches, 14,523 chars) | 245.80 ms | 13.61 ms | 18.1× |
| Mixed paths line (10,000 matches, 155,252 chars) | 12,922.58 ms | 59.16 ms | 218.4× |
| Plain lines (100,000 lines) | 5,941.55 ms | 32.58 ms | 182.4× |
| Plain lines (1,000,000 lines) | 59,732.38 ms | 116.38 ms | 513.3× |

## Bounded WebSocket runtime metrics for billion-op streaming

Run `bun benchmarks/ws-runtime-metrics.ts`. It compares unbounded sample arrays
and O(N log N) full-map top-K sorts against Li's Algorithm L `BoundedSampleReservoir`
(4,096-sample `Float64Array` cap with exact quantiles below the cap and exact
running `count`/`min`/`max`/`total`), `TopKMinHeap` O(N log K) selection with
exact insertion-order tie-breaking, and integer binary-frame counting. Exact
equivalence is asserted on 4,096-sample quantiles and top-K tie-breaking.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 1,000,000 ops (total / snapshot) | 1,889.1 ms / 1,667.5 ms | 199.8 ms / 1.859 ms | 9.5× / 896.8× |
| 5,000,000 ops (total / snapshot) | 10,758.8 ms / 9,895.9 ms | 756.2 ms / 1.618 ms | 14.2× / 6,114.9× |
| 100,000,000 ops (optimized only) | — | 4.52 s (22.1 M ops/s) · 0.829 ms snapshot · 81.43 MiB peak RSS | — |
| 1,000,000,000 ops (optimized only) | — | 41.84 s (23.9 M ops/s) · 0.470 ms snapshot · 82.91 MiB peak RSS | — |
| `getTopCounts` top 20 (100,000 keys) | 143.83 ms | 12.24 ms | 11.7× |
| `getTopCounts` top 20 (250,000 keys) | 395.52 ms | 29.73 ms | 13.3× |
| `snapshotAndReset` (100k count keys + 50k latency types) | 165.64 ms | 38.82 ms | 4.3× |

## Linear Chat Find DOM range resolution

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/chat-find-dom-ranges.ts`.
It compares the baseline O(M × P) double `points.find(...)` + per-node `.closest()`
implementation in `ranges.web.ts` against the O(M + P) monotonic advancing pointer
scan and iterative block-stack DOM traversal on dense syntax-highlighted code
blocks (5,000–50,000 text nodes and 5,000–50,000 single-node and multi-node
matches), asserting exact `(startContainer, startOffset, endContainer, endOffset)`
equivalence for every range.

| Scenario | Nodes | Matches | Before | After | Speedup |
| --- | ---: | ---: | ---: | ---: | ---: |
| `5k_nodes_5k_matches` | 5,000 | 5,000 | 743.42 ms | 17.25 ms | 43.1× |
| `20k_nodes_20k_matches` | 20,000 | 20,000 | 7,570.42 ms | 26.37 ms | 287.0× |
| `50k_nodes_50k_matches` | 50,000 | 50,000 | 22,178.09 ms | 58.01 ms | 382.3× |
| `20k_nodes_10k_multinode` | 20,000 | 10,000 | 2,247.93 ms | 17.09 ms | 131.5× |

## Session store overlay projection and server-info equality

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/session-store-overlay-and-server-info.ts`.
It compares full double-Map copies and `JSON.stringify` equality against the
`changedAgentId` fast path, `WeakMap`-cached server base views, copy-on-write
overlay application, and zero-allocation structural equality for
`areServerCapabilitiesEqual` / `areServerInfoFeaturesEqual`, asserting exact
output equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Overlay projection w/ `changedAgentId` (100,000 agents × 40 updates) | 5,194.6 ms | 1,492.2 ms | 3.48× |
| Overlay projection w/ `changedAgentId` (500,000 agents × 10 updates) | 12,557.5 ms | 1,788.1 ms | 7.02× |
| Overlay projection no-op w/o `changedAgentId` (100,000 agents × 30 calls) | 1,302.6 ms | 8.492 ms | 153.39× |
| Overlay projection w/o `changedAgentId` (100,000 agents × 30 updates) | 3,101.7 ms | 1,877.1 ms | 1.65× |
| `isSessionServerInfoUnchanged` equal cloned (100,000 checks) | 2,805.8 ms | 890.5 ms | 3.15× |

## Cached diff document workspace cache and review geometry keys

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/diff-document-cache-keys.ts`.
It compares per-frame `JSON.stringify` + comment sorting against two-level
`WeakMap`-cached `reviewGeometryKey`, `WeakMap`-cached `paletteKey` /
`typographyKey`, and direct structured field comparison in `buildModel`,
asserting exact key and model equivalence across 10,000–100,000 frames and
1,000–10,000 PR review comments.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `reviewGeometryKey` (10k frames, 1k comments, 10 mutations) | 13,614.97 ms (projected) | 12.65 ms | 1,076.4× |
| `reviewGeometryKey` (10k frames, 10k comments, 5 mutations + editor) | 140,213.95 ms (projected) | 61.31 ms | 2,287.1× |
| `workspaceCache.buildModel` hit path (100k frames, 1k comments) | 112,993.46 ms (projected) | 92.82 ms | 1,217.3× |
| `workspaceCache.buildModel` hit path (100k frames, no reviewActions) | 2,082.59 ms | 53.72 ms | 38.8× |

## Bounded protocol related-plugin selection and author count

Run `bun benchmarks/protocol-related-plugins.ts`. It compares O(N log N) full
sorting and per-plugin `.split("/")[0]` allocations against bounded O(N)/O(K)
top-K selection and allocation-free owner prefix checks at 100,000 and
1,000,000 plugin listings, asserting exact output equivalence.

| Workload | Size | Before | After | Speedup |
| --- | ---: | ---: | ---: | ---: |
| `selectRelatedPlugins` (10×, limit=6) | 100,000 | 2,096.69 ms | 78.33 ms | 26.8× |
| `selectRelatedPlugins` + `installsById` (10×, limit=6) | 100,000 | 1,897.27 ms | 113.68 ms | 16.7× |
| `pluginAuthorCount` (20×) | 100,000 | 1,532.26 ms | 60.92 ms | 25.2× |
| `selectRelatedPlugins` (3×, limit=6) | 1,000,000 | 9,555.11 ms | 212.88 ms | 44.9× |
| `selectRelatedPlugins` + `installsById` (3×, limit=6) | 1,000,000 | 9,209.08 ms | 251.37 ms | 36.6× |
| `pluginAuthorCount` (5×) | 1,000,000 | 5,820.23 ms | 151.21 ms | 38.5× |

## Incremental streaming Markdown splitter

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/streaming-markdown-splitter.ts`.
It compares O(N²) full-prefix `completeLines` slicing and `startsWith` checks
against offset-tracked append validation, cached sealed `head` strings with
`head` array identity reuse, and conservative block-boundary settlement across
100 KB and 1 MB Markdown replies streamed in 32-char and 64-char chunks,
asserting exact `{ head, tail }` equivalence on every frame.

| Workload | Frames | Before | After | Speedup |
| --- | ---: | ---: | ---: | ---: |
| 100 KB (32-char chunks, 47 head parts) | 3,147 | 706.40 ms | 3.56 ms | 198.6× |
| 100 KB (64-char chunks, 47 head parts) | 1,574 | 548.14 ms | 1.88 ms | 292.0× |
| 1 MB (64-char chunks, 469 head parts) | 15,636 | 6,323.24 ms | 38.63 ms | 163.7× |

## O(1) client daemon runtime metrics bucket swap and top-K

Run `bun benchmarks/client-daemon-runtime-metrics.ts`. It compares full 6-Map
bucket cloning, `shift()` pruning, and O(N log N) top-K sorts against O(1) Map
reference swaps, O(1) amortized head-pointer pruning, single-bucket fast-path
flushing, and `TopKMinHeap` O(N log K) selection across 100,000–1,000,000 keys
and 10M–100M recorded messages, asserting exact `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `getTopCounts` top 20 (100k / 250k / 1M keys) | 97.69 / 433.78 / 2,121.00 ms | 13.67 / 13.01 / 140.51 ms | 7.1× / 33.3× / 15.1× |
| `getTopHandlerTimings` top 20 (100k / 250k / 1M keys) | 93.81 / 242.58 / 2,219.92 ms | 14.45 / 11.22 / 315.07 ms | 6.5× / 21.6× / 7.0× |
| Full `flush()` (100k / 250k / 1M distinct keys) | 384.87 / 508.93 / 1,289.15 ms | 24.07 / 7.81 / 58.12 ms | 16.0× / 65.2× / 22.2× |
| Bucket pruning churn (2,499 of 2,500 buckets) | 0.56 ms | 0.220 ms | 2.6× |
| High-volume recording (10M ops) | 1.20 s (8.3 M ops/s) | 0.67 s (15.0 M ops/s) | 1.8× |
| High-volume recording (100M ops, optimized) | — | 6.45 s (15.5 M ops/s) · 0.441 ms flush | — |

## Fast-path monotonic timeline history page merges

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/timeline-history-page-merge.ts`.
It compares O(N log N) full-list re-sorting on every prepended timeline history page
against monotonic prepend/interleaved fast paths that preserve exact merged ordering
and reserved-ID semantics across 10,000 and 100,000 tail items with 50 × 200-item pages.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 10k tail + 50 non-overlapping prepend pages (full / merge only) | 200.20 ms / 67.54 ms | 88.79 ms / 12.21 ms | 2.3× / 5.5× |
| 100k tail + 50 non-overlapping prepend pages (full / merge only) | 1,498.27 ms / 369.13 ms | 1,028.69 ms / 126.52 ms | 1.5× / 2.9× |
| 10k tail + 50 overlapping interleaved pages (full / merge only) | 177.54 ms / 77.84 ms | 98.08 ms / 21.54 ms | 1.8× / 3.6× |
| 100k tail + 50 overlapping interleaved pages (full / merge only) | 1,472.53 ms / 583.49 ms | 888.78 ms / 180.42 ms | 1.7× / 3.2× |

## Server timeline projection without redundant sorts

Run `bun benchmarks/server-timeline-projection.ts`. It compares baseline
`.map().filter().sort()` candidate selection and unconditional `sourceRanges`
sorting against single-pass selection (`limit=0`), lazy bounded top-K max-heap
selection (`limit>0`), zero-allocation ordered `endSeq` scanning, and monotonic
`sourceRanges` construction at 100,000 and 1,000,000 entries, asserting exact
`{ entries, endSeq }` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `selectProjectedEntriesAfter` · 100k ordered (`limit=40` / `limit=0`) | 17.28 ms / 40.54 ms | 2.49 ms / 7.76 ms | 6.9× / 5.2× |
| `selectProjectedEntriesAfter` · 100k interleaved (`limit=40` / `limit=0`) | 20.05 ms / 63.77 ms | 3.30 ms / 23.40 ms | 6.1× / 2.7× |
| `selectProjectedEntriesAfter` · 1M ordered (`limit=40` / `limit=0`) | 115.30 ms / 226.34 ms | 22.83 ms / 51.81 ms | 5.1× / 4.4× |
| `selectProjectedEntriesAfter` · 1M interleaved (`limit=40` / `limit=0`) | 234.56 ms / 760.36 ms | 25.80 ms / 317.06 ms | 9.1× / 2.4× |
| `TimelineProjection` `sourceRanges` build · 100k / 1M ordered | 10.45 ms / 209.09 ms | 3.19 ms / 46.35 ms | 3.3× / 4.5× |

## Indexed server plugin hook dispatch and worktree managers

Run `bun benchmarks/server-plugin-hook-dispatch.ts`. It compares per-dispatch
full-plugin scans and `localeCompare` sorting against pre-sorted copy-on-write
`hooksByName` and `worktreeManagers` indexes across 1,000–10,000 plugins and up
to 1,000,000 hook/worktree calls, asserting exact call counts, `localeCompare`
invocation order, and return-value equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `emit` (0 subs) · 1,000p / 100k calls | 2,273.60 ms | 13.70 ms | 166.0× |
| `emit` (2 subs) · 1,000p / 20k calls | 711.47 ms | 326.00 ms | 2.2× |
| `emit` (0 subs) · 10,000p / 10k calls | 4,327.80 ms | 1.49 ms | 2,906.4× |
| `emit` (0 subs) · 1,000p / 1M calls | 29,853.69 ms | 116.29 ms | 256.7× |
| `hasWorktreeManager` (0 / 2 mgrs) · 1,000p / 100k calls | 2,567.21 ms / 3,377.45 ms | 16.03 ms / 7.37 ms | 160.1× / 458.3× |
| `hasWorktreeManager` (0 mgrs) · 10,000p / 10k calls | 3,814.86 ms | 0.34 ms | 11,204.1× |
| `hasWorktreeManager` (0 mgrs) · 1,000p / 1M calls | 16,284.93 ms | 2.78 ms | 5,848.2× |
| `wait` / `before` / `createWorktree` (0 subs) · 1,000p / 500 calls | 294.78 / 285.82 / 27.30 ms | 1.07 / 3.09 / 1.29 ms | 276.0× / 92.6× / 21.2× |
| `wait` / `before` / `createWorktree` (2 subs) · 1,000p / 500 calls | 270.15 / 314.17 / 22.16 ms | 6.40 / 17.36 / 18.13 ms | 42.2× / 18.1× / 1.2× |
| `wait` / `before` / `createWorktree` (0 subs) · 10,000p / 100 calls | 680.02 / 716.40 / 49.91 ms | 0.20 / 0.21 / 0.12 ms | 3,452.0× / 3,481.4× / 430.6× |
| `wait` / `before` / `createWorktree` (2 subs) · 10,000p / 100 calls | 689.57 / 742.78 / 57.12 ms | 0.97 / 2.80 / 1.19 ms | 709.2× / 265.0× / 48.1× |

## Single-pass and bounded top-K server agent list selection

Run `bun benchmarks/server-agent-list-selection.ts`. It compares pre-filter
`toAgentListItemPayload` mapping, chained `.filter()` passes, and full
O(N log N) sorting with repeated `Date.parse` against single-pass snapshot
filtering, pre-normalized `cwd` matching, deduplicated timestamp parsing, and
bounded top-K max-heap selection with pre-parse priority pruning across 100,000
and 1,000,000 agents, asserting exact `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100k mixed, unfiltered, `limit=50` | 1,305.66 ms | 4.62 ms | 282.8× |
| 100k mixed, `cwd`+`status`+`sinceHours`, `limit=50` | 598.83 ms | 21.80 ms | 27.5× |
| 100k uniform idle (worst-case ties/dates), `limit=50` | 5,240.11 ms | 108.92 ms | 48.1× |
| 1M mixed, unfiltered, `limit=50` | 15,718.01 ms | 35.69 ms | 440.4× |
| 1M mixed, `cwd`+`status`+`sinceHours`, `limit=50` | 7,270.67 ms | 119.62 ms | 60.8× |
| 1M uniform idle, `cwd` filter, `limit=50` | 19,539.66 ms | 655.32 ms | 29.8× |

## Fast-path Git diff quotePath and memoized attribute fingerprinting

Run `bun benchmarks/server-diff-inputs.ts`. It compares per-path `Buffer.from`
octal escaping and repeated `JSON.stringify([key, field])` + key sorting in
`readInterpretation` / `computeInputIdentity` against a printable-ASCII
`quotePath` fast path, precomputed 256-entry escape table, sorted-key tracking,
memoized attribute serialization, and 32 KB chunked SHA-256 hashing across
100,000–1,000,000 paths and 100,000–250,000 attributes, asserting exact string
and SHA-256 digest equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `quotePath` plain ASCII (100,000 paths) | 221.11 ms | 21.62 ms | 10.23× |
| `quotePath` plain ASCII (1,000,000 paths) | 2,176.52 ms | 427.16 ms | 5.10× |
| `quotePath` special/UTF-8 (100,000 paths) | 635.12 ms | 170.19 ms | 3.73× |
| Attribute fingerprinting · 100k attrs (20k files, sorted / unsorted) | 315.68 ms / 212.22 ms | 87.19 ms / 167.37 ms | 3.62× / 1.27× |
| Attribute fingerprinting · 250k attrs (50k files, sorted) | 788.96 ms | 221.21 ms | 3.57× |
| Interpretation + `identityFor` · 20k files / 100k attrs | 337.11 ms | 170.00 ms | 1.98× |

## Indexed client legacy subscription dispatch

Run `bun benchmarks/client-legacy-dispatch.ts`. It compares O(S × A) full
interest scans and `[...interests.values()].some(...)` spreads against targeted
type/key routing indexes (`subscriptionId`, `terminalId`, `cwd`, `agentId`,
`event`) with zero-allocation two-pointer order-preserving delivery and a
module-level `LEGACY_EVENTS` `Set`, asserting exact `assert.deepEqual`
equivalence across 1,000–10,000 interests and up to 1,000,000 messages.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `owns()` · 1,000 interests × 100,000 msgs | 5,000.12 ms | 6.64 ms | 752.51× |
| `receive()` · 1,000 interests × 100,000 msgs | 3,661.28 ms | 21.06 ms | 173.83× |
| `owns()` · 10,000 interests × 10,000 msgs | 5,406.35 ms | 1.04 ms | 5,189.99× |
| `receive()` · 10,000 interests × 10,000 msgs | 3,908.84 ms | 3.52 ms | 1,111.81× |
| `owns()` · 10,000 interests × 1,000,000 msgs | 540,635 ms (extrapolated) | 91.79 ms | 5,889.89× |
| `receive()` · 10,000 interests × 1,000,000 msgs | 390,884 ms (extrapolated) | 306.83 ms | 1,273.96× |
| `release()` · 2,000 terminal releases / 10,000 interests | 695.79 ms | 1.16 ms | 600.75× |

## Incremental client legacy workspace projections

Run `bun benchmarks/client-legacy-workspaces.ts`. It compares double
full-catalog `this.workspaces()` rebuilds + `JSON.stringify` diffing on every
`agent_update` and full-catalog scans in `read()` against an incremental
`agentsByWorkspace` index, cached per-workspace winners, direct field equality,
and O(|pageIds|) paginated reads across 10,000 and 100,000 agents, asserting
exact `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `update()` · 10k agents / 1k workspaces / 1,000 updates | 6,277.40 ms | 0.88 ms | 7,135.98× |
| `update()` · 100k agents / 10k workspaces / 50 updates | 4,580.57 ms | 0.19 ms | 23,904.93× |
| `update()` · 100k agents / 10k workspaces / 10,000 updates (optimized) | ~916,113 ms (projected) | 21.32 ms | — |
| `read(page, false)` · 10k agents / 1k workspaces / 100 reads (50 entries) | 146.73 ms | 4.86 ms | 30.19× |
| `read(page, false)` · 100k agents / 10k workspaces / 20 reads (50 entries) | 435.74 ms | 1.11 ms | 392.75× |

## Linear Markdown source edit application

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/markdown-source-render.ts`.
It compares O(E × L) descending string slicing in `prepareMarkdownSource().render()`
against single-pass `applyMarkdownEdits()` assembly (skipping sort when already
ascending/non-overlapping and falling back on overlapping/tied edits) plus a
monotonic `mathCursor`, asserting exact byte-for-byte output equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 200 KB document (2,550 edits) | 128.40 ms | 1.65 ms | 77.6× |
| 500 KB document (6,342 edits) | 911.22 ms | 3.00 ms | 304.0× |
| 1 MB document (12,528 edits) | 12,434.66 ms | 10.14 ms | 1,226.1× |
| `applyMarkdownEdits` direct · 1 MB, 10,000 sorted edits | 2,101.94 ms | 1.04 ms | 2,025.2× |
| `applyMarkdownEdits` direct · 1 MB, 10,000 unsorted edits | 1,597.73 ms | 3.19 ms | 500.2× |

## Single-pass cached provider model search

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/provider-model-search.ts`.
It compares per-item `scoreTextFields` + `.map().filter().sort().map()` against
single-pass char-code scoring, `WeakMap`-cached lowercased fields, and
incremental prefix narrowing across 10,000 and 100,000 models, asserting
`assert.deepEqual` equivalence on every query.

| Workload | Size | Before | After | Speedup |
| --- | ---: | ---: | ---: | ---: |
| Cold single query (`"claude 3.5 sonnet"`) | 10,000 | 28.49 ms | 8.88 ms | 3.21× |
| Incremental typing (10 queries × 5) | 10,000 | 823.30 ms | 134.26 ms | 6.13× |
| Repeated mixed (8 queries × 5) | 10,000 | 814.34 ms | 279.89 ms | 2.91× |
| Cold single query (`"claude 3.5 sonnet"`) | 100,000 | 408.95 ms | 261.08 ms | 1.57× |
| Incremental typing (10 queries × 2) | 100,000 | 5,986.30 ms | 1,308.77 ms | 4.57× |
| Repeated mixed (8 queries × 2) | 100,000 | 5,009.26 ms | 1,480.44 ms | 3.38× |

## Composer slash-command autocomplete partition and backward scan

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/composer-slash-command-autocomplete.ts`.
It compares O(N log N) empty-query sorting, per-entry query tokenization, and
`text.slice(0, cursor)` scanning against O(N) 3-bucket partitioning,
once-tokenized direct scoring, and zero-allocation backward charCode scanning,
asserting `assert.deepEqual` equivalence across 10k–100k commands and 100 KB–1 MB prompts.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `filterAndRank` · 10k empty query (50×) | 351.43 ms | 84.28 ms | 4.17× |
| `filterAndRank` · 100k empty query (10×) | 939.88 ms | 87.39 ms | 10.76× |
| `filterAndRank` · 10k / 100k typed query (`"comm"`) | 247.69 ms / 556.52 ms | 139.43 ms / 346.92 ms | 1.78× / 1.60× |
| `filterAndRank` · 10k multi-token (`"git comm"`, 20×) | 222.16 ms | 89.92 ms | 2.47× |
| `findActiveSlashCommand` · 100 KB active slash (5,000×) | 8.30 ms | 1.31 ms | 6.36× |
| `findActiveSlashCommand` · 100 KB non-slash tail (10×) | 22.82 ms | <0.01 ms | 6,522.73× |
| `findActiveSlashCommand` · 1 MB active slash (5,000×) | 6.65 ms | 5.79 ms | 1.15× |
| `findActiveSlashCommand` · 1 MB non-slash tail (3×) | 98.98 ms | 0.01 ms | 7,890.97× |

## Linear Markdown HTML range merge and normalization

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/markdown-html-normalize.ts`.
It compares O(N log N) `mergeRanges`, repeated `source.slice(...)` suffix copies,
and per-tag range scans in `normalizeMarkdownHtml` against O(N + M) two-pointer
merging, early-exit when no HTML ranges exist, sticky regexes, and monotonic
cursors, asserting exact output equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `mergeRanges` · 10k + 10k sorted ranges | 6.39 ms | 0.49 ms | 13.01× |
| `mergeRanges` · 50k + 50k sorted ranges | 26.08 ms | 3.88 ms | 6.71× |
| `mergeRanges` · 100k + 100k sorted ranges | 38.68 ms | 8.60 ms | 4.50× |
| `mergeRanges` · 100k + 0 single-sided ranges | 24.02 ms | 4.83 ms | 4.97× |
| `normalizeMarkdownHtml` · single-line HTML table (2,000 rows, 150 KB) | 377.18 ms | 378.55 ms | 1.00× |
| `normalizeMarkdownHtml` · HTML-dense Markdown (400 sections, 101 KB) | 1,679.87 ms | 940.94 ms | 1.79× |
| `normalizeMarkdownHtml` · code-only with `<`, no HTML (600 blocks, 91 KB) | 705.17 ms | 444.02 ms | 1.59× |

## O(1) protocol match-class comparison and prepared text match

Run `bun benchmarks/protocol-text-match.ts`. It compares `MATCH_CLASS_ORDER.indexOf`
in `compareMatchClasses` and per-call tokenization/regex checks in
`textFieldsMatchClass` / `prepareTextFieldsScorer` against an O(1) numeric rank
table, `prepareTextFieldsMatchClass`, zero-`MatchScore`-allocation rank checks,
and charCode ASCII fast paths, asserting exact equivalence and checksum equality.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `compareMatchClasses` (50M calls) | 2,782.53 ms | 1,406.21 ms | 1.98× |
| `textFieldsMatchClass` multi-token `"stripe billing"` (1M, direct / prepared) | 2,127.07 ms | 1,338.17 ms / 799.72 ms | 1.59× / 2.66× |
| `textFieldsMatchClass` multi-token `"fix auth"` (1M, direct / prepared) | 2,015.54 ms | 1,043.60 ms / 811.26 ms | 1.93× / 2.48× |
| `textFieldsMatchClass` single-token `"auth"` (1M, direct / prepared) | 1,628.17 ms | 897.99 ms / 835.78 ms | 1.81× / 1.95× |
| `textFieldsMatchClass` subsequence `"fix lgn"` (1M, direct / prepared) | 2,137.66 ms | 1,461.44 ms / 737.88 ms | 1.46× / 2.90× |
| `prepareTextFieldsScorer` `"stripe billing"` (1M calls) | 1,352.40 ms | 737.77 ms | 1.83× |

## Cached model browser and profile search

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/model-browser-search.ts`.
It compares per-row `scoreTextFields` + `.map().filter().sort().map()` against
single-pass pre-lowercased scoring, `WeakMap`-cached incremental prefix
narrowing, bounded 32-entry query result caches, and cached `Intl.Collator`
tie-breaking across 10,000 and 100,000 models and profiles, asserting exact
`assert.deepEqual` equivalence.

| Workload | Size | Before | After | Speedup |
| --- | ---: | ---: | ---: | ---: |
| Models cold single (`"claude 3.5 sonnet"`) | 10,000 | 13.28 ms | 9.06 ms | 1.47× |
| Models incremental typing (10 queries × 5) | 10,000 | 642.66 ms | 50.10 ms | 12.83× |
| Models repeated mixed (8 queries × 5) | 10,000 | 486.61 ms | 36.69 ms | 13.26× |
| Profiles cold single (`"reviewer claude plan"`) | 10,000 | 12.02 ms | 6.50 ms | 1.85× |
| Profiles incremental typing (9 queries × 5) | 10,000 | 393.78 ms | 30.42 ms | 12.94× |
| Profiles repeated mixed (7 queries × 5) | 10,000 | 300.33 ms | 19.93 ms | 15.07× |
| Models cold single (`"claude 3.5 sonnet"`) | 100,000 | 163.62 ms | 106.20 ms | 1.54× |
| Models incremental typing (10 queries × 2) | 100,000 | 3,456.76 ms | 604.46 ms | 5.72× |
| Models repeated mixed (8 queries × 2) | 100,000 | 2,201.18 ms | 455.05 ms | 4.84× |
| Profiles cold single (`"reviewer claude plan"`) | 100,000 | 129.13 ms | 71.45 ms | 1.81× |
| Profiles incremental typing (9 queries × 2) | 100,000 | 2,028.99 ms | 435.87 ms | 4.66× |
| Profiles repeated mixed (7 queries × 2) | 100,000 | 1,220.14 ms | 219.38 ms | 5.56× |

## Provider catalog search and collator title sorting

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/provider-catalog-search.ts`.
It compares per-entry `scoreTextFields` + uncached `localeCompare(..., { sensitivity: "base" })`
against once-tokenized two-field scoring and a module-level `Intl.Collator`
with `===` fast path across 10,000 and 100,000 catalog entries, asserting exact
`assert.deepEqual` equivalence.

| Workload | Size | Before | After | Speedup |
| --- | ---: | ---: | ---: | ---: |
| Empty query sort (5×) | 10,000 | 6,358.27 ms | 228.03 ms | 27.88× |
| Multi-token queries (7 queries × 3) | 10,000 | 277.89 ms | 158.07 ms | 1.76× |
| Empty query sort (2×) | 100,000 | 22,178.80 ms | 960.89 ms | 23.08× |
| Multi-token queries (7 queries × 1) | 100,000 | 1,120.40 ms | 316.22 ms | 3.54× |

## Zero-allocation sidebar workspace label filtering

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/sidebar-label-filter.ts`.
It compares per-workspace `.map(workspaceLabelKey).filter(Boolean)`, `new Set`,
and closure allocations in `filterWorkspacesByLabels` against pre-parsed label
filters, single-label / `Unlabelled`-only fast paths, ASCII label normalization,
and a bounded per-call label classification cache across 100,000 and 1,000,000
workspaces, asserting exact `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100k workspaces, 1 label | 63.55 ms | 4.83 ms | 13.17× |
| 100k workspaces, `Unlabelled` only | 66.28 ms | 2.82 ms | 23.47× |
| 100k workspaces, 10 selected labels (incl. `Unlabelled`) | 73.43 ms | 6.18 ms | 11.88× |
| 1M workspaces, 1 label | 636.34 ms | 65.56 ms | 9.71× |
| 1M workspaces, `Unlabelled` only | 657.11 ms | 50.97 ms | 12.89× |
| 1M workspaces, 10 selected labels (incl. `Unlabelled`) | 726.87 ms | 71.00 ms | 10.24× |

## Server checkout status update deduplication

Run `bun benchmarks/server-checkout-status-dedup.ts`.
It compares per-call payload construction + `JSON.stringify` fingerprinting in
`CheckoutSession.emitStatusUpdate` against an O(1) snapshot reference fast path
and zero-allocation structural equality (`matchesEmittedStatusUpdate` /
`jsonValuesEqual`) across 100,000–250,000 status updates, asserting exact
emitted frame equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 250,000 calls (10 cwds, identical snapshot ref) | 2,116.47 ms | 5.93 ms | 356.98× |
| 100,000 calls (alternating structurally equal clones) | 836.36 ms | 75.27 ms | 11.11× |
| 100,000 calls (5% mutations, 45% equal clones, 50% same ref) | 843.93 ms | 78.41 ms | 10.76× |

## Single-pass sidebar pinned groups and server ID extraction

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/sidebar-pinned-groups.ts`.
It compares two-pass pinned/unpinned filtering and per-comparison
`localeCompare` sorting against single-pass lazy slicing (preserving untouched
project references), ISO-8601 UTC fast-path timestamp comparison with lazy
`Intl.Collator` fallback, and allocation-free `collectSidebarPinServerIds`
across 10,000 and 100,000 workspaces, asserting `assert.deepEqual` equivalence
and reference identity.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `splitPinnedSidebarGroups`: 10k workspaces, 10 pinned | 0.95 ms | 0.30 ms | 3.16× |
| `splitPinnedSidebarGroups`: 10k workspaces, 1k pinned | 2.57 ms | 1.84 ms | 1.39× |
| `splitPinnedSidebarGroups`: 10k workspaces, 10k pinned | 22.04 ms | 13.56 ms | 1.63× |
| `splitPinnedSidebarGroups`: 100k workspaces, 10 pinned | 7.71 ms | 2.43 ms | 3.17× |
| `splitPinnedSidebarGroups`: 100k workspaces, 1k pinned | 12.73 ms | 7.74 ms | 1.65× |
| `splitPinnedSidebarGroups`: 100k workspaces, 10k pinned | 36.55 ms | 27.29 ms | 1.34× |
| `collectSidebarPinServerIds`: 10k workspaces (4 hosts) | 0.67 ms | 0.08 ms | 8.06× |
| `collectSidebarPinServerIds`: 100k workspaces (1 host) | 5.89 ms | 1.57 ms | 3.76× |
| `collectSidebarPinServerIds`: 100k workspaces (8 hosts) | 5.53 ms | 0.83 ms | 6.65× |

## Typed-array indexed sidebar status group sorting

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/sidebar-status-groups.ts`.
It compares `Map`-based bucketing and per-comparison `.getTime()`,
`projectNamesByViewKey.get()`, and 3× uncached `localeCompare()` calls in
`buildStatusGroups` against fixed-record bucketing, `Float64Array`/`Int32Array`
index sorting, pre-ranked project names, and a module-level `Intl.Collator`
across 10,000–100,000 workspaces, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 10k workspaces, mixed timestamps | 23.07 ms | 11.71 ms | 1.97× |
| 10k workspaces, heavy timestamp ties | 37.55 ms | 22.25 ms | 1.69× |
| 10k workspaces, all null timestamps (tiebreakers) | 31.85 ms | 15.54 ms | 2.05× |
| 50k workspaces, mixed timestamps | 103.71 ms | 60.31 ms | 1.72× |
| 50k workspaces, heavy timestamp ties | 134.35 ms | 75.99 ms | 1.77× |
| 100k workspaces, distinct timestamps | 117.43 ms | 85.75 ms | 1.37× |
| 100k workspaces, mixed timestamps | 222.55 ms | 165.75 ms | 1.34× |
| 100k workspaces, heavy timestamp ties | 333.09 ms | 380.44 ms | 0.88× |
| 100k workspaces, all null timestamps (tiebreakers) | 306.82 ms | 193.79 ms | 1.58× |

## Incremental multi-host aggregated agents

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/aggregated-agents.ts`.
It compares full multi-host rebuild, `fast-deep-equal`, and O(N log N) re-sort
in `useAggregatedAgents` against `aggregateAgents` with per-host caching,
reference reuse for unchanged agents, and binary-search + `copyWithin`
incremental patching across 10,000, 40,000, and 100,000 agents over 4 hosts,
asserting exact sorted output and object identity preservation.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 10k agents (4 hosts) · cold load | 13.30 ms | 17.22 ms | 0.77× |
| 10k agents (4 hosts) · 100 steady ticks (1 update/tick) | 2,866.73 ms | 40.85 ms | 70.18× |
| 40k agents (4 hosts) · cold load | 119.40 ms | 57.10 ms | 2.09× |
| 40k agents (4 hosts) · 50 steady ticks (1 update/tick) | 8,141.41 ms | 54.35 ms | 149.81× |
| 100k agents (4 hosts) · cold load | 537.28 ms | 127.86 ms | 4.20× |
| 100k agents (4 hosts) · 50 steady ticks (1 update/tick) | 31,435.01 ms | 127.79 ms | 246.00× |

## Zero-copy sidebar multi-select reconciliation

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/sidebar-selection-reconcile.ts`.
It compares eager `new Set(workspaceEntriesByKey.keys())` allocation and
`[...keys].filter(...)` pruning in `reconcileWorkspaceSelection` /
`SidebarSelectionHost` against passing `ReadonlyMap` directly as
`AvailableWorkspaceKeys`, skipping inactive selections, and zero-copy `Set`
reference reuse across 1,000–1,000,000 workspace keys, asserting
`assert.deepEqual` state equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 1k keys × 10k updates (active, 20 selected, all retained) | 1,654.40 ms | 13.83 ms | 119.60× |
| 100k keys × 50 updates (inactive selection) | 1,932.67 ms | <0.01 ms | 1,801,181.20× |
| 100k keys × 50 updates (active, 20 selected, all retained) | 2,520.42 ms | 0.06 ms | 44,296.30× |
| 100k keys × 50 updates (active, 50 selected, 5 removed) | 2,720.52 ms | 0.68 ms | 4,025.05× |
| 1M keys × 5 updates (active, 25 selected, all retained) | 4,967.78 ms | 0.02 ms | 256,719.76× |
| 10k selected × 500 updates (`keepAvailableKeys` pruning 10% removed) | 1,939.57 ms | 1,855.91 ms | 1.05× |

## Bounded server git command runtime metrics

Run `bun benchmarks/server-git-command-metrics.ts`.
It compares unbounded `number[]` duration sample arrays, spread `Math.min`, and
full O(N log N) `topCounts` sorting in `GitCommandRuntimeMetrics` against a
4,096-sample Li's Algorithm L `Float64Array` reservoir, zero-allocation pending
scans, and a bounded top-12 min-heap across 1M–1B operations and 100k–250k
keys, asserting exact equivalence at ≤4,096 samples and exact top-12 tie-breaking.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 1M lifecycle ops · total (record + snapshot) | 1,023.7 ms | 326.5 ms | 3.1× |
| 1M lifecycle ops · snapshot only | 655.3 ms | 0.954 ms | 686.8× |
| 5M lifecycle ops · total (record + snapshot) | 5,160.6 ms | 1,394.5 ms | 3.7× |
| 5M lifecycle ops · snapshot only | 3,696.0 ms | 4.440 ms | 832.5× |
| 100M reservoir ops (optimized only) | — | 2.52 s (39.7M ops/s, 0.00 MiB heap delta, 38.42 MiB peak RSS) | — |
| 1B reservoir ops (optimized only) | — | 25.65 s (39.0M ops/s, 0.00 MiB heap delta, 34.84 MiB peak RSS) | — |
| `topCounts` top-12 (100k keys, `localeCompare` ties) | 150.94 ms | 13.44 ms | 11.2× |
| `topCounts` top-12 (250k keys, `localeCompare` ties) | 547.18 ms | 9.30 ms | 58.9× |

## Bounded top-K server git branch suggestions

Run `bun benchmarks/server-git-branch-suggestions.ts`.
It compares full `Array.from(...).filter(...).sort(...)` + per-comparison
`localeCompare` in `checkout-git.ts` against single-pass bounded top-K max-heap
selection with reusable candidate objects and a module-level `Intl.Collator`
across 10,000–100,000 branches/refs (`limit=50`), asserting `assert.deepEqual`
equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Default mode · 10k branches, no query | 9.72 ms | 0.64 ms | 15.15× |
| Default mode · 10k branches, `query='feat'` | 16.06 ms | 0.73 ms | 21.91× |
| Default mode · 100k branches, no query | 270.84 ms | 4.46 ms | 60.74× |
| Default mode · 100k branches, `query='feat'` | 562.52 ms | 7.22 ms | 77.92× |
| Default mode · 50k branches (heavily tied dates), `query='feat'` | 286.82 ms | 4.04 ms | 71.05× |
| Exact mode · 10k refs, no query | 6.94 ms | 0.38 ms | 18.42× |
| Exact mode · 100k refs, no query | 97.96 ms | 0.97 ms | 101.09× |
| Exact mode · 100k refs, `query='feat'` | 60.34 ms | 1.42 ms | 42.53× |
| Exact mode · 100k refs (date-sorted), `query='feat'` | 44.83 ms | 0.97 ms | 46.36× |

## Zero-allocation client `DiffStream` `sameFile`

Run `bun benchmarks/client-diff-stream-same-file.ts`.
It compares `JSON.stringify(a.hunks) === JSON.stringify(b.hunks)` in
`DiffStream`'s `sameFile()` against direct zero-allocation structural equality
(`sameHunks` / `sameLines` / `sameTokens`) with reference fast-path and early
exit across 1,000–10,000 refreshes of tokenized and plain multi-hunk diff
files, asserting exact boolean equivalence and symmetry.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Tokenized 20×40h · unchanged clone (1k refreshes) | 1,806.32 ms | 186.84 ms | 9.67× |
| Tokenized 20×40h · changed at start (1k refreshes) | 1,620.97 ms | 0.16 ms | 10,271.76× |
| Tokenized 20×40h · changed at middle (1k refreshes) | 1,527.65 ms | 110.38 ms | 13.84× |
| Tokenized 20×40h · changed token at end (1k refreshes) | 1,529.44 ms | 216.38 ms | 7.07× |
| Plain 20×40h · unchanged clone (2k refreshes) | 797.00 ms | 140.01 ms | 5.69× |
| Plain 20×40h · changed at start (2k refreshes) | 721.30 ms | 0.30 ms | 2,410.29× |
| Plain 20×40h · changed at middle (2k refreshes) | 713.29 ms | 71.89 ms | 9.92× |
| Plain 20×40h · changed at end (2k refreshes) | 717.30 ms | 136.16 ms | 5.27× |
| Plain 8×20h · unchanged clone (10k refreshes) | 1,002.19 ms | 139.48 ms | 7.19× |

## Incremental client sync collection reducer

Run `bun benchmarks/client-collection-reducer.ts`.
It compares eager `versions` / `byId` `Map` cloning and full O(N log N)
`Array.from(byId.values()).sort(compare)` in `createCollectionReducer` against
a copy-on-write `byId` + 2-level `VersionTable`, zero-allocation stale/meta-only
fast paths, and incremental sorted array patching across 10,000 and 100,000
sorted items, asserting exact `assert.deepEqual` state equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `applySnapshot` (100k sorted items) | 136.32 ms | 101.89 ms | 1.34× |
| 1k stale/no-op replay deltas (10k items) | 898.76 ms | 468.8 µs | 1,917.35× |
| 100 stale/no-op replay deltas (100k items) | 1,354.46 ms | 13.2 µs | 102,471.22× |
| 1k meta-only deltas (10k items) | 4,703.84 ms | 484.2 µs | 9,715.25× |
| 100 meta-only deltas (100k items) | 7,025.61 ms | 70.8 µs | 99,299.07× |
| 1k single-item live upserts/removals (10k items) | 4,652.96 ms | 443.14 ms | 10.50× |
| 100 single-item live upserts/removals (100k items) | 7,074.50 ms | 653.14 ms | 10.83× |
| 200 small multi-item deltas (8 ops each, 10k items) | 927.59 ms | 131.85 ms | 7.04× |

## Indexed file panel resolution

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/file-panel-resolution-indexed.ts`.
It compares O(C × E) linear candidate scanning and per-call `.toLowerCase()` in
`resolveFilePanel` against a `WeakMap`-cached candidate index (`byFilename`,
`byExtension`, `all`) with mutation sentinels and a 3-way sorted merge across
25, 128, and 10,000 candidates × 10,000 lookups, asserting `assert.deepEqual`
equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Realistic (25 panels × 10k lookups) | 27.23 ms | 8.55 ms | 3.2× |
| Medium (128 panels × 10k lookups) | 89.64 ms | 8.23 ms | 10.9× |
| Stress (10k candidates × 10k lookups = 100M checks) | 7,631.96 ms | 10.17 ms | 750.5× |

## K-way agent history page merge

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/agent-history-page-merge.ts`.
It compares `pages.flatMap(...map(relabelAgent))` + full O(N log N) sort in
`useAgentHistory` against `mergeAgentHistoryPages` with a non-overlapping
linear fast path, K≤4 linear merge, and K>4 tournament loser tree across
10,000–100,000 rows, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 10k rows (20 pages × 500, non-overlapping, steady labels) | 0.96 ms | 1.00 ms | 0.96× |
| 100k rows (100 pages × 1,000, non-overlapping, steady labels) | 19.18 ms | 16.49 ms | 1.16× |
| 10k rows (4 pages × 2,500, interleaved K≤4 linear, steady labels) | 1.60 ms | 1.09 ms | 1.47× |
| 10k rows (20 pages × 500, interleaved K>4 loser tree, steady labels) | 3.23 ms | 1.96 ms | 1.64× |
| 50k rows (50 pages × 1,000, interleaved K>4 loser tree, steady labels) | 43.51 ms | 33.11 ms | 1.31× |
| 100k rows (100 pages × 1,000, interleaved K>4 loser tree, steady labels) | 81.05 ms | 72.46 ms | 1.12× |
| 50k rows (50 pages × 1,000, interleaved K>4 loser tree, 50% renamed labels) | 25.67 ms | 9.20 ms | 2.79× |

## Filter-before-sort Command Center workspace agent grouping

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/command-center-group-agents.ts`.
It compares global `[...agents].sort(...)` before filtering and grouping in
`groupWorkspaceAgents` against an already-descending fast path,
filter-before-sort single-pass grouping, and per-group small insertion /
large index sorting across 100,000–1,000,000 agents, asserting
`assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100k agents / 10k workspaces (50% untitled+ws-less, random) | 201.88 ms | 118.93 ms | 1.70× |
| 100k agents / 50k workspaces (mostly 1-agent, 40% untitled, random) | 241.54 ms | 76.00 ms | 3.18× |
| 100k agents / 10k workspaces (all titled, pre-sorted) | 202.38 ms | 113.72 ms | 1.78× |
| 1M agents / 100k workspaces (50% untitled+ws-less, random) | 3,742.66 ms | 934.87 ms | 4.00× |
| 1M agents / 100k workspaces (10% untitled, random) | 4,627.17 ms | 1,705.47 ms | 2.71× |

## Single-pass agent grouping and bounded top-5 merge

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/agent-grouping.ts`.
It compares multi-pass filtering, triple-sort per project, and per-agent
`new Date()` calendar bucketing in `groupAgents` against single-pass
partitioning, bounded top-5 inactive insertion + two-pointer merge, cached
remote project keys, and precomputed local-day cutoffs across 10,000–100,000
agents, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 10k agents, 100 projects (mixed) | 7.13 ms | 2.90 ms | 2.45× |
| 10k agents, 100 projects (mixed + `getRemoteUrl`) | 15.49 ms | 3.08 ms | 5.04× |
| 10k agents, 100 projects (heavy timestamp ties) | 5.34 ms | 2.16 ms | 2.48× |
| 50k agents, 500 projects (mixed) | 37.17 ms | 17.36 ms | 2.14× |
| 100k agents, 1,000 projects (mixed) | 89.42 ms | 34.05 ms | 2.63× |
| 100k agents, 100 projects (recent-heavy, `cap=5`) | 72.61 ms | 15.48 ms | 4.69× |
| 100k agents, 500 projects (inactive-heavy) | 101.25 ms | 49.00 ms | 2.07× |
| 100k agents, 1,000 projects (mixed + `getRemoteUrl`) | 180.55 ms | 41.35 ms | 4.37× |

## Hoisted workspace structure project building

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/workspace-structure-build.ts`.
It compares uncached `localeCompare`, inner-loop `byProject.get` / `flatMap`,
and unconditional project/workspace sorting in `buildWorkspaceStructureProjects`
against shared `compareText` with `===` short-circuiting, hoisted per-session
maps, outside-loop sort branching, and single-host/single-workspace fast paths
across 10,000–100,000 workspaces, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 10k workspaces / 1k projects, `lastPrompt` (heavy ties) | 11.87 ms | 8.52 ms | 1.39× |
| 10k workspaces / 1k projects, `created` (all-null tiebreakers) | 11.94 ms | 13.91 ms | 0.86× |
| 10k workspaces / 1k projects, default name sort | 11.51 ms | 9.90 ms | 1.16× |
| 10k workspaces / 10k projects (1-ws/project), `lastPrompt` | 70.73 ms | 48.19 ms | 1.47× |
| 50k workspaces / 5k projects, `lastPrompt` (heavy ties) | 78.51 ms | 52.72 ms | 1.49× |
| 50k workspaces / 5k projects, default name sort | 118.24 ms | 81.32 ms | 1.45× |
| 100k workspaces / 1k projects, `lastPrompt` (heavy ties) | 130.18 ms | 104.80 ms | 1.24× |
| 100k workspaces / 10k projects, `lastPrompt` (heavy ties) | 153.68 ms | 100.82 ms | 1.52× |
| 100k workspaces / 10k projects, `created` (mixed) | 150.95 ms | 139.04 ms | 1.09× |
| 100k workspaces / 10k projects, default name sort | 191.37 ms | 149.13 ms | 1.28× |

## Bounded top-K server importable session selection

Run `bun benchmarks/server-import-sessions.ts`.
It compares collecting all filtered provider sessions + O(N log N)
`.sort(...).slice(0, limit)` in `listImportableProviderSessions` against
`selectTopImportableSessions` using a typed-array (`Float64Array`/`Int32Array`)
bounded min-heap with scalar fast paths across 100,000–1,000,000 sessions
(`limit=20`), asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100k sessions, unfiltered, `limit=20` | 103.23 ms | 1.56 ms | 66.10× |
| 100k sessions, imported(5%) + cwd + since, `limit=20` | 45.14 ms | 13.21 ms | 3.42× |
| 100k sessions, heavy timestamp ties, `limit=20` | 82.36 ms | 1.49 ms | 55.09× |
| 500k sessions, unfiltered, `limit=20` | 689.22 ms | 8.83 ms | 78.05× |
| 1M sessions, unfiltered, `limit=20` | 1,580.34 ms | 18.07 ms | 87.44× |
| 1M sessions, imported(5%) + since, `limit=20` | 1,438.63 ms | 556.30 ms | 2.59× |

## Bounded top-K `AgentManager` importable sessions merge

Run `bun benchmarks/server-manager-importable-sessions.ts`.
It compares `providerResults.flatMap(...).sort(...).slice(0, limit)` in
`AgentManager.listImportableSessions` against
`mergeTopImportableProviderSessions` using a typed-array bounded min-heap
(`Float64Array`/`Int32Array`) across 100,000–1,000,000 sessions over 4–8
providers (`limit=20`), asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100k sessions / 4 providers (unsorted), `limit=20` | 170.14 ms | 0.93 ms | 183.13× |
| 100k sessions / 4 providers (sorted desc), `limit=20` | 28.29 ms | 2.02 ms | 14.00× |
| 100k sessions / 8 providers (heavy ties), `limit=20` | 77.87 ms | 0.65 ms | 119.72× |
| 500k sessions / 8 providers (unsorted), `limit=20` | 1,146.33 ms | 22.66 ms | 50.58× |
| 1M sessions / 4 providers (unsorted), `limit=20` | 4,203.48 ms | 28.36 ms | 148.24× |
| 1M sessions / 8 providers (sorted desc), `limit=20` | 1,756.90 ms | 84.77 ms | 20.73× |

## Bounded top-K Claude session candidate selection

Run `bun benchmarks/server-claude-session-candidates.ts`.
It compares full O(N log N) `candidates.sort(...).slice(0, limit)` in
`collectRecentClaudeSessions` against `selectRecentClaudeSessionCandidates`
using a typed-array (`Float64Array`/`Uint32Array`) bounded min-heap across
100,000–1,000,000 transcript candidates (`limit=20` and `limit=50`), asserting
`assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100k random transcripts, `limit=20` | 100.27 ms | 0.64 ms | 156.66× |
| 100k random transcripts, `limit=50` | 68.77 ms | 0.49 ms | 141.80× |
| 100k heavy-ties transcripts, `limit=50` | 54.37 ms | 0.47 ms | 116.00× |
| 100k ascending (worst-case heap), `limit=50` | 29.43 ms | 5.39 ms | 5.46× |
| 500k random transcripts, `limit=20` | 1,782.08 ms | 12.02 ms | 148.29× |
| 1M random transcripts, `limit=20` | 3,827.70 ms | 16.66 ms | 229.82× |
| 1M random transcripts, `limit=50` | 3,187.51 ms | 18.65 ms | 170.94× |

## Cached collation project list and host sorting

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/project-list-sort.ts`.
It compares uncached `localeCompare` in `compareHosts`/`compareProjects` and
multi-pass `buildProjects` against shared `compareText`, a per-call host rank
map, rank-deduplicated `sortProjects`, and single-pass `ProjectSummary`
construction across 10,000–100,000 projects/hosts, asserting `assert.deepEqual`
equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `sortProjects` · 10k tied projectNames | 13.76 ms | 10.17 ms | 1.35× |
| `sortProjects` · 50k tied projectNames | 97.32 ms | 72.14 ms | 1.35× |
| `sortProjects` · 100k tied projectNames | 232.31 ms | 186.48 ms | 1.25× |
| `buildProjects` · 10k projects, 1 host (unique) | 90.52 ms | 72.97 ms | 1.24× |
| `buildProjects` · 10k project-host pairs, 10 hosts (shared) | 28.84 ms | 22.03 ms | 1.31× |
| `buildProjects` · 50k projects, 1 host (unique) | 825.01 ms | 656.04 ms | 1.26× |
| `buildProjects` · 100k projects, 1 host (unique) | 1,567.63 ms | 1,299.03 ms | 1.21× |
| `buildProjects` · 100k project-host pairs, 20 hosts (shared) | 489.78 ms | 413.98 ms | 1.18× |

## Incremental sidebar workspace placement selector

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/sidebar-workspace-placement.ts`.
It compares per-workspace host sorting (`[...project.hosts].sort(...)`) and
full-collection `fast-deep-equal` rebuilds in `sidebar-workspaces-view-model`
against precomputed longest-prefix host tables and a `WeakMap`-cached
incremental selector across 1k–10k projects / 10k–100k workspaces (1–8 hosts),
asserting `assert.deepEqual` equivalence and reference identity preservation.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Cold build · 1k projects / 10k ws (4 hosts) | 8.12 ms | 3.09 ms | 2.63× |
| Cold build · 5k projects / 50k ws (4 hosts) | 52.27 ms | 18.67 ms | 2.80× |
| Cold build · 10k projects / 100k ws (4 hosts) | 120.79 ms | 47.95 ms | 2.52× |
| Cold build · 10k projects / 100k ws (8 hosts) | 187.06 ms | 65.28 ms | 2.87× |
| Incremental 1-project update · 1k projects / 10k ws (4 hosts) | 17.59 ms | 0.18 ms | 99.77× |
| Incremental 1-project update · 5k projects / 50k ws (4 hosts) | 112.16 ms | 0.64 ms | 175.52× |
| Incremental 1-project update · 10k projects / 100k ws (4 hosts) | 261.59 ms | 1.99 ms | 131.48× |
| Incremental 1-project update · 10k projects / 100k ws (8 hosts) | 354.90 ms | 1.53 ms | 232.37× |

## Dedup-first working directory suggestions

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/working-directory-suggestions.ts`.
It compares per-agent backslash replacement, worktree regex checks, and
uncached `localeCompare` in `collectAgentWorkingDirectorySuggestions` against
dedup-first `Map` lookup (with negative-infinity sentinel for rejected
worktrees), a fast `.includes(".paseo")` guard, and cached `compareText` across
100,000–1,000,000 agent sources, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100k agents, 1k unique dirs (20% worktrees, 30% Windows) | 36.16 ms | 7.72 ms | 4.68× |
| 100k agents, 10k unique dirs (20% worktrees, tied timestamps) | 61.13 ms | 31.84 ms | 1.92× |
| 500k agents, 5k unique dirs (25% worktrees, 40% Windows) | 247.70 ms | 41.40 ms | 5.98× |
| 1M agents, 1k unique dirs (20% worktrees, 30% Windows) | 331.88 ms | 54.90 ms | 6.05× |
| 1M agents, 10k unique dirs (25% worktrees, tied timestamps) | 446.70 ms | 97.91 ms | 4.56× |

## Cached protocol tool-call detail sections

Run `bun benchmarks/protocol-tool-detail-sections.ts`.
It compares per-card `new Map(order.map(...))`, `new Set(includedKeys)`, and
uncached `localeCompare` in `detail-sections.ts` against `WeakMap`-cached
order/key lookups, a module-level `Intl.Collator`, fast paths for 0–2 keys,
and a bounded `humanizeKey` cache across 100,000–1,000,000 tool-call payloads,
asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100k payloads · `buildPaseoToolDetailSections` | 772.79 ms | 316.37 ms | 2.44× |
| 100k payloads · `orderedEntries` | 179.23 ms | 68.42 ms | 2.62× |
| 1M payloads · `buildPaseoToolDetailSections` | 7,037.97 ms | 1,728.65 ms | 4.07× |
| 1M payloads · `orderedEntries` | 1,457.01 ms | 600.02 ms | 2.43× |

## Indexed Claude subagent replay worklist

Run `bun benchmarks/server-claude-subagent-replay.ts`.
It compares the backwards O(N²–N³) generation loop, `unresolved.splice`, and
linear `resolvedParents` scan in `observeReplaySubagents` against indexed
parent/waiting maps and a two-pass max-heap worklist across 1,000–10,000
subagents (wide fanout, deep chains, mixed trees, and ambient sidecars),
asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 1k wide fanout (800 linked + 200 ambient) | 54.17 ms | 8.68 ms | 6.24× |
| 5k wide fanout (4,000 linked + 1,000 ambient) | 1,736.82 ms | 52.09 ms | 33.34× |
| 10k wide fanout (8,000 linked + 2,000 ambient) | 20,412.37 ms | 174.14 ms | 117.22× |
| 1k deep chains (5 branches × 180 depth + 100 ambient) | 13,041.51 ms | 11.06 ms | 1,178.80× |
| 5k mixed tree (4,000 linked depth 1–4 + 1,000 ambient) | 10,124.26 ms | 72.43 ms | 139.77× |
| 10k mixed tree (8,000 linked depth 1–2 + 2,000 ambient) | 18,232.40 ms | 117.93 ms | 154.61× |

## Bounded top-K Pi session ranking

Run `bun benchmarks/server-pi-session-ranking.ts`.
It compares full O(N log N) `rankSessionFilesByMtime` + `.slice(0, limit)`
against `selectTopRankedSessionFiles` using a typed-array
(`Float64Array`/`Uint32Array`) bounded min-heap across 100,000–1,000,000 Pi
session files (`limit=20` and `limit=500`), asserting `assert.deepEqual`
equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100k random, `limit=20` | 83.68 ms | 0.79 ms | 105.70× |
| 100k random, `limit=500` | 85.98 ms | 0.94 ms | 91.06× |
| 100k heavy-ties, `limit=500` | 69.27 ms | 0.89 ms | 77.65× |
| 100k ascending (worst-case heap), `limit=500` | 32.74 ms | 10.78 ms | 3.04× |
| 100k random, `limit=undefined` (unbounded) | 85.09 ms | 71.63 ms | 1.19× |
| 500k random, `limit=20` | 716.93 ms | 3.77 ms | 190.32× |
| 500k random, `limit=500` | 700.08 ms | 4.01 ms | 174.59× |
| 1M random, `limit=20` | 1,640.61 ms | 7.59 ms | 216.27× |
| 1M random, `limit=500` | 1,597.02 ms | 8.25 ms | 193.48× |

## Bounded top-K OpenCode session selection

Run `bun benchmarks/server-opencode-sessions.ts`.
It compares full O(N log N) `.sort(...)` with repeated
`getOpenCodeSessionTimestamp` calls against `selectTopOpenCodeSessions` using
single timestamp extraction and a typed-array (`Float64Array`/`Uint32Array`)
bounded min-heap across 100,000–1,000,000 sessions (`limit=20` and `limit=50`),
asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100k random, `limit=20` | 122.20 ms | 1.57 ms | 77.62× |
| 100k random, `limit=50` | 125.35 ms | 1.93 ms | 64.83× |
| 100k heavy-ties, `limit=50` | 95.24 ms | 0.81 ms | 117.78× |
| 100k ascending (worst-case heap), `limit=50` | 46.04 ms | 10.33 ms | 4.46× |
| 500k random, `limit=20` | 904.41 ms | 5.34 ms | 169.43× |
| 500k random, `limit=50` | 932.57 ms | 5.61 ms | 166.28× |
| 1M random, `limit=20` | 2,235.70 ms | 10.79 ms | 207.26× |
| 1M random, `limit=50` | 2,081.74 ms | 10.45 ms | 199.26× |

## Bounded top-K OMP session ranking

Run `bun benchmarks/server-omp-session-ranking.ts`.
It compares full O(N log N) `rankSessionFilesByMtime` + `.slice(0, limit)`
against `selectTopRankedOmpSessionFiles` using a typed-array
(`Float64Array`/`Uint32Array`) bounded min-heap across 100,000–1,000,000 OMP
session files (`limit=20` and `limit=500`), asserting `assert.deepEqual`
equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100k random, `limit=20` | 81.99 ms | 0.81 ms | 101.72× |
| 100k random, `limit=500` | 83.83 ms | 0.96 ms | 87.54× |
| 100k heavy-ties, `limit=500` | 69.45 ms | 0.73 ms | 95.25× |
| 100k ascending (worst-case heap), `limit=500` | 32.55 ms | 10.46 ms | 3.11× |
| 100k random, `limit=undefined` (unbounded) | 86.23 ms | 70.80 ms | 1.22× |
| 500k random, `limit=20` | 649.14 ms | 3.69 ms | 175.72× |
| 500k random, `limit=500` | 670.86 ms | 3.87 ms | 173.44× |
| 1M random, `limit=20` | 1,710.38 ms | 7.07 ms | 241.75× |
| 1M random, `limit=500` | 1,504.75 ms | 7.73 ms | 194.79× |

## Server git diff comparison sorting and worktree partitioning

Run `bun benchmarks/server-diff-git-comparison.ts`.
It compares uncached `localeCompare` in `readComparisonList` and double-spread
`[...worktreeInputs]` + unconditional `[...interpretationPaths].sort()` in
`readComparisonInputs` against `sortComparisonFiles` (cached `Intl.Collator` +
simple-ASCII fast path) and single-pass `partitionWorktreeInputs` across
50,000–250,000 changed files, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `sortComparisonFiles` · 50k unsorted | 155.24 ms | 128.79 ms | 1.21× |
| `sortComparisonFiles` · 100k unsorted | 374.30 ms | 284.81 ms | 1.31× |
| `sortComparisonFiles` · 250k unsorted | 1,131.29 ms | 857.37 ms | 1.32× |
| `partitionWorktreeInputs` · 50k already-sorted paths | 190.57 ms | 29.71 ms | 6.41× |
| `partitionWorktreeInputs` · 100k already-sorted paths | 599.12 ms | 86.64 ms | 6.91× |
| `partitionWorktreeInputs` · 250k already-sorted paths | 2,016.70 ms | 355.53 ms | 5.67× |
| `partitionWorktreeInputs` · 250k unsorted paths | 756.29 ms | 722.63 ms | 1.05× |

## Web replica cache row-store grouping and collation

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/replica-cache-row-store.ts`.
It compares global pre-group sorting and uncached `localeCompare` in
`row-store.web.ts` against `groupAndSortRowSizes` (group by `serverId` first,
sort per host) and `sortReplicaRows` (shared `compareText` + per-kind
bucketing) across 10,000–100,000 rows, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `groupAndSortRowSizes` · 10k rows, 8 hosts, 5 kinds | 80.59 ms | 32.31 ms | 2.49× |
| `groupAndSortRowSizes` · 50k rows, 16 hosts, 5 kinds | 454.08 ms | 255.65 ms | 1.78× |
| `groupAndSortRowSizes` · 100k rows, 32 hosts, 5 kinds | 1,031.87 ms | 380.49 ms | 2.71× |
| `groupAndSortRowSizes` · 100k rows, 1k hosts, 5 kinds | 427.09 ms | 139.29 ms | 3.07× |
| `sortReplicaRows` · 10k rows, 5 kinds (random, 10% Unicode) | 26.19 ms | 20.70 ms | 1.26× |
| `sortReplicaRows` · 100k rows, 5 kinds (random, 10% Unicode) | 516.55 ms | 492.23 ms | 1.05× |

## Pre-tokenized Command Center contribution search

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/command-center-results.ts`.
It compares per-contribution query re-tokenization, `registryIndexById` Map
lookups during sort, and uncached `localeCompare` in `results.ts` against
once-tokenized zero-allocation scoring, stable registry-order sorting, and
cached `compareText` across 10,000–100,000 contributions, asserting
`assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 10k contributions, 2-token (`'open work'`) | 81.02 ms | 26.39 ms | 3.07× |
| 50k contributions, 2-token (`'toggle side'`) | 412.25 ms | 174.35 ms | 2.36× |
| 50k contributions, 3-token mixed visible+hidden (`'rev work git'`) | 359.45 ms | 76.71 ms | 4.69× |
| 100k contributions, 2-token (`'auto mode'`) | 1,013.40 ms | 426.90 ms | 2.37× |
| 100k contributions, 3-token no-match-heavy (`'lbl dsgn sys'`) | 653.79 ms | 216.62 ms | 3.02× |
| 100k contributions, 500 tied sections (`'open'`) | 522.55 ms | 312.75 ms | 1.67× |
| `projectCommandCenterRows` (5k shuffled tied sections) | 31.32 ms | 24.02 ms | 1.30× |

## Zero-allocation `EntityMutationQueue` publish and reconcile

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/entity-mutation-queue.ts`.
It compares `Array.from(entry.slots.values()).sort(...)` in `publish()` and
`Array.from(entities.entries())` / `Array.from(entry.slots.entries())` on every
`reconcile()` tick against an ascending-version `SlotState[]` array, 1-slot/2-slot
`publish()` fast paths, and zero-allocation `entities.forEach` reconciliation
across 100,000–1,000,000 operations, asserting exact equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `publish` 1-slot (1k entities, 100k writes) | 320.72 ms | 213.72 ms | 1.50× |
| `publish` 2-slot (1k entities, 100k writes) | 505.79 ms | 319.73 ms | 1.58× |
| `publish` 5-slot (1k entities, 100k writes) | 922.44 ms | 531.75 ms | 1.73× |
| `reconcile` no-op pending (1k × 3 slots × 1k ticks = 1M checks) | 726.85 ms | 166.12 ms | 4.38× |
| `reconcile` no-op awaiting-sync (1k × 2 slots × 1k ticks = 1M checks) | 624.30 ms | 225.20 ms | 2.77× |
| `reconcile` no-op pending (10k × 2 slots × 100 ticks = 1M checks) | 2,080.14 ms | 345.65 ms | 6.02× |
| `reconcile` settle waves (1k × 2 slots, 10 waves) | 43.51 ms | 22.84 ms | 1.90× |

## `WeakMap`-cached model browser panes search

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/model-browser-panes-search.ts`.
It compares per-candidate query re-tokenization and uncached `localeCompare` in
`rankSearchMatches` / `buildSearchPane` against prepared token boundary chars,
zero-allocation 4-field scoring, `WeakMap`-backed prefix narrowing + provider
candidate caching, and `compareLocaleStrings` across 10,000 and 100,000
candidates, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 10k candidates · cold single query | 70.34 ms | 51.52 ms | 1.37× |
| 10k candidates · incremental typing (10 queries × 5) | 2,753.79 ms | 88.52 ms | 31.11× |
| 10k candidates · repeated mixed (8 queries × 5) | 1,815.58 ms | 118.74 ms | 15.29× |
| 10k candidates · `projectModelPicker` typing (10 queries × 5) | 2,534.64 ms | 123.41 ms | 20.54× |
| 100k candidates · cold single query | 684.18 ms | 302.92 ms | 2.26× |
| 100k candidates · incremental typing (10 queries × 2) | 11,059.77 ms | 1,256.71 ms | 8.80× |
| 100k candidates · repeated mixed (8 queries × 2) | 7,695.37 ms | 1,187.07 ms | 6.48× |
| 100k candidates · `projectModelPicker` typing (10 queries × 2) | 10,592.01 ms | 1,023.24 ms | 10.35× |

## Memoized server usage-sources report sorting

Run `bun benchmarks/server-usage-sources-sort.ts`.
It compares uncached `localeCompare` and repeated `canonicalJson` serialization
in `compareTargetReports` against a module-level `Intl.Collator`, `WeakMap`
memoization of `canonicalJson(report)`, and allocation-free sorted-key checks
across 10,000–100,000 target reports, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 10k tied-rank/timestamp reports (cold `WeakMap`) | 583.67 ms | 110.24 ms | 5.29× |
| 10k tied-rank/timestamp reports (warm `WeakMap`) | 631.99 ms | 8.99 ms | 70.27× |
| 25k mixed-rank, 8 timestamp buckets (cold `WeakMap`) | 2,876.93 ms | 347.83 ms | 8.27× |
| 50k mixed-rank, 64 timestamp buckets (cold `WeakMap`) | 4,716.24 ms | 719.58 ms | 6.55× |
| 100k mixed-rank, 512 timestamp buckets (cold `WeakMap`) | 7,516.37 ms | 1,479.15 ms | 5.08× |

## Server `SortablePager` collation and batch scanning

Run `bun benchmarks/server-sortable-pager-collation.ts`.
It compares uncached `localeCompare` and generator-driven `scanSingleKey` in
`SortablePager` against a cached `Intl.Collator` with locale-guarded ASCII fast
paths, direct synchronous batch scanning, and single-projection `rank()` across
100,000–1,000,000 rows, asserting `assert.deepEqual` on every page and cursor.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 1M tied-timestamp rows, `take(limit=50)` | 83.02 ms | 83.75 ms | 0.99× |
| 1M tied-timestamp rows, `ordered(limit=50, cursor)` | 133.01 ms | 143.75 ms | 0.93× |
| 1M string-sorted rows (`title asc`), `take(limit=50)` | 97.17 ms | 70.37 ms | 1.38× |
| 1M string-sorted rows (`title asc`), `ordered(limit=50, cursor)` | 127.80 ms | 111.64 ms | 1.14× |
| 100k tied-timestamp rows, `sorted()` | 279.09 ms | 208.65 ms | 1.34× |
| 1M tied-timestamp rows (UUID IDs), `take(limit=50)` | 74.34 ms | 55.42 ms | 1.34× |
| 1M tied-timestamp rows (UUID IDs), `ordered(limit=50, cursor)` | 133.42 ms | 85.62 ms | 1.56× |

## Kahn min-heap server task execution ordering

Run `bun benchmarks/server-task-execution-order.ts`.
It compares the O(N² log N) scan-filter-sort loop in `computeExecutionOrder`
and uncached `localeCompare` in `task-graph.ts` against Kahn's algorithm with
`Int32Array` blocker counts, reverse adjacency lists, a binary min-heap with
stable index tie-breaking, and cached `Intl.Collator` across 1,000–20,000 tasks,
asserting `assert.deepEqual` on `{ timelineIds, orderMap, blocked }`.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 1k wide fanout (priority + created ties) | 446.05 ms | 2.80 ms | 159.49× |
| 2k nested epic scopes + deps | 788.71 ms | 7.07 ms | 111.51× |
| 5k layered DAG (200 layers × 25) | 1,744.77 ms | 12.96 ms | 134.61× |
| 10k chain with trailing cycle | 8,113.70 ms | 13.88 ms | 584.36× |
| 20k chain with trailing cycle | 34,852.81 ms | 42.64 ms | 817.43× |

## Server file-explorer service sorting and `lstat` listing

Run `bun benchmarks/server-file-explorer-service.ts`.
It compares uncached `resolveDirectoryOrder`, per-comparison mode branching, and
per-entry `fs.realpath` in `file-explorer/service.ts` against cached locale
orders, specialized comparators with an ASCII fast path, pre-allocated merge
buffers, and `fs.lstat` for non-symlink entries across 5,000 real files and
10,000–100,000 synthetic entries, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `resolveDirectoryOrder` (2,000 calls across 5 locales) | 22.17 ms | 0.33 ms | 67.16× |
| 10k ASCII full sort (`by=name`, default locale) | 12.68 ms | 13.07 ms | 0.97× |
| 10k ASCII full sort (default `modified` desc + tied mtime) | 11.89 ms | 11.60 ms | 1.03× |
| 10k ASCII full sort (`by=size` + tied sizes/mtime) | 10.09 ms | 10.11 ms | 1.00× |
| 50k ASCII full sort (`by=name`, default locale) | 113.10 ms | 102.11 ms | 1.11× |
| 50k ASCII full sort (default `modified` desc + tied mtime) | 111.27 ms | 101.29 ms | 1.10× |
| 50k mixed/Unicode full sort (`by=name`, default locale) | 129.41 ms | 133.68 ms | 0.97× |
| 50k mixed/Unicode full sort (`by=name`, `locale=de-DE`) | 144.43 ms | 135.36 ms | 1.07× |
| 100k ASCII `DirectoryPage` (`by=name`, 2× `limit=100`) | 13.40 ms | 11.73 ms | 1.14× |
| 100k ASCII `DirectoryPage` (`modified` desc, 2× `limit=100`) | 22.80 ms | 21.96 ms | 1.04× |
| `listDirectoryEntries` (5,000 real files, `by=name`) | 96.40 ms | 77.92 ms | 1.24× |

## Three-tier server diff `HighlightSources` lookup

Run `bun benchmarks/server-diff-highlight-sources.ts`.
It compares uncached `localeCompare` binary search in `HighlightSources.findIndex`
and per-page `.slice()` in `load()` against a 3-tier lookup (O(1) sequential
cursor, cached collator + ASCII binary search, and lazy `Map` after 16 random
lookups) plus index-bounded page loading across 100,000–1,000,000 files,
asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100k files / 10k sequential lookups | 20.99 ms | 3.19 ms | 6.57× |
| 100k files / 100k sequential lookups | 250.21 ms | 65.51 ms | 3.82× |
| 1M files / 10k sequential lookups | 27.74 ms | 9.34 ms | 2.97× |
| 1M files / 100k sequential lookups | 275.78 ms | 70.33 ms | 3.92× |
| 100k files / 10k random lookups (steady-state) | 58.41 ms | 3.92 ms | 14.89× |
| 100k files / 100k random lookups (steady-state) | 603.93 ms | 48.50 ms | 12.45× |
| 1M files / 10k random lookups (steady-state) | 111.51 ms | 6.39 ms | 17.45× |
| 1M files / 100k random lookups (steady-state) | 1,108.35 ms | 73.53 ms | 15.07× |
| 100k files / 100k random lookups (cold incl. Map build) | 614.86 ms | 118.55 ms | 5.19× |

## Server directory-suggestions collation and basename caching

Run `bun benchmarks/server-directory-suggestions-sort.ts`.
It compares uncached `localeCompare` and repeated `path.basename()` calls in
`directory-suggestions.ts` against a cached `Intl.Collator`, simple-ASCII
code-unit child/rank sorting, and precomputed/cached basenames across
50,000–500,000 entries, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `sortRawChildEntries` simple-ASCII (50k) | 94.15 ms | 82.90 ms | 1.14× |
| `sortRawChildEntries` mixed-Unicode (50k) | 94.44 ms | 105.93 ms | 0.89× |
| `compareRank` tied (50k) | 116.06 ms | 168.52 ms | 0.69× |
| `compareBrowseRank` (50k) | 140.84 ms | 142.31 ms | 0.99× |
| `sortRawChildEntries` simple-ASCII (200k) | 573.29 ms | 546.67 ms | 1.05× |
| `sortRawChildEntries` mixed-Unicode (200k) | 564.73 ms | 638.76 ms | 0.88× |
| `compareRank` tied (200k) | 645.04 ms | 711.45 ms | 0.91× |
| `compareBrowseRank` (200k) | 896.99 ms | 905.88 ms | 0.99× |
| `sortRawChildEntries` simple-ASCII (500k) | 2,125.64 ms | 1,741.86 ms | 1.22× |
| `sortRawChildEntries` mixed-Unicode (500k) | 2,103.06 ms | 2,098.78 ms | 1.00× |
| `compareRank` tied (500k) | 2,150.67 ms | 2,309.37 ms | 0.93× |
| `compareBrowseRank` (500k) | 2,572.01 ms | 2,531.65 ms | 1.02× |

## Indexed app file-panel settings row construction

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-file-panel-settings-rows.ts`.
It compares the O(K × C²) per-key candidate scan and uncached `localeCompare` in
`buildFilePanelSettingsRows` against single-pass O(C × E) candidate indexing,
sorted index merging, early row filtering, and single-parse selector key sorting
with cached `Intl.Collator` across 1,000–10,000 candidates and 500–50,000 keys,
asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 1k candidates / 5k selector keys (`rows=4,012`) | 1,895.06 ms | 12.92 ms | 146.73× |
| 2k candidates / 10k selector keys (`rows=8,020`) | 8,994.04 ms | 26.84 ms | 335.11× |
| 10k candidates / 500 selector keys (`rows=500`) | 1,640.04 ms | 12.59 ms | 130.27× |
| 5k candidates / 25k selector keys (`rows=19,884`) | — (O(K×C²)) | 100.13 ms | — |
| 10k candidates / 50k selector keys (`rows=39,775`) | — (O(K×C²)) | 211.06 ms | — |

## MSD radix sort and cached collation in app file-explorer tree

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-file-explorer-tree.ts`.
It compares uncached `localeCompare` sorting and per-lookup allocations in
`file-explorer/tree.ts` against a cached `Intl.Collator`, dynamic ASCII
primary/tertiary collation tables, O(N) already-sorted detection, stable MSD
radix sort for large directories, and zero-allocation binary search across
10,000–250,000 nodes, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 10k unsorted mixed dirs/files (cold `indexExplorerTree`) | 8.31 ms | 3.55 ms | 2.34× |
| 50k unsorted mixed dirs/files (cold `indexExplorerTree`) | 48.43 ms | 19.14 ms | 2.53× |
| 150k already-sorted files without sort metadata | 17.94 ms | 18.78 ms | 0.96× |
| 250k unsorted mixed dirs/files across 16 folders | 377.63 ms | 105.21 ms | 3.59× |
| 25k unsorted mixed Unicode + ASCII dirs/files | 26.74 ms | 15.72 ms | 1.70× |
| 250k tree · 20k `indexOfPath` binary searches | 67.55 ms | 62.44 ms | 1.08× |

## Indexed app provider snapshot cache reconciliation and writes

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-provider-snapshot-cache.ts`.
It compares O(N²) `entries.find()` / `!keysToRemove.includes()` / `retainedEntries.shift()`
reconciliation and repeated index copy-sort writes in `provider-snapshot-cache.ts`
against single-pass key partitioning, O(1) `Map`/`Set` lookups, cursor-based budget
eviction, and an incrementally maintained sorted index across 1,000–10,000 records,
asserting `assert.deepEqual` equivalence on final storage, index JSON, and `multiRemove` batches.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `reconcileCache` (N=1,000) | 6.09 ms | 4.02 ms | 1.52× |
| `reconcileCache` (N=2,500) | 28.09 ms | 9.96 ms | 2.82× |
| `reconcileCache` (N=5,000) | 110.66 ms | 28.01 ms | 3.95× |
| `reconcileCache` (N=10,000) | 447.73 ms | 48.31 ms | 9.27× |
| `writeRecord` ×40 (N=1,000) | 40.34 ms | 35.51 ms | 1.14× |
| `writeRecord` ×40 (N=2,500) | 76.91 ms | 61.03 ms | 1.26× |
| `writeRecord` ×40 (N=5,000) | 194.55 ms | 145.89 ms | 1.33× |
| `writeRecord` ×40 (N=10,000) | 470.77 ms | 390.70 ms | 1.20× |

## Protocol binary diff frame encoding

Run `bun benchmarks/protocol-diff-frames.ts`.
It compares linear `findIndex`/`indexOf` table scans, per-string `TextEncoder.encode()`
allocations, and `.slice()` chunk retries in `binary-frames/diff.ts` against precomputed
`Map` lookup tables, single-reserve inline varint encoding, direct ASCII / `encodeInto`
string writing, reusable `Writer` buffers, and lower-bound budget split checks across
10,000 highlighted lines and 20,000-entry manifests, asserting byte-for-byte `assert.deepEqual`
equivalence and decoded round-trip equality.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 10,000 highlighted lines (pure ASCII, 907 KiB) | 17.51 ms | 8.60 ms | 2.03× |
| 10,000 highlighted lines (mixed ASCII + 5% UTF-8, 900 KiB) | 20.89 ms | 7.59 ms | 2.75× |
| `encodeDiffFrame` 20,000 entries (892 KiB) | 15.05 ms | 11.77 ms | 1.28× |
| `encodeDiffFrameChunks` 20,000 entries (4 chunks) | 10.05 ms | 10.16 ms | 0.99× |
| `encodeDiffFrameChunks` 20,000 long-path entries (10 chunks, budget-split) | 45.35 ms | 11.52 ms | 3.94× |

## Shadow sets and invalidated-on-write caches in viewed-timeline-sync

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-viewed-timeline-sync.ts`.
It compares repeated O(A×V×D) nested `.includes()` scans and per-call visibility
re-flattening/sorting in `createViewedTimelineSync` against shadow `Set`s (`desiredSet`,
`acknowledgedSet`, `openedAgentIdSet`), invalidated-on-write visibility and catch-up
caches, and single-pass `Set` membership checks across 200–1,000 opened agents,
asserting `assert.deepEqual` equivalence on port call sequences, statuses, visibility,
and listener notifications.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 200 opened / 40 visible | 985.33 ms | 36.95 ms | 26.66× |
| 500 opened / 100 visible | 17,476.87 ms | 38.28 ms | 456.58× |
| 1,000 opened / 20 visible | 11,085.05 ms | 162.52 ms | 68.21× |
| 1,000 opened / 200 visible | — (O(A×V×D)) | 169.50 ms | — |

## Bounded top-K and hoisted filters in server `AgentDirectory`

Run `bun benchmarks/server-agent-directory.ts`.
It compares per-agent query re-tokenization, repeated `expandUserPath`, uncached
`localeCompare`, and full O(N log N) sorting in `AgentDirectory.queryAgents` against
hoisted `prepareTextFieldsMatchClass` + memoized candidate CWD expansion, cached
`Intl.Collator`, cursor-first filtering, and bounded top-K heap selection (`limit + 1`)
across 5,000–20,000 agents, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 5k default sort + cwd (`limit=50`) | 37.83 ms | 2.34 ms | 16.1× |
| 5k attention sort + cursor (`limit=50`) | 88.80 ms | 1.29 ms | 69.1× |
| 5k text query + cwd (`limit=50`) | 26.67 ms | 9.49 ms | 2.8× |
| 10k default sort + cwd + cursor (`limit=50`) | 78.38 ms | 4.31 ms | 18.2× |
| 10k attention sort (`limit=50`) | 182.62 ms | 1.14 ms | 159.9× |
| 10k text query + cursor (`limit=50`) | 48.96 ms | 22.28 ms | 2.2× |
| 20k default sort + cwd (`limit=50`) | 158.29 ms | 13.06 ms | 12.1× |
| 20k attention sort + cursor (`limit=50`) | 412.80 ms | 2.79 ms | 148.0× |
| 20k text query + cwd + cursor (`limit=50`) | 98.87 ms | 37.07 ms | 2.7× |

## Bounded top-K and hoisted filters in server `WorkspaceDirectory`

Run `bun benchmarks/server-workspace-directory.ts`.
It compares per-workspace query/cwd preparation, uncached `localeCompare`, and full
O(N log N) sorting in `WorkspaceDirectory` against hoisted `prepareWorkspaceFilter`
with a zero-allocation POSIX CWD prefix fast path, cached `Intl.Collator`, cursor-first
filtering, and lazy-heapify bounded top-K selection across 5,000–20,000 workspaces,
asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 5k query + cwd page 1 / cursor page 2 (`limit=50`) | 13.34 ms / 11.88 ms | 5.97 ms / 5.14 ms | 2.24× / 2.31× |
| 5k unfiltered discovery page 1 / cursor page 2 (`limit=50`) | 7.74 ms / 8.03 ms | 6.39 ms / 5.91 ms | 1.21× / 1.36× |
| 5k cold project activity (625) page 1 / cursor page 2 (`limit=50`) | 0.90 ms / 0.78 ms | 0.86 ms / 0.82 ms | 1.04× / 0.95× |
| 5k sorted (`project_id+name`) page 1 / cursor page 2 (`limit=50`) | 299.63 ms / 281.14 ms | 34.07 ms / 27.01 ms | 8.80× / 10.41× |
| 20k query + cwd page 1 / cursor page 2 (`limit=50`) | 46.81 ms / 52.53 ms | 22.40 ms / 18.14 ms | 2.09× / 2.90× |
| 20k unfiltered discovery page 1 / cursor page 2 (`limit=50`) | 50.82 ms / 49.72 ms | 22.89 ms / 22.57 ms | 2.22× / 2.20× |
| 20k cold project activity (2,500) page 1 / cursor page 2 (`limit=50`) | 3.72 ms / 3.86 ms | 2.25 ms / 2.33 ms | 1.65× / 1.66× |
| 20k sorted (`project_id+name`) page 1 / cursor page 2 (`limit=50`) | 1,284.26 ms / 1,425.56 ms | 102.12 ms / 107.91 ms | 12.58× / 13.21× |

## Zero-copy fast path and head-cursor queue in `ProviderLineReader`

Run `bun benchmarks/protocol-provider-line-reader.ts`.
It compares per-line `subarray`/`Buffer.concat` allocations in `ProviderLineReader.write`
and O(M²) `queued.shift()` draining in `createBoundedNdJsonStream` against a direct
zero-copy single-chunk UTF-8 fast path, reused chunk arrays, and an O(1) head-cursor
queue across 5,000–50,000 mixed LF/CRLF JSONL lines, asserting `assert.deepEqual`
equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `ProviderLineReader` (64 KiB chunks, 5k lines) | 9.10 ms | 3.64 ms | 2.50× |
| `ProviderLineReader` (64 KiB chunks, 20k lines) | 26.20 ms | 17.06 ms | 1.54× |
| `ProviderLineReader` (64 KiB chunks, 50k lines) | 109.10 ms | 32.30 ms | 3.38× |
| `createBoundedNdJsonStream` (burst, 5k lines) | 32.13 ms | 9.93 ms | 3.24× |
| `createBoundedNdJsonStream` (burst, 20k lines) | 88.21 ms | 46.30 ms | 1.91× |
| `createBoundedNdJsonStream` (burst, 50k lines) | 213.32 ms | 98.93 ms | 2.16× |

## Bounded top-K merge in app archived-workspace hosts

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-archived-workspace-hosts.ts`.
It compares eager `new Date()` / `ArchivedWorkspace` construction and full O(N log N)
sorting with uncached `localeCompare` in `mergeHostArchives` against a fast ISO-8601 UTC
timestamp parser, cached `Intl.Collator`, O(N) `limit=1` scan, and bounded top-K heap
merging that constructs `ArchivedWorkspace` only for the `limit` winners across 8 hosts ×
2,000 archives, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 8 hosts × 2,000 archives (presorted, `limit=30`) | 15.12 ms | 2.49 ms | 6.08× |
| 8 hosts × 2,000 archives (unsorted, `limit=30`) | 18.15 ms | 1.90 ms | 9.58× |
| 8 hosts × 2,000 archives (tied timestamps, `limit=30`) | 28.13 ms | 2.50 ms | 11.27× |
| 8 hosts × 2,000 archives (presorted, `limit=1`) | 18.23 ms | 2.33 ms | 7.82× |
| `latestArchiveFirst` direct sort (4,000 tied) | 2.90 ms | 2.56 ms | 1.14× |

## Indexed `installCatalog` and cached sort keys in app `PluginRegistry`

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-plugin-registry.ts`.
It compares triple O(P²) `.find()`/`.includes()` scans in `installCatalog`/`installPlugin`
and per-comparison template-string + uncached `localeCompare` sorting in `publish()` against
`Map`/`Set`-indexed lookups, preserved-installation fast paths, a cached `Intl.Collator`,
and `WeakMap`-cached sort keys across 200–2,000 plugins, asserting `assert.deepEqual`
equivalence on return values, snapshots, and disposal order.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Reconnect unchanged catalog (P=200 / 500) | 2.997 ms / 6.294 ms | 0.299 ms / 0.670 ms | 10.03× / 9.39× |
| Reconnect unchanged catalog (P=1,000 / 2,000) | 29.667 ms / 109.322 ms | 1.133 ms / 7.295 ms | 26.19× / 14.99× |
| Partial churn ~5% (P=200 / 500) | 26.463 ms / 19.067 ms | 1.492 ms / 9.170 ms | 17.74× / 2.08× |
| Partial churn ~5% (P=1,000 / 2,000) | 62.296 ms / 102.553 ms | 16.588 ms / 18.292 ms | 3.76× / 5.61× |
| `publish()` sort (P=200 / 500 / 1,000 / 2,000) | 0.349 / 0.957 / 3.123 / 14.769 ms | 0.158 / 0.464 / 1.357 / 12.494 ms | 2.21× / 2.06× / 2.30× / 1.18× |

## Bounded top-K and hoisted scorers in server `workspace-archive-list`

Run `bun benchmarks/server-workspace-archive-list.ts`.
It compares full O(N log N) sorting, uncached `localeCompare`, and per-agent query
re-tokenization in `listArchivedWorkspaces` against a cached `Intl.Collator`, lazy-heapify
bounded top-K selection for `!query`, single-pass O(A) latest-agent selection, and hoisted
per-token `prepareTextFieldsScorer` with reusable scratch tuples across 5,000–20,000
archived workspaces, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 5k `!query` (`limit=50`) | 23.06 ms | 8.42 ms | 2.7× |
| 5k query workspace name / rare agent (`limit=20`) | 207.34 ms / 240.22 ms | 101.03 ms / 107.13 ms | 2.1× / 2.2× |
| 10k `!query` (`limit=50`) | 26.05 ms | 3.95 ms | 6.6× |
| 10k query workspace name / rare agent (`limit=20`) | 386.72 ms / 541.47 ms | 204.94 ms / 209.78 ms | 1.9× / 2.6× |
| 20k `!query` (`limit=50`) | 59.61 ms | 10.19 ms | 5.9× |
| 20k query workspace name / rare agent (`limit=20`) | 433.96 ms / 813.13 ms | 222.62 ms / 856.15 ms | 1.9× / 0.9× |

## Bounded top-K and hoisted filters in server `discovery-projections`

Run `bun benchmarks/server-discovery-projections.ts`.
It compares full O(N log N) sorting, per-entry query/cwd preparation, N-element path
mapping in `inferCompatTargetPlatform`, and uncached `localeCompare` in
`selectCompatWorkspaceMcpList` / `selectCompatAgentMcpList` against hoisted
`prepareTextFieldsMatchClass` + normalized `filterCwd`, cached `Intl.Collator`,
streaming platform inference, and bounded top-K max-heap selection across 5,000–20,000
entries, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| ws 5k default+cwd / text query+cwd (`limit=50`) | 14.72 ms / 31.58 ms | 2.88 ms / 4.28 ms | 5.1× / 7.4× |
| ws 10k default+cwd / text query (`limit=50`) | 17.62 ms / 65.00 ms | 8.83 ms / 41.48 ms | 2.0× / 1.6× |
| ws 20k default+cwd / text query+cwd (`limit=50`) | 37.66 ms / 62.35 ms | 12.33 ms / 27.62 ms | 3.1× / 2.3× |
| agent 5k default+cwd / text query+cwd (`limit=50`) | 61.13 ms / 24.51 ms | 10.52 ms / 13.00 ms | 5.8× / 1.9× |
| agent 10k default+cwd / text query+labels (`limit=50`) | 70.65 ms / 14.14 ms | 7.79 ms / 8.21 ms | 9.1× / 1.7× |
| agent 20k default+cwd / text query+cwd+statuses (`limit=50`) | 257.89 ms / 86.72 ms | 23.83 ms / 32.18 ms | 10.8× / 2.7× |

## WeakMap process index and head-cursor BFS in `terminal-worker-reaper`

Run `bun benchmarks/server-terminal-worker-reaper.ts`.
It compares per-root O(P) `snapshot.find()`, repeated `childrenByParent` rebuilds,
and O(D²) `queue.shift()` in `collectDescendants` / `collectTerminalCleanupCandidates`
against a `WeakMap`-cached `{ byPid, childrenByParent, bySessionId }` index and an
O(1) BFS head index across 5,000–10,000 processes and 1–100 roots, asserting
`assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `[descendants]` 5k procs × 50 / 100 roots | 60.31 ms / 114.64 ms | 7.68 ms / 7.42 ms | 7.8× / 15.5× |
| `[candidates]` 5k procs × 50 / 100 roots | 45.51 ms / 65.82 ms | 8.69 ms / 7.72 ms | 5.2× / 8.5× |
| `[descendants]` 10k procs × 50 / 100 roots | 144.64 ms / 253.33 ms | 3.82 ms / 7.52 ms | 37.8× / 33.7× |
| `[candidates]` 10k procs × 50 / 100 roots | 92.71 ms / 263.05 ms | 5.89 ms / 5.20 ms | 15.8× / 50.6× |
| `[descendants]` / `[candidates]` 10k procs × 1 deep root (4k desc, cold index) | 6.97 ms / 5.38 ms | 14.26 ms / 9.25 ms | 0.5× / 0.6× |

## Head-cursor event queue in server `ForegroundTurnStream`

Run `npx --prefix paseo tsx benchmarks/server-agent-run-state-stream.ts` (Node/V8).
It compares O(E²) `this.queue.shift()` draining in `ForegroundTurnStream.events`
against an O(1) amortized head-cursor queue with slot clearing and threshold
compaction across 5,000–50,000 burst and interleaved events, asserting
`assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 5k burst drain | 3.44 ms | 1.74 ms | 2.0× |
| 10k burst drain | 5.35 ms | 3.30 ms | 1.6× |
| 25k burst drain | 318.38 ms | 8.99 ms | 35.4× |
| 50k burst drain | 1,196.74 ms | 23.56 ms | 50.8× |
| 20k interleaved (`backlog=2000`) | 16.64 ms | 8.01 ms | 2.1× |

## WeakMap action index in app plugin Command Center contributions

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-plugin-cc-contributions.ts`.
It compares O(I × A) per-item `plugin.actions.find(...)` scans and repeated
`source.pluginName(plugin.id)` calls in `buildPluginCommandCenterContributions`
against a `WeakMap`-cached `actionsById` `Map` (keyed by `plugin.actions`) and
lazily hoisted `pluginName` / `group` per plugin across 20 plugins × 200–1,000
actions/items, asserting `assert.deepEqual` equivalence including `Object.keys(presentation)`.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 20 plugins × 200 actions/items (warm WeakMap, 3,560 rows) | 14.85 ms | 1.99 ms | 7.45× |
| 20 plugins × 500 actions/items (warm WeakMap, 8,960 rows) | 64.45 ms | 10.55 ms | 6.11× |
| 20 plugins × 1,000 actions/items (warm WeakMap, 17,900 rows) | 130.67 ms | 12.97 ms | 10.07× |
| 20 plugins × 1,000 actions/items (cold WeakMap, 17,900 rows) | 119.25 ms | 12.85 ms | 9.28× |

## Head-cursor classification queue in server file observers

Run `npx --prefix paseo tsx benchmarks/server-file-observer-queue.ts` (Node/V8).
It compares O(Q²) `classificationQueue.shift()` in `file-observer/internal/linux.ts`
and `native-recursive.ts` against an O(1) head-cursor queue (`classificationQueueHead`)
with GC slot clearing, `copyWithin` compaction, and head-aware `discardIgnoredClassifications`
across 2,000–16,000 queued bursts, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 2k burst drain | 9.12 ms | 8.65 ms | 1.1× |
| 4k burst drain | 7.36 ms | 26.60 ms | 0.3× |
| 8k burst drain | 18.28 ms | 19.94 ms | 0.9× |
| 16k burst drain | 577.61 ms | 55.65 ms | 10.4× |
| 4k burst + `discardIgnored@500` | 6.31 ms | 9.91 ms | 0.6× |
| 16k burst + `discardIgnored@500` | 407.76 ms | 48.73 ms | 8.4× |

## Indexed tool ownership in server plugin `session-attachments`

Run `bun benchmarks/server-plugin-session-attachments.ts`.
It compares O(C² × T²) nested `.find()`/`.some()` collision scans in `assertNoToolCollision`
and `dropCollidingTools` plus intermediate tuple allocations in `toolOwners` against
O(1) `Map`-indexed tool ownership and lazy `retainedByOwner` reference tracking across
50–100 plugins × 30–50 tools, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `open` 50p × 30t (1,500 tools) | 12.85 ms | 0.99 ms | 13.0× |
| `open` 100p × 30t (3,000 tools) | 50.18 ms | 1.19 ms | 42.0× |
| `open` 100p × 50t (5,000 tools) | 164.36 ms | 6.51 ms | 25.2× |
| `refresh` 50p × 30t (no collisions / tool handoff / 10% stealing) | 6.61 / 6.72 / 5.21 ms | 5.28 / 1.17 / 2.23 ms | 1.3× / 5.7× / 2.3× |
| `refresh` 100p × 30t / 100p × 50t (tool handoff) | 10.29 ms / 16.90 ms | 4.70 ms / 20.62 ms | 2.2× / 0.8× |

## Head-cursor outbound queue in server `TunnelSession`

Run `npx --prefix paseo tsx benchmarks/server-tunnel-session-flush.ts` (Node/V8).
It compares O(C²) `stream.pendingOutboundChunks.shift()` in `TunnelSession.flushStreamOutbound`
against an O(1) head-cursor (`pendingOutboundHead`) with GC slot clearing, empty reset,
and `copyWithin` compaction across 5,000–30,000 backlogged chunks (single-window and
incremental split flushes), asserting `assert.deepEqual` equivalence on emitted frame payloads.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 5k chunks (single window flush) | 9.98 ms | 13.14 ms | 0.8× |
| 10k chunks (single window flush) | 24.70 ms | 25.85 ms | 1.0× |
| 20k chunks (single window flush) | 175.87 ms | 36.23 ms | 4.9× |
| 30k chunks (single window flush) | 434.06 ms | 70.09 ms | 6.2× |
| 10k chunks (incremental + split) | 47.20 ms | 53.80 ms | 0.9× |
| 30k chunks (incremental + split) | 722.14 ms | 140.27 ms | 5.1× |

## Head-cursor priority lanes in server `GitProcessScheduler`

Run `npx --prefix paseo tsx benchmarks/server-git-process-scheduler.ts` (Node/V8).
It compares O(Q²) `queues.{high,normal,background}.shift()` in `GitProcessScheduler`
against O(1) head-cursor `PriorityQueueLane` queues with GC slot clearing, empty reset,
and threshold compaction across 5,000–30,000 mixed-priority jobs (balanced and 85%
background fan-out), asserting `assert.deepEqual` equivalence on execution order.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 5k mixed-priority (balanced) | 52.39 ms | 50.17 ms | 1.0× |
| 10k mixed-priority (balanced) | 65.97 ms | 82.57 ms | 0.8× |
| 20k mixed-priority (85% bg) | 381.65 ms | 165.62 ms | 2.3× |
| 30k mixed-priority (balanced) | 219.42 ms | 260.14 ms | 0.8× |
| 30k mixed-priority (85% bg) | 714.39 ms | 195.30 ms | 3.7× |

## Bounded top-K and lazy workspace indexing in app `recent-project-combos`

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-recent-project-combos.ts`.
It compares full O(N log N) sorting and unconditional `workspaceByKey` indexing in
`selectRecentProjectCombos` against bounded top-K selection (insertion-sorted buffer for
`slots <= 32`, worst-root min-heap for `slots > 32`) and MRU-filtered workspace indexing
across 2,000–10,000 placements/workspaces, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 2k placements / 2k ws (`limit=3`, no MRU) | 5.71 ms | 1.60 ms | 3.56× |
| 5k placements / 5k ws (`limit=3`, no MRU) | 15.03 ms | 4.64 ms | 3.24× |
| 10k placements / 10k ws (`limit=3`, no MRU) | 36.12 ms | 11.96 ms | 3.02× |
| 10k placements / 10k ws (`limit=3`, 1 MRU) | 35.54 ms | 10.43 ms | 3.41× |
| 10k placements / 10k ws (`limit=3`, heavy ties) | 50.64 ms | 11.38 ms | 4.45× |
| 10k placements / 10k ws (`limit=20`, linear) | 33.66 ms | 10.49 ms | 3.21× |
| 10k placements / 10k ws (`limit=50`, heap) | 34.43 ms | 10.96 ms | 3.14× |

## Chunked write buffers and head cursors in app native terminal output drain

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-terminal-output-drain.ts`.
It compares repeated `last.text += text` concatenation, `operation.text.slice(chunk.length)`
re-slicing, and `operations.shift()` / `idleWaiters.shift()` in `createNativeTerminalOutputDrain`
against chunked `WriteOperation` buffers (`chunks` + `chunkHead` + `charOffset`) and O(1)
head cursors across 8–32 MB bursts, streaming backlogs, and 10k–30k interleaved ops,
asserting `assert.deepEqual` equivalence on parsed chunks and resize events.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 8 MB single-payload burst | 0.18 ms | 0.14 ms | 1.3× |
| 32 MB single-payload burst | 0.43 ms | 0.37 ms | 1.2× |
| 8 MB fragmented (4,000 × 2 KB) | 7.69 ms | 5.84 ms | 1.3× |
| 8 MB streaming (2 MB backlog + live) | 42.57 ms | 3.43 ms | 12.4× |
| 16 MB streaming (4 MB backlog + live) | 160.86 ms | 17.76 ms | 9.1× |
| 10k interleaved ops + 5k flushers | 9.12 ms | 8.85 ms | 1.0× |
| 30k interleaved ops + 15k flushers | 24.37 ms | 25.12 ms | 1.0× |

## Intrusive doubly-linked priority lanes in server `WorkspaceGitService`

Run `npx --prefix paseo tsx benchmarks/server-workspace-git-queue.ts` (Node/V8).
It compares array-backed priority lanes (`indexOf` + `splice` on `promote`, `.shift()` on
drain) in `PriorityConcurrencyLimit` against intrusive doubly-linked `PriorityLane` lists
for O(1) enqueue, promote, and shift plus O(Q) `clearQueue` across 2,000–20,000 queued
refreshes and promotions, asserting `assert.deepEqual` equivalence on execution/abort order.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 2k queued + 1k promotes + drain | 7.23 ms | 9.69 ms | 0.7× |
| 5k queued + 2.5k promotes + drain | 23.22 ms | 24.85 ms | 0.9× |
| 10k queued + 5k promotes + drain | 69.53 ms | 54.71 ms | 1.3× |
| 20k queued + 10k promotes + drain | 143.31 ms | 116.17 ms | 1.2× |
| 10k queued + 5k promotes + clear | 154.36 ms | 51.59 ms | 3.0× |
| 20k queued + 10k promotes + clear | 434.07 ms | 112.75 ms | 3.8× |

## Cached collators and Set dedup in app `mergeWorkspaceLabelCatalogs`

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-workspace-labels-merge.ts`.
It compares uncached `localeCompare` calls, unconditional catalog sorting, and `Map` +
spread deduplication in `mergeWorkspaceLabelCatalogs` against cached module-level
`Intl.Collator` instances, single-host fast path, and `Set` + direct result array
across 1–8 hosts × 100–1,000 labels, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 1 host × 500 labels (single-host fast path, merged=481) | 27.013 ms | 0.788 ms | 34.28× |
| 4 hosts × 100 labels (merged=380) | 19.133 ms | 0.672 ms | 28.49× |
| 4 hosts × 500 labels (merged=1,903) | 130.214 ms | 3.842 ms | 33.89× |
| 8 hosts × 500 labels (merged=3,661) | 281.125 ms | 7.765 ms | 36.21× |
| 8 hosts × 1,000 labels (merged=7,295) | 581.321 ms | 17.490 ms | 33.24× |

## Head-cursor output queue in server `ProviderUpdateOperation`

Run `npx --prefix paseo tsx benchmarks/server-provider-update-op.ts` (Node/V8).
It compares O(N²) `this.output.shift()` in `ProviderUpdateOperation.append` against
an O(1) amortized head-cursor queue (`outputHead`) with GC slot clearing, empty reset,
and threshold compaction across 5,000–50,000 streamed chunks, asserting
`assert.deepEqual` equivalence on snapshots.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 5k chunks (16 B, 64 KiB limit) | 1.08 ms | 1.44 ms | 0.7× |
| 10k chunks (16 B, 64 KiB limit) | 2.07 ms | 0.57 ms | 3.6× |
| 25k chunks (16 B, 64 KiB limit) | 4.42 ms | 2.54 ms | 1.7× |
| 50k chunks (16 B, 64 KiB limit) | 9.93 ms | 2.96 ms | 3.4× |
| 50k chunks (4 B, 64 KiB limit) | 105.21 ms | 5.01 ms | 21.0× |
| 25k chunks + `snapshot@5000` | 4.30 ms | 1.75 ms | 2.5× |

## Cached collator and nested-Map pins in app `usage/preferences`

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-usage-preferences.ts`.
It compares uncached `localeCompare`, `rank.get` inside `.sort(...)`, and `JSON.stringify`
pin keys in `arrangeUsageReports` / `effectiveUsagePins` against a cached `Intl.Collator`,
partitioned `cardOrder` sorting, and nested `Map<string, Map<string, UsagePin>>` lookup
across 500–5,000 reports, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `arrangeUsageReports` (500 reports, empty `cardOrder`) | 0.532 ms | 0.371 ms | 1.43× |
| `arrangeUsageReports` (5,000 reports, empty `cardOrder`) | 7.581 ms | 6.289 ms | 1.21× |
| `arrangeUsageReports` (500 reports, 10% partial `cardOrder`) | 0.595 ms | 0.406 ms | 1.47× |
| `arrangeUsageReports` (5,000 reports, 10% partial `cardOrder`) | 9.230 ms | 6.026 ms | 1.53× |
| `effectiveUsagePins` (500 reports, default pins) | 0.552 ms | 0.135 ms | 4.08× |
| `effectiveUsagePins` (5,000 reports, default pins) | 4.039 ms | 0.788 ms | 5.12× |

## Single-pass entity decode and ASCII fast path in server `chat-search`

Run `bun benchmarks/server-chat-search.ts`.
It compares 7 separate HTML entity RegExp passes in `normalizeSearchText`, chained
`.map().map().join().filter()` block extraction, and `text.matchAll()` iterators in
`chat-search` against a single-pass entity lookup table, direct block loop, and
zero-iterator `exec`/ASCII `indexOf` matching across 2,000–10,000 mixed messages,
asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `normalizeSearchText` (9k entity) | 48.34 ms | 25.80 ms | 1.87× |
| 2k mixed (single ASCII, hits) | 48.54 ms | 27.25 ms | 1.78× |
| 5k mixed (single ASCII, hits) | 80.34 ms | 57.55 ms | 1.40× |
| 10k mixed (single ASCII, hits) | 169.85 ms | 114.72 ms | 1.48× |
| 10k mixed (multi-term, hits) | 165.73 ms | 145.30 ms | 1.14× |
| 10k mixed (entity-heavy miss) | 74.43 ms | 47.00 ms | 1.58× |
| 10k mixed (Unicode + entity) | 118.48 ms | 96.43 ms | 1.23× |

## Cached timezone formatters and bitmask matching in server `schedule/cron`

Run `npx --prefix paseo tsx benchmarks/server-schedule-cron.ts` (Node/V8).
It compares per-call `Intl.DateTimeFormat` construction, cron re-parsing, linear
`matchingMinutes.find`, and per-day `new Date` allocation in `computeNextRunAt` against
bounded timezone offset reader and compiled cron bitmask caches, binary search over
matching minutes, and integer UTC civil-date math across 1,000–10,000 calls, asserting
`assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 1k mixed UTC + IANA | 324.66 ms | 10.39 ms | 31.2× |
| 5k mixed UTC + IANA | 2,145.71 ms | 59.90 ms | 35.8× |
| 10k UTC dense & weekday | 181.58 ms | 3.39 ms | 53.5× |
| 10k IANA timezones | 5,686.62 ms | 77.49 ms | 73.4× |
| 1k sparse & leap-day | 531.55 ms | 15.64 ms | 34.0× |

## Single-pass Set-filtered Map in app `sidebar-archived-group`

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-sidebar-archived-rows.ts`.
It compares O(H × R) `[...heights].filter(([key]) => rendered.includes(key))` + double Map
construction in `recordRowHeight` against a single O(H + R) `new Map()` pass with a `Set`
for `rendered.length > 4` across 200–2,000 rows, asserting `assert.deepEqual` equivalence on
entries and insertion order.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 200 rows (100 rendered, height change) | 0.2914 ms | 0.0496 ms | 5.88× |
| 500 rows (250 rendered, height change) | 1.7311 ms | 0.0603 ms | 28.73× |
| 1,000 rows (500 rendered, height change) | 6.6121 ms | 0.2144 ms | 30.84× |
| 2,000 rows (1,000 rendered, height change) | 25.3161 ms | 0.3338 ms | 75.85× |
| 2,000 rows (1,000 rendered, off-screen key changed) | 25.7364 ms | 0.3320 ms | 77.53× |

## Cached collator and reduced allocations in server `script-status-projection`

Run `bun benchmarks/server-script-status-projection.ts`.
It compares per-comparison `localeCompare(..., { numeric: true, sensitivity: "base" })`
and per-script intermediate map/tunnel-projection allocations in `buildWorkspaceScriptPayloads`
against a cached module-level `Intl.Collator`, shared `EMPTY_TUNNEL_PROJECTION`, and direct
map construction across 100–2,000 workspace scripts, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100 scripts (90 cfg + 10 orphan) | 4.76 ms | 0.33 ms | 14.6× |
| 250 scripts (225 cfg + 25 orphan) | 15.24 ms | 1.40 ms | 10.9× |
| 500 scripts (450 cfg + 50 orphan) | 33.19 ms | 2.14 ms | 15.5× |
| 1,000 scripts (900 cfg + 100 orphan) | 70.29 ms | 4.20 ms | 16.7× |
| 2,000 scripts (1,800 cfg + 200 orphan) | 154.10 ms | 9.86 ms | 15.6× |

## Backward suffix scan in app `applyProviderUpdateProgress`

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-provider-update-progress.ts`.
It compares O(N²) array spread + `.reduce()` + `while/shift()` trimming in
`applyProviderUpdateProgress` against an O(N) backward suffix scan (`findSuffixStart` +
`buildRetainedOutput`) that short-circuits `previous.output` when `progress.output` exceeds
`outputLimit` across 1k–20k chunk bursts and 10k rolling batches, asserting `assert.deepEqual`
equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 1k burst (64 B, 64 KiB limit) | 0.11 ms | 0.06 ms | 1.9× |
| 5k burst (32 B, 64 KiB limit) | 0.50 ms | 0.03 ms | 18.8× |
| 10k burst (32 B, 64 KiB limit) | 1.00 ms | 0.03 ms | 33.0× |
| 20k burst (32 B, 64 KiB limit) | 2.20 ms | 0.03 ms | 81.1× |
| 20k burst (16 B, 64 KiB limit) | 2.03 ms | 0.06 ms | 35.7× |
| 10k rolling (250/batch, 32 B) | 7.03 ms | 2.10 ms | 3.3× |

## Direct canonical JSON serialization in server `message-receipts`

Run `bun benchmarks/server-message-receipts-digest.ts`.
It compares `JSON.stringify` replacer cloning (`Object.entries` + uncached `localeCompare` +
`Object.fromEntries`) in `MessageReceipts` `digest` against direct canonical JSON
serialization with a cached `Intl.Collator` and ASCII-alpha fast path across 1,000–10,000
nested payloads, asserting `assert.deepEqual` equivalence on SHA-256 hex digests.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 1k nested payloads (unsorted) | 19.66 ms | 13.42 ms | 1.46× |
| 5k nested payloads (unsorted) | 90.87 ms | 54.52 ms | 1.67× |
| 10k nested payloads (unsorted) | 175.46 ms | 108.05 ms | 1.62× |
| 10k nested payloads (already-sorted) | 170.14 ms | 101.13 ms | 1.68× |
| 5k nested payloads (unicode + `toJSON`) | 96.32 ms | 61.21 ms | 1.57× |

## Cached collator and sorted listing caches in server `TunnelManager`

Run `bun benchmarks/server-tunnels-manager.ts`.
It compares uncached `localeCompare` sorting and double-array `[...values()].map(clone)`
allocations in `TunnelManager.listExposures` / `listProviders` against a cached
`Intl.Collator`, ISO-UTC/ASCII-ID fast path, single-loop cloning, and mutation-invalidated
sorted caches across 500–5,000 exposures/providers, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `listExposures` 500 (unique ts / tied ts) | 0.59 ms / 0.53 ms | 0.13 ms / 0.13 ms | 4.3× / 4.0× |
| `listExposures` 2,000 (mixed ties) | 2.62 ms | 0.65 ms | 4.0× |
| `listExposures` 5,000 (unique ts / tied ts) | 7.06 ms / 7.23 ms | 1.44 ms / 2.35 ms | 4.9× / 3.1× |
| `listProviders` 500 / 2,000 / 5,000 | 0.97 / 4.00 / 10.21 ms | 0.48 / 1.45 / 3.56 ms | 2.0× / 2.8× / 2.9× |
| `listExposures` / `listProviders` 2,000 (cold sort) | 2.67 ms / 4.10 ms | 2.84 ms / 4.44 ms | 0.9× / 0.9× |

## Wave 21 flamegraph second pass: server WebSocket `runtime-metrics`

Run `bun benchmarks/ws-runtime-metrics.ts`.
Adds bounded timeline event-type string caching (`getTimelineEventType`), mutable counter
cells with 1-slot last-key caching (`CounterMap`), `top.shouldAccept(count)` pre-filtering,
and O(K) in-place median-of-3 Hoare Quickselect in `BoundedSampleReservoir`, asserting
exact 4,096-sample quantile and top-K tie-breaking equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 1M ops total (record / snapshot) | 706.2 ms (89.2 / 617.0 ms) | 64.3 ms (63.9 / 0.390 ms) | 11.0× (snapshot 1,581.8×) |
| 5M ops total (record / snapshot) | 3,950.0 ms (317.5 / 3,632.6 ms) | 237.7 ms (237.4 / 0.314 ms) | 16.6× (snapshot 11,571.2×) |
| 1B ops streaming (optimized only) | — | 19.99 s (50.0 M ops/s · 1.778 ms snap · 42.64 MiB RSS) | — |
| `getTopCounts` 100k / 250k keys (top 20) | 71.24 ms / 221.49 ms | 5.81 ms / 8.25 ms | 12.3× / 26.9× |
| `snapshotAndReset` (100k counts + 50k latency types) | 90.12 ms | 18.12 ms | 5.0× |

## Wave 21 flamegraph second pass: protocol `text-match`

Run `bun benchmarks/protocol-text-match.ts`.
Replaces per-call DP arrays in `boundedEditDistance` with reusable module-level
`Int32Array` scratch rows, replaces regex word scanning in `matchFuzzy`/`hasFuzzyMatch`
with a zero-allocation `charCodeAt` scanner, and eliminates intermediate `MatchScore` /
`FuzzyPolicy` allocations in hot scoring paths, asserting exact equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `compareMatchClasses` (50M calls) | 2,038.17 ms | 900.90 ms | 2.26× |
| `textFieldsMatchClass` `"stripe billing"` (1M, direct / prepared) | 1,341.27 ms | 770.47 ms / 493.36 ms | 1.74× / 2.72× |
| `textFieldsMatchClass` `"fix auth"` (1M, direct / prepared) | 1,326.77 ms | 827.71 ms / 567.58 ms | 1.60× / 2.34× |
| `textFieldsMatchClass` `"auth"` (1M, direct / prepared) | 929.08 ms | 619.89 ms / 513.45 ms | 1.50× / 1.81× |
| `textFieldsMatchClass` `"fix lgn"` (1M, direct / prepared) | 1,490.22 ms | 807.57 ms / 524.48 ms | 1.85× / 2.84× |
| `prepareTextFieldsScorer` `"stripe billing"` (1M) | 919.95 ms | 578.65 ms | 1.59× |

## Wave 21 flamegraph second pass: protocol binary diff frames

Run `bun benchmarks/protocol-diff-frames.ts`.
Adds a capped reusable scratch `Writer`, feature-detected `Buffer.latin1Slice` /
`Buffer.utf8Write` ASCII/UTF-8 fast paths with browser-safe `TextDecoder`/`TextEncoder`
fallbacks, inlined 1–2 byte varint paths, and fused `readRuns`/`writeRuns`, asserting
exact byte-for-byte encoding and decode roundtrip equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 10k highlighted lines (pure ASCII, 907 KiB) | 15.50 ms | 3.45 ms | 4.49× |
| 10k highlighted lines (mixed ASCII + 5% UTF-8, 900 KiB) | 15.29 ms | 4.01 ms | 3.81× |
| `encodeDiffFrame` 20k entries (892 KiB) | 11.19 ms | 3.89 ms | 2.88× |
| `encodeDiffFrameChunks` 20k entries (4 chunks) | 9.51 ms | 4.71 ms | 2.02× |
| `encodeDiffFrameChunks` 20k long-path entries (10 chunks, budget-split) | 50.04 ms | 11.06 ms | 4.52× |

## Wave 21 flamegraph second pass: protocol `ProviderLineReader`

Run `bun benchmarks/protocol-provider-line-reader.ts`.
Adds a reusable capped scratch `Buffer` (4 KiB → 64 KiB) to eliminate split-line
`subarray`/`Buffer.concat` allocations, a SIMD `isAscii` batch `latin1` fast path for
pure-ASCII chunks, default UTF-8 `toString(undefined, ...)` decoding, and printable-ASCII
`trim()` bypass in `createBoundedNdJsonStream`, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `ProviderLineReader` 5k / 20k / 50k lines (64 KiB chunks) | 7.04 / 19.92 / 57.71 ms | 3.09 / 11.14 / 27.77 ms | 2.28× / 1.79× / 2.08× |
| `createBoundedNdJsonStream` 5k / 20k / 50k lines (single-chunk burst) | 16.54 / 60.56 / 150.90 ms | 8.76 / 33.29 / 80.56 ms | 1.89× / 1.82× / 1.87× |

## O(1) PCM chunk accumulation in server streaming STT providers

Run `./paseo/node_modules/.bin/tsx benchmarks/server-speech-stt-buffers.ts`.
Replaces O(C²) per-chunk `Buffer.concat` copying in `OpenAISTT`, `SherpaParakeetSTT`, and
`SherpaParakeetRealtimeTranscriptionSession` with O(1) `pcmChunks: Buffer[]` accumulation
plus single-pass WAV assembly / coalescing on `commit()` or throttled `decodeNow()`,
asserting byte-for-byte `assert.deepEqual` equivalence across 500–4,000 × 640 B PCM16 chunks.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `SherpaParakeetSTT` 500 / 2,000 / 4,000 chunks | 19.11 / 365.17 / 850.25 ms | 0.22 / 1.58 / 0.56 ms | 86.1× / 230.4× / 1,516.7× |
| `OpenAISTT` WAV 500 / 2,000 / 4,000 chunks | 16.92 / 250.45 / 910.64 ms | 0.38 / 0.70 / 2.49 ms | 44.5× / 360.1× / 365.5× |
| `SherpaRealtime` 500 / 2,000 / 4,000 chunks | 19.11 / 365.17 / 850.25 ms | 2.75 / 8.34 / 16.08 ms | 7.0× / 43.8× / 52.9× |

## Hoisted codecs and zero-alloc wire validation in protocol `binary-frames`

Run `bun benchmarks/protocol-binary-codecs.ts`.
Hoists module-level `TextEncoder`/`TextDecoder` and scratch buffers, replaces per-frame
`DataView` allocations with direct big-endian u16 byte arithmetic, uses O(1) opcode range
checks in `demux`/`file-transfer-wire`/`terminal-wire`, and rewrites `assertPluginWireValue`
to walk own properties with zero allocations on valid payloads, asserting `assert.deepEqual`
wire equivalence across all codecs.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `demux` `decodeBinaryFrame` (100k mixed) | 85.53 ms | 45.04 ms | 1.90× |
| `host-route` encode+decode (100k) | 255.64 ms | 79.16 ms | 3.23× |
| `file-transfer` encode+decode (100k) | 283.53 ms | 151.30 ms | 1.87× |
| `plugin` encode+decode (100k) | 313.04 ms | 133.40 ms | 2.35× |
| `terminal` frame+resize (100k) | 104.34 ms | 85.62 ms | 1.22× |
| `assertPluginWireValue` (500-key × 5k) | 604.51 ms | 167.46 ms | 3.61× |

## Fast-path unchunked frames and single-copy chunk assembly in protocol `FrameTransport`

Run `bun benchmarks/protocol-frame-transport.ts`.
Reuses module-level `TextEncoder`/`TextDecoder`, adds a fast path for unchunked uncompressed
frames skipping `AssembledFrame` allocation and dead `frameByteLength()` scans (using
feature-detected `Buffer.byteLength`), replaces geometric doubling + `.slice()` chunk
reassembly with single exact-sized concatenation, and inspects host-route headers directly
in `routesEncodedFrame()`, asserting `assert.deepEqual` wire and delivered equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 10k text frames (1–256 KB) | 3,906.69 ms | 89.80 ms | 43.50× |
| 1k compressed frames (4–32 KB) | 265.62 ms | 194.77 ms | 1.36× |
| 500 × 1 MB chunked frames (64 KB chunks) | 852.70 ms | 369.61 ms | 2.31× |
| 5k host-routed encoded frames | 8.55 ms | 10.12 ms | 0.84× |

## Precompiled `DefaultsNode` graphs in protocol `message-defaults`

Run `bun benchmarks/protocol-message-defaults.ts`.
Precompiles `DefaultsNode` graphs once via `WeakMap` cache (eagerly compiling session
outbound/inbound and agent snapshot tables into `Map`s) with flat property arrays, single-key
wrapper fast paths, O(1) discriminator `Map`s, and primitive no-clone fast paths while
preserving exact output and `===` reference identity on no-ops (`assert.deepEqual` + `===`
verified).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 5k `timeline_response` (complete/no-op) | 12.65 ms | 0.69 ms | 18.43× |
| 5k `timeline_response` (sparse defaults) | 18.39 ms | 0.87 ms | 21.08× |
| 1k `fetch_agents_response` (complete/no-op) | 9.94 ms | 0.53 ms | 18.75× |
| 1k `fetch_agents_response` (sparse defaults) | 7.99 ms | 0.90 ms | 8.84× |
| 50k `agent_stream` (complete/no-op) | 91.16 ms | 24.13 ms | 3.78× |
| 50k `agent_stream` (mixed defaults) | 112.01 ms | 19.12 ms | 5.86× |

## `requestId`-indexed waiters and O(1) send queue in client `DaemonClient`

Run `bun benchmarks/client-daemon-waiters.ts`.
Adds an O(1) `waitersByRequestId` map (with single-waiter fast path and `Set` fallback for
duplicate IDs) alongside `generalWaiters`, replaces `pendingSendQueue` array `findIndex` +
`splice` with an O(1) `Set` preserving FIFO flush order, and guards trace metadata
allocations behind `trace?.isEnabled() === true`, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Waiter dispatch (200 RPC + 10k stream) | 77.73 ms | 0.66 ms | 117.1× |
| Real `DaemonClient` e2e (200 RPC + 10k) | — | 86.97 ms | — |
| `pendingSendQueue` timeouts (1,000q / 900t) | 0.59 ms | 0.24 ms | 2.4× |
| `pendingSendQueue` timeouts (4,000q / 3,800t) | 5.05 ms | 0.80 ms | 6.3× |

## Fixed month lookup and cached `Intl.DateTimeFormat` in app `utils/time`

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-utils-time.ts`.
Replaces per-call `date.toLocaleDateString("en-US", { month: "short" })` in `describeAge`
with a fixed 12-element month lookup table (preserving invalid-`Date` fallback) and caches
module-level `Intl.DateTimeFormat` instances (`getWeekdayFormatter`, `getDateLabelFormatter`)
for `formatMessageTimestamp`, asserting `assert.deepEqual` equivalence across 10k dates.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `describeTimeAgo` (mixed 10k) | 748.29 ms | 1.89 ms | 396.70× |
| `describeTimeAgo` (>7d static dates 10k) | 1,206.92 ms | 0.80 ms | 1,514.05× |
| `formatMessageTimestamp` (mixed 10k) | 1,151.61 ms | 49.37 ms | 23.33× |
| `formatMessageTimestamp` (1–6d weekday 10k) | 1,071.74 ms | 28.54 ms | 37.55× |
| `formatMessageTimestamp` (>7d full date 10k) | 836.78 ms | 23.59 ms | 35.48× |

## Zero-alloc tool-call lookup and small-head fast path in app stream reducer

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-stream-reducer.ts`.
Replaces URI-encoding scans in `findExistingTimelineIdentityIndex` with zero-allocation
`findExistingAgentToolCallIndex` / `findExistingPluginTimelineIndex`, defers
`agentToolCallIdentity` formatting until row creation, converts `applyTimelineTurnId` and
`finalizeHeadItems` to copy-on-write, and adds a small-head fast path (`<= 4` items) to
`flushHeadToTail` avoiding `new Set(tail.map(...))`, asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `live reduceStreamUpdate` (250 tool calls / 500 updates) | 87.51 ms | 11.56 ms | 7.57× |
| `live reduceStreamUpdate` (600 tool calls / 1,200 updates) | 484.77 ms | 34.43 ms | 14.08× |
| `flushHeadToTail` (1-item → 500-item tail, 500 flushes) | 47.19 ms | 5.41 ms | 8.72× |
| `flushHeadToTail` (1-item → 2,000-item tail, 200 flushes) | 86.03 ms | 9.00 ms | 9.56× |
| `flushHeadToTail` (3-item w/ dup → 2,000-item tail, 200 flushes) | 72.13 ms | 23.25 ms | 3.10× |

## Bounded locale-keyed `Intl` formatter caches in app `usage/format`

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-usage-format.ts`.
Adds bounded (max 32 locales + `undefined` default slot) locale-keyed
`Map<string, Intl.NumberFormat | Intl.DateTimeFormat>` caches for all 11 `NumberFormat` and
2 `DateTimeFormat` option sets while preserving locale fallback and `RangeError` behavior,
asserting `assert.deepEqual` equivalence across 10k calls.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `formatPct` (10k, en/fr/ja) | 661.90 ms | 12.69 ms | 52.18× |
| `formatAmount` (10k, all units, en/fr/ja) | 770.73 ms | 11.35 ms | 67.91× |
| `formatShortAmount` (10k, all units, en/fr/ja) | 632.47 ms | 7.49 ms | 84.41× |
| `formatResetTime` (10k, today/weekday/date) | 952.33 ms | 159.17 ms | 5.98× |
| `formatResetLabel + formatAgo` (10k, `formatCount`) | 1,818.32 ms | 676.29 ms | 2.69× |

## Gated `file:` URL parsing and threaded state in app `assistant-file-links`

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-assistant-file-links.ts`.
Gates `new URL(trimmed)` in `parseFileProtocolUrl` on a fast ASCII `file:` prefix check so
non-`file:` tokens never throw and catch `TypeError`, guards inline line-suffix regexes on
trailing digit/`)`, and threads parsed state through `classifyAssistantFileLink` and
`parseAssistantFileLink` to eliminate 5–6× redundant re-parsing, asserting `assert.deepEqual`
equivalence across 2,000 mixed tokens and all option modes.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `classifyAssistantFileLink` (2k mixed, POSIX inferred) | 28.25 ms | 4.29 ms | 6.59× |
| `classifyAssistantFileLink` (2k mixed, explicit+decode) | 19.35 ms | 4.78 ms | 4.05× |
| `parseAssistantFileLink` (2k mixed, POSIX inferred) | 21.21 ms | 7.98 ms | 2.66× |
| `parseAssistantFileLink` (2k mixed, Windows workspace) | 39.34 ms | 8.62 ms | 4.57× |
| `parseFileProtocolUrl` (2k mixed) | 9.46 ms | 0.41 ms | 23.21× |
| `parseInlinePathToken` (2k mixed) | 0.91 ms | 0.58 ms | 1.57× |

## Sticky HTML scanning and offset-based table stabilization in app `streaming-stabilize`

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-markdown-stabilize.ts`.
Replaces `source.slice(i)` + non-sticky regex in `scanHtmlToken`/`isKnownHtmlTagPrefixAt`
with sticky `/y` `COMPLETE_HTML_TAG_RE` and `charCodeAt` checks (`O(B²)` → `O(B)`), operates
directly on `source` offsets in `collectTrailingTableLines`/`stabilizeTrailingTable`/`splitTableCells`,
and lazily allocates `lineContentStarts` `Map` only when `contentOffset !== line.start`,
asserting per-frame `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `<T>`-heavy TS prose (60 sentences, step=32, 290 frames) | 164.46 ms | 74.89 ms | 2.20× |
| 150-row streaming GFM table (step=16, 396 frames) | 19.53 ms | 12.82 ms | 1.52× |
| 60-line plain paragraph (`quoteDepth=0`, step=24, 290 frames) | 118.40 ms | 56.98 ms | 2.08× |
| Mixed TS generics + 80-row table + paragraphs (step=24, 443 frames) | 123.32 ms | 54.37 ms | 2.27× |

## Zero-alloc plain-text fast path and prefix-cursor CSI scanner in `TerminalInputModeTracker`

Run `bun benchmarks/protocol-terminal-input-mode.ts`.
Adds a zero-allocation plain-text fast path (`pending.length === 0 && text.indexOf("\x1b[") === -1`),
avoids `getState()` allocation in `supportsModifiedEnter()`, and replaces global regex
`CSI_INPUT_MODE_SEQUENCE.exec(text)`, `tail` slicing, `params.split(";")`, and `new Set()`
with 1-byte SIMD `indexOf` prefix cursors (`?`, `>`, `=`, `<`) + direct `charCodeAt` integer
param parsing and O(1) Kitty stack pop, asserting `assert.deepEqual` equivalence across
10,000 × 4,096 B PTY chunks.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Plain PTY output (no CSI) | 66.69 ms | 1.79 ms | 37.34× |
| Dense SGR logs (no mode changes) | 90.74 ms | 12.68 ms | 7.16× |
| Mixed SGR + input modes + splits | 306.53 ms | 39.58 ms | 7.74× |

## O(1) head-cursor `SessionEventQueue` in server `AgentManager`

Run `./paseo/node_modules/.bin/tsx benchmarks/server-agent-manager-queue.ts`.
Replaces `SessionEventQueueItem[]` `.shift()` in `pumpSessionEventQueue` and
`takeProviderSubagentTimelineBatch` with an O(1) head-cursor `SessionEventQueue` clearing
consumed slots for GC and compacting when `head >= 1024 && head * 2 >= items.length`,
preserving exact dispatch order and 256-item batch grouping (`assert.deepEqual` verified).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 1k queued (mixed stream + subagent) | 0.252 ms | 0.250 ms | 1.0× |
| 10k queued (mixed stream + subagent) | 1.443 ms | 0.639 ms | 2.3× |
| 50k queued (mixed stream + subagent) | 225.419 ms | 5.003 ms | 45.1× |
| 50k queued (subagent timeline bursts) | 231.723 ms | 3.794 ms | 61.1× |

## Structural snapshot equality in server `WorkspaceGitService`

Run `bun benchmarks/server-workspace-git-snapshot.ts`.
Replaces `JSON.stringify(snapshot)` fingerprinting on `WorkspaceGitTarget` with
`lastEmittedSnapshot` + monotonic `snapshotRevision` and zero-allocation structural equality
`sameWorkspaceGitRuntimeSnapshot(a, b)` covering all `git`, `forge`, `forgeSpecific`, and
`forgeWeb` fields with `===` reference fast paths, asserting `assert.deepEqual` equivalence
across 10,000 `rememberSnapshot` calls.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Unchanged deep-clone (20 / 50 / 100 checks) | 172.33 / 467.57 / 860.35 ms | 16.49 / 34.58 / 65.35 ms | 10.5× / 13.5× / 13.2× |
| Mixed 10% changed (20 / 50 / 100 checks) | 145.73 / 490.92 / 816.67 ms | 12.97 / 27.89 / 52.66 ms | 11.2× / 17.6× / 15.5× |
| Git-only shared forge (20 / 50 / 100 checks) | 151.17 / 464.26 / 859.66 ms | 0.67 / 0.66 / 0.67 ms | 225.1× / 708.2× / 1,279.8× |

## O(1) log ring buffer and chunk-array output capture in server `PluginRuntime`

Run `bun benchmarks/server-plugin-runtime-logs.ts`.
Adds a direct single-chunk line decode fast path in `PluginOutputCapture.write()` plus
`Buffer[]` + `pendingBytes` chunk-array accumulation replacing `O(C²)` `Buffer.concat`,
skips redundant `Buffer.from` truncation when `Buffer.byteLength <= MAX_LOG_LINE_BYTES`,
replaces `tail.entries.shift()` with an O(1) fixed-size ring buffer, and hoists
`PLUGIN_ID_COLLATOR`, asserting `assert.deepEqual` equivalence across all scenarios.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Batched 50k lines (stdout/stderr + CRLF) | 205.88 ms | 45.99 ms | 4.48× |
| Fragmented 5k lines × 26 chunks (130k chunks) | 148.24 ms | 48.06 ms | 3.08× |
| Mixed 50k lines + UTF-8 + >16 KiB overflow | 254.59 ms | 55.05 ms | 4.62× |

## Indexed timeline subscriptions and top-K `fetchAgents` in server `Session`

Run `bun benchmarks/server-session-hotpaths.ts`.
Adds secondary index `timelineSubscriptionsByAgentId` + `subscribedSources` `Set` to
`forwardAgentStream` and rewind broadcasts (`O(S + C·S)` → `O(S_agent + C)`), bounded
top-K max-heap `selectTopKEntries` for `listSortedFetchAgentsEntries` (`O(M log M)` →
`O(M log K)`), `Set`-based `handleProjectMutationForSubscription` (`O(W²)` → `O(W)`),
and cached `Intl.Collator` + single-pass `selectWorkspaceMarkUnreadCandidate` for
`workspace.mark_unread` (`O(N log N)` → `O(N)`), asserting `assert.deepEqual` equivalence.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `forwardAgentStream` (S=200, C=80) | 38.02 ms | 2.17 ms | 17.5× |
| `forwardAgentStream` (S=500, C=200) | 230.09 ms | 2.00 ms | 114.8× |
| `listSortedFetchAgents` (M=2,000, K=20) | 0.68 ms | 0.08 ms | 8.8× |
| `listSortedFetchAgents` (M=10,000, K=50) | 4.11 ms | 0.22 ms | 18.9× |
| `handleProjectMutation` (W=500) | 3.76 ms | 0.51 ms | 7.4× |
| `handleProjectMutation` (W=2,000) | 46.98 ms | 1.72 ms | 27.4× |
| `workspace.mark_unread` (N=500) | 0.42 ms | 0.18 ms | 2.3× |
| `workspace.mark_unread` (N=2,000) | 1.57 ms | 0.61 ms | 2.6× |

## Precompiled icon patterns and Set-indexed lookups in server `project-icon`

Run `node --experimental-strip-types benchmarks/server-project-icon.ts`.
Precompiles `ICON_PATTERNS` into `COMPILED_ICON_PATTERNS` (with a bounded cache for
custom patterns): exact filenames (`kind: "exact"`), single-`*` globs as zero-regex
`{ prefix, suffix, minLen }` prefix/suffix checks, and cached `RegExp` fallback for
multi-`*` patterns. `collectIconCandidatePaths` lazily builds a `Set<string>` of
directory entries once for O(1) exact lookups while preserving exact pattern-then-entry
candidate order (`assert.deepEqual` verified across 100 calls, median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Miss (200 / 500 / 1,000 entries) | 102.65 / 268.59 / 505.25 ms | 2.30 / 5.84 / 12.40 ms | 44.7× / 46.0× / 40.7× |
| Exact hit (200 / 500 / 1,000 entries) | 106.74 / 317.32 / 614.31 ms | 2.77 / 6.26 / 13.33 ms | 38.6× / 50.7× / 46.1× |
| Wildcard hit (200 / 500 / 1,000 entries) | 112.13 / 267.04 / 534.25 ms | 2.66 / 6.26 / 13.29 ms | 42.2× / 42.7× / 40.2× |
| Priority tie (200 / 500 / 1,000 entries) | 110.55 / 263.58 / 518.50 ms | 3.16 / 6.77 / 13.81 ms | 35.0× / 39.0× / 37.6× |

## Single-pass reusable Buffer and fast-path slice in server `unquoteGitPath`

Run `bun benchmarks/server-git-quoted-path.ts`.
Adds a zero-allocation `value.indexOf("\\", 1) === -1` fast path returning
`value.slice(1, end)` when no escapes exist, and replaces `matchAll` + per-segment
`Buffer.from`/`Buffer.concat` with a single-pass `charCodeAt` loop writing into a
reusable scratch `Buffer` (4 KiB initial, capped at 64 KiB reusable) with direct octal
arithmetic and UTF-8 encoding (`assert.deepEqual` verified across 1,000 paths × 50 reps,
median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Mixed (1,000 paths × 50) | 281.42 ms | 15.29 ms | 18.4× |
| Quoted plain (1,000 paths × 50) | 170.81 ms | 4.57 ms | 37.4× |
| Octal CJK + emoji (1,000 paths × 50) | 709.30 ms | 37.57 ms | 18.9× |
| Mixed UTF-8 + escapes (1,000 paths × 50) | 434.30 ms | 32.93 ms | 13.2× |

## O(1) ring buffer and cursor-offset delta compaction in server `WorkspaceLabelSequence`

Run `bun benchmarks/server-workspace-label-sequence.ts`.
Replaces `journal.shift()` with a fixed-capacity circular ring buffer (`O(1)` overwrite,
skipping subscriber event allocation when `subscribers.size === 0`), adds an O(1)
head-cursor short-circuit (`cursor.afterSeq === headSeq`), an O(1) single-delta fast
path, and ring-offset iteration over only the `Δ` delta entries with lazily cached
lowercase keys (`assert.deepEqual` verified, median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `publish` ×50k (`limit=256`) | 7.76 ms | 1.26 ms | 6.2× |
| `publish` ×50k (`limit=1024`) | 6.92 ms | 1.61 ms | 4.3× |
| `synchronize` head cursor (Δ=0, ×50k) | 91.53 ms | 14.56 ms | 6.3× |
| `synchronize` 1-delta (Δ=1, ×50k) | 111.19 ms | 15.70 ms | 7.1× |
| `synchronize` small delta (Δ=8, ×20k) | 82.15 ms | 41.53 ms | 2.0× |
| `synchronize` full window (Δ=256, ×5k) | 379.30 ms | 203.13 ms | 1.9× |

## Cached `Intl.DateTimeFormat` and precomputed `nextRunTime` in app `agent-heartbeats`

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-agent-heartbeats.ts`.
Adds bounded (max 32 entries) locale-keyed `Intl.DateTimeFormat` caches in
`formatHeartbeatRunTime` (with a separate `undefined` default-locale slot) and rewrites
`selectAgentHeartbeats` with a 0/1-match fast path, O(M) `Date.parse` precomputation via
decorated sort, and cached `Intl.Collator` (`compareText`) for `createdAt` tie-breaks
(`assert.deepEqual` verified).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `selectAgentHeartbeats` (200 calls, 400 → 100 matches) | 63.90 ms | 13.39 ms | 4.77× |
| `selectAgentHeartbeats` tie-heavy (200 calls, 400 → 200 matches) | 93.74 ms | 27.62 ms | 3.39× |
| `formatHeartbeatRunTime` (10,000 calls, single locale `en`) | 676.92 ms | 18.70 ms | 36.20× |
| `formatHeartbeatRunTime` (10,000 calls, rotating `en`/`fr`/`ja`) | 4,268.68 ms | 22.20 ms | 192.27× |

## Hoisted `TextEncoder`/`TextDecoder` and zero-copy `Buffer` decode in client transport utils

Run `bun benchmarks/client-transport-utils.ts`.
Hoists lazily-initialized module-level `TextDecoder` and `TextEncoder` singletons,
adds a direct `Buffer.isBuffer(data) ? data.toString("utf8")` fast path in
`decodeMessageData`, replaces `new Uint8Array(...)` + `Buffer.from(view)` full payload
copies with zero-copy `Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("utf8")`,
and reuses the shared `TextEncoder` in `encodeUtf8String` (`assert.deepEqual` verified).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `decodeMessageData` Buffer 4 KiB (10,000×) | 27.90 ms | 12.70 ms | 2.20× |
| `decodeMessageData` Uint8Array slice 4 KiB (10,000×) | 72.76 ms | 60.07 ms | 1.21× |
| `decodeMessageData` DataView slice 4 KiB (10,000×) | 70.78 ms | 59.61 ms | 1.19× |
| `decodeMessageData` Buffer 64 KiB (2,000×) | 228.52 ms | 169.83 ms | 1.35× |
| `decodeMessageData` browser Uint8Array 4 KiB (2,000×) | 12.47 ms | 11.13 ms | 1.12× |
| `encodeUtf8String` short JSON (25,000×) | 9.34 ms | 3.85 ms | 2.43× |
| `encodeUtf8String` 4 KiB UTF-8 (5,000×) | 20.78 ms | 18.28 ms | 1.14× |

## Single-pass sparse path-trie pruning in protocol `unknown-variants`

Run `bun benchmarks/protocol-unknown-variants.ts`.
Replaces the `O(N × K)` reverse `removeAt` loop and `JSON.stringify(element.map(String))`
deduplication in `safeParseSkippingUnknownVariants` with a structural `PathTrieNode` and
single-pass `O(N + K)` `pruneAndCollect` traversal, plus single-slice `lastArrayDepth`
tracking in `locate`, preserving exact document-ordered `skipped` paths and full input
immutability (`assert.deepEqual` verified, median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Flat N=5k, K=500 unknown (fast AOT-style) | 29.52 ms | 0.67 ms | 44.20× |
| Flat N=5k, K=500 unknown (Zod schema) | 44.82 ms | 8.10 ms | 5.53× |
| Nested N=5k, K=500 (250 outer + 250 inner, fast) | 25.96 ms | 1.06 ms | 24.55× |
| Nested N=5k, K=500 (250 outer + 250 inner, Zod) | 41.62 ms | 11.57 ms | 3.60× |
| Flat N=5k, K=0 valid happy path (fast) | 0.11 ms | 0.11 ms | 1.04× |

## O(L) cursor scan and direct validation in server `agent-messages/envelope`

Run `bun benchmarks/server-agent-message-envelope.ts`.
Replaces per-message prefix slicing, trailing-newline regexes, `messages.unshift()`, and
per-message Zod `safeParse` in `parseMarkedMessages` with an integer `end` cursor,
`lastIndexOf` marker scanning, `push` + `reverse()`, fast-path `unescapeXml`, and direct
attribute/`MarkedSource` validation (`O(M² + M·L) → O(L)`, `assert.deepEqual` verified,
median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Single mixed parse (×5k) | 39.94 ms | 11.85 ms | 3.4× |
| Batch M=50 mixed (×200) | 218.55 ms | 21.49 ms | 10.2× |
| Batch M=500 mixed plain (×20) | 1,595.87 ms | 21.38 ms | 74.7× |
| Batch M=500 mixed XML-escaped (×20) | 1,789.50 ms | 28.77 ms | 62.2× |

## Zero-reencode canonical base64 and hoisted `TextDecoder` in server `jsonl-frame-decoder`

Run `bun benchmarks/server-jsonl-frame-decoder.ts`.
Replaces `bytes.toString("base64") !== data` throwaway re-encoding in `chunkBytes` with
O(1) length/padding/trailing-bit validation using a 128-entry ASCII lookup table plus
native SIMD ASCII and single-pass decode-length checks, hoists `fatalUtf8Decoder`, and
passes `assembly.byteLength` to `Buffer.concat` (`assert.deepEqual` verified, median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `chunkBytes` valid 16 MiB (64 × 256 KiB) | 53.37 ms | 7.10 ms | 7.51× |
| `chunkBytes` valid 64 MiB (256 × 256 KiB) | 124.29 ms | 53.93 ms | 2.30× |
| `chunkBytes` invalid (128 × 256 KiB) | 79.18 ms | 35.39 ms | 2.24× |
| Decode 16 MiB V2 frame (64 chunks) | 73.73 ms | 50.81 ms | 1.45× |
| Decode 32 MiB V2 frame (128 chunks) | 174.75 ms | 127.80 ms | 1.37× |
| Decode 64 MiB V2 frame (256 chunks) | 331.48 ms | 246.09 ms | 1.35× |
| Decode 128 invalid 256 KiB chunks | 152.18 ms | 107.63 ms | 1.41× |

## SIMD newline scan and windowed active-chain reads in server `omp/history`

Run `bun benchmarks/server-omp-history.ts`.
Reuses a single 64 KiB read buffer with SIMD `indexOf(10, start)` newline scanning in
`readOmpLines`, records `{ offset, length }` in Pass 1 so Pass 2 reads only the selected
active entry chain in coalesced bounded 64 KiB sequential windows (skipping abandoned
branches), and hoists role/control `Set`s (`assert.deepEqual` verified, median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 20 MB branching default leaf (695/13,186 active) | 564.85 ms | 134.74 ms | 4.19× |
| 20 MB branching mid-file explicit branch | 350.83 ms | 117.90 ms | 2.98× |
| 16 MB multi-chunk UTF-8 + CRLF default leaf | 362.89 ms | 118.41 ms | 3.06× |

## Single `getLine` and shared frozen blank cells in app native terminal viewport

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-terminal-viewport.ts`.
Eliminates duplicate `terminal.buffer.active.getLine(bufferRow)` calls in
`extractBufferWindow`, pre-sizes row and cell arrays, short-circuits default-styled cells
via `cell.isAttributeDefault()`, and returns a shared frozen 12-field `DEFAULT_BLANK_CELL`
for default-styled empty/space width-1 cells (`assert.deepEqual` verified across 50×200
viewports, median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 50×200 mixed ANSI + plain + blank | 36.25 ms | 20.80 ms | 1.74× |
| 50×200 mostly plain + blank padding | 37.35 ms | 21.57 ms | 1.73× |
| 50×200 dense ANSI + attributes | 40.59 ms | 25.56 ms | 1.59× |
| 50×200 scrollback `getBufferWindow` | 35.54 ms | 19.32 ms | 1.84× |

## Direct structural validators and fast-reject in server `claude/task-notification-tool-call`

Run `bun benchmarks/server-claude-task-notification.ts`.
Replaces all hot-path Zod `.safeParse()` / `.parse()` calls in
`claude/task-notification-tool-call.ts` with direct structural validators preserving exact
field validation, passthrough fields, `origin` `.catch(undefined)` semantics, and strict
array block rejection; adds fast-reject checks on `entry.type` / `subtype` /
`<task-notification>` marker; and precompiles module-level tag/signature regexes
(`assert.deepEqual` verified across 25,000 mixed transcript records, median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `assignTaskNotificationReplayIds` (25k mixed records) | 117.82 ms | 27.65 ms | 4.26× |
| `mapTaskNotificationUserContentToToolCall` (25k mixed records) | 313.70 ms | 4.39 ms | 71.53× |
| `readTaskNotificationOutcomeFromHistoryRecord` (25k mixed records) | 66.62 ms | 2.50 ms | 26.60× |

## Single-pass line scanner and direct validators in server `pi/transcript`

Run `bun benchmarks/server-pi-transcript.ts`.
Replaces multi-pass `split("\n").filter().map()`, O(N) `records.shift()`, per-entry object
spreads, and per-line/per-message Zod parsing in `readPiTranscript` with a single-pass
`indexOf("\n", pos)` line scanner, direct tree construction in `byId`, in-place `null`
visited marking for cycle detection, and exact structural validators matching all Zod v4
record/message/content-block schemas (`assert.deepEqual` verified across all 4 scenarios,
median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| v3 branching 5k lines | 43.14 ms | 13.45 ms | 3.21× |
| v3 branching 10k lines | 79.25 ms | 25.04 ms | 3.17× |
| v3 branching 20k lines | 190.94 ms | 58.19 ms | 3.28× |
| v1 legacy linear 10k lines | 76.31 ms | 19.84 ms | 3.85× |

## Direct O(1) dispatch and zero-Zod parsers in server `claude/tool-call-detail-parser`

Run `bun benchmarks/server-tool-call-detail-parser.ts`.
Adds zero-Zod structural parsers in `tool-call-detail-primitives.ts` and replaces
`ClaudeToolEnvelopeSchema.safeParse`, the 35-branch Zod `discriminatedUnion`, and the
double-`safeParse` awaiting-arguments retry in `claude/tool-call-detail-parser.ts` with
O(1) `Map` dispatch and single-pass awaiting fallback (`assert.deepEqual` verified across
all tool branches and edge cases, median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Partial streaming `input: {}` (10k) | 317.50 ms | 1.15 ms | 276.7× |
| Complete tool calls all branches (10k) | 154.59 ms | 7.74 ms | 20.0× |
| Mixed partial + complete (10k) | 240.73 ms | 4.99 ms | 48.3× |
| Unknown / MCP tools (10k) | 325.88 ms | 0.32 ms | 1,030.8× |

## Zero-Zod exact structural validators in app `replica-cache` hydration

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-replica-cache-hydrate.ts`.
Replaces recursive Zod `strictObject` / `discriminatedUnion` / `.refine()` validation in
`parseStoredPayload` with zero-allocation exact structural validators in
`stored-payload-validators.ts` (exact strict key-count checks, ISO-8601 UTC datetime and
safe-integer checks, copy-on-write stripping/defaults/catch for nested non-strict protocol
sub-objects, and removal of runtime Zod schema construction from `replica-cache/index.ts`,
`assert.deepEqual` verified, median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `agents` ×2,000 (`JSON.parse` + validate) | 64.85 ms | 15.29 ms | 4.2× |
| `workspaces` ×2,000 (`JSON.parse` + validate) | 52.34 ms | 23.88 ms | 2.2× |
| `projects` ×2,000 (`JSON.parse` + validate) | 4.72 ms | 2.33 ms | 2.0× |
| `timelines` 200×50 items = 10k items | 76.41 ms | 26.10 ms | 2.9× |
| `timelines` 2,000×10 items = 20k items | 141.41 ms | 52.63 ms | 2.7× |
| Mixed cold-start 8k rows (`JSON.parse` + validate) | 383.19 ms | 104.73 ms | 3.7× |
| Mixed cold-start 8k rows (validate-only) | 221.25 ms | 19.85 ms | 11.1× |

## O(1) dispatch and zero-Zod validators in server Codex app-server notifications

Run `bun benchmarks/server-codex-notifications.ts`.
Replaces the 57-branch linear `CodexNotificationSchema.parse({ method, params })` scan in
`codex-app-server-agent.ts` with `parseCodexNotification(method, params)` using direct inline
fast paths for high-frequency streaming deltas (`item/agentMessage/delta`,
`item/reasoning/summaryTextDelta`, `codex/event/exec_command_output_delta`), an O(1)
null-prototype dispatch table (`CODEX_NOTIFICATION_HANDLERS`) of zero-Zod structural
validators matching Zod v4 semantics, and deferred `toObjectRecord(params)` (`assert.deepEqual`
verified across all 40 valid/unknown/invalid samples, median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `item/agentMessage/delta` (20k) | 424.01 ms | 0.83 ms | 512.8× |
| `item/reasoning/summaryTextDelta` (20k) | 463.43 ms | 0.72 ms | 646.9× |
| `codex/event/exec_command_output_delta` (20k) | 1,239.87 ms | 2.84 ms | 436.8× |
| Mixed all 28 known notifications (20k) | 1,303.41 ms | 2.51 ms | 520.0× |
| Unknown + invalid notifications (20k) | 1,652.88 ms | 1.10 ms | 1,500.0× |

## O(1) dispatch and zero-Zod parsers in server Codex and OpenCode tool-call detail parsers

Run `bun benchmarks/server-codex-opencode-tool-detail.ts`.
Replaces the 17-branch `CodexToolDetailPass2Schema` (`z.union`), `CodexToolEnvelopeSchema`,
`CodexLooseEditOutputSchema`, `CodexSpeakToolDetailSchema`, 18-branch
`OpencodeKnownToolDetailSchema` (`z.union`), OpenCode input/output/grep/patch schemas, and
`OpencodeRawToolCallSchema` with O(1) tool-name `switch` dispatch and direct zero-Zod
structural extractors reusing `tool-call-detail-primitives.ts` (`assert.deepEqual` verified
across all Codex and OpenCode known/partial/unknown/edge/mapper cases, median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Codex known tools (2k) | 214.28 ms | 2.12 ms | 100.9× |
| Codex partial streaming (2k) | 415.32 ms | 0.23 ms | 1,787.5× |
| Codex unknown / MCP tools (2k) | 718.73 ms | 0.20 ms | 3,525.7× |
| OpenCode known tools (2k) | 191.12 ms | 3.06 ms | 62.4× |
| OpenCode partial streaming (2k) | 638.85 ms | 0.25 ms | 2,604.7× |
| OpenCode unknown / edge tools (2k) | 1,014.36 ms | 0.34 ms | 3,023.2× |
| OpenCode `mapOpencodeToolCall` (2k) | 326.69 ms | 2.64 ms | 123.7× |

## O(1) length fast paths and native Buffer.byteLength in highlight source budget

Run `bun benchmarks/highlight-source-budget.ts`.
Adds O(1) UTF-16 length fast paths (`code.length * 3 <= maxBytes` → `false`,
`code.length > maxBytes` → `true`), native `Buffer.byteLength(code, "utf8")` for the middle
range (with a zero-overhead guard for Bun lone-surrogate accounting via
`byteLength * 2 - code.length <= maxBytes`), and a zero-allocation `charCodeAt` early-exit
fallback `utf8ExceedsBudget` in `budgeted-highlighter.ts` (exact boolean equivalence verified
across 18 cases, cap = 786,432 bytes).

| Scenario | Before | After | Speedup | Fallback | Fallback Speedup |
| --- | ---: | ---: | ---: | ---: | ---: |
| 50 KB ASCII (O(1) ≤ cap/3) | 628.62 µs | 13.1 ns | 48,000.3× | 152.30 µs | 4.1× |
| 204 KB ASCII (O(1) ≤ cap/3) | 2.50 ms | 16.8 ns | 148,840.2× | 621.21 µs | 4.0× |
| 510 KB ASCII (middle range) | 6.23 ms | 11.79 µs | 528.5× | 1.57 ms | 4.0× |
| 510 KB multi-byte UTF-8 (middle) | 7.52 ms | 49.49 µs | 151.9× | 1.01 ms | 7.5× |
| 510K-unit multi-byte > cap (middle) | 9.32 ms | 51.73 µs | 180.2× | 1.05 ms | 8.8× |
| 1 MB ASCII (O(1) > cap) | 18.0 ns | 21.7 ns | 0.8× | 2.35 ms | 0.0× |

## Native Buffer base64 and zero-copy ArrayBuffer paths in relay base64 and NaCl crypto

Run `bun benchmarks/relay-base64-crypto.ts`.
Feature-detects native `Buffer` via `globalThis` for SIMD base64 encode/decode in
`packages/relay/src/base64.ts` and `crypto.ts` while preserving the `base64-js` fallback for
browser/Workers, returns exact-sized owned `ArrayBuffer`s with zero copy, hoists
`TextEncoder` to a module-level singleton, and uses zero-copy `subarray` slices for `nonce`
and `ciphertext` in `decrypt()` (byte-for-byte `assert.deepEqual` verified across all sizes,
paired median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `base64 encode` 1 KB (×5,000) | 212.74 ms | 4.18 ms | 50.92× |
| `base64 decode` 1 KB (×5,000) | 31.29 ms | 8.16 ms | 3.83× |
| `base64 encode` 64 KB (×400) | 1,258.44 ms | 23.70 ms | 53.11× |
| `base64 decode` 64 KB (×400) | 131.46 ms | 12.63 ms | 10.41× |
| `base64 encode` 1 MB (×25) | 1,237.07 ms | 21.54 ms | 57.42× |
| `base64 decode` 1 MB (×25) | 134.55 ms | 16.72 ms | 8.05× |
| NaCl roundtrip 1 KB (×2,000) | 86.69 ms | 83.79 ms | 1.03× |
| NaCl roundtrip 64 KB (×200) | 480.04 ms | 443.14 ms | 1.08× |
| NaCl roundtrip 1 MB (×20) | 685.42 ms | 667.25 ms | 1.03× |
| NaCl roundtrip string ~1 KB (×2,000) | 85.01 ms | 80.97 ms | 1.05× |

## Zero-Zod structural validators in protocol terminal binary frame decoding

Run `bun benchmarks/protocol-terminal-binary-decode.ts`.
Replaces `TerminalStateSchema.safeParse` and `TerminalStreamResizeSchema.safeParse` in
`packages/protocol/src/binary-frames/terminal.ts` with exact zero-Zod structural validators
matching Zod v4 semantics (including `.strip()` unknown-key stripping and a zero-allocation
`for...in` fast path reusing freshly `JSON.parse`'d `TerminalCell` objects when no unknown
keys exist, `assert.deepEqual` verified across all valid/invalid/unknown-key cases, paired
median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Snapshot 24×80 (100×, 52.5 KiB) | 167.35 ms | 56.39 ms | 2.97× |
| Snapshot 50×200 + 1,000 scrollback (5×, 5.58 MiB) | 1,074.96 ms | 319.24 ms | 3.37× |
| Snapshot 24×80 unknown-key strip (100×) | 177.95 ms | 69.30 ms | 2.57× |
| Resize frames (10k) | 10.50 ms | 5.01 ms | 2.09× |


## Zero-Zod structural validators in plugin provider events and ACP JSON values

Run `bun benchmarks/plugin-acp-event-validation.ts`.
Adds zero-clone `isJsonValue` (matching Zod v4 `z.json()` semantics) and direct structural
dispatch-table validators (`tryParseProviderEvent` / `parseStrictProviderEvent`) covering all
20 `ProviderEvent` variants, 9 `timeline.item` types, and 11 `toolCallDetail` types with exact
`.strip()` and fallback-to-Zod error parity (`assert.deepEqual` verified across all 5,000 events
and 500 payloads, paired median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `parseProviderEvent` (5,000 mixed/timeline) | 24.22 ms | 1.93 ms | 12.6× |
| `parseStrictProviderEvent` / `emit` (5,000) | 23.19 ms | 1.19 ms | 19.4× |
| `jsonValue` (500 × 4.3 KB payloads) | 86.17 ms | 2.77 ms | 31.2× |
| `jsonRecord` (500 × 4.3 KB payloads) | 89.54 ms | 2.77 ms | 32.3× |

## Horizon-bounded markdown math and block scanner

Run `bun benchmarks/app-markdown-math-scan.ts`.
Eliminates O(N²) rescanning and per-line slicing in `packages/app/src/components/markdown/block-scan.ts`
and `math.ts` using `indexOf("\n")` + charCode block classifiers, per-scan failed-horizon tracking
for unclosed backticks/math/HTML comments/images, monotonic pipe and close-bracket cursors, and lazy
prefix flushing in `adaptMarkdownMath` (`assert.deepEqual` verified across all scenarios, paired median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `<` heavy (67,632 chars) · `adaptMarkdownMath` | 3.65 ms | 1.22 ms | 3.00× |
| `<` heavy (67,632 chars) · `scanMarkdownMath` | 3.52 ms | 1.08 ms | 3.26× |
| `<` heavy (67,632 chars) · `findBlockMathSpans` | 3.61 ms | 1.09 ms | 3.32× |
| Unclosed delimiters (35,659 chars) · `adaptMarkdownMath` | 239.67 ms | 1.67 ms | 143.29× |
| Unclosed delimiters (35,659 chars) · `scanMarkdownMath` | 240.00 ms | 1.31 ms | 182.92× |
| Unclosed delimiters (35,659 chars) · `findBlockMathSpans` | 239.52 ms | 1.13 ms | 212.72× |
| Currency `$` prose (157,890 chars) · `adaptMarkdownMath` | 6.81 ms | 3.47 ms | 1.96× |
| Currency `$` prose (157,890 chars) · `scanMarkdownMath` | 8.65 ms | 2.80 ms | 3.10× |
| Currency `$` prose (157,890 chars) · `findBlockMathSpans` | 7.50 ms | 1.75 ms | 4.29× |
| Real math+code streaming doc (12,926 chars, 101 frames, all 3 scanners) | 105.19 ms | 53.28 ms | 1.97× |

## Visible-row selection clamping and ASCII wrap fast paths in diff-document canvas

Run `bun run --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-diff-document-canvas.ts`.
Adds `visibleRowRange` clamping to `selectionRectangles` / `selectedCellRanges` (wired from
`paintWebViewport` → `paintSelection`) and pure-ASCII fast paths with per-measurer `Float64Array`
width caching and single-pass O(N) additive wrapping in `segmentGraphemes` / `measureFragments`
(`assert.deepEqual` verified across all scenarios, paired median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `selectionRectangles` (10k selected rows, 40 visible rows, 10 frames/iter) | 86.821 ms | 0.348 ms | 249.5× |
| `measureFragments` (60 wrapped long ASCII lines, default `{ measure }`) | 29.432 ms | 1.722 ms | 17.1× |
| `measureFragments` (60 wrapped long ASCII lines, web-like measurer) | 26.458 ms | 4.577 ms | 5.8× |
| `measureFragments` (40 wrapped long Unicode+emoji+ligature lines, web-like measurer) | 20.685 ms | 19.481 ms | 1.1× |

## Zero-allocation fast-reject and indexOf scanning in server tool-call output normalizers

Run `bun benchmarks/server-tool-call-output-normalizers.ts`.
Replaces full-string `replace`/`split` scans in `extractCodexShellOutput` and
`stripReadLineNumberGutter` (`packages/server/src/server/agent/providers/tool-call-mapper-utils.ts`)
with zero-allocation charCode + `indexOf("\n")` fast-reject paths and single-pass `indexOf`
scanning (`assert.deepEqual` verified across all scenarios and 29 edge cases, paired median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `extractCodexShellOutput` non-match 50 KB (×200) | 8.68 ms | 0.040 ms | 214.7× |
| `extractCodexShellOutput` non-match 1 MB (×20) | 14.84 ms | 0.008 ms | 1,820.9× |
| `extractCodexShellOutput` chunk-id 50 KB (×200) | 12.00 ms | 0.616 ms | 19.5× |
| `extractCodexShellOutput` chunk-id 1 MB (×20) | 25.46 ms | 0.553 ms | 46.0× |
| `stripReadLineNumberGutter` non-match 50 KB (×200) | 5.23 ms | 0.034 ms | 156.0× |
| `stripReadLineNumberGutter` non-match 1 MB (×20) | 11.51 ms | 0.008 ms | 1,490.0× |
| `stripReadLineNumberGutter` guttered 50 KB (×100) | 26.78 ms | 11.482 ms | 2.3× |
| `stripReadLineNumberGutter` guttered 1 MB (×10) | 50.36 ms | 19.852 ms | 2.5× |

## O(N) indexed reconciliation in app timeline prompt-window and canonical stream merges

Run `bun benchmarks/app-timeline-reconcile.ts`.
Replaces quadratic array scanning and per-item slicing in `reconcilePromptWindowItems` and
`replaceWithCanonicalStream` (`packages/app/src/types/stream.ts` and
`packages/app/src/timeline/session-stream-reducers.ts`) with `createCanonicalUserMessageIndex`,
lazy O(1) lifecycle/projected-row index maps, copy-on-write lane buffers, and single-pass
compaction (`assert.deepEqual` and immutability verified across all sizes, paired median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `reconcilePromptWindowItems` (N=500) | 52.82 ms | 5.19 ms | 10.2× |
| `reconcilePromptWindowItems` (N=2,000) | 323.16 ms | 5.54 ms | 58.4× |
| `reconcilePromptWindowItems` (N=5,000) | 1,967.92 ms | 11.84 ms | 166.2× |
| `replaceWithCanonicalStream` (N=500) | 3.19 ms | 1.71 ms | 1.9× |
| `replaceWithCanonicalStream` (N=2,000) | 35.29 ms | 3.53 ms | 10.0× |
| `replaceWithCanonicalStream` (N=5,000) | 146.23 ms | 6.09 ms | 24.0× |

## Zero-Zod structural validators and gated error scan in OMP and Pi tool-call mappers

Run `bun run benchmarks/server-omp-pi-tool-mappers.ts`.
Replaces Zod `safeParse` on hot paths in `packages/server/src/server/agent/providers/omp/tool-call-detail.ts`
and `pi/tool-call-mapper.ts` with direct zero-Zod structural validators (preserving exact shapes,
null-arg omission, finite-number checks, text-block key stripping, unknown-block passthrough, and
lazy copy-on-image in `splitPiToolResultImages`), gates `toolFailureMessage(result)` behind `isError`
in `omp/message-history.ts`, and replaces `.split("\n").find(...)` with an `indexOf("\n")` first-line
scanner (`assert.deepEqual` verified across all cases, paired median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| OMP tool-call parse+resolve+detail (12 cases × 2,000) | 143.19 ms | 7.76 ms | 18.44× |
| Pi tool-call parse+splitImages+detail (12 cases × 2,000) | 386.98 ms | 8.51 ms | 45.49× |
| OMP `toolFailureMessage` on large error output (200×) | 269.33 ms | 170.37 ms | 1.58× |
| `OmpHistoryMapper.mapMessages` (40 tool calls incl. 3 MB non-error outputs, 10×) | 1,093.21 ms | 36.21 ms | 30.19× |

## Cursor-based indexOf scanning in server unified diff parser and Git patch loader

Run `bun run benchmarks/server-unified-diff-parse.ts`.
Replaces `/^diff --git /m` regex splitting, `.split("\n")`, and full-section `.includes()` scans in
`packages/server/src/server/utils/diff-highlighter.ts` and `packages/server/src/server/diff/patches.ts`
with cursor-based `indexOf("\n")` / `indexOf("\ndiff --git ")` scanning, header-only file-mode checks,
charCode hunk-header parsing, zero-allocation `parseDiffHeaderPath`, and UTF-8 byte-limit length fast
paths (`assert.deepEqual` verified across all sizes, paired median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `parseDiff` 100 KB (103 KB, ×20) | 25.61 ms | 5.18 ms | 4.95× |
| `parseDiff` 1 MB (1,028 KB, ×5) | 61.09 ms | 12.48 ms | 4.89× |
| `parseDiff` 5 MB (5,123 KB, ×1) | 75.36 ms | 12.38 ms | 6.09× |
| `Patches.load` split 100 KB (103 KB, ×50) | 28.56 ms | 4.92 ms | 5.80× |
| `Patches.load` split 1 MB (1,028 KB, ×10) | 59.68 ms | 11.48 ms | 5.20× |
| `Patches.load` split 5 MB (5,123 KB, ×3) | 92.92 ms | 15.86 ms | 5.86× |

## SIMD indexOf string scanning and charCode parsing in server Claude partial-json

Run `bun run benchmarks/server-claude-partial-json.ts`.
Replaces per-character string concatenation, tail `input.slice(index)` allocations, and regex matching
in `packages/server/src/server/agent/providers/claude/partial-json.ts` with `indexOf('"', ...)` /
`indexOf("\\", ...)` run scanning, zero-tail-slice `startsWith(..., index)` literal dispatch,
charCode number scanning with zero-allocation integer accumulation, and fast ASCII whitespace checks
(`assert.deepEqual` verified at every chunk, paired median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Write stream 10 KB (84 chunks) | 26.11 ms | 9.51 ms | 2.7× |
| Edit stream 50 KB (104 chunks) | 74.92 ms | 21.65 ms | 3.5× |
| Write unescaped 50 KB (98 chunks) | 54.98 ms | 0.28 ms | 195.3× |
| Dense literals/numbers (257 chunks) | 849.95 ms | 225.31 ms | 3.8× |

## Byte-level pre-filtering and reused read buffers in server Claude session descriptor scanners

Run `bun run benchmarks/server-claude-session-descriptor.ts`.
Adds single-pass `Buffer.indexOf('"type"')` byte-level pre-filtering before UTF-8 decoding or
`JSON.parse`, zero-copy `Buffer.subarray` single-chunk fast paths, chunk-level `"custom-title"` skip,
and reused 256 KB read buffers in `parseClaudeSessionDescriptor` and `readLastClaudeCustomTitle`
(`packages/server/src/server/agent/providers/claude/agent.ts`; `assert.deepEqual` verified across
all transcripts, paired median ms). Sub-millisecond EOF `readCustomTitle` cases remain within noise
(~0.06–0.07 ms delta) due to `fsPromises.open` fixed overhead.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `parseDescriptor` 2 MB (eof, 2.04 MB) | 8.62 ms | 4.83 ms | 1.8× |
| `readCustomTitle` 2 MB (eof, 2.04 MB) | 0.37 ms | 0.43 ms | 0.9× |
| `parseDescriptor` 2 MB (middle, 2.04 MB) | 7.49 ms | 3.69 ms | 2.0× |
| `readCustomTitle` 2 MB (middle, 2.04 MB) | 6.08 ms | 3.01 ms | 2.0× |
| `parseDescriptor` 10 MB (eof, 10.00 MB) | 31.03 ms | 18.29 ms | 1.7× |
| `readCustomTitle` 10 MB (eof, 10.00 MB) | 0.30 ms | 0.37 ms | 0.8× |
| `parseDescriptor` 10 MB (middle, 10.00 MB) | 29.75 ms | 18.30 ms | 1.6× |
| `readCustomTitle` 10 MB (middle, 10.00 MB) | 21.32 ms | 15.93 ms | 1.3× |

## O(1) monotonic delta sync and structural tool-part dedup in server OpenCode v2 timeline

Run `bun run benchmarks/server-opencode-v2-timeline.ts`.
Tracks `synced` + `pendingDelta` per text stream in `V2Timeline`
(`packages/server/src/server/agent/providers/opencode/v2/timeline.ts`) so monotonic `delta()` and
`flushStreams()` emit deltas in O(1) without O(L) `startsWith` checks or `utf16le` `Buffer`
round-trips, and replaces `JSON.stringify(part)` in `toolPart()` with zero-allocation structural
equality against a cloned snapshot (`assert.deepEqual` verified on emitted events, paired interleaved
median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `delta()` 5,000-token monotonic stream | 41.47 ms | 4.84 ms | 8.6× |
| `toolPart()` 500 unsettled polls (5 tools/poll) | 50.78 ms | 15.57 ms | 3.3× |

## Single-pass diff layout and diff-document model building in app

Run `bun run benchmarks/app-diff-layout-build.ts`.
Eliminates multi-pass intermediate allocations in `packages/app/src/utils/diff-layout.ts` and
`packages/app/src/git/diff-document/model.ts`: builds unified lines and split rows directly in a
single pass without `buildNumberedDiffHunks` intermediates or `toReviewTarget` clones, fuses
`lineSources`, `geometryLines`, and row emission into `appendNewFileRows`, hoists per-file wrap
columns and review-activity fast paths, replaces tab-counting regex with an `indexOf("\t")` loop,
and uses indexed loops in `resolveScrollAnchor` (`assert.deepEqual` verified, 21 interleaved
samples, median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `buildNumberedDiffHunks` (50×200 = 10k lines) | 2.655 ms | 1.432 ms | 1.85× |
| `buildUnifiedDiffLines` (50×200 = 10k lines) | 3.970 ms | 1.032 ms | 3.85× |
| `buildSplitDiffRows` (50×200 = 10k lines) | 5.200 ms | 1.518 ms | 3.43× |
| `buildDiffDocumentModel` unified wrapped (50×200) | 19.846 ms | 4.652 ms | 4.27× |
| `buildDiffDocumentModel` split wrapped (50×200) | 20.921 ms | 4.672 ms | 4.48× |
| `buildDiffDocumentModel` split unwrapped (50×200) | 18.103 ms | 5.676 ms | 3.19× |
| `resolveScrollAnchor` (1,000 lookups) | 6.687 ms | 2.833 ms | 2.36× |

## Direct big-endian Uint8Array codec in protocol network-tunnel

Run `bun run benchmarks/protocol-network-tunnel-codec.ts`.
Replaces per-frame `DataView` allocations in `packages/protocol/src/network-tunnel/internal/codec.ts`
with direct big-endian `Uint8Array` reads/writes, inlines header decoding to avoid `DecodedHeader`
wrapper objects and `bytes.subarray(16)` slices, and reuses a shared `EMPTY_BYTES` singleton for
empty control/data payloads (`assert.deepEqual` byte-for-byte wire and decoded frame equivalence
verified, 100k ops, median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| control (ping/pong/close) encode (100k) | 51.45 ms | 5.83 ms | 8.82× |
| control (ping/pong/close) decode (100k) | 27.23 ms | 5.90 ms | 4.61× |
| data 256 B encode+decode (100k) | 103.91 ms | 26.65 ms | 3.90× |
| data 256 B decode only (100k) | 32.93 ms | 14.16 ms | 2.33× |
| data 16 KB encode+decode (100k) | 787.55 ms | 739.48 ms | 1.07× |
| data 16 KB decode only (100k) | 378.07 ms | 324.83 ms | 1.16× |

## Zero-Zod structural validators in app draft-store hydration

Run `bun run benchmarks/app-draft-store-hydrate.ts`.
Replaces `DraftStoreStateSchema.safeParse` in `parsePersistedDraftEnvelope` and Zod schema calls in
`isUserComposerAttachment` (`packages/app/src/stores/draft-store/state.ts` and `index.ts`) with
zero-Zod copy-on-write structural validators preserving exact Zod v4 `.strip()`, `.default("github")`,
`z.url()`, and `TextAttachmentSchema` `.transform()` semantics (`assert.deepEqual` verified, median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 100 persisted drafts (mixed attachments, 40.3 KiB) | 1.305 ms | 0.328 ms | 3.98× |
| 1,000 persisted drafts (mixed attachments, 405.2 KiB) | 7.569 ms | 3.486 ms | 2.17× |
| 100 persisted drafts (`plugin_resource` + `agent_attachment`, 87.5 KiB) | 1.691 ms | 0.673 ms | 2.51× |
| 1,000 persisted drafts (`plugin_resource` + `agent_attachment`, 879.4 KiB) | 15.928 ms | 6.545 ms | 2.43× |

## CharCode word scanning and zero-Zod task tool-call parsing in app

Run `bun run benchmarks/app-tool-call-parsers.ts`.
Replaces per-character `/\w/.test(char)` regex calls and string concatenation in `splitIntoWords`
with a `charCodeAt` + `text.slice` scanner, adds an O(1) `classifyTaskToolName` fast-reject gate in
`extractTaskEntriesFromToolCall`, and replaces Zod `.safeParse` for `TodoWrite` and `update_plan`
with zero-Zod structural validators in `packages/app/src/utils/tool-call-parsers.ts`
(`assert.deepEqual` verified, median ms).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `splitIntoWords` (10k code lines) | 68.98 ms | 13.338 ms | 5.2× |
| `extractTaskEntriesFromToolCall` (20k mixed calls) | 8.62 ms | 1.221 ms | 7.1× |
| `extractTaskEntriesFromToolCall` (5k todo/plan) | 24.89 ms | 3.625 ms | 6.9× |

## Backward chunked EOF reads in desktop diagnostics tailFile

Run `bun run benchmarks/desktop-cli-io.ts`.
Replaces full-file `readFileSync` in `packages/desktop/src/diagnostics/tail-file.ts` with backward
16 KB chunked reads from EOF (`openSync` + `fstatSync` + `readSync` + `closeSync`), scanning raw
`0x0a` bytes until the requested non-empty line count is satisfied, assembling tail chunks in
forward order, and decoding UTF-8 once (`assert.deepEqual` verified, median ms/call). CLI
`fetchOneShotTimelineItems` (`--since`) was audited and intentionally kept full-scan because
`logs.ts:454` and `logs.test.ts:133` require handling non-monotonic timestamps across pages.

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 1 MB log (last 50 lines) | 0.999 ms/call | 0.084 ms/call | 11.8× |
| 20 MB log (last 50 lines) | 27.199 ms/call | 0.062 ms/call | 440.9× |

## Native ChaCha20-Poly1305 AEAD and in-place protected record framing in relay

Run `npx --prefix paseo tsx benchmarks/relay-noise-records.ts` (Node.js) and
`bun run benchmarks/relay-noise-records.ts` (Bun).
Replaces per-message 12-byte nonce allocations and `BigInt` shift loops in
`packages/relay/src/noise/cipher-state.ts` with a reused 12-byte `Uint8Array` + `DataView` and
32-bit `nLo`/`nHi` counters, adds an optional caller-supplied `output` view to
`encryptWithAd`/`decryptWithAd`, and dynamically detects Node.js `node:crypto` `chacha20-poly1305`
via `globalThis.process?.getBuiltinModule("node:crypto")` with automatic fallback to
`@noble/ciphers` on browsers, Cloudflare Workers, and Bun. In
`packages/relay/src/protected-records.ts`, `encodeProtectedRecord` writes 6-byte headers and chunk
payloads directly into the preallocated output wire buffer and encrypts in-place via `output`
views, while `decodeProtectedRecord` returns a zero-copy subarray for single-chunk records and
reuses a single scratch buffer for multi-chunk records. In `packages/relay/src/secure-channel.ts`,
`TextEncoder`/`TextDecoder` instances are hoisted to module singletons, `toArrayBuffer` is
zero-copy when the `Uint8Array` owns its full `ArrayBuffer`, and `utf8ByteLength` uses
`Buffer.byteLength` with a zero-allocation pure-JS fallback (`assert.deepEqual` bit-exact parity
across 0 B–64 KB, median of 9 interleaved rounds).

Node.js (`npx --prefix paseo tsx benchmarks/relay-noise-records.ts`):

| Workload | Before | After | Speedup | Throughput |
| --- | ---: | ---: | ---: | ---: |
| `CipherState` enc+dec (256 B) | 51.33 µs | 22.06 µs | 2.33× | 11.1 MB/s |
| `ProtectedRecord` enc+dec (256 B) | 64.20 µs | 24.59 µs | 2.61× | 9.9 MB/s |
| `CipherState` enc+dec (4,096 B) | 142.43 µs | 35.16 µs | 4.05× | 111.1 MB/s |
| `ProtectedRecord` enc+dec (4,096 B) | 160.01 µs | 38.41 µs | 4.17× | 101.7 MB/s |
| `CipherState` enc+dec (65,536 B) | 1,716.27 µs | 171.94 µs | 9.98× | 363.4 MB/s |
| `ProtectedRecord` enc+dec (65,536 B) | 1,823.34 µs | 220.64 µs | 8.26× | 283.3 MB/s |

Bun (`bun run benchmarks/relay-noise-records.ts`, portable `@noble/ciphers` fallback):

| Workload | Before | After | Speedup | Throughput |
| --- | ---: | ---: | ---: | ---: |
| `CipherState` enc+dec (256 B) | 30.00 µs | 28.36 µs | 1.06× | 8.6 MB/s |
| `ProtectedRecord` enc+dec (256 B) | 36.81 µs | 33.33 µs | 1.10× | 7.3 MB/s |
| `CipherState` enc+dec (4,096 B) | 158.73 µs | 158.94 µs | 1.00× | 24.6 MB/s |
| `ProtectedRecord` enc+dec (4,096 B) | 167.61 µs | 161.14 µs | 1.04× | 24.2 MB/s |
| `CipherState` enc+dec (65,536 B) | 2,096.67 µs | 2,083.70 µs | 1.01× | 30.0 MB/s |
| `ProtectedRecord` enc+dec (65,536 B) | 2,295.61 µs | 2,364.67 µs | 0.97× | 26.4 MB/s |

## Cached SPA index, fast route parsing, and streaming archive verification in desktop-bun

Run `bun run benchmarks/desktop-bun-ui-host.ts`.
Optimizes `packages/desktop-bun/src/ui-host.js` and `packages/desktop-bun/src/updater.js`: converts
system clipboard read/write helpers to async `Bun.spawn` with `PATH`-aware `Bun.which` memoization,
caches the rendered `index.html` `Buffer` keyed by `(mtimeMs, size)` with precomputed injection
script and headers, precomputes `allowedHosts`/`allowedOrigins` `Set`s once after `Bun.serve()`
binds, avoids redundant `new URL(request.url)` calls via fast pathname extraction, and rewrites
`downloadVerifiedArchive` to stream `archiveResponse.body` chunks directly into SHA-256 and an
async `.part` `FileHandle` with atomic `rename()` on match and cleanup on mismatch/error (exact
route/header/SHA-256 equivalence verified).

| Workload | Before | After | Speedup / Reduction |
| --- | ---: | ---: | ---: |
| SPA `indexResponse` (1,000 reqs) | 141.60 ms | 88.44 ms | 1.60× (37.5% faster) |
| Mixed static+SPA (1,000 reqs) | 130.41 ms | 107.70 ms | 1.21× (17.4% faster) |
| 32 MiB archive verify (time) | 260.10 ms | 207.74 ms | 1.25× |
| 32 MiB archive verify (peak RSS delta) | +32.61 MiB | +11.72 MiB | 2.78× lower |
| 32 MiB archive verify (max event-loop lag) | 232.66 ms | 6.63 ms | 35.09× lower |

## Adaptive backoff polling and wake hook in Bun node-pty readstream

Run `bun run benchmarks/bun-pty-readstream.ts`.
Replaces fixed 10 ms `setTimeout(read, 10)` polling on `EAGAIN`/`EWOULDBLOCK` in
`scripts/node-pty-bun-readstream.cjs` with adaptive backoff (3 fast `1 ms` polls after active data,
then exponential `2 → 4 → 8 → 16 → 32 ms` cap when idle; resets immediately on `bytesRead > 0` or
`stream.wake()`), and adds `clearTimeout` + in-flight async `fs.read` teardown guards on
`destroy()`/`close` so timers never leak.

| Workload | Before | After | Speedup / Reduction |
| --- | ---: | ---: | ---: |
| Interactive burst (3×40 chunks, 1–5 ms gaps) · avg latency | 7.46 ms | 0.73 ms | 10.19× faster |
| Interactive burst · p50 / p95 / max latency | 7.19 / 9.95 / 10.55 ms | 0.40 / 1.89 / 4.11 ms | 17.98× / 5.26× / 2.57× |
| 1 s idle `fs.read` syscalls (initial second from active) | 97 calls/s | 37 calls/s | 2.62× fewer (−61.9%) |
| 1 s idle `fs.read` syscalls (steady-state idle) | 96 calls/s | 31 calls/s | 3.10× fewer (−67.7%) |

## Zero-Zod structural parsing for OMP RPC event stream and telemetry mapping

Run `bun run benchmarks/server-omp-rpc-events.ts`.
Replaces per-frame `OmpLatePromptRejectionSchema.safeParse` + `OmpRuntimeEventSchema.safeParse`
in `packages/server/src/server/agent/providers/omp/rpc-types.ts` with zero-allocation late-prompt
rejection, inline O(1) `switch (type)` dispatch for hot streaming events, O(1) `Map` dispatch for
secondary runtime event types, and direct zero-Zod structural validators preserving `.passthrough()`
and finite/safe-integer semantics; replaces all 8 Zod `.safeParse` calls in
`packages/server/src/server/agent/providers/omp/event-mapper.ts` with shared exported type guards
(`assert.deepEqual` verified across all 10,000 frames).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `parseOmpRuntimeEvent` (10,000 streaming frames) | 207.03 ms (20,703 ns/frame) | 0.561 ms (56.1 ns/frame) | 369.28× |
| `parseOmpRuntimeEvent + mapOmpRuntimeEventToTimelineItem` (10,000 frames) | 221.77 ms (22,177 ns/frame) | 1.529 ms (152.9 ns/frame) | 145.07× |
| `mapOmpRuntimeEventToTimelineItem` (10,000 telemetry events, 8 schemas) | 30.97 ms (3,097 ns/frame) | 13.70 ms (1,370 ns/frame) | 2.26× |

## Zero-Zod structural validators for SQLite agent catalog and workspace registry reads

Run `bun run benchmarks/server-sqlite-record-parse.ts`.
Replaces hot-path Zod `.parse()` calls in `packages/server/src/server/agent/agent-storage.ts`
(`parseStoredAgentRecord`, `parseStoredAgentPersistence`) and
`packages/server/src/server/workspace-registry.ts` (`parsePersistedProjectRecord`,
`parsePersistedWorkspaceRecord`) with zero-Zod structural validators preserving defaults,
`.strip()`/`.strict()` semantics, legacy field folding, and nullable normalization while falling
back to the original Zod schemas on invalid records (`assert.deepEqual` verified on all scenarios).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 5k agents (`JSON.parse` + validate) | 110.38 ms | 37.76 ms | 2.9× |
| 5k agents (validate only) | 69.93 ms | 9.38 ms | 7.5× |
| 2k workspaces (`JSON.parse` + validate) | 17.31 ms | 6.87 ms | 2.5× |
| 2k workspaces (validate only) | 9.08 ms | 1.04 ms | 8.7× |
| 5k agents + 2k workspaces (`JSON.parse` + validate) | 118.37 ms | 42.83 ms | 2.8× |
| 5k agents + 2k workspaces (validate only) | 69.01 ms | 9.76 ms | 7.1× |

## O(1) zero-Zod structural validation for plugin process IPC protocol

Run `bun run benchmarks/server-plugin-ipc-protocol.ts`.
Adds `parsePluginProcessMessage` and `parsePluginProcessRequest` in
`packages/server/src/server/plugins/plugin-process-protocol.ts` with inline `switch (type)` for
hot frames (`paseo_frame`, `paseo_close`, `provider.event`, `provider.send`) and O(1) dispatch
tables for all remaining variants, preserving `.strict()` unknown-key rejection and falling back
to Zod `.safeParse` on stripping edge cases or invalid payloads; routes `runtime.ts` and
`plugin-process.ts` through the fast parsers and eliminates redundant post-init double validation
(`assert.deepEqual` verified on all 20,000 frames).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| 20k mixed `PluginProcessMessage` (child → daemon) | 55.10 ms | 4.816 ms | 11.44× |
| 20k mixed `PluginProcessRequest` (daemon → child) | 41.48 ms | 4.356 ms | 9.52× |
| 20k `paseo_frame` (string + `Uint8Array`) | 15.99 ms | 0.915 ms | 17.49× |
| 20k `provider.event` (timeline / usage / turn) | 83.75 ms | 8.221 ms | 10.19× |
| 20k bidirectional mixed (10k msg + 10k req) | 41.34 ms | 4.182 ms | 9.89× |

## Single-pass native diff text runs and binary-searched viewport border scan in app

Run `bun run benchmarks/app-native-diff-text-runs.ts`.
Replaces O(T×G) `flatMap` + `fragmentTextForRange` rescanning in
`packages/app/src/git/diff-document/native-text-runs.ts` with a single-pass O(T+G) two-pointer
sweep (with reset fallback for overlapping/unsorted tokens), replaces the O(F) border scan in
`packages/app/src/git/diff-document/paint.native.ts` with `visibleFileRange` binary search when
`fileIndex === undefined` (skipping border work when `!paintsFixedContent`), and adds `"worklet"`
to `visibleFileRange` in `model.ts` (`assert.deepEqual` verified).

| Workload | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `nativeTextRuns` (200 lines × 200 tokens) | 245.52 ms | 6.736 ms | 36.4× |
| Viewport border scan (1,000 files × 1,000 frames) | 9.80 ms | 0.327 ms | 29.9× |

## Cursor-based inline-code path scanner and fast-path table/autolink gates in app markdown source

Run `bun run benchmarks/app-markdown-source-paths.ts`.
Replaces `source.matchAll(/`+/g)` in `collectInlineCodePaths`
(`packages/app/src/components/markdown/source.ts`) with an `indexOf("`")` cursor scanner featuring
an O(1) no-backtick fast path, CommonMark backtick fence skipping, lazy `Set` allocation,
conditional newline normalization, and regex-free space stripping; gates table-header and
`httpsOnly` autolink regexes in `prepareMarkdownSource` behind cheap character checks and hoists
regex constants (`assert.deepEqual` verified across all 60 streaming frames).

| Workload (60 streaming frames) | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| Code-fence-heavy reply (65,919 chars) · `collectInlineCodePaths` | 54.96 ms | 2.78 ms | 19.80× |
| Code-fence-heavy reply (65,919 chars) · `prepareMarkdownSource` | 89.66 ms | 8.24 ms | 10.88× |
| Table-free prose with inline paths (27,835 chars) · `collectInlineCodePaths` | 28.61 ms | 4.24 ms | 6.75× |
| Table-free prose with inline paths (27,835 chars) · `prepareMarkdownSource` | 37.56 ms | 4.64 ms | 8.09× |
| Table-free plain prose, no backticks (24,580 chars) · `collectInlineCodePaths` | 1.32 ms | 0.01 ms | 104.98× |
| Table-free plain prose, no backticks (24,580 chars) · `prepareMarkdownSource` | 9.08 ms | 0.24 ms | 37.25× |

## Single-FD pooled buffer scanning and byte pre-filters for Pi and OMP session descriptors

Run `bun run benchmarks/server-pi-omp-session-descriptors.ts`.
Optimizes `packages/server/src/server/agent/providers/pi/session-descriptor.ts` and
`packages/server/src/server/agent/providers/omp/session-descriptor.ts` with single-FD
`fsPromises.open` + deferred `handle.stat()` (skipping both `fstat` and tail read for files
`<= 64 KiB`), bounded concurrency-safe 64 KiB / 256 KiB scratch buffer pools, raw
`Buffer.indexOf(0x0a)` / `lastIndexOf(0x0a)` line scanning with byte-needle pre-filters before
UTF-8 decode and `JSON.parse`, and early exit once required metadata fields are resolved
(`assert.deepEqual` verified across all 50 Pi + 50 OMP list and config results).

| Workload | Before (median) | After (median) | Speedup |
| --- | ---: | ---: | ---: |
| Pi `listPiImportableSessions` (50 files: 25 small + 25 ~1 MB) | 151.42 ms | 49.04 ms | 3.09× |
| OMP `listOmpImportableSessions` (50 files: 25 small + 25 ~1 MB) | 162.97 ms | 53.66 ms | 3.04× |
| Combined Pi + OMP (100 files: 50 small + 50 ~1 MB) | 308.01 ms | 99.52 ms | 3.10× |

## Zero-Zod structural validation, prefix MCP matching, and cursor diff scanning in Codex and Claude tool-call mappers

Run `bun run benchmarks/server-codex-claude-tool-mappers.ts`.
Replaces hot-path Zod `.safeParse` calls in
`packages/server/src/server/agent/providers/codex/tool-call-mapper.ts` and
`packages/server/src/server/agent/providers/claude/tool-call-mapper.ts` with exact zero-Zod
structural validators (eliminating the per-call `{ ...params, status, error }` spread in Claude),
replaces `.map().filter().toSorted()` in `readClaudeMcpTool` with zero-allocation code-unit prefix
matching preserving longest-match and stable tie-breaking, and replaces full-string regex
`.replace()`/`.split()` in Codex diff/patch helpers with cursor-based `indexOf("\n")` scanning
(`assert.deepEqual` verified across all workloads).

| Workload | Before (median) | After (median) | Speedup |
| --- | ---: | ---: | ---: |
| `mapCodexToolCallFromThreadItem` (7 mixed items, 3,000×) | 115.17 ms | 33.29 ms | 3.46× |
| `mapCodexToolCallEnvelope` (5 mixed envelopes, 5,000×) | 61.79 ms | 37.99 ms | 1.63× |
| `mapClaudeToolCall` (7 mixed calls incl. MCP & `ExitPlanMode`, 5,000×) | 130.41 ms | 31.12 ms | 4.19× |
| `readClaudeMcpTool` (12 configured servers, 20,000×) | 260.90 ms | 27.01 ms | 9.66× |
| `codexApplyPatchToUnifiedDiff` (1 MB LF patch, 30×) | 351.38 ms | 50.64 ms | 6.94× |
| `codexApplyPatchToUnifiedDiff` (1 MB CRLF patch, 30×) | 388.23 ms | 65.75 ms | 5.91× |
| `contentToDeletionDiff` (1 MB LF file, 30×) | 97.81 ms | 49.66 ms | 1.97× |
| `contentToDeletionDiff` (1 MB CRLF file, 30×) | 138.85 ms | 93.37 ms | 1.49× |
| `extractPatchPrimaryFilePath` + `looksLikeCodexApplyPatch` (1 MB patch, 200×) | 502.52 ms | 0.16 ms | 3,101.54× |

## Pooled Buffer SIMD newline counting for untracked git files and bounded reverse scan for terminal tail extraction

Run `bun run benchmarks/server-git-untracked-and-terminal-tail.ts`.
Replaces 7-syscall `stat` + prefix read + full UTF-8 `readFile` + CRLF regex + `.split("\n")` in
`countUntrackedAdditions` (`packages/server/src/utils/checkout-git.ts`) with single-FD
`openFile` + `handle.stat()` + pooled 64 KB `Buffer` per worker (16-worker queue) + first-chunk
binary sniff + SIMD `Buffer.indexOf(0x0a, pos)` newline counting; replaces full-scrollback forward
scans and O(N²) `shift()` in `extractLastOutputLines` and `extractLastOutputLinesFromText`
(`packages/server/src/terminal/terminal.ts`) with bounded reverse scanning stripping ANSI only on
inspected tail lines (`assert.deepEqual` verified across all 3 workloads).

| Workload | Before (median) | After (median) | Speedup |
| --- | ---: | ---: | ---: |
| `countUntrackedAdditions` (50×100 KB + 1 MB) | 38.62 ms | 14.28 ms | 2.7× |
| `extractLastOutputLines` (10k rows, limit=20) | 1.02 ms | 0.02 ms | 60.9× |
| `extractLastOutputLinesFromText` (10k lines, limit=20) | 3.25 ms | 0.02 ms | 184.8× |

## Zero-Zod Pi turn metrics extraction and single-pass fused 3/5-gram chat-search bloom filter

Run `bun run benchmarks/server-pi-metrics-and-bloom.ts`.
Replaces `PiReplyMetricsSchema.parse` / `PiTimedMessageSchema.parse` in
`packages/server/src/server/agent/providers/pi/metrics.ts` with zero-allocation structural
extraction preserving exact `.catch(undefined)` / finite-nonnegative semantics; fuses 3-gram and
5-gram hashing in `packages/server/src/server/agent/chat-search/page-filter.ts` into a single-pass
loop with inline bitmasking, zero modulo, `Int8Array(128)` ASCII lookup table, local bindings for
module constants, and precomputed `(byteIndex, byteMask)` typed arrays in `compileSearchPageFilter`
(`assert.deepEqual` verified across all workloads).

| Workload | Before (median) | After (median) | Speedup |
| --- | ---: | ---: | ---: |
| `piReplyStep` (10k messages) | 15.79 ms | 1.05 ms | 15.07× |
| `piReplayedTurns` (10k messages) | 24.68 ms | 4.01 ms | 6.15× |
| `buildSearchPageFilter` (5k messages) | 42.13 ms | 17.55 ms | 2.40× |
| `compileSearchPageFilter` (50k checks) | 8.14 ms | 2.51 ms | 3.25× |

## Cached Intl.Collator and typed-array timestamp sorting for ungrouped sidebar workspaces

Run `bun run benchmarks/app-sidebar-ungrouped-sort.ts`.
Exports a cached `compareLocaleStrings` (`new Intl.Collator().compare`) and `sortIndicesByTimeDesc`
(3-way quicksort on `Float64Array` + `Int32Array` with lazy tie-breaker runs) in
`packages/app/src/hooks/sidebar-status-view-model.ts`, and updates `sortUngroupedWorkspaces` in
`packages/app/src/hooks/sidebar-ungrouped-view-model.ts` to dispatch `status` / `statusChange` via
O(N) bucketing and `created` / `lastPrompt` via precomputed `Float64Array` timestamps
(`assert.deepEqual` verified across all 15 workspace-count × sort-mode scenarios).

| Workload | Before (median) | After (median) | Speedup |
| --- | ---: | ---: | ---: |
| 200 workspaces · `status` / `statusChange` / `created` / `lastPrompt` / `undefined` | 0.114 / 0.096 / 0.066 / 0.087 / 0.178 ms | 0.112 / 0.074 / 0.038 / 0.025 / 0.142 ms | 1.02× / 1.31× / 1.72× / 3.54× / 1.25× |
| 1,000 workspaces · `status` / `statusChange` / `created` / `lastPrompt` / `undefined` | 0.884 / 0.729 / 0.459 / 0.474 / 1.165 ms | 0.309 / 0.287 / 0.262 / 0.218 / 0.891 ms | 2.86× / 2.54× / 1.75× / 2.18× / 1.31× |
| 5,000 workspaces · `status` / `statusChange` / `created` / `lastPrompt` / `undefined` | 6.434 / 5.692 / 3.291 / 3.408 / 7.582 ms | 2.199 / 2.228 / 2.029 / 1.669 / 5.871 ms | 2.93× / 2.55× / 1.62× / 2.04× / 1.29× |

## Zero-Zod structural validation for panel-store buckets, review state, and sidebar order hydration

Run `bun --tsconfig-override paseo/packages/app/tsconfig.json benchmarks/app-store-buckets-hydration.ts`.
Replaces hot-path Zod `.safeParse()` calls with exact zero-Zod structural validators in
`packages/app/src/stores/panel-store/path-catalog.ts`, `packages/app/src/review/state.ts`, and
`packages/app/src/stores/sidebar-order-store.ts`, preserving `.strictObject()` unknown-key
rejection, ISO `.datetime({ offset: true })` Gregorian leap-year validation, `__proto__` record
skipping, and all exported Zod schemas (`assert.deepEqual` verified across all workloads).

| Workload | Before (median) | After (median) | Speedup |
| --- | ---: | ---: | ---: |
| `encodeBucket` (500 buckets × 50 paths) | 2.289 ms | 1.111 ms | 2.06× |
| `normalizePersistedState` (500 review comments) | 0.608 ms | 0.196 ms | 3.10× |
| `migrateSidebarOrderState` (500 workspaces) | 0.210 ms | 0.120 ms | 1.74× |

## indexOf expression masking, dialect parser singletons, and charCodeAt lookup tables in Astro/JS scanner

Run `bun run benchmarks/highlight-astro-js-scanner.ts`.
Rewrites `findExpressions` and `maskExpressions` in `packages/highlight/src/astro/parser.ts` to scan
with `text.indexOf("{", ...)` and build masked strings from bulk `text.slice(...)` + `"a".repeat(...)`
chunks (returning `text` directly when no non-empty expressions exist), preconfigures module-level JS
dialect parser singletons (`tsxParser`, `typescriptParser`, `jsxOnlyParser`, `jsParser`) in
`nestedLanguage`, and rewrites `isRegexStart` in `packages/highlight/src/js-scanner.ts` using
`charCodeAt`, 128-byte `Uint8Array` classification/identifier tables, and a module-level
`REGEX_PRECEDING_KEYWORDS` `Set` (`assert.deepEqual` verified across all workloads).

| Workload | Before (median) | After (median) | Speedup |
| --- | ---: | ---: | ---: |
| `maskExpressions` static 50 KB (200×) | 215.53 ms | 0.22 ms | 1,001.7× |
| `maskExpressions` dynamic 50 KB (200×) | 297.64 ms | 60.93 ms | 4.9× |
| `isRegexStart` dense `/` 50 KB (200×) | 91.28 ms | 47.60 ms | 1.9× |
| `findClosingBrace` JS+Vue 50 KB (200×) | 248.14 ms | 209.85 ms | 1.2× |
| `astroParser.parse` dynamic 50 KB (20×) | 925.22 ms | 876.31 ms | 1.1× |

## Indexed lane reconciliation and merged-interval retirement in timeline session-stream reducers

Run `bun run benchmarks/app-timeline-overlap-reconcile.ts`.
Refactors `reconcileOverlappingProjectedStreamItems` in
`packages/app/src/timeline/session-stream-reducers.ts` to use lazy per-lane index maps
(`OverlapLaneState` + `OverlapPrefixTextIndex` with scalar/array slot entries and `maxSlotIndex`
early exit) plus lazy copy-on-write tombstoned buffers compacted once on materialize, and refactors
`retireRewoundStreamItems` and `retireForPage` to use single-pass lazy copy-on-write filtering over
merged disjoint retirement intervals (with 0/1-range fast paths and binary search for >8 ranges),
preserving exact last-match precedence, `[retireFromSeq, seq)` bounds, and input/no-op array
identity (`assert.deepEqual` verified across all workloads).

| Workload | Before (median) | After (median) | Speedup |
| --- | ---: | ---: | ---: |
| `reconcileOverlappingProjectedStreamItems` (N=200, 160 units) | 2.186 ms | 0.836 ms | 2.61× |
| `reconcileOverlappingProjectedStreamItems` (N=1,000, 800 units) | 26.826 ms | 3.040 ms | 8.82× |
| `reconcileOverlappingProjectedStreamItems` (N=3,000, 2,400 units) | 215.916 ms | 10.013 ms | 21.56× |
| `retireForPage` multi-retirement (N=200, 25 retirements) | 0.268 ms | 0.101 ms | 2.66× |
| `retireForPage` multi-retirement (N=1,000, 50 retirements) | 1.659 ms | 0.066 ms | 25.31× |
| `retireForPage` multi-retirement (N=3,000, 100 retirements) | 7.618 ms | 0.249 ms | 30.56× |

## Zero-alloc UTF-8 byte length, Buffer base64 decode, and shared TextEncoder/TextDecoder singletons

Run `bun run benchmarks/client-base64-utf8-frame.ts`.
Updates `packages/client/src/daemon-client-core.ts` (`decodeBase64ToBytes` via `globalThis.Buffer.from`
with `atob` fallback, `assertTransportFrameFits` via `globalThis.Buffer.byteLength` + `isWellFormed`
guard and zero-alloc `charCodeAt` fallback, hoisted `SHARED_TEXT_ENCODER`),
`packages/relay/src/encrypted-channel.ts` (`utf8ByteLength` zero-alloc byte length + hoisted
`UTF8_DECODER` / `FATAL_UTF8_DECODER`), `packages/client/src/terminal-stream-router.ts`, and
`packages/app/src/utils/decode-utf8.ts` (hoisted `UTF8_DECODER` singletons) (`assert.deepEqual`
verified across all workloads).

| Workload | Before (median) | After (median) | Speedup |
| --- | ---: | ---: | ---: |
| `decodeBase64ToBytes` (64 KB, 100 iters) | 23.63 ms | 1.94 ms | 12.19× |
| `decodeBase64ToBytes` (1 MB, 15 iters) | 54.74 ms | 13.41 ms | 4.08× |
| `assertTransportFrameFits` (10 KB near-limit, 2,000 iters) | 15.97 ms | 1.74 ms | 9.17× |
| `assertTransportFrameFits` (256 KB near-limit, 200 iters) | 35.72 ms | 5.45 ms | 6.56× |
| `assertTransportFrameFits` (1 MB near-limit, 50 iters) | 36.28 ms | 5.87 ms | 6.18× |
| `decodeUtf8` (10k chunks) | 3.54 ms | 2.33 ms | 1.52× |

## Direct ISO timestamp comparison for plugin gallery recent sort

Run `npx --prefix paseo tsx benchmarks/collator-sort-hotpaths.ts`.
Replaces `right.updatedAt.localeCompare(left.updatedAt)` in `SORTS.recent` of
`packages/app/src/plugins/gallery/listing.ts` with direct `<`/`>` comparison on ISO 8601
timestamps (`assert.deepEqual` verified across all 6 cases, median of 15 paired rounds).
Zero-argument `localeCompare` was intentionally kept in `file-explorer/service.ts`,
`gallery/listing.ts` (`SORTS.name`), `agent-command-autocomplete.ts`, and
`workspace-switcher/internal/candidates.ts` after paired benchmarking showed `new Intl.Collator().compare`
regressed performance by 1.17×–2.21× on Node 22 / V8.

| Workload | Before / Collator (median) | After / Kept (median) | Speedup |
| --- | ---: | ---: | ---: |
| `gallery/listing filterDirectory` (`sort:recent`, 500 plugins) [`localeCompare` → ISO `<`/`>`] | 0.288 ms | 0.230 ms | 1.25× |
| `file-explorer sortDirectoryEntries` (`by:name`, 2,000 mixed-case) [`Collator` vs kept `localeCompare`] | 3.616 ms | 1.763 ms | 2.05× (kept) |
| `file-explorer sortDirectoryEntries` (`by:modified`, 2,000 mixed-case) [`Collator` vs kept `localeCompare`] | 1.828 ms | 1.407 ms | 1.30× (kept) |
| `gallery/listing filterDirectory` (`sort:name`, 500 plugins) [`Collator` vs kept `localeCompare`] | 0.621 ms | 0.280 ms | 2.21× (kept) |
| `agent-command-autocomplete filterAndRank` (1,000 items) [`Collator` vs kept `localeCompare`] | 1.913 ms | 1.183 ms | 1.62× (kept) |
| `workspace-switcher buildCandidates` (1,000 items, limit 1,000) [`Collator` vs kept `localeCompare`] | 1.169 ms | 1.002 ms | 1.17× (kept) |

## Zero-Zod structural validators and O(1) event dispatch in OMP metrics and helpers

Run `bun run benchmarks/server-omp-metrics-and-helpers.ts`.
Replaces remaining hot-path Zod `.parse()`/`.safeParse()` calls and per-call `ZodArray`
allocations across `packages/server/src/server/agent/providers/omp/{metrics,todo-mapper,history,tool-result-images,host-tools}.ts`
with direct zero-Zod structural validators, single-pass copy-on-image splitting, and O(1)
`switch (event.type)` dispatch while preserving all exported Zod schemas in `rpc-types.ts`
(`assert.deepEqual` verified across all workloads).

| Workload | Before (median) | After (median) | Speedup |
| --- | ---: | ---: | ---: |
| `ompReplyStep` (10k messages) | 17.11 ms | 0.52 ms | 33.11× |
| `ompReplayedTurns` (10k messages) | 36.80 ms | 8.81 ms | 4.18× |
| `todo-mapper` (5k todo lists × 3) | 148.95 ms | 5.64 ms | 26.43× |
| `tool-result-images` (10k blocks) | 12.69 ms | 0.60 ms | 21.29× |
| `host-tools` dispatch (10k events) | 115.61 ms | 0.49 ms | 233.69× |

## Zero-Zod structural extractors for OpenCode and ACP tool-call envelopes

Run `bun run benchmarks/server-opencode-acp-tool-envelopes.ts`.
Replaces per-tool-call Zod `z.union().transform().safeParse()` hot paths in
`packages/server/src/server/agent/providers/opencode-agent.ts` (`mapOpenCodeToolPart`) and
`packages/server/src/server/agent/providers/acp-agent.ts` (`readToolIdentity`) with zero-Zod
structural extractors (`parseOpenCodeToolPartEnvelope`, `readACPToolName`) while keeping
`OpencodeToolPartTimelineEnvelopeSchema` and `ACPToolNameSchema` intact (`assert.deepEqual`
verified, paired interleaved median).

| Workload | Before (median) | After (median) | Speedup |
| --- | ---: | ---: | ---: |
| OpenCode envelope parse (10,000 parts) | 52.09 ms | 1.46 ms | 35.7× |
| OpenCode `mapOpenCodeToolPart` (10,000 parts) | 71.72 ms | 15.59 ms | 4.6× |
| ACP tool name extract (10,000 frames) | 113.04 ms | 0.26 ms | 439.1× |
| ACP `readToolIdentity` (10,000 frames) | 154.77 ms | 23.18 ms | 6.7× |

## Zero-Zod structural validators for GitHub CI status check rollups and batch polling

Run `bun run benchmarks/server-github-ci-rollup.ts`.
Replaces per-check-run and per-PR Zod `.safeParse()`/`.parse()` calls in
`packages/server/src/services/github-service.ts` (`parseStatusCheckRollup`,
`toBatchStatusCheckRollupNode`, `distributeGitHubPollBatch`, `isTerminalOnDefaultBranch`,
`loadBatchPullRequestChecks`, `mapReviewDecision`) with direct zero-Zod structural validators
and guards the extra pending-check rollup scan in `finalizeBatchPullRequestChecks` behind
`item.cacheKey` (`assert.deepEqual` verified across 50 PRs × 60 nodes × 200 cycles = 600,000 nodes).

| Workload | Before (median) | After (median) | Speedup |
| --- | ---: | ---: | ---: |
| `parseStatusCheckRollup` (50 PRs × 60 nodes × 200 cycles) | 2,652.75 ms | 464.94 ms | 5.71× |
| `fullBatchPollCycle` (`pollRepo + checksRepo + mapNodes + rollup`, 50 PRs × 60 nodes × 200 cycles) | 6,344.65 ms | 591.33 ms | 10.73× |

## Zero-Zod subagent replay and rate-limit usage parsers plus fast diff-highlighter budget checks

Run `npx --prefix paseo tsx benchmarks/server-subagent-ratelimit-diffhl.ts`.
Replaces Zod hot paths in `packages/server/src/server/agent/providers/claude/subagents/replay-source.ts`
(`parseClaudeSubagentMeta`, `readTotalTokens`), `claude/rate-limit-usage.ts` (`readClaudeRateLimitUsage`),
and `codex/rate-limit-usage.ts` (`readCodexRateLimitUsage`) with direct zero-Zod structural parsers,
and adds O(1) length fast paths in `exceedsSourceBudget`, `indexOf("\n", lineStart)` cursor scanning in
`hasOversizedLine`, O(N) min/max bounds in `buildFileContent`, and `Buffer.allocUnsafe` in
`packages/server/src/server/utils/diff-highlighter.ts` (`assert.deepEqual` verified across 25 alternating trials).

| Workload | Before (median) | After (median) | Speedup |
| --- | ---: | ---: | ---: |
| `readTotalTokens` (10k entries) | 43.660 ms | 0.392 ms | 111.33× |
| `parseClaudeSubagentMeta` (10k entries) | 19.598 ms | 9.863 ms | 1.99× |
| `readClaudeRateLimitUsage` (10k events) | 125.844 ms | 20.024 ms | 6.28× |
| `readCodexRateLimitUsage` (10k events) | 389.746 ms | 39.261 ms | 9.93× |
| `exceedsSourceBudget` (200 KB + 60 KB × 200) | 12.088 ms | 0.097 ms | 124.03× |
| `hasOversizedLine` (200 KB × 200) | 266.194 ms | 11.519 ms | 23.11× |
| `buildFileContent` (200 KB / ~2.6k lines × 200) | 105.578 ms | 91.934 ms | 1.15× |

