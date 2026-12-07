import type { AgentStreamEventPayload } from "@getpaseo/protocol/messages";
import { hydrateStreamState } from "../paseo/packages/app/src/types/stream.ts";

const turnCounts =
  process.argv.length > 2 ? process.argv.slice(2).map(Number) : [100, 1_000, 5_000, 20_000];

for (const turns of turnCounts) {
  if (!Number.isSafeInteger(turns) || turns <= 0) throw new Error("Expected a positive turn count");
  const events = Array.from({ length: turns }, (_, index) => {
    const turnId = `turn-${index}`;
    const timestamp = new Date(1700000000000 + index);
    return [
      {
        event: {
          type: "timeline",
          provider: "claude",
          turnId,
          item: { type: "user_message", messageId: `prompt-${index}`, text: "prompt" },
        },
        timestamp,
      },
      {
        event: {
          type: "timeline",
          provider: "claude",
          turnId,
          item: {
            type: "tool_call",
            callId: `call-${index}`,
            name: "shell",
            status: "completed",
            error: null,
            detail: { type: "shell", command: "git status" },
          },
        },
        timestamp,
      },
      {
        event: {
          type: "timeline",
          provider: "claude",
          turnId,
          item: { type: "assistant_message", messageId: `reply-${index}`, text: "answer" },
        },
        timestamp,
      },
    ] satisfies Array<{ event: AgentStreamEventPayload; timestamp: Date }>;
  }).flat();
  const times: number[] = [];
  const cpu: number[] = [];
  for (let i = 0; i <= 9; i++) {
    const started = performance.now();
    const usage = process.cpuUsage();
    const rows = hydrateStreamState(events, { source: "canonical" });
    if (rows.length !== events.length) throw new Error("Incomplete hydration");
    if (i === 0) continue;
    times.push(performance.now() - started);
    const used = process.cpuUsage(usage);
    cpu.push((used.user + used.system) / 1000);
  }
  console.log(
    JSON.stringify({
      turns,
      rows: events.length,
      wallMs: times.sort((a, b) => a - b)[4],
      processCpuMs: cpu.sort((a, b) => a - b)[4],
    }),
  );
}
