import assert from "node:assert/strict";
import type { Nodes } from "../paseo/node_modules/@types/mdast/index.d.ts";
import { fromMarkdown } from "../paseo/node_modules/mdast-util-from-markdown/index.js";
import { gfmTableFromMarkdown } from "../paseo/node_modules/mdast-util-gfm-table/index.js";
import { gfmTable } from "../paseo/node_modules/micromark-extension-gfm-table/index.js";
import { findBlockMathSpans } from "../paseo/packages/app/src/components/markdown/math.ts";
import {
  createStreamingMarkdownSplitter,
  type StreamingMarkdownParser,
  type StreamingMarkdownSplit,
} from "../paseo/packages/app/src/components/markdown/streaming.ts";

const HEAD_PART_LENGTH = 2000;

const baselineParseBlocks: StreamingMarkdownParser = (completeLines) =>
  fromMarkdown(completeLines, {
    extensions: [gfmTable()],
    mdastExtensions: [gfmTableFromMarkdown()],
  });

function needsDocumentContext(node: Nodes): boolean {
  if (node.type === "html") return true;
  return "children" in node && node.children.some(needsDocumentContext);
}

function hasDefinition(node: Nodes): boolean {
  if (node.type === "definition") return true;
  return "children" in node && node.children.some(hasDefinition);
}

/** Exact pre-optimization splitter implementation from streaming.ts. */
function createBaselineStreamingMarkdownSplitter(
  parse: StreamingMarkdownParser = baselineParseBlocks,
): (text: string) => StreamingMarkdownSplit {
  let completeLines = "";
  let boundary = 0;
  let partStarts = [0];
  let hasDefinitions = false;

  function advance(lines: string) {
    if (lines === completeLines) return;
    if (!lines.startsWith(completeLines)) {
      boundary = 0;
      partStarts = [0];
      hasDefinitions = false;
    }
    completeLines = lines;
    if (hasDefinitions) return;
    const open = lines.slice(boundary);
    const tree = parse(open);
    if (tree.children.some(hasDefinition)) {
      hasDefinitions = true;
      boundary = 0;
      partStarts = [0];
      return;
    }
    const mathSpans = findBlockMathSpans(open);
    let settled = 0;
    for (let index = 0; index < tree.children.length - 1; index++) {
      if (needsDocumentContext(tree.children[index])) break;
      const nextStart = tree.children[index + 1].position!.start.offset!;
      const splitAt = open.lastIndexOf("\n", nextStart - 1) + 1;
      let crossesMath = false;
      let insideUnclosedMath = false;
      for (const span of mathSpans) {
        if (splitAt > span.start && splitAt < span.end) {
          crossesMath = true;
          if (span.end === Number.POSITIVE_INFINITY) insideUnclosedMath = true;
          break;
        }
      }
      if (insideUnclosedMath) break;
      if (!crossesMath) settled = splitAt;
    }
    if (settled === 0) return;
    if (boundary - partStarts[partStarts.length - 1] >= HEAD_PART_LENGTH) partStarts.push(boundary);
    boundary += settled;
  }

  return (text) => {
    advance(text.slice(0, text.lastIndexOf("\n") + 1));
    if (boundary === 0) return { head: [], tail: text };
    const ends = [...partStarts.slice(1), boundary];
    return {
      head: partStarts.map((start, index) => text.slice(start, ends[index])),
      tail: text.slice(boundary),
    };
  };
}

function buildMarkdownReply(targetBytes: number): string {
  const parts: string[] = [];
  let length = 0;
  let index = 0;
  while (length < targetBytes) {
    const section = `## ${index + 1}. Area ${index}

The list batches the pending text node only when the [text](https://example.com/${index}) changed. Q&A, \`a && b\` and [x] stay literal while streaming long replies across multiple reveal frames.

- Keep **first paint** under \`${index}ms\` with bounded per-frame work
  - Measured with \`performance.mark("${index}")\`
- Avoid layout thrash during \`scroll\` across sealed head parts

> **Note:** sealed head parts keep their text and array identity while the tail grows.
>
> > Nested quote: the splitter only parses blocks after the settled boundary.

| Step | Result |
| --- | --- |
| ${index} | Ready |

\`\`\`ts
export function compute_${index}(value: number): number {
  const scaled = value * 2 + ${index};
  return scaled - ${index};
}
\`\`\`

---

`;
    parts.push(section);
    length += section.length;
    index++;
  }
  return parts.join("");
}

