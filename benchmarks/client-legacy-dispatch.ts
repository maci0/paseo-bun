import assert from "node:assert/strict";
import {
  LegacySubscriptions,
  type ObservationRequest,
} from "../paseo/packages/client/src/connection/legacy";
import type { ServerInfoStatusPayload, SessionOutboundMessage } from "@getpaseo/protocol/messages";

interface BaselineInterest {
  id: string;
  query: ObservationRequest;
}

function baselineIsLegacyEvent(event: string): boolean {
  return [
    "project.update",
    "providers_snapshot_update",
    "agent_attention_required",
    "agent_permission_request",
    "agent_permission_resolved",
  ].includes(event);
}

class BaselineLegacySubscriptions {
  private readonly interests = new Map<string, BaselineInterest>();

  constructor(private readonly info: ServerInfoStatusPayload) {}

  add(id: string, query: ObservationRequest): BaselineInterest {
    const interest = { id, query };
    this.interests.set(id, interest);
    return interest;
  }

  private members(type: ObservationRequest["type"], field: string): string[] {
    const members = new Set<string>();
    for (const interest of this.interests.values()) {
      if (interest.query.type !== type) continue;
      for (const value of interest.query[field] as string[]) members.add(value);
    }
    return [...members].sort();
  }

  request({ id, query }: BaselineInterest): ObservationRequest | null {
    switch (query.type) {
      case "fetch_agents_request":
      case "fetch_workspaces_request":
      case "workspace.label.list.request":
        return { ...query, subscribe: { subscriptionId: id } };
      case "fs.file.subscribe.request":
      case "subscribe_checkout_diff_request":
        return { ...query, subscriptionId: id };
      case "agent.timeline.set_subscription.request":
        if (!this.info.features?.selectiveAgentTimeline) return null;
        return { ...query, agentIds: this.members(query.type, "agentIds") };
      case "session.events.set_subscription.request":
        if (!this.info.features?.explicitEventSubscriptions) return null;
        return {
          ...query,
          events: this.members(query.type, "events").filter(baselineIsLegacyEvent),
        };
      default:
        return query;
    }
  }

  release(id: string): ObservationRequest | null {
    const interest = this.interests.get(id);
    if (!interest) return null;
    this.interests.delete(id);
    const { query } = interest;
    switch (query.type) {
      case "agent.timeline.set_subscription.request":
      case "session.events.set_subscription.request":
        return this.request(interest);
      case "fs.file.subscribe.request":
        return { type: "fs.file.unsubscribe.request", subscriptionId: id };
      case "subscribe_checkout_diff_request":
        return { type: "unsubscribe_checkout_diff_request", subscriptionId: id };
      case "subscribe_terminal_request":
        if (
          [...this.interests.values()].some(
            (item) => item.query.type === query.type && item.query.terminalId === query.terminalId,
          )
        )
          return null;
        return { type: "unsubscribe_terminal_request", terminalId: query.terminalId };
      case "subscribe_terminals_request":
        if (
          [...this.interests.values()].some(
            (item) =>
              item.query.type === query.type &&
              item.query.cwd === query.cwd &&
              item.query.workspaceId === query.workspaceId,
          )
        )
          return null;
        return {
          type: "unsubscribe_terminals_request",
          cwd: query.cwd,
          workspaceId: query.workspaceId,
        };
      default:
        return null;
    }
  }

  owns(message: SessionOutboundMessage): boolean {
    return [...this.interests.values()].some((interest) => this.matches(interest, message));
  }

  receive(
    message: SessionOutboundMessage,
    deliver: (message: SessionOutboundMessage) => void,
  ): void {
    const updates: SessionOutboundMessage[] = [message];
    if (message.type === "agent_stream" && message.payload.event.type === "attention_required") {
      const { agentId, event } = message.payload;
      updates.push({
        type: "agent_attention_required",
        payload: {
          agentId,
          reason: event.reason,
          timestamp: event.timestamp,
          shouldNotify: event.shouldNotify,
          ...(event.notification ? { notification: event.notification } : {}),
        },
      });
    }
    for (const update of updates) {
      for (const interest of this.interests.values()) {
        if (!this.matches(interest, update)) continue;
        deliver(
          ("payload" in update
            ? { ...update, payload: { ...update.payload, subscriptionId: interest.id } }
            : { ...update, subscriptionId: interest.id }) as SessionOutboundMessage,
        );
      }
    }
  }

