import assert from "node:assert/strict";
import type {
  Link,
  Nodes,
  Paragraph,
  PhrasingContent,
  Root,
} from "../paseo/node_modules/@types/mdast/index.d.ts";
import { fromMarkdown } from "../paseo/node_modules/mdast-util-from-markdown/index.js";
import { gfmTableFromMarkdown } from "../paseo/node_modules/mdast-util-gfm-table/index.js";
import { gfmTable } from "../paseo/node_modules/micromark-extension-gfm-table/index.js";
import { decodeString } from "../paseo/node_modules/micromark-util-decode-string/index.js";
import { pluginOverviewUrl } from "../paseo/packages/protocol/src/plugin-overview.ts";
import { normalizeMarkdownHtml } from "../paseo/packages/app/src/components/markdown/html";
import {
  adaptMarkdownMath,
  isOffsetInRanges,
} from "../paseo/packages/app/src/components/markdown/math";
import {
  applyMarkdownEdits,
  PENDING_MARKDOWN_IMAGE,
  prepareMarkdownSource,
  type MarkdownImage,
  type MarkdownSourceEdit,
} from "../paseo/packages/app/src/components/markdown/source";

function escapeMarkdownText(text: string): string {
  return text.replace(/[!-/:-@[-`{-~]/g, "\\$&");
}

function workspaceHoverTitle(link: Link, markup: string, workspaceRoot?: string): string | null {
  if (link.title !== null || !workspaceRoot || !link.url.startsWith(`${workspaceRoot}/`))
    return null;
  if (/\s(?:""|''|\(\))\s*\)$/.test(markup)) return null;
  return link.url.slice(workspaceRoot.length + 1);
}

/** Exact pre-optimization edit application loop from source.ts. */
function applyMarkdownEditsBaseline(source: string, edits: readonly MarkdownSourceEdit[]): string {
  let result = source;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  return result;
}

/** Exact pre-optimization visit() + render() from source.ts for end-to-end equivalence and timing. */
function prepareBaselineMarkdownSource(source: string, workspaceRoot?: string) {
  source = normalizeMarkdownHtml(source);
  const { source: adaptedSource, mathRanges } = adaptMarkdownMath(source);
  source = adaptedSource;
  const images: MarkdownImage[] = [];
  const tree: Root = fromMarkdown(source, {
    extensions: [gfmTable()],
    mdastExtensions: [gfmTableFromMarkdown()],
  });
  const edits: MarkdownSourceEdit[] = [];

  const definitions = new Map<string, { url: string; title?: string | null }>();
  function definitionsIn(node: Nodes) {
    if (node.type === "definition" && !definitions.has(node.identifier))
      definitions.set(node.identifier, node);
    if ("children" in node) node.children.forEach(definitionsIn);
  }
  definitionsIn(tree);

  function collectImage(
    node: Extract<Nodes, { type: "image" | "imageReference" }>,
    start: number,
    end: number,
  ) {
    const target = node.type === "image" ? node : definitions.get(node.identifier);
    if (target) {
      images.push({
        source: target.url,
        alt: node.alt ?? "",
        title: target.title ?? null,
        start,
        end,
      });
    }
  }

  const splitBoundaries = new Set<number>();
  function isImageLike(node: PhrasingContent): boolean {
    if (node.type === "image" || node.type === "imageReference") return true;
    return (
      (node.type === "link" || node.type === "linkReference") &&
      node.children.length === 1 &&
      isImageLike(node.children[0])
    );
  }

  function splitStandaloneImages(paragraph: Paragraph, start: number, end: number) {
    for (const child of paragraph.children) {
      const childStart = child.position?.start.offset;
      const childEnd = child.position?.end.offset;
      if (childStart === undefined || childEnd === undefined || !isImageLike(child)) continue;
      const lineStart = source.lastIndexOf("\n", childStart - 1) + 1;
      const newline = source.indexOf("\n", childEnd);
      const lineEnd = newline === -1 ? source.length : newline;
      const prefix = source.slice(lineStart, childStart);
      const suffix = source.slice(childEnd, lineEnd);
      const aloneBefore = childStart === start || /^[\s>]*$/.test(prefix);
      const aloneAfter = /^\s*\\?$/.test(suffix);
      if (!aloneBefore || !aloneAfter) continue;
      const blank = prefix.replace(/[^>]/g, " ").trimEnd();
      const split = (boundary: number) => {
        if (splitBoundaries.has(boundary)) return;
        splitBoundaries.add(boundary);
        const cut = source[boundary - 1] === "\\" ? boundary - 1 : boundary;
        edits.push({ start: cut, end: boundary + 1, text: `\n${blank}\n` });
      };
      if (lineStart > start) split(lineStart - 1);
      if (lineEnd < end) split(lineEnd);
    }
  }

  function adaptTableHeaderGap(start: number, previous?: Nodes, line?: number) {
    if (previous?.type !== "paragraph" || previous.position?.end.line !== (line ?? -1) - 1) return;
    const lineStart =
      Math.max(source.lastIndexOf("\n", start - 1), source.lastIndexOf("\r", start - 1)) + 1;
    const newline = source.slice(lineStart - 2, lineStart).replace(/[^\r\n]/g, "");
    const blank = source.slice(lineStart, start).replace(/[^>]/g, " ").trimEnd();
    const boundary = lineStart - newline.length;
    edits.push({ start: boundary, end: lineStart, text: `${newline}${blank}${newline}` });
  }

  function adaptTableRow(start: number, end: number) {
    const row = source.slice(start, end);
    for (const match of row.matchAll(/(?<!\\)\|(?=\|)/g)) {
      if (isOffsetInRanges(start + match.index, mathRanges)) continue;
      edits.push({ start: start + match.index + 1, end: start + match.index + 1, text: " " });
    }
  }

  function adaptTextNode(start: number, end: number) {
    const slice = source.slice(start, end);
    const text = slice.replace(
      /(?<!\\)(?:(&(?:#(?:[xX][\da-fA-F]+|\d+)|[a-zA-Z][a-zA-Z\d]+);)|(\|\|))/g,
      (match, entity: string | undefined, _bars: string | undefined, offset: number) => {
        if (isOffsetInRanges(start + offset, mathRanges)) return match;
        if (entity) return decodeString(entity).replace(/[!-/:-@[-`{-~]/g, "\\$&");
        return "\\|\\|";
      },
    );
    if (text !== slice) edits.push({ start, end, text });
  }

  function visit(node: Nodes, previous?: Nodes) {
    const position = node.position;
    if (position?.start.offset !== undefined && position.end.offset !== undefined) {
      const start = position.start.offset;
      const end = position.end.offset;
      if (node.type === "paragraph") splitStandaloneImages(node, start, end);
      if (node.type === "table") adaptTableHeaderGap(start, previous, position.start.line);
      if (!isOffsetInRanges(start, mathRanges)) {
        if (node.type === "link") {
          const title = workspaceHoverTitle(node, source.slice(start, end), workspaceRoot);
          if (title !== null)
            edits.push({ start: end - 1, end: end - 1, text: ` ${JSON.stringify(title)}` });
        }
      }
      if (node.type === "tableRow") adaptTableRow(start, end);
      if (node.type === "image" || node.type === "imageReference") {
        if (!isOffsetInRanges(start, mathRanges)) collectImage(node, start, end);
        return;
      }
      if (node.type === "text") adaptTextNode(start, end);
    }
    if ("children" in node)
      node.children.forEach((child, index) => visit(child, node.children[index - 1]));
  }

  visit(tree);
  // Keep pluginOverviewUrl referenced identically to source.ts
  void pluginOverviewUrl;

  return {
    editsCount: edits.length,
    images,
    render(
      urls: ReadonlyMap<string, string> = new Map(),
      unavailableImages: ReadonlySet<string> = new Set(),
      pendingImages: ReadonlySet<string> = new Set(),
    ) {
      const replacements = [...edits];
      for (const image of images) {
        const unavailable = unavailableImages.has(image.source);
        const pending = pendingImages.has(image.source);
        if (!unavailable && !pending && /^(https?:|data:|blob:)/i.test(image.source)) continue;
        let url = unavailable ? undefined : urls.get(image.source);
        if (pending && !unavailable) url = PENDING_MARKDOWN_IMAGE;
        replacements.push({
          start: image.start,
          end: image.end,
          text: url
            ? `![${image.alt.replace(/[[\]\\]/g, "\\$&")}](<${url}>${image.title ? ` ${JSON.stringify(image.title)}` : ""})`
            : escapeMarkdownText(image.alt),
        });
      }
      let result = source;
      for (const edit of replacements.sort((a, b) => b.start - a.start)) {
        result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
      }
      return result;
    },
  };
}

