import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  type Input,
  type NestedParse,
  type PartialParse,
  Parser,
  parseMixed,
  type SyntaxNode,
  type SyntaxNodeRef,
  type Tree,
  type TreeFragment,
} from "../paseo/node_modules/@lezer/common/dist/index.js";
import { parser as cssParser } from "../paseo/node_modules/@lezer/css/dist/index.js";
import { parser as htmlParser } from "../paseo/node_modules/@lezer/html/dist/index.js";
import { parser as jsParser } from "../paseo/node_modules/@lezer/javascript/dist/index.js";
import { astroParser, maskExpressions } from "../paseo/packages/highlight/src/astro/parser.ts";
import { findClosingBrace, isRegexStart } from "../paseo/packages/highlight/src/js-scanner.ts";

// --- Baseline implementations (pre-optimization) ---

function baselineIsSpace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13;
}

function baselineIsRegexStart(text: string, position: number): boolean {
  let previous = position - 1;
  while (previous >= 0 && baselineIsSpace(text.charCodeAt(previous))) previous--;
  if (previous < 0) return true;

  const character = text[previous]!;
  if (/[)\]}<"'`\d]/.test(character)) return false;
  const code = text.charCodeAt(previous);
  if (code === 62) return previous > 0 && text.charCodeAt(previous - 1) === 61;
  if (!/[A-Za-z_$]/.test(character)) return true;

  let start = previous;
  while (start >= 0 && /[A-Za-z0-9_$]/.test(text[start]!)) start--;
  const keyword = text.slice(start + 1, previous + 1);
  return /^(return|typeof|instanceof|in|of|new|void|delete|yield|await|case|do|else|throw|extends|assert|with)$/.test(
    keyword,
  );
}

function baselineSkipQuotedText(text: string, opening: number, nesting = 0): number {
  const quote = text.charCodeAt(opening);
  for (let position = opening + 1; position < text.length; position++) {
    const code = text.charCodeAt(position);
    if (code === 92) position++;
    else if (code === quote) return position;
    else if (quote === 96 && code === 36 && text.charCodeAt(position + 1) === 123) {
      if (nesting >= 32) return text.length - 1;
      const closing = baselineFindClosingBrace(text, position + 2, () => true, nesting + 1);
      position = closing >= 0 ? closing : text.length - 1;
    }
  }
  return text.length - 1;
}

function baselineSkipRegex(text: string, opening: number): number {
  let isInCharacterClass = false;
  for (let position = opening + 1; position < text.length; position++) {
    const code = text.charCodeAt(position);
    if (code === 10 || code === 13) return position;
    if (code === 92) position++;
    else if (isInCharacterClass && code === 93) isInCharacterClass = false;
    else if (!isInCharacterClass && code === 91) isInCharacterClass = true;
    else if (!isInCharacterClass && code === 47) return position;
  }
  return text.length - 1;
}

function baselineFindClosingBrace(
  text: string,
  start: number,
  isEnd: (position: number) => boolean = () => true,
  nesting = 0,
): number {
  let depth = 0;
  for (let position = start; position < text.length; position++) {
    const code = text.charCodeAt(position);
    if (code === 47 && text.charCodeAt(position + 1) === 47) {
      const nl = text.indexOf("\n", position + 2);
      position = nl >= 0 ? nl : text.length - 1;
    } else if (code === 47 && text.charCodeAt(position + 1) === 42) {
      const end = text.indexOf("*/", position + 2);
      position = end >= 0 ? end + 1 : text.length - 1;
    } else if (code === 47 && baselineIsRegexStart(text, position)) {
      position = baselineSkipRegex(text, position);
    } else if (code === 34 || code === 39 || code === 96) {
      position = baselineSkipQuotedText(text, position, nesting);
    } else if (code === 123) {
      depth++;
    } else if (code === 125 && depth === 0) {
      if (isEnd(position)) return position;
    } else if (code === 125) {
      depth--;
    }
  }
  return -1;
}

