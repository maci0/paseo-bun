import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const directory = process.argv[2];
if (!directory) throw new Error("Pass the Playwright output directory");
const files = (await readdir(directory, { recursive: true })).filter((path) =>
  path.endsWith("/ui-action-timing.json"),
);
if (files.length === 0) throw new Error("No UI action recordings found");

interface Recording {
  test: string[];
  status: string;
  samples: { event: string; target: string; dispatchMs: number; nextFrameMs: number | null }[];
}
type Bucket = { dispatch: number[]; frames: number[] };
const actions = new Map<string, Bucket>();
const coverage: {
  test: string[];
  status: string;
  events: number;
  actions: number;
  eventsWithFrame: number;
}[] = [];

for (const file of files.sort()) {
  const recording = JSON.parse(await readFile(join(directory, file), "utf8")) as Recording;
  const keys = new Set<string>();
  for (const sample of recording.samples) {
    const key = JSON.stringify([recording.test[0], sample.event, sample.target]);
    keys.add(key);
    let bucket = actions.get(key);
    if (!bucket) {
      bucket = { dispatch: [], frames: [] };
      actions.set(key, bucket);
    }
    bucket.dispatch.push(sample.dispatchMs);
    if (sample.nextFrameMs !== null) bucket.frames.push(sample.nextFrameMs);
  }
  coverage.push({
    test: recording.test,
    status: recording.status,
    events: recording.samples.length,
    actions: keys.size,
    eventsWithFrame: recording.samples.filter((sample) => sample.nextFrameMs !== null).length,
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
    samples: bucket.dispatch.length,
    missingFrame: bucket.dispatch.length - bucket.frames.length,
    dispatchMs: latency(bucket.dispatch),
    nextFrameMs: latency(bucket.frames),
  };
});
timings.sort((left, right) => (right.nextFrameMs?.p95 ?? 0) - (left.nextFrameMs?.p95 ?? 0));
interface Suite {
  title: string;
  suites?: Suite[];
  specs?: { title: string }[];
}

function testPaths(suite: Suite, parents: string[] = []): string[][] {
  const path = [...parents, suite.title];
  return [
    ...(suite.specs ?? []).map((spec) => [...path, spec.title]),
    ...(suite.suites ?? []).flatMap((child) => testPaths(child, path)),
  ];
}

const inventoryPath = process.argv[3];
const resume = process.argv[4] === "--test-list";
if (resume && !inventoryPath) throw new Error("Pass the Playwright inventory to build a test list");
const recorded = new Map(coverage.map((entry) => [JSON.stringify(entry.test), entry]));
const inventory = inventoryPath
  ? ((await Bun.file(inventoryPath).json()) as { suites: Suite[] }).suites.flatMap((suite) =>
      testPaths(suite),
    )
  : null;
const missing = inventory?.flatMap((test) => {
  const entry = recorded.get(JSON.stringify(test));
  if (!entry) return [{ test, reason: "no recording" }];
  if (entry.status !== "passed") return [{ test, reason: entry.status }];
  if (entry.events === 0) return [{ test, reason: "no trusted UI event" }];
  return entry.eventsWithFrame === 0 ? [{ test, reason: "no next-frame timing" }] : [];
});
if (resume) {
  for (const { test, reason } of missing ?? []) {
    if (reason === "no recording" || reason === "interrupted") {
      console.log(`[browser] › ${test.join(" › ")}`);
    }
  }
  process.exit(0);
}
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
