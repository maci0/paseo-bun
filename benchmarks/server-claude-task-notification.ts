import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { z } from "../paseo/node_modules/zod/index.js";
import {
  assignTaskNotificationReplayIds,
  isTaskNotificationUserContent,
  mapTaskNotificationSystemRecordToToolCall,
  mapTaskNotificationUserContentToToolCall,
  readTaskNotificationOutcomeFromHistoryRecord,
  readTaskNotificationToolUseIdFromHistoryRecord,
} from "../paseo/packages/server/src/server/agent/providers/claude/task-notification-tool-call.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation (Zod-based)
// ---------------------------------------------------------------------------

const BASELINE_MARKER = "<task-notification>";
const BASELINE_TAG_NAME_PATTERN = /[.*+?^${}()|[\]\\]/g;

const BaselineOptionalNonEmptyTrimmedStringSchema = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() : value),
  z.string().min(1).optional(),
);

const BaselineTaskNotificationEnvelopeSchema = z.object({
  notificationId: z.string().optional(),
  messageId: z.string().nullable(),
  taskIds: z.array(z.string()),
  toolUseId: z.string().nullable(),
  status: z.string().nullable(),
  summary: z.string().nullable(),
  outputFile: z.string().nullable(),
  rawText: z.string().nullable(),
});

const BaselineTaskNotificationUserContentBlockSchema = z
  .object({
    text: z.string().optional(),
    input: z.string().optional(),
  })
  .passthrough();

const BaselineTaskNotificationUserContentSchema = z.union([
  z.string(),
  z.array(BaselineTaskNotificationUserContentBlockSchema),
]);

const BaselineTaskNotificationHistoryRecordSchema = z
  .object({
    notificationId: z.string().optional(),
    type: z.string().optional(),
    operation: z.string().optional(),
    subtype: z.string().optional(),
    uuid: z.string().optional(),
    message_id: z.string().optional(),
    task_id: z.string().optional(),
    tool_use_id: z.string().optional(),
    origin: z
      .object({ kind: z.literal("task-notification") })
      .optional()
      .catch(undefined),
    status: z.string().optional(),
    summary: z.string().optional(),
    output_file: z.string().optional(),
    content: z.string().optional(),
    message: z.object({ content: z.unknown().optional() }).passthrough().optional(),
  })
  .passthrough();

const BaselineMapInputSchema = z.object({
  content: z.unknown(),
  messageId: z.string().optional().nullable(),
  notificationId: z.string().optional(),
});

type BaselineEnvelope = z.infer<typeof BaselineTaskNotificationEnvelopeSchema>;
type BaselineUserContent = z.infer<typeof BaselineTaskNotificationUserContentSchema>;
type BaselineHistoryRecord = z.infer<typeof BaselineTaskNotificationHistoryRecordSchema>;

function baselineToNonEmptyString(value: unknown): string | null {
  const parsed = BaselineOptionalNonEmptyTrimmedStringSchema.safeParse(value);
  if (!parsed.success) {
    return null;
  }
  return parsed.data ?? null;
}

function baselineCollectUserContentParts(content: BaselineUserContent): string[] {
  if (typeof content === "string") {
    const normalized = baselineToNonEmptyString(content);
    return normalized ? [normalized] : [];
  }
  const parts: string[] = [];
  for (const block of content) {
    const text = baselineToNonEmptyString(block.text);
    if (text) parts.push(text);
    const input = baselineToNonEmptyString(block.input);
    if (input) parts.push(input);
  }
  return parts;
}

function baselineExtractUserContentText(content: unknown): string | null {
  const parsed = BaselineTaskNotificationUserContentSchema.safeParse(content);
  if (!parsed.success) return null;
  const parts = baselineCollectUserContentParts(parsed.data);
  if (parts.length === 0) return null;
  return parts.join("\n\n");
}

const BASELINE_TAG_PATTERNS = new Map(
  ["tool-use-id", "tool_use_id", "status", "summary", "output-file", "output_file"].map((tag) => [
    tag,
    new RegExp(
      `<${tag.replace(BASELINE_TAG_NAME_PATTERN, "\\$&")}>\\s*([\\s\\S]*?)\\s*</${tag.replace(BASELINE_TAG_NAME_PATTERN, "\\$&")}>`,
      "i",
    ),
  ]),
);

