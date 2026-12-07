import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "../paseo/node_modules/pino/pino.js";
import { openDaemonDatabase } from "../paseo/packages/server/src/server/database/index.ts";
import {
  SqliteTimelineBackend,
  timelineSchema,
} from "../paseo/packages/server/src/server/agent/timeline/internal/sqlite-backend.ts";
import type { TimelineEntry } from "../paseo/packages/server/src/server/agent/timeline/index.ts";

const args = process.argv.slice(2);
const counts = args.filter((arg) => !arg.startsWith("--samples=")).map(Number);
const samples = Number(args.find((arg) => arg.startsWith("--samples="))?.split("=")[1] ?? 9);
if (!Number.isSafeInteger(samples) || samples < 1)
  throw new Error("Expected a positive sample count");

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
}

const timestamp = "2026-01-01T00:00:00.000Z";
function appendTurn(entries: TimelineEntry[], turn: number) {
  const turnId = String(turn);
  entries.push(
    { item: { type: "user_message", text: "prompt" }, turnId, timestamp },
    { item: { type: "assistant_message", messageId: turnId, text: "first " }, turnId, timestamp },
    { item: { type: "assistant_message", messageId: turnId, text: "second" }, turnId, timestamp },
  );
}

for (const turns of counts.length ? counts : [100, 1_000, 10_000]) {
  if (!Number.isSafeInteger(turns) || turns < 2) throw new Error("Expected at least two turns");
  const disk = turns >= 1_000_000;
  const first: TimelineEntry[] = [];
  const last: TimelineEntry[] = [];
  appendTurn(first, 0);
  appendTurn(last, turns - 1);
  const times: number[] = [];
  const cpu: number[] = [];
  const keptTurns = Math.floor(turns / 10);
  const retireFromSeq = keptTurns * 3 + 1;
  for (let run = 0; run <= samples; run++) {
    const directory = disk ? mkdtempSync(join(tmpdir(), "paseo-rewind-")) : undefined;
    const database = openDaemonDatabase({
      path: directory ? join(directory, "timeline.sqlite") : ":memory:",
      modules: [timelineSchema],
      logger: pino({ level: "silent" }),
    });
    try {
      const backend = new SqliteTimelineBackend(database);
      const scope = { agentId: "rewind" };
      backend.create(scope, {});
      for (let start = 0; start < turns; start += 1_000) {
        const entries: TimelineEntry[] = [];
        for (let turn = start; turn < Math.min(start + 1_000, turns); turn++) {
          appendTurn(entries, turn);
        }
        backend.append(scope, entries);
      }
      const used = process.cpuUsage();
      const started = performance.now();
      const result = backend.retire(scope, { retireFromSeq, selectChildren: () => [] });
      const elapsed = performance.now() - started;
      const consumed = process.cpuUsage(used);
      if (
        result.head.size !== keptTurns * 2 ||
        result.retirement.retireFromSeq !== retireFromSeq ||
        !backend.isRetired(scope, last[2]) ||
        (keptTurns > 0 && backend.isRetired(scope, first[0]))
      ) {
        throw new Error("Unexpected SQLite rewind result");
      }
      if (run === 0) continue;
      times.push(elapsed);
      cpu.push((consumed.user + consumed.system) / 1000);
    } finally {
      database.close();
      if (directory) rmSync(directory, { recursive: true, force: true });
    }
  }
  console.log(
    JSON.stringify({
      turns,
      retiredTurns: turns - keptTurns,
      samples,
      storage: disk ? "disk" : "memory",
      wallMs: median(times),
      processCpuMs: median(cpu),
      processPeakRssKiB: process.resourceUsage().maxRSS,
    }),
  );
}
