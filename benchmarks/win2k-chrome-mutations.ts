import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "../paseo/node_modules/playwright/index.mjs";

const [source, baseline] = process.argv.slice(2);
assert(source && baseline, "Pass the theme checkout and a Git baseline ref");
const directory = await mkdtemp(join(tmpdir(), "paseo-win2k-bench-"));
async function bundle(ref?: string) {
  const read = (name: string) => ref
    ? Bun.spawnSync(["git", "-C", source!, "show", `${ref}:client/${name}`]).stdout.toString()
    : Bun.file(join(source!, "client", name)).text();
  await Bun.write(join(directory, "chrome.ts"), await read("chrome.ts"));
  const web = (await read("web.ts")).replace('import { Platform } from "react-native";', 'const Platform = { OS: "web" };');
  const entry = join(directory, "web.ts");
  await Bun.write(entry, web + "\nObject.assign(window, { installChrome });\n");
  const built = await Bun.build({ entrypoints: [entry], format: "iife" });
  assert(built.success, built.logs.map(String).join("\n"));
  return built.outputs[0]!.text();
}

try {
  const scripts = [await bundle(baseline), await bundle()];
  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
  try {
    for (const [size, indexed] of [[100_000, false], [100_000, true], [250_000, true]] as const) {
      const page = await browser.newPage();
      try {
        await page.setContent('<main id="fixture"></main>');
        await page.addScriptTag({ content: scripts[Number(indexed)] });
        const result = await page.evaluate(async (size) => {
          const platform = window as typeof window & { installChrome(): () => void };
          let callback: FrameRequestCallback | undefined;
          window.requestAnimationFrame = (next) => { callback = next; return 1; };
          const flush = () => {
            const next = callback;
            callback = undefined;
            next?.(performance.now());
          };
          document.body.style.setProperty("--w2k-active", "1");
          const root = document.querySelector("#fixture")!;
          root.innerHTML = '<button style="border: 1px solid"></button>'.repeat(size);
          const cleanup = platform.installChrome();
          flush();
          const samples: number[] = [];
          for (let index = 0; index < 20; index++) {
            const button = document.createElement("button");
            button.style.border = "1px solid";
            const start = performance.now();
            root.append(button);
            await Promise.resolve();
            flush();
            samples.push(performance.now() - start);
            if (button.getAttribute("data-w2k-push") !== "true") throw new Error("New button was not marked");
          }
          cleanup();
          return samples.sort((a, b) => a - b)[Math.floor(samples.length / 2)];
        }, size);
        console.log(JSON.stringify({ size, indexed, elapsedMs: result }));
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}
