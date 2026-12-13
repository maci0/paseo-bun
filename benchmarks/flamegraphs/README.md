# Paseo Callgrind & V8 CPU-Profile Flamegraphs

Zero-dependency profiling pipeline for Paseo's hottest CPU/memory kernels, pairing **Valgrind Callgrind** (deterministic C++/V8/libc instruction counts `Ir`) with **Node v22 `--cpu-prof`** (exact JS/TS function + `file:line` sampling and GC pressure).

## Contents

- [`render-flamegraph.py`](./render-flamegraph.py) — Executable, zero-dependency Python 3.12 parser & renderer for `valgrind --tool=callgrind` (`callgrind.out.*`) and Node/V8 `.cpuprofile` JSON. Produces interactive standalone SVG flamegraphs (warm flame palette, hover tooltips, click-to-zoom, `Ctrl+F` regex search highlight) and prints Top-15 self/inclusive hotspots.
- [`profile-kernels.ts`](./profile-kernels.ts) — Steady-state profiling driver exercising 4 Wave 21 core Paseo hot paths (`diff-frames`, `line-reader`, `text-match`, `ws-metrics`) in `--mode cpuprof` (~0.6–1.5s native) or `--mode callgrind` (~15–30s under Valgrind).
- [`profile-waves25-36.ts`](./profile-waves25-36.ts) + [`baseline-markdown-math.ts`](./baseline-markdown-math.ts) + [`ts-resolve-hook.mjs`](./ts-resolve-hook.mjs) — Steady-state BEFORE/AFTER profiling driver for 4 headline Waves 25–36 hot paths (`codex-notifications`, `omp-rpc-events`, `markdown-math-scan`, `timeline-reconcile`) with verified identical checksums.
- **24 Interactive SVG Flamegraphs**:
  - **16 Wave 21 SVGs** (8 BEFORE + 8 AFTER `db9d8c5b7`):
    - `callgrind-{diff-frames,line-reader,text-match,ws-metrics}.svg` & `callgrind-*-after.svg`
    - `cpuprof-{diff-frames,line-reader,text-match,ws-metrics}.svg` & `cpuprof-*-after.svg`
  - **8 Waves 25–36 V8 CPU-Profile SVGs** (4 BEFORE + 4 AFTER):
    - `cpuprof-{codex-notifications,omp-rpc-events,markdown-math-scan,timeline-reconcile}-before.svg`
    - `cpuprof-{codex-notifications,omp-rpc-events,markdown-math-scan,timeline-reconcile}-after.svg`

---

## BEFORE vs AFTER Waves 25–36 Comparison (Node v22.23.5 `--cpu-prof`)

Headline server and app hot-path optimizations from Waves 25–36 (`paseo` branch `0.21.1-bun`, `paseo/` kept read-only; baselines mirror the exact pre-optimization implementations in `benchmarks/`):
1. **`codex-notifications`** (Wave 25, `paseo/packages/server/src/server/agent/providers/codex-app-server-agent.ts`): zero-Zod structural `parseCodexNotification` replacing `CodexNotificationSchema.parse`.
2. **`omp-rpc-events`** (Wave 33, `paseo/packages/server/src/server/agent/providers/omp/{rpc-types,event-mapper}.ts`): zero-Zod structural `parseOmpRuntimeEvent` + `mapOmpRuntimeEventToTimelineItem` replacing `OmpLatePromptRejectionSchema.safeParse`, `OmpRuntimeEventSchema.safeParse`, and 8 telemetry `Omp*EventSchema.safeParse` schemas.
3. **`markdown-math-scan`** (Waves 26 & 33, `paseo/packages/app/src/components/markdown/{math,block-scan}.ts`): cursor-based linear delimiter & block scanning eliminating quadratic rescanning on `<`/backtick/unclosed-bracket prose.
4. **`timeline-reconcile`** (Waves 26 & 35, `paseo/packages/app/src/timeline/session-stream-reducers.ts` + `paseo/packages/app/src/types/stream.ts`): indexed lane reconciliation and single-pass canonical stream replacement collapsing `O(N²)` `.findIndex` + `[...lane]` copies to `O(N)`.

### 1. Wall Time, V8 GC Pressure & Peak RSS (`profile-waves25-36.ts --mode cpuprof`, identical workloads & checksums)

