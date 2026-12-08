import assert from "node:assert/strict";
import { createElement } from "../paseo/node_modules/react/index.js";
import { renderToStaticMarkup } from "../paseo/node_modules/react-dom/server.js";
import { useLimitedSidebarGroup } from "../paseo/packages/app/src/components/sidebar/use-limited-sidebar-group.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const repeats = Number(process.argv[3] ?? 10);
assert(Number.isSafeInteger(count) && count > 7);
assert(Number.isSafeInteger(repeats) && repeats > 0);
const item = { serverId: "host", workspaceId: "done" };
const items: (typeof item)[] = Array(count).fill(item);
let statusReads = 0;
const policy = {
  kind: "workspaces" as const,
  getStatusBucket: () => {
    statusReads++;
    return "done" as const;
  },
};

function Group({ collapsed }: { collapsed: boolean }) {
  const input = { items, collapsed, selection: null, expanded: false, policy };
  const result = useLimitedSidebarGroup(input);
  return createElement("div", {}, collapsed ? 0 : result.visibleItems.length);
}

const started = performance.now();
for (let index = 0; index < repeats; index++) {
  assert.equal(renderToStaticMarkup(createElement(Group, { collapsed: true })), "<div>0</div>");
}
const ms = performance.now() - started;
const collapsedReads = statusReads;
assert.equal(renderToStaticMarkup(createElement(Group, { collapsed: false })), "<div>7</div>");
assert.equal(statusReads - collapsedReads, count - 7);
console.log(JSON.stringify({ count, repeats, collapsedReads, ms }));