  private matches({ id, query }: BaselineInterest, message: SessionOutboundMessage): boolean {
    switch (query.type) {
      case "fetch_agents_request":
        return message.type === "agent_update";
      case "fetch_workspaces_request":
        return message.type === "workspace_update";
      case "workspace.label.list.request":
        return message.type === "workspace.label.update";
      case "fs.file.subscribe.request":
        return message.type === "fs.file.update" && message.payload.subscriptionId === id;
      case "subscribe_checkout_diff_request":
        return message.type === "checkout_diff_update" && message.payload.subscriptionId === id;
      case "subscribe_terminals_request":
        return message.type === "terminals_changed" && message.payload.cwd === query.cwd;
      case "subscribe_terminal_request":
        return (
          message.type === "terminal_stream_exit" && message.payload.terminalId === query.terminalId
        );
      case "agent.timeline.set_subscription.request":
        return (
          (message.type === "agent_stream" ||
            message.type === "agent.timeline.replacement" ||
            message.type === "agent.timeline.rewind") &&
          (query.agentIds as string[]).includes(message.payload.agentId)
        );
      case "session.events.set_subscription.request":
        return (query.events as string[]).includes(
          message.type === "status" ? `status.${message.payload.status}` : message.type,
        );
      case "browser.host.register.request":
        return message.type === "browser.automation.execute.request";
      default:
        return false;
    }
  }
}

const serverInfo = {
  features: {
    workspaceMultiplicity: true,
    selectiveAgentTimeline: true,
    explicitEventSubscriptions: true,
  },
} as ServerInfoStatusPayload;

const noopSend = async () => {};
const stubCodec = {
  parseInbound: (value: unknown) => value as never,
  parseAgentSnapshot: (value: unknown) => value as never,
  matchesBrowserRegistration: () => true,
};

function buildFixture(interestCount: number, messageCount: number) {
  const optimized = new LegacySubscriptions(serverInfo, noopSend, {}, stubCodec);
  const baseline = new BaselineLegacySubscriptions(serverInfo);
  const fileIds: string[] = [];
  const diffIds: string[] = [];
  const terminalInterestIds: string[] = [];

  for (let i = 0; i < interestCount; i++) {
    let query: ObservationRequest;
    const mod = i % 10;
    if (mod < 4) {
      // Multi-agentId timeline subscriptions (40%)
      const base = (i * 4) % Math.max(200, interestCount);
      query = {
        type: "agent.timeline.set_subscription.request",
        agentIds: [`agent-${base}`, `agent-${base + 1}`, `agent-${base + 2}`, `agent-${base + 3}`],
      };
    } else if (mod < 6) {
      // File subscriptions (20%)
      query = { type: "fs.file.subscribe.request", path: `/repo/file-${i}.ts` };
    } else if (mod === 6) {
      // Diff subscriptions (10%)
      query = { type: "subscribe_checkout_diff_request", cwd: `/repo/ws-${i % 200}` };
    } else if (mod === 7) {
      // Terminal subscriptions (10%)
      query = { type: "subscribe_terminal_request", terminalId: `term-${i}` };
    } else if (mod === 8) {
      // Terminals-by-cwd subscriptions (10%)
      query = {
        type: "subscribe_terminals_request",
        cwd: `/repo/cwd-${i}`,
        workspaceId: `ws-${i}`,
      };
    } else {
      // Event subscriptions (10%)
      query = {
        type: "session.events.set_subscription.request",
        events: [
          `custom.event.${i % 500}`,
          i % 50 === 0 ? "agent_attention_required" : `status.ev-${i % 500}`,
        ],
      };
    }
    const interest = optimized.start(query);
    baseline.add(interest.id, query);
    if (query.type === "fs.file.subscribe.request") fileIds.push(interest.id);
    if (query.type === "subscribe_checkout_diff_request") diffIds.push(interest.id);
    if (
      query.type === "subscribe_terminal_request" ||
      query.type === "subscribe_terminals_request"
    ) {
      terminalInterestIds.push(interest.id);
    }
  }

  // Also add a couple of global directory/wildcard interests for realism
  for (const query of [
    { type: "fetch_agents_request" },
    { type: "fetch_workspaces_request" },
  ] as ObservationRequest[]) {
    const interest = optimized.start(query);
    baseline.add(interest.id, query);
  }

  const messages: SessionOutboundMessage[] = new Array(messageCount);
  const agentRange = Math.max(200, interestCount);
  for (let i = 0; i < messageCount; i++) {
    const mod = i % 10;
    if (mod < 4) {
      messages[i] = {
        type: "agent_stream",
        payload: { agentId: `agent-${(i * 7) % (agentRange + 200)}`, event: { type: "delta" } },
      } as unknown as SessionOutboundMessage;
    } else if (mod === 4) {
      const subId = i % 2 === 0 ? fileIds[i % fileIds.length] : "legacy:unmatched";
      messages[i] = {
        type: "fs.file.update",
        payload: { subscriptionId: subId, path: "/repo/a.ts" },
      } as unknown as SessionOutboundMessage;
    } else if (mod === 5) {
      const subId = i % 2 === 0 ? diffIds[i % diffIds.length] : "legacy:unmatched";
      messages[i] = {
        type: "checkout_diff_update",
        payload: { subscriptionId: subId, cwd: "/repo" },
      } as unknown as SessionOutboundMessage;
    } else if (mod === 6) {
      messages[i] = {
        type: "terminal_stream_exit",
        payload: { terminalId: `term-${(i * 13) % (interestCount + 200)}`, code: 0 },
      } as unknown as SessionOutboundMessage;
    } else if (mod === 7) {
      messages[i] = {
        type: "terminals_changed",
        payload: { cwd: `/repo/cwd-${(i * 11) % (interestCount + 200)}`, terminals: [] },
      } as unknown as SessionOutboundMessage;
    } else if (mod === 8) {
      messages[i] = {
        type: "status",
        payload: { status: `ev-${i % 600}` },
      } as unknown as SessionOutboundMessage;
    } else {
      messages[i] = {
        type: "agent_update",
        payload: { kind: "remove", agentId: `agent-${i % 50}` },
      } as SessionOutboundMessage;
    }
  }

  return { optimized, baseline, messages, terminalInterestIds };
}

