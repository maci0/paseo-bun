import assert from "node:assert/strict";
import {
  computeExecutionOrder,
  type ExecutionOrderResult,
} from "../paseo/packages/server/src/tasks/execution-order.ts";
import {
  getTasksById,
  isTaskExecutableInOrder,
  loadScopedTaskGraph,
} from "../paseo/packages/server/src/tasks/task-graph.ts";
import type { Task, TaskStore } from "../paseo/packages/server/src/tasks/types.ts";

/** Exact pre-optimization `sortByPriorityThenCreated` using uncached `localeCompare`. */
function baselineSortByPriorityThenCreated(a: Task, b: Task): number {
  if (a.priority !== undefined && b.priority === undefined) return -1;
  if (a.priority === undefined && b.priority !== undefined) return 1;
  if (a.priority !== undefined && b.priority !== undefined) {
    if (a.priority !== b.priority) return a.priority - b.priority;
  }
  return a.created.localeCompare(b.created);
}

/** Exact pre-optimization O(N^2 log N) `computeExecutionOrder` baseline. */
async function baselineComputeExecutionOrder(
  store: TaskStore,
  scopeId?: string,
): Promise<ExecutionOrderResult> {
  const graph = await loadScopedTaskGraph(store, scopeId);

  const simDone = new Set(graph.doneTaskIds);
  const remaining = new Set(
    graph.candidates
      .filter((t) => t.status === "open" || t.status === "in_progress")
      .map((t) => t.id),
  );

  const timeline: Task[] = [];
  const orderMap = new Map<string, number>();
  let orderIdx = 0;

  const done = graph.candidates
    .filter((t) => t.status === "done")
    .sort((a, b) => a.created.localeCompare(b.created));
  for (const t of done) {
    timeline.push(t);
    orderMap.set(t.id, orderIdx++);
  }

  while (remaining.size > 0) {
    const readyNow = getTasksById(graph, remaining)
      .filter((task) => isTaskExecutableInOrder(graph, task.id, simDone))
      .sort(baselineSortByPriorityThenCreated);

    if (readyNow.length === 0) break;

    const next = readyNow[0]!;
    timeline.push(next);
    orderMap.set(next.id, orderIdx++);
    simDone.add(next.id);
    remaining.delete(next.id);
  }

  return { timeline, orderMap, blocked: remaining };
}

class BenchmarkTaskStore implements TaskStore {
  private readonly tasks: Task[];
  private readonly taskMap: Map<string, Task>;

  constructor(tasks: Task[]) {
    this.tasks = tasks;
    this.taskMap = new Map(tasks.map((t) => [t.id, t]));
  }

