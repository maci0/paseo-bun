import assert from "node:assert/strict";
import { mkdtemp, mkdir, open, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";

import type { ImportableProviderSession } from "../paseo/packages/server/src/server/agent/agent-sdk-types.ts";
import {
  listOmpImportableSessions,
  readOmpImportSessionConfig,
  type OmpImportSessionConfig,
} from "../paseo/packages/server/src/server/agent/providers/omp/session-descriptor.ts";
import {
  listPiImportableSessions,
  readPiImportSessionConfig,
  type PiImportSessionConfig,
} from "../paseo/packages/server/src/server/agent/providers/pi/session-descriptor.ts";

const HEAD_BYTES = 64 * 1024;
const TAIL_BYTES = 256 * 1024;
const FULL_SCAN_LINE_LIMIT = 2_000;

// --- Baseline helpers (exact pre-optimization implementation) ---

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonRecord(line: string): Record<string, unknown> | null {
  if (!line) return null;
  try {
    const parsed = JSON.parse(line) as unknown;
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function readNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function normalizePromptPreview(text: string | null): string | null {
  const normalized = text?.trim().replace(/\s+/g, " ") ?? "";
  if (!normalized) return null;
  return normalized.length > 160 ? normalized.slice(0, 160) : normalized;
}

function parseDate(value: unknown): Date | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function extractMessageText(content: unknown): string | null {
  if (typeof content === "string") return content.trim() || null;
  if (!Array.isArray(content)) return null;
  const text = content
    .flatMap((part) =>
      isRecord(part) && part.type === "text" && typeof part.text === "string" ? [part.text] : [],
    )
    .join("\n\n")
    .trim();
  return text || null;
}

function buildModelId(provider: unknown, modelId: unknown): string | null {
  const providerName = readNonEmptyString(provider);
  const modelName = readNonEmptyString(modelId);
  if (!providerName || !modelName) return null;
  return `${providerName}/${modelName}`;
}

function readReadableSessionTitleFromPath(filePath: string): string | null {
  const stem = path.basename(filePath, ".jsonl").trim();
  if (!stem) return null;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}[-:]\d{2}[-:]\d{2}/u.test(stem)) return null;
  if (/^[0-9a-f]{8,}$/iu.test(stem)) return null;
  return stem;
}

async function walkJsonlFiles(root: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const files = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(root, entry.name);
      if (entry.isDirectory()) return await walkJsonlFiles(entryPath);
      return entry.isFile() && entry.name.endsWith(".jsonl") ? [entryPath] : [];
    }),
  );
  return files.flat();
}

async function baselineReadHeadChunk(filePath: string): Promise<string | null> {
  const handle = await open(filePath, "r").catch(() => null);
  if (!handle) return null;
  try {
    const buffer = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead <= 0) return null;
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close().catch(() => undefined);
  }
}

async function baselineReadTail(filePath: string): Promise<string> {
  const fileStats = await stat(filePath);
  const start = Math.max(0, fileStats.size - TAIL_BYTES);
  const length = fileStats.size - start;
  const handle = await open(filePath, "r");
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close().catch(() => undefined);
  }
}

async function baselineReadFileMtime(filePath: string): Promise<Date | null> {
  try {
    return (await stat(filePath)).mtime;
  } catch {
    return null;
  }
}

function baselineParseHeader(firstLine: string) {
  const entry = parseJsonRecord(firstLine);
  if (!entry || entry.type !== "session") return null;
  const sessionId = typeof entry.id === "string" ? entry.id : null;
  const cwd = typeof entry.cwd === "string" ? entry.cwd : null;
  if (!sessionId || !cwd) return null;
  return { sessionId, cwd, createdAt: parseDate(entry.timestamp) };
}

function baselineExtractModel(
  entry: Record<string, unknown>,
  allowCombined: boolean,
): string | null {
  if (entry.type === "model_change") {
    return (
      buildModelId(entry.provider, entry.modelId) ??
      (allowCombined ? readNonEmptyString(entry.model) : null)
    );
  }
  if (entry.type === "message" && isRecord(entry.message)) {
    return buildModelId(entry.message.provider, entry.message.model);
  }
  return null;
}

function baselineExtractThinking(entry: Record<string, unknown>): string | null {
  return entry.type === "thinking_level_change" ? readNonEmptyString(entry.thinkingLevel) : null;
}

