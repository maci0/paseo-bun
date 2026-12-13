# Paseo Callgrind & V8 CPU-Profile Flamegraphs

Zero-dependency profiling pipeline for Paseo's hottest CPU/memory kernels, pairing **Valgrind Callgrind** (deterministic C++/V8/libc instruction counts `Ir`) with **Node v22 `--cpu-prof`** (exact JS/TS function + `file:line` sampling and GC pressure).

## Contents

- [`render-flamegraph.py`](./render-flamegraph.py) — Executable, zero-dependency Python 3.12 parser & renderer for `valgrind --tool=callgrind` (`callgrind.out.*`) and Node/V8 `.cpuprofile` JSON. Produces interactive standalone SVG flamegraphs (warm flame palette, hover tooltips, click-to-zoom, `Ctrl+F` regex search highlight) and prints Top-15 self/inclusive hotspots.
- [`profile-kernels.ts`](./profile-kernels.ts) — Steady-state profiling driver exercising 4 core Paseo hot paths (`diff-frames`, `line-reader`, `text-match`, `ws-metrics`) in `--mode cpuprof` (~0.6–1.5s native) or `--mode callgrind` (~15–30s under Valgrind).
- **16 Interactive SVG Flamegraphs** (8 BEFORE Wave 21 + 8 AFTER Wave 21 `db9d8c5b7`):
  - `callgrind-{diff-frames,line-reader,text-match,ws-metrics}.svg` & `callgrind-*-after.svg`
  - `cpuprof-{diff-frames,line-reader,text-match,ws-metrics}.svg` & `cpuprof-*-after.svg`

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

# 1. V8 CPU Profile (--cpu-prof)
for k in diff-frames line-reader text-match ws-metrics; do
  node --experimental-transform-types --cpu-prof \
    --cpu-prof-dir=. --cpu-prof-name="cpuprof-${k}.cpuprofile" \
    profile-kernels.ts --kernel "$k" --mode cpuprof
  ./render-flamegraph.py "cpuprof-${k}.cpuprofile" \
    -o "cpuprof-${k}.svg" --title "Paseo V8 CPU Profile: ${k}"
done

# 2. Valgrind Callgrind (Ir)
for k in diff-frames line-reader text-match ws-metrics; do
  valgrind --tool=callgrind --callgrind-out-file="callgrind.out.${k}" \
    node --experimental-transform-types profile-kernels.ts --kernel "$k" --mode callgrind
  ./render-flamegraph.py "callgrind.out.${k}" \
    -o "callgrind-${k}.svg" --title "Paseo Callgrind (Ir): ${k}"
  callgrind_annotate --auto=no "callgrind.out.${k}" | head -n 40
done
```