function baselineReadTag(text: string, tagName: string): string | null {
  let pattern = BASELINE_TAG_PATTERNS.get(tagName);
  if (!pattern) {
    const escaped = tagName.replace(BASELINE_TAG_NAME_PATTERN, "\\$&");
    pattern = new RegExp(`<${escaped}>\\s*([\\s\\S]*?)\\s*</${escaped}>`, "i");
    BASELINE_TAG_PATTERNS.set(tagName, pattern);
  }
  const match = text.match(pattern);
  if (!match) return null;
  return baselineToNonEmptyString(match[1]);
}

function baselineReadTaskIds(rawText: string | null, structuredTaskId?: string): string[] {
  const taskIds: string[] = [];
  const taskId = baselineToNonEmptyString(structuredTaskId);
  if (taskId) taskIds.push(taskId);
  if (rawText) {
    for (const match of rawText.matchAll(/<task-id>([\s\S]*?)<\/task-id>/gi)) {
      const taggedTaskId = baselineToNonEmptyString(match[1]);
      if (taggedTaskId) taskIds.push(taggedTaskId);
    }
  }
  return [...new Set(taskIds)];
}

function baselineIsTaskNotificationUserContent(content: unknown): boolean {
  const rawText = baselineExtractUserContentText(content);
  return Boolean(rawText && rawText.includes(BASELINE_MARKER));
}

function baselineParseUserContent(input: unknown): BaselineEnvelope | null {
  const parsedInput = BaselineMapInputSchema.safeParse(input);
  if (!parsedInput.success) return null;
  const rawText = baselineExtractUserContentText(parsedInput.data.content);
  if (!rawText || !rawText.includes(BASELINE_MARKER)) return null;
  return BaselineTaskNotificationEnvelopeSchema.parse({
    notificationId: parsedInput.data.notificationId,
    messageId: baselineToNonEmptyString(parsedInput.data.messageId),
    taskIds: baselineReadTaskIds(rawText),
    toolUseId: baselineReadTag(rawText, "tool-use-id") ?? baselineReadTag(rawText, "tool_use_id"),
    status: baselineReadTag(rawText, "status"),
    summary: baselineReadTag(rawText, "summary"),
    outputFile: baselineReadTag(rawText, "output-file") ?? baselineReadTag(rawText, "output_file"),
    rawText,
  });
}

function baselineParseSystemRecord(record: unknown): BaselineEnvelope | null {
  const parsedRecord = BaselineTaskNotificationHistoryRecordSchema.safeParse(record);
  if (!parsedRecord.success) return null;
  const systemRecord: BaselineHistoryRecord = parsedRecord.data;
  const isSystem = systemRecord.type === "system" && systemRecord.subtype === "task_notification";
  const isQueued =
    systemRecord.type === "queue-operation" &&
    baselineIsTaskNotificationUserContent(systemRecord.content);
  if (!isSystem && !isQueued) return null;
  const rawText = baselineToNonEmptyString(systemRecord.content);
  return BaselineTaskNotificationEnvelopeSchema.parse({
    notificationId: systemRecord.notificationId,
    messageId:
      baselineToNonEmptyString(systemRecord.uuid) ??
      baselineToNonEmptyString(systemRecord.message_id),
    taskIds: baselineReadTaskIds(rawText, systemRecord.task_id),
    toolUseId:
      baselineToNonEmptyString(systemRecord.tool_use_id) ??
      (rawText
        ? (baselineReadTag(rawText, "tool-use-id") ?? baselineReadTag(rawText, "tool_use_id"))
        : null),
    status:
      baselineToNonEmptyString(systemRecord.status) ??
      (rawText ? baselineReadTag(rawText, "status") : null),
    summary:
      baselineToNonEmptyString(systemRecord.summary) ??
      (rawText ? baselineReadTag(rawText, "summary") : null),
    outputFile:
      baselineToNonEmptyString(systemRecord.output_file) ??
      (rawText
        ? (baselineReadTag(rawText, "output-file") ?? baselineReadTag(rawText, "output_file"))
        : null),
    rawText,
  });
}

function baselineSignature(envelope: BaselineEnvelope): string {
  const remainder = (envelope.rawText ?? "")
    .replace(/<\/?task-notification>/gi, "")
    .replace(
      /<(task-id|tool-use-id|tool_use_id|status|summary|output-file|output_file)>[\s\S]*?<\/\1>/gi,
      "",
    )
    .trim();
  return createHash("sha1")
    .update(
      JSON.stringify([
        envelope.taskIds.length > 1 ? envelope.taskIds : (envelope.taskIds[0] ?? null),
        envelope.toolUseId,
        envelope.status,
        envelope.summary,
        envelope.outputFile,
        remainder,
      ]),
    )
    .digest("hex");
}