function baselineParseHead(chunk: string, isOmp: boolean) {
  let title: string | null = null;
  let firstUserMessage: string | null = null;
  let model: string | null = null;
  let thinkingOptionId: string | null = null;
  let lineCount = 0;

  for (const rawLine of chunk.split(/\r?\n/u)) {
    lineCount += 1;
    const entry = parseJsonRecord(rawLine.trim());
    if (!entry) continue;
    if (entry.type === "session_info") {
      title = readNonEmptyString(entry.name) ?? title;
    }
    if (isOmp && entry.type === "title") {
      title = readNonEmptyString(entry.title) ?? title;
    }
    model = baselineExtractModel(entry, isOmp) ?? model;
    thinkingOptionId = baselineExtractThinking(entry) ?? thinkingOptionId;
    if (!firstUserMessage && entry.type === "message" && isRecord(entry.message)) {
      if (entry.message.role === "user") {
        firstUserMessage = extractMessageText(entry.message.content);
      }
    }
    if (title && firstUserMessage && model && thinkingOptionId) break;
    if (lineCount >= FULL_SCAN_LINE_LIMIT && firstUserMessage) break;
  }
  return { title, firstUserMessage, model, thinkingOptionId };
}

function baselineParseTail(tail: string, isOmp: boolean) {
  const lines = tail.split(/\r?\n/u);
  let title: string | null = null;
  let lastActivityAt: Date | null = null;
  let fallbackTimestamp: Date | null = null;
  let lastUserMessage: string | null = null;
  let model: string | null = null;
  let thinkingOptionId: string | null = null;

  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const entry = parseJsonRecord(lines[index]!.trim());
    if (!entry) continue;
    if (!title && entry.type === "session_info") {
      title = readNonEmptyString(entry.name);
    }
    if (isOmp && !title && entry.type === "title") {
      title = readNonEmptyString(entry.title);
    }
    if (!model) model = baselineExtractModel(entry, isOmp);
    if (!thinkingOptionId) thinkingOptionId = baselineExtractThinking(entry);
    const entryTimestamp = parseDate(entry.timestamp);
    if (!fallbackTimestamp && entryTimestamp) fallbackTimestamp = entryTimestamp;
    if (entry.type !== "message") continue;
    if (!lastActivityAt && entryTimestamp) lastActivityAt = entryTimestamp;
    if (!lastUserMessage && isRecord(entry.message) && entry.message.role === "user") {
      lastUserMessage = extractMessageText(entry.message.content);
    }
  }
  return {
    title,
    lastActivityAt: lastActivityAt ?? fallbackTimestamp,
    lastUserMessage,
    model,
    thinkingOptionId,
  };
}

async function baselineReadDescriptor(filePath: string, isOmp: boolean) {
  const headChunk = await baselineReadHeadChunk(filePath);
  if (!headChunk) return null;
  let header = null;
  if (isOmp) {
    for (const line of headChunk.split(/\r?\n/u)) {
      header = baselineParseHeader(line.trim());
      if (header) break;
    }
  } else {
    header = baselineParseHeader(headChunk.split(/\r?\n/u, 1)[0]?.trim() ?? "");
  }
  if (!header) return null;

  const tail = await baselineReadTail(filePath).catch(() => "");
  const tailInfo = baselineParseTail(tail, isOmp);
  const headInfo = baselineParseHead(headChunk, isOmp);
  const title = isOmp
    ? (tailInfo.title ??
      headInfo.title ??
      readReadableSessionTitleFromPath(filePath) ??
      headInfo.firstUserMessage)
    : (tailInfo.title ?? headInfo.title ?? headInfo.firstUserMessage);
  const model = tailInfo.model ?? headInfo.model;
  const thinkingOptionId = tailInfo.thinkingOptionId ?? headInfo.thinkingOptionId;
  const lastActivityAt =
    tailInfo.lastActivityAt ??
    (await baselineReadFileMtime(filePath)) ??
    header.createdAt ??
    new Date(0);

  return {
    cwd: header.cwd,
    title,
    firstUserMessage: headInfo.firstUserMessage,
    lastUserMessage: tailInfo.lastUserMessage,
    lastActivityAt,
    model,
    thinkingOptionId,
  };
}

