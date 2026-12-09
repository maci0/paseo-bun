import assert from "node:assert/strict";
import { Parser } from "../paseo/packages/app/node_modules/htmlparser2/dist/index.js";
import type { Nodes } from "../paseo/node_modules/@types/mdast/index.d.ts";
import { fromMarkdown } from "../paseo/node_modules/mdast-util-from-markdown/index.js";
import { gfmTableFromMarkdown } from "../paseo/node_modules/mdast-util-gfm-table/index.js";
import { gfmTable } from "../paseo/node_modules/micromark-extension-gfm-table/index.js";
import { decodeString } from "../paseo/node_modules/micromark-util-decode-string/index.js";
import {
  mergeRanges,
  normalizeMarkdownHtml,
} from "../paseo/packages/app/src/components/markdown/html.ts";
import {
  isOffsetInRanges,
  scanMarkdownMath,
  type MathRange,
} from "../paseo/packages/app/src/components/markdown/math.ts";

/** Exact pre-optimization `mergeRanges` from html.ts. */
function baselineMergeRanges(a: readonly MathRange[], b: readonly MathRange[]): MathRange[] {
  if (a.length === 0 && b.length === 0) return [];
  const sorted = [...a, ...b].sort((left, right) => left.start - right.start);
  const merged: MathRange[] = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const current = sorted[i];
    const last = merged[merged.length - 1];
    if (current.start <= last.end) {
      if (current.end > last.end) last.end = current.end;
    } else {
      merged.push({ ...current });
    }
  }
  return merged;
}

const BASELINE_ATTRIBUTE = String.raw`\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>\x60]+|'[^']*'|"[^"]*"))?`;
const BASELINE_TAG = String.raw`<(?:[A-Za-z][A-Za-z0-9-]*(?:${BASELINE_ATTRIBUTE})*\s*\/?|\/[A-Za-z][A-Za-z0-9-]*\s*)>`;
const BASELINE_HTML = new RegExp(
  String.raw`(?<!\\)(?:<!--[\s\S]*?-->|<code\b[^>]*>[\s\S]*?<\/code\s*>|<summary\b[^>]*>[\s\S]*?<\/summary\s*>|${BASELINE_TAG})`,
  "gi",
);
const BASELINE_BLOCK_TAGS = new Set([
  "div",
  "p",
  "table",
  "tr",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "section",
  "article",
  "ul",
  "ol",
  "li",
  "blockquote",
  "pre",
]);
const BASELINE_EMPHASIS: Readonly<Record<string, string>> = {
  b: "**",
  strong: "**",
  i: "*",
  em: "*",
};