| Kernel | Workload (`profile-waves25-36.ts`) | Wall Time BEFORE | Wall Time AFTER | Speedup | V8 GC Self Time BEFORE → AFTER | Peak RSS BEFORE → AFTER |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| **`codex-notifications`** | 2,500× 34 notifications (85,000 total, checksum `1,395,000`) | 5,398.45 ms | **37.41 ms** | **144.3×** | 799.1 ms (10.28%) → **220.3 ms** (-72.4%) | 238.7 → **198.4 MiB** (-40.3 MiB) |
| **`omp-rpc-events`** | 250× 1,000 frames (250,000 total, checksum `3,758,750`) | 12,203.00 ms | **71.57 ms** | **170.5×** | 2,573.7 ms (17.27%) → **206.3 ms** (-92.0%) | 512.6 → **207.6 MiB** (-305.0 MiB) |
| **`markdown-math-scan`** | 80× 4 markdown docs (adapt + scan + block spans, checksum `5,312,640`) | 3,539.76 ms | **344.03 ms** | **10.29×** | 390.2 ms (6.79%) → **272.9 ms** (-30.1%) | 216.5 → **213.7 MiB** (-2.8 MiB) |
| **`timeline-reconcile`** | 100× 600-item prompt-window + canonical merge (checksum `162,100`) | 2,989.81 ms | **373.57 ms** | **8.00×** | 390.6 ms (7.76%) → **351.6 ms** (-10.0%) | 218.4 → **218.4 MiB** (0.0 MiB) |