function assertExactEquivalence(
  source: string,
  chunkSize: number,
): {
  frames: number;
  reusedHeadFrames: number;
  finalHeadParts: number;
} {
  const baseline = createBaselineStreamingMarkdownSplitter();
  const optimized = createStreamingMarkdownSplitter();
  let frames = 0;
  let reusedHeadFrames = 0;
  let prevOptHead: string[] | null = null;
  let lastHeadParts = 0;

  for (let end = 0; end <= source.length; end += chunkSize) {
    const text = source.slice(0, end);
    const b = baseline(text);
    const o = optimized(text);
    assert.equal(o.tail, b.tail, `tail mismatch at offset ${end}`);
    assert.equal(o.head.length, b.head.length, `head length mismatch at offset ${end}`);
    for (let i = 0; i < b.head.length; i++) {
      assert.equal(o.head[i], b.head[i], `head[${i}] mismatch at offset ${end}`);
    }
    if (prevOptHead !== null && o.head === prevOptHead) {
      reusedHeadFrames++;
    }
    prevOptHead = o.head;
    lastHeadParts = o.head.length;
    frames++;
  }
  if (source.length % chunkSize !== 0) {
    const b = baseline(source);
    const o = optimized(source);
    assert.deepEqual(o, b);
    lastHeadParts = o.head.length;
    frames++;
  }

  return { frames, reusedHeadFrames, finalHeadParts: lastHeadParts };
}

function runStream(
  factory: () => (text: string) => StreamingMarkdownSplit,
  source: string,
  chunkSize: number,
): { ms: number; frames: number; headParts: number } {
  const split = factory();
  let frames = 0;
  let last: StreamingMarkdownSplit = { head: [], tail: "" };
  const start = performance.now();
  for (let end = 0; end <= source.length; end += chunkSize) {
    last = split(source.slice(0, end));
    frames++;
  }
  if (source.length % chunkSize !== 0) {
    last = split(source);
    frames++;
  }
  const ms = performance.now() - start;
  return { ms, frames, headParts: last.head.length };
}

function formatRatio(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "∞x";
  return `${(beforeMs / afterMs).toFixed(1)}x`;
}

// Warm up JIT
{
  const warm = buildMarkdownReply(8_000);
  assertExactEquivalence(warm, 32);
}

const scenarios: { label: string; targetBytes: number; chunkSize: number }[] = [
  { label: "100 KB (32-char chunks)", targetBytes: 100_000, chunkSize: 32 },
  { label: "100 KB (64-char chunks)", targetBytes: 100_000, chunkSize: 64 },
  { label: "1 MB (64-char chunks)", targetBytes: 1_000_000, chunkSize: 64 },
];

for (const { label, targetBytes, chunkSize } of scenarios) {
  const source = buildMarkdownReply(targetBytes);
  const verify = assertExactEquivalence(source, chunkSize);

  const base = runStream(createBaselineStreamingMarkdownSplitter, source, chunkSize);
  const opt = runStream(createStreamingMarkdownSplitter, source, chunkSize);

  assert.equal(opt.headParts, base.headParts);
  assert.equal(opt.frames, base.frames);

  console.log(
    `\n=== ${label} (${source.length.toLocaleString()} bytes, ${verify.frames.toLocaleString()} frames, ${verify.finalHeadParts} head parts) ===`,
  );
  console.log(
    `equivalence: exact { head, tail } match on all ${verify.frames.toLocaleString()} frames (reused head array identity on ${verify.reusedHeadFrames.toLocaleString()} frames)`,
  );
  console.log(
    `baseline: ${base.ms.toFixed(2)} ms | optimized: ${opt.ms.toFixed(2)} ms | speedup: ${formatRatio(base.ms, opt.ms)}`,
  );
}