/** Exact pre-optimization `normalizeMarkdownHtml` from html.ts. */
function baselineNormalizeMarkdownHtml(source: string): string {
  if (!source.includes("<")) return source;
  const htmlRanges: { start: number; end: number }[] = [];
  function findHtml(node: Nodes) {
    if (node.type === "html" && node.position) {
      htmlRanges.push({ start: node.position.start.offset!, end: node.position.end.offset! });
    } else if ("children" in node) node.children.forEach(findHtml);
  }
  findHtml(fromMarkdown(source));
  const codeRanges: { start: number; end: number }[] = [];
  const tree = fromMarkdown(source, {
    extensions: [{ disable: { null: ["htmlFlow", "htmlText"] } }],
  });
  function protectCode(node: Nodes) {
    if (node.type === "code" || node.type === "inlineCode") {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start !== undefined && end !== undefined) codeRanges.push({ start, end });
    } else if ("children" in node) node.children.forEach(protectCode);
  }
  protectCode(tree);
  const mathRanges = scanMarkdownMath(source);
  const protectedRanges = baselineMergeRanges(codeRanges, mathRanges);
  const tableRanges = /<br/i.test(source)
    ? baselineCollectTableRanges(source, protectedRanges)
    : [];
  const links: (string | undefined)[] = [];
  let previousTag: { name: string; end: number } | null = null;
  const convert = (raw: string, offset: number): string => {
    if (isOffsetInRanges(offset, protectedRanges)) return raw;
    if (raw.startsWith("<!--")) return "";
    const summary = /^<summary\b[^>]*>([\s\S]*?)<\/summary\s*>$/i.exec(raw);
    if (summary) {
      const title = baselineNormalizeMarkdownHtml(summary[1]).trim();
      const inline = fromMarkdown(title)
        .children.map(({ position }) => title.slice(position!.start.offset!, position!.end.offset!))
        .join(" ");
      return `**${inline}**\n\n`;
    }
    const code = /^<code\b[^>]*>([\s\S]*?)<\/code\s*>$/i.exec(raw);
    if (code) {
      const content = code[1].replace(
        /&(?:#(?:[xX][\da-fA-F]+|\d+)|[a-zA-Z][a-zA-Z\d]+);/g,
        (entity) => decodeString(entity),
      );
      const runs = content.match(/`+/g) ?? [];
      const marker = "`".repeat(Math.max(0, ...runs.map((run) => run.length)) + 1);
      const padding = content.startsWith("`") || content.endsWith("`") ? " " : "";
      return `${marker}${padding}${content}${padding}${marker}`;
    }
    const closing = raw.startsWith("</");
    const name = /^<\/?([\w-]+)/.exec(raw)?.[1].toLowerCase() ?? "";
    const startsAfterBoundary = previousTag
      ? BASELINE_BLOCK_TAGS.has(previousTag.name) &&
        /^\s*$/.test(source.slice(previousTag.end, offset))
      : /^\s*$/.test(source.slice(0, offset));
    previousTag = { name, end: offset + raw.length };
    if (BASELINE_EMPHASIS[name]) return BASELINE_EMPHASIS[name];
    const inTable = tableRanges.some(({ start, end }) => offset >= start && offset < end);
    if (name === "br") {
      if (closing) return "";
      return inTable ? " \u2028 " : "  \n";
    }
    if (name === "summary") return closing ? "**\n\n" : "**";
    if (name === "details")
      return (closing ? offset + raw.length === source.length : offset === 0) ? "" : "\n\n";
    if (BASELINE_BLOCK_TAGS.has(name)) {
      if (closing) {
        const following = source.slice(offset + raw.length);
        if (/^\s*$/.test(following) || following.startsWith("\n\n")) return "";
        const nextClosingTag = /^\s*<\/([\w-]+)/.exec(following);
        if (nextClosingTag && BASELINE_BLOCK_TAGS.has(nextClosingTag[1].toLowerCase())) return "";
      } else if (startsAfterBoundary) {
        return "";
      }
      return "\n\n";
    }
    if ((name === "td" || name === "th") && closing) {
      return /^<t[dh]\b/i.test(source.slice(offset + raw.length)) ? " " : "";
    }
    if (name === "a") {
      if (closing) {
        const href = links.pop();
        return href === undefined
          ? ""
          : `](<${href.replace(/[<>\r\n]/g, (c) => encodeURIComponent(c))}>)`;
      }
      let attrs: Record<string, string> = {};
      const parser = new Parser({
        onopentag: (_n, value) => {
          attrs = value;
        },
      });
      parser.end(raw);
      links.push(attrs.href);
      return attrs.href === undefined ? "" : "[";
    }
    if (name === "img" && !closing) {
      let attrs: Record<string, string> = {};
      const parser = new Parser({
        onopentag: (_n, value) => {
          attrs = value;
        },
      });
      parser.end(raw);
      const { src, alt = "" } = attrs;
      return src
        ? `![${alt.replace(/[[\]\\]/g, "\\$&")}](<${src.replace(/[<>\r\n]/g, (c) => encodeURIComponent(c))}>)`
        : alt;
    }
    return "";
  };
  let result = "";
  let cursor = 0;
  for (const range of htmlRanges) {
    if (range.start < cursor) continue;
    result += source.slice(cursor, range.start);
    const paired = /^<(code|summary)\b[^>]*>[\s\S]*?<\/\1\s*>/i.exec(source.slice(range.start));
    const end = paired ? Math.max(range.end, range.start + paired[0].length) : range.end;
    result += source
      .slice(range.start, end)
      .replace(BASELINE_HTML, (raw, offset) => convert(raw, range.start + offset));
    cursor = end;
  }
  return result + source.slice(cursor);
}

function baselineCollectTableRanges(
  source: string,
  codeRanges: readonly { start: number; end: number }[],
): { start: number; end: number }[] {
  let cursor = 0;
  let codeIndex = 0;
  let lineHasPrefixText = false;
  const tableSource = source.replace(BASELINE_HTML, (raw, offset: number) => {
    for (let index = cursor; index < offset; index++) {
      const code = source.charCodeAt(index);
      if (code === 10) lineHasPrefixText = false;
      else if (code !== 32 && code !== 9 && code !== 13) lineHasPrefixText = true;
    }
    cursor = offset + raw.length;
    while (codeIndex < codeRanges.length && codeRanges[codeIndex].end <= offset) codeIndex++;
    const inCode = codeIndex < codeRanges.length && offset >= codeRanges[codeIndex].start;
    const isWrapper =
      !inCode &&
      (raw.startsWith("<!--") ||
        (() => {
          const name = /^<\/?([A-Za-z][A-Za-z0-9-]*)/.exec(raw)?.[1].toLowerCase();
          return (
            name === "summary" ||
            name === "details" ||
            (name !== undefined && BASELINE_BLOCK_TAGS.has(name))
          );
        })());
    if (!isWrapper) {
      if (inCode || /^<code\b/i.test(raw)) {
        const lastNl = raw.lastIndexOf("\n");
        if (/[^\s]/.test(lastNl === -1 ? raw : raw.slice(lastNl + 1))) lineHasPrefixText = true;
        else if (raw.includes("\n")) lineHasPrefixText = false;
      } else if (raw.includes("\n")) {
        lineHasPrefixText = false;
      }
      return raw;
    }
    const blanked = raw.replace(/[^\n]/g, " ");
    if (!lineHasPrefixText && blanked.length > 0 && !blanked.endsWith("\n")) {
      return `${blanked.slice(0, -1)}\n`;
    }
    if (blanked.includes("\n")) lineHasPrefixText = false;
    return blanked;
  });
  const tableRanges: { start: number; end: number }[] = [];
  function findTables(node: Nodes) {
    if (node.type === "table" && node.position) {
      const start = node.position.start.offset;
      const end = node.position.end.offset;
      if (start !== undefined && end !== undefined) tableRanges.push({ start, end });
    } else if ("children" in node) node.children.forEach(findTables);
  }
  findTables(
    fromMarkdown(tableSource, {
      extensions: [{ disable: { null: ["htmlFlow", "htmlText"] } }, gfmTable()],
      mdastExtensions: [gfmTableFromMarkdown()],
    }),
  );
  return tableRanges;
}

function buildSortedRangePairs(countEach: number): { a: MathRange[]; b: MathRange[] } {
  const a: MathRange[] = [];
  const b: MathRange[] = [];
  for (let i = 0; i < countEach; i++) {
    const base = i * 20;
    a.push({ start: base, end: base + 8 });
    // Mix of disjoint, overlapping, and nested ranges
    const bStart = i % 3 === 0 ? base + 5 : i % 3 === 1 ? base + 10 : base + 2;
    const bEnd = i % 3 === 0 ? base + 12 : i % 3 === 1 ? base + 16 : base + 6;
    b.push({ start: bStart, end: bEnd });
  }
  return { a, b };
}

function buildLargeHtmlTable(rows: number): string {
  const parts = ["<table><tr><th>ID</th><th>Code</th><th>Note</th></tr>"];
  for (let i = 0; i < rows; i++) {
    parts.push(`<tr><td>${i}</td><td><code>item_${i}</code></td><td><b>row ${i}</b></td></tr>`);
  }
  parts.push("</table>");
  return parts.join("");
}

function buildHtmlDenseMarkdown(sections: number): string {
  const parts: string[] = [];
  for (let i = 0; i < sections; i++) {
    parts.push(
      `<details><summary>Section ${i} <code>&lt;id-${i}&gt;</code></summary>\n` +
        `<div><p>Paragraph ${i} with <a href="https://example.com/${i}">link</a> and $x_${i} < y_${i}$</p>` +
        `<!-- comment ${i} -->\n` +
        `| Metric | Value |\n| --- | --- |\n| p50<br>p99 | ${i}ms |\n` +
        `</div></details>`,
    );
  }
  return parts.join("\n\n");
}

function buildCodeOnlyWithAngleBrackets(blocks: number): string {
  const parts: string[] = [];
  for (let i = 0; i < blocks; i++) {
    parts.push(
      `## Block ${i}\n\nWhen \`a < b\` and \`c > d\`, run:\n\n` +
        `\`\`\`ts\nexport function cmp_${i}<T>(x: Array<T>, y: number): boolean {\n  return x.length < y && y > 0;\n}\n\`\`\``,
    );
  }
  return parts.join("\n\n");
}

function measureMedian(fn: () => void, iterations: number): number {
  const times: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)];
}

