import { createPersistJsonPartsStorage } from "../paseo/packages/app/src/storage/persist-json-parts.ts";
import { createBrowserPanelBackingStorage } from "../paseo/packages/app/src/stores/panel-store/browser-persistence.ts";
import { PanelPathCatalog } from "../paseo/packages/app/src/stores/panel-store/path-catalog.ts";
import { createBucketedPanelPersistenceSchemas } from "../paseo/packages/app/src/stores/panel-store/state.ts";
import { createValidatedPersistStorage } from "../paseo/packages/app/src/storage/validated-persist-storage.ts";

const key = "panel-state";
const field = "expandedPathsByWorkspace";

export async function fillPanelGroups(groups: number[]) {
  const storage = createPersistJsonPartsStorage(() => localStorage, indexedDB, localStorage);
  const parts = new Map<string, string | undefined>([
    ["header", '{"state":{"sidebarWidth":320'],
    [field, `,"${field}":{`],
    [field + ":hashed", ""],
  ]);
  for (const id of groups) {
    const response = await fetch(`/groups/${id}`);
    if (!response.ok) throw new Error(`Could not load fixture group ${id}`);
    const part = `${field}:${id}`;
    if (parts.size > 3) parts.set(`${field}:separator:${id}`, ",");
    parts.set(part, await response.text());
    const snapshot = new Map(parts);
    snapshot.set(field + ":end", "}");
    snapshot.set("footer", '},"version":17}');
    await storage.writeParts(key, snapshot);
    parts.set(part, undefined);
  }
}

export async function measureStreamedCatalog(workspaces: number) {
  function openPanel() {
    const backing = createBrowserPanelBackingStorage(() => localStorage, indexedDB);
    const schemas = createBucketedPanelPersistenceSchemas();
    return createValidatedPersistStorage(backing, schemas.readSchema, {
      read: backing.read,
      write: backing.write,
      writeSchema: schemas.writeSchema,
    });
  }
  const storage = openPanel();
  const start = performance.now();
  const restored = await storage.getItem(key);
  const restoreMs = performance.now() - start;
  const catalog = restored?.state.expandedPathsByWorkspace;
  if (!(catalog instanceof PanelPathCatalog)) throw new Error("Missing browser path catalog");
  const workspace = `w${workspaces - 1}`;
  const lookupStarted = performance.now();
  await catalog.load(workspace);
  if (catalog.get(workspace)?.[0] !== ".") throw new Error("Missing final fixture entry");
  const lookupMs = performance.now() - lookupStarted;
  const editStarted = performance.now();
  await storage.setItem(key, {
    version: 17,
    state: { expandedPathsByWorkspace: catalog.set(workspace, ["edited"]), sidebarWidth: 321 },
  });
  const editMs = performance.now() - editStarted;

  const final = await openPanel().getItem(key);
  const saved = final?.state.expandedPathsByWorkspace;
  if (!(saved instanceof PanelPathCatalog)) throw new Error("Missing saved path catalog");
  await Promise.all([
    saved.load(workspace),
    saved.load("w0"),
    saved.load(`w${Math.floor(workspaces / 2)}`),
  ]);
  if (
    saved.get(workspace)?.[0] !== "edited" ||
    saved.get("w0")?.[0] !== "." ||
    saved.get(`w${Math.floor(workspaces / 2)}`)?.[0] !== "." ||
    final.state.sidebarWidth !== 321
  ) {
    throw new Error("Saved edit or unrelated workspace did not survive reload");
  }
  return { workspaces, restoreMs, lookupMs, editMs };
}
