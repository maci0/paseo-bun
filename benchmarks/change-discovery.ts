import {
  addUntrackedCheckoutFiles,
  parseCheckoutFileChanges,
  createTrackedCheckoutFields,
  createUntrackedCheckoutFields,
  sortAndDeduplicateCheckoutChanges,
} from "../paseo/packages/server/src/utils/checkout-git.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const baseline = process.argv.includes("--split");
const streaming = process.argv.includes("--stream");
if (!Number.isSafeInteger(count) || count < 2) throw new Error("Expected at least two changes");

function* fixture(start: number, end: number, tracked: boolean): Iterable<string> {
  for (let offset = start; offset < end; offset += 50_000) {
    yield Array.from(
      { length: Math.min(50_000, end - offset) },
      (_, index) => `${tracked ? "M\0" : ""}src/file-${offset + index}.ts\0`,
    ).join("");
  }
}

const trackedCount = Math.floor(count / 2);
const tracked = streaming ? "" : [...fixture(0, trackedCount, true)].join("");
const untracked = streaming ? "" : [...fixture(trackedCount - 1, count, false)].join("");
const used = process.cpuUsage();
const started = performance.now();
let result: ReturnType<typeof parseCheckoutFileChanges>;
if (streaming) {
  const changes: ReturnType<typeof parseCheckoutFileChanges> = [];
  const trackedFields = createTrackedCheckoutFields(changes);
  const untrackedFields = createUntrackedCheckoutFields(changes);
  for (const part of fixture(0, trackedCount, true)) trackedFields.write(Buffer.from(part));
  trackedFields.finish();
  for (const part of fixture(trackedCount - 1, count, false))
    untrackedFields.write(Buffer.from(part));
  untrackedFields.finish();
  result = sortAndDeduplicateCheckoutChanges(changes);
} else if (baseline) {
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
    streaming,
    elapsedMs: elapsed,
    processCpuMs: (consumed.user + consumed.system) / 1000,
    peakRssKiB: process.resourceUsage().maxRSS,
  }),
);
