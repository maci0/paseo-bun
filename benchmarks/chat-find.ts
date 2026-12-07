import { ChatFindModel } from "../paseo/packages/app/src/agent-stream/chat-find/model.ts";

const hits = Number(process.argv[2] ?? 1_000_000);
if (!Number.isSafeInteger(hits) || hits < 201)
  throw new Error("Expected at least 201 matching messages");

const times: number[] = [];
for (let sample = 0; sample < 10; sample++) {
  let requests = 0;
  let started = 0;
  const model = new ChatFindModel({
    async search(_query, cursor = 0) {
      if (requests++ === 0) started = performance.now();
      const end = Math.min(cursor + 200, hits);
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
    async load() {
      throw new Error("First match must be loaded");
    },
    async reveal() {
      return { count: 1, occurrence: 0 };
    },
    clear() {},
  });
  try {
    model.updateHistory(
      "benchmark",
      [
        {
          id: "first",
          kind: "assistant_message",
          text: "target",
          timestamp: new Date(0),
          timelineCursor: { epoch: "benchmark", seq: 1, anchorSeq: 1 },
        },
      ],
      null,
    );
    model.open();
    const result = await new Promise<ReturnType<typeof model.getSnapshot>>((resolve, reject) => {
      const timeout = setTimeout(() => {
        unsubscribe();
        reject(new Error("Chat find did not reveal the first match"));
      }, 5_000);
      const unsubscribe = model.subscribe(() => {
        const state = model.getSnapshot();
        if (state.phase !== "ready" && state.phase !== "error") return;
        clearTimeout(timeout);
        unsubscribe();
        resolve(state);
      });
      model.setQuery("target");
    });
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
    if (sample !== 0) times.push(performance.now() - started);
  } finally {
    model.close();
  }
}

console.log(
  JSON.stringify({ hits, requests: 1, firstMatchWallMs: times.sort((a, b) => a - b)[4] }),
);
