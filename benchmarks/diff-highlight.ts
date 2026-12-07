import assert from "node:assert/strict";
import * as current from "../paseo/packages/server/src/server/utils/diff-highlighter.ts";

const lines = Number(process.argv[2] ?? 100_000);
assert(Number.isSafeInteger(lines) && lines > 1);
const baselinePath = process.argv[3];
const variants: [string, typeof current][] = baselinePath
  ? [
      ["baseline", await import(baselinePath)],
      ["current", current],
    ]
  : [["current", current]];
const prefix = "\n".repeat(lines - 1);
const oldLine = "const value = 1;";
const newLine = "const value = 2;";
const options = { oldFileContent: prefix + oldLine, newFileContent: prefix + newLine };
const diff = `diff --git a/sample.ts b/sample.ts
--- a/sample.ts
+++ b/sample.ts
@@ -${lines} +${lines} @@
-${oldLine}
+${newLine}
`;
const samples = new Map(variants.map(([name]) => [name, [] as number[]]));
for (let run = 0; run < 11; run++) {
  for (const [name, variant] of run % 2 === 0 ? variants : [...variants].reverse()) {
    const [file] = variant.parseDiff(diff);
    Bun.gc(true);
    const start = performance.now();
    const result = await variant.highlightDiffWithFileContent(file!, ".", options);
    const elapsed = performance.now() - start;
    const changed = result.hunks[0]!.lines.filter((line) => line.type !== "header");
    assert.deepEqual(
      changed.map((line) => line.tokens?.map((token) => token.text).join("")),
      [oldLine, newLine],
    );
    if (run > 0) samples.get(name)!.push(elapsed);
  }
}
for (const [name, times] of samples) {
  times.sort((a, b) => a - b);
  console.log(JSON.stringify({ name, lines, medianMs: (times[4]! + times[5]!) / 2, times }));
}