*(Note: Because `codex-notifications` and `omp-rpc-events` become 144×–170× faster, Node v22's fixed ~1.2s ESM/TypeScript-stripping startup accounts for ~60% of total process samples in the AFTER SVGs, while the steady-state kernel loop itself drops from `5,096 ms → ~37 ms` and `10,623 ms → ~72 ms`.)*

### 2. Targeted V8 Flamegraph Self-Cost Reductions

| Kernel | Targeted BEFORE Hotspot | Self Time BEFORE | Self Time AFTER | Reduction |
| --- | --- | ---: | ---: | ---: |
| **`codex-notifications`** | `zod/v4` `inst.parse` / `inst._zod.parse` (incl.) | 4,987.2 ms (64.13% incl.) | **0 ms (eliminated at runtime)** | **-100%** |
| **`omp-rpc-events`** | `zod/v4` `Definition` + `errors.js` `initializer` + `finalizeIssue` | 7,455.8 ms (50.01% self) | **0 ms (eliminated at runtime)** | **-100%** |
| **`markdown-math-scan`** | `FindBalancedBracketEnd` + `FindMatchingBacktickSpan` + `MatchClosedBracketMath` | 2,998.9 ms (52.20% self) | **<56.1 ms (`skipNonMathToken`, 1.84%)** | **-98.1%** |
| **`timeline-reconcile`** | `agentToolCallIdentity` + `baselineMatchesProjectedRow` + `streamTimelineItemIdentity` | 1,679.8 ms (33.39% self) | **47.7 ms (`lookupProjectedRowIndex`, 1.66%)** | **-97.2%** |
| **`timeline-reconcile`** | `reconcilePromptWindowItems` (self) | 488.4 ms (9.71% self) | **56.4 ms (1.96% self)** | **-88.5%** |

---

## BEFORE vs AFTER Wave 21 Comparison (Node v22.23.5 + Valgrind 3.22.0)

Wave 21 (`paseo` branch `0.21.1-bun`, commit `db9d8c5b7`) implemented the 4 flamegraph-driven kernel optimizations identified by the BEFORE profiles:
1. **`diff-frames`** (`paseo/packages/protocol/src/binary-frames/diff.ts`): reusable scratch `Writer`, `Buffer` `latin1`/`utf8` fast paths, and inlined varints.
2. **`line-reader`** (`paseo/packages/protocol/src/provider-line-reader.ts`): reusable scratch `Buffer` and SIMD `isAscii` batch `latin1` fast path.
3. **`text-match`** (`paseo/packages/protocol/src/search/text-match.ts`): reusable `Int32Array` DP rows and zero-allocation `charCodeAt` fuzzy scanner.
4. **`ws-metrics`** (`paseo/packages/server/src/server/websocket/runtime-metrics.ts`): cached `timeline:` event keys, mutable counter cells, and `O(K)` Quickselect.

### 1. Wall Time, V8 GC Pressure & Peak RSS (`--mode cpuprof`, exact same workload & checksums)

| Kernel | Workload (`profile-kernels.ts`) | Wall Time BEFORE (cpuprof) | Wall Time AFTER (uncontended) | Speedup | V8 GC % BEFORE → AFTER | Peak RSS BEFORE → AFTER |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| **`diff-frames`** | 750× (`DiffBegin` 160 entries + `DiffBodies` 10×3×24 lines) | 1,186.32 ms | **652.60 ms** | **1.82×** | 7.71% (138.4 ms) → **6.26% (70.1 ms)** | 112.2 → **106.6 MiB** (-5.6 MiB) |
| **`line-reader`** | 18,000× (64 JSONL lines across 9 uneven chunk sizes) | 2,125.39 ms | **1,218.88 ms** | **1.74×** | 9.45% (282.0 ms) → **3.82% (64.5 ms)** | 82.7 → **78.0 MiB** (-4.7 MiB) |
| **`text-match`** | 32,000× (5 queries × 8 multi-field rows, classify + score) | 1,982.04 ms | **873.04 ms** | **2.27×** | 10.40% (263.4 ms) → **<1.3% (off Top-15)** | 81.6 → **75.4 MiB** (-6.2 MiB) |
| **`ws-metrics`** | 300× windows (6,000 ops/window + `snapshotAndReset`) | 2,498.29 ms | **727.52 ms** | **3.43×** | 3.97% (129.0 ms) → **1.85% (22.8 ms)** | 82.7 → **73.0 MiB** (-9.7 MiB) |

*(Note: Uncontended V8 `run*` inclusive CPU time dropped `1,194.7 → 724.9 ms` on `diff-frames`, `2,044.4 → 1,322.5 ms` on `line-reader`, `1,886.2 → 978.5 ms` on `text-match`, and `2,589.8 → 819.2 ms` on `ws-metrics`.)*

### 2. Valgrind Callgrind Instruction Counts (`Ir`, `--mode callgrind`)

Total process `Ir` includes ~1.6B fixed instructions for Node v22 startup, TypeScript WASM type-stripping, and V8 TurboFan compilation; the kernel-specific C++/V8 builtin `Ir` columns isolate the exact hotspot reductions:

| Kernel | Process Total `Ir` (BEFORE → AFTER) | Targeted C++ / V8 Hotspot | Hotspot `Ir` BEFORE | Hotspot `Ir` AFTER | Reduction |
| --- | --- | --- | ---: | ---: | ---: |
| **`diff-frames`** | 2,085,749,120 → **1,961,784,681** (-124.0M) | `Builtins_LoadIC` | 73,233,863 | **29,384,661** | **-60.0%** (2.49×) |
| **`diff-frames`** | — | `Scavenger::ScavengeObject` | 25,740,537 | **18,547,080** | **-27.9%** |
| **`line-reader`** | 1,901,733,978 → 1,953,665,549* | `Buffer.concat`/`subarray`/`createUnsafeBuffer` (V8) | 4.94% self | **0% (eliminated)** | **-100%** |
| **`text-match`** | 2,070,851,524 → **2,035,764,859** (-35.1M) | `Builtins_RegExpPrototypeExec` | 26,850,240 | **0** | **-100%** |
| **`text-match`** | — | `Builtins_GrowFastSmiOrObjectElements` | 23,657,898 | **0** | **-100%** |
| **`ws-metrics`** | 2,018,497,135 → **2,000,652,505** (-17.8M) | `Builtins_MapPrototypeSet` | 31,867,604 | **108,146** | **-99.7%** (295×) |
| **`ws-metrics`** | — | `String::ComputeAndSetRawHash` | 27,898,549 | **5,376,393** | **-80.7%** (5.19×) |
| **`ws-metrics`** | — | `Builtins_FindOrderedHashMapEntry` | 25,410,596 | **19,687,853** | **-22.5%** |

*\*In `line-reader`, the workload intentionally mixes 25% large UTF-8 (`✓`) lines with 75% ASCII lines, so `Utf8DecoderBase` remains ~176M `Ir` for the non-ASCII lines while the reusable scratch buffer + `isAscii` fast path cuts V8 GC by **4.37×** and wall time by **1.74×**.*

---

## Regenerating Flamegraphs

```bash
cd benchmarks/flamegraphs

# 1. Waves 25-36 V8 CPU Profiles (BEFORE & AFTER)
for k in codex-notifications omp-rpc-events markdown-math-scan timeline-reconcile; do
  for v in before after; do
    node --experimental-transform-types --import ./ts-resolve-hook.mjs --cpu-prof \
      --cpu-prof-dir=. --cpu-prof-name="cpuprof-${k}-${v}.cpuprofile" \
      profile-waves25-36.ts --kernel "$k" --variant "$v" --mode cpuprof
    ./render-flamegraph.py "cpuprof-${k}-${v}.cpuprofile" \
      -o "cpuprof-${k}-${v}.svg" --title "Paseo V8 CPU Profile: ${k} (${v^^})"
    rm -f "cpuprof-${k}-${v}.cpuprofile"
  done
done

# 2. Wave 21 V8 CPU Profiles (--cpu-prof)
for k in diff-frames line-reader text-match ws-metrics; do
  node --experimental-transform-types --cpu-prof \
    --cpu-prof-dir=. --cpu-prof-name="cpuprof-${k}.cpuprofile" \
    profile-kernels.ts --kernel "$k" --mode cpuprof
  ./render-flamegraph.py "cpuprof-${k}.cpuprofile" \
    -o "cpuprof-${k}.svg" --title "Paseo V8 CPU Profile: ${k}"
done

# 3. Wave 21 Valgrind Callgrind (Ir)
for k in diff-frames line-reader text-match ws-metrics; do
  valgrind --tool=callgrind --callgrind-out-file="callgrind.out.${k}" \
    node --experimental-transform-types profile-kernels.ts --kernel "$k" --mode callgrind
  ./render-flamegraph.py "callgrind.out.${k}" \
    -o "callgrind-${k}.svg" --title "Paseo Callgrind (Ir): ${k}"
  callgrind_annotate --auto=no "callgrind.out.${k}" | head -n 40
done
```
