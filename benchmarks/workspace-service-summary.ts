import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { selectWorkspaceServiceSummary } from "../paseo/packages/app/src/components/sidebar/workspace-meta-row/service-summary";

const [baselinePath, countArg = "10000", passesArg = "10000", samplesArg = "5"] =
  process.argv.slice(2);
const count = Number(countArg);
const passes = Number(passesArg);
const samples = Number(samplesArg);
assert(baselinePath, "Pass the absolute path to the baseline service-summary.ts");
assert([count, passes, samples].every((value) => Number.isSafeInteger(value) && value > 0));

const baseline = (await import(pathToFileURL(baselinePath).href))
  .selectWorkspaceServiceSummary as typeof selectWorkspaceServiceSummary;
type Script = Parameters<typeof selectWorkspaceServiceSummary>[0][number];
const scripts: Script[] = Array.from({ length: count }, (_, index) => ({
  scriptName: String(index),
  type: "service",
  hostname: "localhost",
  port: null,
  proxyUrl: null,
  lifecycle: "running",
  health: "healthy",
  exitCode: null,
  terminalId: null,
}));

for (const summarize of [baseline, selectWorkspaceServiceSummary]) {
  assert.deepEqual(summarize(scripts), { name: "0", health: "healthy" });
}
const timings = { baseline: [] as number[], candidate: [] as number[] };
for (let sample = 0; sample <= samples; sample++) {
  const order = sample % 2 === 0 ? ["baseline", "candidate"] : ["candidate", "baseline"];
  for (const version of order as Array<keyof typeof timings>) {
    const summarize = version === "baseline" ? baseline : selectWorkspaceServiceSummary;
    const start = performance.now();
    for (let pass = 0; pass < passes; pass++) summarize(scripts);
    if (sample > 0) timings[version].push(performance.now() - start);
  }
}
console.log(JSON.stringify({ count, passes, visitsPerSample: count * passes, timings }));
