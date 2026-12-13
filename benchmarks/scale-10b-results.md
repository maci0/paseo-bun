# Paseo 1× to 10B (10× Steps) Microbenchmark Scaling Suite Results

- **Runtime**: Bun 1.2.14 (`Bun.gc(true)` + `bun:jsc` `gcAndSweep()` + `process.memoryUsage()`)
- **Commit (AFTER Wave 21)**: `paseo` `0.21.1-bun` @ `db9d8c5b7` (uncontended VM)
- **Scale range**: 11 decades in exact 10× steps (`1`, `10`, `100`, `1K`, `10K`, `100K`, `1M`, `10M`, `100M`, `1B`, `10B`)
- **Total suite wall time**: **128.9 s** (down from 277.4 s BEFORE Wave 21 — **2.15× faster**)
- **O(1) memory stability gate (10M → 10B)**: `|heap_delta_mib| <= 64 MiB` and `RSS spread <= 128 MiB` — **ALL 5 KERNELS PASSED**

## BEFORE vs AFTER Wave 21 (`db9d8c5b7`) — 10B Decade Comparison

| Kernel | Unit | BEFORE 10B Elapsed | AFTER 10B Elapsed | Speedup | BEFORE → AFTER ns/unit | BEFORE → AFTER Throughput | BEFORE → AFTER Peak RSS (10M→10B) |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Protocol NDJSON Line Reader** (`ProviderLineReader.write`) | bytes | 18,897.0 ms | **3,182.4 ms** | **5.94×** | 1.890 → **0.318** | 529.19 MB/s → **3.14 GB/s** | 73.1 → 87.8 MiB |
| **Protocol Binary Diff Frames** (`encode` + `decode`) | bytes | 77,493.2 ms | **17,750.5 ms** | **4.37×** | 7.749 → **1.775** | 129.04 MB/s → **563.36 MB/s** | 66.1 → 114.1 MiB (63.5 @ 10B) |
| **WS Runtime Metrics** (`recordOutboundBinaryFrame`) | ops | 94,472.4 ms | **46,827.1 ms** | **2.02×** | 9.447 → **4.683** | 105.85 → **213.55 Mops/s** | 36.4 → 36.9 MiB |
| **Server Git Command Metrics** (512 B/cmd, control) | bytes | 5,171.6 ms | **4,527.0 ms** | **1.14×** | 0.517 → **0.453** | 1.93 → **2.21 GB/s** | 98.1 → 97.9 MiB |
| **Protocol Text Match** (`prepareTextFieldsMatchClass`, exact) | chars | 31,590.0 ms | **28,797.9 ms** | **1.10×** | 3.159 → **2.880** | 316.56 → **347.25 Mchars/s** | 63.1 → 66.1 MiB (36.1 @ 10B) |

### BEFORE vs AFTER Wave 21 — Key Single-Call Probes (100M / 1B)

| Probe Path | Scale | BEFORE | AFTER | Speedup | BEFORE → AFTER Throughput |
| :--- | ---: | ---: | ---: | ---: | ---: |
| **Diff `encodeDiffFrame` only** | 100M bytes | 193.0 ms (1.93 ns/B) | **70.2 ms (0.70 ns/B)** | **2.75×** | 518.15 MB/s → **1.42 GB/s** |
| **WS `recordInboundMessage('session')`** (`CounterMap`) | 100M ops | 1,802.0 ms (18.02 ns/op) | **669.6 ms (6.70 ns/op)** | **2.69×** | 55.49 → **149.34 Mops/s** |
| **Diff `decodeDiffFrame` only** | 100M bytes | 142.7 ms (1.43 ns/B) | 145.3 ms (1.45 ns/B) | 0.98× | 700.42 → 688.08 MB/s |
| **WS `recordOutboundBinaryFrame(bufferedAmount)`** | 1B ops | 14,429.2 ms (14.43 ns/op) | 14,565.2 ms (14.57 ns/op) | 0.99× | 69.30 → 68.66 Mops/s |
| **Git `BoundedSampleReservoir.record`** (control) | 100M ops | 1,512.8 ms (15.13 ns/op) | 1,562.9 ms (15.63 ns/op) | 0.97× | 66.10 → 63.98 Mops/s |

