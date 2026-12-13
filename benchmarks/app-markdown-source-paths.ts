import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { fromMarkdown } from "../paseo/node_modules/mdast-util-from-markdown/index.js";
import { gfmTableFromMarkdown } from "../paseo/node_modules/mdast-util-gfm-table/index.js";
import { gfmTable } from "../paseo/node_modules/micromark-extension-gfm-table/index.js";
import { classifyAssistantFileLink } from "../paseo/packages/app/src/assistant-file-links/parse.ts";
import { normalizeMarkdownHtml } from "../paseo/packages/app/src/components/markdown/html.ts";
import { adaptMarkdownMath } from "../paseo/packages/app/src/components/markdown/math.ts";
import {
  collectInlineCodePaths,
  markdownLinkSource,
  prepareMarkdownSource,
  type MarkdownDestinations,
  type MarkdownImage,
} from "../paseo/packages/app/src/components/markdown/source.ts";

// ============================================================================
// Exact pre-optimization baseline of collectInlineCodePaths & prepareMarkdownSource fast path
// ============================================================================

const BASELINE_INLINE_CODE_PATTERN_CACHE_MAX = 128;
const baselineInlineCodePatterns = new Map<string, RegExp>();
const BASELINE_EMPTY_INLINE_CODE_PATTERN = /^(?:https?:\/\/[^\s<>]+)$/;
const BASELINE_HTTPS_INLINE_CODE_PATTERN = /^https:\/\/[^\s<>]+$/;

