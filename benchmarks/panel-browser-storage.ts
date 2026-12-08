import assert from "node:assert/strict";
import { chromium } from "../paseo/node_modules/playwright/index.mjs";

const workspaces = Number(process.argv[2] ?? 50_000);
assert(Number.isSafeInteger(workspaces) && workspaces > 0);
const parts = process.argv.includes("--parts");
const hydration = process.argv.includes("--hydration");
const overflow = hydration || process.argv.includes("--overflow");
const bundle = await Bun.build({
  entrypoints: [new URL("./panel-browser-storage-fixture.ts", import.meta.url).pathname],
  target: "browser",
});
assert(bundle.success, bundle.logs.join("\n"));
const script = await bundle.outputs[0].text();
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route("http://panel-storage.test/", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Panel storage</title>",
    }),
  );
  await page.goto("http://panel-storage.test/");
  for (const reuseJson of overflow && !hydration ? [true] : [false, true, true, false]) {
    const result = await page.evaluate(
      async ({ script, workspaces, reuseJson, overflow, hydration, parts }) => {
        const url = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
        try {
          const { measure, measureParts } = await import(url);
          if (parts) return await measureParts(workspaces, reuseJson);
          return await measure(workspaces, reuseJson, overflow, hydration ? reuseJson : undefined);
        } finally {
          URL.revokeObjectURL(url);
        }
      },
      { script, workspaces, reuseJson, overflow, hydration, parts },
    );
    console.log(JSON.stringify(result));
  }
} finally {
  await browser.close();
}
