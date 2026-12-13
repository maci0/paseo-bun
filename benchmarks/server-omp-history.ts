import assert from "node:assert/strict";
import { mkdtemp, open, rm, type FileHandle } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { setImmediate } from "node:timers/promises";
import { readActiveOmpEntryChain } from "../paseo/packages/server/src/server/agent/providers/omp/history.ts";

interface BaselineSessionEntry {
  type?: string;
  id?: string;
  parentId?: string | null;
  timestamp?: string | number;
  message?: Record<string, unknown>;
  [key: string]: unknown;
}

interface BaselineEntryLocation {
  id: string;
  parentId?: string | null;
  offset: number;
}

// ---------------------------------------------------------------------------
// Pre-optimization baseline (exact copy of prior readOmpLines + readActiveOmpEntryChain)
// ---------------------------------------------------------------------------

async function* baselineReadOmpLines(
  file: FileHandle,
  size: number,
): AsyncGenerator<{
  line: Buffer;
  offset: number;
}> {
  const chunkSize = 64 * 1024;
  let fragments: Buffer[] = [];
  let lineOffset = 0;
  for (let position = 0; position < size; ) {
    const chunk = Buffer.allocUnsafe(Math.min(chunkSize, size - position));
    const { bytesRead } = await file.read(chunk, 0, chunk.length, position);
    if (!bytesRead) break;
    let start = 0;
    for (let index = 0; index < bytesRead; index++) {
      if (chunk[index] !== 10) continue;
      const tail = chunk.subarray(start, index);
      const line = fragments.length ? Buffer.concat([...fragments, tail]) : tail;
      yield { line, offset: lineOffset };
      fragments = [];
      start = index + 1;
      lineOffset = position + start;
    }
    if (start < bytesRead) fragments.push(chunk.subarray(start, bytesRead));
    position += bytesRead;
    await setImmediate();
  }
  if (fragments.length) yield { line: Buffer.concat(fragments), offset: lineOffset };
}

function baselineParseOmpEntry(line: Buffer): BaselineSessionEntry | null {
  try {
    const value: unknown = JSON.parse(line.toString("utf8"));
    return value && typeof value === "object" && typeof Reflect.get(value, "id") === "string"
      ? (value as BaselineSessionEntry)
      : null;
  } catch {
    return null;
  }
}

async function baselineSelectOmpChain(
  locations: readonly BaselineEntryLocation[],
  byId: ReadonlyMap<string, BaselineEntryLocation>,
  parentIds: ReadonlySet<string>,
  activeEntryId?: string,
): Promise<BaselineEntryLocation[]> {
  let current = activeEntryId ? byId.get(activeEntryId) : undefined;
  if (!current) {
    for (let index = locations.length - 1; index >= 0; index--) {
      const location = locations[index]!;
      if (!parentIds.has(location.id)) {
        current = location;
        break;
      }
      if (index % 256 === 0) await setImmediate();
    }
    current ??= locations.at(-1);
  }
  const chain: BaselineEntryLocation[] = [];
  const seen = new Set<string>();
  while (current?.id && !seen.has(current.id)) {
    chain.push(current);
    seen.add(current.id);
    current = current.parentId ? byId.get(current.parentId) : undefined;
    if (chain.length % 256 === 0) await setImmediate();
  }
  return chain;
}

async function baselineReadActiveOmpEntryChain(
  sessionFile: string,
  activeEntryId?: string,
): Promise<BaselineSessionEntry[]> {
  const file = await open(sessionFile, "r");
  try {
    const stat = await file.stat();
    const locations: BaselineEntryLocation[] = [];
    const byId = new Map<string, BaselineEntryLocation>();
    const parentIds = new Set<string>();
    for await (const { line, offset } of baselineReadOmpLines(file, stat.size)) {
      const entry = baselineParseOmpEntry(line);
      if (!entry) continue;
      const location = { id: entry.id!, parentId: entry.parentId, offset };
      locations.push(location);
      byId.set(location.id, location);
      if (location.parentId) parentIds.add(location.parentId);
    }
    const chain = await baselineSelectOmpChain(locations, byId, parentIds, activeEntryId);
    if (chain.length === 0) return [];
    const selected = new Map<number, number>();
    for (let index = 0; index < chain.length; index++) {
      selected.set(chain[index]!.offset, chain.length - index - 1);
      if (index % 256 === 0) await setImmediate();
    }
    const entries: BaselineSessionEntry[] = [];
    for await (const { line, offset } of baselineReadOmpLines(file, stat.size)) {
      const index = selected.get(offset);
      if (index === undefined) continue;
      const entry = baselineParseOmpEntry(line);
      if (!entry || entry.id !== chain[chain.length - index - 1]!.id) {
        throw new Error(`OMP transcript changed during replay: ${sessionFile}`);
      }
      entries[index] = entry;
      selected.delete(offset);
      if (selected.size === 0) break;
    }
    if (selected.size) throw new Error(`OMP transcript changed during replay: ${sessionFile}`);
    return entries;
  } finally {
    await file.close();
  }
}

// ---------------------------------------------------------------------------
// Fixture generation (10–30 MB OMP JSONL transcripts with abandoned branches)
// ---------------------------------------------------------------------------

interface FixtureInfo {
  path: string;
  bytes: number;
  totalEntries: number;
  activeEntries: number;
  midBranchId: string;
}

