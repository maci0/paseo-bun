import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as fsPromises from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { performance } from "node:perf_hooks";
import {
  parseClaudeSessionDescriptor,
  readLastClaudeCustomTitle,
} from "../paseo/packages/server/src/server/agent/providers/claude/agent.ts";
import type { ImportableProviderSession } from "../paseo/packages/server/src/server/agent/agent-sdk-types.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementations
// ---------------------------------------------------------------------------

const CLAUDE_SESSION_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLAUDE_IMPORT_DESCRIPTOR_RECORD_PATTERN = /"type"\s*:\s*"(?:user|custom-title|ai-title)"/;
const CLAUDE_SESSION_ID_KEY_PATTERN = /"sessionId"\s*:/;
const CLAUDE_CWD_KEY_PATTERN = /"cwd"\s*:/;
const CLAUDE_CUSTOM_TITLE_TYPE = "custom-title";
const CLAUDE_CUSTOM_TITLE_NEEDLE = Buffer.from(`"${CLAUDE_CUSTOM_TITLE_TYPE}"`);
const CLAUDE_TITLE_SCAN_CHUNK_BYTES = 64 * 1024;

interface BaselineAccumulator {
  sessionId: string | null;
  hasFileSessionId: boolean;
  cwd: string | null;
  customTitle: string | null;
  aiTitle: string | null;
  firstPromptTitle: string | null;
  firstPromptPreview: string | null;
  lastPromptPreview: string | null;
}

function baselineToObjectRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function baselineNormalizeTitle(title: string | null): string | null {
  const normalized = title?.trim();
  return normalized ? normalized : null;
}

function baselineNormalizePreview(text: string): string | null {
  const normalized = text.trim().replace(/\s+/g, " ");
  if (!normalized) return null;
  return normalized.length > 160 ? normalized.slice(0, 160) : normalized;
}

function baselineExtractUserText(messageRaw: unknown): string | null {
  const message = baselineToObjectRecord(messageRaw);
  if (!message) return null;
  if (typeof message.content === "string") {
    const normalized = message.content.trim();
    return normalized || null;
  }
  if (Array.isArray(message.content)) {
    for (const block of message.content) {
      const rec = baselineToObjectRecord(block);
      if (rec && typeof rec.text === "string" && rec.text.trim()) {
        return rec.text.trim();
      }
    }
  }
  return null;
}

function baselineShouldParseLine(line: string, acc: BaselineAccumulator): boolean {
  return (
    CLAUDE_IMPORT_DESCRIPTOR_RECORD_PATTERN.test(line) ||
    (!acc.hasFileSessionId && CLAUDE_SESSION_ID_KEY_PATTERN.test(line)) ||
    (!acc.cwd && CLAUDE_CWD_KEY_PATTERN.test(line))
  );
}

async function baselineParseClaudeSessionDescriptor(
  filePath: string,
  mtime: Date,
  signal: AbortSignal,
): Promise<ImportableProviderSession | null> {
  const stem = path.basename(filePath, ".jsonl");
  const fileSessionId = CLAUDE_SESSION_UUID_PATTERN.test(stem) ? stem : null;
  const acc: BaselineAccumulator = {
    sessionId: fileSessionId,
    hasFileSessionId: fileSessionId !== null,
    cwd: null,
    customTitle: null,
    aiTitle: null,
    firstPromptTitle: null,
    firstPromptPreview: null,
    lastPromptPreview: null,
  };

  const record: Buffer[] = [];
  const stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024, signal });
  function applyRecord(): void {
    const line = Buffer.concat(record).toString("utf8");
    if (!line || !baselineShouldParseLine(line, acc)) return;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      return;
    }
    const obj = baselineToObjectRecord(entry);
    if (!obj || obj.isSidechain) return;
    if (!acc.hasFileSessionId && typeof obj.sessionId === "string" && obj.sessionId.trim()) {
      acc.sessionId = obj.sessionId;
    }
    if (!acc.cwd && typeof obj.cwd === "string") {
      acc.cwd = obj.cwd;
    }
    if (obj.type === "custom-title" && typeof obj.customTitle === "string") {
      acc.customTitle = baselineNormalizeTitle(obj.customTitle);
      return;
    }
    if (obj.type === "ai-title" && typeof obj.aiTitle === "string") {
      acc.aiTitle = baselineNormalizeTitle(obj.aiTitle);
      return;
    }
    if (obj.type === "user" && obj.message) {
      const text = baselineExtractUserText(obj.message);
      if (text) {
        acc.firstPromptTitle ??= text;
        const preview = baselineNormalizePreview(text);
        acc.firstPromptPreview ??= preview;
        acc.lastPromptPreview = preview;
      }
    }
  }
  try {
    for await (const chunk of stream) {
      signal.throwIfAborted();
      let start = 0;
      while (start < chunk.length) {
        const newline = chunk.indexOf(10, start);
        const end = newline === -1 ? chunk.length : newline;
        record.push(chunk.subarray(start, end));
        if (newline === -1) break;
        applyRecord();
        record.length = 0;
        start = newline + 1;
      }
    }
    if (record.length > 0) applyRecord();
  } finally {
    stream.destroy();
  }

  if (!acc.sessionId || !acc.cwd) return null;
  return {
    providerHandleId: acc.sessionId,
    cwd: acc.cwd,
    title:
      acc.customTitle ??
      acc.aiTitle ??
      baselineNormalizeTitle(acc.firstPromptTitle) ??
      `Claude session ${acc.sessionId.slice(0, 8)}`,
    firstPromptPreview: acc.firstPromptPreview,
    lastPromptPreview: acc.lastPromptPreview,
    lastActivityAt: mtime,
  };
}