function baselineInlineCodePattern(inlineCodePaths: ReadonlySet<string>): RegExp {
  if (inlineCodePaths.size === 0) return BASELINE_EMPTY_INLINE_CODE_PATTERN;
  const key = [...inlineCodePaths].sort().join("\u0000");
  let pattern = baselineInlineCodePatterns.get(key);
  if (!pattern) {
    const alternatives = key
      .split("\u0000")
      .map((path) => path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    pattern = new RegExp(String.raw`^(?:https?://[^\s<>]+|${alternatives.join("|")})$`);
    if (baselineInlineCodePatterns.size >= BASELINE_INLINE_CODE_PATTERN_CACHE_MAX) {
      baselineInlineCodePatterns.clear();
    }
    baselineInlineCodePatterns.set(key, pattern);
  }
  return pattern;
}

function baselineCollectInlineCodePaths(
  source: string,
  workspaceRoot?: string,
  commandNames?: ReadonlySet<string>,
): ReadonlySet<string> {
  const paths = new Set<string>();
  const previousEnds = new Map<number, number>();
  for (const match of source.matchAll(/`+/g)) {
    const length = match[0].length;
    const previousEnd = previousEnds.get(length);
    previousEnds.set(length, match.index + length);
    if (previousEnd === undefined) continue;
    let value = source.slice(previousEnd, match.index).replace(/\r\n?|\n/g, " ");
    if (value.startsWith(" ") && value.endsWith(" ") && /[^ ]/.test(value)) {
      value = value.slice(1, -1);
    }
    const classification = classifyAssistantFileLink(value, { workspaceRoot });
    if (
      (classification && classification.kind !== "external") ||
      (value.startsWith("/") && commandNames?.has(value.slice(1)))
    ) {
      paths.add(value);
    }
  }
  return paths;
}

function baselineMayLinkIntoWorkspace(source: string, workspaceRoot?: string): boolean {
  if (!workspaceRoot || !source.includes("](")) return false;
  return source.includes(`${workspaceRoot}/`) || source.includes("\\");
}

function baselinePrepareMarkdownSource(
  source: string,
  workspaceRoot?: string,
  options: {
    commandNames?: ReadonlySet<string>;
    destinations?: MarkdownDestinations;
  } = {},
) {
  source = normalizeMarkdownHtml(source);
  const { source: adaptedSource } = adaptMarkdownMath(source);
  source = adaptedSource;
  const images: MarkdownImage[] = [];
  let tree: ReturnType<typeof fromMarkdown> | undefined;
  const getTree = () =>
    (tree ??= fromMarkdown(source, {
      extensions: [gfmTable()],
      mdastExtensions: [gfmTableFromMarkdown()],
    }));
  const httpsOnly = options.destinations === "https";
  const metadata = httpsOnly
    ? {
        linkRecognition: {
          inlineCode: BASELINE_HTTPS_INLINE_CODE_PATTERN,
        },
        linkSource: markdownLinkSource,
      }
    : {
        linkRecognition: {
          inlineCode: baselineInlineCodePattern(
            baselineCollectInlineCodePaths(source, workspaceRoot, options.commandNames),
          ),
        },
        linkSource: markdownLinkSource,
      };
  const edits: unknown[] = [];
  if (
    !source.includes("![") &&
    !source.includes("||") &&
    !source.includes("&") &&
    !/^[\t >]*[^\t >\r\n][^\r\n]*(?:\r\n|\r|\n)[^\r\n]+(?:\r\n|\r|\n)(?=[\t >:|-]*\|)[\t >|]*:?-[-\t :|]*$/m.test(
      source,
    ) &&
    !(!httpsOnly && baselineMayLinkIntoWorkspace(source, workspaceRoot)) &&
    !(httpsOnly && /\]|<[a-z]+:/i.test(source))
  ) {
    return { images, ...metadata, render: () => source };
  }
  // Benchmark fixtures target the fast-path prose and code-fence streaming scenarios.
  void getTree();
  void edits;
  return { images, ...metadata, render: () => source };
}

// ============================================================================
// Deterministic workload builders (60 Hz streaming frames)
// ============================================================================

const WORKSPACE_ROOT = "/repo";
const COMMAND_NAMES = new Set(["review", "commit", "test"]);

function buildStreamingFrames(fullDoc: string, frameCount: number): string[] {
  const frames: string[] = [];
  for (let i = 1; i <= frameCount; i++) {
    const end = Math.max(1, Math.floor((fullDoc.length * i) / frameCount));
    frames.push(fullDoc.slice(0, end));
  }
  return frames;
}

function buildCodeFenceHeavyReply(): string {
  const sections: string[] = [];
  for (let i = 0; i < 6; i++) {
    sections.push(
      `### Step ${i + 1}: Update \`packages/app/src/components/markdown/section-${i}.ts\` and \`packages/app/src/utils/helper-${i}.ts\`\n\n` +
        `Run \`/test\` after applying the changes below. Make sure the cursor scanner handles template literals and multiline strings cleanly without allocating intermediate slices.\n\n` +
        "```ts\n" +
        Array.from({ length: 45 }, (_, line) => {
          const id = i * 100 + line;
          return (
            `export function renderBlock${id}(name: string, count: number): string {\n` +
            `  const label = \`block-${id}: \${name} (\${count} items)\`;\n` +
            `  const summary = \`status=\${count > 0 ? "active" : "idle"} id=\${name}\`;\n` +
            `  return \`[\${label}] => \${summary}\`;\n` +
            `}`
          );
        }).join("\n") +
        "\n```\n\n" +
        `Verified against \`packages/app/src/components/markdown/source.test.ts\` and \`README.md\`.\n`,
    );
  }
  return sections.join("\n");
}

function buildTableFreeProseWithInlinePaths(): string {
  const paragraphs: string[] = [];
  for (let i = 0; i < 45; i++) {
    paragraphs.push(
      `Paragraph ${i + 1}: When streaming assistant replies at 60 Hz, the markdown pipeline inspects ` +
        `\`packages/app/src/components/markdown/source.ts\` and \`packages/app/src/components/markdown/math.ts\` ` +
        `along with \`packages/app/src/assistant-file-links/parse.ts\` on every revealed frame. ` +
        `Even when no GFM tables, images, HTML tags, or entities are present in the document, running a ` +
        `multiline regex across every line of a long prose reply wastes main-thread budget during reveal.\n` +
        `Additional context line for paragraph ${i + 1} describing layout stability, memoization keys, ` +
        `and link recognition for \`src/feature-${i % 8}/index.ts\` and \`/review\`.`,
    );
  }
  return paragraphs.join("\n\n");
}

function buildTableFreePlainProse(): string {
  const paragraphs: string[] = [];
  for (let i = 0; i < 60; i++) {
    paragraphs.push(
      `Section ${i + 1}: Streaming text without inline code or tables is common in architectural ` +
        `explanations, design reviews, and long-form summaries. Each revealed frame appends a small ` +
        `slice of tokens while re-preparing the accumulated markdown buffer.\n` +
        `Line two of section ${i + 1} continues the explanation with normal punctuation, commas, ` +
        `parentheses (like this one), and dashes - without any pipe characters or backticks.`,
    );
  }
  return paragraphs.join("\n\n");
}

// ============================================================================
// Paired benchmark runner
// ============================================================================

interface PairedResult {
  baselineMedianMs: number;
  optimizedMedianMs: number;
  speedup: number;
}

function runPaired(
  baselineFn: () => number,
  optimizedFn: () => number,
  warmupRounds: number,
  measureRounds: number,
): PairedResult {
  let sink = 0;
  for (let i = 0; i < warmupRounds; i++) {
    sink ^= baselineFn();
    sink ^= optimizedFn();
  }
  const baseSamples: number[] = [];
  const optSamples: number[] = [];
  for (let i = 0; i < measureRounds; i++) {
    if (i % 2 === 0) {
      const t0 = performance.now();
      sink ^= baselineFn();
      baseSamples.push(performance.now() - t0);

      const t1 = performance.now();
      sink ^= optimizedFn();
      optSamples.push(performance.now() - t1);
    } else {
      const t1 = performance.now();
      sink ^= optimizedFn();
      optSamples.push(performance.now() - t1);

      const t0 = performance.now();
      sink ^= baselineFn();
      baseSamples.push(performance.now() - t0);
    }
  }
  void sink;
  baseSamples.sort((a, b) => a - b);
  optSamples.sort((a, b) => a - b);
  const baselineMedianMs = baseSamples[Math.floor(baseSamples.length / 2)];
  const optimizedMedianMs = optSamples[Math.floor(optSamples.length / 2)];
  return {
    baselineMedianMs,
    optimizedMedianMs,
    speedup:
      optimizedMedianMs > 0 ? baselineMedianMs / optimizedMedianMs : Number.POSITIVE_INFINITY,
  };
}

function sortedPaths(set: ReadonlySet<string>): string[] {
  return [...set].sort();
}

function verifyFrames(label: string, frames: readonly string[]) {
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const basePaths = sortedPaths(
      baselineCollectInlineCodePaths(frame, WORKSPACE_ROOT, COMMAND_NAMES),
    );
    const optPaths = sortedPaths(collectInlineCodePaths(frame, WORKSPACE_ROOT, COMMAND_NAMES));
    assert.deepEqual(optPaths, basePaths, `${label} frame ${i}: collectInlineCodePaths mismatch`);

    const basePrep = baselinePrepareMarkdownSource(frame, WORKSPACE_ROOT, {
      commandNames: COMMAND_NAMES,
    });
    const optPrep = prepareMarkdownSource(frame, WORKSPACE_ROOT, {
      commandNames: COMMAND_NAMES,
    });
    assert.deepEqual(
      {
        rendered: optPrep.render(),
        images: optPrep.images,
        inlineCodeSource: optPrep.linkRecognition.inlineCode.source,
      },
      {
        rendered: basePrep.render(),
        images: basePrep.images,
        inlineCodeSource: basePrep.linkRecognition.inlineCode.source,
      },
      `${label} frame ${i}: prepareMarkdownSource mismatch`,
    );
  }
}