interface Range {
  from: number;
  to: number;
}

function baselineFindExpressions(text: string): Range[] {
  const ranges: Range[] = [];
  for (let position = 0; position < text.length; position++) {
    if (text.charCodeAt(position) !== 123) continue;
    const closing = baselineFindClosingBrace(text, position + 1);
    if (closing < 0) break;
    ranges.push({ from: position, to: closing });
    position = closing;
  }
  return ranges;
}

function baselineMaskExpressions(text: string): string {
  const characters = text.split("");
  for (const { from, to } of baselineFindExpressions(text)) {
    for (let position = from + 1; position < to; position++) characters[position] = "a";
  }
  return characters.join("");
}

const baselineJsxParser = jsParser.configure({ dialect: "ts jsx" });
const baselineTypescriptParser = jsParser.configure({ dialect: "ts" });

function isFenceEnd(text: string, position: number): boolean {
  if (position >= text.length) return true;
  const code = text.charCodeAt(position);
  return code === 10 || code === 13 || code === 32 || code === 9;
}

function findFrontmatter(text: string): Range | null {
  const from = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  if (!text.startsWith("---", from) || !isFenceEnd(text, from + 3)) return null;
  let newline = text.indexOf("\n", from + 3);
  while (newline >= 0) {
    const closing = newline + 1;
    if (text.startsWith("---", closing) && isFenceEnd(text, closing + 3)) {
      return { from, to: closing + 3 };
    }
    newline = text.indexOf("\n", closing);
  }
  return null;
}