## Executive Summary (AFTER Wave 21 — 10B Decade)

| Kernel | Symbol | Unit | 10B Elapsed (ms) | ns / unit | Throughput | 10M→10B Max \|Heap Δ\| (MiB) | 10M→10B RSS Range (MiB) |
| :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: |
| WS Runtime Metrics | `WebSocketRuntimeMetricsWindow.recordOutboundBinaryFrame` | ops | 46827.1 | 4.683 | 213.55 Mops/s | 0.000 | 33.4–36.9 |
| Protocol NDJSON Line Reader | `ProviderLineReader.write` | bytes | 3182.4 | 0.318 | 3.14 Gbytes/s | 17.757 | 44.0–87.8 |
| Protocol Binary Diff Frames | `encodeDiffFrame + decodeDiffFrame` | bytes | 17750.5 | 1.775 | 563.36 Mbytes/s | 27.363 | 63.5–114.1 |
| Protocol Text Match / Scoring | `prepareTextFieldsMatchClass` | chars | 28797.9 | 2.880 | 347.25 Mchars/s | 0.000 | 36.1–66.1 |
| Server Git Command Runtime Metrics | `GitCommandRuntimeMetricsWindow (submit/start/finish)` | bytes | 4527.0 | 0.453 | 2.21 Gbytes/s | 24.209 | 42.9–97.9 |

## WS Runtime Metrics

- **Hot path**: `WebSocketRuntimeMetricsWindow.recordOutboundBinaryFrame`
- **Unit**: `ops`
- **Workload**: Single-call outbound binary frame counter path (1 → 10B ops) with snapshotAndReset() verification.
- **O(1) Memory Stability (10M → 10B)**: max `|heap_delta|` = **0.000 MiB**, RSS = **33.4–36.9 MiB** (spread **3.54 MiB**)

| Scale | Elapsed (ms) | ns / unit | units / sec | Heap Δ (MiB) | RSS (MiB) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.127 | 126799.000 | 7.89 Kops/s | +0.000 | 33.74 |
| 10 | 0.055 | 5548.000 | 180.25 Kops/s | +0.000 | 34.86 |
| 100 | 0.055 | 546.930 | 1.83 Mops/s | +0.000 | 34.86 |
| 1K | 0.080 | 79.548 | 12.57 Mops/s | +0.000 | 34.54 |
| 10K | 0.525 | 52.494 | 19.05 Mops/s | +0.000 | 34.66 |
| 100K | 1.627 | 16.273 | 61.45 Mops/s | +0.000 | 34.79 |
| 1M | 4.007 | 4.007 | 249.56 Mops/s | +0.000 | 35.41 |
| 10M | 25.881 | 2.588 | 386.38 Mops/s | +0.000 | 35.79 |
| 100M | 235.566 | 2.356 | 424.51 Mops/s | +0.000 | 36.91 |
| 1B | 2335.598 | 2.336 | 428.16 Mops/s | +0.000 | 36.75 |
| 10B | 46827.068 | 4.683 | 213.55 Mops/s | +0.000 | 33.37 |

## Protocol NDJSON Line Reader

- **Hot path**: `ProviderLineReader.write`
- **Unit**: `bytes`
- **Workload**: 1 → 10B bytes (10 GiB) streamed in 64640-byte (~64 KiB) chunks of 1010-byte JSONL lines.
- **O(1) Memory Stability (10M → 10B)**: max `|heap_delta|` = **17.757 MiB**, RSS = **44.0–87.8 MiB** (spread **43.81 MiB**)

