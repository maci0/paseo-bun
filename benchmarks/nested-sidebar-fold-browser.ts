import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "../paseo/node_modules/playwright/index.mjs";

const [source, baseline = "v0.3.1"] = process.argv.slice(2);
assert(source, "Pass the Nested Workspaces checkout");
const dir = await mkdtemp(join(tmpdir(), "paseo-sidebar-fold-"));
async function bundle(ref?: string) {
  for (const file of ["web.ts", "project-key.ts", "tree.ts", "sidebar-mutations.ts"]) {
    const read = ref && Bun.spawnSync(["git", "-C", source!, "show", `${ref}:client/${file}`]);
    if (read) assert.equal(read.exitCode, 0, read.stderr.toString());
    let content = read ? read.stdout.toString() : await Bun.file(join(source!, "client", file)).text();
    if (file === "web.ts") {
      content = content.replace('import { Platform } from "react-native";', 'const Platform = { OS: "web" };');
      content += "\nObject.assign(window, { nestSidebarProjects });\n";
    }
    await Bun.write(join(dir, file), content);
  }
  const build = await Bun.build({ entrypoints: [join(dir, "web.ts")], format: "iife" });
  assert(build.success, build.logs.map(String).join("\n"));
  return build.outputs[0]!.text();
}

try {
  const scripts = [await bundle(baseline), await bundle()];
  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
  try {
    for (const [count, optimized] of [[10_000, false], [10_000, true], [100_000, false], [100_000, true]] as const) {
      const page = await browser.newPage();
      try {
        await page.addScriptTag({ content: scripts[Number(optimized)] });
        const result = await page.evaluate(async (count) => {
          const host = window as typeof window & { nestSidebarProjects(fn: () => Promise<[]>): () => void };
          let scheduled: FrameRequestCallback | undefined;
          window.requestAnimationFrame = (callback) => { scheduled = callback; return 1; };
          const flush = async () => {
            await Promise.resolve();
            const callback = scheduled;
            scheduled = undefined;
            callback?.(performance.now());
          };
          const section = (path: string, attrs = "") =>
            `<div style="flex-shrink:0" ${attrs}><div role="group"><button data-testid="sidebar-project-row-host:local:${path}"></button></div></div>`;
          document.body.innerHTML = '<main style="height:600px;overflow:auto;display:flex;flex-direction:column;" data-testid="sidebar-project-workspace-list-scroll">' +
            section("/parent/a", 'id="child"') + section("/parent", 'id="parent"') +
            Array.from({ length: count - 2 }, (_, i) => section(`/other-${i}`)).join("") + "</main>";
          const dispose = host.nestSidebarProjects(async () => []);
          await flush();
          const parent = document.querySelector("#parent > div")!;
          const child = document.querySelector<HTMLElement>("#child")!;
          if (child.style.display !== "none" || child.style.paddingLeft !== "12px") {
            throw new Error("Initial nested section not folded");
          }
          const durations: number[] = [];
          const withLayout: number[] = [];
          void document.body.offsetHeight;
          for (let i = 0; i < 20; i++) {
            const expanding = i % 2 === 0;
            const start = performance.now();
            if (expanding) {
              const row = document.createElement("button");
              row.dataset.testid = "sidebar-workspace-row-example";
              parent.append(row);
            } else parent.lastElementChild!.remove();
            await flush();
            durations.push(performance.now() - start);
            void document.body.offsetHeight;
            withLayout.push(performance.now() - start);
            if (child.style.display !== (expanding ? "" : "none")) throw new Error("Unexpected fold state");
          }
          const row = document.createElement("button");
          row.dataset.testid = "sidebar-workspace-row-example";
          parent.append(row);
          await Promise.resolve();
          document.querySelector("main")!.insertAdjacentHTML("beforeend", section("/parent/b", 'id="sibling"'));
          await flush();
          const sibling = document.querySelector<HTMLElement>("#sibling")!;
          if (sibling.style.paddingLeft !== "12px" || sibling.style.display === "none") {
            throw new Error("Batched project insertion did not rebuild placements");
          }
          const last = document.querySelector<HTMLElement>(
            `button[data-testid="sidebar-project-row-host:local:/other-${count - 3}"]`,
          );
          last?.focus();
          if (!last || document.activeElement !== last) throw new Error("Project button is not keyboard-focusable");
          dispose();
          if (child.style.paddingLeft !== "") throw new Error("Styles were not restored");
          const midpoint = (samples: number[]) => samples.sort((a, b) => a - b)[samples.length / 2];
          return { medianMs: midpoint(durations), layoutMedianMs: midpoint(withLayout) };
        }, count);
        console.log(JSON.stringify({ count, optimized, ...result }));
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