function measureMedian(rounds: number, fn: () => unknown): number {
  fn(); // warmup
  const samples: number[] = [];
  for (let i = 0; i < rounds; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

function measureSingle(fn: () => unknown, warmupFn?: () => unknown): number {
  warmupFn?.();
  const start = performance.now();
  fn();
  return performance.now() - start;
}

function formatSpeedup(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "∞x";
  return `${(beforeMs / afterMs).toFixed(2)}x`;
}

// ---------------------------------------------------------------------------
// 1. Exact equivalence verification (assert.deepEqual on owns + receive)
// ---------------------------------------------------------------------------
{
  const { optimized, baseline, messages } = buildFixture(1_000, 1_000);
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]!;
    assert.equal(optimized.owns(msg), baseline.owns(msg), `owns mismatch at message ${i}`);
    const optDelivered: SessionOutboundMessage[] = [];
    const baseDelivered: SessionOutboundMessage[] = [];
    optimized.receive(msg, (d) => optDelivered.push(d));
    baseline.receive(msg, (d) => baseDelivered.push(d));
    assert.deepEqual(optDelivered, baseDelivered, `receive mismatch at message ${i}`);
  }
  console.log(
    "Equivalence check passed (1,000 interests x 1,000 messages: owns + receive exact deepEqual)",
  );
}

// ---------------------------------------------------------------------------
// 2. Benchmarks: 1k interests x 100k messages (baseline vs optimized)
// ---------------------------------------------------------------------------
console.log("\n=== 1,000 interests x 100,000 messages ===");
{
  const { optimized, baseline, messages } = buildFixture(1_000, 100_000);

  const baseOwnsMs = measureSingle(
    () => {
      let owned = 0;
      for (let i = 0; i < messages.length; i++) {
        if (baseline.owns(messages[i]!)) owned++;
      }
      return owned;
    },
    () => {
      for (let i = 0; i < 500; i++) baseline.owns(messages[i]!);
    },
  );
  const optOwnsMs = measureMedian(5, () => {
    let owned = 0;
    for (let i = 0; i < messages.length; i++) {
      if (optimized.owns(messages[i]!)) owned++;
    }
    return owned;
  });
  console.log(
    `owns()    (1k interests, 100k msgs): baseline ${baseOwnsMs.toFixed(2)} ms -> optimized ${optOwnsMs.toFixed(2)} ms (${formatSpeedup(baseOwnsMs, optOwnsMs)})`,
  );

  const baseReceiveMs = measureSingle(
    () => {
      let delivered = 0;
      const sink = () => {
        delivered++;
      };
      for (let i = 0; i < messages.length; i++) {
        baseline.receive(messages[i]!, sink);
      }
      return delivered;
    },
    () => {
      const sink = () => {};
      for (let i = 0; i < 500; i++) baseline.receive(messages[i]!, sink);
    },
  );
  const optReceiveMs = measureMedian(5, () => {
    let delivered = 0;
    const sink = () => {
      delivered++;
    };
    for (let i = 0; i < messages.length; i++) {
      optimized.receive(messages[i]!, sink);
    }
    return delivered;
  });
  console.log(
    `receive() (1k interests, 100k msgs): baseline ${baseReceiveMs.toFixed(2)} ms -> optimized ${optReceiveMs.toFixed(2)} ms (${formatSpeedup(baseReceiveMs, optReceiveMs)})`,
  );
}

