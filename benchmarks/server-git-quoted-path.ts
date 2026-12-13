import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { unquoteGitPath } from "../paseo/packages/server/src/utils/git-quoted-path.ts";

const BASELINE_ESCAPE_BYTES: Record<string, number> = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
  '"': 34,
  "\\": 92,
};

function baselineUnquoteGitPath(value: string): string {
  if (!value.startsWith('"') || !value.endsWith('"')) return value;

  const encoded = value.slice(1, -1);
  const parts: Buffer[] = [];
  let offset = 0;
  for (const match of encoded.matchAll(/\\([0-7]{1,3}|[abfnrtv"\\])/g)) {
    parts.push(Buffer.from(encoded.slice(offset, match.index)));
    const escape = match[1];
    let byte: number;
    if (/^[0-7]/.test(escape)) {
      byte = Number.parseInt(escape, 8);
    } else {
      byte = BASELINE_ESCAPE_BYTES[escape];
    }
    parts.push(Buffer.from([byte]));
    offset = match.index + match[0].length;
  }
  parts.push(Buffer.from(encoded.slice(offset)));
  return Buffer.concat(parts).toString("utf8");
}

function buildMixedPaths(count: number): string[] {
  const paths: string[] = [];
  for (let i = 0; i < count; i++) {
    const kind = i % 10;
    if (kind < 4) {
      // 40% unquoted normal paths
      paths.push(`packages/server/src/features/module-${i}/handler-${i % 17}.ts`);
    } else if (kind < 6) {
      // 20% quoted paths without escapes (fast path)
      paths.push(`"docs/design notes/section ${i}/overview ${i % 11}.md"`);
    } else if (kind < 8) {
      // 20% CJK / emoji octal-escaped paths
      if (i % 2 === 0) {
        paths.push(
          `"src/i18n/\\346\\227\\245\\346\\234\\254\\350\\252\\236/file-${i}-\\344\\270\\255\\346\\226\\207.ts"`,
        );
      } else {
        paths.push(
          `"assets/\\360\\237\\232\\200-release-${i}/caf\\303\\251-\\360\\237\\216\\211.png"`,
        );
      }
    } else if (kind === 8) {
      // 10% control / quote / backslash escapes
      paths.push(`"dir\\\\sub-${i}\\\\\\"quoted\\"\\tline-${i}\\nfile.txt"`);
    } else {
      // 10% mixed literal UTF-8 + octal + invalid/trailing backslash
      paths.push(`"café/日本語-${i}/🚀-\\303\\251\\x\\8\\t\\101\\"`);
    }
  }
  return paths;
}

function runBatch(paths: readonly string[], fn: (value: string) => string): string[] {
  const out: string[] = [];
  for (let i = 0; i < paths.length; i++) {
    out.push(fn(paths[i]!));
  }
  return out;
}

function benchSync(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i++) {
    fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

const PATH_COUNT = 1_000;
const BATCH_REPS = 50;

const mixedPaths = buildMixedPaths(PATH_COUNT);
const quotedPlainPaths = Array.from(
  { length: PATH_COUNT },
  (_, i) => `"docs/design notes/section ${i}/overview.md"`,
);
const octalEscapedPaths = Array.from(
  { length: PATH_COUNT },
  (_, i) =>
    `"src/i18n/\\346\\227\\245\\346\\234\\254\\350\\252\\236/\\360\\237\\232\\200-file-${i}.ts"`,
);
const mixedUtf8EscapedPaths = Array.from(
  { length: PATH_COUNT },
  (_, i) => `"café/日本語-${i}/🚀-\\303\\251\\\\\\"quoted\\"\\t\\x\\8\\"`,
);

const scenarios: Array<[string, readonly string[]]> = [
  [`mixed (${PATH_COUNT} paths x ${BATCH_REPS})`, mixedPaths],
  [`quoted-plain (${PATH_COUNT} paths x ${BATCH_REPS})`, quotedPlainPaths],
  [`octal-cjk-emoji (${PATH_COUNT} paths x ${BATCH_REPS})`, octalEscapedPaths],
  [`mixed-utf8-escapes (${PATH_COUNT} paths x ${BATCH_REPS})`, mixedUtf8EscapedPaths],
];

console.log(`Server unquoteGitPath Benchmark (${PATH_COUNT.toLocaleString()} paths, median ms)`);
console.log("=".repeat(96));

for (const [label, paths] of scenarios) {
  const baseResult = runBatch(paths, baselineUnquoteGitPath);
  const optResult = runBatch(paths, unquoteGitPath);
  assert.deepEqual(optResult, baseResult, `Result mismatch for ${label}`);

  const baseMs = benchSync(
    () => {
      for (let r = 0; r < BATCH_REPS; r++) {
        runBatch(paths, baselineUnquoteGitPath);
      }
    },
    2,
    7,
  );
  const optMs = benchSync(
    () => {
      for (let r = 0; r < BATCH_REPS; r++) {
        runBatch(paths, unquoteGitPath);
      }
    },
    3,
    9,
  );
  const speedup = baseMs / optMs;

  console.log(
    `${label.padEnd(42)} | base: ${baseMs.toFixed(2).padStart(7)}ms | opt: ${optMs
      .toFixed(2)
      .padStart(6)}ms | ${speedup.toFixed(1).padStart(6)}x`,
  );
}
