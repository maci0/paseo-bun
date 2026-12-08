import { searchTimeline } from "../paseo/packages/server/src/server/agent/chat-search/index.ts";
import type { AgentTimelineRow } from "../paseo/packages/server/src/server/agent/agent-timeline-store-types.ts";

const counts = process.argv.slice(2).map(Number);
const timestamp = "2026-01-01T00:00:00.000Z";
for (const turns of counts.length ? counts : [1_000, 10_000, 100_000]) {
  if (!Number.isSafeInteger(turns) || turns < 201) throw new Error("Expected at least 201 turns");
  const rows: AgentTimelineRow[] = [];
  for (let turn = 0; turn < turns; turn++) {
    rows.push(
      {
        seq: turn * 3 + 1,
        timestamp,
        item: { type: "user_message", text: "Inspect the checkout" },
      },
      { seq: turn * 3 + 2, timestamp, item: { type: "reasoning", text: "diagnostic marker" } },
      {
        seq: turn * 3 + 3,
        timestamp,
        item: {
          type: "assistant_message",
          messageId: String(turn),
          text: turn === turns - 1 ? "**Index** ready. Rare token." : "**Index** ready.",
        },
      },
    );
  }
  for (const { kind, query, cursor, count, first, nextCursor } of [
    { kind: "common", query: "index ready", cursor: 0, count: 200, first: 3, nextCursor: 600 },
    { kind: "rare", query: "rare token", cursor: 0, count: 1, first: turns * 3, nextCursor: null },
    {
      kind: "missing",
      query: "diagnostic marker",
      cursor: 0,
      count: 0,
      first: undefined,
      nextCursor: null,
    },
    {
      kind: "deep-cursor",
      query: "index ready",
      cursor: (turns - 10) * 3,
      count: 10,
      first: (turns - 9) * 3,
      nextCursor: null,
    },
  ]) {
    const times: number[] = [];
    const cpu: number[] = [];
    const timerDelay: number[] = [];
    for (let run = 0; run <= 9; run++) {
      const used = process.cpuUsage();
      const started = performance.now();
      const timer = new Promise<number>((resolve) => {
        setTimeout(() => resolve(performance.now() - started), 0);
      });
      const found = await searchTimeline({ rows, query, cursor });
      const elapsed = performance.now() - started;
      const consumed = process.cpuUsage(used);
      const delayed = await timer;
      if (
        found.locations.length !== count ||
        found.locations[0]?.seq !== first ||
        found.nextCursor !== nextCursor ||
        found.locations.some((location) => location.count !== 1)
      ) {
        throw new Error(`Unexpected ${kind} search results`);
      }
      if (run === 0) continue;
      times.push(elapsed);
      cpu.push((consumed.user + consumed.system) / 1000);
      timerDelay.push(delayed);
    }
    console.log(
      JSON.stringify({
        kind,
        turns,
        rows: rows.length,
        wallMs: times.sort((a, b) => a - b)[4],
        processCpuMs: cpu.sort((a, b) => a - b)[4],
        firstTimerDelayMs: timerDelay.sort((a, b) => a - b)[4],
      }),
    );
  }
}
