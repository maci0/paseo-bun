import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { parsePartialJsonObject } from "../paseo/packages/server/src/server/agent/providers/claude/partial-json.ts";

interface PartialParseResult<T> {
  value: T;
  nextIndex: number;
  complete: boolean;
}

function baselineSkipWhitespace(input: string, index: number): number {
  let currentIndex = index;
  while (currentIndex < input.length && /\s/u.test(input[currentIndex] ?? "")) {
    currentIndex += 1;
  }
  return currentIndex;
}

function baselineParsePartialString(
  input: string,
  index: number,
): PartialParseResult<string> | null {
  if (input[index] !== '"') {
    return null;
  }

  let currentIndex = index + 1;
  let value = "";

  while (currentIndex < input.length) {
    const character = input[currentIndex];
    if (character === '"') {
      return {
        value,
        nextIndex: currentIndex + 1,
        complete: true,
      };
    }

    if (character === "\\") {
      const escapeCharacter = input[currentIndex + 1];
      if (escapeCharacter === undefined) {
        return {
          value,
          nextIndex: input.length,
          complete: false,
        };
      }

      switch (escapeCharacter) {
        case '"':
        case "\\":
        case "/":
          value += escapeCharacter;
          currentIndex += 2;
          continue;
        case "b":
          value += "\b";
          currentIndex += 2;
          continue;
        case "f":
          value += "\f";
          currentIndex += 2;
          continue;
        case "n":
          value += "\n";
          currentIndex += 2;
          continue;
        case "r":
          value += "\r";
          currentIndex += 2;
          continue;
        case "t":
          value += "\t";
          currentIndex += 2;
          continue;
        case "u": {
          const hex = input.slice(currentIndex + 2, currentIndex + 6);
          if (hex.length < 4 || !/^[0-9a-fA-F]{4}$/u.test(hex)) {
            return {
              value,
              nextIndex: input.length,
              complete: false,
            };
          }
          value += String.fromCodePoint(Number.parseInt(hex, 16));
          currentIndex += 6;
          continue;
        }
        default:
          return {
            value,
            nextIndex: input.length,
            complete: false,
          };
      }
    }

    value += character;
    currentIndex += 1;
  }

  return {
    value,
    nextIndex: input.length,
    complete: false,
  };
}

function baselineParsePartialLiteral(
  input: string,
  index: number,
): PartialParseResult<boolean | null> | null {
  const remaining = input.slice(index);
  if (remaining.startsWith("true")) {
    return { value: true, nextIndex: index + 4, complete: true };
  }
  if (remaining.startsWith("false")) {
    return { value: false, nextIndex: index + 5, complete: true };
  }
  if (remaining.startsWith("null")) {
    return { value: null, nextIndex: index + 4, complete: true };
  }
  return null;
}

function baselineParsePartialNumber(
  input: string,
  index: number,
): PartialParseResult<number> | null {
  const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/u.exec(input.slice(index));
  if (!match?.[0]) {
    return null;
  }

  return {
    value: Number(match[0]),
    nextIndex: index + match[0].length,
    complete: true,
  };
}

function baselineParsePartialArray(
  input: string,
  index: number,
): PartialParseResult<unknown[]> | null {
  if (input[index] !== "[") {
    return null;
  }

  const values: unknown[] = [];
  let currentIndex = index + 1;

  while (currentIndex <= input.length) {
    currentIndex = baselineSkipWhitespace(input, currentIndex);
    const nextCharacter = input[currentIndex];

    if (nextCharacter === "]") {
      return {
        value: values,
        nextIndex: currentIndex + 1,
        complete: true,
      };
    }

    if (nextCharacter === undefined) {
      return {
        value: values,
        nextIndex: input.length,
        complete: false,
      };
    }

    const parsedValue = baselineParsePartialJsonValue(input, currentIndex);
    if (!parsedValue) {
      return {
        value: values,
        nextIndex: currentIndex,
        complete: false,
      };
    }

    values.push(parsedValue.value);
    currentIndex = baselineSkipWhitespace(input, parsedValue.nextIndex);

    if (!parsedValue.complete) {
      return {
        value: values,
        nextIndex: currentIndex,
        complete: false,
      };
    }

    const delimiter = input[currentIndex];
    if (delimiter === ",") {
      currentIndex += 1;
      continue;
    }
    if (delimiter === "]") {
      return {
        value: values,
        nextIndex: currentIndex + 1,
        complete: true,
      };
    }
    if (delimiter === undefined) {
      return {
        value: values,
        nextIndex: input.length,
        complete: false,
      };
    }

    return {
      value: values,
      nextIndex: currentIndex,
      complete: false,
    };
  }

  return {
    value: values,
    nextIndex: input.length,
    complete: false,
  };
}

