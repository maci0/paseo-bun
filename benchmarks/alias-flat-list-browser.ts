import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { chromium } from "../paseo/node_modules/playwright/index.mjs";

const directory = await mkdtemp(join(tmpdir(), "paseo-alias-list-"));
const entry = join(directory, "fixture.tsx");
await symlink(new URL("../paseo/node_modules", import.meta.url).pathname, join(directory, "node_modules"));
await writeFile(entry, `
      import React from "react";
      import { createRoot } from "react-dom/client";
      import { FlatList, ScrollView, Text, View } from "react-native-web";
      const count = Number(window.bench.count);
      const rows = Array.from({length: count}, (_, i) => "alias-" + i);
      const row = (name) => <View testID="alias-bench-row" style={{height:44}}><Text>{name}</Text></View>;
      const start = performance.now();
      createRoot(document.getElementById("root")).render(
        window.bench.virtual
          ? <FlatList data={rows} keyExtractor={name => name} initialNumToRender={12} renderItem={({item}) => row(item)} />
          : <ScrollView>{rows.map(name => <React.Fragment key={name}>{row(name)}</React.Fragment>)}</ScrollView>
      );
      requestAnimationFrame(function measure() {
        const mounted = document.querySelectorAll('[data-testid="alias-bench-row"]').length;
        if (!mounted) { requestAnimationFrame(measure); return; }
        window.result = {mounted, elapsedMs: performance.now() - start};
      });
`);
const build = await Bun.build({
  entrypoints: [entry],
  define: { "process.env.NODE_ENV": '"production"' },
});
await rm(directory, { recursive: true, force: true });
assert(build.success, build.logs.map(String).join("\n"));
const script = await build.outputs[0]!.text();
const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
try {
  for (const [count, virtual] of [[10_000, false], [10_000, true], [100_000, true]] as const) {
    for (let sample = 0; sample < 3; sample++) {
      const page = await browser.newPage();
      try {
        await page.setContent('<main id="root" style="height:600px; display:flex; flex-direction:column"></main>');
        await page.evaluate((bench) => Object.assign(window, { bench }), { count, virtual });
        await page.addScriptTag({ content: script });
        const result = await (await page.waitForFunction("window.result")).jsonValue() as { mounted: number; elapsedMs: number };
        assert(virtual ? result.mounted < 100 : result.mounted === count);
        console.log(JSON.stringify({ count, virtual, ...result }));
      } finally {
        await page.close();
      }
    }
  }
} finally {
  await browser.close();
}
