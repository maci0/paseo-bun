import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "../paseo/node_modules/pino/pino.js";
import { openDaemonDatabase } from "../paseo/packages/server/src/server/database/index.ts";
import {
  createStoredAgentTimeline,
  timelineSchema,
} from "../paseo/packages/server/src/server/agent/timeline/index.ts";
import { AgentManager } from "../paseo/packages/server/src/server/agent/agent-manager.ts";
import { ProviderSubagentStore } from "../paseo/packages/server/src/server/agent/provider-subagents/store.ts";

const compareClose = process.argv.includes("--compare-close");
const activityOnly = compareClose || process.argv.includes("--activity");
const runningCount = Number(
  process.argv.find((arg) => arg.startsWith("--running="))?.slice(10) ?? 12,
);
const repeats = Number(process.argv.find((arg) => arg.startsWith("--repeats="))?.slice(10) ?? 1);
if (![runningCount, repeats].every((value) => Number.isSafeInteger(value) && value > 0))
  throw new Error("Expected positive running and repeat counts");
const counts = process.argv
  .slice(2)
  .filter((arg) => !arg.startsWith("--"))
  .map(Number);
const timestamp = "2026-01-01T00:00:00.000Z";
for (const count of counts.length ? counts : [100, 1_000, 10_000]) {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error("Expected a positive child count");
  const directory = activityOnly ? mkdtempSync(join(tmpdir(), "paseo-subagents-")) : undefined;
  const database = openDaemonDatabase({
    path: directory ? join(directory, "timeline.sqlite") : ":memory:",
    modules: [timelineSchema],
    logger: pino({ level: "silent" }),
  });
  const timeline = createStoredAgentTimeline(database);
  const store = new ProviderSubagentStore(timeline);
  const agentId = "subagent-benchmark";
  const ids = Array.from({ length: activityOnly ? 0 : count }, (_, index) => String(index));
  const running = new Set(
    Array.from({ length: Math.min(count, runningCount) }, (_, index) => String(count - 1 - index)),
  );
  try {
    for (const id of ids) {
      await store.apply(agentId, "codex", { type: "upsert", id, timestamp, title: `child ${id}` });
    }
    if (activityOnly) {
      // Seed persisted child descriptors in bulk to isolate activity reads from event ingestion.
      for (let start = 0; start < count; start += 100_000) {
        database.write((sql) =>
          sql.run(
            `WITH RECURSIVE children(n) AS (SELECT CAST(? AS INTEGER) UNION ALL SELECT n + 1 FROM children WHERE n + 1 < ?)
           INSERT INTO timeline_scopes (agent_id, subagent_id, epoch, next_seq, min_seq, active_count, active_max_seq_end, retirement_count, descriptor)
           SELECT ?, CAST(n AS TEXT), 'fixture', 1, 0, 0, 0, 0,
             json_object('id', CAST(n AS TEXT), 'parentAgentId', ?, 'parentSubagentId', NULL,
               'provider', 'codex', 'title', 'child', 'description', NULL, 'status', 'running',
               'createdAt', ?, 'updatedAt', ?, 'toolCallId', NULL, 'cwd', NULL, 'subtitle', NULL)
           FROM children`,
            start,
            Math.min(count, start + 100_000),
            agentId,
            agentId,
            timestamp,
            timestamp,
          ),
        );
      }
    }
    if (compareClose) {
      const childId = String(count - 1);
      for (const scoped of process.argv.includes("--scoped-close-only") ? [true] : [false, true]) {
        const samples: number[] = [];
        for (let sample = 0; sample < 6; sample++) {
          await store.apply(agentId, "codex", {
            type: "upsert",
            id: childId,
            status: "running",
            timestamp,
          });
          const running = new Set([childId]);
          const manager = {
            runningProviderSubagents: new Map([[agentId, running]]),
            providerSubagents: store,
            publishProviderSubagent() {},
          } as unknown as AgentManager;
          const started = performance.now();
          if (scoped) {
            await AgentManager.prototype["cancelRunningProviderSubagents"].call(manager, agentId);
          } else {
            for (const child of await store.list(agentId)) {
              if (!running.has(child.id)) continue;
              await store.apply(agentId, child.provider, {
                type: "upsert",
                id: child.id,
                status: "canceled",
              });
            }
          }
          if (sample > 0) samples.push(performance.now() - started);
          if ((await store.get(agentId, childId))?.status !== "canceled") {
            throw new Error("Close did not cancel the selected child");
          }
          if (count > 1 && (await store.get(agentId, "0"))?.status !== "running") {
            throw new Error("Close changed an untracked child");
          }
        }
        console.log(
          JSON.stringify({
            count,
            action: "close",
            scoped,
            medianMs: samples.sort((a, b) => a - b)[2],
          }),
        );
      }
      continue;
    }
    for (const [kind, read] of activityOnly
      ? ([
          [
            "activity",
            async () => {
              const active = (await store.list(agentId, running)).filter(({ id }) =>
                running.has(id),
              );
              return (
                active.length === running.size &&
                active.every(({ id }) => running.has(id)) &&
                new Set(active.map(({ id }) => id)).size === running.size
              );
            },
          ],
        ] as const)
      : ([
          ["list", async () => (await store.list(agentId)).length === count],
          [
            "lookup",
            async () => (await store.get(agentId, ids[count - 1]!))?.id === ids[count - 1],
          ],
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
        ] as const)) {
      const wall: number[] = [];
      const cpu: number[] = [];
      for (let sample = 0; sample <= 9; sample++) {
        const used = process.cpuUsage();
        const started = performance.now();
        let complete = true;
        for (let iteration = 0; iteration < repeats; iteration++) complete &&= await read();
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
          repeats,
          runningCount: activityOnly ? running.size : undefined,
          wallMs: wall.sort((a, b) => a - b)[4],
          processCpuMs: cpu.sort((a, b) => a - b)[4],
        }),
      );
    }
  } finally {
    await timeline.close();
    database.close();
    if (directory) rmSync(directory, { recursive: true, force: true });
  }
}
