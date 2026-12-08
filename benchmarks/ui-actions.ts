import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const directory = process.argv[2];
if (!directory) throw new Error("Pass the Playwright output directory");
const argumentsAfterDirectory = process.argv.slice(3);
const inventoryPath = argumentsAfterDirectory[0]?.startsWith("--")
  ? undefined
  : argumentsAfterDirectory.shift();
const directories = [directory];
let resume = false;
let limit = Infinity;
for (const argument of argumentsAfterDirectory) {
  if (argument === "--test-list") resume = true;
  else if (argument.startsWith("--include=")) directories.push(argument.slice("--include=".length));
  else if (argument.startsWith("--limit=")) {
    limit = Number(argument.slice("--limit=".length));
    if (!Number.isSafeInteger(limit) || limit < 1)
      throw new Error("Expected a positive batch size");
  } else throw new Error(`Unknown option: ${argument}`);
}
if (resume && !inventoryPath) throw new Error("Pass the Playwright inventory to build a test list");
if (limit !== Infinity && !resume) throw new Error("--limit requires --test-list");

interface Recording {
  test: string[];
  status: string;
  samples: { event: string; target: string; dispatchMs: number | null; nextFrameMs: number | null }[];
}
type Bucket = { samples: number; dispatch: number[]; frames: number[] };
const actions = new Map<string, Bucket>();
const coverage: {
  test: string[];
  status: string;
  events: number;
  actions: number;
  eventsWithFrame: number;
}[] = [];

function recordingQuality(recording: Recording, eventsWithFrame: number) {
  if (recording.status !== "passed") return 0;
  if (eventsWithFrame > 0) return 3;
  return recording.samples.length > 0 ? 2 : 1;
}

const selected = new Map<
  string,
  { file: string; quality: number; status: string; events: number; eventsWithFrame: number }
>();
for (const root of directories) {
  const files = (await readdir(root, { recursive: true })).filter((path) =>
    path.endsWith("/ui-action-timing.json"),
  );
  for (const path of files.sort()) {
    const file = join(root, path);
    const recording = JSON.parse(await readFile(file, "utf8")) as Recording;
    const key = JSON.stringify(recording.test);
    const eventsWithFrame = recording.samples.filter(
      (sample) => sample.nextFrameMs !== null,
    ).length;
    const quality = recordingQuality(recording, eventsWithFrame);
    const previous = selected.get(key);
    if (!previous || quality >= previous.quality) {
      selected.set(key, {
        file,
        quality,
        status: recording.status,
        events: recording.samples.length,
        eventsWithFrame,
      });
    }
  }
}
interface Suite {
  title: string;
  suites?: Suite[];
  specs?: { title: string; tests?: { annotations?: { type: string }[] }[] }[];
}

function testPaths(suite: Suite, parents: string[] = []): { test: string[]; fixme: boolean }[] {
  const path = [...parents, suite.title];
  return [
    ...(suite.specs ?? []).map((spec) => ({
      test: [...path, spec.title],
      fixme: Boolean(
        spec.tests?.length &&
        spec.tests.every((test) => test.annotations?.some(({ type }) => type === "fixme")),
      ),
    })),
    ...(suite.suites ?? []).flatMap((child) => testPaths(child, path)),
  ];
}

const inventory = inventoryPath
  ? ((await Bun.file(inventoryPath).json()) as { suites: Suite[] }).suites.flatMap((suite) =>
      testPaths(suite),
    )
  : null;
const missing = inventory?.flatMap(({ test, fixme }) => {
  const entry = selected.get(JSON.stringify(test));
  if (!entry) return [{ test, reason: fixme ? "fixme" : "no recording" }];
  if (entry.status !== "passed") return [{ test, reason: entry.status }];
  if (entry.events === 0) return [{ test, reason: "no trusted UI event" }];
  return entry.eventsWithFrame === 0 ? [{ test, reason: "no next-frame timing" }] : [];
});
if (resume) {
  const unrecorded = (missing ?? []).filter(
    ({ reason }) => reason === "no recording" || reason === "interrupted",
  );
  for (const { test } of unrecorded.slice(0, limit)) {
    console.log(`[browser] › ${test.join(" › ")}`);
  }
  process.exit(0);
}
if (selected.size === 0 && !resume) throw new Error("No UI action recordings found");
for (const { file, eventsWithFrame } of selected.values()) {
  const recording = JSON.parse(await readFile(file, "utf8")) as Recording;
  const keys = new Set<string>();
  for (const sample of recording.samples) {
    const key = JSON.stringify([recording.test[0], sample.event, sample.target]);
    keys.add(key);
    let bucket = actions.get(key);
    if (!bucket) {
      bucket = { samples: 0, dispatch: [], frames: [] };
      actions.set(key, bucket);
    }
    bucket.samples += 1;
    if (sample.dispatchMs !== null) bucket.dispatch.push(sample.dispatchMs);
    if (sample.nextFrameMs !== null) bucket.frames.push(sample.nextFrameMs);
  }
  coverage.push({
    test: recording.test,
    status: recording.status,
    events: recording.samples.length,
    actions: keys.size,
    eventsWithFrame,
  });
}

function latency(values: number[]) {
  if (values.length === 0) return null;
  values.sort((left, right) => left - right);
  const percentile = (p: number) => Number(values[Math.ceil(values.length * p) - 1]!.toFixed(2));
  return { p50: percentile(0.5), p95: percentile(0.95), max: percentile(1) };
}

const timings = [...actions].map(([key, bucket]) => {
  const [spec, event, target] = JSON.parse(key) as [string, string, string];
  return {
    spec,
    event,
    target,
    samples: bucket.samples,
    missingFrame: bucket.samples - bucket.frames.length,
    dispatchMs: latency(bucket.dispatch),
    nextFrameMs: latency(bucket.frames),
  };
});
timings.sort((left, right) => (right.nextFrameMs?.p95 ?? 0) - (left.nextFrameMs?.p95 ?? 0));
const totals = {
  inventoriedScenarios: inventory?.length ?? null,
  recordedScenarios: coverage.length,
  events: coverage.reduce((count, entry) => count + entry.events, 0),
  eventsWithFrame: coverage.reduce((count, entry) => count + entry.eventsWithFrame, 0),
  actionGroups: timings.length,
  gapsByReason: Object.fromEntries(
    Map.groupBy(missing ?? [], (entry) => entry.reason)
      .entries()
      .map(([reason, entries]) => [reason, entries.length]),
  ),
};
console.log(JSON.stringify({ totals, coverage, missing, timings }, null, 2));