// ---------------------------------------------------------------------------
// 3. Benchmarks: 10k interests (10k msgs direct comparison + 1M msgs throughput)
// ---------------------------------------------------------------------------
console.log("\n=== 10,000 interests ===");
{
  const { optimized, baseline, messages } = buildFixture(10_000, 10_000);

  const baseOwnsMs = measureSingle(
    () => {
      let owned = 0;
      for (let i = 0; i < messages.length; i++) {
        if (baseline.owns(messages[i]!)) owned++;
      }
      return owned;
    },
    () => {
      for (let i = 0; i < 100; i++) baseline.owns(messages[i]!);
    },
  );
  const optOwnsMs = measureMedian(5, () => {
    let owned = 0;
    for (let i = 0; i < messages.length; i++) {
      if (optimized.owns(messages[i]!)) owned++;
    }
    return owned;
  });
  console.log(
    `owns()    (10k interests, 10k msgs): baseline ${baseOwnsMs.toFixed(2)} ms -> optimized ${optOwnsMs.toFixed(2)} ms (${formatSpeedup(baseOwnsMs, optOwnsMs)})`,
  );

  const baseReceiveMs = measureSingle(
    () => {
      let delivered = 0;
      const sink = () => {
        delivered++;
      };
      for (let i = 0; i < messages.length; i++) {
        baseline.receive(messages[i]!, sink);
      }
      return delivered;
    },
    () => {
      const sink = () => {};
      for (let i = 0; i < 100; i++) baseline.receive(messages[i]!, sink);
    },
  );
  const optReceiveMs = measureMedian(5, () => {
    let delivered = 0;
    const sink = () => {
      delivered++;
    };
    for (let i = 0; i < messages.length; i++) {
      optimized.receive(messages[i]!, sink);
    }
    return delivered;
  });
  console.log(
    `receive() (10k interests, 10k msgs): baseline ${baseReceiveMs.toFixed(2)} ms -> optimized ${optReceiveMs.toFixed(2)} ms (${formatSpeedup(baseReceiveMs, optReceiveMs)})`,
  );

  // 1M messages throughput on 10k interests (repeating the 10k message batch 100x)
  const optOwns1MMs = measureMedian(3, () => {
    let owned = 0;
    for (let r = 0; r < 100; r++) {
      for (let i = 0; i < messages.length; i++) {
        if (optimized.owns(messages[i]!)) owned++;
      }
    }
    return owned;
  });
  const optReceive1MMs = measureMedian(3, () => {
    let delivered = 0;
    const sink = () => {
      delivered++;
    };
    for (let r = 0; r < 100; r++) {
      for (let i = 0; i < messages.length; i++) {
        optimized.receive(messages[i]!, sink);
      }
    }
    return delivered;
  });
  console.log(
    `owns()    (10k interests, 1M msgs) : optimized ${optOwns1MMs.toFixed(2)} ms (vs extrapolated baseline ${(baseOwnsMs * 100).toFixed(0)} ms, ${formatSpeedup(baseOwnsMs * 100, optOwns1MMs)})`,
  );
  console.log(
    `receive() (10k interests, 1M msgs) : optimized ${optReceive1MMs.toFixed(2)} ms (vs extrapolated baseline ${(baseReceiveMs * 100).toFixed(0)} ms, ${formatSpeedup(baseReceiveMs * 100, optReceive1MMs)})`,
  );
}

// ---------------------------------------------------------------------------
// 4. release() benchmark: releasing 2,000 terminal interests out of 10,000
// ---------------------------------------------------------------------------
console.log("\n=== release() (2,000 terminal/terminals releases out of 10,000 interests) ===");
{
  const sampleReleaseOnly = (useOptimized: boolean) => {
    const samples: number[] = [];
    for (let r = 0; r < 4; r++) {
      const { optimized, baseline, terminalInterestIds } = buildFixture(10_000, 1);
      const t0 = performance.now();
      let count = 0;
      if (useOptimized) {
        for (let i = 0; i < terminalInterestIds.length; i++) {
          if (optimized.release(terminalInterestIds[i]!)) count++;
        }
      } else {
        for (let i = 0; i < terminalInterestIds.length; i++) {
          if (baseline.release(terminalInterestIds[i]!)) count++;
        }
      }
      const dt = performance.now() - t0;
      if (r > 0) samples.push(dt + count * 0);
    }
    samples.sort((a, b) => a - b);
    return samples[Math.floor(samples.length / 2)]!;
  };
  const baseOnlyMs = sampleReleaseOnly(false);
  const optOnlyMs = sampleReleaseOnly(true);
  console.log(
    `release() (2k releases / 10k total): baseline ${baseOnlyMs.toFixed(2)} ms -> optimized ${optOnlyMs.toFixed(2)} ms (${formatSpeedup(baseOnlyMs, optOnlyMs)})`,
  );
}
