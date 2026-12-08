import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "../paseo/node_modules/pino/pino.js";
import { openDaemonDatabase } from "../paseo/packages/server/src/server/database/index.ts";
import {
  SqliteTimelineBackend,
  timelineSchema,
} from "../paseo/packages/server/src/server/agent/timeline/internal/sqlite-backend.ts";
import {
  AgentTimeline,
  type TimelineEntry,
} from "../paseo/packages/server/src/server/agent/timeline/index.ts";

const args = process.argv.slice(2);
const counts = args
  .filter(
    (arg) =>
      arg !== "--full" &&
      arg !== "--after" &&
      arg !== "--upgrade-indexes" &&
      !arg.startsWith("--children=") &&
      !arg.startsWith("--samples="),
  )
  .map(Number);
const children = Number(args.find((arg) => arg.startsWith("--children="))?.split("=")[1] ?? 0);
const after = args.includes("--after");
const upgrade = args.includes("--upgrade-indexes");
const legacySchema = { ...timelineSchema, migrations: timelineSchema.migrations.slice(0, 2) };
const full = args.includes("--full") || after || children > 0;
if (!Number.isSafeInteger(children) || children < 0)
  throw new Error("Expected a nonnegative child count");
const samples = Number(args.find((arg) => arg.startsWith("--samples="))?.split("=")[1] ?? 9);
if (!Number.isSafeInteger(samples) || samples < 1)
  throw new Error("Expected a positive sample count");

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
}

const timestamp = "2026-01-01T00:00:00.000Z";
function appendTurn(entries: TimelineEntry[], turn: number, identifyPrompt = false) {
  const turnId = String(turn);
  entries.push(
    {
      item: {
        type: "user_message",
        text: "prompt",
        ...(identifyPrompt ? { messageId: turnId } : {}),
      },
      ...(after ? { providerMessageId: `provider-${turnId}` } : {}),
      turnId,
      timestamp,
    },
    { item: { type: "assistant_message", messageId: turnId, text: "first " }, turnId, timestamp },
    { item: { type: "assistant_message", messageId: turnId, text: "second" }, turnId, timestamp },
  );
}

