# Paseo performance goal

Keep pushing Paseo Bun and our plugins toward imperceptible interaction latency
and work proportional to the data an action actually needs. Stress UI, backend,
and plugin paths at realistic sizes and up to **100 million records or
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