function getOpenTagAttributes(node: SyntaxNode, input: Input): Record<string, string> {
  const attributes: Record<string, string> = Object.create(null);
  const openTag = node.getChild("OpenTag");
  if (!openTag) return attributes;
  for (const attribute of openTag.getChildren("Attribute")) {
    const name = attribute.getChild("AttributeName");
    if (!name) continue;
    const value =
      attribute.getChild("AttributeValue") || attribute.getChild("UnquotedAttributeValue");
    const key = input.read(name.from, name.to).toLowerCase();
    attributes[key] = value ? input.read(value.from, value.to).replace(/^["']|["']$/g, "") : "";
  }
  return attributes;
}

function baselineNestedLanguage(node: SyntaxNodeRef, input: Input): NestedParse | null {
  if (node.name === "Comment") {
    const isFrontmatter =
      input.read(node.from, node.from + 3) === "---" && input.read(node.to - 3, node.to) === "---";
    const from = node.from + 4;
    const to = node.to - 3;
    return isFrontmatter && to > from
      ? { parser: baselineTypescriptParser, overlay: [{ from, to }] }
      : null;
  }
  if (
    node.name === "Text" ||
    node.name === "UnquotedAttributeValue" ||
    node.name === "AttributeValue"
  ) {
    const overlays = baselineFindExpressions(input.read(node.from, node.to))
      .filter(({ from, to }) => to > from + 1)
      .map(({ from, to }) => ({ from: node.from + from + 1, to: node.from + to }));
    return overlays.length > 0 ? { parser: baselineJsxParser, overlay: overlays } : null;
  }
  if (node.name === "StyleText") return { parser: cssParser };
  if (node.name !== "ScriptText" || !node.node.parent) return null;

  const attributes = getOpenTagAttributes(node.node.parent, input);
  if (attributes.src) return null;
  const language = (attributes.lang || attributes.type || "").toLowerCase();
  let dialect = "";
  if (language.includes("tsx")) dialect = "ts jsx";
  else if (language.includes("typescript") || language === "ts") dialect = "ts";
  else if (language.includes("jsx")) dialect = "jsx";
  return { parser: dialect ? jsParser.configure({ dialect }) : jsParser };
}

class CompletedParse implements PartialParse {
  private isDone = false;
  constructor(private readonly tree: Tree) {}
  advance(): Tree | null {
    if (this.isDone) return null;
    this.isDone = true;
    return this.tree;
  }
  get parsedPos(): number {
    return this.tree.length;
  }
  stopAt(): void {}
  get stoppedAt(): null {
    return null;
  }
}

const baselineMount = parseMixed(baselineNestedLanguage);

class BaselineAstroParser extends Parser {
  createParse(
    input: Input,
    fragments: readonly TreeFragment[],
    ranges: readonly Range[],
  ): PartialParse {
    const from = ranges[0]?.from ?? 0;
    const to = ranges[0]?.to ?? input.length;
    const text = input.read(from, to);
    const frontmatter = findFrontmatter(text);
    const masked = frontmatter
      ? text.slice(0, frontmatter.from) +
        "<!--" +
        text.slice(frontmatter.from + 4, frontmatter.to - 3) +
        "-->" +
        baselineMaskExpressions(text.slice(frontmatter.to))
      : baselineMaskExpressions(text);
    const tree = htmlParser.parse(masked);
    return baselineMount(new CompletedParse(tree), input, fragments, ranges);
  }
}

const baselineAstroParser = new BaselineAstroParser();

// --- Fixture builders (~50 KB each) ---

function buildStaticAstroTemplate(targetBytes = 50_000): string {
  const chunk = `<article class="card" data-section="overview">
  <header class="card-header">
    <h2>Documentation Section Heading</h2>
    <p class="subtitle">Detailed static markup without template expressions.</p>
  </header>
  <div class="card-body">
    <p>Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor.</p>
    <ul><li>Item alpha</li><li>Item beta</li><li>Item gamma</li></ul>
  </div>
</article>\n`;
  let out = `---\nconst title: string = "Static Astro Page";\n---\n<main>\n`;
  while (out.length < targetBytes) out += chunk;
  return `${out}</main>\n`;
}

function buildDynamicAstroTemplate(targetBytes = 50_000): string {
  const chunk = `<section class="panel" data-id={item.id}>
  <h3>{item.title} ({item.score / item.maxScore})</h3>
  <p>{
    item.tags
      .filter((t) => !/[{}]/g.test(t))
      .map((t) => ({ label: t.trim(), weight: item.weight / 2 }))
      .length
  }</p>
  <script lang="ts">
    const ratio: number = total / count;
    const re: RegExp = /foo\\/bar}/gi;
  </script>
  <script lang="tsx">
    const view = <span>{ratio / 2}</span>;
  </script>
  <script lang="jsx">
    const badge = <em>{re.test("x")}</em>;
  </script>
</section>\n`;
  let out = `---\nconst items = [{ id: 1, title: "A", score: 9, maxScore: 10, weight: 4, tags: ["a"] }];\n---\n<main>\n`;
  while (out.length < targetBytes) out += chunk;
  return `${out}</main>\n`;
}

function buildDenseSlashJs(targetBytes = 50_000): { code: string; slashPositions: number[] } {
  const line = `const a = x / y + (b + c) / 2 + arr[0] / 3 + return /foo[}]/g.test(s) ? d / 4 : typeof /bar}/i.source.length + fn((v) => /baz}/u.test(v)) + totalWidth / count + itemA / 5 + _val / 6;\n`;
  let code = "";
  while (code.length < targetBytes) code += line;
  code += "}";
  const slashPositions: number[] = [];
  for (let i = 0; i < code.length; i++) {
    if (code.charCodeAt(i) === 47) slashPositions.push(i);
  }
  return { code, slashPositions };
}

function buildVueTemplateWithSlashes(targetBytes = 50_000): string {
  const chunk = `<div class="row">{{ items.filter((x) => /}}/g.test(x.name)).map((x) => x.value / x.total + (x.a + x.b) / 2).join("/") }}</div>\n`;
  let out = "<template>\n";
  while (out.length < targetBytes) out += chunk;
  return `${out}</template>\n`;
}

function collectVueRanges(
  text: string,
  closingFn: (text: string, start: number, isEnd: (pos: number) => boolean) => number,
): Range[] {
  const ranges: Range[] = [];
  for (let pos = 0; pos < text.length; pos++) {
    if (text.charCodeAt(pos) !== 123 || text.charCodeAt(pos + 1) !== 123) continue;
    const closing = closingFn(text, pos + 2, (p) => text.charCodeAt(p + 1) === 125);
    if (closing < 0) break;
    if (closing > pos + 2) ranges.push({ from: pos + 2, to: closing });
    pos = closing + 1;
  }
  return ranges;
}

function treeSignature(tree: Tree): Array<[string, number, number]> {
  const nodes: Array<[string, number, number]> = [];
  const cursor = tree.cursor();
  do {
    nodes.push([cursor.name, cursor.from, cursor.to]);
  } while (cursor.next());
  return nodes;
}

function benchSync(fn: () => unknown, warmup: number, runs: number): number {
  for (let i = 0; i < warmup; i++) fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

const staticAstro = buildStaticAstroTemplate(50_000);
const dynamicAstro = buildDynamicAstroTemplate(50_000);
const { code: denseJs, slashPositions } = buildDenseSlashJs(50_000);
const vueTemplate = buildVueTemplateWithSlashes(50_000);

console.log("Highlight Astro/Vue & JS Scanner Paired Benchmark (median ms)");
console.log("=".repeat(88));

// 1. maskExpressions (0 expressions, 50 KB)
{
  const ITERS = 200;
  const baseOut = baselineMaskExpressions(staticAstro);
  const optOut = maskExpressions(staticAstro);
  assert.deepEqual(optOut, baseOut, "maskExpressions static 50KB mismatch");

  const baseMs = benchSync(
    () => {
      let sink = 0;
      for (let i = 0; i < ITERS; i++) sink += baselineMaskExpressions(staticAstro).length;
      return sink;
    },
    2,
    7,
  );
  const optMs = benchSync(
    () => {
      let sink = 0;
      for (let i = 0; i < ITERS; i++) sink += maskExpressions(staticAstro).length;
      return sink;
    },
    2,
    7,
  );
  console.log(
    `${`maskExpressions static 50KB (${ITERS}x)`.padEnd(44)} | base: ${baseMs.toFixed(2).padStart(7)}ms | opt: ${optMs.toFixed(2).padStart(7)}ms | ${(baseMs / optMs).toFixed(1).padStart(6)}x`,
  );
}

// 2. maskExpressions (dynamic expressions, 50 KB)
{
  const ITERS = 200;
  const baseOut = baselineMaskExpressions(dynamicAstro);
  const optOut = maskExpressions(dynamicAstro);
  assert.deepEqual(optOut, baseOut, "maskExpressions dynamic 50KB mismatch");

  const baseMs = benchSync(
    () => {
      let sink = 0;
      for (let i = 0; i < ITERS; i++) sink += baselineMaskExpressions(dynamicAstro).length;
      return sink;
    },
    2,
    7,
  );
  const optMs = benchSync(
    () => {
      let sink = 0;
      for (let i = 0; i < ITERS; i++) sink += maskExpressions(dynamicAstro).length;
      return sink;
    },
    2,
    7,
  );
  console.log(
    `${`maskExpressions dynamic 50KB (${ITERS}x)`.padEnd(44)} | base: ${baseMs.toFixed(2).padStart(7)}ms | opt: ${optMs.toFixed(2).padStart(7)}ms | ${(baseMs / optMs).toFixed(1).padStart(6)}x`,
  );
}

// 3. isRegexStart on dense `/` 50 KB JS
{
  const ITERS = 200;
  const baseOut = slashPositions.map((p) => baselineIsRegexStart(denseJs, p));
  const optOut = slashPositions.map((p) => isRegexStart(denseJs, p));
  assert.deepEqual(optOut, baseOut, "isRegexStart dense 50KB mismatch");

  const baseMs = benchSync(
    () => {
      let count = 0;
      for (let i = 0; i < ITERS; i++) {
        for (let j = 0; j < slashPositions.length; j++) {
          if (baselineIsRegexStart(denseJs, slashPositions[j]!)) count++;
        }
      }
      return count;
    },
    2,
    7,
  );
  const optMs = benchSync(
    () => {
      let count = 0;
      for (let i = 0; i < ITERS; i++) {
        for (let j = 0; j < slashPositions.length; j++) {
          if (isRegexStart(denseJs, slashPositions[j]!)) count++;
        }
      }
      return count;
    },
    2,
    7,
  );
  console.log(
    `${`isRegexStart dense '/' 50KB (${ITERS}x)`.padEnd(44)} | base: ${baseMs.toFixed(2).padStart(7)}ms | opt: ${optMs.toFixed(2).padStart(7)}ms | ${(baseMs / optMs).toFixed(1).padStart(6)}x`,
  );
}

// 4. findClosingBrace on dense `/` 50 KB JS + Vue 50 KB interpolations
{
  const ITERS = 200;
  const baseJsEnd = baselineFindClosingBrace(denseJs, 0);
  const optJsEnd = findClosingBrace(denseJs, 0);
  assert.deepEqual(optJsEnd, baseJsEnd, "findClosingBrace dense JS mismatch");

  const baseVue = collectVueRanges(vueTemplate, baselineFindClosingBrace);
  const optVue = collectVueRanges(vueTemplate, findClosingBrace);
  assert.deepEqual(optVue, baseVue, "Vue interpolation scan mismatch");

  const baseMs = benchSync(
    () => {
      let sink = 0;
      for (let i = 0; i < ITERS; i++) {
        sink += baselineFindClosingBrace(denseJs, 0);
        sink += collectVueRanges(vueTemplate, baselineFindClosingBrace).length;
      }
      return sink;
    },
    2,
    7,
  );
  const optMs = benchSync(
    () => {
      let sink = 0;
      for (let i = 0; i < ITERS; i++) {
        sink += findClosingBrace(denseJs, 0);
        sink += collectVueRanges(vueTemplate, findClosingBrace).length;
      }
      return sink;
    },
    2,
    7,
  );
  console.log(
    `${`findClosingBrace JS+Vue 50KB (${ITERS}x)`.padEnd(44)} | base: ${baseMs.toFixed(2).padStart(7)}ms | opt: ${optMs.toFixed(2).padStart(7)}ms | ${(baseMs / optMs).toFixed(1).padStart(6)}x`,
  );
}

// 5. Full Astro parser (50 KB dynamic template with <script lang="ts|tsx|jsx">)
{
  const ITERS = 20;
  const baseSig = treeSignature(baselineAstroParser.parse(dynamicAstro));
  const optSig = treeSignature(astroParser.parse(dynamicAstro));
  assert.deepEqual(optSig, baseSig, "astroParser.parse dynamic 50KB tree mismatch");

  const baseMs = benchSync(
    () => {
      let sink = 0;
      for (let i = 0; i < ITERS; i++) sink += baselineAstroParser.parse(dynamicAstro).length;
      return sink;
    },
    2,
    7,
  );
  const optMs = benchSync(
    () => {
      let sink = 0;
      for (let i = 0; i < ITERS; i++) sink += astroParser.parse(dynamicAstro).length;
      return sink;
    },
    2,
    7,
  );
  console.log(
    `${`astroParser.parse dynamic 50KB (${ITERS}x)`.padEnd(44)} | base: ${baseMs.toFixed(2).padStart(7)}ms | opt: ${optMs.toFixed(2).padStart(7)}ms | ${(baseMs / optMs).toFixed(1).padStart(6)}x`,
  );
}
