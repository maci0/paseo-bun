import assert from "node:assert/strict";
import { startResizeHandleDrag } from "../paseo/packages/app/src/components/resize-handle-drag.ts";
import { MIN_SPLIT_SIZE } from "../paseo/packages/app/src/stores/workspace-layout-constants.ts";

const moves = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(moves) && moves >= 2);
const sizes = [0.25, 0.25, ...Array<number>(30).fill(0.5 / 30)];
const index = 0;
const moving = process.argv.includes("--moving");

// Previous preview path for a valid adjacent pair.
function previousDrag(preview: (next: number[]) => void, commit: (next: number[]) => void) {
  let pending: number[] | null = null;
  return {
    move(deltaRatio: number) {
      const next = sizes.slice();
      const left = sizes[index];
      const pair = left + sizes[index + 1];
      const minLeft = Math.min(MIN_SPLIT_SIZE, pair / 2);
      next[index] = Math.min(pair - minLeft, Math.max(minLeft, left + deltaRatio));
      next[index + 1] = pair - next[index];
      pending = next;
      preview(next);
    },
    finish() {
      if (pending) commit(pending);
    },
  };
}

function time(baseline: boolean) {
  let previews = 0;
  let committedSizes = sizes;
  const preview = () => {
    previews++;
  };
  const commit = (next: number[]) => {
    committedSizes = next;
  };
  const drag = baseline
    ? previousDrag(preview, commit)
    : startResizeHandleDrag({ sizes, index, preview, commit });
  const start = performance.now();
  for (let move = 0; move < moves; move++) {
    // Move farther towards the clamp each time, then return to the pane's movable range.
    const clampedDelta = move === moves - 1 ? 0.05 : 1 + move / moves;
    drag.move(moving ? 0.05 + 0.01 * (move % 2) : clampedDelta);
  }
  drag.finish();
  return { previews, committedSizes, wallMs: performance.now() - start };
}

const before = time(true);
const after = time(false);
assert.deepEqual(after.committedSizes, before.committedSizes);
assert.equal(before.previews, moves);
assert.equal(after.previews, moving ? moves : 2);
console.log(
  JSON.stringify({
    moves,
    panes: sizes.length,
    moving,
    before: { previews: before.previews, wallMs: before.wallMs },
    after: { previews: after.previews, wallMs: after.wallMs },
  }),
);
