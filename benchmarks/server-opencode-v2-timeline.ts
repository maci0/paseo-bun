import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import type {
  SessionMessageAssistant,
  SessionMessageAssistantTool,
  SessionMessageInfo,
} from "@opencode/client";
import type {
  AgentStreamEvent,
  AgentTimelineItem,
} from "../paseo/packages/server/src/server/agent/agent-sdk-types.ts";
import { mapOpencodeToolCall } from "../paseo/packages/server/src/server/agent/providers/opencode/tool-call-mapper.ts";
import { V2Timeline } from "../paseo/packages/server/src/server/agent/providers/opencode/v2/timeline.ts";

// Pre-optimization baseline implementation of V2Timeline's hot paths (delta, flushStreams, toolPart).
function baselineDetachedSuffix(text: string, start: number): string {
  return Buffer.from(text.slice(start), "utf16le").toString("utf16le");
}

function textPartKey(messageID: string, part: "text" | "reasoning", ordinal: number): string {
  return `${messageID}:${part}:${ordinal}`;
}

interface TextPartIdentity {
  assistantMessageID: string;
  type: "text" | "reasoning";
  ordinal: number;
}

interface TextPartDelta extends TextPartIdentity {
  delta: string;
}

function splitToolContent(state: SessionMessageAssistantTool["state"]): {
  output: string | undefined;
} {
  if (!("content" in state) || !state.content) return { output: undefined };
  const output = state.content
    .map((part) => {
      if (part.type === "text") return part.text;
      if (!part.uri.startsWith("data:image/")) return part.uri;
      return "[image]";
    })
    .join("\n");
  return { output };
}

class BaselineV2Timeline {
  private readonly content = new Map<string, string>();
  private readonly streams = new Map<string, { part: TextPartIdentity; text: string }>();
  private readonly snapshotAssistants = new Set<string>();
  private readonly settledAssistants = new Set<string>();

  startPart(part: TextPartIdentity) {
    if (this.settledAssistants.has(part.assistantMessageID)) return;
    this.streams.set(textPartKey(part.assistantMessageID, part.type, part.ordinal), {
      part,
      text: "",
    });
  }

  bufferDelta(event: TextPartDelta): boolean {
    if (this.settledAssistants.has(event.assistantMessageID)) return false;
    const key = textPartKey(event.assistantMessageID, event.type, event.ordinal);
    const stream = this.streams.get(key);
    if (!stream) return false;
    if (event.delta.length > 0) {
      stream.text += event.delta;
    }
    return true;
  }

  flushStreams(publish: (event: AgentStreamEvent) => void): void {
    for (const [key, stream] of this.streams) {
      const { assistantMessageID, type, ordinal } = stream.part;
      if (this.settledAssistants.has(assistantMessageID)) continue;
      if (!this.snapshotAssistants.has(assistantMessageID)) continue;
      const emitted = this.content.get(key) ?? "";
      if (stream.text.length <= emitted.length) continue;
      if (!stream.text.startsWith(emitted)) {
        throw new Error("OpenCode changed previously emitted message content");
      }
      this.content.set(key, stream.text);
      const item = this.textItem({
        messageID: assistantMessageID,
        type,
        ordinal,
        text: stream.text,
        previous: emitted,
      });
      publish({
        type: "timeline",
        provider: "opencode",
        item,
        timestamp: new Date().toISOString(),
      });
    }
  }

  delta(event: TextPartDelta): AgentStreamEvent | null {
    if (this.settledAssistants.has(event.assistantMessageID)) return null;
    const key = textPartKey(event.assistantMessageID, event.type, event.ordinal);
    const stream = this.streams.get(key);
    if (!stream || event.delta.length === 0) return null;
    const text = stream.text + event.delta;
    stream.text = text;
    const emitted = this.content.get(key) ?? "";
    if (text.length <= emitted.length) return null;
    if (!text.startsWith(emitted)) {
      throw new Error("OpenCode changed previously emitted message content");
    }
    this.content.set(key, text);
    const item = this.textItem({
      messageID: event.assistantMessageID,
      type: event.type,
      ordinal: event.ordinal,
      text,
      previous: emitted,
    });
    return { type: "timeline", provider: "opencode", item, timestamp: new Date().toISOString() };
  }