| Scale | Elapsed (ms) | ns / unit | units / sec | Heap Δ (MiB) | RSS (MiB) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.225 | 225433.000 | 4.44 Kbytes/s | +0.000 | 34.62 |
| 10 | 0.069 | 6936.500 | 144.16 Kbytes/s | +0.000 | 34.62 |
| 100 | 0.082 | 821.750 | 1.22 Mbytes/s | +0.000 | 34.62 |
| 1K | 0.181 | 181.051 | 5.52 Mbytes/s | +0.000 | 34.62 |
| 10K | 0.238 | 23.798 | 42.02 Mbytes/s | +0.000 | 34.87 |
| 100K | 0.155 | 1.551 | 644.67 Mbytes/s | +0.000 | 34.87 |
| 1M | 0.449 | 0.449 | 2.23 Gbytes/s | +0.000 | 35.00 |
| 10M | 13.251 | 1.325 | 754.69 Mbytes/s | +0.000 | 44.00 |
| 100M | 57.581 | 0.576 | 1.74 Gbytes/s | +1.502 | 66.75 |
| 1B | 326.043 | 0.326 | 3.07 Gbytes/s | +1.740 | 71.65 |
| 10B | 3182.364 | 0.318 | 3.14 Gbytes/s | +17.757 | 87.81 |

## Protocol Binary Diff Frames

- **Hot path**: `encodeDiffFrame + decodeDiffFrame`
- **Unit**: `bytes`
- **Workload**: 1 → 10B bytes (10 GiB) of highlighted DiffBodies frames (133306 B/frame: 256×512B lines, 50% highlighted with 4 runs) round-tripped.
- **O(1) Memory Stability (10M → 10B)**: max `|heap_delta|` = **27.363 MiB**, RSS = **63.5–114.1 MiB** (spread **50.60 MiB**)

| Scale | Elapsed (ms) | ns / unit | units / sec | Heap Δ (MiB) | RSS (MiB) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.182 | 2390.987 | 418.24 Kbytes/s | +0.000 | 92.93 |
| 10 | 0.066 | 871.895 | 1.15 Mbytes/s | +0.000 | 92.93 |
| 100 | 0.068 | 892.000 | 1.12 Mbytes/s | +0.000 | 93.18 |
| 1K | 0.132 | 133.815 | 7.47 Mbytes/s | +0.000 | 93.18 |
| 10K | 1.116 | 111.293 | 8.99 Mbytes/s | +0.000 | 93.18 |
| 100K | 7.609 | 76.082 | 13.14 Mbytes/s | +0.000 | 94.31 |
| 1M | 2.151 | 2.017 | 495.68 Mbytes/s | +0.000 | 94.56 |
| 10M | 30.674 | 3.068 | 325.94 Mbytes/s | -10.478 | 114.06 |
| 100M | 192.386 | 1.924 | 519.68 Mbytes/s | +27.363 | 71.14 |
| 1B | 1753.480 | 1.753 | 570.33 Mbytes/s | -27.034 | 64.59 |
| 10B | 17750.514 | 1.775 | 563.36 Mbytes/s | -0.007 | 63.46 |

## Protocol Text Match / Scoring

- **Hot path**: `prepareTextFieldsMatchClass`
- **Unit**: `chars`
- **Workload**: 1 → 10B input chars matched against 2-token query ('paseo diff') over 4-row mixed-outcome fixture pool (~2036 chars/row).
- **O(1) Memory Stability (10M → 10B)**: max `|heap_delta|` = **0.000 MiB**, RSS = **36.1–66.1 MiB** (spread **30.02 MiB**)

