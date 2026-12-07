import assert from "node:assert/strict";
import { createChangedFileSelection } from "../paseo/packages/app/src/git/changed-file-selection.ts";

const count = Number(process.argv[2] ?? 10_000);
const changes = Number(process.argv[3] ?? 20_000);
assert(Number.isSafeInteger(count) && count >= 2);
assert(Number.isSafeInteger(changes) && changes > 0);

const baseline = process.argv[4] === "--broadcast";
const selection = createChangedFileSelection();
const paths = Array.from({ length: count }, (_, index) => `src/${index}.ts`);
const broadcast: Array<() => void> = [];
let notifications = 0;
let selectedReads = 0;
let selectedPath: string;
for (const path of paths) {
  const listener = () => {
    notifications++;
    if (baseline ? selectedPath === path : selection.isSelected(path)) selectedReads++;
  };
  if (baseline) broadcast.push(listener);
  else selection.subscribe(path, listener);
}

const start = performance.now();
for (let change = 0; change < changes; change++) {
  const path = paths[change % count]!;
  if (baseline) {
    selectedPath = path;
    for (const listener of broadcast) listener();
  } else {
    selection.select(path);
  }
}
const wallMs = performance.now() - start;
assert.equal(selectedReads, changes);
assert.equal(notifications, baseline ? count * changes : changes * 2 - 1);
console.log({ count, changes, notifications, wallMs });
