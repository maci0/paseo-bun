import assert from "node:assert/strict";
import {
  buildVisibleComboboxOptions,
  orderVisibleComboboxOptions,
  type ComboboxOptionModel,
} from "../paseo/packages/app/src/components/ui/combobox-options.ts";

const count = Number(process.argv[2] ?? 100_000_000);
assert(Number.isSafeInteger(count) && count > 1);
const first = { id: "first", label: "First option" };
const last = { id: "last", label: "Last option" };
const options = Array<ComboboxOptionModel>(count).fill(first);
options[count - 1] = last;
const input = {
  options,
  searchQuery: "",
  searchable: true,
  allowCustomValue: false,
  customValuePrefix: "",
};

const start = performance.now();
const visible = buildVisibleComboboxOptions(input);
assert.equal(visible, options);
assert.equal(orderVisibleComboboxOptions(visible, "below-search"), options);
const elapsed = performance.now() - start;
assert.equal(visible.length, count);
assert.equal(visible[0], first);
assert.equal(visible[count - 1], last);
console.log(JSON.stringify({ options: count, preparationMs: elapsed }));

if (process.argv.includes("--legacy")) {
  // The previous empty-query path passed every record as an argument to push.
  const copied: ComboboxOptionModel[] = [];
  try {
    copied.push(...options);
    assert.equal(copied.length, count);
    console.log(JSON.stringify({ legacy: "copied", options: count }));
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    console.log(JSON.stringify({ legacy: "RangeError", options: count, message: error.message }));
  }
}

if (process.argv.includes("--refine-custom")) {
  const baselinePath = process.argv[3];
  const variants = baselinePath?.startsWith("/")
    ? [
        (await import(baselinePath))
          .buildVisibleComboboxOptions as typeof buildVisibleComboboxOptions,
        buildVisibleComboboxOptions,
      ]
    : [buildVisibleComboboxOptions];
  for (const build of variants) {
    // Prime the candidate cache as if the user had just typed the shorter query.
    build({ ...input, searchQuery: "last op", allowCustomValue: true });
    const start = performance.now();
    const refined = build({ ...input, searchQuery: "last option", allowCustomValue: true });
    const refinementMs = performance.now() - start;
    assert.deepEqual(refined, [last]);
    console.log(
      JSON.stringify({
        options: count,
        variant: build === buildVisibleComboboxOptions ? "after" : "before",
        refinementMs,
      }),
    );
  }
}