| Scale | Elapsed (ms) | ns / unit | units / sec | Heap Δ (MiB) | RSS (MiB) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.156 | 156458.000 | 6.39 Kchars/s | +0.000 | 64.34 |
| 10 | 0.123 | 12315.300 | 81.20 Kchars/s | +0.000 | 64.34 |
| 100 | 0.036 | 361.800 | 2.76 Mchars/s | +0.000 | 64.34 |
| 1K | 0.139 | 139.014 | 7.19 Mchars/s | +0.000 | 64.34 |
| 10K | 0.074 | 7.269 | 137.57 Mchars/s | +0.000 | 64.34 |
| 100K | 0.458 | 4.592 | 217.77 Mchars/s | +0.000 | 64.34 |
| 1M | 3.468 | 3.469 | 288.24 Mchars/s | +0.000 | 64.59 |
| 10M | 31.933 | 3.193 | 313.19 Mchars/s | +0.000 | 66.09 |
| 100M | 299.768 | 2.998 | 333.59 Mchars/s | +0.000 | 41.40 |
| 1B | 2888.633 | 2.889 | 346.18 Mchars/s | +0.000 | 38.23 |
| 10B | 28797.946 | 2.880 | 347.25 Mchars/s | +0.000 | 36.06 |

## Server Git Command Runtime Metrics

- **Hot path**: `GitCommandRuntimeMetricsWindow (submit/start/finish)`
- **Unit**: `bytes`
- **Workload**: 1 → 10B bytes of git stdout accounted at 512 B/command (19.53M full submit→start→finish lifecycles at 10B).
- **O(1) Memory Stability (10M → 10B)**: max `|heap_delta|` = **24.209 MiB**, RSS = **42.9–97.9 MiB** (spread **54.99 MiB**)

| Scale | Elapsed (ms) | ns / unit | units / sec | Heap Δ (MiB) | RSS (MiB) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.355 | 354545.000 | 2.82 Kbytes/s | +0.000 | 37.69 |
| 10 | 0.107 | 10710.400 | 93.37 Kbytes/s | +0.000 | 37.69 |
| 100 | 0.092 | 923.750 | 1.08 Mbytes/s | +0.000 | 37.69 |
| 1K | 0.129 | 125.825 | 7.95 Mbytes/s | +0.000 | 37.69 |
| 10K | 0.152 | 14.875 | 67.22 Mbytes/s | +0.000 | 37.81 |
| 100K | 0.376 | 3.771 | 265.20 Mbytes/s | +0.000 | 37.81 |
| 1M | 1.496 | 1.496 | 668.43 Mbytes/s | +0.000 | 38.44 |
| 10M | 14.426 | 1.443 | 693.21 Mbytes/s | +0.000 | 42.94 |
| 100M | 74.414 | 0.744 | 1.34 Gbytes/s | -9.199 | 71.94 |
| 1B | 494.906 | 0.495 | 2.02 Gbytes/s | +24.209 | 97.48 |
| 10B | 4526.995 | 0.453 | 2.21 Gbytes/s | -0.043 | 97.93 |

## Bottleneck Probes (100M / 1B Heavier Single-Call Paths)

| Path | Scale | Elapsed (ms) | ns / unit | Throughput | Projected 10B (s) |
| :--- | ---: | ---: | ---: | ---: | ---: |
| WS recordOutboundBinaryFrame(bufferedAmount) @ 100M | 100M ops | 1450.6 | 14.51 | 68.94 Mops/s | 145.1 |
| WS recordOutboundBinaryFrame(bufferedAmount) @ 1B | 1B ops | 14565.2 | 14.57 | 68.66 Mops/s | 145.7 |
| WS recordInboundMessage('session') @ 100M | 100M ops | 669.6 | 6.70 | 149.34 Mops/s | 67.0 |
| Git BoundedSampleReservoir.record @ 100M | 100M ops | 1562.9 | 15.63 | 63.98 Mops/s | 156.3 |
| Diff encodeDiffFrame only @ 100M bytes | 99.9795M bytes | 70.2 | 0.70 | 1.42 Gbytes/s | 7.0 |
| Diff decodeDiffFrame only @ 100M bytes | 99.9795M bytes | 145.3 | 1.45 | 688.08 Mbytes/s | 14.5 |

