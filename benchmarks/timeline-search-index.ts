import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "../paseo/node_modules/pino/pino.js";
import { openDaemonDatabase } from "../paseo/packages/server/src/server/database/index.ts";
import {
  SqliteTimelineBackend,
  timelineSchema,
} from "../paseo/packages/server/src/server/agent/timeline/internal/sqlite-backend.ts";
import { searchTimeline } from "../paseo/packages/server/src/server/agent/chat-search/index.ts";
import { SEARCH_SOURCE_PAGE_SIZE } from "../paseo/packages/server/src/server/agent/timeline-projection.ts";

const fixture = process.argv[2];
const pagesPerTransaction = Number(process.argv[3] ?? 1);
const maintenance = process.argv[4] === "--maintenance";
if (!fixture || !statSync(fixture).isFile()) {
  throw new Error("Expected a synthetic --search-fixture database path");
}
if (!Number.isSafeInteger(pagesPerTransaction) || pagesPerTransaction < 1) {
  throw new Error("Expected a positive page count per transaction");
}

const temp = mkdtempSync(join(tmpdir(), "paseo-history-index-"));
const indexPath = join(temp, "search.sqlite");
const source = openDaemonDatabase({
  path: fixture,
  modules: [timelineSchema],
  logger: pino({ level: "silent" }),
});
const index = new Database(indexPath);
try {
  const backend = new SqliteTimelineBackend(source);
  const scope = { agentId: "benchmark" };
  const head = backend.head(scope);
  const variedText = head?.epoch === "benchmark-varied";
  if (
    !head ||
    (!variedText && head.epoch !== "benchmark") ||
    head.size < 202 ||
    head.size * 3 !== head.seq * 2
  ) {
    throw new Error("Expected a synthetic SQLite history fixture with at least 101 turns");
  }
  const turns = head.seq / 3;
  index.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL");
  const seedCpu = process.cpuUsage();
  const seedStart = performance.now();
  index.exec(
    "CREATE VIRTUAL TABLE candidates USING fts5(text, content='', " +
      (maintenance ? "contentless_delete=1, " : "") +
      "tokenize='trigram case_sensitive 1')",
  );
  const put = index.prepare("INSERT INTO candidates(rowid, text) VALUES (?, ?)");
  const fixtureText = variedText
    ? /^(?:prompt [0-9]+|first second(?: [0-9a-f]{8}){4})$/
    : /^(?:prompt [0-9]+|first second)$/;
  let progress = 0;
  let indexed = 0;
  const insertPages = index.transaction(() => {
    for (let n = 0; n < pagesPerTransaction && progress < head.seq; n++) {
      const page = backend.searchRows(scope, progress, head.seq);
      if (page.endSeq <= progress) throw new Error("Index source did not advance");
      for (const { seqEnd, item } of page.rows) {
        if (!fixtureText.test(item.text)) {
          throw new Error("Index trial supports the benchmark's plain ASCII text");
        }
        put.run(seqEnd, item.text);
      }
      indexed += page.rows.length;
      progress = page.endSeq;
    }
  });
  while (progress < head.seq) insertPages();
  if (indexed !== head.size) throw new Error("Incomplete index");
  index.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const seedWall = performance.now() - seedStart;
  const seededCpu = process.cpuUsage(seedCpu);
  console.log(
    JSON.stringify({
      kind: "build",
      turns,
      variedText,
      pagesPerTransaction,
      maintenance,
      indexed,
      wallMs: seedWall,
      processCpuMs: (seededCpu.user + seededCpu.system) / 1000,
      indexBytes: statSync(indexPath).size,
    }),
  );

  const select = index.prepare<{ rowid: number }, [string, number]>(
    "SELECT rowid FROM candidates WHERE candidates MATCH ? AND rowid > ? ORDER BY rowid",
  );
  async function* candidates(query: string, cursor: number) {
    const terms = query.split(" ");
    if (terms.some((term) => !/^[a-z0-9]{3,}$/.test(term))) {
      throw new Error("The trial only handles ASCII query terms with at least three characters");
    }
    const expression = terms.map((term) => `"${term}"`).join(" AND ");
    let window: number[] = [];
    function readWindow(ids: number[]) {
      const selected = new Set(ids);
      return backend
        .searchRows(scope, ids[0]! - 1, ids[ids.length - 1]!)
        .rows.filter(({ seqEnd }) => selected.has(seqEnd));
    }
    for (const { rowid } of select.iterate(expression, cursor)) {
      if (window.length > 0 && rowid - window[0]! >= SEARCH_SOURCE_PAGE_SIZE) {
        yield readWindow(window);
        window = [];
      }
      window.push(rowid);
    }
    if (window.length > 0) yield readWindow(window);
  }
  for (const [kind, query, cursor, count, first] of [
    ["common", "first second", 0, Math.min(200, turns), 3],
    ["missing", "missing marker", 0, 0, undefined],
    ["rare", `prompt ${turns - 1}`, 0, 1, head.seq - 2],
    [
      "deep-cursor",
      "first second",
      Math.max(0, turns - 10) * 3,
      Math.min(10, turns),
      Math.max(0, turns - 10) * 3 + 3,
    ],
  ] as const) {
    const times: number[] = [];
    for (let sample = 0; sample <= 3; sample++) {
      const start = performance.now();
      const result = await searchTimeline({ query, batches: candidates(query, cursor) });
      const elapsed = performance.now() - start;
      const expectedNext = kind === "common" && turns > 200 ? 600 : null;
      const role = kind === "rare" ? "user" : "assistant";
      if (
        result.locations.length !== count ||
        result.locations[0]?.seq !== first ||
        result.nextCursor !== expectedNext ||
        result.locations.some((location) => location.count !== 1 || location.role !== role)
      ) {
        throw new Error(`Incorrect ${kind} index result`);
      }
      if (sample > 0) times.push(elapsed);
    }
    console.log(JSON.stringify({ kind, turns, wallMs: times.sort((a, b) => a - b)[1] }));
  }
  if (maintenance) {
    const replace = index.prepare("INSERT OR REPLACE INTO candidates(rowid, text) VALUES (?, ?)");
    const at = index.query("SELECT rowid FROM candidates WHERE candidates MATCH ? AND rowid = ?");
    index.exec("SAVEPOINT edit_trial");
    replace.run(3, "updated reply");
    index.exec("ROLLBACK TO edit_trial; RELEASE edit_trial");
    if (!at.get('"second"', 3) || at.get('"updated"', 3)) {
      throw new Error("Index replacement did not roll back");
    }

    const editStart = performance.now();
    replace.run(3, "updated reply");
    const replacementMs = performance.now() - editStart;
    if (at.get('"second"', 3) || !at.get('"updated"', 3)) {
      throw new Error("An updated entry must replace its old terms");
    }

    const retainedTurns = Math.floor(turns / 10);
    const through = retainedTurns * 3;
    const rewindStart = performance.now();
    const rewind = index.run("DELETE FROM candidates WHERE rowid > ?", through);
    const rewindMs = performance.now() - rewindStart;
    if (
      rewind.changes !== (turns - retainedTurns) * 2 ||
      select.get('"second"', through) ||
      !at.get('"second"', through) ||
      !at.get('"updated"', 3)
    ) {
      throw new Error("Index rewind did not remove exactly the retired entries");
    }
    console.log(JSON.stringify({ kind: "maintenance", turns, replacementMs, rewindMs }));
  }
} finally {
  index.close();
  source.close();
  rmSync(temp, { recursive: true, force: true });
}