function baselineReadCustomTitleFromRecord(record: Buffer): string | null {
  if (!record.includes(CLAUDE_CUSTOM_TITLE_NEEDLE)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(record.toString("utf8").trim());
  } catch {
    return null;
  }
  const entry = baselineToObjectRecord(parsed);
  if (!entry || entry.isSidechain || entry.type !== CLAUDE_CUSTOM_TITLE_TYPE) {
    return null;
  }
  return baselineNormalizeTitle(typeof entry.customTitle === "string" ? entry.customTitle : null);
}

async function baselineReadLastClaudeCustomTitle(filePath: string): Promise<string | null> {
  const handle = await fsPromises.open(filePath, "r");
  try {
    const stats = await handle.stat();
    let end = stats.size;
    let pieces: Buffer[] = [];
    while (end > 0) {
      const length = Math.min(CLAUDE_TITLE_SCAN_CHUNK_BYTES, end);
      const chunk = Buffer.alloc(length);
      await handle.read(chunk, 0, length, end - length);
      let recordEnd = chunk.length;
      for (
        let at = chunk.lastIndexOf(10);
        at >= 0;
        at = at === 0 ? -1 : chunk.lastIndexOf(10, at - 1)
      ) {
        pieces.push(chunk.subarray(at + 1, recordEnd));
        const record = Buffer.concat(pieces.toReversed());
        const title = baselineReadCustomTitleFromRecord(record);
        if (title) return title;
        pieces = [];
        recordEnd = at;
      }
      if (recordEnd > 0) pieces.push(chunk.subarray(0, recordEnd));
      end -= length;
    }
    return baselineReadCustomTitleFromRecord(Buffer.concat(pieces.toReversed()));
  } finally {
    await handle.close();
  }
}

// ---------------------------------------------------------------------------
// Realistic Claude JSONL transcript generator
// ---------------------------------------------------------------------------

function buildTranscript(
  targetBytes: number,
  sessionId: string,
  titlePlacement: "eof" | "middle",
): string {
  const lines: string[] = [];
  let bytes = 0;

  const push = (obj: unknown) => {
    const line = JSON.stringify(obj);
    lines.push(line);
    bytes += Buffer.byteLength(line, "utf8") + 1;
  };

  push({
    type: "user",
    sessionId,
    cwd: "/workspace/paseo-app",
    timestamp: "2026-12-01T10:00:00.000Z",
    message: {
      role: "user",
      content: "Investigate slow session descriptor scanning and optimize hot paths",
    },
  });

  const assistantTextBlock = "Analyzing transcript parsing and buffer allocation patterns. ".repeat(
    32,
  );
  const toolOutputBlock = "src/server/agent/providers/claude/agent.ts: line match output\n".repeat(
    45,
  );
  const imageBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4".repeat(2200); // ~123KB

  let step = 0;
  let insertedMiddleTitle = false;
  while (bytes < targetBytes) {
    if (titlePlacement === "middle" && !insertedMiddleTitle && bytes >= targetBytes * 0.5) {
      push({
        type: "custom-title",
        customTitle: "Session Descriptor Optimization — 日本語テスト",
      });
      insertedMiddleTitle = true;
    }

    if (step % 45 === 20) {
      // Occasional large base64 screenshot/image attachment in assistant/tool result
      push({
        type: "assistant",
        uuid: `msg-${step}`,
        message: {
          role: "assistant",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: "image/png", data: imageBase64 },
            },
          ],
        },
      });
    } else if (step % 30 === 15) {
      // Occasional follow-up user turn
      push({
        type: "user",
        uuid: `usr-${step}`,
        message: {
          role: "user",
          content: `Follow-up check #${step}: verify chunk boundary handling`,
        },
      });
    } else if (step % 3 === 0) {
      push({
        type: "assistant",
        uuid: `msg-${step}`,
        message: {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: `toolu_${step}`,
              name: "Read",
              input: { file_path: `/workspace/paseo-app/src/file_${step % 25}.ts`, limit: 200 },
            },
          ],
        },
      });
    } else if (step % 3 === 1) {
      push({
        type: "progress",
        uuid: `prog-${step}`,
        data: { output: toolOutputBlock },
      });
    } else {
      push({
        type: "assistant",
        uuid: `msg-${step}`,
        message: {
          role: "assistant",
          content: [{ type: "text", text: assistantTextBlock }],
        },
      });
    }
    step += 1;
  }

  if (titlePlacement === "eof") {
    push({
      type: "custom-title",
      customTitle: "Session Descriptor Optimization — EOF Title",
    });
  }

  return `${lines.join("\n")}\n`;
}

