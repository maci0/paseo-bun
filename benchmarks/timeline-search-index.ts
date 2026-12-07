import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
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
const longGrams = process.argv[4] === "--page-long-index";
const splitRoles = longGrams || process.argv[4] === "--page-role-index";
const pageIndex = splitRoles || process.argv[4] === "--page-index";
if (!fixture || !statSync(fixture).isFile()) {
  throw new Error("Expected a synthetic --search-fixture database path");
}
if (!Number.isSafeInteger(pagesPerTransaction) || pagesPerTransaction < 1) {
  throw new Error("Expected a positive page count per transaction");
}

const alphabet = 36;
const trigramSpace = alphabet ** 3;
const bitmapBytes = longGrams ? 2048 : Math.ceil(trigramSpace / 8);
const hashMask = bitmapBytes * 8 - 1;
function forEachGram(text: string, width: 3 | 5, visit: (gram: number) => void) {
  const prefixSpace = alphabet ** (width - 1);
  const salt = width === 5 ? trigramSpace : 0;
  let rolling = 0;
  let length = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text.charCodeAt(i);
    const value = char >= 97 && char <= 122 ? char - 97 : char >= 48 && char <= 57 ? char - 22 : -1;
    if (value < 0) {
      rolling = 0;
      length = 0;
      continue;
    }
    rolling = (rolling % prefixSpace) * alphabet + value;
    if (++length >= width) visit(rolling + salt);
  }
}

function forEachBit(gram: number, visit: (bit: number) => void) {
  if (!longGrams) {
    visit(gram);
    return;
  }
  const hash = Math.imul(gram ^ (gram >>> 16), 0x45d9f3b);
  visit((hash ^ (hash >>> 16)) & hashMask);
  visit((Math.imul(hash ^ (hash >>> 11), 0x27d4eb2d) >>> 12) & hashMask);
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
    pageIndex
      ? "CREATE TABLE page_bits(end_seq INTEGER PRIMARY KEY, after_seq INTEGER, bits BLOB)"
      : "CREATE VIRTUAL TABLE candidates USING fts5(text, content='', " +
          (maintenance ? "contentless_delete=1, " : "") +
          "tokenize='trigram case_sensitive 1')",
  );
  const put = pageIndex
    ? undefined
    : index.prepare("INSERT INTO candidates(rowid, text) VALUES (?, ?)");
  const putPage = pageIndex ? index.prepare("INSERT INTO page_bits VALUES (?, ?, ?)") : undefined;
  const fixtureText = variedText
    ? /^(?:prompt [0-9]+|first second(?: [0-9a-f]{8}){4})$/
    : /^(?:prompt [0-9]+|first second)$/;
  let progress = 0;
  let indexed = 0;
  const insertPages = index.transaction(() => {
    for (let n = 0; n < pagesPerTransaction && progress < head.seq; n++) {
      const page = backend.searchRows(scope, progress, head.seq);
      if (page.endSeq <= progress) throw new Error("Index source did not advance");
      const bits = putPage ? new Uint8Array(bitmapBytes * (splitRoles ? 2 : 1)) : undefined;
      let offset = 0;
      const markBit = (bit: number) => {
        bits![offset + (bit >> 3)]! |= 1 << (bit & 7);
      };
      const mark = (gram: number) => forEachBit(gram, markBit);
      for (const { seqEnd, item } of page.rows) {
        if (!fixtureText.test(item.text)) {
          throw new Error("Index trial supports the benchmark's plain ASCII text");
        }
        if (bits) {
          offset = splitRoles && item.type === "assistant_message" ? bitmapBytes : 0;
          forEachGram(item.text, 3, mark);
          if (longGrams) forEachGram(item.text, 5, mark);
        } else put!.run(seqEnd, item.text);
      }
      if (bits) putPage!.run(page.endSeq, progress, bits);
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
      pageIndex,
      splitRoles,
      longGrams,
      indexed,
      wallMs: seedWall,
      processCpuMs: (seededCpu.user + seededCpu.system) / 1000,
      indexBytes: statSync(indexPath).size,
    }),
  );

  const select = pageIndex
    ? undefined
    : index.prepare<{ rowid: number }, [string, number]>(
        "SELECT rowid FROM candidates WHERE candidates MATCH ? AND rowid > ? ORDER BY rowid",
      );
  const selectPages = pageIndex
    ? index.prepare<
        {
          end_seq: number;
          after_seq: number;
          bits: Uint8Array;
        },
        [number]
      >("SELECT * FROM page_bits WHERE end_seq > ? ORDER BY end_seq")
    : undefined;
  let candidatePageReads = 0;
  async function* candidates(query: string, cursor: number) {
    const terms = query.split(" ");
    if (terms.some((term) => !/^[a-z0-9]{3,}$/.test(term))) {
      throw new Error("The trial only handles ASCII query terms with at least three characters");
    }
    if (selectPages) {
      const required = new Set<number>();
      for (const term of terms) {
        forEachGram(term, longGrams && term.length >= 5 ? 5 : 3, (gram) =>
          forEachBit(gram, (bit) => required.add(bit)),
        );
      }
      const queryBits = [...required];
      let pages = 0;
      for (const page of selectPages.iterate(cursor)) {
        const matches = (offset: number) =>
          queryBits.every(
            (value) => (page.bits[offset + (value >> 3)]! & (1 << (value & 7))) !== 0,
          );
        if (matches(0) || (splitRoles && matches(bitmapBytes))) {
          candidatePageReads++;
          yield backend.searchRows(scope, Math.max(cursor, page.after_seq), page.end_seq).rows;
        }
        if (++pages % 64 === 0) await setImmediate();
      }
      return;
    }
    const expression = terms.map((term) => `"${term}"`).join(" AND ");
    let window: number[] = [];
    function readWindow(ids: number[]) {
      candidatePageReads++;
      const selected = new Set(ids);
      return backend
        .searchRows(scope, ids[0]! - 1, ids[ids.length - 1]!)
        .rows.filter(({ seqEnd }) => selected.has(seqEnd));
    }
    for (const { rowid } of select!.iterate(expression, cursor)) {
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
      candidatePageReads = 0;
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
    console.log(
      JSON.stringify({ kind, turns, candidatePageReads, wallMs: times.sort((a, b) => a - b)[1] }),
    );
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
      select!.get('"second"', through) ||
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
