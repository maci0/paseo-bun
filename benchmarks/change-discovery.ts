import {
  addUntrackedCheckoutFiles,
  parseCheckoutFileChanges,
  sortAndDeduplicateCheckoutChanges,
} from "../paseo/packages/server/src/utils/checkout-git.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const baseline = process.argv.includes("--split");
if (!Number.isSafeInteger(count) || count < 2) throw new Error("Expected at least two changes");

function fixture(start: number, end: number, tracked: boolean): string {
  const chunks: string[] = [];
  for (let offset = start; offset < end; offset += 50_000) {
    chunks.push(
      Array.from(
        { length: Math.min(50_000, end - offset) },
        (_, index) => `${tracked ? "M\0" : ""}src/file-${offset + index}.ts\0`,
      ).join(""),
    );
  }
  return chunks.join("");
}

const trackedCount = Math.floor(count / 2);
const tracked = fixture(0, trackedCount, true);
const untracked = fixture(trackedCount - 1, count, false);
const used = process.cpuUsage();
const started = performance.now();
let result: ReturnType<typeof parseCheckoutFileChanges>;
if (baseline) {
  // Previous discovery flow allocated token arrays and deduplicated after collecting all changes.
  const fields = tracked.split("\0");
  const entries = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    entries.push({
      status: fields[index]!,
      path: fields[index + 1]!,
      isNew: false,
      isDeleted: false,
    });
  }
  for (const path of untracked.split("\0").filter(Boolean)) {
    entries.push({ path, status: "U", isNew: true, isDeleted: false, isUntracked: true });
  }
  const changes = new Map<string, (typeof entries)[number]>();
  for (const entry of entries) {
    if (!changes.has(entry.path)) changes.set(entry.path, entry);
  }
  result = Array.from(changes.values()).sort((a, b) =>
    a.path === b.path ? 0 : a.path < b.path ? -1 : 1,
  );
} else {
  const changes = parseCheckoutFileChanges(tracked);
  addUntrackedCheckoutFiles(changes, untracked);
  result = sortAndDeduplicateCheckoutChanges(changes);
}
const elapsed = performance.now() - started;
const consumed = process.cpuUsage(used);
if (
  result.length !== count ||
  result.find(({ path }) => path === `src/file-${trackedCount - 1}.ts`)?.status !== "M" ||
  !result.find(({ path }) => path === `src/file-${count - 1}.ts`)?.isUntracked ||
  result.some((entry, index) => index > 0 && entry.path <= result[index - 1]!.path)
)
  throw new Error("Unexpected changes from Git output");
console.log(
  JSON.stringify({
    count,
    baseline,
    elapsedMs: elapsed,
    processCpuMs: (consumed.user + consumed.system) / 1000,
    peakRssKiB: process.resourceUsage().maxRSS,
  }),
);