async function baselineListSessions(
  sessionDir: string,
  limit: number,
  isOmp: boolean,
): Promise<ImportableProviderSession[]> {
  const files = await walkJsonlFiles(sessionDir);
  const ranked = (
    await Promise.all(
      files.map(async (file) => {
        const mtime = await baselineReadFileMtime(file);
        return mtime ? { file, mtime } : null;
      }),
    )
  )
    .filter((entry): entry is { file: string; mtime: Date } => entry !== null)
    .sort((left, right) => right.mtime.getTime() - left.mtime.getTime());

  const sessions: ImportableProviderSession[] = [];
  for (const entry of ranked) {
    const descriptor = await baselineReadDescriptor(entry.file, isOmp);
    if (!descriptor) continue;
    sessions.push({
      providerHandleId: entry.file,
      cwd: descriptor.cwd,
      title: descriptor.title,
      firstPromptPreview: normalizePromptPreview(descriptor.firstUserMessage),
      lastPromptPreview: normalizePromptPreview(
        descriptor.lastUserMessage ?? descriptor.firstUserMessage,
      ),
      lastActivityAt: descriptor.lastActivityAt,
    });
    if (sessions.length >= limit) break;
  }
  return sessions.sort(
    (left, right) => right.lastActivityAt.getTime() - left.lastActivityAt.getTime(),
  );
}

async function baselineReadConfig(
  filePath: string,
  isOmp: boolean,
): Promise<PiImportSessionConfig | OmpImportSessionConfig> {
  const descriptor = await baselineReadDescriptor(filePath, isOmp);
  if (!descriptor) return {};
  return {
    ...(descriptor.model ? { model: descriptor.model } : {}),
    ...(descriptor.thinkingOptionId ? { thinkingOptionId: descriptor.thinkingOptionId } : {}),
  };
}

// --- Fixture generator (50 Pi + 50 OMP realistic sessions) ---

function makeToolOutput(seed: number, bytes: number): string {
  const chunk = `[line ${seed}] src/server/agent/providers/session.ts:42 ok {"role":"toolResult","user":"demo"} café 🚀\n`;
  return chunk.repeat(Math.max(1, Math.ceil(bytes / chunk.length))).slice(0, bytes);
}

