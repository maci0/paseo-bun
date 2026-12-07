import pino from "../paseo/node_modules/pino/pino.js";
import { openDaemonDatabase } from "../paseo/packages/server/src/server/database/index.ts";
import {
  SqliteTimelineBackend,
  timelineSchema,
} from "../paseo/packages/server/src/server/agent/timeline/internal/sqlite-backend.ts";
import type { TimelineEntry } from "../paseo/packages/server/src/server/agent/timeline/index.ts";

const counts = process.argv.slice(2).map(Number);
const timestamp = "2026-01-01T00:00:00.000Z";
for (const turns of counts.length ? counts : [100, 1_000, 10_000]) {
  if (!Number.isSafeInteger(turns) || turns < 2) throw new Error("Expected at least two turns");
  const entries: TimelineEntry[] = [];
  for (let turn = 0; turn < turns; turn++) {
    const turnId = String(turn);
    entries.push(
      { item: { type: "user_message", text: "prompt" }, turnId, timestamp },
      { item: { type: "assistant_message", messageId: turnId, text: "first " }, turnId, timestamp },
      { item: { type: "assistant_message", messageId: turnId, text: "second" }, turnId, timestamp },
    );
  }

  const times: number[] = [];
  const cpu: number[] = [];
  const keptTurns = Math.floor(turns / 10);
  const retireFromSeq = keptTurns * 3 + 1;
  for (let run = 0; run <= 9; run++) {
    const database = openDaemonDatabase({
      path: ":memory:",
      modules: [timelineSchema],
      logger: pino({ level: "silent" }),
    });
    try {
      const backend = new SqliteTimelineBackend(database);
      const scope = { agentId: "rewind" };
      backend.create(scope, { entries });
      const used = process.cpuUsage();
      const started = performance.now();
      const result = backend.retire(scope, { retireFromSeq, selectChildren: () => [] });
      const elapsed = performance.now() - started;
      const consumed = process.cpuUsage(used);
      if (
        result.head.size !== keptTurns * 2 ||
        result.retiredRows.length !== (turns - keptTurns) * 2 ||
        result.retirement.retireFromSeq !== retireFromSeq ||
        !backend.isRetired(scope, entries.at(-1)!) ||
        (keptTurns > 0 && backend.isRetired(scope, entries[0]))
      ) {
        throw new Error("Unexpected SQLite rewind result");
      }
      if (run === 0) continue;
      times.push(elapsed);
      cpu.push((consumed.user + consumed.system) / 1000);
    } finally {
      database.close();
    }
  }
  console.log(
    JSON.stringify({
      turns,
      retiredTurns: turns - keptTurns,
      wallMs: times.sort((a, b) => a - b)[4],
      processCpuMs: cpu.sort((a, b) => a - b)[4],
    }),
  );
}