function formatRatio(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "∞x";
  return `${(beforeMs / afterMs).toFixed(2)}x`;
}

// Warm up JIT
{
  const { a, b } = buildSortedRangePairs(1_000);
  assert.deepEqual(mergeRanges(a, b), baselineMergeRanges(a, b));
  const smallDoc = buildHtmlDenseMarkdown(10);
  assert.equal(normalizeMarkdownHtml(smallDoc), baselineNormalizeMarkdownHtml(smallDoc));
}

console.log("=== mergeRanges Benchmarks ===");
for (const [label, countA, countB, iterations] of [
  ["10k + 10k sorted ranges", 10_000, 10_000, 15],
  ["50k + 50k sorted ranges", 50_000, 50_000, 9],
  ["100k + 100k sorted ranges", 100_000, 100_000, 7],
  ["100k + 0 single-sided ranges", 100_000, 0, 9],
] as const) {
  const { a, b } = buildSortedRangePairs(Math.max(countA, countB));
  const left = countA === 0 ? [] : a;
  const right = countB === 0 ? [] : b;

  const baseOut = baselineMergeRanges(left, right);
  const optOut = mergeRanges(left, right);
  assert.deepEqual(optOut, baseOut, `mergeRanges mismatch for ${label}`);

  const baseMs = measureMedian(() => baselineMergeRanges(left, right), iterations);
  const optMs = measureMedian(() => mergeRanges(left, right), iterations);
  console.log(
    `\n[${label}] (${optOut.length.toLocaleString()} merged ranges, exact match)\n` +
      `  baseline: ${baseMs.toFixed(2)} ms | optimized: ${optMs.toFixed(2)} ms | speedup: ${formatRatio(baseMs, optMs)}`,
  );
}

