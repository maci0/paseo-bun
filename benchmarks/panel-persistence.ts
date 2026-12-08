import assert from "node:assert/strict";
import {
  createPanelSerializer,
  createPanelWriteSchema,
  PanelPersistedStateSchema,
} from "../paseo/packages/app/src/stores/panel-store/state.ts";
import { deferWebPersistWrites } from "../paseo/packages/app/src/storage/deferred-web-persist-storage.ts";
import { createValidatedPersistStorage } from "../paseo/packages/app/src/storage/validated-persist-storage.ts";

const workspaces = Number(process.argv[2] ?? 100_000);
const updates = 8;
assert(Number.isSafeInteger(workspaces) && workspaces > 0);
const paths = [".", "src", "src/components", "docs"];
const expandedPathsByWorkspace = Object.fromEntries(
  Array.from({ length: workspaces }, (_, index) => [`workspace:${index}`, paths]),
);
const compareValidation = process.argv.includes("--compare-validation");
const compareSerialization = process.argv.includes("--compare-serialization");
const runs = compareSerialization
  ? [false, true, true, false].map((cachedSerialization) => ({
      deferred: true,
      cachedValidation: true,
      cachedSerialization,
    }))
  : compareValidation
    ? [false, true, true, false].map((cachedValidation) => ({
        deferred: true,
        cachedValidation,
        cachedSerialization: false,
      }))
    : [false, true, true, false].map((deferred) => ({
        deferred,
        cachedValidation: false,
        cachedSerialization: false,
      }));
for (const { deferred, cachedValidation, cachedSerialization } of runs) {
  let serialized = "";
  let writes = 0;
  const page = new EventTarget();
  const storage = createValidatedPersistStorage(
    {
      getItem: () => serialized || null,
      setItem: (_key, value) => {
        if (compareSerialization) assert(Buffer.byteLength(value) > workspaces);
        serialized = value;
        writes++;
      },
      removeItem: () => {
        serialized = "";
      },
    },
    PanelPersistedStateSchema,
    {
      skipUnchanged: true,
      writeSchema: cachedValidation ? createPanelWriteSchema() : undefined,
      serialize: cachedSerialization ? createPanelSerializer() : undefined,
    },
  );
  const persistence = deferred ? deferWebPersistWrites(storage, page) : storage;
  if (compareValidation || compareSerialization) {
    await storage.setItem("panel-state", {
      state: { expandedPathsByWorkspace, sidebarWidth: 319 },
      version: 17,
    });
    writes = 0;
  }
  const started = performance.now();
  for (let update = 0; update < updates; update++) {
    void persistence.setItem("panel-state", {
      state: { expandedPathsByWorkspace, sidebarWidth: 320 + update },
      version: 17,
    });
  }
  const eventMs = performance.now() - started;
  const flushStarted = performance.now();
  page.dispatchEvent(new Event("pagehide"));
  const flushMs = performance.now() - flushStarted;
  assert.equal(writes, deferred ? 1 : updates);
  const restored = await persistence.getItem("panel-state");
  assert.equal(restored?.state.sidebarWidth, 320 + updates - 1);
  assert.deepEqual(
    restored?.state.expandedPathsByWorkspace?.[`workspace:${workspaces - 1}`],
    paths,
  );
  console.log(
    JSON.stringify({
      workspaces,
      deferred,
      cachedValidation,
      cachedSerialization,
      updates,
      eventMs,
      flushMs,
      writes,
    }),
  );
}
