import assert from "node:assert/strict";
import * as sidebar from "../paseo/packages/app/src/hooks/sidebar-workspaces-view-model.ts";
import type {
  SidebarWorkspacePlacement,
  ProjectStatusSession,
} from "../paseo/packages/app/src/hooks/sidebar-workspaces-view-model.ts";
import type { WorkspaceDescriptor } from "../paseo/packages/app/src/stores/session-store.ts";

const count = Number(process.argv[2] ?? 1_000_000);
const urgent = process.argv[3] ?? "first";
const notifications = Number(process.argv[4] ?? 1);
assert(Number.isSafeInteger(notifications) && notifications > 0);
assert(Number.isSafeInteger(count) && count > 0);
assert(["first", "last", "none"].includes(urgent));

const done = { id: "", status: "done", statusEnteredAt: null } as WorkspaceDescriptor;
const needsInput = {
  id: "urgent",
  status: "needs_input",
  statusEnteredAt: null,
} as WorkspaceDescriptor;
const workspaces = {
  *[Symbol.iterator]() {
    for (let index = 0; index < count; index++) {
      const needsAttention =
        (urgent === "first" && index === 0) || (urgent === "last" && index === count - 1);
      yield { serverId: "host", workspaceId: needsAttention ? needsInput.id : String(index) };
    }
  },
} as readonly SidebarWorkspacePlacement[];

let reads = 0;
// Model direct hits in the workspace index without storing the generated descriptors.
const byId = new Map<string, WorkspaceDescriptor>();
byId.has = () => true;
byId.get = (id) => {
  reads++;
  if (id === needsInput.id) return needsInput;
  done.id = id;
  return done;
};
const session: ProjectStatusSession = { workspaces: byId, workspaceAgentActivity: new Map() };
const { deriveProjectStatusBucket, createSidebarProjectStatusSelector } = sidebar;
const evaluate =
  notifications > 1 && createSidebarProjectStatusSelector
    ? createSidebarProjectStatusSelector(workspaces)
    : (state: { sessions: Record<string, ProjectStatusSession> }) =>
        deriveProjectStatusBucket({ workspaces, sessions: state.sessions });
const expected = urgent === "none" ? "done" : "needs_input";
if (notifications > 1) assert.equal(evaluate({ sessions: { host: session } }), expected);
reads = 0;
const started = performance.now();
for (let index = 0; index < notifications; index++) {
  assert.equal(evaluate({ sessions: { host: { ...session }, unrelated: session } }), expected);
}
const wallMs = performance.now() - started;
assert(reads >= 0 && reads <= count * notifications);
console.log(JSON.stringify({ count, urgent, status: expected, notifications, reads, wallMs }));