## CPU & Memory Observations at 1B–10B Scale (AFTER Wave 21)

1. **O(1) Memory Stability Confirmed Across All 5 Kernels**: After `Bun.gc(true)` + `bun:jsc` `gcAndSweep()`, retained heap deltas remain bounded across `10M` → `10B` (`0.000 MiB` at `10B` for WS Metrics & Text Match, `-0.007 MiB` for Diff Frames, `-0.043 MiB` for Git Command Metrics, `+17.757 MiB` nursery residue on 10 GiB of JSONL strings for Line Reader), and RSS stays flat at 10B (`33.4 MiB`, `87.8 MiB`, `63.5 MiB`, `36.1 MiB`, `97.9 MiB`).
2. **Protocol NDJSON Line Reader Breaks 3.14 GB/s (5.94× Faster)**: Wave 21's ASCII fast-path (`latin1` decode) + scratch buffer reuse cut 10 GiB JSONL streaming from `18.90 s` (`529.2 MB/s`) to **`3.18 s` (`0.318 ns/byte`, `3.14 GB/s`)** — strictly linear from `1B` (`0.326 ns/byte`) to `10B` (`0.318 ns/byte`).
3. **Protocol Binary Diff Frames Jump to 563.4 MB/s (4.37× Faster Round-Trip; 2.75× Faster Encode)**: Wave 21's reusable scratch `Writer` and `readLine` optimizations cut 10 GiB highlighted `DiffBodies` round-tripping from `77.49 s` (`129.0 MB/s`) to **`17.75 s` (`1.775 ns/byte`, `563.4 MB/s`)**, with `encodeDiffFrame` alone jumping from `518.2 MB/s` (`1.93 ns/byte`) to **`1.42 GB/s` (`0.70 ns/byte`)** and `10B` RSS settling at `63.5 MiB` (`-0.007 MiB` heap Δ).
4. **WS Runtime Metrics (`CounterMap` 2.69× Faster)**: Wave 21's mutable counter cells + 1-slot last-key cache sped up `recordInboundMessage('session')` @ `100M` ops from `1,802.0 ms` (`18.02 ns/op`, `55.5 Mops/s`) to **`669.6 ms` (`6.70 ns/op`, `149.3 Mops/s`)**. On the counter-only `recordOutboundBinaryFrame()` path (uncontended), throughput stays flat at `424.5–428.2 Mops/s` (`2.34–2.36 ns/op`) through `1B`, then halves to `213.6 Mops/s` (`4.68 ns/op`, `46.83 s` at `10B`) once `outboundBinaryFrameCount` crosses `2^31 - 1` (JSC Int32→Double transition). `recordOutboundBinaryFrame(bufferedAmount)` stays at `14.57 ns/op` (`68.7 Mops/s` @ `1B`).
5. **Protocol Text Match (`prepareTextFieldsMatchClass`)**: Scales linearly across `10M` → `10B` chars at `313–347 Mchars/s` (`2.88–3.19 ns/char`; `10B` in `28.80 s`, `36.1 MiB` RSS, `+0.000 MiB` heap Δ). (Wave 21's `text-match.ts` scratch `Int32Array` + zero-regex scanner specifically optimizes `typoTolerant: true` fuzzy matching, while exact/substring matching stays at peak native `toLowerCase()`/`indexOf()` speed.)
6. **Git Command Metrics (`GitCommandRuntimeMetricsWindow`, control)**: Uncontended 10 GiB git stdout (`512 B/cmd` = `19.53M` full `submit` → `start` → `finish` lifecycles) runs in **`4.53 s` (`0.453 ns/byte`, `2.21 GB/s`, `231.8 ns/cmd`)** with `-0.043 MiB` heap Δ and flat `97.9 MiB` RSS.

