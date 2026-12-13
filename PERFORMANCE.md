# Paseo Bun performance improvements

This table indexes the performance work recorded in [the benchmark results](benchmarks/results.md)
through 0.20.2-bun.124. Each row uses the baseline and workload in its source
section. Browser, storage, and synthetic measurements cover different scopes.
“Baseline only” marks a diagnostic checkpoint and “No paired timing” marks a
measurement without a comparable before sample. Successful scale checks,
mixed results, and regressions remain visible where they qualify the change.

Speedup is the before value divided by the after value for the same metric.
For lower-is-better measurements, 2× means half the time or work and values
below 1× indicate a regression. Range ratios use the endpoints of both
reported ranges and describe possible ratios across those samples. A dash
marks missing or incomparable data or an upstream association that could
not be verified. A PR link identifies the corresponding change. Some rows
use a combined Bun build, which measures the changes together. See the
[upstream PR status table](#upstream-pr-status) for the latest recorded states.

The source links include fixture sizes, hardware, sample counts, limits, and
additional metrics. See the [benchmark commands](benchmarks/README.md) to
reproduce the workloads.

When landing a performance change, add its paired workload here and keep the
test command and complete results in the detailed benchmark log. Include the
measured multiplier (for example, 2×) and link directly to the PR that
implements the change when available. Record a missing baseline
explicitly and include regressions alongside improvements.

## Desktop tab, Explorer, and layout performance

| Improvement or workload | Before | After | Speedup | Details | Upstream PR |
| --- | --- | --- | --- | --- | --- |
| Switch chats with stable tab chips, 512 chats · Renderer task medians | 171.39–195.52 ms | 141.85–142.29 ms · three reloads | 1.20×–1.38× | [Benchmark](benchmarks/results.md#stable-desktop-tab-chips-during-focus-updates) | [#12519](https://github.com/getpaseo/paseo/pull/12519) |
| Resize Explorer with stable tab chips, 512 chats · Renderer task medians | 353.09–368.77 ms | 244.02–257.46 ms · three reloads | 1.37×–1.51× | [Benchmark](benchmarks/results.md#stable-desktop-tab-chips-during-focus-updates) | [#12519](https://github.com/getpaseo/paseo/pull/12519) |
| Hover a workspace with stable tab chips, 512 chats · Renderer task medians | 3.04–3.62 ms | 4.16–4.50 ms · three reloads | 0.68×–0.87× | [Benchmark](benchmarks/results.md#stable-desktop-tab-chips-during-focus-updates) | [#12519](https://github.com/getpaseo/paseo/pull/12519) |
| Open a workspace menu with stable tab chips, 512 chats · Renderer task medians | 24.56–25.09 ms | 28.52–30.66 ms · three reloads | 0.80×–0.88× | [Benchmark](benchmarks/results.md#stable-desktop-tab-chips-during-focus-updates) | [#12519](https://github.com/getpaseo/paseo/pull/12519) |
| Switch chats with stable tab chips, single reload · Renderer task median | 267.37 ms | 144.96 ms | 1.84× | [Benchmark](benchmarks/results.md#stable-desktop-tab-chips-during-focus-updates) | [#12519](https://github.com/getpaseo/paseo/pull/12519) |
| Resize Explorer with stable tab chips, single reload · Renderer task median | 772.70 ms | 320.88 ms | 2.41× | [Benchmark](benchmarks/results.md#stable-desktop-tab-chips-during-focus-updates) | [#12519](https://github.com/getpaseo/paseo/pull/12519) |
| Hover a workspace with stable tab chips, single reload · Renderer task median | 12.28 ms | 4.03 ms | 3.05× | [Benchmark](benchmarks/results.md#stable-desktop-tab-chips-during-focus-updates) | [#12519](https://github.com/getpaseo/paseo/pull/12519) |
| Open a workspace menu with stable tab chips, single reload · Renderer task median | 41.97 ms | 24.96 ms | 1.68× | [Benchmark](benchmarks/results.md#stable-desktop-tab-chips-during-focus-updates) | [#12519](https://github.com/getpaseo/paseo/pull/12519) |
| Open cached History in the stable chips build, single reload · Renderer task median | 171.42 ms | 248.79 ms | 0.69× | [Benchmark](benchmarks/results.md#stable-desktop-tab-chips-during-focus-updates) | [#12519](https://github.com/getpaseo/paseo/pull/12519) |
| Open New Chat in the stable chips build, single reload · Renderer task time | 240.21 ms | 431.40 ms | 0.56× | [Benchmark](benchmarks/results.md#stable-desktop-tab-chips-during-focus-updates) | [#12519](https://github.com/getpaseo/paseo/pull/12519) |
| Render the external drag rail with 14,142 synthetic tabs, Node static markup | 692.04 ms median | 152.20 ms median | 4.55× | [Benchmark](benchmarks/results.md#shared-measurements-for-externally-dragged-tabs) | [#12519](https://github.com/getpaseo/paseo/pull/12519) |
| Peak unit memory for the 14,142-tab external drag render | 238.3 MiB | 182.7 MiB | 1.30× memory | [Benchmark](benchmarks/results.md#shared-measurements-for-externally-dragged-tabs) | [#12519](https://github.com/getpaseo/paseo/pull/12519) |
| Restore selection with 256 chats and 10,000 saved layouts in Chromium, individual runs | 0.93 s median | 1.35 s median | 0.69× median | [Benchmark](benchmarks/results.md#shared-measurements-for-externally-dragged-tabs) | [#12519](https://github.com/getpaseo/paseo/pull/12519) |
| Dispatch 50 file registrations and removals with one million modeled chats and 16 files | 100,001,600 callbacks · 22.05 s | 1,600 callbacks · 0.19 ms | 62,501× callbacks | [Benchmark](benchmarks/results.md#desktop-tab-presentation-and-file-menu-work) | [#12495](https://github.com/getpaseo/paseo/pull/12495) |
| Restore selection in Chromium at 256 chats and 10,000 saved layouts (combined releases) | 1.22–1.57 s | 0.92–1.06 s · full suite passed | 1.67× median | [Benchmark](benchmarks/results.md#desktop-tab-presentation-and-file-menu-work) | [#12516](https://github.com/getpaseo/paseo/pull/12516) · [#12495](https://github.com/getpaseo/paseo/pull/12495) |
| Restore selection in Chromium at 512 chats and 10,000 saved layouts (combined releases) | 3.17–8.71 s | 1.43–1.70 s · later interaction phase hit 3 GiB cap | 3.31× median | [Benchmark](benchmarks/results.md#desktop-tab-presentation-and-file-menu-work) | [#12516](https://github.com/getpaseo/paseo/pull/12516) · [#12495](https://github.com/getpaseo/paseo/pull/12495) |
| Build tab label measurement map from 512 callback values in V8 | 3.08 ms median | 0.038 ms median | 81.05× | [Benchmark](benchmarks/results.md#browser-tab-label-measurement) | [#12515](https://github.com/getpaseo/paseo/pull/12515) |
| Build tab label measurement map from 10,000 callback values in V8 | 1,687.48 ms median | 0.645 ms median | 2,616.25× | [Benchmark](benchmarks/results.md#browser-tab-label-measurement) | [#12515](https://github.com/getpaseo/paseo/pull/12515) |
| Restore 512 chat tabs at 128 workspaces and 10,000 saved layouts with the shared observer | Hit 3 GiB test cap | Full suite passed at 2.5 GiB peak | — | [Benchmark](benchmarks/results.md#browser-tab-label-measurement) | [#12515](https://github.com/getpaseo/paseo/pull/12515) |
| Persist Explorer width with 10,000 saved layouts, 128 workspaces, 256 chats | localStorage rejected rewritten snapshot | IndexedDB fallback · four widths and all layouts persisted | — | [Benchmark](benchmarks/results.md#browser-layout-storage-overflow) | [#12512](https://github.com/getpaseo/paseo/pull/12512) |
| Restore 10,000 nested split layouts in the isolated upstream benchmark | 53.65 ms median | 41.44 ms median | 1.29× | [Benchmark](benchmarks/results.md#reusing-normalized-split-groups-on-restore) | [#12510](https://github.com/getpaseo/paseo/pull/12510) |
| Hydrate 10,000 saved layouts in the Bun store without duplicate validation | 156.68 ms median | 151.78 ms median · samples varied | 1.03× | [Benchmark](benchmarks/results.md#large-workspace-layout-restores) | [#12509](https://github.com/getpaseo/paseo/pull/12509) |
| Hydrate 10,000 saved layouts in the upstream store without duplicate validation | 121.05 ms median | 104.73 ms median | 1.16× | [Benchmark](benchmarks/results.md#large-workspace-layout-restores) | [#12509](https://github.com/getpaseo/paseo/pull/12509) |
| Reconcile two open tabs against a one-million-ID catalog | 343.22 ms · 204 MiB unit peak | 0.21 ms · 13.8 MiB | 1,634.38× | [Benchmark](benchmarks/results.md#reconciling-open-tabs-against-active-agent-membership) | [#12504](https://github.com/getpaseo/paseo/pull/12504) |
| Avoid a catalog-sized foreign set during first visibility calculation | 449.70 ms · 187.1 MiB unit peak | 98.30 ms · 26.5 MiB | 4.57× | [Benchmark](benchmarks/results.md#foreign-workspace-ownership-without-a-catalog-sized-set) | [#12504](https://github.com/getpaseo/paseo/pull/12504) |
| Build local-only tab visibility with one million generated agents | 1,135.17 ms · 311.7 MiB unit peak | 449.70 ms · 187.1 MiB | 2.52× | [Benchmark](benchmarks/results.md#workspace-tab-visibility-with-unrelated-agent-updates) | [#12504](https://github.com/getpaseo/paseo/pull/12504) |
| Resize Explorer beside a three-pane split · Renderer task time | 1,217.57 ms | 1,138.43 ms | 1.07× renderer task | [Benchmark](benchmarks/results.md#explorer-resize-alongside-a-three-pane-split) | [#12498](https://github.com/getpaseo/paseo/pull/12498) |
| Resize Explorer beside a three-pane split · Script time | 556.58 ms | 487.54 ms | 1.14× | [Benchmark](benchmarks/results.md#explorer-resize-alongside-a-three-pane-split) | [#12498](https://github.com/getpaseo/paseo/pull/12498) |
| Resize Explorer beside a three-pane split · Automation wall time | 2,087.04 ms | 2,088.26 ms | 1× | [Benchmark](benchmarks/results.md#explorer-resize-alongside-a-three-pane-split) | [#12498](https://github.com/getpaseo/paseo/pull/12498) |
| Process fine pointer steps during Explorer resize | 1,191.28 ms renderer task median | 1,045.51 ms first candidate · 1,117.72 ms repeat | 1.14× renderer task | [Benchmark](benchmarks/results.md#explorer-resize-with-fine-pointer-steps) | [#12497](https://github.com/getpaseo/paseo/pull/12497) |
| Publish measured tab widths during a 256-chat Explorer resize | 196.67 ms renderer task median | 172.35 ms | 1.14× renderer task | [Benchmark](benchmarks/results.md#tab-width-changes-and-measured-labels) | [#12497](https://github.com/getpaseo/paseo/pull/12497) |
| Reuse pointer tab layout during Explorer resize · Renderer task time | 286.43 ms | 196.67 ms | 1.46× renderer task | [Benchmark](benchmarks/results.md#reusing-the-layout-of-overflowing-pointer-tabs) | [#12497](https://github.com/getpaseo/paseo/pull/12497) |
| Reuse pointer tab layout during Explorer resize · Script time | 150.32 ms | 67.41 ms | 2.23× | [Benchmark](benchmarks/results.md#reusing-the-layout-of-overflowing-pointer-tabs) | [#12497](https://github.com/getpaseo/paseo/pull/12497) |
| Reuse pointer tab layout during Explorer resize · Style recalculation | 65.76 ms | 63.65 ms | 1.03× | [Benchmark](benchmarks/results.md#reusing-the-layout-of-overflowing-pointer-tabs) | [#12497](https://github.com/getpaseo/paseo/pull/12497) |
| Reuse pointer tab layout during Explorer resize · Automation wall time | 391.49 ms | 283.22 ms | 1.38× | [Benchmark](benchmarks/results.md#reusing-the-layout-of-overflowing-pointer-tabs) | [#12497](https://github.com/getpaseo/paseo/pull/12497) |
| Correct scroll during Explorer resize · Renderer task time | 339.99 ms | 286.43 ms | 1.19× renderer task | [Benchmark](benchmarks/results.md#explorer-resize-scroll-correction) | [#12496](https://github.com/getpaseo/paseo/pull/12496) |
| Correct scroll during Explorer resize · Script time | 173.77 ms | 150.32 ms | 1.16× | [Benchmark](benchmarks/results.md#explorer-resize-scroll-correction) | [#12496](https://github.com/getpaseo/paseo/pull/12496) |
| Correct scroll during Explorer resize · Style recalculation | 71.89 ms | 65.76 ms | 1.09× | [Benchmark](benchmarks/results.md#explorer-resize-scroll-correction) | [#12496](https://github.com/getpaseo/paseo/pull/12496) |
| Correct scroll during Explorer resize · Automation wall time | 458.83 ms | 391.49 ms | 1.17× | [Benchmark](benchmarks/results.md#explorer-resize-scroll-correction) | [#12496](https://github.com/getpaseo/paseo/pull/12496) |
| Mount desktop file actions only for file menus · Renderer task time | 372.41 ms | 339.99 ms | 1.1× renderer task | [Benchmark](benchmarks/results.md#mounting-file-actions-from-desktop-file-tab-menus) | [#12495](https://github.com/getpaseo/paseo/pull/12495) |
| Mount desktop file actions only for file menus · Script time | 240.25 ms | 173.77 ms | 1.38× | [Benchmark](benchmarks/results.md#mounting-file-actions-from-desktop-file-tab-menus) | [#12495](https://github.com/getpaseo/paseo/pull/12495) |
| Mount desktop file actions only for file menus · Style recalculation | 63.68 ms | 71.89 ms | 0.89× | [Benchmark](benchmarks/results.md#mounting-file-actions-from-desktop-file-tab-menus) | [#12495](https://github.com/getpaseo/paseo/pull/12495) |
| Mount desktop file actions only for file menus · Automation wall time | 473.92 ms | 458.83 ms | 1.03× | [Benchmark](benchmarks/results.md#mounting-file-actions-from-desktop-file-tab-menus) | [#12495](https://github.com/getpaseo/paseo/pull/12495) |
| Drag Explorer with populated layouts · Renderer task time | 524.00 ms | 375.34 ms | 1.4× renderer task | [Benchmark](benchmarks/results.md#explorer-sidebar-drag-with-populated-layouts) | — |
| Drag Explorer with populated layouts · Script time | 317.23 ms | 229.50 ms | 1.38× | [Benchmark](benchmarks/results.md#explorer-sidebar-drag-with-populated-layouts) | — |
| Drag Explorer with populated layouts · Style recalculation time | 91.90 ms | 65.68 ms | 1.4× | [Benchmark](benchmarks/results.md#explorer-sidebar-drag-with-populated-layouts) | — |
| Drag Explorer with populated layouts · Automation wall time | 622.69 ms | 479.34 ms | 1.3× | [Benchmark](benchmarks/results.md#explorer-sidebar-drag-with-populated-layouts) | — |
| Reuse encoded catalog, 100,000 layouts · Change one sidebar width | Encode 51.944 ms · With parse 202.149 ms | Encode 0.107 ms · With parse 115.163 ms | 485.46× encode · 1.76× with parse | [Benchmark](benchmarks/results.md#reusing-the-encoded-layout-catalog) | — |
| Reuse encoded catalog, 100,000 layouts · Change one focused tab | Encode 105.685 ms · With parse 250.645 ms | Encode 110.093 ms · With parse 214.292 ms | 0.96× encode · 1.17× with parse | [Benchmark](benchmarks/results.md#reusing-the-encoded-layout-catalog) | — |
| Save width without catalog validation · 1,000 layouts | 0.460 ms | 0.237 ms | 1.94× | [Benchmark](benchmarks/results.md#persisting-sidebar-width-with-an-unchanged-layout-catalog) | — |
| Save width without catalog validation · 10,000 layouts | 8.818 ms | 4.221 ms | 2.09× | [Benchmark](benchmarks/results.md#persisting-sidebar-width-with-an-unchanged-layout-catalog) | — |
| Save width without catalog validation · 100,000 layouts | 144.437 ms | 83.957 ms | 1.72× | [Benchmark](benchmarks/results.md#persisting-sidebar-width-with-an-unchanged-layout-catalog) | — |
| Restore unique parent-linked tabs · 10,000 tabs | 4.71 ms | 4.59 ms | 1.03× | [Benchmark](benchmarks/results.md#restoring-parent-linked-tabs-with-unique-ids) | — |
| Restore unique parent-linked tabs · 100,000 tabs | 62.63 ms | 49.35 ms | 1.27× | [Benchmark](benchmarks/results.md#restoring-parent-linked-tabs-with-unique-ids) | — |
| Restore unique parent-linked tabs · 1,000,000 tabs | 1,040.76 ms | 869.41 ms | 1.2× | [Benchmark](benchmarks/results.md#restoring-parent-linked-tabs-with-unique-ids) | — |
| Focus tab with parent links · 1,000 tabs | 0.224 ms | 0.000722 ms | 310.25× | [Benchmark](benchmarks/results.md#focus-changes-with-parent-tab-links) | — |
| Focus tab with parent links · 10,000 tabs | 2.131 ms | 0.001022 ms | 2,085.13× | [Benchmark](benchmarks/results.md#focus-changes-with-parent-tab-links) | — |
| Focus tab with parent links · 100,000 tabs | 28.186 ms | 0.001593 ms | 17,693.66× | [Benchmark](benchmarks/results.md#focus-changes-with-parent-tab-links) | — |
| Focus tab with parent links · 1,000,000 tabs | 682.875 ms | 0.001283 ms | 532,248.64× | [Benchmark](benchmarks/results.md#focus-changes-with-parent-tab-links) | — |
| Batch tab presentation updates · 256 synthetic entries | 0.562 ms | 0.013 ms | 43.23× | [Benchmark](benchmarks/results.md#batched-chat-tab-presentations) | [#12516](https://github.com/getpaseo/paseo/pull/12516) |
| Batch tab presentation updates · 2,048 synthetic entries | 6.252 ms | 0.090 ms | 69.47× | [Benchmark](benchmarks/results.md#batched-chat-tab-presentations) | [#12516](https://github.com/getpaseo/paseo/pull/12516) |
| Batch tab presentation updates · 8,192 synthetic entries | 123.803 ms | 0.186 ms | 665.61× | [Benchmark](benchmarks/results.md#batched-chat-tab-presentations) | [#12516](https://github.com/getpaseo/paseo/pull/12516) |
| Select a chat with overflowing tabs · Renderer task time, median | 83.62 ms | 80.89 ms | 1.03× renderer task | [Benchmark](benchmarks/results.md#chat-selection-with-overflowing-web-tabs) | — |
| Select a chat with overflowing tabs · Renderer task time, maximum | 87.07 ms | 85.53 ms | 1.02× renderer task | [Benchmark](benchmarks/results.md#chat-selection-with-overflowing-web-tabs) | — |
| Select a chat with overflowing tabs · Automation wall time, median | 82.87 ms | 80.25 ms | 1.03× | [Benchmark](benchmarks/results.md#chat-selection-with-overflowing-web-tabs) | — |
| Layout action beside one million unrelated entries (no parent links) · Close | 405.63 ms | 0.87 ms | 466.24× | [Benchmark](benchmarks/results.md#closing-moving-and-splitting-tabs-beside-a-large-pane) | [#12489](https://github.com/getpaseo/paseo/pull/12489) |
| Layout action beside one million unrelated entries (no parent links) · Move | 224.13 ms | 0.30 ms | 747.1× | [Benchmark](benchmarks/results.md#closing-moving-and-splitting-tabs-beside-a-large-pane) | [#12489](https://github.com/getpaseo/paseo/pull/12489) |
| Layout action beside one million unrelated entries (no parent links) · Split | 151.13 ms | 0.42 ms | 359.83× | [Benchmark](benchmarks/results.md#closing-moving-and-splitting-tabs-beside-a-large-pane) | [#12489](https://github.com/getpaseo/paseo/pull/12489) |
| Layout action beside one million unrelated entries (one parent link) · Close | 211.31 ms | 0.97 ms | 217.85× | [Benchmark](benchmarks/results.md#closing-moving-and-splitting-tabs-beside-a-large-pane) | [#12489](https://github.com/getpaseo/paseo/pull/12489) |
| Layout action beside one million unrelated entries (one parent link) · Move | 204.64 ms | 0.37 ms | 553.08× | [Benchmark](benchmarks/results.md#closing-moving-and-splitting-tabs-beside-a-large-pane) | [#12489](https://github.com/getpaseo/paseo/pull/12489) |
| Find the last tab in a million-tab pane before moving or splitting it | 14.38 ms · median | 3.61 ms first lookup, <0.01 ms repeated | 3.98× first lookup | [Benchmark](benchmarks/results.md#tab-lookup-before-closing-moving-or-splitting) | [#12538](https://github.com/getpaseo/paseo/pull/12538) |
| Find an existing tab by predicate at the end of a million-tab pane | 12.55 ms | 7.38 ms | 1.70× | [Benchmark](benchmarks/results.md#tab-lookup-before-closing-moving-or-splitting) | [#12538](https://github.com/getpaseo/paseo/pull/12538) |
| Expand or collapse a folder beside one million files · Tree rebuild median | 666.61 ms | 26.35 ms | 25.30× | [Benchmark](benchmarks/results.md#expanding-a-folder-beside-a-large-file-listing) | [#12541](https://github.com/getpaseo/paseo/pull/12541) |
| List 100,000 actual files in one directory · Daemon metadata | 795.62 ms | 459.78 ms | 1.73× | [Benchmark](benchmarks/results.md#bounded-metadata-reads-for-large-directory-listings) | [#12542](https://github.com/getpaseo/paseo/pull/12542) |
| Longest daemon callback gap while listing 100,000 files | 783.98 ms | 31.00 ms | 25.29× | [Benchmark](benchmarks/results.md#bounded-metadata-reads-for-large-directory-listings) | [#12542](https://github.com/getpaseo/paseo/pull/12542) |
| List one million actual files in one directory · Daemon metadata | No paired timing | 10.53 s | — | [Benchmark](benchmarks/results.md#bounded-metadata-reads-for-large-directory-listings) | [#12542](https://github.com/getpaseo/paseo/pull/12542) |
| Longest daemon callback gap listing one million actual files · Cooperative sort | 2,459.00 ms | 32.28 ms paired run, 1,431.37 ms separate run | 76.17× paired run | [Benchmark](benchmarks/results.md#bounded-metadata-reads-for-large-directory-listings) | [#12542](https://github.com/getpaseo/paseo/pull/12542) |
| Longest daemon callback gap listing one million actual files · Streaming directory enumeration | 1,282.50 ms | 29.10 ms | 44.07× | [Benchmark](benchmarks/results.md#streaming-directory-enumeration) | [#12542](https://github.com/getpaseo/paseo/pull/12542) |
| Longest daemon callback gap listing one million files with daemon-state filtering | 12,329.37 ms | 619.56 ms | 19.90× | [Benchmark](benchmarks/results.md#daemon-state-filtering-during-directory-enumeration) | [#12542](https://github.com/getpaseo/paseo/pull/12542) |
| List and filter one million files with the daemon-state guard | 18.19 s | 17.10 s | 1.06× | [Benchmark](benchmarks/results.md#daemon-state-filtering-during-directory-enumeration) | [#12542](https://github.com/getpaseo/paseo/pull/12542) |
| Identify an inline directory link with one million files | 15,525.96 ms | 5.29 ms | 2,932× | [Benchmark](benchmarks/results.md#probing-an-inline-link-before-opening-the-explorer) | [#12543](https://github.com/getpaseo/paseo/pull/12543) |
| Browse for 30 suggestions in a directory with one million files | 4,967.74 ms | 1,480.40 ms | 3.36× | [Benchmark](benchmarks/results.md#bounded-ranking-for-directory-browse-suggestions) | [#12544](https://github.com/getpaseo/paseo/pull/12544) |
| Browse for 30 suggestions with streaming reads in a million-file directory | 1,792.62 ms | 1,299.06 ms | 1.38× | [Benchmark](benchmarks/results.md#streaming-explicit-directory-browse-suggestions) | — |
| Filter suggestions over 100,000 real files with workspace scan budget · Median | 109.96 ms | 73.01 ms | 1.51× | [Benchmark](benchmarks/results.md#scoring-each-directory-suggestion-once) | [#12554](https://github.com/getpaseo/paseo/pull/12554) |
| Broad fuzzy discovery over one million real files · Median | 5,753.97 ms | 5,488.46 ms | 1.05× | [Benchmark](benchmarks/results.md#scoring-each-directory-suggestion-once) | [#12554](https://github.com/getpaseo/paseo/pull/12554) |
| Retain the top 30 file suggestions · 100,000 real files, workspace budget · Bun median | 67.57 ms | 58.20 ms | 1.16× | [Benchmark](benchmarks/results.md#keeping-only-the-top-file-suggestions-during-a-search) | [#12554](https://github.com/getpaseo/paseo/pull/12554) |
| Retain the top 30 file suggestions · 100,000 real files, workspace budget · PR median | 104.18 ms | 76.14 ms | 1.37× | [Benchmark](benchmarks/results.md#keeping-only-the-top-file-suggestions-during-a-search) | [#12554](https://github.com/getpaseo/paseo/pull/12554) |
| Retain the top 30 file suggestions · One million real files, wide scan · Median | 6,291.98 ms | 4,144.25 ms | 1.52× | [Benchmark](benchmarks/results.md#keeping-only-the-top-file-suggestions-during-a-search) | [#12554](https://github.com/getpaseo/paseo/pull/12554) |
| Search 20 directories with 500,000 total files · Incremental retained heap · Bun | 36,841,254 bytes | 14,045,022 bytes | 2.62× smaller | [Benchmark](benchmarks/results.md#bounding-the-directory-suggestion-cache-by-child-count) | [#12557](https://github.com/getpaseo/paseo/pull/12557) |
| Search 20 directories with 500,000 total files · Incremental retained heap · Upstream | 52,024,464 bytes | 18,824,928 bytes | 2.76× smaller | [Benchmark](benchmarks/results.md#bounding-the-directory-suggestion-cache-by-child-count) | [#12557](https://github.com/getpaseo/paseo/pull/12557) |
| Yield file results directly · 100,000 real files, workspace budget · Bun median | 44.49 ms | 39.78 ms | 1.12× | [Benchmark](benchmarks/results.md#skipping-traversal-iterators-for-file-results) | [#12558](https://github.com/getpaseo/paseo/pull/12558) |
| Yield file results directly · 100,000 real files, workspace budget · Upstream median | 70.71 ms | 64.36 ms | 1.10× | [Benchmark](benchmarks/results.md#skipping-traversal-iterators-for-file-results) | [#12558](https://github.com/getpaseo/paseo/pull/12558) |
| Yield file results directly · One million real files, wide scan · Bun median | 2,297.04 ms | 1,704.79 ms | 1.35× | [Benchmark](benchmarks/results.md#skipping-traversal-iterators-for-file-results) | [#12558](https://github.com/getpaseo/paseo/pull/12558) |
| Eight concurrent cold queries per 100,000-file directory · Bun elapsed | 421.67 ms | 102.09 ms | 4.13× | [Benchmark](benchmarks/results.md#sharing-the-sorted-listing-across-overlapping-cold-searches) | [#12559](https://github.com/getpaseo/paseo/pull/12559) |
| 64 concurrent cold queries per 100,000-file directory · Bun elapsed | 2,030.12 ms | 72.12 ms | 28.15× | [Benchmark](benchmarks/results.md#sharing-the-sorted-listing-across-overlapping-cold-searches) | [#12559](https://github.com/getpaseo/paseo/pull/12559) |
| 64 concurrent cold queries per 100,000-file directory · Bun peak RSS | 581.3 MiB | 92.6 MiB | 6.28× smaller | [Benchmark](benchmarks/results.md#sharing-the-sorted-listing-across-overlapping-cold-searches) | [#12559](https://github.com/getpaseo/paseo/pull/12559) |
| 64 concurrent cold queries per 100,000-file directory · Upstream elapsed | 1,902.06 ms | 301.10 ms | 6.32× | [Benchmark](benchmarks/results.md#sharing-the-sorted-listing-across-overlapping-cold-searches) | [#12559](https://github.com/getpaseo/paseo/pull/12559) |
| Resolve ordinary entries synchronously · 100,000 files, workspace budget · Bun median | 27.16 ms | 22.51 ms | 1.21× | [Benchmark](benchmarks/results.md#resolving-ordinary-search-entries-synchronously) | — |
| Resolve ordinary entries synchronously · One million files, wide scan · Bun median | 1,526.59 ms | 1,335.28 ms | 1.14× | [Benchmark](benchmarks/results.md#resolving-ordinary-search-entries-synchronously) | — |
| Restore a collapsed Explorer across 100 million logical rows | 377.94 ms · 100 million reads | 0.78 ms · zero reads | 487× | [Benchmark](benchmarks/results.md#skipping-unnecessary-explorer-restore-scans) | [#12545](https://github.com/getpaseo/paseo/pull/12545) |
| Restore a saved Explorer folder in the first of 100 million logical rows | 694.21 ms · 100 million reads | 0.28 ms · one read | 2,463× | [Benchmark](benchmarks/results.md#skipping-unnecessary-explorer-restore-scans) | [#12545](https://github.com/getpaseo/paseo/pull/12545) |
| Reveal a file through 15 cached ancestors · Simulated 10 ms per listing | 163.18 ms · 16 requests | 10.93 ms · one request | 14.92× | [Benchmark](benchmarks/results.md#reusing-cached-ancestors-when-revealing-files) | [#12546](https://github.com/getpaseo/paseo/pull/12546) |
| Invalidate an Explorer cache with one million listings while retaining two | 135.85 ms · median | 2.52 µs · two lookups | ~53,800× | [Benchmark](benchmarks/results.md#retaining-only-the-requested-explorer-listings-on-refresh) | [#12547](https://github.com/getpaseo/paseo/pull/12547) |
| Apply refresh replies for 10,000 expanded Explorer directories | 845.15 ms · 20,000 state updates | 3.99 ms · one update | 211.76× | [Benchmark](benchmarks/results.md#batching-explorer-refresh-replies) | [#12548](https://github.com/getpaseo/paseo/pull/12548) |
| Publish a ready Explorer listing with another folder delayed by 100 ms | 100.44 ms | 16.38 ms | 6.13× | [Benchmark](benchmarks/results.md#publishing-explorer-refresh-replies-while-folders-are-still-loading) | [#12548](https://github.com/getpaseo/paseo/pull/12548) |
| Build a warm Explorer tree after expand or collapse beside one million files | 28.90 ms · median | 2.68 µs · median | ~10,780× | [Benchmark](benchmarks/results.md#indexing-cached-explorer-rows-for-the-virtual-list) | [#12541](https://github.com/getpaseo/paseo/pull/12541) |
| Build the Explorer over four million files · Peak process RSS | 1.61 GiB | 1.27 GiB | 20.8% lower | [Benchmark](benchmarks/results.md#allocating-explorer-rows-on-demand) | [#12541](https://github.com/getpaseo/paseo/pull/12541) |
| Build a cold Explorer tree from four million files · Daemon confirms name order | 4,321.10 ms | 199.44 ms | 21.67× | [Benchmark](benchmarks/results.md#reusing-the-daemons-requested-explorer-sort-order) | — |
| Build a cold Explorer tree from four million sorted visible files | 253.17 ms | 0.154 ms | ~1,644× | [Benchmark](benchmarks/results.md#skipping-visibility-scans-for-explorer-listings-without-hidden-entries) | — |
| Index 100 million logical sorted visible file rows | No paired timing | 0.178 ms · zero entry reads | — | [Benchmark](benchmarks/results.md#skipping-visibility-scans-for-explorer-listings-without-hidden-entries) | — |
| Find the last visible path in a name-sorted Explorer with four million files | 161.02 ms · median | 3.99 µs · median | ~40,376× | [Benchmark](benchmarks/results.md#finding-files-in-name-ordered-explorer-listings) | [#12541](https://github.com/getpaseo/paseo/pull/12541) |
| Find the last visible path among 100 million logical name-sorted rows | No paired timing | 55 reads | — | [Benchmark](benchmarks/results.md#finding-files-in-name-ordered-explorer-listings) | [#12541](https://github.com/getpaseo/paseo/pull/12541) |
| Expand one folder among one million logical siblings · Bun entry reads | 1,000,001 | 22 | ~45,455× fewer | [Benchmark](benchmarks/results.md#expanding-a-folder-among-millions-of-sibling-folders) | [#12541](https://github.com/getpaseo/paseo/pull/12541) |
| Expand one folder among one million logical siblings · Upstream warm row index | 248.33 ms | 1.99 ms | 124.62× | [Benchmark](benchmarks/results.md#expanding-a-folder-among-millions-of-sibling-folders) | [#12541](https://github.com/getpaseo/paseo/pull/12541) |
| Expand one folder among 100 million logical siblings | No paired timing | 28 reads | — | [Benchmark](benchmarks/results.md#expanding-a-folder-among-millions-of-sibling-folders) | [#12541](https://github.com/getpaseo/paseo/pull/12541) |
| Restore a saved folder among one million logical siblings · Bun entry reads | 1,000,000 | 22 | ~45,455× fewer | [Benchmark](benchmarks/results.md#restoring-a-saved-folder-in-a-large-explorer-listing) | — |
| Restore a saved folder among one million logical siblings · Bun lookup | 85.08 ms | 0.50 ms | 169.24× | [Benchmark](benchmarks/results.md#restoring-a-saved-folder-in-a-large-explorer-listing) | — |
| Restore a saved folder among 100 million logical siblings · Bun entry reads | — | 28 | — | [Benchmark](benchmarks/results.md#restoring-a-saved-folder-in-a-large-explorer-listing) | — |
| Reveal a file past one million unrelated size-sorted rows · Bun unrelated reads | 1,000,000 | 0 | Scan removed | [Benchmark](benchmarks/results.md#revealing-a-file-without-scanning-unrelated-explorer-folders) | [#12541](https://github.com/getpaseo/paseo/pull/12541) |
| Reveal a file past one million unrelated size-sorted rows · Upstream lookup | 14.38 ms | 0.25 ms | 57.01× | [Benchmark](benchmarks/results.md#revealing-a-file-without-scanning-unrelated-explorer-folders) | [#12541](https://github.com/getpaseo/paseo/pull/12541) |
| Reveal a file past 100 million unrelated logical rows · Bun | — | 0 unrelated reads | — | [Benchmark](benchmarks/results.md#revealing-a-file-without-scanning-unrelated-explorer-folders) | [#12541](https://github.com/getpaseo/paseo/pull/12541) |
| Check 100 million Explorer paths for hidden components · Bun mean | 2,126.76 ms | 1,288.66 ms | 1.65× | [Benchmark](benchmarks/results.md#checking-hidden-explorer-path-components-without-splitting) | [#12562](https://github.com/getpaseo/paseo/pull/12562) |
| Check 100 million Explorer paths for hidden components · Chromium mean | 2,153.05 ms | 1,551.95 ms | 1.39× | [Benchmark](benchmarks/results.md#checking-hidden-explorer-path-components-without-splitting) | [#12562](https://github.com/getpaseo/paseo/pull/12562) |
| Ignore a stale Explorer reply with one million cached workspaces · Bun | 16.37 ms | 0.036 ms | ~460× | [Benchmark](benchmarks/results.md#discarding-stale-explorer-replies-without-copying-workspace-state) | [#12541](https://github.com/getpaseo/paseo/pull/12541) |
| Ignore a stale Explorer reply with 100 million logical workspaces · Map copies | — | 0 | — | [Benchmark](benchmarks/results.md#discarding-stale-explorer-replies-without-copying-workspace-state) | [#12541](https://github.com/getpaseo/paseo/pull/12541) |
| Update one workspace in a one-million-workspace Explorer cache · Bun | 16.28 ms | 0.036 ms | ~449× | [Benchmark](benchmarks/results.md#updating-one-workspace-without-copying-the-explorer-host-cache) | [#12541](https://github.com/getpaseo/paseo/pull/12541) |
| Hover an Explorer row beside 10,000 real files · Chromium development build | No paired timing | 8.8–29.8 ms | — | [Benchmark](benchmarks/results.md#browser-explorer-actions-with-10000-generated-files) | — |
| Expand / collapse a cached folder beside 10,000 real files · Chromium development build | Baseline only | 177.3–415.7 / 149.1–319.5 ms | — | [Benchmark](benchmarks/results.md#browser-explorer-actions-with-10000-generated-files) | — |
| Switch Explorer sort / hide / show dot files beside 10,000 files · Chromium development build | Baseline only | 305.8–483.0 / 196.3–215.0 / 204.5–346.5 ms | — | [Benchmark](benchmarks/results.md#browser-explorer-actions-with-10000-generated-files) | — |
| Refresh the Explorer beside 10,000 files · Chromium development build | Baseline only | 478.3–819.0 ms | — | [Benchmark](benchmarks/results.md#browser-explorer-actions-with-10000-generated-files) | — |
| Apply an unchanged million-file Explorer refresh and read the first size-sorted row · Bun | 284.66 ms | 16.60 ms | 17.15× | [Benchmark](benchmarks/results.md#reusing-unchanged-listings-after-explorer-refresh) | [#12541](https://github.com/getpaseo/paseo/pull/12541) |
| Eight browser panel-state updates with 100,000 saved workspaces · Synchronous input-path work | 500.57 ms | 0.057 ms | Deferred | [Benchmark](benchmarks/results.md#deferring-browser-panel-state-serialization) | [#12568](https://github.com/getpaseo/paseo/pull/12568) |
| Eight browser panel-state updates with 100,000 saved workspaces · Persistence writes | 8 | 1 | 8× fewer | [Benchmark](benchmarks/results.md#deferring-browser-panel-state-serialization) | [#12568](https://github.com/getpaseo/paseo/pull/12568) |
| Warm panel-state flush after metadata updates with 100,000 saved workspaces | 47.41 ms | 3.67 ms | 12.9× | [Benchmark](benchmarks/results.md#caching-panel-path-validation) | [Fork commit](https://github.com/maci0/paseo/commit/9e58201d25e5505162f76d6ca06ec04b4ce59418) |
| Warm panel-state flush after metadata updates with 1,000,000 saved workspaces · Cached path JSON | 42.94 ms | 20.54 ms | 2.09× | [Benchmark](benchmarks/results.md#reusing-panel-path-json) | [Fork commit](https://github.com/maci0/paseo/commit/38525ed3787cae4a31c66b902b7590eca689898f) |
| Chromium warm panel-state flush · 50,000 workspaces | 15.03 ms | 4.51 ms | 3.33× | [Benchmark](benchmarks/results.md#chromium-panel-persistence) | [Fork commit](https://github.com/maci0/paseo/commit/38525ed37) |
| Chromium panel-state storage · 1,000,000 workspaces | Quota error at 100,000 | 1,000,000 restored | Capacity | [Benchmark](benchmarks/results.md#chromium-panel-persistence) | [Fork commit](https://github.com/maci0/paseo/commit/6348dd7b216d899edde40efb2602cb8953c298d8) |
| Chromium first panel-state save after restore · 1,000,000 workspaces | 2,243.30 ms | 686.20 ms | 3.27× | [Benchmark](benchmarks/results.md#first-panel-save-after-browser-restore) | [Fork commit](https://github.com/maci0/paseo/commit/fdcc4410bcdd7bddc91f460e7994b907764bceb1) |
| Repeat identical panel paths · 10,000,000 workspaces | 1,361.32 ms | <0.001 ms | >1,000,000× | [Benchmark](benchmarks/results.md#skipping-unchanged-workspace-panel-paths) | [#12573](https://github.com/getpaseo/paseo/pull/12573) |
| Change panel paths for one workspace · 10,000,000 workspaces | 1,737.26 ms | 0.034 ms | ~51,100× | [Benchmark](benchmarks/results.md#updating-one-panel-path-bucket) | [Fork commit](https://github.com/maci0/paseo/commit/ef42eaddd) |
| Eight panel updates during a slow commit · 1,000,000 workspaces · JSON encoding | 272.34 ms | 66.04 ms | 4.12× | [Benchmark](benchmarks/results.md#coalescing-saves-during-an-active-browser-write) | [#12568](https://github.com/getpaseo/paseo/pull/12568) |
| Warm save after one workspace path edit · 1,000,000 workspaces | 1,735.28 ms | 34.52 ms | 50.27× | [Benchmark](benchmarks/results.md#reusing-encoded-panel-path-buckets) | [Fork commit](https://github.com/maci0/paseo/commit/4a9036f81) |
| Chromium IndexedDB commit after one workspace path edit · 1,000,000 workspaces | 77.10 ms | 1.125 ms | 68.53× | [Benchmark](benchmarks/results.md#incremental-indexeddb-panel-commits-in-chromium) | [Fork commit](https://github.com/maci0/paseo/commit/966ba3c81) |
| Chromium panel catalog restore from IndexedDB · 1,000,000 workspaces | 1,830.00 ms | 716.90 ms | 2.55× | [Benchmark](benchmarks/results.md#restoring-panel-catalogs-directly-from-indexeddb-fragments) | [Fork commit](https://github.com/maci0/paseo/commit/0ae89dc1c) |
| Chromium longest 16 ms heartbeat gap during panel restore · 5,000,000 workspaces | 19,805.90 ms | 81.10 ms | 244× shorter | [Benchmark](benchmarks/results.md#browser-responsiveness-during-panel-restore) | [Fork commit](https://github.com/maci0/paseo/commit/f147cdf65) |
| Chromium panel catalog availability · 5,000,000 workspaces | 7,914.00 ms | 153.90 ms | 51.42× | [Benchmark](benchmarks/results.md#opening-saved-panel-groups-on-demand) | [Fork commit](https://github.com/maci0/paseo/commit/360a3086a) |
| Chromium panel catalog availability · 10,000,000 workspaces | 242.70 ms | 2.60 ms | 93.35× | [Benchmark](benchmarks/results.md#fetching-panel-path-groups-on-workspace-access) | [Fork commit](https://github.com/maci0/paseo/commit/a8456d6b2) |
| Chromium first saved panel path lookup · 10,000,000 workspaces | 16.60 ms | 1.90 ms | 8.74× | [Benchmark](benchmarks/results.md#reading-one-saved-path-entry-from-its-group) | [Fork commit](https://github.com/maci0/paseo/commit/0d6cda83c) |
| Chromium first saved panel path edit · 10,000,000 workspaces | 32.50 ms | 5.00 ms | 6.50× | [Benchmark](benchmarks/results.md#reading-one-saved-path-entry-from-its-group) | [Fork commit](https://github.com/maci0/paseo/commit/0d6cda83c) |
| Return the first 200 entries from a directory with 100,000 real files · Serialized JSON | 11,277,867 bytes | 22,726 bytes | 496.25× smaller | [Benchmark](benchmarks/results.md#paging-large-directory-responses) | — |
| Return the first 200 entries from a directory with 100,000 real files · Service time | 415.95 ms | 394.09 ms | 1.06× | [Benchmark](benchmarks/results.md#paging-large-directory-responses) | — |
| Select the first 200 entries from 100 million generated candidates | No paired timing | 4.36 s · 86 MiB peak RSS | — | [Benchmark](benchmarks/results.md#paging-large-directory-responses) | — |
| List 100,000 real files · Reuse directory path prefixes · Bun median | 300.65 ms | 262.63 ms | 1.14× | [Benchmark](benchmarks/results.md#reusing-the-directory-path-prefix) | [#12542](https://github.com/getpaseo/paseo/pull/12542) |
| List 100,000 real files · Reuse directory path prefixes · PR A/B median | 560.37 ms | 421.36 ms | 1.33× | [Benchmark](benchmarks/results.md#reusing-the-directory-path-prefix) | [#12542](https://github.com/getpaseo/paseo/pull/12542) |
| Enumerate and order a real 100,000-file directory | 455.56 ms | 443.27 ms | 1.03× | [Benchmark](benchmarks/results.md#reusing-the-daemons-requested-explorer-sort-order) | — |
| Longest callback gap during enumeration and ordering of 100,000 real files | 12.64 ms | 4.29 ms | 2.94× | [Benchmark](benchmarks/results.md#reusing-the-daemons-requested-explorer-sort-order) | — |
| First file Explorer tree build sorted by modified time · One million files | 8,154.64 ms | 957.62 ms | 8.52× | [Benchmark](benchmarks/results.md#expanding-a-folder-beside-a-large-file-listing) | [#12541](https://github.com/getpaseo/paseo/pull/12541) |
| Switch one million daemon-ordered Explorer files to modified order · Bun median | 554.14 ms | 355.65 ms | 1.56× | [Benchmark](benchmarks/results.md#switching-an-explorer-listing-to-modified-time-order) | — |
| Switch one million daemon-ordered Explorer files to modified order · Median peak RSS | 374.4 MiB | 363.0 MiB | 3.1% lower | [Benchmark](benchmarks/results.md#switching-an-explorer-listing-to-modified-time-order) | — |
| First name-sorted Explorer tree build · One million files · Filtered listing | 1,423–1,555 ms | 1,297–1,355 ms | 1.12× mean | [Benchmark](benchmarks/results.md#avoiding-a-second-copy-of-visible-explorer-entries) | — |
| Update the file filter 10,000 times while retaining 100 displayed matches | 111.52–116.19 ms | 0.33–0.46 ms | 289× mean | [Benchmark](benchmarks/results.md#reusing-file-filter-matches-while-typing) | — |
| Prepare reveal lookup after a million-row Explorer list update with no pending reveal | 9.06 ms | <0.01 ms | Full scan removed | [Benchmark](benchmarks/results.md#file-explorer-reveal-lookup-on-demand) | [#12541](https://github.com/getpaseo/paseo/pull/12541) |
| Find a pending reveal at the end of a million-row Explorer list following an update | 12.38 ms | 8.36 ms | 1.48× | [Benchmark](benchmarks/results.md#file-explorer-reveal-lookup-on-demand) | [#12541](https://github.com/getpaseo/paseo/pull/12541) |
| Check whether a file is open among one million agent tabs | 12.27 ms | 6.53 ms | 1.88× | [Benchmark](benchmarks/results.md#tab-lookup-before-closing-moving-or-splitting) | [#12538](https://github.com/getpaseo/paseo/pull/12538) |
| Layout action beside one million unrelated entries (one parent link) · Split | 170.89 ms | 0.35 ms | 488.26× | [Benchmark](benchmarks/results.md#closing-moving-and-splitting-tabs-beside-a-large-pane) | [#12489](https://github.com/getpaseo/paseo/pull/12489) |
| Layout action beside one million unrelated entries (dense parent membership) · Close | 406.81 ms | 74.84 ms | 5.44× | [Benchmark](benchmarks/results.md#closing-moving-and-splitting-tabs-beside-a-large-pane) | [#12489](https://github.com/getpaseo/paseo/pull/12489) |
| Layout action beside one million unrelated entries (dense parent membership) · Move | 180.53 ms | 31.33 ms | 5.76× | [Benchmark](benchmarks/results.md#closing-moving-and-splitting-tabs-beside-a-large-pane) | [#12489](https://github.com/getpaseo/paseo/pull/12489) |
| Layout action beside one million unrelated entries (dense parent membership) · Split | 156.25 ms | 32.50 ms | 4.81× | [Benchmark](benchmarks/results.md#closing-moving-and-splitting-tabs-beside-a-large-pane) | [#12489](https://github.com/getpaseo/paseo/pull/12489) |
| Layout action beside one million unrelated entries (validate only referenced links) · Close | 98.40 ms | 1.64 ms | 60× | [Benchmark](benchmarks/results.md#closing-moving-and-splitting-tabs-beside-a-large-pane) | [#12489](https://github.com/getpaseo/paseo/pull/12489) |
| Layout action beside one million unrelated entries (validate only referenced links) · Move | 51.45 ms | 0.64 ms | 80.39× | [Benchmark](benchmarks/results.md#closing-moving-and-splitting-tabs-beside-a-large-pane) | [#12489](https://github.com/getpaseo/paseo/pull/12489) |
| Layout action beside one million unrelated entries (validate only referenced links) · Split | 46.62 ms | 0.46 ms | 101.35× | [Benchmark](benchmarks/results.md#closing-moving-and-splitting-tabs-beside-a-large-pane) | [#12489](https://github.com/getpaseo/paseo/pull/12489) |
| Look up browser focus 30 times within one million-entry pane | 78.06 ms | 0.621 ms warm | 125.7× | [Benchmark](benchmarks/results.md#repeated-focus-inside-one-large-pane) | — |
| Resolve focused browser 30 times beside a million unrelated tab references | 747.90 ms | 0.167 ms | 4,478.44× | [Benchmark](benchmarks/results.md#focused-browser-lookup-across-split-panes) | — |
| Handle 100 unrelated pending-draft notifications over one million tab positions | 311.10 ms · 100 million positions read | 0.253 ms · zero result changes | 1,229.64× | [Benchmark](benchmarks/results.md#pending-draft-notifications-on-the-workspace-screen) | — |
| Skip duplicate clamped divider previews over 100 million moves | 1.40 s · 100 million callbacks | 0.49 s · two callbacks | 2.86× | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun6-repeated-divider-previews) | — |
| Highlight pane divider on fine-pointer hover | 150 ms explicit timer | CSS feedback · no physical frame timing | — | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun5-divider-hover-feedback) | — |
| Highlight workspace timestamp on hover | 60 ms action-button timer | Color follows pointer state directly | — | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun4-workspace-timestamp-hover) | — |
| Calculate split-pane drag previews | 127 ms synthetic calculation | 2.3 ms · browser next-frame p95 16.3 → 17.3 ms | 55.22× | [Benchmark](benchmarks/results.md#revision-118-split-pane-drag-previews) | — |
| Reuse records while inserting a tab · 100,000 existing tabs | 9.39 ms | 3.12 ms | 3.01× | [Benchmark](benchmarks/results.md#reusing-existing-tab-records-during-insertion) | — |
| Reuse records while inserting a tab · 1,000,000 existing tabs | 112.98 ms | 44.30 ms | 2.55× | [Benchmark](benchmarks/results.md#reusing-existing-tab-records-during-insertion) | — |
| Reuse records while inserting a tab · 10,000,000 existing tabs | 901.69 ms | 391.94 ms | 2.3× | [Benchmark](benchmarks/results.md#reusing-existing-tab-records-during-insertion) | — |
| Insert a new tab · 100,000 existing tabs | 24.51 ms | 11.68 ms | 2.1× | [Benchmark](benchmarks/results.md#inserting-a-new-workspace-tab) | — |
| Insert a new tab · 1,000,000 existing tabs | 293.94 ms | 102.02 ms | 2.88× | [Benchmark](benchmarks/results.md#inserting-a-new-workspace-tab) | — |
| Hover chat close button, renderer task median / max · From tab body onto close button | 7.99 / 15.75 ms | 3.84 / 5.53 ms | 2.08× median · 2.85× max | [Benchmark](benchmarks/results.md#moving-onto-a-chat-tabs-close-button) | — |
| Hover chat close button, renderer task median / max · From close button back to tab body | 8.23 / 13.56 ms | 4.01 / 6.39 ms | 2.05× median · 2.12× max | [Benchmark](benchmarks/results.md#moving-onto-a-chat-tabs-close-button) | — |
| Derive descriptors on focus changes in a 100,000-tab synthetic pane | 17.67 ms | 0.00033 ms after first pass | 53,545.45× | [Benchmark](benchmarks/results.md#reusing-workspace-tab-descriptors-across-focus-changes) | — |
| Save one changed workspace layout · 1,000 saved workspaces | 7.58 ms | 0.50 ms | 15.16× | [Benchmark](benchmarks/results.md#saving-one-changed-workspace-layout) | — |
| Save one changed workspace layout · 10,000 saved workspaces | 90.81 ms | 8.45 ms | 10.75× | [Benchmark](benchmarks/results.md#saving-one-changed-workspace-layout) | — |
| Select open tab, normalized layout · 1,000 tabs | 0.149 ms | 0.003 ms | 49.67× | [Benchmark](benchmarks/results.md#selecting-an-open-tab) | — |
| Select open tab, normalized layout · 10,000 tabs | 1.742 ms | 0.016 ms | 108.88× | [Benchmark](benchmarks/results.md#selecting-an-open-tab) | — |
| Select open tab, normalized layout · 100,000 tabs | 27.738 ms | 0.189 ms | 146.76× | [Benchmark](benchmarks/results.md#selecting-an-open-tab) | — |
| Select open tab, reused membership · 10,000 tabs | 0.248 ms | 0.00254 ms | 97.64× | [Benchmark](benchmarks/results.md#selecting-an-open-tab) | — |
| Select open tab, reused membership · 100,000 tabs | 5.779 ms | 0.00083 ms | 6,962.65× | [Benchmark](benchmarks/results.md#selecting-an-open-tab) | — |
| Select open tab, reused membership · 1,000,000 tabs | 189.034 ms | 0.00114 ms | 165,819.3× | [Benchmark](benchmarks/results.md#selecting-an-open-tab) | — |

## History, chat, search, and conversation paging

| Improvement or workload | Before | After | Speedup | Details | Upstream PR |
| --- | --- | --- | --- | --- | --- |
| Indexed hydration of 1,000 synthetic tool events in Chrome | 78 ms | 1.1 ms | 70.91× | [Desktop hydration benchmark](docs/bun-desktop.md#included-ui-performance-patch) | — |
| Indexed hydration of 5,000 synthetic tool events in Chrome | 1,642 ms | 3.1 ms | 529.68× | [Desktop hydration benchmark](docs/bun-desktop.md#included-ui-performance-patch) | — |
| Indexed hydration of 10,000 synthetic tool events in Chrome | 6,708.5 ms | 5.8 ms | 1,156.64× | [Desktop hydration benchmark](docs/bun-desktop.md#included-ui-performance-patch) | — |
| Hydrate 5,000 turns with 15,000 rows | 1,547 ms | 45.6 ms | 33.93× | [Benchmark](benchmarks/results.md#history-and-workspace-workloads) | — |
| Reopen a loaded 10,000-turn transcript | 250.7 ms | 26.2 ms | 9.57× | [Benchmark](benchmarks/results.md#history-and-workspace-workloads) | — |
| Read a full 10,000-turn SQLite transcript | 181.9 ms | 100.4 ms | 1.81× | [Benchmark](benchmarks/results.md#history-and-workspace-workloads) | — |
| Apply 200 live tool updates over 10,000 retained groups | 24.1 ms | 0.19 ms | 126.84× | [Benchmark](benchmarks/results.md#history-and-workspace-workloads) | — |
| Load a 10-entry page from 480 workspaces | 6.62 ms | 0.89 ms | 7.44× | [Benchmark](benchmarks/results.md#history-and-workspace-workloads) | — |
| Rewind 9,000 turns from a 10,000-turn SQLite history | 66.0 ms | 47.2 ms | 1.4× | [Benchmark](benchmarks/results.md#history-and-workspace-workloads) | — |
| Prune 500 deleted subtrees from 10,000 directories | 7,871 ms process CPU | 5.2 ms process CPU | 1,513.65× | [Benchmark](benchmarks/results.md#history-and-workspace-workloads) | — |
| Rewind 900,000 SQLite turns | 9.28 s · 5.58 GiB RSS | 6.81 s · 0.89 GiB RSS | 1.36× | [Benchmark](benchmarks/results.md#million-turn-workloads) | — |
| Reveal the first match in one million synthetic hits | 5,000 requests | 1 request | 5,000× fewer requests | [Benchmark](benchmarks/results.md#million-turn-workloads) | — |
| Read the latest 120 prompts | No paired timing | 0.27 ms median | — | [Benchmark](benchmarks/results.md#million-turn-workloads) | — |
| Open the latest rewind in one million turns, wall | 921 ms | 0.30 ms | 3,070× | [Benchmark](benchmarks/results.md#streamed-writes-and-latest-turn-rewinds) | — |
| Complete the latest rewind in one million turns, wall | 828 ms | 12.5 ms with prompt-read skip · 0.44 ms with the prompt index | 66.24× with skip · 1,881.82× with index | [Benchmark](benchmarks/results.md#streamed-writes-and-latest-turn-rewinds) | — |
| Complete a rewind with 9,000 child scopes, wall | 44.9–45.3 ms | 22.9–23.4 ms | 1.92×–1.98× elapsed range | [Benchmark](benchmarks/results.md#streamed-writes-and-latest-turn-rewinds) | — |
| Open one million JSON conversations with bounded reads | 4.83 s · 2.92 GiB RSS | 4.48 s · 1.47 GiB RSS | 1.08× | [Benchmark](benchmarks/results.md#conversation-catalogs-subagent-fan-out-and-watcher-bursts) | — |
| Open one million JSON conversations after removing duplicate maps | 4.39 s · 1.51 GiB RSS | 3.91 s · 1.23 GiB RSS | 1.12× | [Benchmark](benchmarks/results.md#conversation-catalogs-subagent-fan-out-and-watcher-bursts) | — |
| Open ten million JSON conversations after removing duplicate maps | 145.24 s · 8.01 GiB RSS | 72.91 s · 6.77 GiB RSS | 1.99× | [Benchmark](benchmarks/results.md#conversation-catalogs-subagent-fan-out-and-watcher-bursts) | — |
| Delete 64 conversations with tied latest-prompt timestamps | 22.05 s | 17.96 ms | 1,227.73× | [Benchmark](benchmarks/results.md#conversation-catalogs-subagent-fan-out-and-watcher-bursts) | — |
| Recover a 10,000-record catalog of already closed conversations | 1.29 s · 10,000 writes | 0.26 ms · 0 writes | 4,961.54× | [Benchmark](benchmarks/results.md#conversation-catalogs-subagent-fan-out-and-watcher-bursts) | — |
| Look up one of 10,000 subagents | 11.2 ms | 0.0033 ms | 3,393.94× | [Benchmark](benchmarks/results.md#conversation-catalogs-subagent-fan-out-and-watcher-bursts) | — |
| Route 500 Git index events across 1,200 worktrees | 781 ms | 1.50 ms | 520.67× | [Benchmark](benchmarks/results.md#conversation-catalogs-subagent-fan-out-and-watcher-bursts) | — |
| Rank first page, candidates 1,000,000 | Wall 452 ms · CPU 472 ms | Wall 175 ms · CPU 186 ms | 2.58× wall · 2.54× CPU | [Benchmark](benchmarks/results.md#conversation-catalogs-subagent-fan-out-and-watcher-bursts) | — |
| Rank first page, candidates 10,000,000 | Wall 6.63 s · CPU 6.63 s | Wall 2.03 s · CPU 2.08 s | 3.27× wall · 3.19× CPU | [Benchmark](benchmarks/results.md#conversation-catalogs-subagent-fan-out-and-watcher-bursts) | — |
| Read 12 active children from 100,000 persisted children | 78.3 ms | 0.034 ms | 2,302.94× | [Benchmark](benchmarks/results.md#sparse-subagent-activity) | — |
| Append a prompt and 64 reply chunks after ten million turns | No paired timing | 6.56 ms median | — | [Benchmark](benchmarks/results.md#ten-million-turn-append) | — |
| Discover ten million conversations · One workspace per conversation | Wall 8.79 s · CPU 14.67 s · RSS 6.56 GiB | Wall 4.87 s · CPU 7.08 s · RSS 3.99 GiB | 1.8× wall · 2.07× CPU | [Benchmark](benchmarks/results.md#ten-million-conversation-discovery) | — |
| Discover ten million conversations · Ten million in one workspace | Wall 1.95 s · CPU 4.93 s · RSS 3.18 GiB | Wall 0.58 s · CPU 1.67 s · RSS 1.93 GiB | 3.36× wall · 2.95× CPU | [Benchmark](benchmarks/results.md#ten-million-conversation-discovery) | — |
| Search 500,000 SQLite turns · Common term, first page | Wall 2.49 ms · CPU 3.21 ms | Wall 0.97 ms · CPU 3.39 ms | 2.57× wall · 0.95× CPU | [Benchmark](benchmarks/results.md#ten-million-turn-sqlite-history-search) | — |
| Search 500,000 SQLite turns · Missing term | Wall 2.02 s · CPU 2.08 s | Wall 1.96 s · CPU 1.99 s | 1.03× wall · 1.05× CPU | [Benchmark](benchmarks/results.md#ten-million-turn-sqlite-history-search) | — |
| Search 500,000 SQLite turns · Rare final-turn hit | Wall 1.93 s · CPU 1.97 s | Wall 2.44 s · CPU 2.42 s | 0.79× wall · 0.81× CPU | [Benchmark](benchmarks/results.md#ten-million-turn-sqlite-history-search) | — |
| Search 500,000 SQLite turns · Deep cursor | Wall 0.26 ms · CPU 0.43 ms | Wall 0.32 ms · CPU 0.32 ms | 0.81× wall · 1.34× CPU | [Benchmark](benchmarks/results.md#ten-million-turn-sqlite-history-search) | — |
| Seed one million SQLite turns in batches | 75.41 s · 66.61 s process CPU | 68.38 s · 48.85 s process CPU | 1.1× | [Benchmark](benchmarks/results.md#batched-timeline-writes) | — |
| Trigram search index experiment, 500,000 turns | No paired timing | 16.82 s index build · 0.027 ms missing-term lookup | — | [Benchmark](benchmarks/results.md#trigram-index-trial) | — |
| Wrap Chat Find backward over ten million hits without match-list copies | 612.66 ms · 2.84 GiB RSS | 387.63 ms · 2.45 GiB RSS | 1.58× | [Benchmark](benchmarks/results.md#chat-find-with-ten-million-matching-messages) | — |
| Wrap Chat Find backward over ten million hits with larger pages | 469.27 ms · 49,999 requests | 286.15 ms · 2,442 requests | 1.64× | [Benchmark](benchmarks/results.md#chat-find-with-ten-million-matching-messages) | — |
| Wrap over 100,000 hits with a 5 ms simulated request delay | 2.53 s · 499 requests | 131 ms · 25 requests | 19.31× | [Benchmark](benchmarks/results.md#chat-find-with-ten-million-matching-messages) | — |
| Share a missing-query scan across 128 callers with a warm page cache | 12.86 s · 15.40 ms first timer | 124 ms · 1.33 ms first timer | 11.58× first | [Benchmark](benchmarks/results.md#concurrent-searches-of-one-ten-million-turn-history) | — |
| Discover conversations for 100 requested workspaces in a million-workspace fixture | 347.2 ms, full discovery | 0.78 ms, scoped discovery | 445.13× | [Benchmark](benchmarks/results.md#conversation-paging-at-100-million-records) | — |
| Rank a midpoint page across 100 million conversations | 21.39 s · 18.17 GiB RSS | 13.73 s · 16.90 GiB RSS | 1.56× | [Benchmark](benchmarks/results.md#conversation-paging-at-100-million-records) | — |
| Read 32 active conversations in a workspace with one million records | 99.87 ms | 0.0032 ms | 31,209.38× | [Benchmark](benchmarks/results.md#active-workspace-reads-with-deep-archives) | — |
| Open a pre-seeded ten-million-record catalog for startup reads | 33.16 s | 1.49 ms with SQLite indexes | 22,255.03× | [Benchmark](benchmarks/results.md#active-workspace-reads-with-deep-archives) | — |
| Read global prompt recency within a million-conversation workspace | 3.17 s | 0.034 ms | 93,235.29× | [Benchmark](benchmarks/results.md#active-workspace-reads-with-deep-archives) | — |
| Look up a previous provider session in one million records | 4.25 s | 0.216 ms | 19,675.93× | [Benchmark](benchmarks/results.md#provider-session-lookups) | — |
| Resolve active conversations for one million requested workspace IDs | 5.68 s | 35.98 ms | 157.87× | [Benchmark](benchmarks/results.md#sparse-workspace-queries) | — |
| Reopen a pre-seeded 100-million-record catalog | No paired timing | 1.95 ms · 105.5 MiB initialization RSS | — | [Benchmark](benchmarks/results.md#100-million-record-catalog-reopen) | — |
| Resolve daemon execution ownership across one million records | 2.82 s | 0.148 ms | 19,054.05× | [Benchmark](benchmarks/results.md#daemon-execution-ownership) | — |
| Read 12 selected children from 100 million persisted descriptors | No paired timing | 0.034 ms median | — | [Benchmark](benchmarks/results.md#selected-child-activity-across-100-million-descriptors) | — |
| Project 200 History entries across each of 40 mock hosts | 9.75 ms | 5.20 ms | 1.88× | [Benchmark](benchmarks/results.md#history-navigation-and-page-projection) | — |
| Classify 100 million generated History dates | 13,217 ms | 454 ms | 29.11× | [Benchmark](benchmarks/results.md#history-date-section-classification) | — |
| Evaluate 100,000 typo-tolerant History metadata matches | 233.13 ms | 142.40 ms | 1.64× | [Benchmark](benchmarks/results.md#history-metadata-matching) | [#12455](https://github.com/getpaseo/paseo/pull/12455) |
| Discover one million workspace-inclusive conversations | 260.51 ms · one million workspace lookups | 56.10 ms · zero lookups | 4.64× | [Benchmark](benchmarks/results.md#workspace-inclusive-agent-discovery) | — |
| Prefilter active projects for ten queries against one million projects | 127 ms · ten million reads | 0.62 ms · 320 reads | 204.84× | [Benchmark](benchmarks/results.md#revision-110-project-resolution-for-active-conversation-pages) | — |
| Rank recency across 100 million distinct stored conversations | 28.55 s | 27.81 s | 1.03× | [Benchmark](benchmarks/results.md#revision-111-stored-conversation-recency-ranking) | — |
| Score history text for one million records sharing four placements | 1,112 ms typo query · 1,108 ms miss | 494 ms typo query · 489 ms miss | 2.25× | [Benchmark](benchmarks/results.md#revision-112-conversation-history-text-matching) | — |
| Scan 100 million rows before a sole match, yielding to the event loop | 10.10 s · immediate callback waits about 10.10 s | 3.88 s · callback after 2.17 ms | 2.6× | [Benchmark](benchmarks/results.md#revision-113-conversation-placement-and-scan-fairness) | — |
| Rank a million candidates cooperatively | 283 ms total · first callback after 283.33 ms | 296 ms total · first callback after 3.73 ms | 0.96× | [Benchmark](benchmarks/results.md#revision-114-bounded-conversation-ranking-and-event-loop-latency) | — |
| Filter and rank a sparse search over 100 million candidates | 33.98 s | 4.13 s | 8.23× | [Benchmark](benchmarks/results.md#revision-115-bounded-conversation-history-search) | — |
| Filter one million stored conversations before projecting snapshots | 1,138 ms · 999,500 projections | 296 ms · 201 projections | 3.84× | [Benchmark](benchmarks/results.md#revision-116-deferred-stored-conversation-snapshots) | [#10664](https://github.com/getpaseo/paseo/pull/10664) |
| Index date sections across 100 million sorted logical History rows | 3.81 s · 100 million reads | 0.32 ms · 104 reads | 11,906.25× | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun10-history-date-section-index) | — |
| Index ordered History pages containing one million rows | 78 ms · one million reads | 1.8 ms · 9,998 reads | 43.33× | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun11-chronological-history-page-index) | — |
| Index History with one overlapping page pair across one million rows | 65.9 ms · one million reads | 2.5 ms · 10,400 reads | 26.36× | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun12-overlapping-history-pages) | — |
| Allocate indexes for 500,000 History pages | 73.5 ms ordered · 71.5 ms overlap | 61.8 ms ordered · 65.2 ms overlap | 1.19× | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun13-history-page-index-allocation) | — |
| Reuse History index on revisit over 100 million logical rows | Rebuild on revisit | 75.0 ms initial build · 0.22 µs cached lookup | — | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun14-history-revisits) | — |
| Identify date sections for 100 million older rows | 108 reads | One read | — | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun15-history-date-boundaries) | — |
| Bound History placement caching over one million distinct workspaces | 444 ms · 197 MiB peak unit memory | 166 ms · 46.5 MiB | 2.67× | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun16-history-placement-cache) | — |
| Cold archived listing with 500,000 stored and 32 active agents | 1,348 ms · 533 MiB RSS | 887 ms · 410 MiB RSS | 1.52× | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun17-archived-catalog-reads) | — |
| Batch a sparse History search over 500,000 SQLite records | 1,002 ms · 426 MiB RSS · 930 ms first heartbeat | 795 ms · 214 MiB RSS · 10 ms heartbeat | 1.26× | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun18-archived-search-batches) | — |
| Batch the first unfiltered History page over 500,000 records | 1,004 ms · 430 MiB RSS · 951 ms first heartbeat | 963 ms · 216 MiB RSS · 11 ms heartbeat | 1.04× | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun19-unfiltered-history-batches) | — |
| Seek newest-first History pages over one million distinct timestamps | No paired timing | 5.39 ms first page · 1.82 ms midpoint | — | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun20-indexed-history-pages) | — |
| Seek History pages over 500,000 tied timestamps | 870 ms first · 863 ms midpoint | 5.03 ms first · 1.43 ms midpoint | 172.96× first · 603.5× midpoint | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun21-history-timestamp-ties) | — |
| Score one million fuzzy History matches | 1.60 s | 477 ms | 3.35× | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun22-fuzzy-history-scoring) | [#12449](https://github.com/getpaseo/paseo/pull/12449) |
| Clear History search to restored DOM row | 206.6 ms desktop · 205.2 ms compact | 6.2 ms desktop · 4.9 ms compact | 33.32× desktop · 41.88× compact | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun23-clearing-history-search) | [#12450](https://github.com/getpaseo/paseo/pull/12450) |
| Measure History opening phases at 48 workspaces | Baseline only | 83.7 ms first click-to-row · 60.1 ms cached median | — | [Benchmark](benchmarks/results.md#history-navigation-phases-on-paseo-bun-0201-bun23) | — |
| Reselect active History navigation item | Pushes a duplicate screen and clears search | Retains the active screen and search | — | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun24-reselecting-history) | [#12451](https://github.com/getpaseo/paseo/pull/12451) |
| Score exact tokens across 100 million four-field rows | 29.40 s | 27.95 s | 1.05× | [Benchmark](benchmarks/results.md#exact-token-matches-in-multi-field-search) | — |
| Compute search highlight spans across 100 million mixed fields | 9.14 s | 7.47 s | 1.22× | [Benchmark](benchmarks/results.md#search-result-highlight-spans) | [#12454](https://github.com/getpaseo/paseo/pull/12454) |
| Match recurring History titles in 100 million checks | 25.99 s | 4.00 s | 6.5× | [Benchmark](benchmarks/results.md#repeated-titles-in-history-search) | [#12455](https://github.com/getpaseo/paseo/pull/12455) |
| Reuse search matcher state across 100 million History candidates | 54.50 s | 38.79 s | 1.41× | [Benchmark](benchmarks/results.md#reusing-history-search-state-across-batches) | [#12455](https://github.com/getpaseo/paseo/pull/12455) |
| Apply 100 million status, project and label filters | 4.19 s | 1.29 s | 3.25× | [Benchmark](benchmarks/results.md#status-project-and-label-filters) | [#12456](https://github.com/getpaseo/paseo/pull/12456) |
| Select History from populated sidebar, first row to DOM | 652.7 ms first · 367.0 ms cached | 334.7 ms first · 254.4 ms cached | 1.95× first · 1.44× cached | [Benchmark](benchmarks/results.md#sidebar-selection-during-history-navigation) | [#12460](https://github.com/getpaseo/paseo/pull/12460) |
| Seed and close a million-record SQLite catalog | 17.01 s | 12.32 s | 1.38× | [Benchmark](benchmarks/results.md#batching-sqlite-agent-catalog-snapshot-imports) | — |
| Sparse request, one matching workspace · 1,000,000 requested IDs | 14.47 ms | 0.132 ms | 109.62× | [Benchmark](benchmarks/results.md#sparse-requests-with-one-matching-workspace) | — |
| Sparse request, one matching workspace · 10,000,000 requested IDs | 114.50 ms | 0.174 ms | 658.05× | [Benchmark](benchmarks/results.md#sparse-requests-with-one-matching-workspace) | — |
| Sparse request, two matching workspaces · 1,000,000 requested IDs | 14.52 ms | 6.74 ms | 2.15× | [Benchmark](benchmarks/results.md#sparse-requests-with-one-matching-workspace) | — |
| Sparse request, two matching workspaces · 10,000,000 requested IDs | 134.01 ms | 52.60 ms | 2.55× | [Benchmark](benchmarks/results.md#sparse-requests-with-one-matching-workspace) | — |
| Resolve prompt recency across ten million sparse workspace IDs | 70.19 s | 0.0089 ms | 7,886,516.85× | [Benchmark](benchmarks/results.md#prompt-recency-for-sparse-workspace-requests) | — |
| Read loaded workspace indexes · 1,000,000 | Conversations 11.95 ms · Prompts 3.97 ms | Conversations 0.0088 ms · Prompts 0.0036 ms | 1,357.95× conversations · 1,102.78× prompts | [Benchmark](benchmarks/results.md#sparse-requests-against-loaded-workspace-indexes) | [#12477](https://github.com/getpaseo/paseo/pull/12477) |
| Read loaded workspace indexes · 10,000,000 | Conversations 105.68 ms · Prompts 37.20 ms | Conversations 0.0091 ms · Prompts 0.0040 ms | 11,613.19× conversations · 9,300× prompts | [Benchmark](benchmarks/results.md#sparse-requests-against-loaded-workspace-indexes) | [#12477](https://github.com/getpaseo/paseo/pull/12477) |
| Search an archived catalog with 100 million persisted records | No paired timing | 240.93 s · 16.46 ms initial heartbeat | — | [Benchmark](benchmarks/results.md#archived-search-over-100-million-persisted-records) | — |
| Search one million archived records with one title match | 3,925 ms | 3.37 ms | 1,164.69× | [Benchmark](benchmarks/results.md#pruning-untitled-records-from-archived-history-search) | — |
| Search one million archived records with title and workspace matches | 3,441.86 ms · one million reads | 4.51 ms · two reads | 763.16× | [Benchmark](benchmarks/results.md#sparse-archived-search-with-a-workspace-name-match) | — |
| Seek History through tied decimal IDs · Archived History listing | First 2,368.71 ms · Midpoint 2,310.54 ms | First 5.21 ms · Midpoint 1.51 ms | 454.65× first · 1,530.16× midpoint | [Benchmark](benchmarks/results.md#tied-history-pages-with-decimal-conversation-ids) | — |
| Seek History through tied decimal IDs · Dense workspace-name search | First 2,543.88 ms · Midpoint 2,324.08 ms | First 7.84 ms · Midpoint 2.72 ms | 324.47× first · 854.44× midpoint | [Benchmark](benchmarks/results.md#tied-history-pages-with-decimal-conversation-ids) | — |
| Stop SQLite placement preflight after cancellation | 0.743 ms · 4,097 workspace positions read | 0.267 ms · zero positions read | 2.78× | [Benchmark](benchmarks/results.md#cancelling-superseded-history-searches) | [#12480](https://github.com/getpaseo/paseo/pull/12480) |
| Replace 10,000 records in a cold 100,000-record SQLite catalog | 387.10 ms · 10,000 reads | 296.98 ms · zero reads | 1.3× | [Benchmark](benchmarks/results.md#replacing-existing-agent-catalog-records) | — |
| Read provider subagent activity ten times beside 100,000 idle entries | 176.81 ms · one million idle visits | 0.25 ms · zero idle visits | 707.24× | [Benchmark](benchmarks/results.md#provider-subagent-activity-beside-idle-agents) | — |
| Window the web History list · Mounted History rows on all four opens | 128 | 46 | 2.78× fewer mounted rows | [Benchmark](benchmarks/results.md#web-history-render-window) | — |
| Window the web History list · First row on cold open | 48.60 ms | 51.40 ms | 0.95× | [Benchmark](benchmarks/results.md#web-history-render-window) | — |
| Window the web History list · First row on cached open, median of three | 25.50 ms | 32.20 ms | 0.79× | [Benchmark](benchmarks/results.md#web-history-render-window) | — |
| Window the web History list · Renderer task time on cached open, median of three | 49.13 ms | 41.81 ms | 1.18× renderer task | [Benchmark](benchmarks/results.md#web-history-render-window) | — |
| Cooperatively scan a cursor page across 100 million synthetic rows | 6.70 s · 68 MiB peak | 14.09 s · 54.1 MiB peak | 0.48× | [Benchmark](benchmarks/results.md#bounded-memory-cursor-paging-over-100-million-synthetic-conversations) | — |
| Yield cadence test · 2 ms adaptive slice | Wall 7.13 s · Timer p95 0.63 ms · Timer max 1.44 ms | Wall 6.91 s · Timer p95 2.33 ms · Timer max 3.99 ms | 1.03× wall · 0.27× timer p95 · 0.36× timer max | [Benchmark](benchmarks/results.md#yield-cadence-over-100-million-conversation-candidates) | — |
| Yield cadence test · 0.75 ms adaptive slice | Wall 8.29 s · Timer p95 0.80 ms · Timer max 13.03 ms | Wall 8.25 s · Timer p95 1.25 ms · Timer max 5.71 ms | 1× wall · 0.64× timer p95 · 2.28× timer max | [Benchmark](benchmarks/results.md#yield-cadence-over-100-million-conversation-candidates) | — |
| Check page boundary before cursor at 100 million conversation candidates | 7.03 s near newest | 6.69 s | 1.05× | [Benchmark](benchmarks/results.md#cursor-position-and-insertion-order-at-100-million-conversations) | — |
| Tied timestamp experiment · Replace already-dominated prefixes in oldest-first input | Wall 6.44 s · Timer p95 0.57 ms | Wall 6.45 s · Timer p95 0.83 ms | 1× wall · 0.69× timer p95 | [Benchmark](benchmarks/results.md#paging-100-million-conversations-with-tied-timestamps) | — |
| Tied timestamp experiment · Replace already-dominated prefixes in permuted input | Wall 7.42 s · Timer p95 0.64 ms | Wall 7.37 s · Timer p95 0.69 ms | 1.01× wall · 0.93× timer p95 | [Benchmark](benchmarks/results.md#paging-100-million-conversations-with-tied-timestamps) | — |
| Tied timestamp experiment · Reuse a collator in tied-timestamp input | Wall 7.72 s · Timer p95 0.72 ms | Wall 9.01 s · Timer p95 0.83 ms | 0.86× wall · 0.87× timer p95 | [Benchmark](benchmarks/results.md#paging-100-million-conversations-with-tied-timestamps) | — |
| Index managed subagents during background updates · Renderer task time | 1.04 ms | 0.89 ms | 1.17× renderer task | [Benchmark](benchmarks/results.md#managed-subagent-lookup-during-background-updates) | [#12500](https://github.com/getpaseo/paseo/pull/12500) |
| Index managed subagents during background updates · Renderer CPU time | 2.81 ms | 2.42 ms | 1.16× | [Benchmark](benchmarks/results.md#managed-subagent-lookup-during-background-updates) | [#12500](https://github.com/getpaseo/paseo/pull/12500) |
| Index managed subagents during background updates · React commits | 0.82 | 0.77 | 1.06× fewer commits per update | [Benchmark](benchmarks/results.md#managed-subagent-lookup-during-background-updates) | [#12500](https://github.com/getpaseo/paseo/pull/12500) |
| Maintain unchanged workspace activity state across updates | 24.41 ms sampled browser self time | 1.57 ms · renderer task time per received update 0.89 → 0.99 ms | 15.55× | [Benchmark](benchmarks/results.md#workspace-activity-updates-with-a-stable-status) | — |
| Skip legacy workspace matching for explicit IDs | Workspace iterator entered | Zero iterator entries on explicit-ID paths | — | [Benchmark](benchmarks/results.md#legacy-workspace-matching-during-agent-updates) | [#12501](https://github.com/getpaseo/paseo/pull/12501) |

## Worktrees, Git diffs, and the Changes tree

| Improvement or workload | Before | After | Speedup | Details | Upstream PR |
| --- | --- | --- | --- | --- | --- |
| List all 1,200 worktrees plus the primary checkout | Wall 31.6 ms · Process CPU 29.6 ms | Wall 31.4 ms · Process CPU 26.6 ms | 1.01× wall · 1.11× process CPU | [Benchmark](benchmarks/results.md#paired-release-comparison) | — |
| List 1,200 managed worktrees | Wall 53.1 ms · Process CPU 36.2 ms | Wall 33.4 ms · Process CPU 27.3 ms | 1.59× wall · 1.33× process CPU | [Benchmark](benchmarks/results.md#paired-release-comparison) | — |
| List 5,000 tracked changes and open one patch | Wall 223.3 ms · Process CPU 107.1 ms | Wall 186.8 ms · Process CPU 90.4 ms | 1.2× wall · 1.18× process CPU | [Benchmark](benchmarks/results.md#paired-release-comparison) | — |
| List 5,000 untracked files and open one patch | Wall 1,720.3 ms · Process CPU 450.9 ms | Wall 362.8 ms · Process CPU 201.8 ms | 4.74× wall · 2.23× process CPU | [Benchmark](benchmarks/results.md#paired-release-comparison) | — |
| Rewind 90,000 turns from a 100,000-turn SQLite history | Wall 835.0 ms · Process CPU 904.3 ms | Wall 509.7 ms · Process CPU 531.6 ms | 1.64× wall · 1.7× process CPU | [Benchmark](benchmarks/results.md#paired-release-comparison) | — |
| Check 1,200 registered worktree paths, wall | 45.7–47.4 ms | 0.147–0.150 ms | 304.67×–322.45× elapsed range | [Benchmark](benchmarks/results.md#worktree-ownership-lookup) | — |
| Parse and deduplicate a large NUL-delimited change list | 4.87–5.35 s · 2.83–2.95 GiB RSS | 0.84–0.94 s · 1.59–1.62 GiB RSS | 5.18×–6.37× elapsed range | [Benchmark](benchmarks/results.md#large-change-lists) | — |
| Bound pending metadata reads for 5,000 untracked files and one patch | 445–494 ms | 407–452 ms | 0.98×–1.21× elapsed range | [Benchmark](benchmarks/results.md#large-change-lists) | — |
| Stream porcelain from 1,200 real worktrees | 37.3 ms all · 40.3 ms managed | 39.4 ms all · 43.6 ms managed | 0.95× | [Benchmark](benchmarks/results.md#streaming-worktree-discovery) | — |
| Cold SQLite workspace ID lookup · 1 million disk-backed records | 4,189.39 ms with hydration | 0.417 ms indexed | 10,049× | [Benchmark](benchmarks/results.md#cold-sqlite-workspace-lookups) | — |
| Cold SQLite exact workspace path lookup · 1 million disk-backed records | 4,257.47 ms with hydration | 0.381 ms indexed | 11,180× | [Benchmark](benchmarks/results.md#cold-sqlite-workspace-lookups) | — |
| Cold SQLite workspace lookups · 10 million disk-backed records | No paired timing | 0.388 ms by ID · 0.368 ms by path | — | [Benchmark](benchmarks/results.md#cold-sqlite-workspace-lookups) | — |
| Cold SQLite workspace lookups · 100 million disk-backed records | No paired timing | 1.782 ms by ID · 1.114 ms by path | — | [Benchmark](benchmarks/results.md#cold-sqlite-workspace-lookups) | — |
| List ten active workspaces for one project in a cold million-row SQLite registry | 15,732.63 ms · list and filter | 4.024 ms indexed | 3,910× | [Benchmark](benchmarks/results.md#project-scoped-active-workspace-reads) | — |
| List ten active workspaces for one project in a warm million-row SQLite registry | 193.69 ms · list and filter | 1.106 ms indexed | 175.09× | [Benchmark](benchmarks/results.md#project-scoped-active-workspace-reads) | — |
| List 100 active workspaces for one project in a cold 10-million-row SQLite registry | No paired timing | 14.75 ms indexed | — | [Benchmark](benchmarks/results.md#project-scoped-active-workspace-reads) | — |
| Fetch 10,000 workspace IDs from a cold 10-million-row SQLite registry | 2,695.40 ms · individual lookups | 305.83 ms · batched | 8.81× | [Benchmark](benchmarks/results.md#batched-workspace-id-reads) | — |
| Fetch 10,000 workspace IDs from a 100-million-row SQLite registry with warmed filesystem pages | 111.21 ms · individual lookups | 77.78 ms · batched | 1.43× | [Benchmark](benchmarks/results.md#batched-workspace-id-reads) | — |
| Fetch 10,000 workspace IDs from a hydrated million-row SQLite registry | 27.37 ms · individual lookups | 20.55 ms · batched | 1.33× | [Benchmark](benchmarks/results.md#batched-workspace-id-reads) | — |
| Refresh one workspace descriptor in a 100,000-project file registry | 120.24 ms · full project list | 0.276 ms · targeted lookup | 435× | [Benchmark](benchmarks/results.md#targeted-workspace-descriptor-project-lookups) | [#12533](https://github.com/getpaseo/paseo/pull/12533) |
| Fetch a project-filtered first page of ten workspaces from one million active SQLite rows | 6,322.17 ms · full active list | 5.713 ms · indexed | 1,107× | [Benchmark](benchmarks/results.md#project-filtered-workspace-pages) | — |
| Fetch a project-filtered first page of 100 workspaces from ten million active SQLite rows | No paired timing | 38.77 ms · indexed | — | [Benchmark](benchmarks/results.md#project-filtered-workspace-pages) | — |
| Fetch a project-filtered first page of 200 workspaces from 100 million active SQLite rows | No paired timing | 117.24 ms · indexed | — | [Benchmark](benchmarks/results.md#project-filtered-workspace-pages) | — |
| Fetch a second page of 200 workspaces from the same project in a 100-million-row SQLite registry | No paired timing | 6.94 ms · same connection after the first page | — | [Benchmark](benchmarks/results.md#project-filtered-workspace-pages) | — |
| Request last-user-message timestamps for a 200-row page in a million-workspace project | 1,000,000 workspace IDs | 200 workspace IDs | 5,000× fewer IDs | [Benchmark](benchmarks/results.md#prompt-timestamp-hydration-for-dense-workspace-pages) | — |
| Rank a second workspace page over ten million synthetic candidates | 549.34 ms · median | 267.20 ms · median | 2.06× | [Benchmark](benchmarks/results.md#cooperative-ranking-for-workspace-cursor-pages) | — |
| Service a queued callback during ranking over ten million synthetic candidates | 584.22 ms · median | 0.376 ms · median | 1,554× | [Benchmark](benchmarks/results.md#cooperative-ranking-for-workspace-cursor-pages) | — |
| Select four terminal contributions across a million requested workspace IDs | 1,000,000 lookups · 77.88 ms median | 1 inventory read · 0.003447 ms median | 22,594× | [Benchmark](benchmarks/results.md#sparse-terminal-inventories-on-broad-workspace-pages) | — |
| Select one million active workspaces for one project from a hydrated SQLite registry | 1,163.94 ms · SQLite rows | 133.61 ms · cache scan | 8.71× | [Benchmark](benchmarks/results.md#hydrated-workspace-reads-for-dense-projects) | — |
| Fetch the first 200 workspaces in a hydrated million-workspace project | 2,701.28 ms | 1,830.48 ms · adaptive registry | 1.48× | [Benchmark](benchmarks/results.md#hydrated-workspace-reads-for-dense-projects) | — |
| Rank before building activity previews in a hydrated million-workspace project | 1,943.53 ms · first page | 703.90 ms · first page | 2.76× | [Benchmark](benchmarks/results.md#rank-activity-pages-before-building-workspace-previews) | — |
| Retained heap growth after the first page in a hydrated million-workspace project without active agents or terminals | 145.09 MiB | 114.47 MiB | 1.27× memory | [Benchmark](benchmarks/results.md#compact-history-for-inactive-workspace-status) | — |
| Initialize status history for one million idle workspaces · Synthetic median | 248.70 ms | 183.89 ms | 1.35× | [Benchmark](benchmarks/results.md#idle-workspace-status-history) | — |
| Resolve workspace ancestry in a 10,000-agent same-workspace chain | 1,370.10 ms | 1.34 ms | 1,025× | [Benchmark](benchmarks/results.md#workspace-status-ancestry-in-deep-subagent-chains) | [#12537](https://github.com/getpaseo/paseo/pull/12537) |
| Prepare workspace status for one million independent agents | 225.00–236.31 ms | 43.38–43.78 ms | 5.29× mean | [Benchmark](benchmarks/results.md#workspace-status-indexing-for-independent-agents) | — |
| Select the latest workspace status timestamp across one million agents | 160.99–176.09 ms | 8.93–12.08 ms | 16.04× mean | [Benchmark](benchmarks/results.md#selecting-the-newest-workspace-status-timestamp) | [#12539](https://github.com/getpaseo/paseo/pull/12539) |
| Revisit status history for one million idle workspaces · Synthetic median | 119.13 ms | 74.76 ms | 1.59× | [Benchmark](benchmarks/results.md#idle-workspace-status-history) | — |
| First activity page in a cold SQLite project with one million active workspaces | 2,546.70 ms | 1,509.69 ms | 1.69× | [Benchmark](benchmarks/results.md#projecting-cold-workspace-activity-pages) | — |
| Full workspace records read for that page | 1,000,000 | 200 | 5,000× fewer | [Benchmark](benchmarks/results.md#projecting-cold-workspace-activity-pages) | — |
| Service a queued callback during the first cold page of a million-workspace project | 1,005.96 ms | 7.14 ms | 140.90× | [Benchmark](benchmarks/results.md#event-loop-delay-during-cold-workspace-pages) | — |
| Service a queued callback during the second cold page of that project | 1,071.33 ms | 15.29 ms | 70.05× | [Benchmark](benchmarks/results.md#event-loop-delay-during-cold-workspace-pages) | — |
| Longest callback gap during the first cold page · Batched scope collection | 694.06 ms | 268.23 ms | 2.59× | [Benchmark](benchmarks/results.md#event-loop-delay-during-cold-workspace-pages) | — |
| Longest callback gap during the second cold page · Batched scope collection | 343.17 ms | 192.04 ms | 1.79× | [Benchmark](benchmarks/results.md#event-loop-delay-during-cold-workspace-pages) | — |
| Collect one million scoped workspace IDs · Synthetic peak RSS | 280.89–281.66 MiB | 273.08–273.14 MiB | 1.03× lower | [Benchmark](benchmarks/results.md#scoped-workspace-id-set-allocation) | — |
| Scan one million cold activity projections · Experimental covering index | 883.06–938.45 ms | 286.78–287.05 ms | 3.17× mean | [Benchmark](benchmarks/results.md#covering-index-for-cold-workspace-activity) | — |
| Scan one million cold activity projections · Experimental compact covering index | 714.37–743.75 ms | 142.89–152.27 ms | 4.94× mean | [Benchmark](benchmarks/results.md#covering-index-for-cold-workspace-activity) | — |
| Scan ten million cold activity projections · Experimental compact covering index | 8.75–8.93 s | 1.66–1.77 s | 5.16× mean | [Benchmark](benchmarks/results.md#covering-index-for-cold-workspace-activity) | — |
| Scan 100 million cold activity projections · Experimental covering index | 81.49–82.25 s | 22.03–23.52 s | 3.59× mean | [Benchmark](benchmarks/results.md#covering-index-for-cold-workspace-activity) | — |
| Update 10,000 SQLite workspace titles · Experimental covering index | 41.76 ms | 47.72 ms | 1.14× slower | [Benchmark](benchmarks/results.md#covering-index-for-cold-workspace-activity) | — |
| Archive or restore 10,000 SQLite workspaces · Experimental covering index | 34.39 ms | 42.20 ms | 1.23× slower | [Benchmark](benchmarks/results.md#covering-index-for-cold-workspace-activity) | — |
| Process RSS after that page | 833.8 MiB | 476.5 MiB | 1.75× lower | [Benchmark](benchmarks/results.md#projecting-cold-workspace-activity-pages) | — |
| Select owned terminals for 100 workspace updates in a synthetic million-terminal inventory | 919.53 ms · inventory scans | 1.784 ms · ownership index | 515× | [Benchmark](benchmarks/results.md#terminal-inventory-during-scoped-workspace-refreshes) | — |
| Build diagnostics and bootstrap metadata for a workspace response with no buffered updates | One diagnostic row and timestamp record per entry | 0 rows or records | — | [Work counts](benchmarks/results.md#workspace-response-logging-and-subscription-bootstrap) | — |
| Read one change after a recent directory cursor in a million-entity collection | 143.165 ms · median | 0.001733 ms · median | 82,611× | [Benchmark](benchmarks/results.md#recent-directory-sync-cursor-reads) | [#12534](https://github.com/getpaseo/paseo/pull/12534) |
| Read one change after a recent directory cursor in a ten-million-entity collection | No paired timing | 0.962 µs · median | — | [Benchmark](benchmarks/results.md#recent-directory-sync-cursor-reads) | [#12534](https://github.com/getpaseo/paseo/pull/12534) |
| Merge one content-equal descriptor into a million-workspace app store | 17.825 ms · median | 0.003597 ms · median | 4,956× | [Benchmark](benchmarks/results.md#content-equal-workspace-store-updates) | [#12535](https://github.com/getpaseo/paseo/pull/12535) |
| Replace a million-workspace app snapshot containing the same ordered descriptor references | 305.37 ms · median | 21.37 ms · median | 14.29× | [Benchmark](benchmarks/results.md#unchanged-workspace-snapshots-in-the-app-store) | — |
| List 10 active workspaces among 1 million disk-backed records | 3,816.88 ms with hydration | 0.747 ms indexed | 5,112× | [Benchmark](benchmarks/results.md#cold-active-workspace-lists-and-point-writes) | — |
| List 100 active workspaces among 10 million disk-backed records | No paired timing | 7.554 ms indexed | — | [Benchmark](benchmarks/results.md#cold-active-workspace-lists-and-point-writes) | — |
| Read a 100,000-record legacy workspace registry | 174–196 ms | 160 ms | 1.09×–1.23× elapsed range | [Benchmark](benchmarks/results.md#large-workspace-registries) | — |
| Update one title in a ten-million-record workspace registry | 10.20 s, JSON rewrite | 0.033 ms median on reopened SQLite registry | 309,090.91× | [Benchmark](benchmarks/results.md#large-workspace-registries) | — |
| List one million root-commit paths and open one patch | 12.44 s | 10.82 s | 1.15× | [Benchmark](benchmarks/results.md#revision-15-revision-diffs-and-workspace-pages) | — |
| List ten million root-commit paths (separate release runs) | 124.85 s | 99.63 s | 1.25× | [Benchmark](benchmarks/results.md#revision-15-revision-diffs-and-workspace-pages) | — |
| Read a ten-row page from one million synthetic workspaces, revision 14 to 15 | 2.06 s | 1.21 s | 1.7× | [Benchmark](benchmarks/results.md#revision-15-revision-diffs-and-workspace-pages) | — |
| Parse ten million synthetic worktrees, buffered vs. streaming | 2.66 s · 4.75 GiB RSS | 3.51 s · 3.98 GiB RSS | 0.76× | [Benchmark](benchmarks/results.md#ten-million-worktree-parser) | — |
| Hydrate only a ten-row page from one million workspaces | 1.94 s · 2.50 GiB RSS | 1.29 s · 1.64 GiB RSS | 1.5× | [Benchmark](benchmarks/results.md#ten-million-worktree-parser) | — |
| Read a page from ten million workspaces with synchronous previews and stable idle timestamps | 17.42 s | 10.57 s | 1.65× | [Benchmark](benchmarks/results.md#ten-million-worktree-parser) | — |
| Reuse previews and resolve status directly for a ten-million-workspace page | 14.46 s | 12.85 s | 1.13× | [Benchmark](benchmarks/results.md#ten-million-worktree-parser) | — |
| Use sparse activity aggregation for a ten-million-workspace page | 12.85 s · 13.96 GiB RSS | 5.80 s · 10.01 GiB RSS | 2.22× | [Benchmark](benchmarks/results.md#ten-million-worktree-parser) | — |
| Defer names until hydration for a ten-million-workspace page | 6.42 s | 5.97 s | 1.08× | [Benchmark](benchmarks/results.md#ten-million-worktree-parser) | — |
| Bound ranking for a ten-million-workspace page (sequential pair) | 12.77 s | 5.86 s | 2.18× | [Benchmark](benchmarks/results.md#ten-million-worktree-parser) | — |
| Rank the newest 201 of ten million synthetic conversations | 1.88 s · 3.61 GiB RSS | 1.49 s · 1.64 GiB RSS | 1.26× | [Benchmark](benchmarks/results.md#ten-million-worktree-parser) | — |
| Route Git metadata with ten million worktrees · 500 private index updates | First 12.52 s · Repeated median 9.87 s · Registration 7.93 s | First 7.51 ms · Repeated median 3.54 ms · Registration 32.36 s | 1,667.11× first · 2,788.14× repeat median · 0.25× registration | [Benchmark](benchmarks/results.md#ten-million-worktree-git-metadata-routing) | — |
| Route Git metadata with ten million worktrees · Main index update | First 15.67 s · Repeated median 19.24 s · Registration 8.73 s | First 2.38 ms · Repeated median 0.081 ms · Registration 42.48 s | 6,584.03× first · 237,530.86× repeat median · 0.21× registration | [Benchmark](benchmarks/results.md#ten-million-worktree-git-metadata-routing) | — |
| Route Git metadata with ten million worktrees · Local ref matching only | First 1.98 s · Repeated median 2.22 s · Registration 19.39 s | First 1.25 s · Repeated median 1.18 s · Registration 11.58 s | 1.58× first · 1.88× repeat median · 1.67× registration | [Benchmark](benchmarks/results.md#ten-million-worktree-git-metadata-routing) | — |
| Open one modified patch among one million non-root changes | 14.94 s | 14.22 ms | 1,050.63× | [Benchmark](benchmarks/results.md#open-one-git-patch-among-100-million-paths) | — |
| Open one rename among one million unrelated modifications | 20.85 s | 0.55 s | 37.91× | [Benchmark](benchmarks/results.md#open-one-rename-in-a-large-commit) | — |
| Open 16 root-commit patches among 100 million paths | 34.85 ms · 32 diff invocations | 29.02 ms · 16 invocations | 1.2× | [Benchmark](benchmarks/results.md#concurrent-root-commit-patch-reads) | — |
| Open 16 non-root patches among 100 million changes | 32.70 ms · 32 diff invocations | 28.24 ms · 16 invocations | 1.16× | [Benchmark](benchmarks/results.md#concurrent-modified-file-reads-in-non-root-commits) | — |
| Open four concurrent known renames of about 8 MiB each | 297.59 ms | 270.76 ms | 1.1× | [Benchmark](benchmarks/results.md#opening-large-known-renames) | — |
| Skip source context reads for four large plain-text renames | 204.51 ms | 150.58 ms | 1.36× | [Benchmark](benchmarks/results.md#source-reads-for-patch-highlighting) | — |
| Read highlight tokens from line-dense source | 42.14 ms | 28.56 ms | 1.48× | [Benchmark](benchmarks/results.md#token-lookup-for-line-dense-source-files) | — |
| Stream 100 million worktree records into a retained list | No paired timing | 57.41 s · 40.02 GiB RSS | — | [Benchmark](benchmarks/results.md#streaming-100-million-worktree-records) | — |
| Find final checked-out branch across 100 million generated worktrees | 57.41 s · 40.02 GiB RSS for full parser | 40.25 s · 402.72 MiB RSS for streaming lookup | 1.43× | [Benchmark](benchmarks/results.md#checked-out-branch-lookup-across-100-million-worktrees) | — |
| Detect branch-name collision with one million packed refs | 588 ms · conflict missed after truncation | 11.0 ms · correct suffix | 53.45× | [Benchmark](benchmarks/results.md#branch-name-conflicts-across-100-million-packed-refs) | — |
| Check diff model retention across ten million row slots | 81.01 ms | 0.023 ms | 3,522.17× | [Benchmark](benchmarks/results.md#diff-model-retention) | — |
| Update the web diff viewport during a measured scroll sequence | 240 React commits | 120 React commits · 30-commit gate still failed | 2× commits | [Benchmark](benchmarks/results.md#web-diff-scroll-commits) | — |
| Notify rows across 20,000 Changes selections and 10,000 mounted rows | 428.79 ms · 200 million callbacks | 1.31 ms · 39,999 callbacks | 327.32× | [Benchmark](benchmarks/results.md#changes-tree-selection-updates) | — |
| Check collapse membership for 20,000 files | 337.51 ms | 1.87 ms | 180.49× | [Benchmark](benchmarks/results.md#changes-collapse-checks-and-directory-totals) | — |
| Find 2,000 small subtrees among 100,000 sibling folders | 880.62 ms | 0.48 ms | 1,834.62× | [Benchmark](benchmarks/results.md#recursive-changes-folder-collapse) | — |
| Order diffs without intermediate rows · Build tree for 100,000 files | 31.29 ms | 16.21 ms | 1.93× | [Benchmark](benchmarks/results.md#ordering-diffs-without-rendering-intermediate-rows) | — |
| Order diffs without intermediate rows · Order 100,000 files | 44.15 ms | 17.91 ms | 2.47× | [Benchmark](benchmarks/results.md#ordering-diffs-without-rendering-intermediate-rows) | — |
| Order diffs without intermediate rows · Order one million files | 408.98 ms | 266.17 ms | 1.54× | [Benchmark](benchmarks/results.md#ordering-diffs-without-rendering-intermediate-rows) | — |
| Reuse streamed files on refresh · 100,000 files · 5 refreshes | 104.67 ms | 34.00 ms | 3.08× | [Benchmark](benchmarks/results.md#reusing-streamed-diff-files-on-refresh) | — |
| Reuse streamed files on refresh · 1,000,000 files · 5 refreshes | 2.89 s | 0.77 s | 3.75× | [Benchmark](benchmarks/results.md#reusing-streamed-diff-files-on-refresh) | — |
| Index streamed manifest chunks once · 100,000 files · 5 refreshes | 47.82 ms | 38.10 ms | 1.26× | [Benchmark](benchmarks/results.md#indexing-streamed-manifest-chunks-once) | — |
| Index streamed manifest chunks once · 1,000,000 files · 5 refreshes | 1.04 s | 0.76 s | 1.37× | [Benchmark](benchmarks/results.md#indexing-streamed-manifest-chunks-once) | — |
| Share unchanged files across five million-file diff refreshes | 1,508 ms | 57 ms | 26.46× | [Benchmark](benchmarks/results.md#revision-101-diff-file-retention) | — |
| Reuse Changes tree across five body-only refreshes | 619 ms · five rebuilds | 127 ms · zero rebuilds | 4.87× | [Benchmark](benchmarks/results.md#revision-102-changes-tree-refresh) | — |
| Compress tree over 100 million resident file references | 258 ms | 76 ms | 3.39× | [Benchmark](benchmarks/results.md#revision-103-changes-tree-compression) | — |
| Toggle small Changes folder 20 times beside a million visible rows | 320 ms | 0.40 ms | 800× | [Benchmark](benchmarks/results.md#revision-104-indexed-changes-tree-rows) | — |
| Build Changes tree from ten million grouped sorted paths | 2.27 s | 1.87 s | 1.21× | [Benchmark](benchmarks/results.md#revision-105-initial-changes-tree-build) | — |
| Update Changes toolbar for 20 body-only revisions at one million paths | 951 ms | 45 ms | 21.13× | [Benchmark](benchmarks/results.md#revision-106-changes-toolbar-on-body-only-refreshes) | — |
| Reuse diff cache across five views with ten million saved collapse paths | 5.27 s | 0.69 ms | 7,637.68× | [Benchmark](benchmarks/results.md#revision-107-diff-viewport-cache) | — |
| Build five fully collapsed million-file diff models | 2.42 s | 0.61 s | 3.97× | [Benchmark](benchmarks/results.md#revision-108-collapsed-diff-document-builds) | — |
| Handle five viewport changes on a collapsed million-file diff | 1,281 ms · five rebuilds | 0.22 ms · zero rebuilds | 5,822.73× | [Benchmark](benchmarks/results.md#revision-109-collapsed-diff-viewport-reuse) | — |
| Resolve a qualified branch among one million packed refs | 2.13 s listing · missed target | 6.1 ms exact lookup | 349.18× | [Benchmark](benchmarks/results.md#revision-119-qualified-worktree-base-refs) | — |
| Resolve a named local branch among one million packed refs | 2.21 s listing · missed target | 8.1 ms · 11.5 ms in separate 100-million-ref run | 272.84× | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun2-named-worktree-base-refs) | — |
| Reuse cached origin default with one million packed refs | 2.23 s listing · missed target | 7.9 ms · 8.1 ms in separate 100-million-ref run | 282.28× | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun3-cached-origin-default-branch) | — |
| Deliver 1,000 diff pushes across 100,000 inactive queries | 17.25 s | 6.83 ms | 2,525.62× | [Benchmark](benchmarks/results.md#checkout-diff-push-delivery-across-retained-workspaces) | [#12469](https://github.com/getpaseo/paseo/pull/12469) |
| Stream fallback workspace paths, one million entries · Early active exact match | 26.06 ms | 0.14 ms | 186.14× | [Benchmark](benchmarks/results.md#streaming-fallback-workspace-path-resolution) | — |
| Stream fallback workspace paths, one million entries · Enclosing directory at the end | 60.93 ms | 17.53 ms | 3.48× | [Benchmark](benchmarks/results.md#streaming-fallback-workspace-path-resolution) | — |
| Stream workspace labels, one million entries · Count affected workspaces | 35.55 ms | 11.10 ms | 3.2× | [Benchmark](benchmarks/results.md#streaming-workspace-label-counts-and-rewrites) | — |
| Stream workspace labels, one million entries · Stage label deletion | 35.93 ms | 6.95 ms | 5.17× | [Benchmark](benchmarks/results.md#streaming-workspace-label-counts-and-rewrites) | — |
| Index assigned workspace IDs · First affected-workspace count | 11.93 ms | 10.09 ms | 1.18× | [Benchmark](benchmarks/results.md#streaming-workspace-label-counts-and-rewrites) | — |
| Index assigned workspace IDs · Ten warm counts | 0.096 ms | 0.112 ms | 0.86× | [Benchmark](benchmarks/results.md#streaming-workspace-label-counts-and-rewrites) | — |
| Index assigned workspace IDs · Rename one label assignment | 14.04 ms | 4.12 ms | 3.41× | [Benchmark](benchmarks/results.md#streaming-workspace-label-counts-and-rewrites) | — |
| Index assigned workspace IDs · Delete one label assignment | 15.64 ms | 2.04 ms | 7.67× | [Benchmark](benchmarks/results.md#streaming-workspace-label-counts-and-rewrites) | — |

## Launchers, pickers, and navigation

| Improvement or workload | Before | After | Speedup | Details | Upstream PR |
| --- | --- | --- | --- | --- | --- |
| Open desktop Settings to visible Language control | 75.94 ms median automation wall | 63.22 ms | 1.2× | [Benchmark](benchmarks/results.md#opening-desktop-settings) | — |
| Toggle an existing label 100 times with compact journals · 10,000-label catalog | 1,185.18 ms median · 1,238,148 bytes per committed marker | 69.69 ms median · 368 bytes | 17.01× elapsed · 3,365× marker size | [Benchmark](benchmarks/results.md#compact-workspace-only-label-journals) | [#12529](https://github.com/getpaseo/paseo/pull/12529) |
| Toggle an existing label 100 times with compact journals · 100,000-label catalog | 11,862.84 ms · 12,578,149 bytes per committed marker | 61.04 ms · 369 bytes | 194.35× elapsed · 34,087× marker size | [Benchmark](benchmarks/results.md#compact-workspace-only-label-journals) | [#12529](https://github.com/getpaseo/paseo/pull/12529) |
| Toggle an existing label 100 times in a 10,000-label catalog | 453.90 ms median · 100 catalog writes | 352.39 ms median · zero catalog writes | 1.29× median | [Benchmark](benchmarks/results.md#existing-label-assignment-writes) | [#12529](https://github.com/getpaseo/paseo/pull/12529) |
| Repeat 10,000 no-op assignments against 10,000 workspace labels | 9,470.19 ms warm · 100 million catalog entries scanned | 17.47 ms warm · 1.85 ms first request | 542.20× warm | [Benchmark](benchmarks/results.md#unchanged-workspace-label-assignments) | [#12529](https://github.com/getpaseo/paseo/pull/12529) |
| Apply 500 empty client label catch-ups against 100,000 generated labels | 880.55 ms median · 100 million label references copied | 0.07472 ms median · zero catalog copies | 11,784× | [Benchmark](benchmarks/results.md#unchanged-client-label-catalog-catch-up) | [#12530](https://github.com/getpaseo/paseo/pull/12530) |
| Catch up one workspace label update 1,000 times with a 100,000-label catalog | 1,988.60 ms · 100 million definitions copied | 0.909 ms · zero catalog copies | 2,188× | [Benchmark](benchmarks/results.md#workspace-label-cursor-catch-up) | [#12528](https://github.com/getpaseo/paseo/pull/12528) |
| Publish pending picker states for 1,000 toggles over 50,000 generated labels | 11,752.27 ms · 2,000 row-array rebuilds | 1.016 ms · zero row-array rebuilds | 11,567× model time | [Benchmark](benchmarks/results.md#pending-workspace-label-picker-mutations) | [#12527](https://github.com/getpaseo/paseo/pull/12527) |
| Resolve assigned labels for 10,000 generated sidebar rows against 10,000 host labels | 25,715.33 ms median | 1.576 ms warm median · 1.784 ms first indexed lookup | 16,314× warm | [Benchmark](benchmarks/results.md#sidebar-label-definitions-by-host-catalog) | [#12526](https://github.com/getpaseo/paseo/pull/12526) |
| Summarize 100 million generated workspace-service visits, Bun | 474.09 ms median | 304.94 ms median | 1.55× | [Benchmark](benchmarks/results.md#workspace-service-summaries-during-row-interactions) | [#12524](https://github.com/getpaseo/paseo/pull/12524) |
| Probe style cleanup on 50,000 DOM elements, Chromium · 200 checks | 19.25 ms median | 33.10 ms with class collection · discarded | 0.58× | [Benchmark](benchmarks/results.md#workspace-menu-style-cleanup-profile) | — |
| Reveal New Workspace action from a project row | 60 ms explicit hover timer | Timer removed · 14.25 ms median automation wall on the new path | — | [Benchmark](benchmarks/results.md#project-new-workspace-action) | — |
| Mount New Workspace with its project picker closed, 100,000 projects | 75.55 ms | 5.26 ms | 14.36× | [Benchmark](benchmarks/results.md#opening-new-workspace-with-its-project-picker-closed) | — |
| Prepare an unchanged empty-query option list | RangeError at one million entries | 0.22 ms array reuse at 100 million entries (after allocation) | — | [Benchmark](benchmarks/results.md#preparing-large-combobox-option-lists) | — |
| Open desktop project picker with 2,000 options | 718.65 ms · 2,000 mounted options | 46.30 ms · 13 mounted options | 15.52× | [Benchmark](benchmarks/results.md#desktop-project-picker-rendering) | — |
| Refine combobox among one million options · release · 10,000 matches | 487.70 ms | 467.48 ms | 1.04× | [Benchmark](benchmarks/results.md#refining-a-combobox-query) | — |
| Refine combobox among one million options · release 4 · 3,439 matches | 503.05 ms | 8.34 ms | 60.32× | [Benchmark](benchmarks/results.md#refining-a-combobox-query) | — |
| Refine combobox among one million options · release 41 · 523 matches | 522.54 ms | 3.15 ms | 165.89× | [Benchmark](benchmarks/results.md#refining-a-combobox-query) | — |
| Refine combobox among one million options · release 415 · 37 matches | 511.01 ms | 0.40 ms | 1,277.52× | [Benchmark](benchmarks/results.md#refining-a-combobox-query) | — |
| Defer closed worktree and ref picker preparation | Catalog passes on mount | Passes deferred · no isolated click-to-visible improvement established | — | [Benchmark](benchmarks/results.md#new-workspace-click-to-visible-controls) | — |
| Refresh latency when opening a 2,000-host picker | Requests for all supplied hosts | Fewer than 32 on initial open · zero while closed | — | [Benchmark](benchmarks/results.md#host-picker-open-and-search-with-2000-hosts) | — |
| Coalesce repeated host latency probes | No paired timing | One request across 100 million simulated refresh calls · 905 ms call loop | — | [Benchmark](benchmarks/results.md#repeated-host-latency-refreshes) | — |
| Autofocus desktop combobox search | Explicit 50 ms timer | Focus during the opening commit | — | [Benchmark](benchmarks/results.md#desktop-combobox-search-focus-on-open) | — |
| Autofocus Command Center search | Extra web timer · fixed 300 ms native retry | Web autofocus · native retry on first open detent | — | [Benchmark](benchmarks/results.md#command-center-focus-when-the-surface-opens) | — |
| Find a late exact result among 20,000 weak directory matches | 1,472.7 ms | 249.6 ms | 5.9× | [Benchmark](benchmarks/results.md#directory-search-with-weak-matches-and-a-late-exact-result) | — |
| Rank a close workspace match with 100,000 agents | 582.48 ms | 0.036 ms | 16,180× | [Benchmark](benchmarks/results.md#command-center-workspace-matching-with-100000-agents) | — |
| Rank a query completed by one of 100,000 agent titles | 1,164.52 ms | 102.96 ms | 11.31× | [Benchmark](benchmarks/results.md#command-center-queries-completed-by-an-agent-title) | — |
| Refine a selective query against 100,000 agent titles | 66.74 ms | 0.227 ms | 294.01× | [Benchmark](benchmarks/results.md#refining-a-selective-command-center-agent-query) | — |
| Select three recent workspaces from one million rows | 783.1 ms | 83.4 ms | 9.39× | [Benchmark](benchmarks/results.md#opening-command-center-with-a-large-workspace-catalog) | — |
| Prepare Command Center project icon queries | All project placements | Mounted workspace result rows · no paired timing | — | [Benchmark](benchmarks/results.md#command-center-project-icons) | — |
| Prepare query state for 100,000 highlight evaluations | 113.57 ms | 95.85 ms | 1.18× | [Benchmark](benchmarks/results.md#reusing-query-preparation-across-search-highlights) | [#12454](https://github.com/getpaseo/paseo/pull/12454) |
| Rank a split workspace and agent query across one million agents | 315.88 ms | 167.95 ms | 1.88× | [Benchmark](benchmarks/results.md#command-center-split-workspace-and-agent-queries) | — |
| Score subsequences for a one-million-agent split query | 161.38 ms | 91.01 ms | 1.77× | [Benchmark](benchmarks/results.md#shared-subsequence-matching) | — |
| Score 100 million shared substring evaluations | 15.06 s | 8.09 s | 1.86× | [Benchmark](benchmarks/results.md#shared-substring-matching) | — |
| Select a preferred equivalent among 100,000 projects | 341.42 ms | 14.59 ms | 23.4× | [Benchmark](benchmarks/results.md#equivalent-project-selection) | — |
| Find a fallback project at the tail of one million projects | 19.84 ms | 10.70 ms | 1.85× | [Benchmark](benchmarks/results.md#exact-project-fallback) | — |
| Choose initial host with 5,000 projects on the second host | 241.70 ms | 0.086 ms | 2,810.47× | [Benchmark](benchmarks/results.md#initial-workspace-host-selection) | — |
| Choose the eligible remembered host with one million projects | 11.58 ms | 0.007 ms | 1,654.29× | [Benchmark](benchmarks/results.md#remembered-workspace-host) | — |
| Label 200 import rows against 100,000 projects | 836.10 ms | 9.21 ms | 90.78× | [Benchmark](benchmarks/results.md#import-session-folder-labels) | — |
| Order 100,000 Import Session entries | 524.06 ms | 35.35 ms | 14.82× | [Benchmark](benchmarks/results.md#import-session-entry-ordering) | — |
| Cold import catalog lookup across 100,000 records with 32 active | 392.91 ms | 2.60 ms | 151.12× | [Benchmark](benchmarks/results.md#cold-import-session-catalog-lookup) | — |
| Scope a one-million-record cold import lookup by provider | 438.09 ms | 245.44 ms | 1.78× | [Benchmark](benchmarks/results.md#provider-scoped-import-catalog-projection) | — |
| Check 500 session directories resolving to a shared root | 5.09 ms | 4.55 ms | 1.12× | [Benchmark](benchmarks/results.md#project-suggestion-directory-checks) | — |
| Prepare settings list with 30,000 providers | 450,015,000 comparisons · 650 ms old array model | 30,000 visits | — | [Benchmark](benchmarks/results.md#revision-117-provider-settings-list-rendering) | — |
| Defer Import Session startup work · measure first History open control | 143.6 ms renderer task | 146.7 ms · no measured History speedup | 0.98× renderer task | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun9-import-session-initialization) | — |
| Check custom combobox option after candidate refinement | 3,429 ms | 0.110 ms | 31,172.73× | [Benchmark](benchmarks/results.md#combobox-custom-value-checks-after-query-refinement) | — |
| Hover History sidebar row over eight enter/exit cycles | 96 DOM attribute mutations · 14.1 ms median next frame | Zero mutations · 15.2 ms median next frame | 0.93× next-frame latency | [Benchmark](benchmarks/results.md#browser-sidebar-hover-feedback) | [#12458](https://github.com/getpaseo/paseo/pull/12458) |
| Reuse automatically ordered project array, one million descriptors | 14.83 ms median | 0.0056 ms median | 2,648.21× | [Benchmark](benchmarks/results.md#reusing-automatically-ordered-workspace-project-arrays) | [#12462](https://github.com/getpaseo/paseo/pull/12462) |
| Reopen host project picker in Chromium, median of three reopens | 258.2 ms | 166.3 ms | 1.55× | [Benchmark](benchmarks/results.md#reopening-the-host-project-catalog) | [#12463](https://github.com/getpaseo/paseo/pull/12463) |
| Select catalog of 100,000 projects and workspaces | 203.36 ms fresh selector | 0.022 ms warmed selector | 9,243.64× | [Benchmark](benchmarks/results.md#reopening-the-host-project-catalog) | [#12463](https://github.com/getpaseo/paseo/pull/12463) |
| Find Enter target in launcher with 100,000 rows | 534.9 ms per batch | Below 0.1 ms per batch | >5,349× | [Benchmark](benchmarks/results.md#new-tab-launcher-focus) | [#12484](https://github.com/getpaseo/paseo/pull/12484) |
| Find an urgent first row in a million-placement collapsed project | 141.10 ms · one million reads | 0.229 ms · one read | 616.16× | [Benchmark](benchmarks/results.md#collapsed-project-status-during-workspace-updates) | — |
| Look up pending workspace status · 100,000 | First 1.43 ms · 128 later 39.34 ms | First 19.63 ms · 128 later 0.107 ms | 0.07× first · 367.66× 128 later | [Benchmark](benchmarks/results.md#pending-create-workspace-status-lookup) | — |
| Look up pending workspace status · 1,000,000 | First 11.24 ms · 128 later 1,049.10 ms | First 240.78 ms · 128 later 0.128 ms | 0.05× first · 8,196.09× 128 later | [Benchmark](benchmarks/results.md#pending-create-workspace-status-lookup) | — |
| Reuse project filter across ten repeated launcher opens | 5,083.68 ms filter-only | 0.023 ms · isolated browser speedup unestablished | 221,029.57× | [Benchmark](benchmarks/results.md#reusing-the-launcher-project-filter) | — |
| Defer closed worktree and ref pickers · measure first launcher click-to-visible | 142.70 ms | 85.00 ms in separate candidate run | 1.68× | [Benchmark](benchmarks/results.md#deferring-closed-workspace-pickers) | — |
| Defer empty-composer measurement · measure first launcher click-to-visible | 85.00 ms | 80.60 ms · repeat maximum increased | 1.05× | [Benchmark](benchmarks/results.md#empty-composer-measurement) | [#12488](https://github.com/getpaseo/paseo/pull/12488) |
| Collapsed sidebar visibility, median / max · Pointer enters workspace row | 12 | 3.25 / 4.37 ms | — | [Benchmark](benchmarks/results.md#collapsed-sidebar-visibility-with-a-populated-backend) | — |
| Collapsed sidebar visibility, median / max · Pointer enters chat tab | 12 | 5.94 / 9.66 ms | — | [Benchmark](benchmarks/results.md#collapsed-sidebar-visibility-with-a-populated-backend) | — |
| Collapsed sidebar visibility, median / max · Open workspace menu | 4 | 13.70 / 27.92 ms | — | [Benchmark](benchmarks/results.md#collapsed-sidebar-visibility-with-a-populated-backend) | — |
| Collapsed sidebar visibility, median / max · Switch chat | 4 | 38.88 / 51.43 ms | — | [Benchmark](benchmarks/results.md#collapsed-sidebar-visibility-with-a-populated-backend) | — |
| Collapsed sidebar visibility, median / max · Switch workspace | 4 | 74.25 / 84.88 ms | — | [Benchmark](benchmarks/results.md#collapsed-sidebar-visibility-with-a-populated-backend) | — |
| Collapsed sidebar visibility, median / max · Open cached history | 3 | 44.81 / 45.43 ms | — | [Benchmark](benchmarks/results.md#collapsed-sidebar-visibility-with-a-populated-backend) | — |
| Collapsed sidebar visibility, median / max · Reopen settings | 3 | 51.61 / 58.11 ms | — | [Benchmark](benchmarks/results.md#collapsed-sidebar-visibility-with-a-populated-backend) | — |
| Collapsed sidebar visibility, median / max · Reopen global workspace launcher | 3 | 81.17 / 110.78 ms | — | [Benchmark](benchmarks/results.md#collapsed-sidebar-visibility-with-a-populated-backend) | — |

## Terminal, replica cache, usage, and subscriptions

| Improvement or workload | Before | After | Speedup | Details | Upstream PR |
| --- | --- | --- | --- | --- | --- |
| Resolve 1,000 file opens against 128 file-panel candidates | 41.01 ms | 1.91 ms | 21.47× | [Benchmark](benchmarks/results.md#file-panel-path-parsing) | — |
| Persist the recent turn alongside one million older timeline items | 58.56 ms | 0.06 ms | 976× | [Benchmark](benchmarks/results.md#deep-timeline-replica-persistence) | — |
| Schedule trailing output arriving 4 ms after a leading flush | 5 ms scheduled delay | 1 ms scheduled delay | 5× scheduled delay | [Benchmark](benchmarks/results.md#terminal-output-coalescing-deadline) | — |
| Flush 1,000 changes with 100,000 existing replica rows | 833.45 ms | 5.31 ms | 156.96× | [Benchmark](benchmarks/results.md#replica-cache-byte-accounting) | — |
| Decode 100 fragmented 1 MB terminal worker frames | 251.68 ms | 33.52 ms | 7.51× | [Benchmark](benchmarks/results.md#fragmented-terminal-worker-frames) | — |
| Persist checkpoints during sustained streaming | 23 writes · 150,003 characters | 12 writes · 41,226–44,011 characters | 1.92× writes | [Benchmark](benchmarks/results.md#open-turn-replica-checkpoints) | — |
| Reveal reorder handle on Usage-card hover and keyboard focus | React hover update | CSS reveal · no paired timing | — | [Benchmark](benchmarks/results.md#usage-card-hover-and-keyboard-focus) | — |
| Index quota summary pins · 1,000 reports | 20.60 ms | 17.29 ms | 1.19× | [Benchmark](benchmarks/results.md#indexed-quota-summary-pins) | — |
| Index quota summary pins · 10,000 reports | 475.47 ms | 167.89 ms | 2.83× | [Benchmark](benchmarks/results.md#indexed-quota-summary-pins) | — |
| Index quota summary pins · 100,000 reports | — | 1,890.05 ms | — | [Benchmark](benchmarks/results.md#indexed-quota-summary-pins) | — |
| Match 2,000 pin lookups across 1,000 reports | 187.11 ms | 0.94 ms | 199.05× | [Benchmark](benchmarks/results.md#reusing-the-pin-index-across-usage-cards) | — |
| Build sidebar quota summaries with one selected source among 100,000 | 105.77 ms | 0.88 ms | 120.19× | [Benchmark](benchmarks/results.md#sparse-quota-summaries-and-allocation-free-pin-lookups) | — |
| Merge a streamed burst of 20,000 quota reports | 607.07 ms | 2.33 ms | 260.55× | [Benchmark](benchmarks/results.md#batching-streamed-quota-reports) | — |
| Group clear-attention requests · 10,000 · 10,000 agents / lookups | 171.87 ms | 1.27 ms | 135.33× | [Benchmark](benchmarks/results.md#bulk-clearing-workspace-attention) | — |
| Group clear-attention requests · 1,000,000 · 100,000,000 agents / lookups | — | 5.10 s | — | [Benchmark](benchmarks/results.md#bulk-clearing-workspace-attention) | — |
| Read a 2,000-terminal inventory across 2,000 directories | 278.47 ms | 0.055 ms | 5,063.09× | [Benchmark](benchmarks/results.md#direct-terminal-inventory-reads) | — |
| Look up workspace ownership 10,000 times across 10,000 terminals | 186.35 ms | 1.70 ms | 109.62× | [Benchmark](benchmarks/results.md#workspace-owned-terminal-lookups) | — |
| Resolve 2,000 directory-scoped queries over 2,000 terminals | 280.43 ms | 0.72 ms | 389.49× | [Benchmark](benchmarks/results.md#owner-aware-terminal-directory-subscriptions) | — |
| Route one terminal change across 2,000 same-directory subscriptions | 1.03 ms · 2,000 reads | 0.003 ms · one read | 343.33× | [Benchmark](benchmarks/results.md#routing-terminal-directory-changes-by-workspace) | — |
| Legacy subscriptions · 20,000 | Register 565.25 ms · Release 1,193.23 ms | Register 15.20 ms · Release 32.09 ms | 37.19× register · 37.18× release | [Benchmark](benchmarks/results.md#legacy-subscription-registration-and-release) | — |
| Legacy subscriptions · 250,000 | Register — · Release — | Register 262.43 ms · Release 476.78 ms | — | [Benchmark](benchmarks/results.md#legacy-subscription-registration-and-release) | — |
| Legacy subscriptions · 1,000,000 | Register — · Release — | Register 1,314.53 ms · Release 2,223.47 ms | — | [Benchmark](benchmarks/results.md#legacy-subscription-registration-and-release) | — |
| Release 20,000 client-assigned legacy response aliases | 1,213.80 ms | 35.49 ms | 34.2× | [Benchmark](benchmarks/results.md#releasing-legacy-subscriptions-by-response-id) | — |
| Run 20,000 demand checks over 10,000 subscriptions | 926.06 ms | 0.29 ms | 3,193.31× | [Benchmark](benchmarks/results.md#constant-time-subscription-demand-checks) | — |
| Run 20,000 family ID lookups over 10,000 subscriptions | 946.92 ms | 0.89 ms | 1,063.96× | [Benchmark](benchmarks/results.md#subscription-family-membership-lookups) | — |
| Process terminal touch-focus pointer moves, browser next-frame p95 | 40.7 ms | 33.3 ms | 1.22× p95 | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun7-terminal-touch-focus) | — |
| Track terminal swipe, browser next-frame p95 | 33.3 ms | 33.0 ms · no established browser gain | 1.01× p95 | [Benchmark](benchmarks/results.md#paseo-bun-0201-bun8-terminal-swipe-tracking) | — |
| Reconcile push subscriptions against a retained query cache, Bun fork | 1,961 ms | 4.16 ms | 471.39× | [Benchmark](benchmarks/results.md#push-subscription-reconciliation-with-retained-query-caches) | [#12469](https://github.com/getpaseo/paseo/pull/12469) |

## Browser benchmark coverage and baselines

| Improvement or workload | Before | After | Speedup | Details | Upstream PR |
| --- | --- | --- | --- | --- | --- |
| Diagnose heap after three reloads at 512 chats and 10,000 saved layouts | 722 MiB JS heap · eight documents | 191 MiB · two documents after forced collection | — | [Benchmark](benchmarks/results.md#browser-heap-after-cached-layout-reloads) | — |
| Pointer and navigation baseline at 100 workspaces | Baseline only | 3.86 ms workspace hover · 57.09 ms chat switch · 87.56 ms workspace switch (renderer task medians) | — | [Benchmark](benchmarks/results.md#pointer-entry-and-navigation-in-production-chromium) | — |
| Browser-wide input trace inventory | Baseline only | 1,730 events across 33 scenarios in first checkpoint | — | [Benchmark](benchmarks/results.md#browser-wide-input-timing) | — |
| Browser action checkpoint | Baseline only | 761 of 1,353 scenarios recorded | — | [Benchmark](benchmarks/results.md#browser-action-sweep-checkpoint) | — |
| Interrupted browser sweep checkpoint | Baseline only | 1,167 of 1,353 scenarios recorded | — | [Benchmark](benchmarks/results.md#browser-sweep-interruption-checkpoint) | — |
| Revision 61 browser compatibility coverage | Baseline only | 13 production scenarios passed | — | [Benchmark](benchmarks/results.md#revision-61-browser-coverage) | — |
| Recorder next-frame maximum with a simulated three-minute clock jump | 180,007 ms reported | 36.6 ms with native timing preserved | 4,918.22× | [Benchmark](benchmarks/results.md#browser-timing-with-simulated-clocks) | — |
| Run three two-daemon browser scenarios under memory cap | Reached 5 GiB cap | Passed at 3.1 GiB peak | — | [Benchmark](benchmarks/results.md#two-daemon-browser-fixture-memory) | — |
| Flush the input recorder at browser teardown | Pending frame could be lost | Waits up to 100 ms for an already-pending visible frame | — | [Benchmark](benchmarks/results.md#ui-timing-recorder-teardown) | — |
| Seed 200 workspaces for the browser interaction harness | 93.5 s · 200 catalog reads | 93.7 s · zero catalog reads | 1× | [Benchmark](benchmarks/results.md#populated-sidebar-benchmark-setup) | — |
| Production sidebar profile, 500 workspaces | Baseline only | See per-action renderer timing in the source | — | [Benchmark](benchmarks/results.md#sidebar-browser-profile-with-500-workspaces) | — |
| Production sidebar profile with saved layouts | Baseline only | See per-action medians and maxima in the source | — | [Benchmark](benchmarks/results.md#production-sidebar-profile-with-saved-layouts) | — |
| Measure background stream at 1,024 agents | Baseline only | 1.04 ms renderer task per update · 0.82 commits per update | — | [Benchmark](benchmarks/results.md#background-agent-updates-with-1024-agents) | — |

## Additional upstream PR benchmarks

| Improvement or workload | Before | After | Speedup | Details | Upstream PR |
| --- | --- | --- | --- | --- | --- |
| Close hover cards across 12 pointer moves, Electron | 13 exit clones | Zero exit clones | — | PR measurements | [#12130](https://github.com/getpaseo/paseo/pull/12130) |
| Measure chat rows during a ten-second streamed reply | 3,787 extra rectangle-list reads | Zero extra rectangle-list reads | — | PR measurements | [#12129](https://github.com/getpaseo/paseo/pull/12129) |
| Parse 200,000 generated workspace URLs | 308.2 ms | 44.5 ms | 6.93× | PR measurements | [#12127](https://github.com/getpaseo/paseo/pull/12127) |
| Resolve sidebar host labels for 1,500 alternating projects, thread CPU | 12.498 µs | 0.084 µs | 148.79× | PR measurements | [#10669](https://github.com/getpaseo/paseo/pull/10669) |
| List icons for 28 projects with one request in flight | 45.8 ms | 3.2 ms | 14.31× | PR measurements | [#10663](https://github.com/getpaseo/paseo/pull/10663) |
| List icons for 28 projects with four requests in flight | 122.9 ms | 18.3 ms | 6.72× | PR measurements | [#10663](https://github.com/getpaseo/paseo/pull/10663) |
| Resolve full agent UUID in the CLI | 4,924 ms · 30 pages | 5.8 ms · one fetch | 848.97× | PR measurements | [#10662](https://github.com/getpaseo/paseo/pull/10662) |
| Project sidebar labels 100 times, 24 projects and 384 workspaces, first paired run | 254.7 ms | 24.7 ms | 10.31× | PR measurements | [#10606](https://github.com/getpaseo/paseo/pull/10606) |
| Project sidebar labels 100 times, second paired run | 333.2 ms | 16.3 ms | 20.44× | PR measurements | [#10606](https://github.com/getpaseo/paseo/pull/10606) |
| Project sidebar labels 100 times, third paired run | 581.2 ms | 20.7 ms | 28.08× | PR measurements | [#10606](https://github.com/getpaseo/paseo/pull/10606) |
| Update Unistyles stylesheet in WebKitGTK, first pair | 625 ms in setter · 358 writes | 60 ms in setter · 32 writes | 10.42× | PR measurements | [#10605](https://github.com/getpaseo/paseo/pull/10605) |
| Update Unistyles stylesheet in WebKitGTK, second pair | 400 ms in setter · 344 writes | 66 ms in setter · 35 writes | 6.06× | PR measurements | [#10605](https://github.com/getpaseo/paseo/pull/10605) |
| Load initial JS when Mermaid is deferred | 25,132,830 B | 21,553,468 B | 1.17× size | PR measurements | [#10494](https://github.com/getpaseo/paseo/pull/10494) |
| Cold Chromium first contentful paint with deferred Mermaid | 840 ms | 820 ms | 1.02× | PR measurements | [#10494](https://github.com/getpaseo/paseo/pull/10494) |
| Hydrate 5,000 mixed assistant and tool events | 339 ms | 2.1 ms | 161.43× | PR measurements | [#10493](https://github.com/getpaseo/paseo/pull/10493) |
| Clear History query to restored row, upstream 1440 px test | 208.4 ms | 7.0 ms | 29.77× | PR measurements | [#12450](https://github.com/getpaseo/paseo/pull/12450) |
| Clear History query to restored row, upstream 390 px test | 206.0 ms | 4.5 ms | 45.78× | PR measurements | [#12450](https://github.com/getpaseo/paseo/pull/12450) |
| Calculate highlight spans for 100 million fields, isolated upstream test | 45,764.6 ms | 17,418.8 ms | 2.63× | PR measurements | [#12454](https://github.com/getpaseo/paseo/pull/12454) |
| Reuse a one-million-project descriptor array, isolated upstream test | 15.28 ms | 0.0061 ms | 2,504.92× | PR measurements | [#12462](https://github.com/getpaseo/paseo/pull/12462) |
| Reopen the 100,000-project host picker, upstream selector only | 294.19 ms | 0.034 ms | 8,652.65× | PR measurements | [#12463](https://github.com/getpaseo/paseo/pull/12463) |
| Defer terminal bundle · Initial JS response | 21,553,468 B | 20,568,268 B | 1.05× size | PR measurements | [#10497](https://github.com/getpaseo/paseo/pull/10497) |
| Defer terminal bundle · Cold Chromium first contentful paint, median of 5 | 796 ms | 784 ms | 1.02× | PR measurements | [#10497](https://github.com/getpaseo/paseo/pull/10497) |
| Defer terminal bundle · Cold WebKitGTK load event, median of 3 | 434 ms | 401 ms | 1.08× | PR measurements | [#10497](https://github.com/getpaseo/paseo/pull/10497) |
| Defer terminal bundle · First terminal from a warm workspace, pointer down to first xterm frame, median of 3 | 257.2 ms | 219.7 ms | 1.17× | PR measurements | [#10497](https://github.com/getpaseo/paseo/pull/10497) |
| Defer terminal bundle · Terminal echo p95, 20 samples | 7.6 ms | 4.0 ms | 1.9× p95 | PR measurements | [#10497](https://github.com/getpaseo/paseo/pull/10497) |
| Defer terminal bundle · Render 50,000 lines, one run | 300 ms | 315 ms | 0.95× | PR measurements | [#10497](https://github.com/getpaseo/paseo/pull/10497) |
| Paint 32 highlighted rows · characters per row 80 | 1.04 ms | 0.05 ms | 20.8× | PR measurements | [#10495](https://github.com/getpaseo/paseo/pull/10495) |
| Paint 32 highlighted rows · characters per row 320 | 3.90 ms | 0.34 ms | 11.47× | PR measurements | [#10495](https://github.com/getpaseo/paseo/pull/10495) |
| Paint 32 highlighted rows · characters per row 1,200 | 43.23 ms | 0.53 ms | 81.57× | PR measurements | [#10495](https://github.com/getpaseo/paseo/pull/10495) |
| Hydrate 3,000 events · Distinct assistant messages | 77.6 ms | 1.6 ms | 48.5× | PR measurements | [#10493](https://github.com/getpaseo/paseo/pull/10493) |
| Hydrate 3,000 events · Alternating user and assistant messages | 50.5 ms | 25.9 ms | 1.95× | PR measurements | [#10493](https://github.com/getpaseo/paseo/pull/10493) |
| Hydrate 3,000 events · Consecutive tools | 3.49 ms | 2.27 ms | 1.54× | PR measurements | [#10493](https://github.com/getpaseo/paseo/pull/10493) |
| Hydrate 3,000 events · Four tools per assistant message | 1.36 ms | 1.66 ms | 0.82× | PR measurements | [#10493](https://github.com/getpaseo/paseo/pull/10493) |
| Lazy-load CLI schemas · `--version` | 3.54 billion instructions · 199 MB | 1.36 G · 89 MB | 2.6× instructions | PR measurements | [#9500](https://github.com/getpaseo/paseo/pull/9500) |
| Lazy-load CLI schemas · `--help` | 3.55 G · 200 MB | 1.37 G · 90 MB | 2.59× instructions | PR measurements | [#9500](https://github.com/getpaseo/paseo/pull/9500) |
| Lazy-load CLI schemas · `daemon status` (no daemon) | 3.60 G · 199 MB | 1.40 G · 89 MB | 2.57× instructions | PR measurements | [#9500](https://github.com/getpaseo/paseo/pull/9500) |
| Lazy-load CLI schemas · `daemon config get daemon.listen` | 3.53 G · 198 MB | 1.37 G · 89 MB | 2.58× instructions | PR measurements | [#9500](https://github.com/getpaseo/paseo/pull/9500) |
| Diff viewport helper, thread CPU · Build native slabs | 156.657 µs | 106.417 µs | 1.47× | PR measurements | [#10668](https://github.com/getpaseo/paseo/pull/10668) |
| Diff viewport helper, thread CPU · Find visible slabs | 3.079 µs | 0.319 µs | 9.65× | PR measurements | [#10668](https://github.com/getpaseo/paseo/pull/10668) |
| Diff viewport helper, thread CPU · Capture scroll anchor | 51.573 µs | 0.248 µs | 207.96× | PR measurements | [#10668](https://github.com/getpaseo/paseo/pull/10668) |
| Diff viewport helper, thread CPU · Relayout collapsed file | 1,876.75 µs | 43.792 µs | 42.86× | PR measurements | [#10668](https://github.com/getpaseo/paseo/pull/10668) |
| Diff viewport helper, thread CPU · Extract syntax text | 13.822 µs | 0.212 µs | 65.2× | PR measurements | [#10668](https://github.com/getpaseo/paseo/pull/10668) |
| Diff viewport helper, thread CPU · Measure selection width | 2.724 µs | 0.109 µs | 24.99× | PR measurements | [#10668](https://github.com/getpaseo/paseo/pull/10668) |
| Diff viewport helper, thread CPU · Retain web offsets | 1,343.7 µs | 37.391 µs | 35.94× | PR measurements | [#10668](https://github.com/getpaseo/paseo/pull/10668) |
| Read 100 archived agents, first page of upstream WebSocket A/B | 28.52 ms | 26.07 ms | 1.09× | PR measurements | [#10664](https://github.com/getpaseo/paseo/pull/10664) |
| Read 100 archived agents, second page of upstream WebSocket A/B | 24.50 ms | 21.69 ms | 1.13× | PR measurements | [#10664](https://github.com/getpaseo/paseo/pull/10664) |
| Open 500-file Changes view, upstream Chromium ready time | 3,036.65 ms | 3,576.43 ms | 0.85× | PR measurements | [#10668](https://github.com/getpaseo/paseo/pull/10668) |
| Scroll 500-file Changes view, upstream Chromium p95 frame | 32.35 ms | 39.30 ms | 0.82× p95 | PR measurements | [#10668](https://github.com/getpaseo/paseo/pull/10668) |

### Archived workspace updates

| Operation | Before | After | Speedup | Reproduction | Change |
| --- | ---: | ---: | ---: | --- | --- |
| Check whether the archived workspace's project is empty · 1,000,000 active SQLite records | 4,188.53 ms | 0.009879 ms | ~424,000× | [Benchmark](benchmarks/results.md#checking-whether-an-archived-workspace-left-its-project-empty) | [Fork commit](https://github.com/maci0/paseo/commit/b172a930f) |
| Check a project containing only background workspaces · 10,000,000 active SQLite records | 6,701.51 ms | 0.013866 ms | ~483,000× | [Benchmark](benchmarks/results.md#checking-a-project-full-of-background-workspaces) | [Fork commit](https://github.com/maci0/paseo/commit/97d832097) |

### Workspace Git observers

| Operation | Before | After | Speedup | Reproduction | Change |
| --- | ---: | ---: | ---: | --- | --- |
| Rank 1,000,000 shuffled workspace observer candidates | 10,742.65 ms | 519.64 ms | 20.67× | [Benchmark](benchmarks/results.md#precomputing-workspace-observation-sort-keys) | [#12584](https://github.com/getpaseo/paseo/pull/12584) |
| Rank 1,000,000 already ordered workspace observer candidates | 372.59 ms | 231.80 ms | 1.61× | [Benchmark](benchmarks/results.md#precomputing-workspace-observation-sort-keys) | [#12584](https://github.com/getpaseo/paseo/pull/12584) |
| Longest 10 ms heartbeat gap while ranking 10,000,000 observer candidates | 7,328.54 ms | 174.93 ms | 41.89× shorter | [Benchmark](benchmarks/results.md#yielding-while-ranking-workspace-observations) | [#12584](https://github.com/getpaseo/paseo/pull/12584) |
| Longest 10 ms heartbeat gap while reconciling 1,000,000 workspace IDs sharing one checkout | 2,260.96 ms | 194.96 ms | 11.60× shorter | [Benchmark](benchmarks/results.md#yielding-during-workspace-watch-reconciliation) | [#12584](https://github.com/getpaseo/paseo/pull/12584) |
| Read cold observer candidates · 1,000,000 active SQLite rows | 4,435.04 ms | 1,889.12 ms | 2.35× | [Benchmark](benchmarks/results.md#reading-cold-workspace-observation-records-in-sqlite-batches) | [Fork commit](https://github.com/maci0/paseo/commit/24f12857a) |
| Compact cold observer candidates · 10,000,000 active SQLite rows | 62,840.29 ms | 29,418.07 ms | 2.14× | [Benchmark](benchmarks/results.md#reading-cold-workspace-observation-records-in-sqlite-batches) | [Fork commit](https://github.com/maci0/paseo/commit/018d8620a) |
| Prepare observer targets · 10,000,000 in-memory candidates | 921.83 ms | 655.23 ms | 1.41× | [Benchmark](benchmarks/results.md#preparing-workspace-observer-targets) | [Fork commit](https://github.com/maci0/paseo/commit/38a6835c1) |
| Skip invariant observer sort digits · 10,000,000 in-memory candidates | 764.67 ms | 604.89 ms | 1.26× | [Benchmark](benchmarks/results.md#preparing-workspace-observer-targets) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12584) |
| Rank workspace switcher backfill · 1,000,000 in-memory candidates | 1,151.24 ms | 383.02 ms | 3.01× | [Benchmark](benchmarks/results.md#ranking-workspace-switcher-backfill) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12588) |
| Build project summaries · 20,000 projects on one host | 381.37 ms | 77.90 ms | 4.90× | [Benchmark](benchmarks/results.md#assembling-project-summaries) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12589) |
| Build project summaries · 100,000 distinct placements across 1,000 hosts | 5,052.45 ms | 263.71 ms | 19.16× | [Benchmark](benchmarks/results.md#grouping-project-summary-placements-by-host) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12589) |
| Build project summaries · 100,000 shared placements across 1,000 hosts | 2,190.66 ms | 162.06 ms | 13.52× | [Benchmark](benchmarks/results.md#grouping-project-summary-placements-by-host) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12589) |
| Select five recent workspaces with a warm switcher index · 1,000,000 candidates | 287.98 ms | 0.0125 ms | ~23,000× | [Benchmark](benchmarks/results.md#reusing-the-workspace-switcher-index) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12588) |
| Backfill warm switcher activity · 1,000,000 indexed candidates | 22.04 ms | 0.0021 ms | ~10,500× | [Benchmark](benchmarks/results.md#reusing-the-workspace-switcher-index) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12588) |
| Resolve cold switcher workspace identities · 20,000 legacy map keys | 1,807.05 ms | 5.57 ms | 324.5× | [Benchmark](benchmarks/results.md#resolving-legacy-workspace-keys) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12588) |
| Open workspace switcher · 100 workspaces in Chromium | Baseline only | 77.67 ms first open · 27.38 ms median reopen · 8.57 ms median cancel | — | [Benchmark](benchmarks/results.md#opening-and-cancelling-the-switcher-in-chromium) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12588) |
| Select host badge machine kinds · 1,000,000 logical hosts, five visible | 314.12 ms | 0.0397 ms | ~7,900× | [Benchmark](benchmarks/results.md#scoping-host-badge-session-lookups) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12591) |
| Resolve five host badge profiles · 1,000,000 fixture profiles | 4.7445 ms | 0.0257 ms | ~185× | [Benchmark](benchmarks/results.md#resolving-host-badge-profiles-by-id) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12591) |
| Retain cold project activity candidates · 1,000,000 SQLite rows · ending RSS | 484.7 MiB | 352.5–427.3 MiB | 1.13–1.38× lower | [Benchmark](benchmarks/results.md#reducing-cold-project-page-allocations) | [Fork commit](https://github.com/maci0/paseo/commit/cb11db93d) |
| Read second cold project page · 1,000,000 SQLite candidates | 2,011.04 ms | 1,573.55–1,663.81 ms | 1.21–1.28× | [Benchmark](benchmarks/results.md#validating-project-projection-identity-in-sqlite) | [Fork commit](https://github.com/maci0/paseo/commit/0976161fc) |
| Prepare agent directory workspace scope · 1,000,000 IDs | 18.84 ms | 0.014 ms | ~1,350× | [Benchmark](benchmarks/results.md#reusing-agent-directory-workspace-scopes) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12592) |
| Read sparse activity agents · 10,000,000 workspace IDs · cold catalog | 50.45 ms | 0.272 ms | ~185× | [Benchmark](benchmarks/results.md#reading-sparse-activity-agents) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12592) |
| Read sparse activity agents · 10,000,000 workspace IDs · loaded catalog | 48.24 ms | 0.0163 ms | ~2,960× | [Benchmark](benchmarks/results.md#reading-sparse-activity-agents) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12592) |
| Read sparse prompt recency · 10,000,000 workspace IDs · cold catalog | 50.22 ms | 0.0245 ms | ~2,050× | [Benchmark](benchmarks/results.md#reading-sparse-workspace-prompt-times) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12592) |
| Read sparse prompt recency · 10,000,000 workspace IDs · loaded catalog | 49.42 ms | 0.0093 ms | ~5,310× | [Benchmark](benchmarks/results.md#reading-sparse-workspace-prompt-times) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12592) |
| Read provider subagent activity · 100,000 active parents · peak in-flight reads | 100,000 | 128 | 781× fewer | [Benchmark](benchmarks/results.md#bounding-provider-subagent-activity-reads) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12594) |
| Scope provider subagent activity · 10,000,000 parents, no active children | 10,000,000 parent reads | 0 parent reads | — | [Benchmark](benchmarks/results.md#bounding-provider-subagent-activity-reads) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12594) |
| Read one running child · 1,000,000 SQLite descriptors · 1,000 lookups | 8.67 ms | 3.59 ms | 2.42× | [Benchmark](benchmarks/results.md#seeking-one-running-provider-child) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12594) |
| Read one running child · 100,000,000 SQLite descriptors · 1,000 lookups | — | 3.23 ms | — | [Benchmark](benchmarks/results.md#seeking-one-running-provider-child) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12594) |
| Cancel one provider child on runtime close · 100,000 persisted descriptors | 80.96 ms | 0.0272 ms | ~2,970× | [Benchmark](benchmarks/results.md#cancelling-only-running-provider-children-on-close) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12594) |
| Select one provider parent from 1,000,000 descriptor keys · warm | 11.40 ms | 0.0058 ms | ~1,950× | [Benchmark](benchmarks/results.md#caching-provider-subagent-membership) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12596) |
| Update one provider child · 1,000,000 descriptors across two parents | 17.45 ms | 0.0062 ms | ~2,810× | [Benchmark](benchmarks/results.md#updating-provider-descriptors-by-parent) | [Upstream PR](https://github.com/getpaseo/paseo/pull/12596) |
| Update one provider child · 1,000,000 parent buckets | 17.85 ms | 0.0089 ms | ~2,000× | [Benchmark](benchmarks/results.md#updating-provider-descriptors-across-many-parents) | — |
| Prune one parent’s provider timelines · 1,000,000 child timeline entries | 214.74 ms | 0.0098 ms | ~21,800× | [Benchmark](benchmarks/results.md#pruning-provider-timelines-by-parent) | — |
| Clear one dismissed provider child · 1,000,000 dismissals | 15.19 ms | 0.279 ms | ~54× | [Benchmark](benchmarks/results.md#clearing-dismissed-provider-children) | — |
| Find tracked subagent parents on reconnect · 1,000,000 tracked parents | 7.05 ms | 0.0030 ms | ~2,330× | [Benchmark](benchmarks/results.md#finding-tracked-subagent-parents-on-reconnect) | — |
| Build Nested Workspaces tree · 10,000 directory entries | 3,019.45 ms | 3.67 ms | ~823× | [Benchmark](benchmarks/results.md#building-the-nested-workspaces-plugin-tree) | — |
| Build Nested Workspaces tree · 1,000,000 directory entries | — | 866.33 ms | — | [Benchmark](benchmarks/results.md#building-the-nested-workspaces-plugin-tree) | — |
| Handle one batch of workspace-row mutations · 10,000 project entries | 1.754 ms | 0.012 ms | ~144× | [Benchmark](benchmarks/results.md#skipping-row-only-sidebar-mutations) | — |
| Replay Grok plugin transcript · 1,000,000 updates on disk | 335.87 ms | 138.11 ms | ~2.43× | [Benchmark](benchmarks/results.md#replaying-grok-plugin-transcripts) | — |
| Seek Grok plugin transcript tail · 1,000,000 updates on disk | 130.33 ms | 2.44 ms | ~53× | [Benchmark](benchmarks/results.md#seeking-the-grok-transcript-tail) | — |
| Seek Grok plugin transcript tail · 100,000,000 updates on disk | — | 2.62 ms | — | [Benchmark](benchmarks/results.md#seeking-the-grok-transcript-tail) | — |
| List 100 Grok plugin sessions · 10,000 summaries on disk | 81.27 ms | 23.74 ms | ~3.42× | [Benchmark](benchmarks/results.md#listing-grok-plugin-sessions) | — |
| Read four early lines via Grok plugin · 1,000,000 lines on disk | 48.79 ms | 4.06 ms | ~12× | [Benchmark](benchmarks/results.md#reading-a-grok-file-window) | — |
| Read four early lines via Grok plugin · 100,000,000 lines on disk | — | 4.05 ms | — | [Benchmark](benchmarks/results.md#reading-a-grok-file-window) | — |
| Read four late lines via Grok plugin · 1,000,000 lines on disk | 26.12 ms | 18.90 ms | ~1.38× | [Benchmark](benchmarks/results.md#scanning-a-grok-file-prefix-as-bytes) | — |
| Classify one Cleanup plugin workspace · 25,000 agents | 4.28 ms | 1.07 ms | ~4× | [Benchmark](benchmarks/results.md#aggregating-cleanup-workspace-activity) | — |
| Classify one Cleanup plugin workspace · 1,000,000 agents | — | 26.39 ms | — | [Benchmark](benchmarks/results.md#aggregating-cleanup-workspace-activity) | — |
| Find Cleanup child outcome · 1,000,000 earlier transcript records | 674.55 ms | 1.67 ms | ~403× | [Benchmark](benchmarks/results.md#seeking-a-cleanup-child-transcript-outcome) | — |
| Find Cleanup child outcome · 100,000,000 earlier transcript records | — | 1.03 ms | — | [Benchmark](benchmarks/results.md#seeking-a-cleanup-child-transcript-outcome) | — |
| Probe Cleanup workspace paths · 100,000 workspaces, one stale | 89.51 ms | 3.59 ms | ~25× | [Benchmark](benchmarks/results.md#probing-only-cleanup-candidate-paths) | — |
| Probe Cleanup workspace paths · 1,000,000 workspaces, one stale | — | 20.31 ms | — | [Benchmark](benchmarks/results.md#probing-only-cleanup-candidate-paths) | — |
| Match Cleanup child outcomes · 1,000 candidates, 1,000,000 parent records | 9,289.09 ms | 28.60 ms | ~325× | [Benchmark](benchmarks/results.md#matching-cleanup-parent-outcomes-in-one-pass) | — |
| Match Cleanup child outcomes · 1,000 candidates, 100,000,000 parent records | — | 6,316.58 ms | — | [Benchmark](benchmarks/results.md#matching-cleanup-parent-outcomes-in-one-pass) | — |
| Scan Cleanup parent transcript as bytes · 1,000 candidates, 1,000,000 records | 132.50 ms | 40.92 ms | ~3.24× | [Benchmark](benchmarks/results.md#scanning-cleanup-parent-transcripts-as-bytes) | — |
| Scan Cleanup parent transcript as bytes · 1,000 candidates, 100,000,000 records | 7,888.44 ms | 3,546.46 ms | ~2.22× | [Benchmark](benchmarks/results.md#scanning-cleanup-parent-transcripts-as-bytes) | — |
| Recheck unchanged Cleanup parent transcript · 1,000 candidates, 100,000,000 records | 3,491.30 ms | 0.0775 ms | ~45,000× | [Benchmark](benchmarks/results.md#reusing-unchanged-cleanup-parent-results) | — |
| Expand one Alias plugin prompt · 1,000 expansions, one-million-character template | 85.13 ms | 14.54 ms | ~5.85× | [Benchmark](benchmarks/results.md#expanding-large-plain-alias-prompts) | — |
| Build Alias command previews · 25 previews, one-million-character templates | 50.91 ms | 0.0262 ms | ~1,940× | [Benchmark](benchmarks/results.md#building-bounded-alias-previews) | — |
| Build Alias command previews · 25 previews, 100-million-character templates | — | 0.0138 ms | — | [Benchmark](benchmarks/results.md#building-bounded-alias-previews) | — |
| Alias editor keystrokes · 20 edits with 100,000 aliases · modeled list work | 768.77 ms | 0.0076 ms | ~101,000× | [Benchmark](benchmarks/results.md#isolating-alias-editor-keystrokes) | — |
| Mount Alias-style settings rows · 10,000 rows in Chromium | 136.20 ms | 9.70 ms | ~14× | [Benchmark](benchmarks/results.md#mounting-a-virtualized-alias-list) | — |
| Mount Alias-style settings rows · 100,000 rows in Chromium | — | 9.30 ms | — | [Benchmark](benchmarks/results.md#mounting-a-virtualized-alias-list) | — |
| Initialize Daybreak composer identity · host inventory subscriptions | 1 eager subscription | 0 when composer exposes agent ID | — | [Implementation](benchmarks/results.md#resolving-daybreak-composer-identity) | — |
| Detect Daybreak compatibility errors · 6,000 repeated markers | 162.12 ms | 0.0293 ms | ~5,530× | [Benchmark](benchmarks/results.md#scanning-daybreak-compatibility-errors) | — |
| Detect Daybreak compatibility errors · 10,000,000 markers, 90 million characters | — | 47.62 ms | — | [Benchmark](benchmarks/results.md#scanning-daybreak-compatibility-errors) | — |
| Repeat settled Daybreak toggle · 10,000 mock-daemon calls | 5.35 ms | 1.48 ms | ~3.62× | [Benchmark](benchmarks/results.md#skipping-settled-daybreak-toggle-reconciliation) | — |
| Mark one Win2K button after insertion · 100,000 existing buttons | 8.00 ms | 0.90 ms | ~8.9× | [Benchmark](benchmarks/results.md#marking-only-changed-win2k-chrome) | — |
| Mark one Win2K button after insertion · 250,000 existing buttons | — | 5.80 ms | — | [Benchmark](benchmarks/results.md#marking-only-changed-win2k-chrome) | — |
| Initially mark Win2K chrome · 100,000 buttons in Chromium | 1,038.20 ms | 410.00 ms | ~2.53× | [Benchmark](benchmarks/results.md#batching-win2k-button-style-reads) | — |
| Find Win2K dialog panel · 100,001 descendants, layout already calculated | 2.60 ms | 1.70 ms | ~1.5× | [Benchmark](benchmarks/results.md#walking-win2k-dialogs-lazily) | — |
| Update Nested Workspaces folding · 100,000 project entries, JavaScript fixture | 69.31 ms | 7.84 ms | ~8.8× | [Benchmark](benchmarks/results.md#reusing-nested-project-placements-on-folds) | — |
| Visit affected Nested Workspaces fold entries · one million projects, two descendants | 8.61 ms | 0.0025 ms | ~3,420× | [Benchmark](benchmarks/results.md#limiting-folds-to-affected-descendants) | — |
| Skip unchanged Nested Workspaces fold · 100 million synthetic descendants | 94.74 ms | 0.0332 ms | ~2,850× | [Benchmark](benchmarks/results.md#ignoring-unchanged-sidebar-folds) | — |
| Expand or collapse Nested Workspaces in Chromium · 10,000 project sections | 13.60 ms | 0.10 ms | ~136× | [Benchmark](benchmarks/results.md#verifying-sidebar-folds-in-chromium) | — |
| Expand or collapse Nested Workspaces and force browser layout · 10,000 project sections | 16.80 ms | 2.50 ms | ~6.7× | [Benchmark](benchmarks/results.md#verifying-sidebar-folds-in-chromium) | — |
| Expand or collapse Nested Workspaces and force browser layout · 100,000 project sections | — | 82.80 ms | — | [Benchmark](benchmarks/results.md#verifying-sidebar-folds-in-chromium) | — |
| Fold Nested Workspaces in bounded Chromium flex sidebar · 10,000 projects, with layout | 56.10 ms | 6.00 ms | ~9.4× | [Benchmark](benchmarks/results.md#folding-a-scrollable-flex-sidebar) | — |
| Fold Nested Workspaces in bounded Chromium flex sidebar · 100,000 projects, with layout | 701.40 ms | 175.50 ms | ~4.0× | [Benchmark](benchmarks/results.md#folding-a-scrollable-flex-sidebar) | — |
| Prepare Installed plugin data with no search or updates · 1,000 passes over 100,000 synthetic plugins | 8,579.937 ms | 0.100 ms | ~85,800× | [Benchmark](benchmarks/results.md#preparing-an-unchanged-installed-plugin-catalog) | — |
| Resolve featured plugins from an unchanged directory · 1,000 lookups over 100,000 synthetic listings, warm | 8,465.663 ms | 0.317 ms | ~26,700× | [Benchmark](benchmarks/results.md#reusing-the-featured-plugin-directory-index) | — |
| Match and rank plugin search results · 1,000 broad queries over 100,000 synthetic listings, warm | 20,253.181 ms | 1,315.867 ms | 15.39× | [Benchmark](benchmarks/results.md#reusing-ranked-plugin-search-text) | — |
| First plugin search after Browse · selective query over 100,000 synthetic listings | 19.835 ms | 54.795 ms | 0.36× | [Benchmark](benchmarks/results.md#reusing-ranked-plugin-search-text) | — |
| First selective plugin search while cache is pending · 100,000 synthetic listings | 12.102 ms | 12.427 ms | ~0.97× | [Benchmark](benchmarks/results.md#scheduling-plugin-search-preparation-outside-input) | — |
| Repeat plugin searches after scheduled preparation · 1,000 queries over 100,000 synthetic listings | 19,809.671 ms | 1,369.179 ms | 14.47× | [Benchmark](benchmarks/results.md#scheduling-plugin-search-preparation-outside-input) | — |
| Filter plugin directory by category · 50 warm queries over 100,000 synthetic listings | 966.720 ms | 0.130 ms | 7,410.1× | [Benchmark](benchmarks/results.md#plugin-gallery-category-indexing-and-installed-search) | — |
| Filter plugin directory by category and query · 50 warm queries over 100,000 synthetic listings | 1,320.738 ms | 65.586 ms | 20.1× | [Benchmark](benchmarks/results.md#plugin-gallery-category-indexing-and-installed-search) | — |
| Resolve plugin category labels · 200,000 lookups across 20 categories | 40.327 ms | 7.321 ms | 5.5× | [Benchmark](benchmarks/results.md#plugin-gallery-category-indexing-and-installed-search) | — |
| Search installed plugins · 50 warm queries over 100,000 synthetic plugins | 2,205.764 ms | 564.053 ms | 3.9× | [Benchmark](benchmarks/results.md#plugin-gallery-category-indexing-and-installed-search) | — |
| Reuse installed plugin ID map across update toggles · 20 toggles over 100,000 plugins | 686.712 ms | 0.010 ms | 69,385.9× | [Benchmark](benchmarks/results.md#plugin-gallery-category-indexing-and-installed-search) | — |
| Dispatch keyboard shortcuts · 50,000 keydowns across 2,000 bindings | 3,400.056 ms | 65.898 ms | 51.6× | [Benchmark](benchmarks/results.md#indexed-keybinding-dispatch-conflicts-and-display-keys) | [#12751](https://github.com/getpaseo/paseo/pull/12751) |
| Detect all keybinding conflicts · 2,000 bindings, 46 conflicts | 352.761 ms | 11.505 ms | 30.7× | [Benchmark](benchmarks/results.md#indexed-keybinding-dispatch-conflicts-and-display-keys) | [#12751](https://github.com/getpaseo/paseo/pull/12751) |
| Find conflicts for one binding · 1,000 queries across 5,000 bindings | 770.762 ms | 83.327 ms | 9.2× | [Benchmark](benchmarks/results.md#indexed-keybinding-dispatch-conflicts-and-display-keys) | [#12751](https://github.com/getpaseo/paseo/pull/12751) |
| Check shortcut capture conflicts · 1,000 queries across 5,000 bindings | 600.173 ms | 11.181 ms | 53.7× | [Benchmark](benchmarks/results.md#indexed-keybinding-dispatch-conflicts-and-display-keys) | [#12751](https://github.com/getpaseo/paseo/pull/12751) |
| Resolve display keys by action ID · 100,000 lookups across 5,000 bindings | 3,630.307 ms | 31.528 ms | 115.1× | [Benchmark](benchmarks/results.md#indexed-keybinding-dispatch-conflicts-and-display-keys) | [#12751](https://github.com/getpaseo/paseo/pull/12751) |
| Seed `VersionedCollection.replaceAll` · 1,000,000 items | 7,619.64 ms | 2,330.97 ms | 3.3× | [Benchmark](benchmarks/results.md#sequence-ordered-versioned-collection-sync) | [#12732](https://github.com/getpaseo/paseo/pull/12732) |
| Re-apply unchanged `VersionedCollection.replaceAll` · 1,000,000 items | 4,468.39 ms | 754.87 ms | 5.9× | [Benchmark](benchmarks/results.md#sequence-ordered-versioned-collection-sync) | [#12732](https://github.com/getpaseo/paseo/pull/12732) |
| Read `VersionedCollection.readAfter` (>8,192 sequences behind) · 1,000,000 items | 66.80 ms | 2.75 ms | 24.3× | [Benchmark](benchmarks/results.md#sequence-ordered-versioned-collection-sync) | [#12732](https://github.com/getpaseo/paseo/pull/12732) |
| Read `VersionedCollection.readSnapshot` · 1,000,000 items | 386.61 ms | 161.08 ms | 2.4× | [Benchmark](benchmarks/results.md#sequence-ordered-versioned-collection-sync) | [#12732](https://github.com/getpaseo/paseo/pull/12732) |
| Mixed `VersionedCollection` throughput · 100,000 operations | 2,388.16 ms | 874.57 ms | 2.7× | [Benchmark](benchmarks/results.md#sequence-ordered-versioned-collection-sync) | [#12732](https://github.com/getpaseo/paseo/pull/12732) |
| Persist draft store after one edit · 100,000 drafts | 668.398 ms | 135.538 ms | 4.9× | [Benchmark](benchmarks/results.md#cached-draft-store-persistence-and-attachment-gc) | [#12742](https://github.com/getpaseo/paseo/pull/12742) |
| Collect referenced draft attachment IDs · 100,000 drafts (after edit / warm) | 147.500 ms | 20.598 ms / 0.3747 ms | 7.2× / 393.7× | [Benchmark](benchmarks/results.md#cached-draft-store-persistence-and-attachment-gc) | [#12742](https://github.com/getpaseo/paseo/pull/12742) |
| Prune finalized drafts no-op · 100,000 drafts (cold / warm) | 36.355 ms | 29.455 ms / 0.0003 ms | 1.2× / 112,555.7× | [Benchmark](benchmarks/results.md#cached-draft-store-persistence-and-attachment-gc) | [#12742](https://github.com/getpaseo/paseo/pull/12742) |
| Scan session stream user images for attachment GC · 100,100 items (single-agent update / warm) | 1.738 ms | 0.120 ms / 0.0669 ms | 14.5× / 26.0× | [Benchmark](benchmarks/results.md#cached-draft-store-persistence-and-attachment-gc) | [#12742](https://github.com/getpaseo/paseo/pull/12742) |
| Parse terminal local links on a compiler line · 5,000 matches (78,430 chars) | 12,870.22 ms | 29.12 ms | 442.0× | [Benchmark](benchmarks/results.md#linear-terminal-local-link-parsing) | [#12747](https://github.com/getpaseo/paseo/pull/12747) |
| Parse terminal local links on a mixed Unix/Windows line · 10,000 matches (155,252 chars) | 12,922.58 ms | 59.16 ms | 218.4× | [Benchmark](benchmarks/results.md#linear-terminal-local-link-parsing) | [#12747](https://github.com/getpaseo/paseo/pull/12747) |
| Scan plain terminal lines with no links · 1,000,000 lines | 59,732.38 ms | 116.38 ms | 513.3× | [Benchmark](benchmarks/results.md#linear-terminal-local-link-parsing) | [#12747](https://github.com/getpaseo/paseo/pull/12747) |
| Record and snapshot WebSocket runtime metrics · 5,000,000 ops (total / snapshot) | 10,758.8 ms / 9,895.9 ms | 756.2 ms / 1.618 ms | 14.2× / 6,114.9× | [Benchmark](benchmarks/results.md#bounded-websocket-runtime-metrics-for-billion-op-streaming) | [#12722](https://github.com/getpaseo/paseo/pull/12722) |
| Stream WebSocket runtime metrics at scale · 1,000,000,000 ops (optimized) | — | 41.84 s (23.9 M ops/s) · 0.470 ms snapshot · 82.91 MiB peak RSS | — | [Benchmark](benchmarks/results.md#bounded-websocket-runtime-metrics-for-billion-op-streaming) | [#12722](https://github.com/getpaseo/paseo/pull/12722) |
| Select top-20 WebSocket metric counts · 250,000 distinct keys | 395.52 ms | 29.73 ms | 13.3× | [Benchmark](benchmarks/results.md#bounded-websocket-runtime-metrics-for-billion-op-streaming) | [#12722](https://github.com/getpaseo/paseo/pull/12722) |
| Snapshot and reset WebSocket metrics · 100,000 count keys + 50,000 latency types | 165.64 ms | 38.82 ms | 4.3× | [Benchmark](benchmarks/results.md#bounded-websocket-runtime-metrics-for-billion-op-streaming) | [#12722](https://github.com/getpaseo/paseo/pull/12722) |
| Resolve Chat Find DOM ranges · 5,000 text nodes, 5,000 matches | 743.42 ms | 17.25 ms | 43.1× | [Benchmark](benchmarks/results.md#linear-chat-find-dom-range-resolution) | [#12748](https://github.com/getpaseo/paseo/pull/12748) |
| Resolve Chat Find DOM ranges · 20,000 text nodes, 20,000 matches | 7,570.42 ms | 26.37 ms | 287.0× | [Benchmark](benchmarks/results.md#linear-chat-find-dom-range-resolution) | [#12748](https://github.com/getpaseo/paseo/pull/12748) |
| Resolve Chat Find DOM ranges · 50,000 text nodes, 50,000 matches | 22,178.09 ms | 58.01 ms | 382.3× | [Benchmark](benchmarks/results.md#linear-chat-find-dom-range-resolution) | [#12748](https://github.com/getpaseo/paseo/pull/12748) |
| Resolve Chat Find multi-node DOM ranges · 20,000 text nodes, 10,000 matches | 2,247.93 ms | 17.09 ms | 131.5× | [Benchmark](benchmarks/results.md#linear-chat-find-dom-range-resolution) | [#12748](https://github.com/getpaseo/paseo/pull/12748) |
| Project agent map with overlays (`changedAgentId`) · 500,000 agents, 10 updates | 12,557.5 ms | 1,788.1 ms | 7.02× | [Benchmark](benchmarks/results.md#session-store-overlay-projection-and-server-info-equality) | — |
| Project agent map with overlays (no-op, no `changedAgentId`) · 100,000 agents, 30 calls | 1,302.6 ms | 8.492 ms | 153.39× | [Benchmark](benchmarks/results.md#session-store-overlay-projection-and-server-info-equality) | — |
| Check unchanged session server info (equal cloned) · 100,000 checks | 2,805.8 ms | 890.5 ms | 3.15× | [Benchmark](benchmarks/results.md#session-store-overlay-projection-and-server-info-equality) | — |
| Compute diff `reviewGeometryKey` · 10,000 frames, 10,000 comments (5 mutations + editor) | 140,213.95 ms (projected) | 61.31 ms | 2,287.1× | [Benchmark](benchmarks/results.md#cached-diff-document-workspace-cache-and-review-geometry-keys) | [#12744](https://github.com/getpaseo/paseo/pull/12744) |
| Hit diff `workspaceCache.buildModel` with 1,000 review comments · 100,000 frames | 112,993.46 ms (projected) | 92.82 ms | 1,217.3× | [Benchmark](benchmarks/results.md#cached-diff-document-workspace-cache-and-review-geometry-keys) | [#12744](https://github.com/getpaseo/paseo/pull/12744) |
| Hit diff `workspaceCache.buildModel` without review comments · 100,000 frames | 2,082.59 ms | 53.72 ms | 38.8× | [Benchmark](benchmarks/results.md#cached-diff-document-workspace-cache-and-review-geometry-keys) | [#12744](https://github.com/getpaseo/paseo/pull/12744) |
| Select top-6 related plugins · 1,000,000 plugins (3×) | 9,555.11 ms | 212.88 ms | 44.9× | [Benchmark](benchmarks/results.md#bounded-protocol-related-plugin-selection-and-author-count) | [#12739](https://github.com/getpaseo/paseo/pull/12739) |
| Select top-6 related plugins with `installsById` · 1,000,000 plugins (3×) | 9,209.08 ms | 251.37 ms | 36.6× | [Benchmark](benchmarks/results.md#bounded-protocol-related-plugin-selection-and-author-count) | [#12739](https://github.com/getpaseo/paseo/pull/12739) |
| Count plugins by author prefix · 1,000,000 plugins (5×) | 5,820.23 ms | 151.21 ms | 38.5× | [Benchmark](benchmarks/results.md#bounded-protocol-related-plugin-selection-and-author-count) | [#12739](https://github.com/getpaseo/paseo/pull/12739) |
| Stream-split 100 KB Markdown reply (32-char chunks, 3,147 frames) | 706.40 ms | 3.56 ms | 198.6× | [Benchmark](benchmarks/results.md#incremental-streaming-markdown-splitter) | [#12749](https://github.com/getpaseo/paseo/pull/12749) |
| Stream-split 100 KB Markdown reply (64-char chunks, 1,574 frames) | 548.14 ms | 1.88 ms | 292.0× | [Benchmark](benchmarks/results.md#incremental-streaming-markdown-splitter) | [#12749](https://github.com/getpaseo/paseo/pull/12749) |
| Stream-split 1 MB Markdown reply (64-char chunks, 15,636 frames) | 6,323.24 ms | 38.63 ms | 163.7× | [Benchmark](benchmarks/results.md#incremental-streaming-markdown-splitter) | [#12749](https://github.com/getpaseo/paseo/pull/12749) |
| Flush client daemon runtime metrics · 1,000,000 distinct agent stream keys | 1,289.15 ms (+102.52 MiB) | 58.12 ms (0.00 MiB) | 22.2× | [Benchmark](benchmarks/results.md#o1-client-daemon-runtime-metrics-bucket-swap-and-top-k) | [#12738](https://github.com/getpaseo/paseo/pull/12738) |
| Select top-20 client metric counts · 1,000,000 distinct keys | 2,121.00 ms | 140.51 ms | 15.1× | [Benchmark](benchmarks/results.md#o1-client-daemon-runtime-metrics-bucket-swap-and-top-k) | [#12738](https://github.com/getpaseo/paseo/pull/12738) |
| Record client daemon runtime metrics · 100,000,000 ops (optimized) | — | 6.45 s (15.5 M ops/s) · 0.441 ms flush | — | [Benchmark](benchmarks/results.md#o1-client-daemon-runtime-metrics-bucket-swap-and-top-k) | [#12738](https://github.com/getpaseo/paseo/pull/12738) |
| Merge 50 non-overlapping prepend timeline pages into 10k / 100k tail (merge only) | 67.54 ms / 369.13 ms | 12.21 ms / 126.52 ms | 5.5× / 2.9× | [Benchmark](benchmarks/results.md#fast-path-monotonic-timeline-history-page-merges) | [#12760](https://github.com/getpaseo/paseo/pull/12760) |
| Merge 50 overlapping interleaved timeline pages into 10k / 100k tail (merge only) | 77.84 ms / 583.49 ms | 21.54 ms / 180.42 ms | 3.6× / 3.2× | [Benchmark](benchmarks/results.md#fast-path-monotonic-timeline-history-page-merges) | [#12760](https://github.com/getpaseo/paseo/pull/12760) |
| Select projected timeline entries · 1,000,000 ordered / interleaved (`limit=40`) | 115.30 ms / 234.56 ms | 22.83 ms / 25.80 ms | 5.1× / 9.1× | [Benchmark](benchmarks/results.md#server-timeline-projection-without-redundant-sorts) | [#12733](https://github.com/getpaseo/paseo/pull/12733) |
| Select projected timeline entries · 1,000,000 ordered / interleaved (`limit=0`) | 226.34 ms / 760.36 ms | 51.81 ms / 317.06 ms | 4.4× / 2.4× | [Benchmark](benchmarks/results.md#server-timeline-projection-without-redundant-sorts) | [#12733](https://github.com/getpaseo/paseo/pull/12733) |
| Build `TimelineProjection` `sourceRanges` · 1,000,000 ordered entries | 209.09 ms | 46.35 ms | 4.5× | [Benchmark](benchmarks/results.md#server-timeline-projection-without-redundant-sorts) | [#12733](https://github.com/getpaseo/paseo/pull/12733) |
| Dispatch server plugin `emit` (0 subs) · 1,000 plugins × 1,000,000 calls / 10,000 plugins × 10,000 calls | 29,853.69 ms / 4,327.80 ms | 116.29 ms / 1.49 ms | 256.7× / 2,906.4× | [Benchmark](benchmarks/results.md#indexed-server-plugin-hook-dispatch-and-worktree-managers) | [#12721](https://github.com/getpaseo/paseo/pull/12721) |
| Check server `hasWorktreeManager` (0 mgrs) · 1,000 plugins × 1,000,000 calls / 10,000 plugins × 10,000 calls | 16,284.93 ms / 3,814.86 ms | 2.78 ms / 0.34 ms | 5,848.2× / 11,204.1× | [Benchmark](benchmarks/results.md#indexed-server-plugin-hook-dispatch-and-worktree-managers) | [#12721](https://github.com/getpaseo/paseo/pull/12721) |
| Dispatch server plugin `wait` / `before` (2 subs) · 10,000 plugins × 100 calls | 689.57 ms / 742.78 ms | 0.97 ms / 2.80 ms | 709.2× / 265.0× | [Benchmark](benchmarks/results.md#indexed-server-plugin-hook-dispatch-and-worktree-managers) | [#12721](https://github.com/getpaseo/paseo/pull/12721) |
| Select top-50 server agents (`selectAgentListItems`) · 1,000,000 mixed unfiltered | 15,718.01 ms | 35.69 ms | 440.4× | [Benchmark](benchmarks/results.md#single-pass-and-bounded-top-k-server-agent-list-selection) | — |
| Select top-50 server agents (`selectAgentListItems`) · 1,000,000 filtered (`cwd`+`status`+`sinceHours`) | 7,270.67 ms | 119.62 ms | 60.8× | [Benchmark](benchmarks/results.md#single-pass-and-bounded-top-k-server-agent-list-selection) | — |
| Select top-50 server agents (`selectAgentListItems`) · 1,000,000 uniform idle (`cwd` filter) | 19,539.66 ms | 655.32 ms | 29.8× | [Benchmark](benchmarks/results.md#single-pass-and-bounded-top-k-server-agent-list-selection) | — |
| Quote Git diff paths (`quotePath`) · 100,000 / 1,000,000 plain ASCII paths | 221.11 ms / 2,176.52 ms | 21.62 ms / 427.16 ms | 10.23× / 5.10× | [Benchmark](benchmarks/results.md#fast-path-git-diff-quotepath-and-memoized-attribute-fingerprinting) | — |
| Fingerprint Git diff attributes (`readInterpretation`) · 250,000 attrs (50k files, sorted) | 788.96 ms | 221.21 ms | 3.57× | [Benchmark](benchmarks/results.md#fast-path-git-diff-quotepath-and-memoized-attribute-fingerprinting) | — |
| Compute Git diff interpretation + `identityFor` · 20k files / 100k attrs | 337.11 ms | 170.00 ms | 1.98× | [Benchmark](benchmarks/results.md#fast-path-git-diff-quotepath-and-memoized-attribute-fingerprinting) | — |
| Check legacy client subscription ownership (`owns`) · 1k × 100k msgs / 10k × 10k msgs | 5,000.12 ms / 5,406.35 ms | 6.64 ms / 1.04 ms | 752.51× / 5,189.99× | [Benchmark](benchmarks/results.md#indexed-client-legacy-subscription-dispatch) | [#12737](https://github.com/getpaseo/paseo/pull/12737) |
| Dispatch legacy client subscriptions (`receive`) · 1k × 100k msgs / 10k × 10k msgs | 3,661.28 ms / 3,908.84 ms | 21.06 ms / 3.52 ms | 173.83× / 1,111.81× | [Benchmark](benchmarks/results.md#indexed-client-legacy-subscription-dispatch) | [#12737](https://github.com/getpaseo/paseo/pull/12737) |
| Release 2,000 terminal subscriptions out of 10,000 legacy interests | 695.79 ms | 1.16 ms | 600.75× | [Benchmark](benchmarks/results.md#indexed-client-legacy-subscription-dispatch) | [#12737](https://github.com/getpaseo/paseo/pull/12737) |
| Update legacy client workspaces · 10k agents (1,000 updates) / 100k agents (50 updates) | 6,277.40 ms / 4,580.57 ms | 0.88 ms / 0.19 ms | 7,135.98× / 23,904.93× | [Benchmark](benchmarks/results.md#incremental-client-legacy-workspace-projections) | [#12735](https://github.com/getpaseo/paseo/pull/12735) |
| Read paginated legacy client workspaces · 10k agents (100 reads) / 100k agents (20 reads) | 146.73 ms / 435.74 ms | 4.86 ms / 1.11 ms | 30.19× / 392.75× | [Benchmark](benchmarks/results.md#incremental-client-legacy-workspace-projections) | [#12735](https://github.com/getpaseo/paseo/pull/12735) |
| Render Markdown source edits · 500 KB (6,342 edits) / 1 MB (12,528 edits) | 911.22 ms / 12,434.66 ms | 3.00 ms / 10.14 ms | 304.0× / 1,226.1× | [Benchmark](benchmarks/results.md#linear-markdown-source-edit-application) | [#12745](https://github.com/getpaseo/paseo/pull/12745) |
| Apply `applyMarkdownEdits` directly · 1 MB, 10,000 sorted / unsorted edits | 2,101.94 ms / 1,597.73 ms | 1.04 ms / 3.19 ms | 2,025.2× / 500.2× | [Benchmark](benchmarks/results.md#linear-markdown-source-edit-application) | [#12745](https://github.com/getpaseo/paseo/pull/12745) |
| Rank provider models (`rankModels`) · 10k / 100k incremental typing | 823.30 ms / 5,986.30 ms | 134.26 ms / 1,308.77 ms | 6.13× / 4.57× | [Benchmark](benchmarks/results.md#single-pass-cached-provider-model-search) | [#12757](https://github.com/getpaseo/paseo/pull/12757) |
| Rank provider models (`rankModels`) · 10k / 100k repeated mixed queries | 814.34 ms / 5,009.26 ms | 279.89 ms / 1,480.44 ms | 2.91× / 3.38× | [Benchmark](benchmarks/results.md#single-pass-cached-provider-model-search) | [#12757](https://github.com/getpaseo/paseo/pull/12757) |
| Rank slash commands on empty query · 10k (50×) / 100k (10×) | 351.43 ms / 939.88 ms | 84.28 ms / 87.39 ms | 4.17× / 10.76× | [Benchmark](benchmarks/results.md#composer-slash-command-autocomplete-partition-and-backward-scan) | [#12743](https://github.com/getpaseo/paseo/pull/12743) |
| Detect active slash command on non-slash tail · 100 KB (10×) / 1 MB (3×) | 22.82 ms / 98.98 ms | <0.01 ms / 0.01 ms | 6,522.73× / 7,890.97× | [Benchmark](benchmarks/results.md#composer-slash-command-autocomplete-partition-and-backward-scan) | [#12743](https://github.com/getpaseo/paseo/pull/12743) |
| Merge sorted Markdown HTML ranges (`mergeRanges`) · 10k+10k / 100k+100k | 6.39 ms / 38.68 ms | 0.49 ms / 8.60 ms | 13.01× / 4.50× | [Benchmark](benchmarks/results.md#linear-markdown-html-range-merge-and-normalization) | [#12755](https://github.com/getpaseo/paseo/pull/12755) |
| Normalize Markdown HTML · HTML-dense (101 KB) / code-only with `<` (91 KB) | 1,679.87 ms / 705.17 ms | 940.94 ms / 444.02 ms | 1.79× / 1.59× | [Benchmark](benchmarks/results.md#linear-markdown-html-range-merge-and-normalization) | [#12755](https://github.com/getpaseo/paseo/pull/12755) |
| Compare protocol match classes (`compareMatchClasses`) · 50,000,000 calls | 2,782.53 ms | 1,406.21 ms | 1.98× | [Benchmark](benchmarks/results.md#o1-protocol-match-class-comparison-and-prepared-text-match) | — |
| Classify protocol text fields (`textFieldsMatchClass` prepared) · 1M multi-token / subsequence calls | 2,127.07 ms / 2,137.66 ms | 799.72 ms / 737.88 ms | 2.66× / 2.90× | [Benchmark](benchmarks/results.md#o1-protocol-match-class-comparison-and-prepared-text-match) | — |
| Search model browser rows · 10k / 100k incremental typing | 642.66 ms / 3,456.76 ms | 50.10 ms / 604.46 ms | 12.83× / 5.72× | [Benchmark](benchmarks/results.md#cached-model-browser-and-profile-search) | [#12752](https://github.com/getpaseo/paseo/pull/12752) |
| Search model browser profiles · 10k / 100k repeated mixed queries | 300.33 ms / 1,220.14 ms | 19.93 ms / 219.38 ms | 15.07× / 5.56× | [Benchmark](benchmarks/results.md#cached-model-browser-and-profile-search) | [#12752](https://github.com/getpaseo/paseo/pull/12752) |
| Sort provider catalog entries (`rankProviderCatalog`, empty query) · 10k (5×) / 100k (2×) | 6,358.27 ms / 22,178.80 ms | 228.03 ms / 960.89 ms | 27.88× / 23.08× | [Benchmark](benchmarks/results.md#provider-catalog-search-and-collator-title-sorting) | [#12753](https://github.com/getpaseo/paseo/pull/12753) |
| Rank provider catalog multi-token queries · 100k entries (7 queries) | 1,120.40 ms | 316.22 ms | 3.54× | [Benchmark](benchmarks/results.md#provider-catalog-search-and-collator-title-sorting) | [#12753](https://github.com/getpaseo/paseo/pull/12753) |
| Filter sidebar workspaces by label · 100k / 1M (`Unlabelled` only) | 66.28 ms / 657.11 ms | 2.82 ms / 50.97 ms | 23.47× / 12.89× | [Benchmark](benchmarks/results.md#zero-allocation-sidebar-workspace-label-filtering) | [#12754](https://github.com/getpaseo/paseo/pull/12754) |
| Filter sidebar workspaces by 10 labels · 100k / 1M workspaces | 73.43 ms / 726.87 ms | 6.18 ms / 71.00 ms | 11.88× / 10.24× | [Benchmark](benchmarks/results.md#zero-allocation-sidebar-workspace-label-filtering) | [#12754](https://github.com/getpaseo/paseo/pull/12754) |
| Deduplicate checkout status updates (`emitStatusUpdate`) · 250k same ref / 100k equal clones | 2,116.47 ms / 836.36 ms | 5.93 ms / 75.27 ms | 356.98× / 11.11× | [Benchmark](benchmarks/results.md#server-checkout-status-update-deduplication) | [#12725](https://github.com/getpaseo/paseo/pull/12725) |
| Split sidebar pinned groups (`splitPinnedSidebarGroups`) · 10k / 100k workspaces (10 pinned) | 0.95 ms / 7.71 ms | 0.30 ms / 2.43 ms | 3.16× / 3.17× | [Benchmark](benchmarks/results.md#single-pass-sidebar-pinned-groups-and-server-id-extraction) | [#12756](https://github.com/getpaseo/paseo/pull/12756) |
| Collect sidebar pin server IDs (`collectSidebarPinServerIds`) · 10k (4 hosts) / 100k (8 hosts) | 0.67 ms / 5.53 ms | 0.08 ms / 0.83 ms | 8.06× / 6.65× | [Benchmark](benchmarks/results.md#single-pass-sidebar-pinned-groups-and-server-id-extraction) | [#12756](https://github.com/getpaseo/paseo/pull/12756) |
| Build sidebar status groups (`buildStatusGroups`) · 10k mixed / 10k all-null tiebreakers | 23.07 ms / 31.85 ms | 11.71 ms / 15.54 ms | 1.97× / 2.05× | [Benchmark](benchmarks/results.md#typed-array-indexed-sidebar-status-group-sorting) | — |
| Aggregate multi-host agents (`aggregateAgents`) · 10k (100 ticks) / 100k (50 ticks) steady updates | 2,866.73 ms / 31,435.01 ms | 40.85 ms / 127.79 ms | 70.18× / 246.00× | [Benchmark](benchmarks/results.md#incremental-multi-host-aggregated-agents) | — |
| Reconcile sidebar multi-select (`reconcileWorkspaceSelection`) · 100k keys (50 updates, active retained / partial removal) | 2,520.42 ms / 2,720.52 ms | 0.06 ms / 0.68 ms | 44,296.30× / 4,025.05× | [Benchmark](benchmarks/results.md#zero-copy-sidebar-multi-select-reconciliation) | [#12741](https://github.com/getpaseo/paseo/pull/12741) |
| Reconcile sidebar multi-select (`reconcileWorkspaceSelection`) · 1M keys (5 updates, active retained) | 4,967.78 ms | 0.02 ms | 256,719.76× | [Benchmark](benchmarks/results.md#zero-copy-sidebar-multi-select-reconciliation) | [#12741](https://github.com/getpaseo/paseo/pull/12741) |
| Snapshot git command runtime metrics · 1M / 5M ops (snapshot phase; 1B reservoir ops in 25.65 s, 0.00 MiB heap delta) | 655.3 ms / 3,696.0 ms | 0.954 ms / 4.440 ms | 686.8× / 832.5× | [Benchmark](benchmarks/results.md#bounded-server-git-command-runtime-metrics) | [#12723](https://github.com/getpaseo/paseo/pull/12723) |
| Select top-12 git metrics counts (`topCounts`) · 100k / 250k keys | 150.94 ms / 547.18 ms | 13.44 ms / 9.30 ms | 11.2× / 58.9× | [Benchmark](benchmarks/results.md#bounded-server-git-command-runtime-metrics) | [#12723](https://github.com/getpaseo/paseo/pull/12723) |
| Select server git branch suggestions · 100k default (`query='feat'`) / 100k exact (no query), `limit=50` | 562.52 ms / 97.96 ms | 7.22 ms / 0.97 ms | 77.92× / 101.09× | [Benchmark](benchmarks/results.md#bounded-top-k-server-git-branch-suggestions) | [#12730](https://github.com/getpaseo/paseo/pull/12730) |
| Compare client `DiffStream` `sameFile()` · tokenized 20×40h unchanged clone / changed at start (1k refreshes) | 1,806.32 ms / 1,620.97 ms | 186.84 ms / 0.16 ms | 9.67× / 10,271.76× | [Benchmark](benchmarks/results.md#zero-allocation-client-diffstream-samefile) | [#12736](https://github.com/getpaseo/paseo/pull/12736) |
| Reduce client sync stale / meta-only deltas (`createCollectionReducer`) · 100k items (100 deltas) | 1,354.46 ms / 7,025.61 ms | 13.2 µs / 70.8 µs | 102,471.22× / 99,299.07× | [Benchmark](benchmarks/results.md#incremental-client-sync-collection-reducer) | [#12734](https://github.com/getpaseo/paseo/pull/12734) |
| Reduce client sync live single-item deltas (`createCollectionReducer`) · 10k (1k deltas) / 100k (100 deltas) | 4,652.96 ms / 7,074.50 ms | 443.14 ms / 653.14 ms | 10.50× / 10.83× | [Benchmark](benchmarks/results.md#incremental-client-sync-collection-reducer) | [#12734](https://github.com/getpaseo/paseo/pull/12734) |
| Resolve file panels (`resolveFilePanel`) · 128 / 10k candidates × 10k lookups | 89.64 ms / 7,631.96 ms | 8.23 ms / 10.17 ms | 10.9× / 750.5× | [Benchmark](benchmarks/results.md#indexed-file-panel-resolution) | [#12746](https://github.com/getpaseo/paseo/pull/12746) |
| Merge agent history pages (`mergeAgentHistoryPages`) · 10k interleaved (20 pages) / 50k interleaved (50% renamed) | 3.23 ms / 25.67 ms | 1.96 ms / 9.20 ms | 1.64× / 2.79× | [Benchmark](benchmarks/results.md#k-way-agent-history-page-merge) | — |
| Group Command Center workspace agents (`groupWorkspaceAgents`) · 100k (mostly 1-agent) / 1M (50% filtered) | 241.54 ms / 3,742.66 ms | 76.00 ms / 934.87 ms | 3.18× / 4.00× | [Benchmark](benchmarks/results.md#filter-before-sort-command-center-workspace-agent-grouping) | — |
| Group sidebar agents (`groupAgents`) · 10k (+`getRemoteUrl`) / 100k recent-heavy (`cap=5`) | 15.49 ms / 72.61 ms | 3.08 ms / 15.48 ms | 5.04× / 4.69× | [Benchmark](benchmarks/results.md#single-pass-agent-grouping-and-bounded-top-5-merge) | — |
| Build workspace structure projects (`buildWorkspaceStructureProjects`) · 50k / 100k (`lastPrompt` ties) | 78.51 ms / 153.68 ms | 52.72 ms / 100.82 ms | 1.49× / 1.52× | [Benchmark](benchmarks/results.md#hoisted-workspace-structure-project-building) | — |
| Select top importable provider sessions (`selectTopImportableSessions`) · 100k / 1M unfiltered (`limit=20`) | 103.23 ms / 1,580.34 ms | 1.56 ms / 18.07 ms | 66.10× / 87.44× | [Benchmark](benchmarks/results.md#bounded-top-k-server-importable-session-selection) | [#12731](https://github.com/getpaseo/paseo/pull/12731) |
| Merge `AgentManager` importable sessions (`mergeTopImportableProviderSessions`) · 100k / 1M unsorted (`limit=20`) | 170.14 ms / 4,203.48 ms | 0.93 ms / 28.36 ms | 183.13× / 148.24× | [Benchmark](benchmarks/results.md#bounded-top-k-agentmanager-importable-sessions-merge) | [#12729](https://github.com/getpaseo/paseo/pull/12729) |
| Select recent Claude session candidates (`selectRecentClaudeSessionCandidates`) · 100k / 1M random (`limit=20`) | 100.27 ms / 3,827.70 ms | 0.64 ms / 16.66 ms | 156.66× / 229.82× | [Benchmark](benchmarks/results.md#bounded-top-k-claude-session-candidate-selection) | [#12727](https://github.com/getpaseo/paseo/pull/12727) |
| Build & sort project list (`buildProjects` / `sortProjects`) · 10k tied sort / 10k shared-host build | 13.76 ms / 28.84 ms | 10.17 ms / 22.03 ms | 1.35× / 1.31× | [Benchmark](benchmarks/results.md#cached-collation-project-list-and-host-sorting) | — |
| Build sidebar workspace placements (`buildSidebarWorkspacePlacementModel`) · 10k projects / 100k ws (8 hosts) cold / 1-project update | 187.06 ms / 354.90 ms | 65.28 ms / 1.53 ms | 2.87× / 232.37× | [Benchmark](benchmarks/results.md#incremental-sidebar-workspace-placement-selector) | [#12750](https://github.com/getpaseo/paseo/pull/12750) |
| Collect working directory suggestions (`collectAgentWorkingDirectorySuggestions`) · 500k (5k dirs) / 1M (1k dirs) | 247.70 ms / 331.88 ms | 41.40 ms / 54.90 ms | 5.98× / 6.05× | [Benchmark](benchmarks/results.md#dedup-first-working-directory-suggestions) | [#12758](https://github.com/getpaseo/paseo/pull/12758) |
| Build protocol tool detail sections (`buildPaseoToolDetailSections`) · 100k / 1M payloads | 772.79 ms / 7,037.97 ms | 316.37 ms / 1,728.65 ms | 2.44× / 4.07× | [Benchmark](benchmarks/results.md#cached-protocol-tool-call-detail-sections) | [#12740](https://github.com/getpaseo/paseo/pull/12740) |
| Replay Claude subagent trees (`observeReplaySubagents`) · 1k deep chains / 10k mixed tree | 13,041.51 ms / 18,232.40 ms | 11.06 ms / 117.93 ms | 1,178.80× / 154.61× | [Benchmark](benchmarks/results.md#indexed-claude-subagent-replay-worklist) | [#12724](https://github.com/getpaseo/paseo/pull/12724) |
| Rank Pi session files (`selectTopRankedSessionFiles`) · 100k / 1M random (`limit=20`) | 83.68 ms / 1,640.61 ms | 0.79 ms / 7.59 ms | 105.70× / 216.27× | [Benchmark](benchmarks/results.md#bounded-top-k-pi-session-ranking) | — |
| Select OpenCode importable sessions (`selectTopOpenCodeSessions`) · 500k / 1M random (`limit=20`) | 904.41 ms / 2,235.70 ms | 5.34 ms / 10.79 ms | 169.43× / 207.26× | [Benchmark](benchmarks/results.md#bounded-top-k-opencode-session-selection) | [#12728](https://github.com/getpaseo/paseo/pull/12728) |
| Rank OMP session files (`selectTopRankedOmpSessionFiles`) · 500k / 1M random (`limit=20`) | 649.14 ms / 1,710.38 ms | 3.69 ms / 7.07 ms | 175.72× / 241.75× | [Benchmark](benchmarks/results.md#bounded-top-k-omp-session-ranking) | [#12726](https://github.com/getpaseo/paseo/pull/12726) |
| Partition diff git worktree inputs (`partitionWorktreeInputs`) · 100k / 250k already-sorted paths | 599.12 ms / 2,016.70 ms | 86.64 ms / 355.53 ms | 6.91× / 5.67× | [Benchmark](benchmarks/results.md#server-git-diff-comparison-sorting-and-worktree-partitioning) | — |
| Group web replica cache row sizes (`groupAndSortRowSizes`) · 100k rows (32 hosts / 1k hosts) | 1,031.87 ms / 427.09 ms | 380.49 ms / 139.29 ms | 2.71× / 3.07× | [Benchmark](benchmarks/results.md#web-replica-cache-row-store-grouping-and-collation) | [#12761](https://github.com/getpaseo/paseo/pull/12761) |
| Rank Command Center contributions (`buildContributionSections`) · 50k 3-token / 100k 3-token | 359.45 ms / 653.79 ms | 76.71 ms / 216.62 ms | 4.69× / 3.02× | [Benchmark](benchmarks/results.md#pre-tokenized-command-center-contribution-search) | — |
| Reconcile optimistic mutations (`EntityMutationQueue`) · 1M pending checks (1k×3 / 10k×2) | 726.85 ms / 2,080.14 ms | 166.12 ms / 345.65 ms | 4.38× / 6.02× | [Benchmark](benchmarks/results.md#zero-allocation-entity-mutation-queue-publish-and-reconcile) | [#12759](https://github.com/getpaseo/paseo/pull/12759) |
| Search model browser panes (`rankSearchMatches` / `projectModelPicker`) · 10k / 100k incremental typing | 2,753.79 ms / 10,592.01 ms | 88.52 ms / 1,023.24 ms | 31.11× / 10.35× | [Benchmark](benchmarks/results.md#weakmap-cached-model-browser-panes-search) | [#12752](https://github.com/getpaseo/paseo/pull/12752) |
| Sort usage-source target reports (`compareTargetReports`) · 10k tied cold / warm `WeakMap` | 583.67 ms / 631.99 ms | 110.24 ms / 8.99 ms | 5.29× / 70.27× | [Benchmark](benchmarks/results.md#memoized-server-usage-sources-report-sorting) | [#12763](https://github.com/getpaseo/paseo/pull/12763) |
| Sort usage-source target reports (`compareTargetReports`) · 25k / 100k mixed-rank cold `WeakMap` | 2,876.93 ms / 7,516.37 ms | 347.83 ms / 1,479.15 ms | 8.27× / 5.08× | [Benchmark](benchmarks/results.md#memoized-server-usage-sources-report-sorting) | [#12763](https://github.com/getpaseo/paseo/pull/12763) |
| Page `SortablePager` rows · 1M UUID tied `ordered` / 1M string `take` (`limit=50`) | 133.42 ms / 97.17 ms | 85.62 ms / 70.37 ms | 1.56× / 1.38× | [Benchmark](benchmarks/results.md#server-sortablepager-collation-and-batch-scanning) | [#12765](https://github.com/getpaseo/paseo/pull/12765) |
| Compute task execution order (`computeExecutionOrder`) · 5k DAG / 20k chain with cycle | 1,744.77 ms / 34,852.81 ms | 12.96 ms / 42.64 ms | 134.61× / 817.43× | [Benchmark](benchmarks/results.md#kahn-min-heap-server-task-execution-ordering) | [#12762](https://github.com/getpaseo/paseo/pull/12762) |
| Resolve & list file-explorer directory (`resolveDirectoryOrder` 2k / `listDirectoryEntries` 5k real files) | 22.17 ms / 96.40 ms | 0.33 ms / 77.92 ms | 67.16× / 1.24× | [Benchmark](benchmarks/results.md#server-file-explorer-service-sorting-and-lstat-listing) | — |
| Look up diff `HighlightSources` (`findIndex`) · 1M files, 10k sequential / 100k random steady-state | 27.74 ms / 1,108.35 ms | 9.34 ms / 73.53 ms | 2.97× / 15.07× | [Benchmark](benchmarks/results.md#three-tier-server-diff-highlightsources-lookup) | [#12764](https://github.com/getpaseo/paseo/pull/12764) |
| Sort server directory suggestions (`sortRawChildEntries`) · 50k / 500k simple-ASCII (mixed/tied 0.69×–1.02×) | 94.15 ms / 2,125.64 ms | 82.90 ms / 1,741.86 ms | 1.14× / 1.22× | [Benchmark](benchmarks/results.md#server-directory-suggestions-collation-and-basename-caching) | — |
| Build file-panel settings rows (`buildFilePanelSettingsRows`) · 1k/5k keys / 2k/10k keys | 1,895.06 ms / 8,994.04 ms | 12.92 ms / 26.84 ms | 146.73× / 335.11× | [Benchmark](benchmarks/results.md#indexed-app-file-panel-settings-row-construction) | [#12766](https://github.com/getpaseo/paseo/pull/12766) |
| Index app file-explorer tree (`indexExplorerTree`) · 50k / 250k unsorted mixed dirs/files | 48.43 ms / 377.63 ms | 19.14 ms / 105.21 ms | 2.53× / 3.59× | [Benchmark](benchmarks/results.md#msd-radix-sort-and-cached-collation-in-app-file-explorer-tree) | — |
| Reconcile & write provider snapshot cache (`reconcileCache` 10k / `writeRecord` ×40 at 5k) | 447.73 ms / 194.55 ms | 48.31 ms / 145.89 ms | 9.27× / 1.33× | [Benchmark](benchmarks/results.md#indexed-app-provider-snapshot-cache-reconciliation-and-writes) | — |
| Encode protocol binary diff frames · 10k mixed UTF-8 lines / 20k budget-split chunks (4-chunk unsplit 0.99×) | 20.89 ms / 45.35 ms | 7.59 ms / 11.52 ms | 2.75× / 3.94× | [Benchmark](benchmarks/results.md#protocol-binary-diff-frame-encoding) | — |
| Sync viewed agent timelines (`createViewedTimelineSync`) · 500 opened / 100 visible · 1,000 opened / 20 visible | 17,476.87 ms / 11,085.05 ms | 38.28 ms / 162.52 ms | 456.58× / 68.21× | [Benchmark](benchmarks/results.md#shadow-sets-and-invalidated-on-write-caches-in-viewed-timeline-sync) | — |
| Query server `AgentDirectory` (`queryAgents`) · 10k attention / 20k attention+cursor (`limit=50`) | 182.62 ms / 412.80 ms | 1.14 ms / 2.79 ms | 159.9× / 148.0× | [Benchmark](benchmarks/results.md#bounded-top-k-and-hoisted-filters-in-server-agentdirectory) | — |
| Query server `WorkspaceDirectory` · 20k sorted (`project_id+name`) cursor / 20k query+cwd cursor (`limit=50`) | 1,425.56 ms / 52.53 ms | 107.91 ms / 18.14 ms | 13.21× / 2.90× | [Benchmark](benchmarks/results.md#bounded-top-k-and-hoisted-filters-in-server-workspacedirectory) | — |
| Stream JSONL lines (`ProviderLineReader` 50k / `createBoundedNdJsonStream` 50k burst) | 109.10 ms / 213.32 ms | 32.30 ms / 98.93 ms | 3.38× / 2.16× | [Benchmark](benchmarks/results.md#zero-copy-fast-path-and-head-cursor-queue-in-providerlinereader) | — |
| Merge archived workspaces across hosts (`mergeHostArchives`) · 8×2k unsorted / tied (`limit=30`) | 18.15 ms / 28.13 ms | 1.90 ms / 2.50 ms | 9.58× / 11.27× | [Benchmark](benchmarks/results.md#bounded-top-k-merge-in-app-archived-workspace-hosts) | — |
| Install plugin catalog (`PluginRegistry.installCatalog`) · reconnect P=1k / partial churn P=2k | 29.667 ms / 102.553 ms | 1.133 ms / 18.292 ms | 26.19× / 5.61× | [Benchmark](benchmarks/results.md#indexed-installcatalog-and-cached-sort-keys-in-app-pluginregistry) | — |
| List archived workspaces (`listArchivedWorkspaces`) · 10k / 20k `!query` (`limit=50`) (20k rare agent query 0.9×) | 26.05 ms / 59.61 ms | 3.95 ms / 10.19 ms | 6.6× / 5.9× | [Benchmark](benchmarks/results.md#bounded-top-k-and-hoisted-scorers-in-server-workspace-archive-list) | — |
| Select compat MCP lists (`discovery-projections`) · 20k agents default+cwd / 5k workspaces query+cwd (`limit=50`) | 257.89 ms / 31.58 ms | 23.83 ms / 4.28 ms | 10.8× / 7.4× | [Benchmark](benchmarks/results.md#bounded-top-k-and-hoisted-filters-in-server-discovery-projections) | — |
| Reap terminal worker process trees (`terminal-worker-reaper`) · 10k procs × 100 roots candidates / 50 roots descendants (1-root cold 0.5×–0.6×) | 263.05 ms / 144.64 ms | 5.20 ms / 3.82 ms | 50.6× / 37.8× | [Benchmark](benchmarks/results.md#weakmap-process-index-and-head-cursor-bfs-in-terminal-worker-reaper) | — |
| Drain `ForegroundTurnStream` event bursts (Node/V8) · 25k / 50k burst drain | 318.38 ms / 1,196.74 ms | 8.99 ms / 23.56 ms | 35.4× / 50.8× | [Benchmark](benchmarks/results.md#head-cursor-event-queue-in-server-foregroundturnstream) | — |
| Build plugin Command Center contributions (`buildPluginCommandCenterContributions`) · 20×1k warm / cold `WeakMap` | 130.67 ms / 119.25 ms | 12.97 ms / 12.85 ms | 10.07× / 9.28× | [Benchmark](benchmarks/results.md#weakmap-action-index-in-app-plugin-command-center-contributions) | — |
| Drain server file-observer classification queue (Node/V8) · 16k burst / 16k + `discardIgnored@500` (4k–8k 0.3×–0.9×) | 577.61 ms / 407.76 ms | 55.65 ms / 48.73 ms | 10.4× / 8.4× | [Benchmark](benchmarks/results.md#head-cursor-classification-queue-in-server-file-observers) | — |
| Open & refresh plugin session attachments (`session-attachments`) · `open` 100p×30t / 100p×50t (100p×50t handoff 0.8×) | 50.18 ms / 164.36 ms | 1.19 ms / 6.51 ms | 42.0× / 25.2× | [Benchmark](benchmarks/results.md#indexed-tool-ownership-in-server-plugin-session-attachments) | — |
| Flush server `TunnelSession` outbound chunk queue (Node/V8) · 30k single window / 30k incremental+split (5k–10k 0.8×–1.0×) | 434.06 ms / 722.14 ms | 70.09 ms / 140.27 ms | 6.2× / 5.1× | [Benchmark](benchmarks/results.md#head-cursor-outbound-queue-in-server-tunnelsession) | — |
| Schedule `GitProcessScheduler` priority lanes (Node/V8) · 20k / 30k 85% bg (10k–30k balanced 0.8×) | 381.65 ms / 714.39 ms | 165.62 ms / 195.30 ms | 2.3× / 3.7× | [Benchmark](benchmarks/results.md#head-cursor-priority-lanes-in-server-gitprocessscheduler) | — |
| Select recent project combos (`selectRecentProjectCombos`) · 10k heavy ties (`limit=3`) / 2k no MRU (`limit=3`) | 50.64 ms / 5.71 ms | 11.38 ms / 1.60 ms | 4.45× / 3.56× | [Benchmark](benchmarks/results.md#bounded-top-k-and-lazy-workspace-indexing-in-app-recent-project-combos) | — |
| Drain native terminal output (`createNativeTerminalOutputDrain`) · 8 MB / 16 MB streaming backlog | 42.57 ms / 160.86 ms | 3.43 ms / 17.76 ms | 12.4× / 9.1× | [Benchmark](benchmarks/results.md#chunked-write-buffers-and-head-cursors-in-app-native-terminal-output-drain) | — |
| Queue & promote workspace git refreshes (`PriorityConcurrencyLimit`, Node/V8) · 20k clear / 10k clear (2k–5k drain 0.7×–0.9×) | 434.07 ms / 154.36 ms | 112.75 ms / 51.59 ms | 3.8× / 3.0× | [Benchmark](benchmarks/results.md#intrusive-doubly-linked-priority-lanes-in-server-workspacegitservice) | — |
| Merge workspace label catalogs (`mergeWorkspaceLabelCatalogs`) · 8 hosts × 500 / 1,000 labels | 281.125 ms / 581.321 ms | 7.765 ms / 17.490 ms | 36.21× / 33.24× | [Benchmark](benchmarks/results.md#cached-collators-and-set-dedup-in-app-mergeworkspacelabelcatalogs) | — |
| Stream `ProviderUpdateOperation` output (Node/V8) · 50k 4B / 10k 16B chunks (5k 16B 0.7×) | 105.21 ms / 2.07 ms | 5.01 ms / 0.57 ms | 21.0× / 3.6× | [Benchmark](benchmarks/results.md#head-cursor-output-queue-in-server-providerupdateoperation) | — |
| Arrange usage reports & resolve pins (`usage/preferences`) · 5k default pins / 5k 10% `cardOrder` | 4.039 ms / 9.230 ms | 0.788 ms / 6.026 ms | 5.12× / 1.53× | [Benchmark](benchmarks/results.md#cached-collator-and-nested-map-pins-in-app-usage-preferences) | — |
| Search server chat transcripts (`chat-search`) · `normalizeSearchText` 9k entity / 2k ASCII hits | 48.34 ms / 48.54 ms | 25.80 ms / 27.25 ms | 1.87× / 1.78× | [Benchmark](benchmarks/results.md#single-pass-entity-decode-and-ascii-fast-path-in-server-chat-search) | — |
| Compute next cron run (`computeNextRunAt`, Node/V8) · 10k IANA timezones / 10k UTC dense | 5,686.62 ms / 181.58 ms | 77.49 ms / 3.39 ms | 73.4× / 53.5× | [Benchmark](benchmarks/results.md#cached-timezone-formatters-and-bitmask-matching-in-server-schedulecron) | — |
| Record archived sidebar row heights (`recordRowHeight`) · 2k rows / 2k off-screen key | 25.3161 ms / 25.7364 ms | 0.3338 ms / 0.3320 ms | 75.85× / 77.53× | [Benchmark](benchmarks/results.md#single-pass-set-filtered-map-in-app-sidebar-archived-group) | — |
| Project workspace script statuses (`buildWorkspaceScriptPayloads`) · 1k / 2k scripts | 70.29 ms / 154.10 ms | 4.20 ms / 9.86 ms | 16.7× / 15.6× | [Benchmark](benchmarks/results.md#cached-collator-and-reduced-allocations-in-server-script-status-projection) | — |
| Apply provider update progress (`applyProviderUpdateProgress`) · 20k 32B / 10k 32B burst | 2.20 ms / 1.00 ms | 0.03 ms / 0.03 ms | 81.1× / 33.0× | [Benchmark](benchmarks/results.md#backward-suffix-scan-in-app-applyproviderupdateprogress) | — |
| Digest message receipts (`MessageReceipts` canonical JSON) · 10k already-sorted / 5k unsorted | 170.14 ms / 90.87 ms | 101.13 ms / 54.52 ms | 1.68× / 1.67× | [Benchmark](benchmarks/results.md#direct-canonical-json-serialization-in-server-message-receipts) | — |
| List tunnel exposures & providers (`TunnelManager`) · 5k unique exposures / 5k providers (cold sort 0.9×) | 7.06 ms / 10.21 ms | 1.44 ms / 3.56 ms | 4.9× / 2.9× | [Benchmark](benchmarks/results.md#cached-collator-and-sorted-listing-caches-in-server-tunnelmanager) | — |

## Upstream PR status

GitHub status as of 2026-12-10. The table includes upstream performance PRs
and any other PRs linked from the benchmark rows.

| PR | Change | Status |
| --- | --- | --- |
| [#12766](https://github.com/getpaseo/paseo/pull/12766) | perf(app): O(C*E) candidate indexing and sorted index merge in buildFilePanelSettingsRows | Draft |
| [#12765](https://github.com/getpaseo/paseo/pull/12765) | perf(server): cached collator, simple-ASCII fast path, and direct batch scanner in SortablePager | Open |
| [#12764](https://github.com/getpaseo/paseo/pull/12764) | perf(server): 3-tier sequential/collator/lazy-Map lookup in diff HighlightSources | Open |
| [#12763](https://github.com/getpaseo/paseo/pull/12763) | perf(server): memoize canonicalJson and cache collator in usage-sources compareTargetReports | Open |
| [#12762](https://github.com/getpaseo/paseo/pull/12762) | perf(server): O((V+E) log V) Kahn min-heap execution order and cached collator in task-graph | Open |
| [#12761](https://github.com/getpaseo/paseo/pull/12761) | perf(app): group-before-sort and cached collation in web replica cache row-store | Draft |
| [#12760](https://github.com/getpaseo/paseo/pull/12760) | perf(app): fast-path monotonic timeline history page merges | Draft |
| [#12759](https://github.com/getpaseo/paseo/pull/12759) | perf(app): ordered slot array and zero-allocation reconcile in EntityMutationQueue | Draft |
| [#12758](https://github.com/getpaseo/paseo/pull/12758) | perf(app): dedup-first worktree guard and cached collation in cwd suggestions | Draft |
| [#12757](https://github.com/getpaseo/paseo/pull/12757) | perf(app): single-pass cached model ranking and Set lookup in provider settings | Draft |
| [#12756](https://github.com/getpaseo/paseo/pull/12756) | perf(app): single-pass sidebar pinned groups and ISO-UTC sort fast-path | Draft |
| [#12755](https://github.com/getpaseo/paseo/pull/12755) | perf(app): linear mergeRanges and sticky-regex single-pass HTML normalization | Draft |
| [#12754](https://github.com/getpaseo/paseo/pull/12754) | perf(app): zero-allocation sidebar workspace label filtering | Draft |
| [#12753](https://github.com/getpaseo/paseo/pull/12753) | perf(app): pre-tokenize provider catalog queries and reuse Intl.Collator | Draft |
| [#12752](https://github.com/getpaseo/paseo/pull/12752) | perf(app): cached single-pass model browser, profile, and panes search with Intl.Collator | Draft |
| [#12751](https://github.com/getpaseo/paseo/pull/12751) | perf(app): index keybinding dispatch, conflicts, and display keys | Draft |
| [#12750](https://github.com/getpaseo/paseo/pull/12750) | perf(app): precompute host prefixes and incremental WeakMap selector for sidebar placements | Draft |
| [#12749](https://github.com/getpaseo/paseo/pull/12749) | perf(app): eliminate quadratic prefix scans and reuse head arrays in streaming markdown splitter | Draft |
| [#12748](https://github.com/getpaseo/paseo/pull/12748) | perf(app): resolve chat-find DOM ranges in linear O(M + P) pass | Draft |
| [#12747](https://github.com/getpaseo/paseo/pull/12747) | perf(app): eliminate quadratic scans and merges in terminal local link parser | Draft |
| [#12746](https://github.com/getpaseo/paseo/pull/12746) | perf(app): index file panel candidates in WeakMap for O(1) resolution | Draft |
| [#12745](https://github.com/getpaseo/paseo/pull/12745) | perf(app): apply markdown source edits in linear time with monotonic math cursor | Draft |
| [#12744](https://github.com/getpaseo/paseo/pull/12744) | perf(app): cache diff document palette, typography, and review geometry keys | Draft |
| [#12743](https://github.com/getpaseo/paseo/pull/12743) | perf(app): partition empty slash-command queries in O(N) and scan backward without slicing | Draft |
| [#12742](https://github.com/getpaseo/paseo/pull/12742) | perf(app): cache draft store persistence validation, serialization, and attachment GC | Draft |
| [#12741](https://github.com/getpaseo/paseo/pull/12741) | perf(app): avoid Set copy and skip inactive work in sidebar selection reconcile | Draft |
| [#12740](https://github.com/getpaseo/paseo/pull/12740) | perf(protocol): WeakMap order/key caches and collator in tool detail sections | Open |
| [#12739](https://github.com/getpaseo/paseo/pull/12739) | perf(protocol): use bounded top-K selection and prefix checks for related plugins | Open |
| [#12738](https://github.com/getpaseo/paseo/pull/12738) | perf(client): swap metric buckets in O(1) and use bounded top-K selection | Open |
| [#12737](https://github.com/getpaseo/paseo/pull/12737) | perf(client): index legacy subscription dispatch by message target and event | Open |
| [#12736](https://github.com/getpaseo/paseo/pull/12736) | perf(client): zero-allocation structural equality for DiffStream sameFile | Open |
| [#12735](https://github.com/getpaseo/paseo/pull/12735) | perf(client): incrementally maintain legacy workspace projections without full rebuilds | Open |
| [#12734](https://github.com/getpaseo/paseo/pull/12734) | perf(client): copy-on-write version table and incremental sorted updates in createCollectionReducer | Open |
| [#12733](https://github.com/getpaseo/paseo/pull/12733) | perf(server): eliminate redundant sorts in timeline projection and selection | Open |
| [#12732](https://github.com/getpaseo/paseo/pull/12732) | perf(server): maintain sequence-ordered lists in versioned collection sync | Open |
| [#12731](https://github.com/getpaseo/paseo/pull/12731) | perf(server): bounded top-K min-heap in listImportableProviderSessions | Open |
| [#12730](https://github.com/getpaseo/paseo/pull/12730) | perf(server): bounded top-K heap and cached collator in git branch suggestions | Open |
| [#12729](https://github.com/getpaseo/paseo/pull/12729) | perf(server): bounded top-K merge in AgentManager.listImportableSessions | Open |
| [#12728](https://github.com/getpaseo/paseo/pull/12728) | perf(server): bounded top-K min-heap for OpenCode importable session selection | Open |
| [#12727](https://github.com/getpaseo/paseo/pull/12727) | perf(server): bounded top-K min-heap for Claude session candidate selection | Open |
| [#12726](https://github.com/getpaseo/paseo/pull/12726) | perf(server): bounded top-K min-heap for OMP session ranking | Open |
| [#12725](https://github.com/getpaseo/paseo/pull/12725) | perf(server): deduplicate checkout status updates via structural equality | Open |
| [#12724](https://github.com/getpaseo/paseo/pull/12724) | perf(server): indexed worklist resolution for Claude subagent replay | Open |
| [#12723](https://github.com/getpaseo/paseo/pull/12723) | perf(server): bounded reservoir and top-K min-heap in git command runtime metrics | Open |
| [#12722](https://github.com/getpaseo/paseo/pull/12722) | perf(server): bound websocket runtime metrics reservoirs and top-K selection | Open |
| [#12721](https://github.com/getpaseo/paseo/pull/12721) | perf(server): index plugin hook subscribers and worktree managers | Open |
| [#12596](https://github.com/getpaseo/paseo/pull/12596) | Cache provider subagent membership per parent | Open |
| [#12594](https://github.com/getpaseo/paseo/pull/12594) | Bound reads of running provider subagent activity | Open |
| [#12592](https://github.com/getpaseo/paseo/pull/12592) | Reuse workspace ID sets in agent directory reads | Open |
| [#12591](https://github.com/getpaseo/paseo/pull/12591) | Scope host badge subscriptions to visible rows | Open |
| [#12589](https://github.com/getpaseo/paseo/pull/12589) | Index project metadata during summary assembly | Open |
| [#12588](https://github.com/getpaseo/paseo/pull/12588) | Bound workspace switcher backfill ranking | Open |
| [#12584](https://github.com/getpaseo/paseo/pull/12584) | Precompute workspace observation priorities before sorting | Open |
| [#12573](https://github.com/getpaseo/paseo/pull/12573) | Skip unchanged workspace panel path updates | Open |
| [#12568](https://github.com/getpaseo/paseo/pull/12568) | perf(panels): defer browser panel-state serialization | Open |
| [#12562](https://github.com/getpaseo/paseo/pull/12562) | perf(explorer): detect hidden path components without splitting | Open |
| [#12559](https://github.com/getpaseo/paseo/pull/12559) | perf(search): share sorted children between concurrent queries | Open |
| [#12558](https://github.com/getpaseo/paseo/pull/12558) | perf(search): skip traversal iterators for file results | Open |
| [#12557](https://github.com/getpaseo/paseo/pull/12557) | perf(search): bound the directory listing cache by child count | Open |
| [#12554](https://github.com/getpaseo/paseo/pull/12554) | perf(search): score directory suggestions once | Open |
| [#12548](https://github.com/getpaseo/paseo/pull/12548) | Batch expanded directory updates during Files Refresh | Open |
| [#12547](https://github.com/getpaseo/paseo/pull/12547) | Retain Explorer refresh listings by key | Open |
| [#12546](https://github.com/getpaseo/paseo/pull/12546) | Reuse cached ancestors when revealing a file in Explorer | Open |
| [#12545](https://github.com/getpaseo/paseo/pull/12545) | Skip unnecessary directory scans during Explorer restore | Open |
| [#12544](https://github.com/getpaseo/paseo/pull/12544) | Bound ranking work for directory browse suggestions | Open |
| [#12543](https://github.com/getpaseo/paseo/pull/12543) | Probe inline directory links without listing every file | Open |
| [#12542](https://github.com/getpaseo/paseo/pull/12542) | Stream and cooperatively sort file Explorer directory listings | Open |
| [#12541](https://github.com/getpaseo/paseo/pull/12541) | Reduce file Explorer rebuild and reveal work | Open |
| [#12539](https://github.com/getpaseo/paseo/pull/12539) | Select the latest workspace status timestamp in one pass | Open |
| [#12538](https://github.com/getpaseo/paseo/pull/12538) | Avoid flattening workspace layouts during tab lookups | Open |
| [#12537](https://github.com/getpaseo/paseo/pull/12537) | Reuse subagent ancestry when calculating workspace status | Open |
| [#12535](https://github.com/getpaseo/paseo/pull/12535) | Skip cloning the workspace map for content-equal updates | Open |
| [#12534](https://github.com/getpaseo/paseo/pull/12534) | Read recent directory cursors without scanning the collection | Open |
| [#12533](https://github.com/getpaseo/paseo/pull/12533) | Scope project reads during workspace updates | Open |
| [#12530](https://github.com/getpaseo/paseo/pull/12530) | perf(app): reuse unchanged workspace label replicas | Open |
| [#12529](https://github.com/getpaseo/paseo/pull/12529) | perf(server): index label lookups and skip redundant assignment staging | Open |
| [#12528](https://github.com/getpaseo/paseo/pull/12528) | perf(server): skip workspace label snapshots for cursor catch-up | Open |
| [#12527](https://github.com/getpaseo/paseo/pull/12527) | perf(app): reuse workspace label rows during pending mutations | Open |
| [#12526](https://github.com/getpaseo/paseo/pull/12526) | perf(app): index sidebar label definitions by host catalog | Open |
| [#12524](https://github.com/getpaseo/paseo/pull/12524) | perf(app): keep service summaries off workspace hover | Open |
| [#12519](https://github.com/getpaseo/paseo/pull/12519) | perf(app): share measurements for externally dragged tabs | Open |
| [#12516](https://github.com/getpaseo/paseo/pull/12516) | perf(app): batch workspace tab presentation updates | Open |
| [#12515](https://github.com/getpaseo/paseo/pull/12515) | perf(app): batch workspace tab label measurements | Open |
| [#12512](https://github.com/getpaseo/paseo/pull/12512) | fix(app): preserve workspace layouts when browser storage fills | Open |
| [#12510](https://github.com/getpaseo/paseo/pull/12510) | perf(app): reuse normalized workspace split groups on restore | Open |
| [#12509](https://github.com/getpaseo/paseo/pull/12509) | perf(app): validate saved workspace layouts once during hydration | Open |
| [#12504](https://github.com/getpaseo/paseo/pull/12504) | perf(app): sort only active chats owned by the open workspace | Open |
| [#12501](https://github.com/getpaseo/paseo/pull/12501) | perf(app): skip legacy workspace matching when agent ownership is known | Open |
| [#12500](https://github.com/getpaseo/paseo/pull/12500) | perf(app): index managed subagents by parent address | Open |
| [#12498](https://github.com/getpaseo/paseo/pull/12498) | perf(app): measure web split groups when a divider drag starts | Open |
| [#12497](https://github.com/getpaseo/paseo/pull/12497) | perf(app): reuse tab layout while pointer tabs overflow | Open |
| [#12496](https://github.com/getpaseo/paseo/pull/12496) | perf(app): correct horizontal scrolling on scroll events during resize | Open |
| [#12495](https://github.com/getpaseo/paseo/pull/12495) | perf(app): mount desktop file actions only in file tab menus | Open |
| [#12489](https://github.com/getpaseo/paseo/pull/12489) | perf(app): scope tab departure validation to relevant panes | Open |
| [#12488](https://github.com/getpaseo/paseo/pull/12488) | perf(app): defer measurement for empty web composers | Open |
| [#12484](https://github.com/getpaseo/paseo/pull/12484) | perf(app): avoid scanning new-tab launcher rows for Enter | Open |
| [#12480](https://github.com/getpaseo/paseo/pull/12480) | perf(history): cancel superseded History searches | Open |
| [#12477](https://github.com/getpaseo/paseo/pull/12477) | perf(server): skip wide sparse requests in workspace indexes | Open |
| [#12469](https://github.com/getpaseo/paseo/pull/12469) | perf(app): index queries used by push routing | Open |
| [#12463](https://github.com/getpaseo/paseo/pull/12463) | perf(app): reuse project catalogs across picker mounts | Open |
| [#12462](https://github.com/getpaseo/paseo/pull/12462) | perf(app): reuse automatically ordered workspace project arrays | Open |
| [#12460](https://github.com/getpaseo/paseo/pull/12460) | perf(app): skip unrelated project renders on sidebar route changes | Open |
| [#12458](https://github.com/getpaseo/paseo/pull/12458) | perf(app): let CSS handle simple sidebar row feedback on web | Open |
| [#12456](https://github.com/getpaseo/paseo/pull/12456) | perf(server): avoid per-agent filter allocations | Open |
| [#12455](https://github.com/getpaseo/paseo/pull/12455) | perf(server): prepare History search matching once per request | Open |
| [#12454](https://github.com/getpaseo/paseo/pull/12454) | perf(app): reuse query tokens and compact search highlight spans | Open |
| [#12451](https://github.com/getpaseo/paseo/pull/12451) | fix(app): preserve search when reselecting History | Closed |
| [#12450](https://github.com/getpaseo/paseo/pull/12450) | perf(app): restore History immediately when clearing search | Closed |
| [#12449](https://github.com/getpaseo/paseo/pull/12449) | perf(search): bound fuzzy text scoring to the edit-distance band | Open |
| [#12130](https://github.com/getpaseo/paseo/pull/12130) | Avoid cloning and measuring closing web hover cards | Closed |
| [#12129](https://github.com/getpaseo/paseo/pull/12129) | Reuse existing chat row bounds during web layout | Open |
| [#12127](https://github.com/getpaseo/paseo/pull/12127) | Skip legacy decoding for generated workspace IDs | Open |
| [#10686](https://github.com/getpaseo/paseo/pull/10686) | Keep panel gestures stable while resizing a docked window | Closed |
| [#10669](https://github.com/getpaseo/paseo/pull/10669) | Stop sidebar host detection at the second distinct server | Open |
| [#10668](https://github.com/getpaseo/paseo/pull/10668) | Bound diff scrolling and text-range work to the visible content | Open |
| [#10664](https://github.com/getpaseo/paseo/pull/10664) | Defer stored agent snapshots until an archive page needs them | Open |
| [#10663](https://github.com/getpaseo/paseo/pull/10663) | Read each directory once when discovering project icons | Open |
| [#10662](https://github.com/getpaseo/paseo/pull/10662) | Resolve full agent UUIDs without paging through history | Closed |
| [#10606](https://github.com/getpaseo/paseo/pull/10606) | Reuse the collator for workspace and project names | Closed |
| [#10605](https://github.com/getpaseo/paseo/pull/10605) | Batch Unistyles web stylesheet writes | Closed |
| [#10497](https://github.com/getpaseo/paseo/pull/10497) | Defer the web terminal renderer until it is needed | Closed |
| [#10495](https://github.com/getpaseo/paseo/pull/10495) | Compute web diff syntax color bands in one pass | Open |
| [#10494](https://github.com/getpaseo/paseo/pull/10494) | Defer loading the web Mermaid runtime until a diagram mounts | Merged |
| [#10493](https://github.com/getpaseo/paseo/pull/10493) | Reuse history indexes across tool calls and assistant messages | Open |
| [#9500](https://github.com/getpaseo/paseo/pull/9500) | perf(cli): load the daemon client and hub schemas when they are first used | Closed |