async function generateDataset(root: string) {
  const piDir = path.join(root, "pi-sessions");
  const ompDir = path.join(root, "omp-sessions");
  const cwd = path.join(root, "workspace");
  await mkdir(path.join(piDir, "project"), { recursive: true });
  await mkdir(path.join(ompDir, "project"), { recursive: true });

  const piFiles: string[] = [];
  const ompFiles: string[] = [];
  const baseTime = Date.parse("2026-06-01T00:00:00.000Z");

  for (let i = 0; i < 50; i += 1) {
    const isLarge = i % 2 === 0; // 25 small (<= 32 KiB) + 25 large (~1 MB with giant toolResult rows)
    const eol = i % 5 === 0 ? "\r\n" : "\n";
    const ts = (offsetSec: number) =>
      new Date(baseTime + (i * 1000 + offsetSec) * 1000).toISOString();

    // Pi session
    const piFile = path.join(
      piDir,
      "project",
      `2026-06-01T00-00-${String(i).padStart(2, "0")}-000Z_pi-${i}.jsonl`,
    );
    const piRows: unknown[] = [
      { type: "session", version: 3, id: `pi-${i}`, timestamp: ts(0), cwd },
      { type: "model_change", timestamp: ts(1), provider: "anthropic", modelId: `claude-${i}` },
      {
        type: "thinking_level_change",
        timestamp: ts(2),
        thinkingLevel: i % 3 === 0 ? "high" : "medium",
      },
      {
        type: "message",
        timestamp: ts(3),
        message: { role: "user", content: [{ type: "text", text: `Pi prompt #${i} こんにちは` }] },
      },
    ];
    if (isLarge) {
      // ~1 MB total with 16 giant ~60 KB toolResult rows (multiple in the 256 KiB tail)
      const toolText = makeToolOutput(i, 60 * 1024);
      for (let t = 0; t < 13; t += 1) {
        piRows.push({
          type: "message",
          id: `tr-${t}`,
          timestamp: ts(10 + t),
          message: {
            role: "toolResult",
            toolCallId: `tc-${t}`,
            toolName: "bash",
            content: [{ type: "text", text: toolText }],
          },
        });
      }
      piRows.push(
        {
          type: "message",
          id: "last-user",
          timestamp: ts(40),
          message: { role: "user", content: `Pi follow-up #${i} 🚀` },
        },
        {
          type: "message",
          id: "last-assistant",
          timestamp: ts(41),
          message: {
            role: "assistant",
            provider: "openrouter",
            model: `sonnet-${i}`,
            content: [{ type: "text", text: "Done." }],
          },
        },
      );
      for (let t = 0; t < 3; t += 1) {
        piRows.push({
          type: "message",
          id: `tr-tail-${t}`,
          timestamp: ts(50 + t),
          message: {
            role: "toolResult",
            toolCallId: `tc-tail-${t}`,
            toolName: "read",
            content: [{ type: "text", text: toolText }],
          },
        });
      }
      if (i % 4 !== 0) {
        piRows.push({
          type: "message",
          id: "final-assistant",
          timestamp: ts(60),
          message: {
            role: "assistant",
            provider: "openrouter",
            model: `sonnet-${i}`,
            content: [{ type: "text", text: "Completed tool execution and verified output." }],
          },
        });
      }
    } else {
      piRows.push(
        {
          type: "message",
          timestamp: ts(10),
          message: { role: "assistant", content: [{ type: "text", text: "Working on it." }] },
        },
        {
          type: "message",
          timestamp: ts(11),
          message: { role: "user", content: `Pi small follow-up #${i}` },
        },
      );
      if (i % 3 === 0) {
        piRows.push({ type: "session_info", timestamp: ts(12), name: `Pi Session ${i}` });
      }
    }
    await writeFile(piFile, `${piRows.map((r) => JSON.stringify(r)).join(eol)}${eol}`, "utf8");
    const piMtime = new Date(baseTime + (i + 1) * 60_000);
    await utimes(piFile, piMtime, piMtime);
    piFiles.push(piFile);

    // OMP session
    const ompFile = path.join(
      ompDir,
      "project",
      `2026-06-01T00-00-${String(i).padStart(2, "0")}-000Z_omp-${i}.jsonl`,
    );
    const ompRows: unknown[] = [
      { type: "title", timestamp: ts(0), title: i % 4 === 0 ? `OMP Title ${i} ✨` : "" },
      { type: "session", version: 3, id: `omp-${i}`, timestamp: ts(1), cwd },
      { type: "model_change", timestamp: ts(2), model: `openai-codex/gpt-5.${i % 3}` },
      {
        type: "thinking_level_change",
        timestamp: ts(3),
        thinkingLevel: i % 2 === 0 ? "high" : "low",
      },
      {
        type: "message",
        timestamp: ts(4),
        message: { role: "user", content: [{ type: "text", text: `OMP prompt #${i} café` }] },
      },
    ];
    if (isLarge) {
      const toolText = makeToolOutput(i + 100, 60 * 1024);
      for (let t = 0; t < 13; t += 1) {
        ompRows.push({
          type: "message",
          id: `tr-${t}`,
          timestamp: ts(10 + t),
          message: {
            role: "toolResult",
            toolCallId: `tc-${t}`,
            toolName: "bash",
            content: [{ type: "text", text: toolText }],
          },
        });
      }
      ompRows.push(
        {
          type: "message",
          id: "last-user",
          timestamp: ts(40),
          message: { role: "user", content: `OMP follow-up #${i} 🏁` },
        },
        {
          type: "model_change",
          id: "model-tail",
          timestamp: ts(41),
          model: `google/gemini-2.5-pro-${i}`,
        },
      );
      for (let t = 0; t < 3; t += 1) {
        ompRows.push({
          type: "message",
          id: `tr-tail-${t}`,
          timestamp: ts(50 + t),
          message: {
            role: "toolResult",
            toolCallId: `tc-tail-${t}`,
            toolName: "read",
            content: [{ type: "text", text: toolText }],
          },
        });
      }
      if (i % 4 !== 0) {
        ompRows.push({
          type: "message",
          id: "final-assistant",
          timestamp: ts(60),
          message: {
            role: "assistant",
            provider: "google",
            model: `gemini-2.5-pro-${i}`,
            content: [{ type: "text", text: "Completed tool execution and verified output." }],
          },
        });
      }
    } else {
      ompRows.push(
        {
          type: "message",
          timestamp: ts(10),
          message: { role: "assistant", content: [{ type: "text", text: "Completed." }] },
        },
        {
          type: "message",
          timestamp: ts(11),
          message: { role: "user", content: `OMP small follow-up #${i}` },
        },
      );
    }
    await writeFile(ompFile, `${ompRows.map((r) => JSON.stringify(r)).join(eol)}${eol}`, "utf8");
    const ompMtime = new Date(baseTime + (i + 1) * 60_000);
    await utimes(ompFile, ompMtime, ompMtime);
    ompFiles.push(ompFile);
  }

  return { piDir, ompDir, piFiles, ompFiles };
}