console.log("\n=== normalizeMarkdownHtml Benchmarks ===");
const docScenarios: { label: string; source: string; iterations: number }[] = [
  {
    label: "Single-line HTML table (2,000 rows)",
    source: buildLargeHtmlTable(2_000),
    iterations: 5,
  },
  {
    label: "HTML-dense Markdown with tables/math/details (400 sections)",
    source: buildHtmlDenseMarkdown(400),
    iterations: 5,
  },
  {
    label: "Code-only Markdown with `<` and no HTML (600 blocks)",
    source: buildCodeOnlyWithAngleBrackets(600),
    iterations: 7,
  },
];

for (const { label, source, iterations } of docScenarios) {
  const baseOut = baselineNormalizeMarkdownHtml(source);
  const optOut = normalizeMarkdownHtml(source);
  assert.equal(optOut, baseOut, `normalizeMarkdownHtml mismatch for ${label}`);

  const baseMs = measureMedian(() => baselineNormalizeMarkdownHtml(source), iterations);
  const optMs = measureMedian(() => normalizeMarkdownHtml(source), iterations);
  console.log(
    `\n[${label}] (${source.length.toLocaleString()} bytes, exact match)\n` +
      `  baseline: ${baseMs.toFixed(2)} ms | optimized: ${optMs.toFixed(2)} ms | speedup: ${formatRatio(baseMs, optMs)}`,
  );
}