for (const turns of counts.length ? counts : [100, 1_000, 10_000]) {
  if (!Number.isSafeInteger(turns) || turns < 2) throw new Error("Expected at least two turns");
  const disk = upgrade || turns >= 1_000_000;
  const first: TimelineEntry[] = [];
  const last: TimelineEntry[] = [];
  appendTurn(first, 0);
  appendTurn(last, turns - 1);
  const times: number[] = [];
  const cpu: number[] = [];
  const beginTimes: number[] = [];
  const beginCpu: number[] = [];
  const upgradeTimes: number[] = [];
  const upgradeCpu: number[] = [];
  const keptTurns = full ? turns - 1 : Math.floor(turns / 10);
  const retireFromSeq = keptTurns * 3 + 1;
  for (let run = 0; run <= samples; run++) {
    const directory = disk ? mkdtempSync(join(tmpdir(), "paseo-rewind-")) : undefined;
    const path = directory ? join(directory, "timeline.sqlite") : ":memory:";
    const logger = pino({ level: "silent" });
    let database = openDaemonDatabase({
      path,
      modules: [upgrade ? legacySchema : timelineSchema],
      logger,
    });
    try {
      let backend = new SqliteTimelineBackend(database);
      const scope = { agentId: "rewind" };
      backend.create(scope, {});
      for (let start = 0; start < turns; start += 1_000) {
        const entries: TimelineEntry[] = [];
        for (let turn = start; turn < Math.min(start + 1_000, turns); turn++) {
          appendTurn(entries, turn, full);
        }
        backend.append(scope, entries);
      }
      if (upgrade) {
        database.close();
        const used = process.cpuUsage();
        const started = performance.now();
        database = openDaemonDatabase({ path, modules: [timelineSchema], logger });
        const elapsed = performance.now() - started;
        const consumed = process.cpuUsage(used);
        if (run !== 0) {
          upgradeTimes.push(elapsed);
          upgradeCpu.push((consumed.user + consumed.system) / 1000);
        }
        backend = new SqliteTimelineBackend(database);
      }
      const timeline = new AgentTimeline(backend);
      if (children > 0) {
        const spawnCalls: TimelineEntry[] = Array.from({ length: children }, (_, index) => ({
          timestamp,
          turnId: String(turns - 1),
          item: {
            type: "tool_call",
            callId: `call-${index}`,
            name: "spawn",
            status: "completed",
            error: null,
            detail: { type: "plain_text", label: "spawn" },
          },
        }));
        backend.append(scope, spawnCalls);
        // Descendants are inserted before their parents to exercise order-independent traversal.
        for (let index = children - 1; index >= 0; index--) {
          for (const id of [`wide-${index}`, `chain-${index}`, `kept-${index}`]) {
            await timeline.recordChild({ ...scope, subagentId: id }, () => ({
              id,
              parentAgentId: scope.agentId,
              parentSubagentId: id.startsWith("chain-") && index > 0 ? `chain-${index - 1}` : null,
              toolCallId: id.startsWith("wide-") || id === "chain-0" ? `call-${index}` : null,
              provider: "claude",
              title: null,
              description: null,
              status: "running",
              createdAt: timestamp,
              updatedAt: timestamp,
              cwd: null,
              subtitle: null,
            }));
          }
        }
      }
      const beginUsed = process.cpuUsage();
      const beginStarted = performance.now();
      const intent = full ? await timeline.beginRewind(scope, String(keptTurns)) : undefined;
      const beginElapsed = performance.now() - beginStarted;
      const beginConsumed = process.cpuUsage(beginUsed);
      if (intent) {
        await timeline.recordRewindCut(
          scope,
          intent.id,
          after
            ? { kind: "after", retainedMessageId: `provider-${keptTurns - 1}` }
            : { kind: "at_target" },
        );
      }
      const used = process.cpuUsage();
      const started = performance.now();
      const result = intent
        ? await timeline.completeRewind(scope, intent.id)
        : backend.retire(scope, { retireFromSeq, selectChildren: () => [] });
      const elapsed = performance.now() - started;
      const consumed = process.cpuUsage(used);
      if (
        backend.head(scope)?.size !== keptTurns * 2 ||
        ("kind" in result && result.kind !== "retired") ||
        result.retiredChildIds.length !== children * 2 ||
        result.retirement.retireFromSeq !== retireFromSeq ||
        !backend.isRetired(scope, last[2]) ||
        (keptTurns > 0 && backend.isRetired(scope, first[0]))
      ) {
        throw new Error("Unexpected SQLite rewind result");
      }
      if (
        children > 0 &&
        backend
          .children(scope.agentId)
          .some((child) => child.retired === child.subagentId.startsWith("kept-"))
      )
        throw new Error("Unexpected child retirement");
      if (run === 0) continue;
      beginTimes.push(beginElapsed);
      beginCpu.push((beginConsumed.user + beginConsumed.system) / 1000);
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
      mode: full ? "timeline" : "backend",
      ...(full
        ? {
            cut: after ? "after" : "at_target",
            childScopes: children * 3,
            beginWallMs: median(beginTimes),
            beginProcessCpuMs: median(beginCpu),
          }
        : {}),
      ...(upgrade
        ? {
            upgradeWallMs: median(upgradeTimes),
            upgradeProcessCpuMs: median(upgradeCpu),
          }
        : {}),
      retiredTurns: turns - keptTurns,
      samples,
      storage: disk ? "disk" : "memory",
      wallMs: median(times),
      processCpuMs: median(cpu),
      processPeakRssKiB: process.resourceUsage().maxRSS,
    }),
  );
}