function summarize(samples: number[]) {
  const sorted = samples.slice().sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  const mean = samples.reduce((acc, v) => acc + v, 0) / samples.length;
  return { median, mean, min: sorted[0]!, max: sorted[sorted.length - 1]! };
}

async function runPaired(
  label: string,
  baselineFn: () => Promise<unknown>,
  optimizedFn: () => Promise<unknown>,
  warmupRounds = 3,
  measuredRounds = 15,
) {
  for (let i = 0; i < warmupRounds; i += 1) {
    await baselineFn();
    await optimizedFn();
  }

  const baseTimes: number[] = [];
  const optTimes: number[] = [];

  for (let r = 0; r < measuredRounds; r += 1) {
    if (r % 2 === 0) {
      const t0 = performance.now();
      await baselineFn();
      baseTimes.push(performance.now() - t0);

      const t1 = performance.now();
      await optimizedFn();
      optTimes.push(performance.now() - t1);
    } else {
      const t1 = performance.now();
      await optimizedFn();
      optTimes.push(performance.now() - t1);

      const t0 = performance.now();
      await baselineFn();
      baseTimes.push(performance.now() - t0);
    }
  }

  const b = summarize(baseTimes);
  const o = summarize(optTimes);
  const speedup = b.median / o.median;
  console.log(
    `${label}:\n` +
      `  baseline : median ${b.median.toFixed(2)} ms (mean ${b.mean.toFixed(2)} ms, min ${b.min.toFixed(2)} ms, max ${b.max.toFixed(2)} ms)\n` +
      `  optimized: median ${o.median.toFixed(2)} ms (mean ${o.mean.toFixed(2)} ms, min ${o.min.toFixed(2)} ms, max ${o.max.toFixed(2)} ms)\n` +
      `  speedup  : ${speedup.toFixed(2)}x`,
  );
}

async function main() {
  const root = await mkdtemp(path.join(tmpdir(), "paseo-bench-pi-omp-sess-desc-"));
  try {
    const { piDir, ompDir, piFiles, ompFiles } = await generateDataset(root);

    // 1. Strict equivalence assertions across all 50 Pi + 50 OMP files
    const [basePiList, optPiList] = await Promise.all([
      baselineListSessions(piDir, 50, false),
      listPiImportableSessions({ sessionDir: piDir, limit: 50 }),
    ]);
    assert.deepEqual(optPiList, basePiList, "Pi listImportableSessions mismatch");

    const [baseOmpList, optOmpList] = await Promise.all([
      baselineListSessions(ompDir, 50, true),
      listOmpImportableSessions({ sessionDir: ompDir, limit: 50 }),
    ]);
    assert.deepEqual(optOmpList, baseOmpList, "OMP listImportableSessions mismatch");

    for (const file of piFiles) {
      const baseCfg = await baselineReadConfig(file, false);
      const optCfg = await readPiImportSessionConfig(file);
      assert.deepEqual(optCfg, baseCfg, `Pi config mismatch for ${file}`);
    }
    for (const file of ompFiles) {
      const baseCfg = await baselineReadConfig(file, true);
      const optCfg = await readOmpImportSessionConfig(file);
      assert.deepEqual(optCfg, baseCfg, `OMP config mismatch for ${file}`);
    }
    console.log("Equivalence check PASSED (50 Pi + 50 OMP list + config assertions).");

    // 2. Paired benchmarks
    await runPaired(
      "Pi listPiImportableSessions (50 files: 25 small + 25 ~1 MB)",
      () => baselineListSessions(piDir, 50, false),
      () => listPiImportableSessions({ sessionDir: piDir, limit: 50 }),
    );
    await runPaired(
      "OMP listOmpImportableSessions (50 files: 25 small + 25 ~1 MB)",
      () => baselineListSessions(ompDir, 50, true),
      () => listOmpImportableSessions({ sessionDir: ompDir, limit: 50 }),
    );
    await runPaired(
      "Combined Pi + OMP (100 files: 50 small + 50 ~1 MB)",
      async () => {
        await baselineListSessions(piDir, 50, false);
        await baselineListSessions(ompDir, 50, true);
      },
      async () => {
        await listPiImportableSessions({ sessionDir: piDir, limit: 50 });
        await listOmpImportableSessions({ sessionDir: ompDir, limit: 50 });
      },
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

await main();