function baselineParsePartialObject(
  input: string,
  index: number,
): PartialParseResult<Record<string, unknown>> | null {
  if (input[index] !== "{") {
    return null;
  }

  const value: Record<string, unknown> = {};
  let currentIndex = index + 1;

  while (currentIndex <= input.length) {
    currentIndex = baselineSkipWhitespace(input, currentIndex);
    const nextCharacter = input[currentIndex];

    if (nextCharacter === "}") {
      return {
        value,
        nextIndex: currentIndex + 1,
        complete: true,
      };
    }

    if (nextCharacter === undefined) {
      return {
        value,
        nextIndex: input.length,
        complete: false,
      };
    }

    const parsedKey = baselineParsePartialString(input, currentIndex);
    if (!parsedKey?.complete) {
      return {
        value,
        nextIndex: parsedKey?.nextIndex ?? currentIndex,
        complete: false,
      };
    }

    currentIndex = baselineSkipWhitespace(input, parsedKey.nextIndex);
    if (input[currentIndex] !== ":") {
      return {
        value,
        nextIndex: currentIndex,
        complete: false,
      };
    }

    currentIndex = baselineSkipWhitespace(input, currentIndex + 1);
    const parsedMemberValue = baselineParsePartialJsonValue(input, currentIndex);
    if (!parsedMemberValue) {
      return {
        value,
        nextIndex: currentIndex,
        complete: false,
      };
    }

    if (!parsedMemberValue.complete) {
      return {
        value,
        nextIndex: baselineSkipWhitespace(input, parsedMemberValue.nextIndex),
        complete: false,
      };
    }

    value[parsedKey.value] = parsedMemberValue.value;
    currentIndex = baselineSkipWhitespace(input, parsedMemberValue.nextIndex);

    const delimiter = input[currentIndex];
    if (delimiter === ",") {
      currentIndex += 1;
      continue;
    }
    if (delimiter === "}") {
      return {
        value,
        nextIndex: currentIndex + 1,
        complete: true,
      };
    }
    if (delimiter === undefined) {
      return {
        value,
        nextIndex: input.length,
        complete: false,
      };
    }

    return {
      value,
      nextIndex: currentIndex,
      complete: false,
    };
  }

  return {
    value,
    nextIndex: input.length,
    complete: false,
  };
}

function baselineParsePartialJsonValue(
  input: string,
  index: number,
): PartialParseResult<unknown> | null {
  const currentIndex = baselineSkipWhitespace(input, index);
  const character = input[currentIndex];

  if (character === undefined) {
    return null;
  }

  if (character === '"') {
    return baselineParsePartialString(input, currentIndex);
  }
  if (character === "{") {
    return baselineParsePartialObject(input, currentIndex);
  }
  if (character === "[") {
    return baselineParsePartialArray(input, currentIndex);
  }
  if (character === "t" || character === "f" || character === "n") {
    return baselineParsePartialLiteral(input, currentIndex);
  }
  if (character === "-" || /\d/u.test(character)) {
    return baselineParsePartialNumber(input, currentIndex);
  }

  return null;
}

function baselineParsePartialJsonObject(
  input: string,
): { value: Record<string, unknown>; complete: boolean } | null {
  const currentIndex = baselineSkipWhitespace(input, 0);
  const parsed = baselineParsePartialObject(input, currentIndex);
  if (!parsed) {
    return null;
  }

  return {
    value: parsed.value,
    complete: parsed.complete && baselineSkipWhitespace(input, parsed.nextIndex) === input.length,
  };
}

function buildCodeLines(targetBytes: number): string {
  const lines: string[] = [];
  let size = 0;
  let i = 0;
  while (size < targetBytes) {
    const line = `export function handleDelta_${i}(input: string, flags: boolean): string {\n  const label = "chunk-${i}\\tvalue=${i * 17}";\n  return \`\${label}:\${input}\\u0021\`;\n}\n`;
    lines.push(line);
    size += line.length;
    i += 1;
  }
  return lines.join("");
}

