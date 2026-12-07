import type { AgentStreamEventPayload } from "@getpaseo/protocol/messages";
import { stampTimelineTurnMetrics } from "../paseo/packages/app/src/timeline/turn-metrics.ts";
import {
  hydrateStreamState,
  replaceWithCanonicalStream,
} from "../paseo/packages/app/src/types/stream.ts";

const variants = {
  reopen: { tools: 1, reasoning: false, reply: "answer" },
  metrics: { tools: 1, reasoning: false, reply: "answer" },
  "client-prompts": { tools: 1, reasoning: false, reply: "answer" },
  basic: { tools: 1, reasoning: false, reply: "answer" },
  reasoning: { tools: 1, reasoning: true, reply: "answer" },
  "tool-heavy": { tools: 8, reasoning: false, reply: "answer" },
  "long-replies": { tools: 1, reasoning: false, reply: "line of output\n".repeat(256) },
};
type TimelineItem = Extract<AgentStreamEventPayload, { type: "timeline" }>["item"];

const args = process.argv.slice(2);
const requested = args.find((arg) => arg.startsWith("--variant="))?.slice("--variant=".length);
const counts = args.filter((arg) => arg !== `--variant=${requested}`).map(Number);
if (requested && !Object.hasOwn(variants, requested)) throw new Error("Unknown history variant");
const turnCounts = counts.length ? counts : [100, 1_000, 5_000, 10_000, 20_000];

for (const turns of turnCounts) {
  if (!Number.isSafeInteger(turns) || turns <= 0) throw new Error("Expected a positive turn count");
  for (const [variant, recipe] of Object.entries(variants)) {
    if (requested ? requested !== variant : variant !== "basic" && turns !== 10_000) continue;
    const events: Parameters<typeof hydrateStreamState>[0][number][] = [];
    const metrics: Array<{ seqEnd: number; turnMetrics: [{ label: string; value: string }] }> = [];
    for (let index = 0; index < turns; index++) {
      const turnId = `turn-${index}`;
      const timestamp = new Date(1700000000000 + index);
      const items: TimelineItem[] = [
        {
          type: "user_message",
          ...(variant === "client-prompts" || variant === "reopen"
            ? { clientMessageId: `prompt-${index}` }
            : { messageId: `prompt-${index}` }),
          text: "prompt",
        },
      ];
      if (recipe.reasoning)
        items.push({ type: "reasoning", text: "Consider the current changes." });
      for (let tool = 0; tool < recipe.tools; tool++) {
        items.push({
          type: "tool_call",
          callId: `call-${index}-${tool}`,
          name: "shell",
          status: "completed",
          error: null,
          detail: { type: "shell", command: "git status" },
        });
      }
      items.push({ type: "assistant_message", messageId: `reply-${index}`, text: recipe.reply });
      for (const item of items) {
        const seq = events.length + 1;
        events.push({
          event: { type: "timeline", provider: "claude", turnId, item },
          timestamp,
          timelineCursor: { epoch: "benchmark", seq, anchorSeq: seq },
        });
      }
      if (variant === "metrics") {
        metrics.push({ seqEnd: events.length, turnMetrics: [{ label: "Model", value: "Claude" }] });
      }
    }
    const previousTail =
      variant === "reopen" ? hydrateStreamState(events, { source: "canonical" }) : [];
    const times: number[] = [];
    const cpu: number[] = [];
    for (let i = 0; i <= 9; i++) {
      const started = performance.now();
      const usage = process.cpuUsage();
      const hydrated = hydrateStreamState(events, { source: "canonical" });
      const rows =
        variant === "metrics" ? stampTimelineTurnMetrics(hydrated, "benchmark", metrics) : hydrated;
      if (rows.length !== events.length) throw new Error("Incomplete hydration");
      if (variant === "reopen") {
        const replacement = replaceWithCanonicalStream({
          canonical: rows,
          previousTail,
          previousHead: [],
          sendingClientMessageIds: [],
          preserveContinuity: true,
          canonicalCoverage: { epoch: "benchmark", endSeq: events.length },
        });
        if (
          replacement.tail.length !== events.length ||
          replacement.acknowledgedClientMessageIds.length !== turns
        ) {
          throw new Error("Incomplete history replacement");
        }
      }
      if (
        variant === "metrics" &&
        rows.filter((row) => row.kind === "assistant_message" && row.turnMetrics?.length).length !==
          turns
      ) {
        throw new Error("Incomplete turn metrics");
      }
      if (i === 0) continue;
      times.push(performance.now() - started);
      const used = process.cpuUsage(usage);
      cpu.push((used.user + used.system) / 1000);
    }
    console.log(
      JSON.stringify({
        variant,
        turns,
        rows: events.length,
        wallMs: times.sort((a, b) => a - b)[4],
        processCpuMs: cpu.sort((a, b) => a - b)[4],
      }),
    );
  }
}
