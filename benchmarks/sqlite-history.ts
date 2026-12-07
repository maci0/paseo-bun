import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "../paseo/node_modules/pino/pino.js";
import { openDaemonDatabase } from "../paseo/packages/server/src/server/database/index.ts";
import {
  SqliteTimelineBackend,
  timelineSchema,
} from "../paseo/packages/server/src/server/agent/timeline/internal/sqlite-backend.ts";
import {
  buildTimelinePromptIndex,
  TIMELINE_PROMPT_PAGE_SIZE,
} from "../paseo/packages/server/src/server/agent/timeline-prompt-index.ts";
import {
  readSearchBatches,
  searchTimeline,
} from "../paseo/packages/server/src/server/agent/chat-search/index.ts";
import { compileSearchPageFilter } from "../paseo/packages/server/src/server/agent/chat-search/page-filter.ts";
import { SharedTimelineSearches } from "../paseo/packages/server/src/server/agent/chat-search/shared-searches.ts";
import {
  AgentTimeline,
  type TimelineEntry,
} from "../paseo/packages/server/src/server/agent/timeline/index.ts";

const timestamp = "2026-01-01T00:00:00.000Z";
const liveAppend = process.argv.includes("--live-append");
const pagedOnly = process.argv.includes("--paged-search");
const cachedSearch = process.argv.includes("--cached-search");
const shareSearches = process.argv.includes("--share-searches");
const distinctSearches = process.argv.includes("--distinct-searches");
const seedOnly = process.argv.includes("--seed-only");
const variedText = process.argv.includes("--varied-text");
const search = pagedOnly || process.argv.includes("--search");
const fixtureOption = process.argv.find((arg) => arg.startsWith("--search-fixture="));
const fixturePath = fixtureOption?.slice("--search-fixture=".length);
const kindOption = process.argv.find((arg) => arg.startsWith("--search-kind="));
const searchKind = kindOption?.slice("--search-kind=".length);
const sampleOption = process.argv.find((arg) => arg.startsWith("--search-samples="));
const searchSamples = Number(sampleOption?.slice("--search-samples=".length) ?? 9);
const concurrencyOption = process.argv.find((arg) => arg.startsWith("--search-concurrency="));
const searchConcurrency = Number(concurrencyOption?.slice("--search-concurrency=".length) ?? 1);
if (!Number.isSafeInteger(searchSamples) || searchSamples < 1) {
  throw new Error("Expected a positive search sample count");
}
const counts = process.argv
  .slice(2)
  .filter(
    (arg) =>
      arg !== "--search" &&
      arg !== "--paged-search" &&
      arg !== "--cached-search" &&
      arg !== "--share-searches" &&
      arg !== "--distinct-searches" &&
      arg !== "--live-append" &&
      arg !== "--seed-only" &&
      arg !== "--varied-text" &&
      arg !== sampleOption &&
      arg !== concurrencyOption &&
      arg !== fixtureOption &&
      arg !== kindOption,
  )
  .map(Number);
if (fixtureOption && (!fixturePath || !(search || seedOnly) || liveAppend || counts.length !== 1)) {
  throw new Error("A search fixture requires a path, search or seed-only mode, and one turn count");
}
if (variedText && !search && !seedOnly) {
  throw new Error("Varied text requires search or seed-only mode");
}
if (cachedSearch && !pagedOnly) throw new Error("Cached search requires --paged-search");
if (distinctSearches && (!pagedOnly || searchKind !== "missing")) {
  throw new Error("Distinct searches require --paged-search --search-kind=missing");
}
if (
  !Number.isSafeInteger(searchConcurrency) ||
  searchConcurrency < 1 ||
  ((concurrencyOption || shareSearches) && !pagedOnly)
) {
  throw new Error("Search concurrency requires --paged-search and a positive count");
}
const epoch = variedText ? "benchmark-varied" : "benchmark";
const varyReply = (turn: number) =>
  [2654435761, 2246822519, 3266489917, 668265263]
    .map((factor) => (Math.imul(turn, factor) >>> 0).toString(16).padStart(8, "0"))
    .join(" ");