async function benchPairedAsync(
  baseFn: () => Promise<unknown>,
  optFn: () => Promise<unknown>,
  warmup: number,
  runs: number,
): Promise<{ baseMs: number; optMs: number }> {
  for (let i = 0; i < warmup; i += 1) {
    await baseFn();
    await optFn();
  }
  const baseSamples: number[] = [];
  const optSamples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    if (i % 2 === 0) {
      let start = performance.now();
      await baseFn();
      baseSamples.push(performance.now() - start);
      start = performance.now();
      await optFn();
      optSamples.push(performance.now() - start);
    } else {
      let start = performance.now();
      await optFn();
      optSamples.push(performance.now() - start);
      start = performance.now();
      await baseFn();
      baseSamples.push(performance.now() - start);
    }
  }
  baseSamples.sort((a, b) => a - b);
  optSamples.sort((a, b) => a - b);
  return {
    baseMs: baseSamples[Math.floor(baseSamples.length / 2)]!,
    optMs: optSamples[Math.floor(optSamples.length / 2)]!,
  };
}

async function main() {
  const tmpDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), "paseo-bench-claude-desc-"));
  try {
    const mtime = new Date("2026-12-13T07:00:00.000Z");
    const signal = new AbortController().signal;

    const fixtures: Array<{
      label: string;
      sizeLabel: string;
      filePath: string;
      bytes: number;
    }> = [];

    for (const [sizeLabel, targetBytes] of [
      ["2MB", 2 * 1024 * 1024],
      ["10MB", 10 * 1024 * 1024],
    ] as const) {
      for (const placement of ["eof", "middle"] as const) {
        const sessionId =
          placement === "eof"
            ? "11111111-2222-4333-8444-555555555555"
            : "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
        const subDir = path.join(tmpDir, `${sizeLabel}-${placement}`);
        await fsPromises.mkdir(subDir, { recursive: true });
        const filePath = path.join(subDir, `${sessionId}.jsonl`);
        const content = buildTranscript(targetBytes, sessionId, placement);
        await fsPromises.writeFile(filePath, content, "utf8");
        const stat = await fsPromises.stat(filePath);
        fixtures.push({
          label: `${sizeLabel} (${placement})`,
          sizeLabel,
          filePath,
          bytes: stat.size,
        });
      }
    }

    console.log("Server Claude Session Descriptor & Custom Title Benchmark (median ms)");
    console.log("=".repeat(98));

    for (const fixture of fixtures) {
      const mb = (fixture.bytes / (1024 * 1024)).toFixed(2);

      // 1. parseClaudeSessionDescriptor
      const expectedDesc = await baselineParseClaudeSessionDescriptor(
        fixture.filePath,
        mtime,
        signal,
      );
      const actualDesc = await parseClaudeSessionDescriptor(fixture.filePath, mtime, signal);
      assert.deepEqual(
        actualDesc,
        expectedDesc,
        `parseClaudeSessionDescriptor mismatch for ${fixture.label}`,
      );

      const runs = fixture.sizeLabel === "10MB" ? 9 : 15;
      const { baseMs: baseDescMs, optMs: optDescMs } = await benchPairedAsync(
        () => baselineParseClaudeSessionDescriptor(fixture.filePath, mtime, signal),
        () => parseClaudeSessionDescriptor(fixture.filePath, mtime, signal),
        2,
        runs,
      );
      const descSpeedup = baseDescMs / optDescMs;
      console.log(
        `${`parseDescriptor ${fixture.label} [${mb}MB]`.padEnd(44)} | base: ${baseDescMs
          .toFixed(2)
          .padStart(8)}ms | opt: ${optDescMs.toFixed(2).padStart(7)}ms | ${descSpeedup
          .toFixed(1)
          .padStart(6)}x`,
      );

      // 2. readLastClaudeCustomTitle
      const expectedTitle = await baselineReadLastClaudeCustomTitle(fixture.filePath);
      const actualTitle = await readLastClaudeCustomTitle(fixture.filePath);
      assert.deepEqual(
        actualTitle,
        expectedTitle,
        `readLastClaudeCustomTitle mismatch for ${fixture.label}`,
      );

      const titleRuns = fixture.sizeLabel === "10MB" ? 11 : 17;
      const { baseMs: baseTitleMs, optMs: optTitleMs } = await benchPairedAsync(
        () => baselineReadLastClaudeCustomTitle(fixture.filePath),
        () => readLastClaudeCustomTitle(fixture.filePath),
        2,
        titleRuns,
      );
      const titleSpeedup = baseTitleMs / optTitleMs;
      console.log(
        `${`readCustomTitle ${fixture.label} [${mb}MB]`.padEnd(44)} | base: ${baseTitleMs
          .toFixed(2)
          .padStart(8)}ms | opt: ${optTitleMs.toFixed(2).padStart(7)}ms | ${titleSpeedup
          .toFixed(1)
          .padStart(6)}x`,
      );
    }
  } finally {
    await fsPromises.rm(tmpDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
