import assert from "node:assert/strict";
import { findRenderedMatches } from "../paseo/packages/app/src/agent-stream/chat-find/ranges.web";

// Minimal, faithful DOM shim for benchmarking ranges.web.ts in Bun without browser/jsdom overhead.
class BenchNode {
  readonly nodeType: number;
  parentNode: BenchElement | null = null;
  firstChild: BenchNode | null = null;
  lastChild: BenchNode | null = null;
  nextSibling: BenchNode | null = null;
  previousSibling: BenchNode | null = null;

  constructor(nodeType: number) {
    this.nodeType = nodeType;
  }

  get parentElement(): BenchElement | null {
    return this.parentNode;
  }
}

class BenchText extends BenchNode {
  data: string;

  constructor(data: string) {
    super(3);
    this.data = data;
  }
}

class BenchClassList {
  private readonly classes: Set<string>;

  constructor(className: string) {
    this.classes = new Set(className ? className.split(/\s+/).filter(Boolean) : []);
  }

  contains(token: string): boolean {
    return this.classes.has(token);
  }
}

function matchesSingleSelector(el: BenchElement, selector: string): boolean {
  const s = selector.trim();
  if (s.startsWith(".")) {
    return el.classList.contains(s.slice(1));
  }
  if (s.startsWith("[")) {
    // Handles single `[attr="val"]` and compound `[a="v1"][b="v2"]`.
    let idx = 0;
    while (idx < s.length) {
      if (s[idx] !== "[") return false;
      const close = s.indexOf("]", idx);
      if (close < 0) return false;
      const expr = s.slice(idx + 1, close);
      const eq = expr.indexOf("=");
      if (eq < 0) {
        if (el.getAttribute(expr) === null) return false;
      } else {
        const attr = expr.slice(0, eq);
        const rawVal = expr.slice(eq + 1);
        const val = rawVal.startsWith('"') && rawVal.endsWith('"') ? rawVal.slice(1, -1) : rawVal;
        if (el.getAttribute(attr) !== val) return false;
      }
      idx = close + 1;
    }
    return true;
  }
  return el.localName === s.toLowerCase();
}

const selectorCache = new Map<string, string[]>();
function splitSelector(selector: string): string[] {
  let parts = selectorCache.get(selector);
  if (!parts) {
    parts = selector.split(",").map((part) => part.trim());
    selectorCache.set(selector, parts);
  }
  return parts;
}

class BenchElement extends BenchNode {
  readonly localName: string;
  readonly tagName: string;
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly classList: BenchClassList;

  constructor(tag: string, attrs?: Record<string, string>) {
    super(1);
    this.localName = tag.toLowerCase();
    this.tagName = tag.toUpperCase();
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        this.attributes.set(k, v);
        if (k.startsWith("data-")) {
          const camel = k.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
          this.dataset[camel] = v;
        }
      }
    }
    this.classList = new BenchClassList(this.attributes.get("class") ?? "");
  }

  appendChild<T extends BenchNode>(child: T): T {
    child.parentNode = this;
    if (!this.firstChild) {
      this.firstChild = child;
      this.lastChild = child;
    } else {
      child.previousSibling = this.lastChild;
      this.lastChild!.nextSibling = child;
      this.lastChild = child;
    }
    return child;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  matches(selector: string): boolean {
    const clauses = splitSelector(selector);
    for (let i = 0; i < clauses.length; i++) {
      if (matchesSingleSelector(this, clauses[i]!)) return true;
    }
    return false;
  }

  closest(selector: string): BenchElement | null {
    if (this.matches(selector)) return this;
    let cur: BenchElement | null = this.parentNode;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }

  querySelectorAll(selector: string): BenchElement[] {
    const out: BenchElement[] = [];
    const stack: BenchNode[] = [];
    for (let c = this.lastChild; c; c = c.previousSibling) {
      stack.push(c);
    }
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.nodeType === 1) {
        const el = node as BenchElement;
        if (el.matches(selector)) out.push(el);
        for (let c = el.lastChild; c; c = c.previousSibling) {
          stack.push(c);
        }
      }
    }
    return out;
  }

  checkVisibility(): boolean {
    return true;
  }
}

class BenchRange {
  startContainer: BenchNode | null = null;
  startOffset = 0;
  endContainer: BenchNode | null = null;
  endOffset = 0;

