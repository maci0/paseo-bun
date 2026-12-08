import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { PanelPathCatalog } from "../paseo/packages/app/src/stores/panel-store/path-catalog.ts";
import {
  createBucketedPanelPersistenceSchemas,
  createPanelPersistenceSchemas,
  createPanelSerializer,
} from "../paseo/packages/app/src/stores/panel-store/state.ts";
import { createValidatedPersistStorage } from "../paseo/packages/app/src/storage/validated-persist-storage.ts";

type PathRecord = Record<string, string[]>;
interface FlatCatalog {
  set(key: string, paths: string[]): FlatCatalog;
  toRecord(): PathRecord;
}
const baselinePath = process.argv[2];
assert(baselinePath, "Pass the baseline path catalog source");
const { PanelPathCatalog: FlatPanelPathCatalog } = (await import(
  pathToFileURL(baselinePath).href
)) as {
  PanelPathCatalog: { fromRecord(record: PathRecord): FlatCatalog };
};
const workspaces = Number(process.argv[3] ?? 1_000_000);
assert(Number.isSafeInteger(workspaces) && workspaces > 0);
const expandedPathsByWorkspace: PathRecord = {};
for (let index = 0; index < workspaces; index++)
  expandedPathsByWorkspace[`workspace:${index}`] = [".", "src"];
const workspace = `workspace:${workspaces - 1}`;

for (const reuseBuckets of [false, true, true, false]) {
  let saved = "";
  const schemas = reuseBuckets
    ? createBucketedPanelPersistenceSchemas()
    : createPanelPersistenceSchemas();
  const storage = createValidatedPersistStorage(
    {
      getItem: () => saved,
      removeItem: () => {
        throw new Error("Invalid panel snapshot");
      },
      setItem: (_key, value) => {
        assert(Buffer.byteLength(value) > workspaces);
        saved = value;
      },
    },
    schemas.readSchema,
    { writeSchema: schemas.writeSchema, serialize: createPanelSerializer() },
  );
  let flat = reuseBuckets ? undefined : FlatPanelPathCatalog.fromRecord(expandedPathsByWorkspace);
  let bucketed = reuseBuckets ? PanelPathCatalog.fromRecord(expandedPathsByWorkspace) : undefined;
  const persist = () =>
    storage.setItem("panel", {
      state: { expandedPathsByWorkspace: bucketed ?? flat!.toRecord() },
      version: 17,
    });
  const coldStarted = performance.now();
  await persist();
  const coldMs = performance.now() - coldStarted;
  const times = [];
  for (let index = 0; index < 4; index++) {
    const started = performance.now();
    const paths = [".", `src/${index}`];
    flat = flat?.set(workspace, paths);
    bucketed = bucketed?.set(workspace, paths);
    await persist();
    times.push(performance.now() - started);
  }
  const disk = JSON.parse(saved).state.expandedPathsByWorkspace;
  assert.equal(Object.keys(disk).length, workspaces);
  assert.deepEqual(disk[workspace], [".", "src/3"]);
  console.log(JSON.stringify({ workspaces, reuseBuckets, coldMs, times }));
}
