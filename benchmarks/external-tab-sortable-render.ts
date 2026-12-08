import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const count = Number(process.argv[2] ?? 512);
const samples = Number(process.argv[3] ?? 5);
const source = resolve(process.argv[4] ?? "paseo");
assert(Number.isSafeInteger(count) && count > 0);
assert(Number.isSafeInteger(samples) && samples > 0);

const load = createRequire(resolve(source, "packages/app/package.json"));
const { createElement } = load("react") as typeof import("react");
const { renderToStaticMarkup } = load("react-dom/server") as typeof import("react-dom/server");
const { SortableInlineList } = load(
  resolve(source, "packages/app/src/components/sortable-inline-list.web.tsx"),
) as typeof import("../paseo/packages/app/src/components/sortable-inline-list.web");

const ids = Array.from({ length: count }, (_, index) => `chat-${index}`);
const rail = createElement(SortableInlineList<string>, {
  data: ids,
  keyExtractor: (id: string) => id,
  renderItem: ({ item }) => createElement("button", { "data-tab": item }, item),
  externalDndContext: true,
  useDragHandle: true,
});

const times = [];
for (let sample = 0; sample < samples; sample++) {
  const start = performance.now();
  const html = renderToStaticMarkup(rail);
  times.push(performance.now() - start);
  assert.equal(html.match(/data-tab=/g)?.length, count);
  assert(html.includes(`data-tab="${ids.at(-1)}"`));
}

times.sort((a, b) => a - b);
console.log(JSON.stringify({ count, samples, medianMs: times[Math.floor(samples / 2)] }));
