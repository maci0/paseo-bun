import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { z } from "../paseo/node_modules/zod/index.js";
import {
  formatAgentMessage,
  parseAgentMessages,
} from "../paseo/packages/server/src/server/agent/agent-messages/envelope.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation
// ---------------------------------------------------------------------------

const baselineAgentIdSchema = z.string().min(1);
const baselineChangeRequestSourceSchema = z.object({
  kind: z.literal("change-request-update"),
  url: z.url({ protocol: /^https?$/ }),
});
const baselineAgentMessageSourceSchema = z.object({
  kind: z.literal("agent-message"),
  agentId: baselineAgentIdSchema,
  serverId: z.string().min(1).optional(),
  title: z.string().min(1).optional(),
});
const baselineAgentNotificationSourceSchema = z.object({
  kind: z.literal("agent-notification"),
  agentId: baselineAgentIdSchema,
  serverId: z.string().min(1).optional(),
  title: z.string().min(1).optional(),
  event: z.enum(["finished", "errored", "permission-required", "closed"]),
});
const baselineMarkedSourceSchema = z.discriminatedUnion("kind", [
  baselineChangeRequestSourceSchema,
  baselineAgentMessageSourceSchema,
  baselineAgentNotificationSourceSchema,
  z.object({ kind: z.literal("schedule") }),
]);

type BaselineMarkedSource = z.infer<typeof baselineMarkedSourceSchema>;
interface BaselineAgentMessage {
  id: string;
  source: BaselineMarkedSource | null;
  text: string;
}

const BASELINE_MARKER_START = "\n\n<paseo-message ";
const BASELINE_MARKER_PATTERN = /^<paseo-message((?:\s+[a-z-]+="[^"<>]*")+)\/>$/;

function baselineUnescapeXml(value: string): string | null {
  if (/[<>]|&(?!amp;|lt;|gt;|quot;|apos;)/.test(value)) return null;
  return value.replace(/&(amp|lt|gt|quot|apos);/g, (_, entity: string) => {
    switch (entity) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      default:
        return "'";
    }
  });
}

function baselineParseAttributes(raw: string): Map<string, string> | null {
  const attributes = new Map<string, string>();
  for (const match of raw.matchAll(/\s+([a-z-]+)="([^"<>]*)"/g)) {
    const value = baselineUnescapeXml(match[2]!);
    if (value === null || attributes.has(match[1]!)) return null;
    attributes.set(match[1]!, value);
  }
  return attributes;
}

function baselineToMessage(
  attributes: Map<string, string>,
  text: string,
): BaselineAgentMessage | null {
  const id = attributes.get("message-id");
  if (!id) return null;
  if (attributes.get("kind") === "user-message") {
    if (attributes.has("source-agent-id") || attributes.has("event")) return null;
    return { id, source: null, text };
  }
  const source = baselineMarkedSourceSchema.safeParse({
    kind: attributes.get("kind"),
    agentId: attributes.get("source-agent-id"),
    serverId: attributes.get("source-server-id"),
    event: attributes.get("event"),
    title: attributes.get("source-agent-title"),
    url: attributes.get("source-url"),
  });
  return source.success ? { id, source: source.data, text } : null;
}

function baselineParseMarkedMessages(text: string): BaselineAgentMessage[] | null {
  const messages: BaselineAgentMessage[] = [];
  let rest = text.replace(/\n+$/, "");
  while (rest) {
    const markerStart = rest.lastIndexOf(BASELINE_MARKER_START);
    if (markerStart < 0) return null;
    const marker = BASELINE_MARKER_PATTERN.exec(rest.slice(markerStart + 2));
    const attributes = marker ? baselineParseAttributes(marker[1]!) : null;
    const length = attributes?.get("length");
    if (!attributes || !length || !/^\d+$/.test(length)) return null;
    const bodyStart = markerStart - Number(length);
    if (bodyStart < 0) return null;
    const message = baselineToMessage(attributes, rest.slice(bodyStart, markerStart));
    if (!message) return null;
    messages.unshift(message);
    rest = rest.slice(0, bodyStart);
    const previous = rest.replace(/\n+$/, "");
    if (previous === rest && rest) return null;
    rest = previous;
  }
  return messages.length ? messages : null;
}

/** Strip undefined optional properties produced by Zod v4 for strict deepEqual comparison. */
function stripUndefined(messages: BaselineAgentMessage[] | null): BaselineAgentMessage[] | null {
  if (!messages) return null;
  return messages.map((m) => {
    if (!m.source) return m;
    const cleanSource: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(m.source)) {
      if (value !== undefined) cleanSource[key] = value;
    }
    return { ...m, source: cleanSource as BaselineMarkedSource };
  });
}

// ---------------------------------------------------------------------------
// Synthetic workload builders
// ---------------------------------------------------------------------------

const NOTIFICATION_EVENTS = ["finished", "errored", "permission-required", "closed"] as const;

