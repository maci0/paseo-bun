import assert from "node:assert/strict";
import { z } from "../paseo/node_modules/zod/index.js";
import {
  safeParseSkippingUnknownVariants,
  type WirePath,
  type WireReadResult,
  type WireValidator,
} from "../paseo/packages/protocol/src/validation/unknown-variants.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline implementation of unknown-variants.ts
// ---------------------------------------------------------------------------

function baselineSafeParseSkippingUnknownVariants<T>(
  validator: WireValidator<T>,
  input: unknown,
): WireReadResult<T> {
  const first = validator.safeParse(input);
  if (first.success) return { success: true, data: first.data, skipped: [] };

  const units = new Map<string, { element: WirePath | null; unknownVariant: boolean }>();
  for (const issue of first.error.issues) {
    const { element, value } = baselineLocate(input, issue.path);
    const key = element ? JSON.stringify(element.map(String)) : "";
    const unit = units.get(key) ?? { element, unknownVariant: false };
    unit.unknownVariant ||= value !== undefined && baselineIsUnknownVariant(issue);
    units.set(key, unit);
  }

  const unitList = [...units.values()];
  const unknownVariant = unitList.every((unit) => unit.unknownVariant);
  const fail = { success: false as const, error: first.error, unknownVariant };
  if (!unknownVariant) return fail;
  const elements: WirePath[] = [];
  for (const unit of unitList) {
    if (!unit.element) return fail;
    elements.push(unit.element);
  }

  const skipped = baselineOutermost(elements);
  let pruned = input;
  for (let index = skipped.length - 1; index >= 0; index -= 1) {
    pruned = baselineRemoveAt(pruned, skipped[index]!, 0);
  }
  const retry = validator.safeParse(pruned);
  return retry.success ? { success: true, data: retry.data, skipped } : fail;
}

function baselineIsUnknownVariant(issue: z.core.$ZodIssue): boolean {
  if (issue.code === "invalid_value") return true;
  if (issue.code !== "invalid_union" || issue.inclusive === false) return false;
  if (issue.errors.length === 0) return issue.discriminator !== undefined;
  return issue.errors.every((branch) => branch.some(baselineIsUnknownVariant));
}

function baselineLocate(
  input: unknown,
  path: readonly PropertyKey[],
): { element: WirePath | null; value: unknown } {
  let element: WirePath | null = null;
  let value = input;
  for (let depth = 0; depth < path.length; depth += 1) {
    const segment = path[depth];
    if (Array.isArray(value) && typeof segment === "number") {
      element = path.slice(0, depth + 1);
    }
    if (value === null || typeof value !== "object") return { element, value: undefined };
    value = (value as Record<PropertyKey, unknown>)[segment as PropertyKey];
  }
  return { element, value };
}

function baselineIsPrefix(prefix: WirePath, path: WirePath): boolean {
  return prefix.length <= path.length && prefix.every((segment, index) => segment === path[index]);
}

function baselineComparePaths(a: WirePath, b: WirePath): number {
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    const left = a[index];
    const right = b[index];
    if (left === right) continue;
    if (typeof left === "number" && typeof right === "number") return left - right;
    return String(left) < String(right) ? -1 : 1;
  }
  return a.length - b.length;
}

function baselineOutermost(elements: WirePath[]): WirePath[] {
  const sorted = [...elements].sort(baselineComparePaths);
  const kept: WirePath[] = [];
  for (const element of sorted) {
    const previous = kept[kept.length - 1];
    if (!previous || !baselineIsPrefix(previous, element)) kept.push(element);
  }
  return kept;
}

function baselineRemoveAt(value: unknown, path: WirePath, depth: number): unknown {
  const segment = path[depth];
  if (Array.isArray(value)) {
    const position = segment as number;
    if (depth === path.length - 1) {
      return [...value.slice(0, position), ...value.slice(position + 1)];
    }
    const copy = [...value];
    copy[position] = baselineRemoveAt(value[position], path, depth + 1);
    return copy;
  }
  const record = value as Record<PropertyKey, unknown>;
  return {
    ...record,
    [segment as PropertyKey]: baselineRemoveAt(record[segment as PropertyKey], path, depth + 1),
  };
}

// ---------------------------------------------------------------------------
// Schemas, fast AOT-style validators, and dataset builders
// ---------------------------------------------------------------------------

const FlatItemSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("assistant_message"), text: z.string() }),
  z.object({ type: z.literal("user_message"), text: z.string() }),
]);

const FlatTimelineSchema = z.object({
  type: z.literal("session"),
  message: z.object({
    type: z.literal("fetch_agent_timeline_response"),
    payload: z.object({
      entries: z.array(
        z.object({
          seq: z.number(),
          item: FlatItemSchema,
        }),
      ),
    }),
  }),
});

type FlatTimeline = z.infer<typeof FlatTimelineSchema>;

// Fast AOT-style validator matching zod-aot output shape (isolates unknown-variants overhead).
const fastFlatValidator: WireValidator<FlatTimeline> = {
  safeParse(input: unknown) {
    const root = input as FlatTimeline;
    const entries = root.message.payload.entries;
    const issues: z.core.$ZodIssue[] = [];
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]!;
      const itemType = entry.item.type;
      if (itemType !== "assistant_message" && itemType !== "user_message") {
        issues.push({
          code: "invalid_union",
          discriminator: "type",
          errors: [],
          path: ["message", "payload", "entries", i, "item", "type"],
          message: "Invalid input",
        } as z.core.$ZodIssue);
      }
    }
    if (issues.length === 0) {
      return { success: true, data: root };
    }
    return { success: false, error: { issues } as z.ZodError };
  },
};

const NestedTagSchema = z.enum(["assistant_merge", "tool_merge"]);

const NestedTimelineSchema = z.object({
  type: z.literal("session"),
  message: z.object({
    type: z.literal("fetch_agent_timeline_response"),
    payload: z.object({
      entries: z.array(
        z.object({
          seq: z.number(),
          item: FlatItemSchema,
          collapsed: z.array(NestedTagSchema),
        }),
      ),
    }),
  }),
});

type NestedTimeline = z.infer<typeof NestedTimelineSchema>;

const fastNestedValidator: WireValidator<NestedTimeline> = {
  safeParse(input: unknown) {
    const root = input as NestedTimeline;
    const entries = root.message.payload.entries;
    const issues: z.core.$ZodIssue[] = [];
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]!;
      const itemType = entry.item.type;
      if (itemType !== "assistant_message" && itemType !== "user_message") {
        issues.push({
          code: "invalid_union",
          discriminator: "type",
          errors: [],
          path: ["message", "payload", "entries", i, "item", "type"],
          message: "Invalid input",
        } as z.core.$ZodIssue);
      }
      const collapsed = entry.collapsed;
      for (let j = 0; j < collapsed.length; j += 1) {
        const tag = collapsed[j]!;
        if (tag !== "assistant_merge" && tag !== "tool_merge") {
          issues.push({
            code: "invalid_value",
            values: ["assistant_merge", "tool_merge"],
            path: ["message", "payload", "entries", i, "collapsed", j],
            message: "Invalid enum value",
          } as z.core.$ZodIssue);
        }
      }
    }
    if (issues.length === 0) {
      return { success: true, data: root };
    }
    return { success: false, error: { issues } as z.ZodError };
  },
};

function buildFlatTimeline(total: number, unknownCount: number) {
  const step = unknownCount > 0 ? Math.floor(total / unknownCount) : total + 1;
  const entries = Array.from<Record<string, unknown>>({ length: total });
  let placed = 0;
  for (let i = 0; i < total; i += 1) {
    const isUnknown = placed < unknownCount && i % step === 0;
    if (isUnknown) {
      placed += 1;
      entries[i] = {
        seq: i,
        item: { type: `future_variant_${i % 7}`, payload: i },
      };
    } else {
      entries[i] = {
        seq: i,
        item:
          i % 2 === 0
            ? { type: "assistant_message", text: `Chunk ${i}` }
            : { type: "user_message", text: `Prompt ${i}` },
      };
    }
  }
  return {
    type: "session",
    message: {
      type: "fetch_agent_timeline_response",
      payload: { entries },
    },
  };
}

