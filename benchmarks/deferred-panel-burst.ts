import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { deferWebPersistWrites } from "../paseo/packages/app/src/storage/deferred-web-persist-storage.ts";

const baselinePath = process.argv[2];
assert(baselinePath, "Pass the baseline storage source path");
const { deferWebPersistWrites: baseline } = (await import(pathToFileURL(baselinePath).href)) as {
  deferWebPersistWrites: typeof deferWebPersistWrites;
};
const workspaces = Number(process.argv[3] ?? 1_000_000);
assert(Number.isSafeInteger(workspaces) && workspaces > 0);
const expandedPathsByWorkspace: Record<string, string[]> = {};
for (let index = 0; index < workspaces; index++) {
  expandedPathsByWorkspace[`workspace:${index}`] = [".", "src"];
}

for (const defer of [baseline, deferWebPersistWrites, deferWebPersistWrites, baseline]) {
  const firstCommit = Promise.withResolvers<void>();
  const page = new EventTarget();
  let latestWidth = 0;
  let serializationMs = 0;
  let writes = 0;
  type State = { expandedPathsByWorkspace: typeof expandedPathsByWorkspace; sidebarWidth: number };
  const storage = defer<State>(
    {
      getItem: () => null,
      removeItem: () => {},
      async setItem(_key, value) {
        const started = performance.now();
        const json = JSON.stringify(value);
        serializationMs += performance.now() - started;
        assert(json.length > workspaces);
        latestWidth = value.state.sidebarWidth;
        if (++writes === 1) await firstCommit.promise;
      },
    },
    page,
  );
  for (let sidebarWidth = 320; sidebarWidth < 328; sidebarWidth++) {
    void storage.setItem("panel", { state: { expandedPathsByWorkspace, sidebarWidth } });
    await Bun.sleep(60);
  }
  firstCommit.resolve();
  await storage.getItem("panel");
  assert.equal(latestWidth, 327);
  assert.equal(writes, defer === baseline ? 8 : 2);
  console.log(
    JSON.stringify({
      workspaces,
      version: defer === baseline ? "baseline" : "backpressure",
      writes,
      serializationMs,
    }),
  );
}