async function* baselineAssignReplayIds<T>(entries: AsyncIterable<T>): AsyncGenerator<T> {
  const occurrences = new Map<string, Map<string, number>>();
  for await (const entry of entries) {
    const record = BaselineTaskNotificationHistoryRecordSchema.safeParse(entry);
    if (!record.success) {
      yield entry;
      continue;
    }
    const data = record.data;
    const envelope =
      data.type === "user"
        ? baselineParseUserContent({ content: data.message?.content })
        : baselineParseSystemRecord(data);
    if (!envelope?.taskIds.length || !data.type) {
      yield entry;
      continue;
    }
    const signature = baselineSignature(envelope);
    const source = data.type === "queue-operation" ? `queue-${data.operation}` : data.type;
    const counts = occurrences.get(signature) ?? new Map<string, number>();
    const occurrence = (counts.get(source) ?? 0) + 1;
    counts.set(source, occurrence);
    occurrences.set(signature, counts);
    yield { ...entry, notificationId: `task_notification_${signature}_${occurrence}` };
  }
}

function baselineReadOutcome(record: unknown): BaselineEnvelope | null {
  const parsedRecord = BaselineTaskNotificationHistoryRecordSchema.safeParse(record);
  if (!parsedRecord.success) return null;
  const entry = parsedRecord.data;
  if (entry.type === "user" && entry.origin?.kind !== "task-notification") return null;
  if (entry.type === "queue-operation") {
    const content = entry.content?.trim();
    if (!content?.startsWith(BASELINE_MARKER) || !content.endsWith("</task-notification>")) {
      return null;
    }
  }
  if (entry.type === "user" && entry.message) {
    return baselineParseUserContent({
      content: entry.message.content,
      messageId: entry.uuid ?? entry.message_id,
    });
  }
  return baselineParseSystemRecord(entry);
}

function baselineReadToolUseId(record: unknown): string | null {
  const parsedRecord = BaselineTaskNotificationHistoryRecordSchema.safeParse(record);
  if (!parsedRecord.success) return null;
  const entry = parsedRecord.data;
  const env =
    entry.type === "user" && entry.message
      ? baselineParseUserContent({
          content: entry.message.content,
          messageId: entry.uuid ?? entry.message_id,
        })
      : baselineParseSystemRecord(entry);
  return env?.toolUseId ?? null;
}

// ---------------------------------------------------------------------------
// Synthetic mixed Claude transcript dataset (25,000 records)
// ---------------------------------------------------------------------------

const RECORD_COUNT = 25_000;

