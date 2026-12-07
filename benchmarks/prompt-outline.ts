import { buildTimelinePromptIndex } from "../paseo/packages/server/src/server/agent/timeline-prompt-index.ts";
import type { AgentTimelineRow } from "../paseo/packages/server/src/server/agent/agent-timeline-store-types.ts";
import { MAX_WEBSOCKET_MESSAGE_BYTES } from "../paseo/packages/protocol/src/websocket-message-limit.ts";

const counts = process.argv.slice(2).map(Number);
for (const turns of counts.length ? counts : [1_000, 10_000, 100_000]) {
  if (!Number.isSafeInteger(turns) || turns <= 0) throw new Error("Expected a positive turn count");
  const rows: AgentTimelineRow[] = Array.from({ length: turns }, (_, i) => ({
    seq: i * 3 + 1,
    timestamp: "2026-01-01T00:00:00.000Z",
    item: { type: "user_message", text: `Prompt ${i}\n${"tool output ".repeat(14)}` },
  }));
  const times: number[] = [];
  const cpu: number[] = [];
  let bytes = 0;
  for (let run = 0; run <= 9; run++) {
    const used = process.cpuUsage();
    const started = performance.now();
    const index = buildTimelinePromptIndex("benchmark", rows);
    bytes = Buffer.byteLength(
      JSON.stringify({
        type: "agent.timeline.list_prompts.response",
        payload: { requestId: "benchmark", agentId: "benchmark", ...index, error: null },
      }),
    );
    const elapsed = performance.now() - started;
    const consumed = process.cpuUsage(used);
    if (
      index.prompts.length !== turns ||
      index.prompts.at(-1)?.seq !== rows.at(-1)?.seq ||
      !index.prompts.at(-1)?.preview.endsWith("…")
    ) {
      throw new Error("Incomplete prompt outline");
    }
    if (run === 0) continue;
    times.push(elapsed);
    cpu.push((consumed.user + consumed.system) / 1000);
  }
  console.log(
    JSON.stringify({
      turns,
      bytes,
      exceedsMessageLimit: bytes > MAX_WEBSOCKET_MESSAGE_BYTES,
      wallMs: times.sort((a, b) => a - b)[4],
      processCpuMs: cpu.sort((a, b) => a - b)[4],
    }),
  );
}