function buildMarkdownDocument(targetBytes: number): {
  source: string;
  urls: Map<string, string>;
  pendingImages: Set<string>;
  unavailableImages: Set<string>;
} {
  const parts: string[] = [];
  const urls = new Map<string, string>();
  const pendingImages = new Set<string>();
  const unavailableImages = new Set<string>();
  let length = 0;
  let index = 0;

  while (length < targetBytes) {
    const imgKey = `shots/fig-${index}.png`;
    if (index % 20 === 0) {
      pendingImages.add(imgKey);
    } else if (index % 3 === 0) {
      unavailableImages.add(imgKey);
    } else {
      urls.set(imgKey, `https://cdn.example.com/fig-${index}.png`);
    }

    const section = [
      `## Section ${index}`,
      "",
      `Inspect [module-${index}](/repo/packages/app/src/mod-${index}.ts) with AT&amp;T, ||flag-${index}||, and math $x_{${index}} + y_{${index}} = z_{${index}}$ while keeping surrounding prose realistic across long assistant replies.`,
      `| Metric | Value | Notes |`,
      `| --- | --- | --- |`,
      `| row-${index} || &amp; |`,
      "",
      `![Figure ${index}](${imgKey})`,
      "",
      `Additional context for section ${index}: verify layout stability, link hover titles, entity decoding, and table delimiter spacing across rendered markdown blocks.`,
      "",
    ].join("\n");

    parts.push(section);
    length += section.length;
    index++;
  }

  return {
    source: parts.join(""),
    urls,
    pendingImages,
    unavailableImages,
  };
}