  async list(): Promise<Task[]> {
    return this.tasks;
  }
  async get(id: string): Promise<Task | null> {
    return this.taskMap.get(id) ?? null;
  }
  async getDepTree(): Promise<Task[]> {
    return [];
  }
  async getAncestors(): Promise<Task[]> {
    return [];
  }
  async getChildren(): Promise<Task[]> {
    return [];
  }
  async getReady(): Promise<Task[]> {
    return [];
  }
  async getBlocked(): Promise<Task[]> {
    return [];
  }
  async getClosed(): Promise<Task[]> {
    return [];
  }
  async create(): Promise<Task> {
    throw new Error("Not implemented");
  }
  async update(): Promise<Task> {
    throw new Error("Not implemented");
  }
  async delete(): Promise<void> {
    throw new Error("Not implemented");
  }
  async addDep(): Promise<void> {
    throw new Error("Not implemented");
  }
  async removeDep(): Promise<void> {
    throw new Error("Not implemented");
  }
  async setParent(): Promise<void> {
    throw new Error("Not implemented");
  }
  async addNote(): Promise<void> {
    throw new Error("Not implemented");
  }
  async open(): Promise<void> {
    throw new Error("Not implemented");
  }
  async start(): Promise<void> {
    throw new Error("Not implemented");
  }
  async close(): Promise<void> {
    throw new Error("Not implemented");
  }
  async fail(): Promise<void> {
    throw new Error("Not implemented");
  }
  async addAcceptanceCriteria(): Promise<void> {
    throw new Error("Not implemented");
  }
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type GraphShape = "wide-fanout" | "nested-scopes" | "layered-dag" | "chain-with-cycles";

function buildTaskRelations(
  shape: GraphShape,
  i: number,
  count: number,
  ids: string[],
  rand: () => number,
  initialStatus: Task["status"],
): { status: Task["status"]; parentId?: string; deps: string[] } {
  let status = initialStatus;
  let parentId: string | undefined;
  const deps: string[] = [];

  if (shape === "wide-fanout") {
    if (i === 0) {
      status = "open";
    } else {
      deps.push(ids[0]!);
    }
    return { status, parentId, deps };
  }

  if (shape === "nested-scopes") {
    if (i > 0) {
      parentId = ids[Math.floor((i - 1) / 4)]!;
      if (i > 8 && rand() < 0.35) {
        deps.push(ids[Math.floor(rand() * (i - 1))]!);
      }
      if (rand() < 0.05) {
        status = "done";
      }
    }
    return { status, parentId, deps };
  }

  if (shape === "layered-dag") {
    const layerSize = 25;
    const layer = Math.floor(i / layerSize);
    if (layer > 0) {
      const prevLayerStart = (layer - 1) * layerSize;
      const dep1 = prevLayerStart + Math.floor(rand() * layerSize);
      const dep2 = prevLayerStart + Math.floor(rand() * layerSize);
      deps.push(ids[dep1]!);
      if (dep2 !== dep1) deps.push(ids[dep2]!);
    } else if (rand() < 0.2) {
      status = "done";
    }
    return { status, parentId, deps };
  }

  // chain-with-cycles: mostly linear chain with occasional side branches and a trailing cycle
  if (i >= count - 20) {
    const nextInCycle = i === count - 1 ? count - 20 : i + 1;
    deps.push(ids[nextInCycle]!);
  } else if (i > 0) {
    const prev = i - 1 - (rand() < 0.15 && i > 2 ? 1 : 0);
    deps.push(ids[prev]!);
  }
  return { status, parentId, deps };
}

function buildTasks(
  count: number,
  shape: GraphShape,
  seed: number,
): { tasks: Task[]; scopeId?: string } {
  const rand = createMulberry32(seed);
  const baseMs = Date.parse("2026-01-01T00:00:00.000Z");
  const timestampBuckets = 32;
  const timestamps = Array.from({ length: timestampBuckets }, (_, i) =>
    new Date(baseMs + i * 60_000).toISOString(),
  );
  const ids = Array.from({ length: count }, (_, i) => `task-${i.toString(36)}`);

  const tasks: Task[] = [];
  for (let i = 0; i < count; i++) {
    const id = ids[i]!;
    const created = timestamps[Math.floor(rand() * timestampBuckets)]!;
    const priority = rand() < 0.7 ? Math.floor(rand() * 5) : undefined;
    const initialStatus: Task["status"] = rand() < 0.1 ? "in_progress" : "open";
    const { status, parentId, deps } = buildTaskRelations(
      shape,
      i,
      count,
      ids,
      rand,
      initialStatus,
    );

    tasks.push({
      id,
      title: id,
      status,
      deps,
      parentId,
      body: "",
      acceptanceCriteria: [],
      notes: [],
      created,
      priority,
      raw: "",
    });
  }

  return { tasks, scopeId: shape === "nested-scopes" ? ids[0] : undefined };
}

function normalizeResult(result: ExecutionOrderResult) {
  return {
    timelineIds: result.timeline.map((t) => t.id),
    orderMap: [...result.orderMap.entries()],
    blocked: [...result.blocked],
  };
}

async function measureMedianMs(
  runs: number,
  fn: () => Promise<unknown>,
  warmup = true,
): Promise<number> {
  if (warmup) {
    await fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

interface Scenario {
  name: string;
  count: number;
  shape: GraphShape;
  seed: number;
  baselineRuns: number;
  optimizedRuns: number;
}

const scenarios: Scenario[] = [
  {
    name: "1k wide fanout (priority + created ties)",
    count: 1_000,
    shape: "wide-fanout",
    seed: 101,
    baselineRuns: 3,
    optimizedRuns: 7,
  },
  {
    name: "2k nested epic scopes + deps",
    count: 2_000,
    shape: "nested-scopes",
    seed: 202,
    baselineRuns: 3,
    optimizedRuns: 7,
  },
  {
    name: "5k layered DAG (200 layers x 25)",
    count: 5_000,
    shape: "layered-dag",
    seed: 303,
    baselineRuns: 3,
    optimizedRuns: 7,
  },
  {
    name: "10k chain with trailing cycle",
    count: 10_000,
    shape: "chain-with-cycles",
    seed: 404,
    baselineRuns: 1,
    optimizedRuns: 5,
  },
  {
    name: "20k chain with trailing cycle",
    count: 20_000,
    shape: "chain-with-cycles",
    seed: 505,
    baselineRuns: 1,
    optimizedRuns: 5,
  },
];

console.log("Server task execution-order benchmark (baseline vs optimized)\n");

for (const scenario of scenarios) {
  const { tasks, scopeId } = buildTasks(scenario.count, scenario.shape, scenario.seed);
  const store = new BenchmarkTaskStore(tasks);

  const baselineEqStart = performance.now();
  const baselineRes = await baselineComputeExecutionOrder(store, scopeId);
  const baselineFirstMs = performance.now() - baselineEqStart;

  const optimizedRes = await computeExecutionOrder(store, scopeId);
  assert.deepEqual(
    normalizeResult(optimizedRes),
    normalizeResult(baselineRes),
    `Equivalence mismatch for scenario: ${scenario.name}`,
  );

  const baselineMs =
    scenario.baselineRuns === 1
      ? baselineFirstMs
      : await measureMedianMs(
          scenario.baselineRuns,
          () => baselineComputeExecutionOrder(store, scopeId),
          false,
        );
  const optimizedMs = await measureMedianMs(scenario.optimizedRuns, () =>
    computeExecutionOrder(store, scopeId),
  );
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);

  console.log(
    `${scenario.name}: baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
  );
}
