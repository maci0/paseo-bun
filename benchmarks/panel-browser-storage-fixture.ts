import { createBrowserPanelBackingStorage } from "../paseo/packages/app/src/stores/panel-store/browser-persistence.ts";
import { PanelPathCatalog } from "../paseo/packages/app/src/stores/panel-store/path-catalog.ts";
import {
  createPanelSerializer,
  createBucketedPanelPersistenceSchemas,
  createPanelPersistenceSchemas,
  createPanelWriteSchema,
  PanelPersistedStateSchema,
} from "../paseo/packages/app/src/stores/panel-store/state.ts";
import { createValidatedPersistStorage } from "../paseo/packages/app/src/storage/validated-persist-storage.ts";
import { deferWebPersistWrites } from "../paseo/packages/app/src/storage/deferred-web-persist-storage.ts";

import {
  createPersistOverflowStorage,
  WORKSPACE_LAYOUT_OVERFLOW_MARKER,
} from "../paseo/packages/app/src/storage/persist-overflow.ts";

export async function measure(
  workspaces: number,
  reuseJson: boolean,
  overflow: boolean,
  reuseReadValidation?: boolean,
) {
  const key = "panel-perf";
  const expandedPathsByWorkspace: Record<string, string[]> = {};
  for (let index = 0; index < workspaces; index++) {
    expandedPathsByWorkspace[`workspace:${index}`] = [".", "src", "src/components", "docs"];
  }

  let ioMs = 0;
  let localWrites = 0;
  const backing = overflow
    ? createPersistOverflowStorage(() => localStorage, indexedDB)
    : {
        getItem: (name: string) => localStorage.getItem(name),
        removeItem: (name: string) => localStorage.removeItem(name),
        setItem: (name: string, value: string) => {
          const started = performance.now();
          localStorage.setItem(name, value);
          ioMs = performance.now() - started;
          localWrites++;
        },
      };
  const storage = createValidatedPersistStorage(backing, PanelPersistedStateSchema, {
    writeSchema: createPanelWriteSchema(),
    serialize: reuseJson ? createPanelSerializer() : undefined,
  });
  const page = new EventTarget();
  const deferred = deferWebPersistWrites(storage, page);
  try {
    const firstWriteStarted = performance.now();
    await storage.setItem(key, {
      state: { expandedPathsByWorkspace, sidebarWidth: 319 },
      version: 17,
    });
    const firstWriteMs = performance.now() - firstWriteStarted;
    if (overflow) {
      if (localStorage.getItem(key) !== WORKSPACE_LAYOUT_OVERFLOW_MARKER) {
        throw new Error("Fixture did not exceed the localStorage quota");
      }
      const restored = await storage.getItem(key);
      const paths = restored?.state.expandedPathsByWorkspace;
      if (
        !paths ||
        Object.keys(paths).length !== workspaces ||
        paths[`workspace:${workspaces - 1}`]?.[3] !== "docs" ||
        restored.state.sidebarWidth !== 319
      ) {
        throw new Error("Unexpected panel state after IndexedDB round trip");
      }
      if (reuseReadValidation === undefined) return { workspaces, overflow, firstWriteMs };
      const schemas = reuseReadValidation
        ? createPanelPersistenceSchemas()
        : {
            readSchema: PanelPersistedStateSchema,
            writeSchema: createPanelWriteSchema(),
          };
      const reloadedStorage = createValidatedPersistStorage(backing, schemas.readSchema, {
        writeSchema: schemas.writeSchema,
        serialize: createPanelSerializer(),
      });
      const readStarted = performance.now();
      const reloaded = await reloadedStorage.getItem(key);
      const readMs = performance.now() - readStarted;
      if (!reloaded) throw new Error("Expected restored browser snapshot");
      const writeStarted = performance.now();
      await reloadedStorage.setItem(key, {
        ...reloaded,
        state: { ...reloaded.state, sidebarWidth: 400 },
      });
      const writeMs = performance.now() - writeStarted;
      if ((await reloadedStorage.getItem(key))?.state.sidebarWidth !== 400) {
        throw new Error("Expected saved width after restore");
      }
      return { workspaces, reuseReadValidation, readMs, writeMs };
    }
    const flushes = [];
    for (let sample = 0; sample < 10; sample++) {
      for (let update = 0; update < 8; update++) {
        void deferred.setItem(key, {
          state: { expandedPathsByWorkspace, sidebarWidth: 320 + sample * 8 + update },
          version: 17,
        });
      }
      const started = performance.now();
      page.dispatchEvent(new Event("pagehide"));
      flushes.push({ totalMs: performance.now() - started, ioMs });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const expected = 399;
    const restored = await storage.getItem(key);
    if (
      localWrites !== flushes.length + 1 ||
      restored?.state.sidebarWidth !== expected ||
      restored.state.expandedPathsByWorkspace?.[`workspace:${workspaces - 1}`]?.[3] !== "docs"
    ) {
      throw new Error("Unexpected panel state after browser storage round trip");
    }
    return {
      workspaces,
      reuseJson,
      firstWriteMs,
      payloadChars: localStorage.getItem(key)?.length,
      flushes,
    };
  } finally {
    await storage.removeItem(key);
  }
}

export async function measureParts(
  workspaces: number,
  incremental: boolean,
  readFragments?: boolean,
) {
  const key = "panel-parts-perf";
  function* fixtureRecords() {
    for (let start = 0; start < workspaces; start += 50_000) {
      const record: Record<string, string[]> = {};
      const end = Math.min(start + 50_000, workspaces);
      for (let index = start; index < end; index++) record[`workspace:${index}`] = [".", "src"];
      yield record;
    }
  }
  let catalog = PanelPathCatalog.fromRecords(fixtureRecords());
  const schemas = createBucketedPanelPersistenceSchemas();
  function openStorage() {
    const browser = incremental
      ? createBrowserPanelBackingStorage(() => localStorage, indexedDB)
      : undefined;
    const backing = browser ?? createPersistOverflowStorage(() => localStorage, indexedDB);
    return createValidatedPersistStorage(backing, schemas.readSchema, {
      writeSchema: schemas.writeSchema,
      serialize: createPanelSerializer(),
      write: browser?.write,
      read: readFragments ? browser?.read : undefined,
    });
  }
  const storage = openStorage();
  try {
    const save = (sidebarWidth: number) =>
      storage.setItem(key, {
        state: { expandedPathsByWorkspace: catalog, sidebarWidth },
        version: 17,
      });
    const coldStarted = performance.now();
    await save(320);
    const coldMs = performance.now() - coldStarted;
    const commits = [];
    for (let index = 0; index < 4; index++) {
      const started = performance.now();
      catalog = catalog.set(`workspace:${workspaces - 1}`, [".", `src/${index}`]);
      await save(321 + index);
      commits.push(performance.now() - started);
    }
    const restoreStarted = performance.now();
    let lastTick = restoreStarted;
    let maxIntervalMs = 0;
    let ticks = 0;
    function heartbeat() {
      const now = performance.now();
      maxIntervalMs = Math.max(maxIntervalMs, now - lastTick);
      lastTick = now;
      ticks++;
    }
    const interval = setInterval(heartbeat, 16);
    let restored;
    let restoredCatalog;
    const freshStorage = openStorage();
    try {
      restored = await freshStorage.getItem(key);
      const paths = restored?.state.expandedPathsByWorkspace;
      restoredCatalog =
        paths instanceof PanelPathCatalog ? paths : PanelPathCatalog.fromRecord(paths);
    } finally {
      heartbeat();
      clearInterval(interval);
    }
    const restoreMs = performance.now() - restoreStarted;
    const workspaceKey = `workspace:${workspaces - 1}`;
    const firstLookupStarted = performance.now();
    await restoredCatalog.load?.(workspaceKey);
    const firstPaths = restoredCatalog.get(workspaceKey);
    const firstLookupMs = performance.now() - firstLookupStarted;
    await restoredCatalog.load?.("workspace:0");
    if (
      !restored ||
      restored.state.sidebarWidth !== 324 ||
      firstPaths?.[1] !== "src/3" ||
      restoredCatalog.get("workspace:0")?.[1] !== "src"
    ) {
      throw new Error("Unexpected panel state after IndexedDB commit");
    }
    const firstEditStarted = performance.now();
    await freshStorage.setItem(key, {
      version: 17,
      state: {
        ...restored.state,
        expandedPathsByWorkspace: restoredCatalog.set(workspaceKey, [".", "after-restore"]),
      },
    });
    const firstEditMs = performance.now() - firstEditStarted;
    const reopened = await openStorage().getItem(key);
    const edited = reopened?.state.expandedPathsByWorkspace;
    const reopenedCatalog =
      edited instanceof PanelPathCatalog ? edited : PanelPathCatalog.fromRecord(edited);
    await reopenedCatalog.load?.(workspaceKey);
    await reopenedCatalog.load?.("workspace:0");
    await reopenedCatalog.load?.("workspace:1");
    if (
      reopenedCatalog.get(workspaceKey)?.[1] !== "after-restore" ||
      reopenedCatalog.get("workspace:0")?.[1] !== "src" ||
      (workspaces > 2 && reopenedCatalog.get("workspace:1")?.[1] !== "src")
    ) {
      throw new Error("Editing a loaded group changed an unrelated saved group");
    }
    return {
      workspaces,
      incremental,
      coldMs,
      commits,
      readFragments,
      restoreMs,
      maxIntervalMs,
      ticks,
      firstLookupMs,
      firstEditMs,
    };
  } finally {
    await storage.removeItem(key);
  }
}