  async messages(
    messages: SessionMessageInfo[],
    publish: (event: AgentStreamEvent) => void,
  ): Promise<void> {
    for (const message of messages) {
      if (message.type !== "assistant") continue;
      const timestamp = new Date(message.time.created).toISOString();
      const push = (item: AgentTimelineItem) =>
        publish({ type: "timeline", provider: "opencode", item, timestamp });
      let textOrdinal = 0;
      let reasoningOrdinal = 0;
      for (const [partIndex, part] of message.content.entries()) {
        if (part.type === "text" || part.type === "reasoning") {
          const ordinal = part.type === "text" ? textOrdinal++ : reasoningOrdinal++;
          const key = textPartKey(message.id, part.type, ordinal);
          const previous = this.content.get(key) ?? "";
          if (part.text.length <= previous.length) continue;
          if (!part.text.startsWith(previous)) {
            throw new Error("OpenCode changed previously emitted message content");
          }
          this.content.set(key, part.text);
          push(
            this.textItem({
              messageID: message.id,
              type: part.type,
              ordinal,
              text: part.text,
              previous,
            }),
          );
        } else {
          const key = `${message.id}:${partIndex}`;
          const serialized = JSON.stringify(part);
          if (serialized === this.content.get(key)) continue;
          this.content.set(key, serialized);
          const { output } = splitToolContent(part.state);
          const item = mapOpencodeToolCall({
            toolName: part.name,
            mcp: undefined,
            callId: part.id,
            input: part.state.input,
            status: part.state.status === "error" ? "failed" : part.state.status,
            output,
            error: part.state.status === "error" ? part.state.error : undefined,
            metadata: "metadata" in part.state ? part.state.metadata : undefined,
          });
          if (item) push(item);
        }
      }
      this.snapshotAssistants.add(message.id);
    }
  }

  private textItem({
    messageID,
    type,
    ordinal,
    text,
    previous,
  }: {
    messageID: string;
    type: "text" | "reasoning";
    ordinal: number;
    text: string;
    previous: string;
  }): AgentTimelineItem {
    const suffix = baselineDetachedSuffix(text, previous.length);
    if (type === "reasoning") return { type: "reasoning", text: suffix };
    if (previous.length === 0) {
      for (let earlier = ordinal - 1; earlier >= 0; earlier--) {
        if (this.content.has(textPartKey(messageID, "text", earlier))) {
          return { type: "assistant_message", text: `\n\n${suffix}`, messageId: messageID };
        }
      }
    }
    return { type: "assistant_message", text: suffix, messageId: messageID };
  }
}

const TOKEN_COUNT = 5_000;
const tokens: string[] = Array.from({ length: TOKEN_COUNT }, (_, i) => {
  const words = ["const ", "value", " = ", "compute(", "alpha, ", "beta", ");\n"];
  return `${words[i % words.length]}${i % 17 === 0 ? " // note\n" : ""}`;
});

const POLL_COUNT = 500;
const largeOutput = "line of build output: compiling module src/index.ts\n".repeat(120);

function makeUnsettledToolPoll(pollIndex: number): SessionMessageAssistant {
  // Simulate realistic polling: 5 unsettled tool parts where only a few polls advance state/metadata.
  const progressBucket = Math.floor(pollIndex / 100);
  const tools: SessionMessageAssistantTool[] = Array.from({ length: 5 }, (_, toolIndex) => ({
    type: "tool",
    id: `call-${toolIndex}`,
    name: toolIndex % 2 === 0 ? "bash" : "edit",
    executed: false,
    state: {
      status: "running",
      input:
        toolIndex % 2 === 0
          ? { command: `npm test -- shard=${toolIndex}`, timeout: 60_000 }
          : {
              path: `src/module-${toolIndex}.ts`,
              oldString: "export const version = 1;",
              newString: "export const version = 2;",
            },
      content: [{ type: "text", text: `${largeOutput}progress=${progressBucket}` }],
      metadata: {
        shard: toolIndex,
        progress: progressBucket * 20,
        files: [
          {
            file: `src/module-${toolIndex}.ts`,
            status: "modified",
            additions: 12 + progressBucket,
            deletions: 4,
          },
        ],
        truncated: false,
      },
    },
    time: { created: 1_700_000_000_000 + toolIndex, ran: 1_700_000_000_100 + toolIndex },
  }));
  return {
    id: "assistant-tools",
    type: "assistant",
    agent: "build",
    model: { providerID: "test", id: "model" },
    time: { created: 1_700_000_000_000 },
    content: tools,
  };
}