  setStart(node: BenchNode, offset: number): void {
    this.startContainer = node;
    this.startOffset = offset;
  }

  setEnd(node: BenchNode, offset: number): void {
    this.endContainer = node;
    this.endOffset = offset;
  }
}

class BenchTreeWalker {
  private readonly root: BenchNode;
  private current: BenchNode;

  constructor(root: BenchNode) {
    this.root = root;
    this.current = root;
  }

  nextNode(): BenchNode | null {
    let node: BenchNode | null = this.current;
    if (node.firstChild) {
      this.current = node.firstChild;
      return this.current;
    }
    while (node && node !== this.root) {
      if (node.nextSibling) {
        this.current = node.nextSibling;
        return this.current;
      }
      node = node.parentNode;
    }
    return null;
  }
}

// Install DOM globals required by ranges.web.ts and baseline.
Object.assign(globalThis, {
  Element: BenchElement,
  Text: BenchText,
  NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4 },
  document: {
    createTreeWalker: (root: BenchNode) => new BenchTreeWalker(root),
    createRange: () => new BenchRange(),
  },
});

// Verbatim baseline implementation prior to optimization.
const BASELINE_BLOCKS = [
  ...["p", "pre", "li", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6"].flatMap((tag) => [
    tag,
    `[data-paseo-markdown-tag="${tag}"]`,
  ]),
  '[role="math"][data-display="block"]',
].join(",");
const BASELINE_IGNORED =
  '[data-paseo-markdown-ignore="true"], [aria-hidden="true"], .katex-mathml, annotation, annotation-xml, button, [role="button"], svg, script, style';

function baselineSearchPattern(query: string): RegExp | null {
  const trimmed = query.trim();
  if (!trimmed) return null;
  const source = trimmed
    .split(/\s+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("\\s+");
  return new RegExp(source, "giu");
}

function baselineRenderedTextGroups(row: HTMLElement): Text[][] {
  const groups: Text[][] = [];
  const pluginRow = row.dataset.pluginRow === "true";
  const blocks = pluginRow ? `${BASELINE_BLOCKS},div` : BASELINE_BLOCKS;
  const contents = pluginRow
    ? [row]
    : row.querySelectorAll<HTMLElement>('[data-message-text="true"]');
  for (const content of contents) {
    let group: { block: Element; texts: Text[] } | undefined;
    const walker = document.createTreeWalker(
      content,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    );
    let node: Node | null;
    while ((node = walker.nextNode())) {
      if (node instanceof Element) {
        if (node.matches(blocks)) group = undefined;
        continue;
      }
      if (!(node instanceof Text) || node.parentElement?.closest(BASELINE_IGNORED)) continue;
      if (
        pluginRow &&
        !node.parentElement?.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      )
        continue;
      const block = node.parentElement?.closest(blocks) ?? content;
      if (group?.block !== block) {
        group = { block, texts: [] };
        groups.push(group.texts);
      }
      group.texts.push(node);
    }
  }
  return groups;
}

function baselineFindRenderedMatches(
  row: HTMLElement,
  query: string,
  compiledPattern?: RegExp,
): Range[] {
  const pattern = compiledPattern ?? baselineSearchPattern(query);
  if (!pattern) return [];
  const ranges: Range[] = [];
  for (const texts of baselineRenderedTextGroups(row)) {
    const points = texts.map((node) => ({ node, start: 0, end: 0 }));
    let text = "";
    for (const point of points) {
      point.start = text.length;
      text += point.node.data;
      point.end = text.length;
    }
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      const start = points.find((point) => point.start <= match.index && point.end > match.index);
      const endOffset = match.index + match[0].length;
      const end = points.find((point) => point.start < endOffset && point.end >= endOffset);
      if (!start || !end) continue;
      const range = document.createRange();
      range.setStart(start.node, match.index - start.start);
      range.setEnd(end.node, endOffset - end.start);
      ranges.push(range);
    }
  }
  return ranges;
}

