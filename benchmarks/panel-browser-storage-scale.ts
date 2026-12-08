import assert from "node:assert/strict";
import { closeSync, mkdtempSync, openSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "../paseo/node_modules/playwright/index.mjs";

const workspaces = Number(process.argv[2] ?? 100_000_000);
assert(Number.isSafeInteger(workspaces) && workspaces >= 1000);
const scratch = mkdtempSync(join(tmpdir(), "paseo-panel-scale-"));
const groupCount = 256;

function groupOf(key: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < key.length; index++) {
    hash = Math.imul(hash ^ key.charCodeAt(index), 0x01000193);
  }
  return (hash ^ (hash >>> 16)) & 255;
}

try {
  const files = Array.from({ length: groupCount }, (_, id) =>
    openSync(join(scratch, String(id)), "w"),
  );
  const buffers: string[] = Array.from({ length: groupCount }, () => "");
  const counts = new Uint32Array(groupCount);
  try {
    for (let index = 0; index < workspaces; index++) {
      const key = `w${index}`;
      const group = groupOf(key);
      buffers[group] += (counts[group]++ ? "," : "") + `"${key}":["."]`;
      if (buffers[group].length >= 64_000) {
        writeSync(files[group], buffers[group]);
        buffers[group] = "";
      }
    }
    for (let id = 0; id < groupCount; id++) writeSync(files[id], buffers[id]);
  } finally {
    for (const file of files) closeSync(file);
  }
  assert.equal(
    counts.reduce((sum, count) => sum + count, 0),
    workspaces,
  );
  console.log(`Generated ${workspaces} fixture entries in ${groupCount} groups`);
  const bundle = await Bun.build({
    entrypoints: [new URL("./panel-browser-storage-stream.ts", import.meta.url).pathname],
    target: "browser",
  });
  assert(bundle.success, bundle.logs.join("\n"));
  const module = await bundle.outputs[0].text();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/")
        return new Response("<!doctype html><title>Panel scale benchmark</title>", {
          headers: { "Content-Type": "text/html" },
        });
      if (path === "/fixture.js")
        return new Response(module, { headers: { "Content-Type": "text/javascript" } });
      const group = /^\/groups\/(\d{1,3})$/.exec(path)?.[1];
      return group && Number(group) < groupCount
        ? new Response(Bun.file(join(scratch, group)))
        : new Response(null, { status: 404 });
    },
  });
  try {
    const browser = await chromium.launchPersistentContext(join(scratch, "chromium"), {
      headless: true,
    });
    try {
      const page = browser.pages()[0];
      await page.goto(server.url.href);
      const groups = [...counts.keys()].filter((id) => counts[id] > 0);
      await page.evaluate(async (groupIds) => {
        const fixture = await import("/fixture.js");
        await fixture.fillPanelGroups(groupIds);
      }, groups);
      console.log(`Seeded ${groups.length} IndexedDB groups`);
      await page.reload();
      console.log(
        JSON.stringify(
          await page.evaluate(async (count) => {
            const fixture = await import("/fixture.js");
            return fixture.measureStreamedCatalog(count);
          }, workspaces),
        ),
      );
    } finally {
      await browser.close();
    }
  } finally {
    await server.stop(true);
  }
} finally {
  rmSync(scratch, { recursive: true });
}
