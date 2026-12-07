import pino from "../paseo/node_modules/pino/pino.js";
import { openDaemonDatabase } from "../paseo/packages/server/src/server/database/index.ts";
import {
  createStoredAgentTimeline,
  timelineSchema,
} from "../paseo/packages/server/src/server/agent/timeline/index.ts";
import { ProviderSubagentStore } from "../paseo/packages/server/src/server/agent/provider-subagents/store.ts";

const counts = process.argv.slice(2).map(Number);
const timestamp = "2026-01-01T00:00:00.000Z";
for (const count of counts.length ? counts : [100, 1_000, 10_000]) {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error("Expected a positive child count");
  const database = openDaemonDatabase({
    path: ":memory:",
    modules: [timelineSchema],
    logger: pino({ level: "silent" }),
  });
  const timeline = createStoredAgentTimeline(database);
  const store = new ProviderSubagentStore(timeline);
  const agentId = "subagent-benchmark";
  const ids = Array.from({ length: count }, (_, index) => String(index));
  try {
    for (const id of ids) {
      await store.apply(agentId, "codex", { type: "upsert", id, timestamp, title: `child ${id}` });
    }
    for (const [kind, read] of [
      ["list", async () => (await store.list(agentId)).length === count],
      ["lookup", async () => (await store.get(agentId, ids[count - 1]!))?.id === ids[count - 1]],
      [
        "append",
        async () => {
          const updates = await Promise.all(
            ids.slice(0, 1000).map((id) =>
              store.apply(agentId, "codex", {
                type: "timeline",
                id,
                timestamp,
                item: { type: "assistant_message", text: "update" },
              }),
            ),
          );
          return updates.every((event) => event?.type === "timeline");
        },
      ],
    ] as const) {
      const wall: number[] = [];
      const cpu: number[] = [];
      for (let sample = 0; sample <= 9; sample++) {
        const used = process.cpuUsage();
        const started = performance.now();
        const complete = await read();
        const elapsed = performance.now() - started;
        const consumed = process.cpuUsage(used);
        if (!complete) throw new Error(`Incomplete subagent ${kind}`);
        if (sample > 0) {
          wall.push(elapsed);
          cpu.push((consumed.user + consumed.system) / 1000);
        }
      }
      console.log(
        JSON.stringify({
          count,
          kind,
          wallMs: wall.sort((a, b) => a - b)[4],
          processCpuMs: cpu.sort((a, b) => a - b)[4],
        }),
      );
    }
  } finally {
    await timeline.close();
    database.close();
  }
}