for (const turns of counts.length ? counts : [100, 1_000, 10_000]) {
  if (!Number.isSafeInteger(turns) || turns <= 0) throw new Error("Expected a positive turn count");
  const directory =
    !fixturePath && turns > 10_000 ? mkdtempSync(join(tmpdir(), "paseo-sqlite-bench-")) : undefined;
  const databasePath = fixturePath ?? (directory ? join(directory, "timeline.sqlite") : ":memory:");
  const reuseFixture = fixturePath !== undefined && existsSync(fixturePath);
  if (seedOnly && reuseFixture) throw new Error("Seed-only mode requires a new fixture");
  const database = openDaemonDatabase({
    path: databasePath,
    modules: [timelineSchema],
    logger: pino({ level: "silent" }),
  });
  try {
    const backend = new SqliteTimelineBackend(database);
    const scope = { agentId: "benchmark" };
    const seedCpu = process.cpuUsage();
    const seedStarted = performance.now();
    if (!reuseFixture) {
      backend.create(scope, { epoch });
      for (let start = 0; start < turns; start += 1000) {
        const entries = Array.from(
          { length: Math.min(1000, turns - start) },
          (_, offset): TimelineEntry[] => {
            const i = start + offset;
            return [
              {
                item: { type: "user_message", text: `prompt ${i}`, messageId: `prompt-${i}` },
                turnId: String(i),
                timestamp,
              },
              {
                item: { type: "assistant_message", messageId: `answer-${i}`, text: "first " },
                turnId: String(i),
                timestamp,
              },
              {
                item: {
                  type: "assistant_message",
                  messageId: `answer-${i}`,
                  text: variedText ? `second ${varyReply(i)}` : "second",
                },
                turnId: String(i),
                timestamp,
              },
            ];
          },
        ).flat();
        backend.append(scope, entries);
      }
    }
    const head = backend.head(scope);
    if (head?.epoch !== epoch || head.size !== turns * 2 || head.seq !== turns * 3) {
      throw new Error(`SQLite fixture does not contain ${turns} benchmark turns`);
    }
    if (seedOnly) {
      const wallMs = performance.now() - seedStarted;
      const cpu = process.cpuUsage(seedCpu);
      console.log(
        JSON.stringify({
          kind: "seed",
          turns,
          variedText,
          wallMs,
          processCpuMs: (cpu.user + cpu.system) / 1000,
          peakRssKiB: process.resourceUsage().maxRSS,
        }),
      );
      continue;
    }
    if (liveAppend) {
      const timeline = new AgentTimeline(backend);
      const times: number[] = [];
      const cpu: number[] = [];
      const payload = "x".repeat(2048);
      for (let run = 0; run <= 9; run++) {
        const turnId = `live-${run}`;
        const entries: TimelineEntry[] = [
          {
            item: { type: "user_message", text: "live prompt", messageId: turnId },
            turnId,
            timestamp,
          },
          ...Array.from(
            { length: 64 },
            (): TimelineEntry => ({
              item: { type: "assistant_message", messageId: turnId, text: payload },
              turnId,
              timestamp,
            }),
          ),
        ];
        const used = process.cpuUsage();
        const started = performance.now();
        for (const entry of entries) await timeline.append(scope, [entry]);
        const elapsed = performance.now() - started;
        const consumed = process.cpuUsage(used);
        const tail = backend.fetch(scope, { direction: "tail", limit: 2 });
        const reply = tail.rows.at(-1)?.item;
        if (
          tail.window.maxSeq !== turns * 3 + (run + 1) * entries.length ||
          backend.head(scope)?.size !== (turns + run + 1) * 2 ||
          reply?.type !== "assistant_message" ||
          reply.text !== payload.repeat(64)
        ) {
          throw new Error("Incomplete SQLite streamed append");
        }
        if (run === 0) continue;
        times.push(elapsed);
        cpu.push((consumed.user + consumed.system) / 1000);
      }
      console.log(
        JSON.stringify({
          kind: "live-append",
          turns,
          chunks: 64,
          chunkBytes: payload.length,
          wallMs: times.sort((a, b) => a - b)[4],
          processCpuMs: cpu.sort((a, b) => a - b)[4],
        }),
      );
      continue;
    }
    if (search) {
      const snapshot = backend.fetch(scope, { direction: "tail", limit: 1 });
      const searchCases = [
        ["common", "first second", 0, Math.min(200, turns)],
        ["missing", "missing marker", 0, 0],
        ["near-miss", "second first", 0, 0],
        ["rare", `prompt ${turns - 1}`, 0, 1],
        ["deep-cursor", "first second", Math.max(0, turns - 10) * 3, Math.min(10, turns)],
      ] as const;
      const selectedCases =
        searchKind === undefined
          ? searchCases.filter(([kind]) => kind !== "near-miss")
          : searchCases.filter(([kind]) => kind === searchKind);
      if (selectedCases.length === 0) throw new Error(`Unknown search kind: ${searchKind}`);
      for (const [kind, query, cursor, expected] of selectedCases) {
        const shared = new SharedTimelineSearches<Awaited<ReturnType<typeof searchTimeline>>>();
        for (const paged of pagedOnly ? [true] : [false, true]) {
          const times: number[] = [];
          const cpu: number[] = [];
          const timerDelay: number[] = [];
          let physicalScans = 0;
          for (let run = 0; run <= searchSamples; run++) {
            const used = process.cpuUsage();
            const started = performance.now();
            const timer = new Promise<number>((resolve) => {
              setTimeout(() => resolve(performance.now() - started), 0);
            });
            physicalScans = 0;
            const request = (text: string, signal?: AbortSignal) => {
              physicalScans++;
              const filter = cachedSearch ? compileSearchPageFilter(text) : undefined;
              const readPage = async (after: number, through: number) =>
                backend.searchRows(scope, after, through, filter);
              return paged
                ? searchTimeline({
                    query: text,
                    batches: readSearchBatches(readPage, snapshot.window.maxSeq, cursor, signal),
                  })
                : searchTimeline({ query: text, cursor, rows: backend.readRows(scope) });
            };
            const results = await Promise.all(
              Array.from({ length: searchConcurrency }, (_, index) => {
                const text = distinctSearches ? `${query} nonce${index}` : query;
                return shareSearches
                  ? shared.run(text, undefined, (signal) => request(text, signal))
                  : request(text);
              }),
            );
            const elapsed = performance.now() - started;
            const consumed = process.cpuUsage(used);
            const delayed = await timer;
            const expectedFirst =
              kind === "rare" ? (turns - 1) * 3 + 1 : expected ? cursor + 3 : undefined;
            if (
              physicalScans !== (shareSearches && !distinctSearches ? 1 : searchConcurrency) ||
              results.some(
                (result) =>
                  result.locations.length !== expected ||
                  result.locations[0]?.seq !== expectedFirst ||
                  result.locations.some(({ count }) => count !== 1),
              )
            ) {
              throw new Error("Unexpected SQLite history search results");
            }
            if (run === 0) {
              if (cachedSearch) {
                console.log(JSON.stringify({ kind, turns, phase: "first", wallMs: elapsed }));
              }
              continue;
            }
            times.push(elapsed);
            cpu.push((consumed.user + consumed.system) / 1000);
            timerDelay.push(delayed);
          }
          console.log(
            JSON.stringify({
              kind,
              turns,
              paged,
              cachedSearch,
              searchConcurrency,
              physicalScans,
              shareSearches,
              distinctSearches,
              samples: searchSamples,
              variedText,
              wallMs: times.sort((a, b) => a - b)[Math.floor(searchSamples / 2)],
              processCpuMs: cpu.sort((a, b) => a - b)[Math.floor(searchSamples / 2)],
              firstTimerDelayMs: timerDelay.sort((a, b) => a - b)[Math.floor(searchSamples / 2)],
            }),
          );
        }
      }
      continue;
    }
    const middle = Math.floor(turns / 2);
    for (const [direction, limit, offset] of [
      ["tail", 10, 0],
      ["tail", 200, 0],
      ["after", 40, 0],
      ["after", 200, middle],
      ...(directory
        ? []
        : ([
            ["tail", 0, 0],
            ["after", 0, 0],
          ] as const)),
    ] as const) {
      const remaining = (turns - offset) * 2;
      const expected = limit === 0 ? remaining : Math.min(limit, remaining);
      const firstTurn = direction === "tail" ? turns - expected / 2 : offset;
      const times: number[] = [];
      const cpu: number[] = [];
      for (let run = 0; run <= 9; run++) {
        const used = process.cpuUsage();
        const started = performance.now();
        const page = backend.fetch(scope, {
          direction,
          limit,
          cursor: direction === "after" ? { epoch: "benchmark", seq: offset * 3 } : undefined,
        });
        const elapsed = performance.now() - started;
        const consumed = process.cpuUsage(used);
        const prompt = page.rows[0]?.item;
        const reply = page.rows.at(-1)?.item;
        if (
          page.rows.length !== expected ||
          prompt?.type !== "user_message" ||
          prompt.text !== `prompt ${firstTurn}` ||
          page.hasNewer !== (direction === "after" && expected < remaining) ||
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
          direction,
          turns,
          offsetTurns: offset,
          rows: expected,
          wallMs: times.sort((a, b) => a - b)[4],
          processCpuMs: cpu.sort((a, b) => a - b)[4],
        }),
      );
    }

    const outlineTimes: number[] = [];
    const outlineCpu: number[] = [];
    let outlineBytes = 0;
    const outlineLimit = Math.min(TIMELINE_PROMPT_PAGE_SIZE, turns);
    for (let run = 0; run <= 9; run++) {
      const used = process.cpuUsage();
      const started = performance.now();
      const rows = backend.promptRows(scope, {
        direction: "before",
        limit: TIMELINE_PROMPT_PAGE_SIZE + 1,
      });
      const more = rows.length > TIMELINE_PROMPT_PAGE_SIZE;
      if (more) rows.shift();
      const index = buildTimelinePromptIndex("benchmark", rows);
      outlineBytes = Buffer.byteLength(
        JSON.stringify({
          type: "agent.timeline.list_prompts.response",
          payload: { requestId: "benchmark", agentId: scope.agentId, ...index, more, error: null },
        }),
      );
      const elapsed = performance.now() - started;
      const consumed = process.cpuUsage(used);
      if (
        index.prompts.length !== outlineLimit ||
        index.prompts.at(-1)?.seq !== (turns - 1) * 3 + 1
      ) {
        throw new Error("Incomplete prompt outline page");
      }
      if (run === 0) continue;
      outlineTimes.push(elapsed);
      outlineCpu.push((consumed.user + consumed.system) / 1000);
    }
    console.log(
      JSON.stringify({
        direction: "outline",
        turns,
        rows: outlineLimit,
        bytes: outlineBytes,
        wallMs: outlineTimes.sort((a, b) => a - b)[4],
        processCpuMs: outlineCpu.sort((a, b) => a - b)[4],
      }),
    );

    const pageLimit = 40;
    const replayTurns = Math.min(turns, 2_000);
    const replayStart = turns - replayTurns;
    const replayTimes: number[] = [];
    const replayCpu: number[] = [];
    for (let run = 0; run <= 9; run++) {
      let seq = replayStart * 3;
      let pages = 0;
      let rows = 0;
      const used = process.cpuUsage();
      const started = performance.now();
      while (seq < turns * 3) {
        const page = backend.fetch(scope, {
          direction: "after",
          limit: pageLimit,
          cursor: { epoch: "benchmark", seq },
        });
        if (
          page.startSeq !== seq + 1 ||
          page.endSeq === null ||
          page.endSeq <= seq ||
          page.hasNewer !== page.endSeq < turns * 3
        ) {
          throw new Error("Invalid SQLite catch-up cursor");
        }
        seq = page.endSeq;
        pages++;
        rows += page.rows.length;
      }
      const elapsed = performance.now() - started;
      const consumed = process.cpuUsage(used);
      if (rows !== replayTurns * 2 || pages !== Math.ceil(rows / pageLimit)) {
        throw new Error("Incomplete SQLite catch-up replay");
      }
      if (run === 0) continue;
      replayTimes.push(elapsed);
      replayCpu.push((consumed.user + consumed.system) / 1000);
    }
    console.log(
      JSON.stringify({
        direction: "replay",
        turns,
        offsetTurns: replayStart,
        rows: replayTurns * 2,
        wallMs: replayTimes.sort((a, b) => a - b)[4],
        processCpuMs: replayCpu.sort((a, b) => a - b)[4],
      }),
    );
  } finally {
    database.close();
    if (directory) rmSync(directory, { recursive: true, force: true });
  }
}
