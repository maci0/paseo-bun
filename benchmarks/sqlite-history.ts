import pino from "../paseo/node_modules/pino/pino.js";
import { openDaemonDatabase } from "../paseo/packages/server/src/server/database/index.ts";
import {
  SqliteTimelineBackend,
  timelineSchema,
} from "../paseo/packages/server/src/server/agent/timeline/internal/sqlite-backend.ts";
import type { TimelineEntry } from "../paseo/packages/server/src/server/agent/timeline/index.ts";

const timestamp = "2026-01-01T00:00:00.000Z";
for (const turns of [100, 1_000, 10_000]) {
  const database = openDaemonDatabase({
    path: ":memory:",
    modules: [timelineSchema],
    logger: pino({ level: "silent" }),
  });
  try {
    const backend = new SqliteTimelineBackend(database);
    const scope = { agentId: "benchmark" };
    const entries = Array.from({ length: turns }, (_, i): TimelineEntry[] => [
      { item: { type: "user_message", text: `prompt ${i}` }, turnId: String(i), timestamp },
      {
        item: { type: "assistant_message", messageId: `answer-${i}`, text: "first " },
        turnId: String(i),
        timestamp,
      },
      {
        item: { type: "assistant_message", messageId: `answer-${i}`, text: "second" },
        turnId: String(i),
        timestamp,
      },
    ]).flat();
    backend.create(scope, { entries });
    for (const limit of [10, 200, 0]) {
      const expected = limit === 0 ? turns * 2 : Math.min(limit, turns * 2);
      const times: number[] = [];
      const cpu: number[] = [];
      for (let run = 0; run <= 9; run++) {
        const used = process.cpuUsage();
        const started = performance.now();
        const page = backend.fetch(scope, { direction: "tail", limit });
        const elapsed = performance.now() - started;
        const consumed = process.cpuUsage(used);
        const reply = page.rows.at(-1)?.item;
        if (
          page.rows.length !== expected ||
          reply?.type !== "assistant_message" ||
          reply.text !== "first second"
        ) {
          throw new Error("Incomplete SQLite history page");
        }
        if (run === 0) continue;
        times.push(elapsed);
        cpu.push((consumed.user + consumed.system) / 1000);
      }
      console.log(
        JSON.stringify({
          turns,
          rows: expected,
          wallMs: times.sort((a, b) => a - b)[4],
          processCpuMs: cpu.sort((a, b) => a - b)[4],
        }),
      );
    }
  } finally {
    database.close();
  }
}