function buildHighlightedCodeBlock(
  textNodeCount: number,
  mode: "dense-single" | "multi-node",
): HTMLElement {
  const row = new BenchElement("div", { "data-message-id": "msg-bench" });
  const wrap = new BenchElement("div", { "data-message-text": "true" });
  const pre = new BenchElement("pre");
  const code = new BenchElement("code", { class: "language-ts" });

  // Include an ignored copy button header to exercise ignored subtree skipping.
  const copyBtn = new BenchElement("button", { class: "copy-btn" });
  copyBtn.appendChild(new BenchText("token"));
  pre.appendChild(copyBtn);

  if (mode === "dense-single") {
    // Every text node contains "token" (1 match per text node => M === P).
    for (let i = 0; i < textNodeCount; i++) {
      const span = new BenchElement("span", { class: "tok-ident" });
      span.appendChild(new BenchText(i % 2 === 0 ? "token " : "token;"));
      code.appendChild(span);
    }
  } else {
    // Pairs of spans ("tok" + "en ") so every match spans 2 text nodes (M = P / 2).
    const pairs = Math.floor(textNodeCount / 2);
    for (let i = 0; i < pairs; i++) {
      const s1 = new BenchElement("span", { class: "tok-a" });
      s1.appendChild(new BenchText("tok"));
      const s2 = new BenchElement("span", { class: "tok-b" });
      s2.appendChild(new BenchText("en "));
      code.appendChild(s1);
      code.appendChild(s2);
    }
  }

  pre.appendChild(code);
  wrap.appendChild(pre);
  row.appendChild(wrap);
  return row as unknown as HTMLElement;
}

function assertExactRanges(actual: Range[], expected: Range[], label: string): void {
  assert.equal(actual.length, expected.length, `${label}: match count mismatch`);
  for (let i = 0; i < expected.length; i++) {
    const a = actual[i]!;
    const e = expected[i]!;
    assert.equal(a.startContainer, e.startContainer, `${label}[${i}].startContainer`);
    assert.equal(a.startOffset, e.startOffset, `${label}[${i}].startOffset`);
    assert.equal(a.endContainer, e.endContainer, `${label}[${i}].endContainer`);
    assert.equal(a.endOffset, e.endOffset, `${label}[${i}].endOffset`);
  }
}

function measureMedianMs(fn: () => void, runs: number): number {
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

const scenarios = [
  {
    name: "5k_nodes_5k_matches",
    nodes: 5_000,
    mode: "dense-single" as const,
    query: "token",
    baselineRuns: 3,
    optRuns: 15,
  },
  {
    name: "20k_nodes_20k_matches",
    nodes: 20_000,
    mode: "dense-single" as const,
    query: "token",
    baselineRuns: 1,
    optRuns: 10,
  },
  {
    name: "50k_nodes_50k_matches",
    nodes: 50_000,
    mode: "dense-single" as const,
    query: "token",
    baselineRuns: 1,
    optRuns: 7,
  },
  {
    name: "20k_nodes_10k_multinode",
    nodes: 20_000,
    mode: "multi-node" as const,
    query: "token",
    baselineRuns: 1,
    optRuns: 10,
  },
];

console.log(
  "scenario".padEnd(26) +
    "nodes".padStart(8) +
    "matches".padStart(10) +
    "baseline(ms)".padStart(15) +
    "optimized(ms)".padStart(16) +
    "speedup".padStart(12),
);
console.log("-".repeat(87));

for (const s of scenarios) {
  const row = buildHighlightedCodeBlock(s.nodes, s.mode);
  const t0 = performance.now();
  const expected = baselineFindRenderedMatches(row, s.query);
  const firstBaselineMs = performance.now() - t0;
  const actual = findRenderedMatches(row, s.query);
  assertExactRanges(actual, expected, s.name);

  // Warmup optimized
  findRenderedMatches(row, s.query);

  const baselineMs =
    s.baselineRuns <= 1
      ? firstBaselineMs
      : measureMedianMs(() => {
          baselineFindRenderedMatches(row, s.query);
        }, s.baselineRuns);
  const optimizedMs = measureMedianMs(() => {
    findRenderedMatches(row, s.query);
  }, s.optRuns);
  const speedup = baselineMs / optimizedMs;

  console.log(
    s.name.padEnd(26) +
      String(s.nodes).padStart(8) +
      String(actual.length).padStart(10) +
      baselineMs.toFixed(2).padStart(15) +
      optimizedMs.toFixed(2).padStart(16) +
      `${speedup.toFixed(1)}x`.padStart(12),
  );
}