function buildDataset(count: number): unknown[] {
  const records: unknown[] = Array.from({ length: count });
  for (let i = 0; i < count; i++) {
    const mod = i % 200;
    if (mod < 110) {
      // 55% assistant messages
      records[i] = {
        type: "assistant",
        uuid: `asst-${i}`,
        timestamp: "2026-12-13T05:00:00.000Z",
        message: {
          role: "assistant",
          content: [
            { type: "text", text: `Inspecting file ${i} and planning edits.` },
            {
              type: "tool_use",
              id: `tu-${i}`,
              name: "Read",
              input: { file_path: `/tmp/f${i}.ts` },
            },
          ],
        },
      };
    } else if (mod < 160) {
      // 25% progress records
      records[i] = {
        type: "progress",
        uuid: `prog-${i}`,
        data: { type: "hook_progress", hookEvent: "PostToolUse", index: i },
      };
    } else if (mod < 190) {
      // 15% ordinary user / tool_result records
      if (mod % 2 === 0) {
        records[i] = {
          type: "user",
          uuid: `usr-${i}`,
          message: {
            role: "user",
            content: [
              {
                type: "tool_result",
                tool_use_id: `tu-${i - 1}`,
                content: `Line 1 of output for call ${i}\nLine 2 of output`,
              },
            ],
          },
        };
      } else {
        records[i] = {
          type: "user",
          uuid: `usr-${i}`,
          message: {
            role: "user",
            content: [
              { type: "text", text: `Please check the test results for step ${i}.` },
              { type: "text", text: `Additional context block ${i}.` },
            ],
          },
        };
      }
    } else if (mod < 196) {
      // 3% non-task system / queue-operation bookkeeping
      records[i] =
        mod % 2 === 0
          ? { type: "system", subtype: "init", uuid: `sys-init-${i}`, cwd: "/workspace" }
          : {
              type: "queue-operation",
              operation: "enqueue",
              content: `Ordinary queued user prompt ${i}`,
            };
    } else if (mod === 196) {
      // 0.5% user task notification
      const taskIdx = Math.floor(i / 200) % 5;
      records[i] = {
        type: "user",
        uuid: `notif-u-${i}`,
        origin: { kind: "task-notification" },
        message: {
          content: `<task-notification>\n<task-id>bg-${taskIdx}</task-id>\n<tool-use-id>tu-bg-${taskIdx}</tool-use-id>\n<status>completed</status>\n<summary>Background job ${taskIdx} done</summary>\n<output-file>/tmp/bg-${taskIdx}.log</output-file>\n</task-notification>`,
        },
        passthroughMeta: i,
      };
    } else if (mod === 197) {
      // 0.5% queue-operation task notification
      const taskIdx = Math.floor(i / 200) % 5;
      records[i] = {
        type: "queue-operation",
        operation: "enqueue",
        uuid: `notif-q-${i}`,
        content: `<task-notification>\n<task-id>bg-${taskIdx}</task-id>\n<tool-use-id>tu-bg-${taskIdx}</tool-use-id>\n<status>completed</status>\n<summary>Background job ${taskIdx} done</summary>\n<output-file>/tmp/bg-${taskIdx}.log</output-file>\n</task-notification>`,
      };
    } else if (mod === 198) {
      // 0.5% structured system task notification
      const taskIdx = Math.floor(i / 200) % 5;
      records[i] = {
        type: "system",
        subtype: "task_notification",
        uuid: `notif-s-${i}`,
        task_id: `bg-${taskIdx}`,
        tool_use_id: `tu-bg-${taskIdx}`,
        status: taskIdx % 2 === 0 ? "completed" : "failed",
        summary: `Background job ${taskIdx} done`,
        output_file: `/tmp/bg-${taskIdx}.log`,
      };
    } else {
      // 0.5% malformed / edge records
      if (i % 3 === 0) {
        records[i] = {
          type: "user",
          uuid: 12345,
          message: {
            content: "<task-notification><task-id>bad-1</task-id></task-notification>",
          },
        };
      } else if (i % 3 === 1) {
        records[i] = {
          type: "user",
          uuid: `bad-arr-${i}`,
          message: {
            content: [
              {
                type: "text",
                text: "<task-notification><task-id>bad-2</task-id></task-notification>",
              },
              { type: "tool_use", input: { cmd: "echo" } },
            ],
          },
        };
      } else {
        records[i] = null;
      }
    }
  }
  return records;
}

async function* iterateRecords<T>(items: readonly T[]): AsyncGenerator<T> {
  for (let i = 0; i < items.length; i++) {
    yield items[i]!;
  }
}

async function drain<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) {
    out.push(item);
  }
  return out;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