// Pre-build fresh per-poll snapshot objects (as returned by HTTP JSON parsing on each poll).
const toolPolls: SessionMessageAssistant[] = Array.from({ length: POLL_COUNT }, (_, i) =>
  makeUnsettledToolPoll(i),
);

function normalizeEvents(events: AgentStreamEvent[]) {
  return events.map((event) =>
    event.type === "timeline"
      ? { type: event.type, provider: event.provider, item: event.item }
      : event,
  );
}

function runDeltaStream(timeline: BaselineV2Timeline | V2Timeline): AgentStreamEvent[] {
  const part: TextPartIdentity = { assistantMessageID: "msg-1", type: "text", ordinal: 0 };
  timeline.startPart(part);
  const events: AgentStreamEvent[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const event = timeline.delta({ ...part, delta: tokens[i]! });
    if (event) events.push(event);
  }
  return events;
}

async function runToolPolls(
  timeline: BaselineV2Timeline | V2Timeline,
): Promise<AgentStreamEvent[]> {
  const events: AgentStreamEvent[] = [];
  const publish = (event: AgentStreamEvent) => {
    events.push(event);
  };
  for (let i = 0; i < toolPolls.length; i++) {
    await timeline.messages([toolPolls[i]!], publish);
  }
  return events;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

async function benchPaired(
  label: string,
  runBase: () => Promise<number> | number,
  runOpt: () => Promise<number> | number,
  warmup: number,
  runs: number,
) {
  for (let i = 0; i < warmup; i++) {
    await runBase();
    await runOpt();
  }
  const baseTimes: number[] = [];
  const optTimes: number[] = [];
  for (let i = 0; i < runs; i++) {
    if (i % 2 === 0) {
      const t0 = performance.now();
      await runBase();
      baseTimes.push(performance.now() - t0);

      const t1 = performance.now();
      await runOpt();
      optTimes.push(performance.now() - t1);
    } else {
      const t1 = performance.now();
      await runOpt();
      optTimes.push(performance.now() - t1);

      const t0 = performance.now();
      await runBase();
      baseTimes.push(performance.now() - t0);
    }
  }
  const baseMs = median(baseTimes);
  const optMs = median(optTimes);
  const speedup = baseMs / optMs;
  console.log(
    `${label.padEnd(48)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
  );
}

async function main() {
  // Verify exact event equivalence before benchmarking.
  const baseDeltaEvents = runDeltaStream(new BaselineV2Timeline());
  const optDeltaEvents = runDeltaStream(new V2Timeline());
  assert.deepEqual(
    normalizeEvents(optDeltaEvents),
    normalizeEvents(baseDeltaEvents),
    "Mismatch in 5,000-token delta stream events",
  );

  const baseToolEvents = await runToolPolls(new BaselineV2Timeline());
  const optToolEvents = await runToolPolls(new V2Timeline());
  assert.deepEqual(
    normalizeEvents(optToolEvents),
    normalizeEvents(baseToolEvents),
    "Mismatch in 500 unsettled tool-part snapshot poll events",
  );

  console.log("OpenCode v2 V2Timeline Benchmark (paired interleaved median ms)");
  console.log("=".repeat(96));

  await benchPaired(
    "delta() 5,000-token monotonic stream",
    () => runDeltaStream(new BaselineV2Timeline()).length,
    () => runDeltaStream(new V2Timeline()).length,
    2,
    7,
  );

  await benchPaired(
    "toolPart() 500 unsettled polls (5 tools/poll)",
    async () => (await runToolPolls(new BaselineV2Timeline())).length,
    async () => (await runToolPolls(new V2Timeline())).length,
    2,
    7,
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
