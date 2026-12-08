import assert from "node:assert/strict";
import { isHiddenExplorerPath } from "../paseo/packages/app/src/file-explorer/visibility.ts";

const checks = Number(process.argv[2] ?? 100_000_000);
const baselinePath = process.argv[3];
const baseline: typeof isHiddenExplorerPath | undefined = baselinePath
  ? (await import(baselinePath)).isHiddenExplorerPath
  : undefined;
const paths = [
  "packages/server/src/index.ts",
  "packages/app/src/components/editor.tsx",
  "workspace/src/../lib/index.ts",
  "./docs/usage/README.md",
  "workspace/src/./index.ts",
  "scripts/bin/.cache/retained.txt",
  ".git/objects/ab/cd",
  "workspace/src/..history",
];
assert(Number.isSafeInteger(checks) && checks > 0 && checks % paths.length === 0);
const expected = (checks / paths.length) * 3;
if (process.argv.includes("--chromium")) {
  assert(baselinePath, "Pass the baseline source path for --chromium");
  const { chromium } = await import("../paseo/node_modules/playwright/index.mjs");
  const transpiler = new Bun.Transpiler({ loader: "ts", target: "browser" });
  const sources = await Promise.all(
    [
      baselinePath,
      new URL("../paseo/packages/app/src/file-explorer/visibility.ts", import.meta.url),
    ].map(async (path) => transpiler.transformSync(await Bun.file(path).text())),
  );
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const samples = await page.evaluate(
      async ({ sources, paths, checks }) => {
        const implementations = await Promise.all(
          sources.map(async (source) => {
            const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
            try {
              return (await import(url)).isHiddenExplorerPath as (path: string) => boolean;
            } finally {
              URL.revokeObjectURL(url);
            }
          }),
        );
        const samples = [];
        for (const variant of [0, 1, 1, 0]) {
          const check = implementations[variant]!;
          let hidden = 0;
          const started = performance.now();
          for (let index = 0; index < checks; index++) {
            hidden += Number(check(paths[index % paths.length]!));
          }
          samples.push({
            checks,
            baseline: variant === 0,
            elapsedMs: performance.now() - started,
            hidden,
          });
        }
        return samples;
      },
      { sources, paths, checks },
    );
    for (const sample of samples) {
      assert.equal(sample.hidden, expected);
      console.log(JSON.stringify(sample));
    }
  } finally {
    await browser.close();
  }
  process.exit(0);
}

for (const check of baseline
  ? [baseline, isHiddenExplorerPath, isHiddenExplorerPath, baseline]
  : [isHiddenExplorerPath]) {
  let hidden = 0;
  const started = performance.now();
  for (let index = 0; index < checks; index++) {
    hidden += Number(check(paths[index % paths.length]!));
  }
  const elapsedMs = performance.now() - started;
  assert.equal(hidden, expected);
  console.log(JSON.stringify({ checks, baseline: check === baseline, elapsedMs, hidden }));
}