async function main() {
  const dataset = buildDataset(RECORD_COUNT);
  const userInputs = dataset.map((entry, idx) => {
    const rec = entry as { message?: { content?: unknown }; uuid?: string } | null;
    return {
      content: rec?.message?.content,
      messageId: typeof rec?.uuid === "string" ? rec.uuid : `msg-${idx}`,
    };
  });

  // 1. Strict correctness equivalence checks
  const baselineReplay = await drain(baselineAssignReplayIds(iterateRecords(dataset)));
  const optimizedReplay = await drain(assignTaskNotificationReplayIds(iterateRecords(dataset)));
  assert.deepEqual(optimizedReplay, baselineReplay, "assignTaskNotificationReplayIds mismatch");

  for (let i = 0; i < dataset.length; i++) {
    const entry = dataset[i];
    assert.deepEqual(
      readTaskNotificationOutcomeFromHistoryRecord(entry),
      baselineReadOutcome(entry),
      `readTaskNotificationOutcomeFromHistoryRecord mismatch at index ${i}`,
    );
    assert.equal(
      readTaskNotificationToolUseIdFromHistoryRecord(entry),
      baselineReadToolUseId(entry),
      `readTaskNotificationToolUseIdFromHistoryRecord mismatch at index ${i}`,
    );
    const ui = userInputs[i]!;
    assert.equal(
      isTaskNotificationUserContent(ui.content),
      baselineIsTaskNotificationUserContent(ui.content),
      `isTaskNotificationUserContent mismatch at index ${i}`,
    );
    const optToolCall = mapTaskNotificationUserContentToToolCall(ui);
    const baseEnv = baselineParseUserContent(ui);
    assert.equal(
      optToolCall !== null,
      baseEnv !== null,
      `mapTaskNotificationUserContentToToolCall presence mismatch at index ${i}`,
    );
    const optSysToolCall = mapTaskNotificationSystemRecordToToolCall(entry);
    const baseSysEnv = baselineParseSystemRecord(entry);
    assert.equal(
      optSysToolCall !== null,
      baseSysEnv !== null,
      `mapTaskNotificationSystemRecordToToolCall presence mismatch at index ${i}`,
    );
  }

  console.log(
    `Equivalence verified across ${RECORD_COUNT.toLocaleString()} mixed transcript records.`,
  );

  const WARMUP = 2;
  const RUNS = 7;

  // Benchmark 1: assignTaskNotificationReplayIds
  for (let i = 0; i < WARMUP; i++) {
    await drain(baselineAssignReplayIds(iterateRecords(dataset)));
    await drain(assignTaskNotificationReplayIds(iterateRecords(dataset)));
  }
  const replayBaseMs: number[] = [];
  const replayOptMs: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const t0 = performance.now();
    const b = await drain(baselineAssignReplayIds(iterateRecords(dataset)));
    replayBaseMs.push(performance.now() - t0);
    assert.equal(b.length, RECORD_COUNT);

    const t1 = performance.now();
    const o = await drain(assignTaskNotificationReplayIds(iterateRecords(dataset)));
    replayOptMs.push(performance.now() - t1);
    assert.equal(o.length, RECORD_COUNT);
  }

  // Benchmark 2: mapTaskNotificationUserContentToToolCall
  for (let i = 0; i < WARMUP; i++) {
    for (let j = 0; j < userInputs.length; j++) {
      baselineParseUserContent(userInputs[j]);
      mapTaskNotificationUserContentToToolCall(userInputs[j]!);
    }
  }
  const userBaseMs: number[] = [];
  const userOptMs: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    let baseHits = 0;
    const t0 = performance.now();
    for (let j = 0; j < userInputs.length; j++) {
      if (baselineParseUserContent(userInputs[j]) !== null) baseHits++;
    }
    userBaseMs.push(performance.now() - t0);

    let optHits = 0;
    const t1 = performance.now();
    for (let j = 0; j < userInputs.length; j++) {
      if (mapTaskNotificationUserContentToToolCall(userInputs[j]!) !== null) optHits++;
    }
    userOptMs.push(performance.now() - t1);
    assert.equal(optHits, baseHits);
  }

  // Benchmark 3: readTaskNotificationOutcomeFromHistoryRecord
  for (let i = 0; i < WARMUP; i++) {
    for (let j = 0; j < dataset.length; j++) {
      baselineReadOutcome(dataset[j]);
      readTaskNotificationOutcomeFromHistoryRecord(dataset[j]);
    }
  }
  const outcomeBaseMs: number[] = [];
  const outcomeOptMs: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    let baseHits = 0;
    const t0 = performance.now();
    for (let j = 0; j < dataset.length; j++) {
      if (baselineReadOutcome(dataset[j]) !== null) baseHits++;
    }
    outcomeBaseMs.push(performance.now() - t0);

    let optHits = 0;
    const t1 = performance.now();
    for (let j = 0; j < dataset.length; j++) {
      if (readTaskNotificationOutcomeFromHistoryRecord(dataset[j]) !== null) optHits++;
    }
    outcomeOptMs.push(performance.now() - t1);
    assert.equal(optHits, baseHits);
  }

  const report = (label: string, base: number[], opt: number[]) => {
    const bMed = median(base);
    const oMed = median(opt);
    const speedup = bMed / oMed;
    console.log(
      `${label}: baseline=${bMed.toFixed(2)}ms optimized=${oMed.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
    );
  };

  report(`assignTaskNotificationReplayIds (${RECORD_COUNT})`, replayBaseMs, replayOptMs);
  report(`mapTaskNotificationUserContentToToolCall (${RECORD_COUNT})`, userBaseMs, userOptMs);
  report(
    `readTaskNotificationOutcomeFromHistoryRecord (${RECORD_COUNT})`,
    outcomeBaseMs,
    outcomeOptMs,
  );
}

await main();