function measureMs(fn: () => string, iterations: number): { medianMs: number; out: string } {
  const samples: number[] = [];
  let out = "";
  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    out = fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return { medianMs: samples[Math.floor(samples.length / 2)], out };
}

function formatRatio(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "∞x";
  return `${(beforeMs / afterMs).toFixed(1)}x`;
}

// Warm up JIT
{
  const warm = buildMarkdownDocument(20_000);
  const base = prepareBaselineMarkdownSource(warm.source, "/repo");
  const opt = prepareMarkdownSource(warm.source, "/repo");
  const bOut = base.render(warm.urls, warm.unavailableImages, warm.pendingImages);
  const oOut = opt.render(warm.urls, warm.unavailableImages, warm.pendingImages);
  assert.equal(oOut, bOut, "warmup render mismatch");
}

const scenarios: { label: string; targetBytes: number; renderIters: number }[] = [
  { label: "200 KB document", targetBytes: 200_000, renderIters: 5 },
  { label: "500 KB document", targetBytes: 500_000, renderIters: 3 },
  { label: "1 MB document", targetBytes: 1_000_000, renderIters: 1 },
];

for (const { label, targetBytes, renderIters } of scenarios) {
  const doc = buildMarkdownDocument(targetBytes);
  const basePrepared = prepareBaselineMarkdownSource(doc.source, "/repo");
  const optPrepared = prepareMarkdownSource(doc.source, "/repo");

  const baseRender = measureMs(
    () => basePrepared.render(doc.urls, doc.unavailableImages, doc.pendingImages),
    renderIters,
  );
  const optRender = measureMs(
    () => optPrepared.render(doc.urls, doc.unavailableImages, doc.pendingImages),
    Math.max(renderIters, 5),
  );

  assert.equal(optRender.out, baseRender.out, `byte-for-byte mismatch on ${label}`);

  const totalEdits = basePrepared.editsCount + basePrepared.images.length;
  console.log(
    `\n=== ${label} (${doc.source.length.toLocaleString()} bytes, ${totalEdits.toLocaleString()} edits) ===`,
  );
  console.log(
    `equivalence: exact byte-for-byte match (${optRender.out.length.toLocaleString()} chars)`,
  );
  console.log(
    `render() baseline: ${baseRender.medianMs.toFixed(2)} ms | optimized: ${optRender.medianMs.toFixed(2)} ms | speedup: ${formatRatio(baseRender.medianMs, optRender.medianMs)}`,
  );
}

// Direct applyMarkdownEdits scaling benchmark (1 MB with 10,000 edits, both sorted and unsorted)
{
  const source = "x".repeat(1_000_000);
  const edits: MarkdownSourceEdit[] = [];
  for (let i = 0; i < 10_000; i++) {
    const start = i * 100 + 10;
    edits.push({ start, end: start + 4, text: `[edit-${i}]` });
  }
  const reversed = [...edits].reverse();

  const baseSorted = measureMs(() => applyMarkdownEditsBaseline(source, edits), 1);
  const optSorted = measureMs(() => applyMarkdownEdits(source, edits), 5);
  assert.equal(optSorted.out, baseSorted.out, "direct sorted mismatch");

  const baseUnsorted = measureMs(() => applyMarkdownEditsBaseline(source, reversed), 1);
  const optUnsorted = measureMs(() => applyMarkdownEdits(source, reversed), 5);
  assert.equal(optUnsorted.out, baseUnsorted.out, "direct unsorted mismatch");

  console.log(`\n=== applyMarkdownEdits direct (1,000,000 bytes, 10,000 edits) ===`);
  console.log(
    `sorted   baseline: ${baseSorted.medianMs.toFixed(2)} ms | optimized: ${optSorted.medianMs.toFixed(2)} ms | speedup: ${formatRatio(baseSorted.medianMs, optSorted.medianMs)}`,
  );
  console.log(
    `unsorted baseline: ${baseUnsorted.medianMs.toFixed(2)} ms | optimized: ${optUnsorted.medianMs.toFixed(2)} ms | speedup: ${formatRatio(baseUnsorted.medianMs, optUnsorted.medianMs)}`,
  );
}
