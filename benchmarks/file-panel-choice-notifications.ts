import assert from "node:assert/strict";
import { FilePanelChoiceModel } from "../paseo/packages/app/src/file-panels/choice/model.ts";
import {
  getFilePanelChoice,
  registerFilePanelChoice,
  subscribeFilePanelChoices,
} from "../paseo/packages/app/src/file-panels/choice/registry.ts";
import type { FilePanel } from "../paseo/packages/app/src/file-panels/panels.ts";

const chats = Number(process.argv[2] ?? 512);
const files = Number(process.argv[3] ?? 16);
const iterations = Number(process.argv[4] ?? 100);
assert([chats, files, iterations].every((count) => Number.isSafeInteger(count) && count > 0));

const identity = { serverId: "host", workspaceId: "workspace", tabId: "opened-file" };
const panel = new FilePanelChoiceModel<FilePanel>({ remember() {} });
for (const filesOnly of [false, true]) {
  const subscriptions = filesOnly ? files : chats + files;
  let notifications = 0;
  const unsubscribe = Array.from({ length: subscriptions }, (_, index) => {
    const tab = { ...identity, tabId: String(index) };
    return subscribeFilePanelChoices(() => {
      getFilePanelChoice(tab);
      notifications++;
    });
  });
  const start = performance.now();
  for (let index = 0; index < iterations; index++) {
    registerFilePanelChoice(identity, panel)();
  }
  const elapsedMs = performance.now() - start;
  assert.equal(notifications, subscriptions * iterations * 2);
  for (const dispose of unsubscribe) dispose();
  console.log(JSON.stringify({ chats, files, filesOnly, notifications, elapsedMs }));
}