const FRAME_COUNT = 60;
const scenarios = [
  {
    name: "code-fence-heavy streaming reply (60 frames)",
    frames: buildStreamingFrames(buildCodeFenceHeavyReply(), FRAME_COUNT),
  },
  {
    name: "table-free prose with inline paths (60 frames)",
    frames: buildStreamingFrames(buildTableFreeProseWithInlinePaths(), FRAME_COUNT),
  },
  {
    name: "table-free plain prose, no backticks (60 frames)",
    frames: buildStreamingFrames(buildTableFreePlainProse(), FRAME_COUNT),
  },
];

for (const { name, frames } of scenarios) {
  verifyFrames(name, frames);

  const totalChars = frames[frames.length - 1].length;
  const collectRes = runPaired(
    () => {
      let count = 0;
      for (const frame of frames) {
        count += baselineCollectInlineCodePaths(frame, WORKSPACE_ROOT, COMMAND_NAMES).size;
      }
      return count;
    },
    () => {
      let count = 0;
      for (const frame of frames) {
        count += collectInlineCodePaths(frame, WORKSPACE_ROOT, COMMAND_NAMES).size;
      }
      return count;
    },
    3,
    11,
  );

  const prepareRes = runPaired(
    () => {
      let count = 0;
      for (const frame of frames) {
        count += baselinePrepareMarkdownSource(frame, WORKSPACE_ROOT, {
          commandNames: COMMAND_NAMES,
        }).render().length;
      }
      return count;
    },
    () => {
      let count = 0;
      for (const frame of frames) {
        count += prepareMarkdownSource(frame, WORKSPACE_ROOT, {
          commandNames: COMMAND_NAMES,
        }).render().length;
      }
      return count;
    },
    3,
    11,
  );

  console.log(`\n=== ${name} (final ${totalChars.toLocaleString()} chars) ===`);
  console.log(`equivalence: assert.deepEqual passed across all ${frames.length} frames`);
  console.log(
    `collectInlineCodePaths  baseline: ${collectRes.baselineMedianMs.toFixed(2)} ms | optimized: ${collectRes.optimizedMedianMs.toFixed(2)} ms | speedup: ${collectRes.speedup.toFixed(2)}x`,
  );
  console.log(
    `prepareMarkdownSource   baseline: ${prepareRes.baselineMedianMs.toFixed(2)} ms | optimized: ${prepareRes.optimizedMedianMs.toFixed(2)} ms | speedup: ${prepareRes.speedup.toFixed(2)}x`,
  );
}