function buildMixedMessages(count: number, xmlEscaped: boolean): BaselineAgentMessage[] {
  const result: BaselineAgentMessage[] = [];
  for (let i = 0; i < count; i += 1) {
    const kindIndex = i % 5;
    const bodyPadding = `Message #${i} payload: reviewing build output and test status for workspace batch item ${i}.`;
    if (kindIndex === 0) {
      result.push({
        id: `msg-${i}`,
        source: {
          kind: "agent-message",
          agentId: xmlEscaped ? `srv::agent<${i}>&"peer"` : `srv::agent-${i}`,
          ...(i % 2 === 0 ? { serverId: `srv-${i % 4}` } : {}),
          ...(i % 3 !== 0
            ? { title: xmlEscaped ? `Lead <${i}> & "Reviewer"` : `Lead Worker ${i}` }
            : {}),
        },
        text: `${bodyPadding}\nDetails for agent-message ${i}.`,
      });
    } else if (kindIndex === 1) {
      result.push({
        id: `msg-${i}`,
        source: {
          kind: "agent-notification",
          agentId: `child-${i}`,
          ...(i % 2 === 0 ? { serverId: `srv-${i % 4}` } : {}),
          title: xmlEscaped ? `Child <${i}> & 'Bot'` : `Child ${i}`,
          event: NOTIFICATION_EVENTS[i % NOTIFICATION_EVENTS.length]!,
        },
        text: `Agent child-${i} reported ${NOTIFICATION_EVENTS[i % NOTIFICATION_EVENTS.length]!}.\n${bodyPadding}`,
      });
    } else if (kindIndex === 2) {
      result.push({
        id: `msg-${i}`,
        source: {
          kind: "change-request-update",
          url: xmlEscaped
            ? `https://github.com/org/repo/pull/${i}?tab=checks&ref=main`
            : `https://github.com/org/repo/pull/${i}`,
        },
        text: `CI status updated for PR #${i}.\n${bodyPadding}`,
      });
    } else if (kindIndex === 3) {
      result.push({
        id: `msg-${i}`,
        source: { kind: "schedule" },
        text: `Schedule fired (id=heartbeat, run=run-${i}).\n${bodyPadding}`,
      });
    } else {
      result.push({
        id: `msg-${i}`,
        source: null,
        text: `Human prompt ${i}: please inspect <paseo-message fake="${i}"/>.\n${bodyPadding}`,
      });
    }
  }
  return result;
}

function benchSync(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i += 1) fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

// ---------------------------------------------------------------------------
// Equivalence verification & benchmark execution
// ---------------------------------------------------------------------------

const singleMessages = buildMixedMessages(10, false).map(formatAgentMessage);
const batch50 = `${buildMixedMessages(50, false).map(formatAgentMessage).join("\n\n")}\n\n`;
const batch500Plain = `${buildMixedMessages(500, false).map(formatAgentMessage).join("\n\n")}\n\n`;
const batch500Escaped = `${buildMixedMessages(500, true).map(formatAgentMessage).join("\n")}\n\n\n`;

const malformedInputs = [
  "",
  "\n\n\n",
  "Plain human text with no marker",
  'ok\n\n<paseo-message kind="change-request-update" message-id="1" source-url="ftp://example.com" length="2"/>',
  'ok\n\n<paseo-message kind="agent-notification" message-id="1" source-agent-id="a" event="message" length="2"/>',
  'ok\n\n<paseo-message kind="schedule" message-id="1" length="99"/>',
  'ok\n\n<paseo-message kind="schedule" message-id="a&bad;" length="2"/>',
];

for (const input of [
  ...singleMessages,
  batch50,
  batch500Plain,
  batch500Escaped,
  ...malformedInputs,
]) {
  const expected = stripUndefined(baselineParseMarkedMessages(input));
  const actual = parseAgentMessages(input);
  assert.deepEqual(actual, expected, `Mismatch for input length=${input.length}`);
}

const scenarios: Array<{ label: string; runBase: () => number; runOpt: () => number }> = [
  {
    label: "single mixed parse (x5k)",
    runBase: () => {
      let count = 0;
      for (let i = 0; i < 5_000; i += 1) {
        const res = baselineParseMarkedMessages(singleMessages[i % singleMessages.length]!);
        count += res ? res.length : 0;
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < 5_000; i += 1) {
        const res = parseAgentMessages(singleMessages[i % singleMessages.length]!);
        count += res ? res.length : 0;
      }
      return count;
    },
  },
  {
    label: "batch M=50 mixed (x200)",
    runBase: () => {
      let count = 0;
      for (let i = 0; i < 200; i += 1) {
        const res = baselineParseMarkedMessages(batch50);
        count += res ? res.length : 0;
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < 200; i += 1) {
        const res = parseAgentMessages(batch50);
        count += res ? res.length : 0;
      }
      return count;
    },
  },
  {
    label: "batch M=500 mixed plain (x20)",
    runBase: () => {
      let count = 0;
      for (let i = 0; i < 20; i += 1) {
        const res = baselineParseMarkedMessages(batch500Plain);
        count += res ? res.length : 0;
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < 20; i += 1) {
        const res = parseAgentMessages(batch500Plain);
        count += res ? res.length : 0;
      }
      return count;
    },
  },
  {
    label: "batch M=500 mixed XML-escaped (x20)",
    runBase: () => {
      let count = 0;
      for (let i = 0; i < 20; i += 1) {
        const res = baselineParseMarkedMessages(batch500Escaped);
        count += res ? res.length : 0;
      }
      return count;
    },
    runOpt: () => {
      let count = 0;
      for (let i = 0; i < 20; i += 1) {
        const res = parseAgentMessages(batch500Escaped);
        count += res ? res.length : 0;
      }
      return count;
    },
  },
];

console.log("Server Agent Message Envelope Benchmark (median ms)");
console.log("=".repeat(96));

for (const scenario of scenarios) {
  const baseCount = scenario.runBase();
  const optCount = scenario.runOpt();
  assert.equal(optCount, baseCount, `Count mismatch for ${scenario.label}`);

  const baseMs = benchSync(scenario.runBase, 1, 5);
  const optMs = benchSync(scenario.runOpt, 2, 7);
  const speedup = baseMs / optMs;
  console.log(
    `${scenario.label.padEnd(42)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
  );
}
