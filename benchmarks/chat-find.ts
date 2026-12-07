import { ChatFindModel } from "../paseo/packages/app/src/agent-stream/chat-find/model.ts";

const hits = Number(process.argv[2] ?? 1_000_000);
const wrapPrevious = process.argv.includes("--previous");
const legacyPages = process.argv.includes("--legacy-pages");
const latency = Number(
  process.argv.find((arg) => arg.startsWith("--latency-ms="))?.slice("--latency-ms=".length) ?? 0,
);
if (!Number.isSafeInteger(hits) || hits < 201)
  throw new Error("Expected at least 201 matching messages");
if (!Number.isFinite(latency) || latency < 0) throw new Error("Expected nonnegative latency");

const times: number[] = [];
const samples = wrapPrevious ? 3 : 9;
let requestsPerSample = 0;
for (let sample = 0; sample <= samples; sample++) {
  let requests = 0;
  let started = 0;
  const model: ChatFindModel = new ChatFindModel({
    async search(_query, cursor = 0, pageSize = 200) {
      if (requests++ === 0) started = performance.now();
      if (latency) await Bun.sleep(latency);
      const end = Math.min(cursor + (legacyPages ? 200 : pageSize), hits);
      return {
        agentId: "benchmark",
        requestId: "benchmark",
        epoch: "benchmark",
        locations: Array.from({ length: end - cursor }, (_, i) => ({
          seq: cursor + i + 1,
          role: "assistant",
          count: 1,
        })),
        nextCursor: end < hits ? end : null,
        error: null,
      };
    },
    async load(_, seq) {
      if (!wrapPrevious || seq !== hits) throw new Error("Unexpected history load");
      model.updateHistory(
        "benchmark",
        [message("before-last", seq - 1), message("last", seq)],
        null,
      );
    },
    async reveal() {
      return { count: 1, occurrence: 0 };
    },
    clear() {},
  });
  try {
    model.updateHistory("benchmark", [message("first", 1)], null);
    model.open();
    function reveal(action: () => void) {
      return new Promise<ReturnType<typeof model.getSnapshot>>((resolve, reject) => {
        const timeout = setTimeout(
          () => {
            unsubscribe();
            reject(new Error("Chat find did not reveal the match"));
          },
          30_000 + Math.ceil(hits / 200) * latency,
        );
        const unsubscribe = model.subscribe(() => {
          const state = model.getSnapshot();
          if (state.phase !== "ready" && state.phase !== "error") return;
          clearTimeout(timeout);
          unsubscribe();
          resolve(state);
        });
        action();
      });
    }
    const result = await reveal(() => model.setQuery("target"));
    if (
      requests !== 1 ||
      result.selectedItemId !== "first" ||
      result.count !== 200 ||
      !result.hasMore
    ) {
      throw new Error(
        "Chat find should reveal the first page without scanning the remaining matches",
      );
    }
    if (wrapPrevious) {
      requests = 0;
      started = performance.now();
      const last = await reveal(model.previous);
      if (last.selectedItemId !== "last" || last.count !== hits || last.occurrence !== hits - 1) {
        throw new Error("Previous from the first match should reveal the final match");
      }
    }
    requestsPerSample = requests;
    if (sample !== 0) times.push(performance.now() - started);
  } finally {
    model.close();
  }
}

function message(id: string, seq: number) {
  return {
    id,
    kind: "assistant_message" as const,
    text: "target",
    timestamp: new Date(0),
    timelineCursor: { epoch: "benchmark", seq, anchorSeq: seq },
  };
}

console.log(
  JSON.stringify({
    hits,
    scenario: wrapPrevious ? "wrap-previous" : "first-match",
    legacyPages,
    latencyMs: latency,
    requests: requestsPerSample,
    wallMs: times.sort((a, b) => a - b)[Math.floor(samples / 2)],
  }),
);
