import assert from "node:assert/strict";
import {
  resolveFileFilterView,
  type FileFilterResponse,
} from "../paseo/packages/app/src/file-explorer/filter/internal/model.ts";

const updates = Number(process.argv[2] ?? 10_000);
assert(Number.isSafeInteger(updates) && updates > 1);
const response: FileFilterResponse = {
  query: "doc",
  entries: Array.from({ length: 100 }, (_, index) => ({
    path: `docs/folder-${index % 5}/doc-${index}.md`,
    kind: "file",
  })),
};
const input = {
  query: "docs",
  response,
  error: null,
  isFetching: true,
  showHiddenFiles: false,
};
const baseline = process.env.PASEO_BENCH_FILE_FILTER_BASELINE;
const before: typeof resolveFileFilterView | undefined = baseline
  ? (await import(baseline)).resolveFileFilterView
  : undefined;

for (const resolve of before
  ? [before, resolveFileFilterView, resolveFileFilterView, before]
  : [resolveFileFilterView]) {
  const expected = resolve(input);
  assert.equal(expected.status, "results");
  let result: ReturnType<typeof resolve> | undefined;
  const started = performance.now();
  for (let update = 0; update < updates; update++) {
    result = resolve({ ...input, query: update % 2 ? "docs" : "docs/" });
  }
  const elapsedMs = performance.now() - started;
  assert.deepEqual(result, expected);
  console.log(
    JSON.stringify({
      updates,
      entries: response.entries.length,
      baseline: resolve === before,
      elapsedMs,
    }),
  );
}
