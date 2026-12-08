import { chromium } from "../paseo/node_modules/playwright/index.mjs";

const counts = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [100, 10_000, 100_000];
if (counts.some((count) => !Number.isSafeInteger(count) || count < 1)) {
  throw new Error("Expected positive launcher row counts");
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const count of counts) {
    const results = await page.evaluate((count) => {
      const host = document.createElement("div");
      const fragment = document.createDocumentFragment();
      for (let index = 0; index < count; index++) {
        const row = document.createElement("button");
        row.dataset.newTabLauncherRow = "true";
        fragment.appendChild(row);
      }
      host.appendChild(fragment);
      document.body.appendChild(host);
      const first = host.firstElementChild as HTMLButtonElement;
      first.focus();
      const selector = '[data-new-tab-launcher-row="true"]';
      const iterations = 200;
      const variants = [
        {
          name: "array scan",
          firstRow: () => Array.from(host.querySelectorAll(selector))[0],
          activeRow: () =>
            Array.from(host.querySelectorAll(selector)).find(
              (row) => row === document.activeElement,
            ),
        },
        {
          name: "direct lookup",
          firstRow: () => host.querySelector(selector),
          activeRow: () => {
            const active = document.activeElement;
            return active && host.contains(active) && active.matches(selector) ? active : undefined;
          },
        },
      ];
      const samples = variants.map(({ name }) => ({ name, firstRowMs: [], activeRowMs: [] })) as {
        name: string;
        firstRowMs: number[];
        activeRowMs: number[];
      }[];
      for (let sample = 0; sample < 5; sample++) {
        for (const index of sample % 2 === 0 ? [0, 1] : [1, 0]) {
          const variant = variants[index]!;
          const output = samples[index]!;
          for (const operation of ["firstRow", "activeRow"] as const) {
            const started = performance.now();
            for (let iteration = 0; iteration < iterations; iteration++) {
              if (variant[operation]() !== first) throw new Error("Wrong launcher row");
            }
            output[`${operation}Ms`].push(performance.now() - started);
          }
        }
      }
      host.remove();
      return samples.map(({ name, firstRowMs, activeRowMs }) => ({
        name,
        count,
        iterations,
        firstRowMs: firstRowMs.sort((a, b) => a - b)[2],
        activeRowMs: activeRowMs.sort((a, b) => a - b)[2],
      }));
    }, count);
    for (const result of results) console.log(JSON.stringify(result));
  }
} finally {
  await browser.close();
}
