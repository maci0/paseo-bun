# Paseo performance goal

Keep pushing Paseo Bun and our plugins toward imperceptible interaction latency
and work proportional to the data an action actually needs. Stress UI, backend,
and plugin paths at realistic sizes and up to **one billion records or
operations** where the workload supports it. Treat zero latency and zero wasted
work as engineering targets. Report the measured limits and remaining costs.

## 1. Pick and reproduce a bottleneck

- Start with a user action or backend operation. Cover pointer movement, hover,
  focus, typing, clicks, navigation, scrolling, editing, reconnects, updates,
  and background activity while the UI is in use.
- Grow workloads across turns, conversations, workspaces, subagents, worktrees,
  and changed files. Exercise mixed loads as well as each dimension in
  isolation. Include cold starts, warm repeats, bursts, no-op operations,
  cancellation, and cache invalidation.
- Profile the actual path under load. Record elapsed time, CPU, peak memory,
  allocation or GC pressure, and work counts where they explain the result.
  For UI work, measure input through paint in an isolated app session when
  possible. Use plugin microbenchmarks to isolate individual operations.
- Run heavyweight tests one at a time with memory and CPU limits. Use temporary
  state and an isolated server for load tests. Use streamed or generated
  fixtures when the experiment calls for them, and state the difference between
  resident records and cumulative operations.

## 2. Change, verify, and measure again

- Capture a baseline commit, command, environment, fixture size, and sample
  count. Compare before and after on the same machine and runtime. Check that
  outputs agree, including ordering and edge cases where applicable.
- Remove repeated traversal, allocation, parsing, sorting, or rendering from
  the hot path. Check where the cost moved. Measure cold start, steady state,
  memory, and work under realistic interactions before keeping the change.
- Run the focused regression tests, lint, formatting, and relevant type checks.
  Escalate from microbenchmarks to the browser, service, or installed plugin
  where that is needed to verify the user-visible result.
- Keep runnable workloads under [benchmarks](benchmarks/README.md), raw timing
  details in [benchmark results](benchmarks/results.md), and before, after, and
  speedup figures in [PERFORMANCE.md](PERFORMANCE.md). Link any associated PR
  in the table. Record failed experiments when they explain a trade-off.

## 3. Organize and ship

- Keep core changes in the `paseo/` submodule on the relevant
  `<upstream-version>-bun` branch. Keep release tooling, benchmarks, and
  documentation on the distribution repo's `main`. Group changes into
  logical commits by behavior, squash iterations, and drop superseded patches.
  Keep the Arch source recipe and submodule pinned to the same commit.
- Rebase the maintained branch onto new upstream releases, rerun affected
  benchmarks and tests, and follow the [build and release guide](docs/bun.md).
  Build from the tagged source, smoke-test the packages, and verify uploaded
  assets and checksums before publishing.
- For maintained plugins, verify the packaged manifest and icon, cut releases
  from their own repos, and verify installation from their published sources.
  Keep supported plugins discoverable through the plugin registry.
- Open upstream PRs only when requested. Keep each PR focused, include
  reproduction steps, before-and-after figures, and applicable visual QA.
- Install the newest verified package for future launches. Keep the active
  Paseo daemon running throughout. Verify the installed revision and check
  the daemon PID and restart count after the update.

Repeat with the next measured bottleneck. A passing benchmark verifies the
specific workload it exercises. Keep open work visible wherever evidence
for large-scale behavior, cross-platform interaction, or release artifacts
is still missing.

## UI coverage and billion-element workloads

Build a repeatable interaction matrix across web, desktop, and mobile where
each interaction exists. Include these paths and add others as they surface.

| Area | Actions to exercise | What to measure |
| --- | --- | --- |
| Workspace and conversation lists | Hover, keyboard focus, click, expand, collapse, scroll, search, sort, switch hosts | Input to paint, long frames, rows visited and mounted |
| Conversation and composer | Open, switch tabs, find, scroll history, stream, type, paste, attach, send, cancel | Input to paint, commit time, throughput, memory during streaming |
| Files, diffs, and terminals | Open, filter, expand, edit, switch, resize, scroll, receive updates | Input to visible change, frame time, bytes decoded and rendered |
| Plugins and settings | Open panels, browse, search, install, toggle, update, configure | Cold and warm latency, fetch counts, plugin execution time |
| Background and recovery | Reconnect, replay, resync, refresh, change large catalogs while interacting | Tail latency during updates, queue depth, CPU, memory, long tasks |

Report median and tail latency, such as p95 or p99, with sample counts.
Include first interaction and cold mount, then repeat after caches settle.
A microbenchmark isolates one cost. Use browser or native traces to check
that improvements reach the user-visible path.

