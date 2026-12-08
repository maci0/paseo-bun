import {
  groupLiveToolCalls,
  prepareGroupedHistory,
} from "../paseo/packages/app/src/tool-calls/detail-level/grouping.ts";
import type { StreamItem, ToolCallItem } from "../paseo/packages/app/src/types/stream.ts";

const timestamp = new Date(0);
function tool(id: string): ToolCallItem {
  return {
    kind: "tool_call",
    id,
    timestamp,
    payload: {
      source: "agent",
      data: {
        provider: "claude",
        callId: id,
        name: "shell",
        status: "completed",
        error: null,
        detail: { type: "shell", command: "git status" },
      },
    },
  };
}

for (const turns of [100, 1_000, 10_000]) {
  const tail: StreamItem[] = [];
  for (let i = 0; i < turns; i++) {
    tail.push(tool(`a${i}`), tool(`b${i}`), {
      kind: "assistant_message",
      id: `reply${i}`,
      text: "done",
      timestamp,
    });
  }
  const buildGroup = <T>(run: T) => run;
  const history = prepareGroupedHistory({ tail, buildGroup });
  const head = [tool("live-a"), tool("live-b")];
  const iterations = 200;
  const cpu: number[] = [];
  const wall: number[] = [];
  for (let sample = 0; sample <= 9; sample++) {
    const used = process.cpuUsage();
    const started = performance.now();
    for (let tick = 0; tick < iterations; tick++) {
      const projection = groupLiveToolCalls({ history, head, isTurnActive: true, buildGroup });
      if (
        projection.groupsByHostId.size !== turns + 1 ||
        !projection.groupsByHostId.has("live-a") ||
        !projection.groupsByHostId.has(`a${turns - 1}`)
      ) {
        throw new Error("Incomplete live projection");
      }
    }
    if (sample === 0) continue;
    wall.push(performance.now() - started);
    const consumed = process.cpuUsage(used);
    cpu.push((consumed.user + consumed.system) / 1_000);
  }
  console.log(
    JSON.stringify({
      turns,
      iterations,
      wallMs: wall.sort((a, b) => a - b)[4],
      processCpuMs: cpu.sort((a, b) => a - b)[4],
    }),
  );
}