async function createBranchingTranscript(
  filePath: string,
  options: {
    targetBytes: number;
    abandonedPerActive: number;
    payloadBytes: number;
    includeMultiChunk: boolean;
    crlf: boolean;
  },
): Promise<FixtureInfo> {
  const eol = options.crlf ? "\r\n" : "\n";
  const payload = "x".repeat(options.payloadBytes);
  const largePayload = "你好🌍".repeat(20_000); // ~140 KiB UTF-8 (>2 chunks)
  const file = await open(filePath, "w");
  let bytes = 0;
  let totalEntries = 0;
  let activeEntries = 0;
  let lastActiveId: string | null = null;
  let midBranchId = "";
  let chunkBuffer = "";

  const flush = async () => {
    if (!chunkBuffer) return;
    await file.write(chunkBuffer);
    chunkBuffer = "";
  };

  const writeEntry = async (entry: Record<string, unknown>) => {
    const line = JSON.stringify(entry) + eol;
    bytes += Buffer.byteLength(line);
    totalEntries += 1;
    chunkBuffer += line;
    if (chunkBuffer.length >= 256 * 1024) {
      await flush();
    }
  };

  try {
    let round = 0;
    while (bytes < options.targetBytes) {
      const activeId = `active-${round}`;
      const isMultiChunk = options.includeMultiChunk && round % 25 === 5;
      await writeEntry({
        type: "message",
        id: activeId,
        parentId: lastActiveId,
        timestamp: `2026-07-07T00:${String(round % 60).padStart(2, "0")}:00.000Z`,
        message: {
          role: round % 2 === 0 ? "user" : "assistant",
          content: isMultiChunk ? largePayload : `active-${round}-${payload.slice(0, 256)}`,
        },
      });
      lastActiveId = activeId;
      activeEntries += 1;

      // Write an abandoned branch off this active node.
      let branchParent = activeId;
      for (let b = 0; b < options.abandonedPerActive && bytes < options.targetBytes; b += 1) {
        const deadId = `dead-${round}-${b}`;
        await writeEntry({
          type: "message",
          id: deadId,
          parentId: branchParent,
          timestamp: `2026-07-07T01:${String(b % 60).padStart(2, "0")}:00.000Z`,
          message: {
            role: b % 2 === 0 ? "assistant" : "toolResult",
            content: `dead-${round}-${b}-${payload}`,
          },
        });
        branchParent = deadId;
      }

      if (!midBranchId && bytes >= options.targetBytes / 2) {
        midBranchId = branchParent;
      }
      round += 1;
    }

    // Ensure the active leaf is the final entry in the file.
    const leafId = `active-leaf`;
    await writeEntry({
      type: "message",
      id: leafId,
      parentId: lastActiveId,
      timestamp: "2026-07-07T23:59:59.000Z",
      message: { role: "assistant", content: "final active leaf" },
    });
    activeEntries += 1;
    await flush();
  } finally {
    await file.close();
  }

  return {
    path: filePath,
    bytes,
    totalEntries,
    activeEntries,
    midBranchId: midBranchId || "active-0",
  };
}

async function benchAsync(
  fn: () => Promise<unknown>,
  warmup: number,
  runs: number,
): Promise<number> {
  for (let i = 0; i < warmup; i += 1) await fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

async function main() {
  const directory = await mkdtemp(join(tmpdir(), "bench-omp-history-"));
  try {
    const mainFixture = await createBranchingTranscript(join(directory, "main-20mb.jsonl"), {
      targetBytes: 20 * 1024 * 1024,
      abandonedPerActive: 18,
      payloadBytes: 1500,
      includeMultiChunk: false,
      crlf: false,
    });

    const multiChunkFixture = await createBranchingTranscript(
      join(directory, "multichunk-crlf-16mb.jsonl"),
      {
        targetBytes: 16 * 1024 * 1024,
        abandonedPerActive: 12,
        payloadBytes: 2000,
        includeMultiChunk: true,
        crlf: true,
      },
    );

    const scenarios: Array<{
      label: string;
      filePath: string;
      activeEntryId?: string;
    }> = [
      {
        label: `20 MB branching default leaf (${mainFixture.activeEntries}/${mainFixture.totalEntries} active)`,
        filePath: mainFixture.path,
      },
      {
        label: `20 MB branching mid-file explicit branch`,
        filePath: mainFixture.path,
        activeEntryId: mainFixture.midBranchId,
      },
      {
        label: `16 MB multi-chunk UTF-8 + CRLF default leaf`,
        filePath: multiChunkFixture.path,
      },
    ];

    console.log("Server OMP History Replay Benchmark (median ms)");
    console.log("=".repeat(104));

    for (const scenario of scenarios) {
      const expected = await baselineReadActiveOmpEntryChain(
        scenario.filePath,
        scenario.activeEntryId,
      );
      const actual = await readActiveOmpEntryChain(scenario.filePath, scenario.activeEntryId);
      assert.deepEqual(actual, expected, `Output mismatch for ${scenario.label}`);

      const baseMs = await benchAsync(
        () => baselineReadActiveOmpEntryChain(scenario.filePath, scenario.activeEntryId),
        1,
        5,
      );
      const optMs = await benchAsync(
        () => readActiveOmpEntryChain(scenario.filePath, scenario.activeEntryId),
        1,
        5,
      );
      const speedup = baseMs / optMs;
      console.log(
        `${scenario.label.padEnd(54)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
          .toFixed(2)
          .padStart(8)}ms | ${speedup.toFixed(2).padStart(6)}x`,
      );
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

await main();