Scale through 10,000, one million, ten million, 100 million, and **one
billion elements or operations**. Keep the foreground action constant while
growing unrelated history, catalogs, and fanout. Exercise mixed workloads
such as many conversations across many workspaces with concurrent agents
and file streams. Measure pages read, subscribers notified, rows mounted,
and bytes transferred so the report can show whether cost tracks the
visible window or the backing data. For billion-element runs, use streaming,
paging, or an on-disk fixture as appropriate. Cap memory and record what was
actually materialized or persisted. One billion operations against a smaller
fixture is a separate stress case from one billion addressable records.

## Upstream PR decisions

Open an upstream PR when the user requests one and the change applies to
upstream Paseo. Shared app and backend fixes qualify when they have a
reproducible user-facing benefit. Keep Bun-only packaging or runtime changes
in Paseo Bun, and plugin-specific changes in the owning plugin repository.

Check for an existing issue or PR and read upstream's current contribution
guide and template. Start from current upstream `main` in a separate
worktree and bring across only the commits required for the fix. Include
reproduction steps, tests, before-and-after results with fixture sizes, and
visual evidence for affected UI platforms. A draft can track missing QA.
Describe the fix in upstream terms and link the PR from the relevant row in
`PERFORMANCE.md`.

## Squashing changes by theme

Review the range against its upstream base and inspect the commits already
included in published releases. Squash fixups, retries, and follow-up edits
into the commit for the behavior they implement. Keep independent changes
reviewable and keep release version bumps separate. For example, sidebar
rendering, history paging, and plugin search should each have their own
commit if they can be tested independently.

1. Check for uncommitted edits, fetch both remotes, and create a local backup
   branch before rewriting. Inspect the exact commit range and the remote tip.
2. Use an interactive rebase on the intended commit range. Reorder related
   commits together, mark implementation follow-ups as `fixup`, and use
   `drop` only after verifying that the change is obsolete or covered elsewhere.
3. Review the resulting diff or range-diff and rerun the relevant checks.
   If the branch was already pushed and the rewrite is authorized, use
   `--force-with-lease` against the recorded remote tip. Keep published
   release tags intact.
4. Push the source branch before updating the distribution's submodule pin.
   Set `PKGBUILD`'s `_commit` to the same SHA and regenerate `.SRCINFO` with
   `makepkg --printsrcinfo`. Check that the Git submodule, package recipe,
   and source metadata agree.

## Cutting a Paseo Bun release

1. Pick the next `<version>-bun.<revision>`. Update the desktop package, npm
   lockfile, Tauri and Cargo versions in the submodule. Commit the version
   bump separately and push the source branch.
2. Set the distribution's submodule pin, `_commit`, and Arch `pkgrel` for
   that revision. Regenerate `.SRCINFO`, check the pin, commit, and push
   distribution `main`.
3. Tag the distribution commit as `bun-aot-v<version>-bun.<revision>` and push
   the tag. Create a GitHub draft using `gh release create --draft
   --verify-tag`, then dispatch `bun.yml` with the tag both as the workflow
   ref and the `release_tag` input. Pass `-R maci0/paseo-bun` to the GitHub CLI
   so the operation targets the distribution repo.
4. Watch the platform matrix. Confirm smoke tests pass, check the artifacts
   and their digests with `python3 packaging/verify-release.py <tag>`, then
   publish the draft. Update the distribution download links and binary Arch
   recipe using the checksums from the verified release. See the
   [release guide](docs/bun.md#publishing-a-distribution-release).
5. Run the local updater when the validated Linux artifact is available.
   Check `~/.local/opt/paseo-bun/current` and
   `systemctl --user show paseo -p MainPID -p NRestarts`. The new package
   should be selected for future launches and the current process should
   keep its PID and restart count.

### Manual binary uploads

When releasing without waiting for CI, build from the exact tagged source on
each available native target. Start with `bun run build:desktop:bun` from
the clean submodule and use the platform build and smoke-test commands in
[`bun.yml`](.github/workflows/bun.yml). Use a Bun compiler with the native AOT
command. On Linux, also build and smoke-test the AppImage. Cap CPU and
memory, and run any daemon smoke test with temporary state.

Upload the verified archives, AppImage where applicable, and their SHA-256
sidecars to the draft using `gh release upload -R maci0/paseo-bun`. Check the
release's uploaded digests against the local checksums before publishing.
If publishing only the targets available locally, list the supported
platforms in the release notes and verify each uploaded pair. The
full-matrix verifier expects every platform. Update the verified local
Linux install through the normal updater without restarting the daemon.