function buildNestedTimeline(total: number, unknownOuter: number, unknownNested: number) {
  const outerStep = Math.floor(total / unknownOuter);
  const nestedStep = Math.floor(total / unknownNested);
  const entries = Array.from<Record<string, unknown>>({ length: total });
  let placedOuter = 0;
  let placedNested = 0;
  for (let i = 0; i < total; i += 1) {
    const isOuterUnknown = placedOuter < unknownOuter && i % outerStep === 0;
    const isNestedUnknown = !isOuterUnknown && placedNested < unknownNested && i % nestedStep === 3;
    if (isOuterUnknown) {
      placedOuter += 1;
      entries[i] = {
        seq: i,
        item: { type: `future_item_${i % 5}`, payload: i },
        collapsed: ["assistant_merge", "future_inner_ignored"],
      };
    } else if (isNestedUnknown) {
      placedNested += 1;
      entries[i] = {
        seq: i,
        item: { type: "assistant_message", text: `Chunk ${i}` },
        collapsed: ["assistant_merge", `future_merge_${i % 3}`, "tool_merge"],
      };
    } else {
      entries[i] = {
        seq: i,
        item:
          i % 2 === 0
            ? { type: "assistant_message", text: `Chunk ${i}` }
            : { type: "user_message", text: `Prompt ${i}` },
        collapsed: ["assistant_merge"],
      };
    }
  }
  return {
    type: "session",
    message: {
      type: "fetch_agent_timeline_response",
      payload: { entries },
    },
  };
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

function bench(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i += 1) {
    fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

interface Scenario {
  name: string;
  validator: WireValidator<unknown>;
  input: unknown;
  expectedSkipped: number;
  warmup: number;
  runs: number;
}

const scenarios: Scenario[] = [
  {
    name: "flat N=5k K=500 unknown (fast AOT-style)",
    validator: fastFlatValidator,
    input: buildFlatTimeline(5_000, 500),
    expectedSkipped: 500,
    warmup: 5,
    runs: 15,
  },
  {
    name: "flat N=5k K=500 unknown (Zod schema)",
    validator: FlatTimelineSchema,
    input: buildFlatTimeline(5_000, 500),
    expectedSkipped: 500,
    warmup: 3,
    runs: 9,
  },
  {
    name: "nested N=5k K=500 (250 outer + 250 inner, fast)",
    validator: fastNestedValidator,
    input: buildNestedTimeline(5_000, 250, 250),
    expectedSkipped: 500,
    warmup: 5,
    runs: 15,
  },
  {
    name: "nested N=5k K=500 (250 outer + 250 inner, Zod)",
    validator: NestedTimelineSchema,
    input: buildNestedTimeline(5_000, 250, 250),
    expectedSkipped: 500,
    warmup: 3,
    runs: 9,
  },
  {
    name: "flat N=5k K=0 valid happy path (fast)",
    validator: fastFlatValidator,
    input: buildFlatTimeline(5_000, 0),
    expectedSkipped: 0,
    warmup: 5,
    runs: 15,
  },
];

function main(): void {
  console.log("Protocol Unknown Variants Benchmark (median ms)");
  console.log("=".repeat(98));

  for (const scenario of scenarios) {
    const snapshot = structuredClone(scenario.input);
    const baselineOut = baselineSafeParseSkippingUnknownVariants(
      scenario.validator,
      scenario.input,
    );
    const optimizedOut = safeParseSkippingUnknownVariants(scenario.validator, scenario.input);

    assert.deepEqual(scenario.input, snapshot, `Input mutated during scenario: ${scenario.name}`);
    assert.deepEqual(optimizedOut, baselineOut, `deepEqual failed for: ${scenario.name}`);
    assert.equal(optimizedOut.success, true, `Expected success for: ${scenario.name}`);
    if (optimizedOut.success) {
      assert.equal(
        optimizedOut.skipped.length,
        scenario.expectedSkipped,
        `Unexpected skipped count for: ${scenario.name}`,
      );
    }

    const baselineMs = bench(
      () => baselineSafeParseSkippingUnknownVariants(scenario.validator, scenario.input),
      scenario.warmup,
      scenario.runs,
    );
    const optimizedMs = bench(
      () => safeParseSkippingUnknownVariants(scenario.validator, scenario.input),
      scenario.warmup,
      scenario.runs,
    );
    const speedup = baselineMs / optimizedMs;
    console.log(
      `${scenario.name.padEnd(48)} | baseline ${baselineMs.toFixed(2).padStart(7)} ms | optimized ${optimizedMs.toFixed(2).padStart(7)} ms | ${speedup.toFixed(2)}x`,
    );
  }
}

main();