function buildUnescapedText(targetBytes: number): string {
  const block = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_-./: ";
  const reps = Math.ceil(targetBytes / block.length);
  return block.repeat(reps).slice(0, targetBytes);
}

function buildGrowingPrefixes(fullJson: string, stepBytes: number): string[] {
  const prefixes: string[] = [];
  for (let len = stepBytes; len < fullJson.length; len += stepBytes) {
    prefixes.push(fullJson.slice(0, len));
  }
  prefixes.push(fullJson);
  return prefixes;
}

function buildDenseLiteralNumberJson(itemCount: number): string {
  const items = Array.from({ length: itemCount }, (_, i) => ({
    id: i,
    active: i % 2 === 0,
    deleted: i % 5 === 0 ? true : false,
    note: i % 3 === 0 ? null : `item-${i}`,
    score: Number(((i - itemCount / 2) * 0.125).toFixed(4)),
    sci: i % 4 === 0 ? 1.25e-5 : -9.5e4,
    flags: [true, false, null, 0, -1, 42, 3.14159],
  }));
  return JSON.stringify({ version: 2, ok: true, error: null, count: itemCount, items }, null, 2);
}

function runStream(
  prefixes: readonly string[],
  fn: (input: string) => { value: Record<string, unknown>; complete: boolean } | null,
): number {
  let completed = 0;
  for (let i = 0; i < prefixes.length; i += 1) {
    const res = fn(prefixes[i]!);
    if (res?.complete) {
      completed += 1;
    }
  }
  return completed;
}

function benchSync(fn: () => unknown, warmup: number, runs: number): number {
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

const write10kJson = JSON.stringify({
  file_path: "packages/server/src/server/agent/providers/claude/example.ts",
  content: buildCodeLines(10_000),
});
const write10kPrefixes = buildGrowingPrefixes(write10kJson, 128);

const edit50kJson = JSON.stringify({
  file_path: "packages/server/src/server/agent/providers/claude/large-module.ts",
  old_string: buildCodeLines(24_000),
  new_string: buildCodeLines(26_000),
  replace_all: false,
});
const edit50kPrefixes = buildGrowingPrefixes(edit50kJson, 512);

const unescaped50kJson = JSON.stringify({
  file_path: "packages/server/src/data/blob.txt",
  content: buildUnescapedText(50_000),
});
const unescaped50kPrefixes = buildGrowingPrefixes(unescaped50kJson, 512);

const denseJson = buildDenseLiteralNumberJson(250);
const densePrefixes = buildGrowingPrefixes(denseJson, 256);

const scenarios: Array<{ label: string; prefixes: readonly string[]; reps: number }> = [
  {
    label: `Write stream 10 KB (${write10kPrefixes.length} chunks)`,
    prefixes: write10kPrefixes,
    reps: 5,
  },
  {
    label: `Edit stream 50 KB (${edit50kPrefixes.length} chunks)`,
    prefixes: edit50kPrefixes,
    reps: 2,
  },
  {
    label: `Write unescaped 50 KB (${unescaped50kPrefixes.length} chunks)`,
    prefixes: unescaped50kPrefixes,
    reps: 2,
  },
  {
    label: `Dense literals/numbers (${densePrefixes.length} chunks)`,
    prefixes: densePrefixes,
    reps: 2,
  },
];

console.log("Server Claude partial-json Benchmark (median ms)");
console.log("=".repeat(96));

for (const { label, prefixes, reps } of scenarios) {
  for (let i = 0; i < prefixes.length; i += 1) {
    const chunk = prefixes[i]!;
    const baseResult = baselineParsePartialJsonObject(chunk);
    const optResult = parsePartialJsonObject(chunk);
    assert.deepEqual(optResult, baseResult, `Mismatch for ${label} at chunk ${i}`);
  }

  const baseMs = benchSync(
    () => {
      for (let r = 0; r < reps; r += 1) {
        runStream(prefixes, baselineParsePartialJsonObject);
      }
    },
    1,
    5,
  );
  const optMs = benchSync(
    () => {
      for (let r = 0; r < reps; r += 1) {
        runStream(prefixes, parsePartialJsonObject);
      }
    },
    2,
    7,
  );
  const speedup = baseMs / optMs;

  console.log(
    `${label.padEnd(44)} | base: ${baseMs.toFixed(2).padStart(8)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(7)}ms | ${speedup.toFixed(1).padStart(6)}x`,
  );
}
