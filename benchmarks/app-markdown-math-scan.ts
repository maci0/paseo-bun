import assert from "node:assert/strict";
import {
  checkFenceContainerExit,
  createBlockScanState,
  isAsciiPunctuation,
  isBlankRange,
  isClosingFenceAt,
  isThematicBreakText,
  isWhitespaceChar,
  matchListMarkerAt,
  measureIndentAt,
  parseFenceOpenerAt,
  stripBlockquotesAt,
  type BlockLine,
  type BlockScanState,
  type FenceOpenerMatch,
  type LineEnd,
} from "../paseo/packages/app/src/components/markdown/block-scan.ts";
import {
  adaptMarkdownMath,
  findBlockMathSpans,
  hasPotentialMath,
  matchClosedInlineMath,
  matchClosedParenMath,
  scanMarkdownMath,
  type AdaptedMarkdownMath,
  type MathBlockSpan,
  type MathRange,
} from "../paseo/packages/app/src/components/markdown/math.ts";

// ============================================================================
// Exact pre-optimization baseline implementation (block-scan.ts + math.ts)
// ============================================================================

type FenceLine = Extract<BlockLine, { kind: "fence" }>;
type FenceCloseResult =
  | { closed: true; bodyEnd: number; closeLineEnd: number }
  | { closed: false; exitedAt: number };

interface TableLineTracker {
  inTable: boolean;
  isSeparatorLine: boolean;
  quoteDepth: number;
}

const EMPTY_RANGES: readonly MathRange[] = [];
const EMPTY_SPANS: readonly MathBlockSpan[] = [];
const HAIR_SPACE = "\u200A";
const CITATION_ONLY_RE = /^[\d\s,.-]+$/;
const LINE_BREAK_RE = /[\r\n]/;

function baselineFindLineEnd(source: string, from: number): LineEnd {
  let i = from;
  while (i < source.length) {
    const code = source.charCodeAt(i);
    if (code === 10) return { contentEnd: i, nextLineStart: i + 1 };
    if (code === 13) {
      const next = i + 1 < source.length && source.charCodeAt(i + 1) === 10 ? i + 2 : i + 1;
      return { contentEnd: i, nextLineStart: next };
    }
    i++;
  }
  return { contentEnd: source.length, nextLineStart: source.length };
}

function baselineSyncListContainer(
  state: BlockScanState,
  quoteDepth: number,
  spaces: number,
): number {
  if (quoteDepth < state.listQuoteDepth) {
    state.listIndents.length = 0;
    state.listQuoteDepth = quoteDepth;
  }
  if (quoteDepth !== state.listQuoteDepth) return 0;
  while (state.listIndents.length > 0 && spaces < state.listIndents[state.listIndents.length - 1]) {
    state.listIndents.pop();
  }
  return state.listIndents.length > 0 ? state.listIndents[state.listIndents.length - 1] : 0;
}

function baselinePeelLineListMarkers(
  state: BlockScanState,
  source: string,
  afterQuotes: number,
  contentEnd: number,
  quoteDepth: number,
  initialIndent: number,
): { cursor: number; containerIndent: number; peeledList: boolean } {
  let cursor = afterQuotes;
  let containerIndent = initialIndent;
  let peeledList = false;
  let marker = matchListMarkerAt(source, cursor, contentEnd, containerIndent + 3, {
    allowEmpty: !state.inParagraph,
    disallowOrderedNonOne: state.inParagraph,
  });
  while (marker) {
    const markerBase = cursor === afterQuotes ? 0 : containerIndent;
    const totalIndent = markerBase + marker.contentIndent;
    state.listIndents.push(totalIndent);
    state.listQuoteDepth = quoteDepth;
    containerIndent = totalIndent;
    cursor = marker.markerEnd;
    peeledList = true;
    marker = matchListMarkerAt(source, cursor, contentEnd, 3, { allowEmpty: true });
  }
  return { cursor, containerIndent, peeledList };
}

function baselineStartIndentedCode(
  state: BlockScanState,
  quoteDepth: number,
  afterQuotes: number,
  containerIndent: number,
): BlockLine {
  state.inIndentedCode = true;
  state.indentedCodeQuoteDepth = quoteDepth;
  state.indentedCodeMinIndent = containerIndent + 4;
  state.prevQuoteDepth = quoteDepth;
  return { kind: "indented-code", quoteDepth, afterQuotes };
}

function baselineIsContinuationIndentedCode(
  state: BlockScanState,
  quoteDepth: number,
  spaces: number,
): boolean {
  if (!state.inIndentedCode) return false;
  if (quoteDepth === state.indentedCodeQuoteDepth && spaces >= state.indentedCodeMinIndent) {
    return true;
  }
  state.inIndentedCode = false;
  return false;
}

function baselineClassifyBlankBlockLine(
  state: BlockScanState,
  quoteDepth: number,
  afterQuotes: number,
): BlockLine {
  state.inParagraph = false;
  if (quoteDepth < state.listQuoteDepth) {
    state.listIndents.length = 0;
    state.listQuoteDepth = quoteDepth;
  }
  if (state.inIndentedCode && quoteDepth < state.indentedCodeQuoteDepth) {
    state.inIndentedCode = false;
  }
  return { kind: "blank", quoteDepth, afterQuotes };
}

function baselineClassifyTextBlockLine(
  state: BlockScanState,
  source: string,
  cursor: number,
  contentEnd: number,
  quoteDepth: number,
  afterQuotes: number,
  containerIndent: number,
  peeledList: boolean,
): BlockLine {
  const { spaces: trimmedSpaces, offset: trimmedOffset } = measureIndentAt(
    source,
    cursor,
    contentEnd,
  );
  const relSpaces = peeledList ? trimmedSpaces : trimmedSpaces - containerIndent;
  const trimmed = source.slice(trimmedOffset, contentEnd);
  const endsParagraph =
    relSpaces <= 3 &&
    (/^#{1,6}(?:[ \t]|$)/.test(trimmed) ||
      isThematicBreakText(trimmed) ||
      (state.inParagraph && !peeledList && /^(?:-+|=+)[ \t]*$/.test(trimmed)));
  state.inParagraph = !endsParagraph;
  state.prevQuoteDepth = quoteDepth;
  return { kind: "text", quoteDepth, afterQuotes, containerIndent };
}

function baselineBuildFenceBlockLine(
  state: BlockScanState,
  source: string,
  lineStart: number,
  afterQuotes: number,
  quoteDepth: number,
  containerIndent: number,
  peeledList: boolean,
  opener: FenceOpenerMatch,
): BlockLine {
  state.inParagraph = false;
  state.prevQuoteDepth = quoteDepth;
  const quotePrefix = source.slice(lineStart, afterQuotes);
  const contentStripIndent = peeledList ? containerIndent + opener.indent : opener.indent;
  const inList = quoteDepth === state.listQuoteDepth && state.listIndents.length > 0;
  return {
    kind: "fence",
    quoteDepth,
    afterQuotes,
    fenceOffset: opener.fenceOffset,
    char: opener.char,
    length: opener.length,
    info: opener.info,
    maxCloseIndent: containerIndent + 3,
    contentStripIndent,
    inList,
    listMinIndent: inList ? containerIndent : 0,
    firstLinePrefix: source.slice(lineStart, opener.fenceOffset),
    continuationPrefix: `${quotePrefix}${" ".repeat(contentStripIndent)}`,
  };
}

function baselineClassifyBlockLine(
  state: BlockScanState,
  source: string,
  lineStart: number,
  contentEnd: number,
): BlockLine {
  const { quoteDepth, offset: afterQuotes } = stripBlockquotesAt(source, lineStart, contentEnd);
  if (isBlankRange(source, afterQuotes, contentEnd)) {
    return baselineClassifyBlankBlockLine(state, quoteDepth, afterQuotes);
  }
  if (quoteDepth > state.prevQuoteDepth) {
    state.inParagraph = false;
    state.inIndentedCode = false;
  }
  const { spaces } = measureIndentAt(source, afterQuotes, contentEnd);
  if (baselineIsContinuationIndentedCode(state, quoteDepth, spaces)) {
    state.prevQuoteDepth = quoteDepth;
    return { kind: "indented-code", quoteDepth, afterQuotes };
  }
  const baseIndent = baselineSyncListContainer(state, quoteDepth, spaces);
  if (!state.inParagraph && spaces >= baseIndent + 4) {
    return baselineStartIndentedCode(state, quoteDepth, afterQuotes, baseIndent);
  }
  const { cursor, containerIndent, peeledList } = baselinePeelLineListMarkers(
    state,
    source,
    afterQuotes,
    contentEnd,
    quoteDepth,
    baseIndent,
  );
  if (peeledList) {
    state.inParagraph = false;
    const afterMarker = measureIndentAt(source, cursor, contentEnd);
    if (afterMarker.offset < contentEnd && afterMarker.spaces >= 4) {
      return baselineStartIndentedCode(state, quoteDepth, afterQuotes, containerIndent);
    }
    if (isBlankRange(source, cursor, contentEnd)) {
      state.prevQuoteDepth = quoteDepth;
      return { kind: "text", quoteDepth, afterQuotes: cursor, containerIndent };
    }
  }
  const opener = parseFenceOpenerAt(
    source,
    cursor,
    contentEnd,
    peeledList ? 3 : containerIndent + 3,
  );
  if (opener) {
    return baselineBuildFenceBlockLine(
      state,
      source,
      lineStart,
      afterQuotes,
      quoteDepth,
      containerIndent,
      peeledList,
      opener,
    );
  }
  return baselineClassifyTextBlockLine(
    state,
    source,
    cursor,
    contentEnd,
    quoteDepth,
    afterQuotes,
    containerIndent,
    peeledList,
  );
}

function isCjkCodePoint(codePoint: number | undefined): boolean {
  if (codePoint === undefined) return false;
  return (
    (codePoint >= 0x3040 && codePoint <= 0x30ff) ||
    (codePoint >= 0x3100 && codePoint <= 0x312f) ||
    (codePoint >= 0x3130 && codePoint <= 0x318f) ||
    (codePoint >= 0x31f0 && codePoint <= 0x31ff) ||
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) ||
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7af) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0x20000 && codePoint <= 0x2ebef)
  );
}

function codePointBefore(source: string, index: number): number | undefined {
  if (index <= 0) return undefined;
  const prev = source.charCodeAt(index - 1);
  if (prev >= 0xdc00 && prev <= 0xdfff && index >= 2) {
    const high = source.charCodeAt(index - 2);
    if (high >= 0xd800 && high <= 0xdbff) return source.codePointAt(index - 2);
  }
  return prev;
}

function isAtLineStart(source: string, index: number): boolean {
  return index === 0 || source[index - 1] === "\n" || source[index - 1] === "\r";
}

function baselineFindClosingFence(
  source: string,
  contentStart: number,
  quoteDepth: number,
  maxCloseIndent: number,
  listMinIndent: number,
  char: "`" | "~",
  minLength: number,
): FenceCloseResult {
  let lineStart = contentStart;
  while (lineStart < source.length) {
    const { contentEnd, nextLineStart } = baselineFindLineEnd(source, lineStart);
    const { exited, afterQuotes } = checkFenceContainerExit(
      source,
      lineStart,
      contentEnd,
      quoteDepth,
      listMinIndent,
    );
    if (exited) return { closed: false, exitedAt: lineStart };
    if (isClosingFenceAt(source, afterQuotes, contentEnd, maxCloseIndent, char, minLength)) {
      return {
        closed: true,
        bodyEnd: lineStart,
        closeLineEnd: Math.min(nextLineStart, source.length),
      };
    }
    lineStart = nextLineStart;
  }
  return { closed: false, exitedAt: source.length };
}

function isMathFenceInfo(info: string): boolean {
  const firstToken = info.trim().split(/\s+/)[0];
  return firstToken?.toLowerCase() === "math";
}

function isGfmTableSeparator(line: string): boolean {
  if (!line.includes("|") || !line.includes("-")) return false;
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  if (trimmed.length === 0) return false;
  return trimmed.split("|").every((cell) => /^[ \t]*:?-{1,}:?[ \t]*$/.test(cell));
}

function isTableContinuationLine(line: string, expectedQuoteDepth: number): boolean {
  const { quoteDepth, offset } = stripBlockquotesAt(line, 0, line.length);
  if (quoteDepth !== expectedQuoteDepth) return false;
  const rest = line.slice(offset);
  if (rest.trim().length === 0 || !rest.includes("|")) return false;
  const { spaces, offset: contentOffset } = measureIndentAt(rest, 0, rest.length);
  const trimmed = rest.slice(contentOffset);
  if (spaces > 3) return true;
  if (/^#{1,6}(?:[ \t]|$)/.test(trimmed)) return false;
  if (/^(?:`{3,}|~{3,})/.test(trimmed)) return false;
  return !/^(?:([-*_])(?:[ \t]*\1){2,})[ \t]*$/.test(trimmed);
}

function baselineAdvanceTableTracker(
  source: string,
  lineStart: number,
  tracker: TableLineTracker,
): number {
  const { contentEnd, nextLineStart } = baselineFindLineEnd(source, lineStart);
  const { quoteDepth } = stripBlockquotesAt(source, lineStart, contentEnd);
  if (tracker.inTable) {
    if (tracker.isSeparatorLine) {
      tracker.isSeparatorLine = false;
    } else if (!isTableContinuationLine(source.slice(lineStart, contentEnd), tracker.quoteDepth)) {
      tracker.inTable = false;
    }
    return contentEnd;
  }
  const pipeIndex = source.indexOf("|", lineStart);
  if (nextLineStart < source.length && pipeIndex !== -1 && pipeIndex < contentEnd) {
    const nextLine = baselineFindLineEnd(source, nextLineStart);
    const nextText = source.slice(nextLineStart, nextLine.contentEnd);
    const nextQ = stripBlockquotesAt(nextText, 0, nextText.length);
    if (nextQ.quoteDepth === quoteDepth && isGfmTableSeparator(nextText.slice(nextQ.offset))) {
      tracker.inTable = true;
      tracker.isSeparatorLine = true;
      tracker.quoteDepth = quoteDepth;
    }
  }
  return contentEnd;
}

function baselineFindMatchingBacktickSpan(source: string, openPos: number): number {
  let runEnd = openPos;
  while (runEnd < source.length && source[runEnd] === "`") runEnd++;
  const runLen = runEnd - openPos;
  let i = runEnd;
  let lineBlank = false;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\n" || ch === "\r") {
      if (lineBlank) return -1;
      lineBlank = true;
      if (ch === "\r" && source[i + 1] === "\n") i++;
      i++;
      continue;
    }
    if (ch !== " " && ch !== "\t") lineBlank = false;
    if (ch === "`") {
      let closeEnd = i;
      while (closeEnd < source.length && source[closeEnd] === "`") closeEnd++;
      if (closeEnd - i === runLen) return closeEnd;
      i = closeEnd;
      continue;
    }
    i++;
  }
  return -1;
}

function baselineFindHtmlCommentOrAutolinkEnd(source: string, openPos: number): number {
  if (source.startsWith("<!--", openPos)) {
    const close = source.indexOf("-->", openPos + 4);
    return close === -1 ? -1 : close + 3;
  }
  const autolink = /^<(?:[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*|[^@\s<>]+@[^@\s<>]+)>/.exec(
    source.slice(openPos),
  );
  return autolink ? openPos + autolink[0].length : -1;
}

function stepParagraphChar(
  source: string,
  i: number,
  lineBlank: boolean,
): { next: number; lineBlank: boolean; stopped: boolean } {
  const ch = source[i];
  if (ch === "\n" || ch === "\r") {
    if (lineBlank) return { next: i, lineBlank, stopped: true };
    const next = ch === "\r" && source[i + 1] === "\n" ? i + 2 : i + 1;
    return { next, lineBlank: true, stopped: false };
  }
  return {
    next: i + 1,
    lineBlank: ch === " " || ch === "\t" ? lineBlank : false,
    stopped: false,
  };
}

function baselineFindBalancedBracketEnd(source: string, openBracketPos: number): number {
  let depth = 1;
  let lineBlank = false;
  let i = openBracketPos + 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\\" && i + 1 < source.length) {
      i += 2;
      lineBlank = false;
      continue;
    }
    if (ch === "`") {
      const end = baselineFindMatchingBacktickSpan(source, i);
      if (end !== -1) {
        i = end;
        lineBlank = false;
        continue;
      }
    }
    if (ch === "[") depth++;
    else if (ch === "]") {
      depth--;
      if (depth === 0) return i;
    }
    const step = stepParagraphChar(source, i, lineBlank);
    if (step.stopped) return -1;
    i = step.next;
    lineBlank = step.lineBlank;
  }
  return -1;
}

function baselineFindBalancedDestinationParenEnd(source: string, openParenPos: number): number {
  let depth = 0;
  let quote = "";
  let lineBlank = false;
  let i = openParenPos;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\\" && i + 1 < source.length) {
      i += 2;
      lineBlank = false;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === "<") {
      quote = ">";
    } else if ((ch === '"' || ch === "'") && i > openParenPos && isWhitespaceChar(source[i - 1])) {
      quote = ch;
    } else if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      depth--;
      if (depth === 0) return i;
    }
    const step = stepParagraphChar(source, i, lineBlank);
    if (step.stopped) return -1;
    i = step.next;
    lineBlank = step.lineBlank;
  }
  return -1;
}

function baselineFindImageSyntaxEnd(source: string, bangPos: number): number {
  if (source[bangPos] !== "!" || source[bangPos + 1] !== "[") return -1;
  const closeBracket = baselineFindBalancedBracketEnd(source, bangPos + 1);
  if (closeBracket === -1) return -1;
  const next = source[closeBracket + 1];
  if (next === "(") {
    const closeParen = baselineFindBalancedDestinationParenEnd(source, closeBracket + 1);
    return closeParen !== -1 ? closeParen + 1 : -1;
  }
  if (next === "[") {
    const closeRef = baselineFindBalancedBracketEnd(source, closeBracket + 1);
    return closeRef !== -1 ? closeRef + 1 : -1;
  }
  return -1;
}

function baselineHitsFenceBoundary(source: string, index: number, maxFenceIndent: number): boolean {
  if (!isAtLineStart(source, index)) return false;
  const { contentEnd } = baselineFindLineEnd(source, index);
  const { offset: afterQuotes } = stripBlockquotesAt(source, index, contentEnd);
  return parseFenceOpenerAt(source, afterQuotes, contentEnd, maxFenceIndent) !== null;
}

function baselineMatchClosedBracketMath(
  source: string,
  openIndex: number,
  maxFenceIndent = 3,
): number {
  if (source[openIndex] !== "\\" || source[openIndex + 1] !== "[") return -1;
  let j = openIndex + 2;
  while (j < source.length) {
    if (baselineHitsFenceBoundary(source, j, maxFenceIndent)) return -1;
    const ch = source[j];
    if (ch === "\\") {
      if (source[j + 1] === "]") {
        const trimmed = source.slice(openIndex + 2, j).trim();
        return trimmed.length > 0 && !CITATION_ONLY_RE.test(trimmed) ? j + 2 : -1;
      }
      if (j + 1 >= source.length) return -1;
      j += 2;
      continue;
    }
    j++;
  }
  return -1;
}

function baselineMatchClosedDollarDisplayMath(
  source: string,
  openIndex: number,
  maxFenceIndent = 3,
): number {
  if (source[openIndex] !== "$" || source[openIndex + 1] !== "$") return -1;
  if (source[openIndex + 2] === "$") return -1;
  let j = openIndex + 2;
  while (j < source.length) {
    if (baselineHitsFenceBoundary(source, j, maxFenceIndent)) return -1;
    const ch = source[j];
    if (ch === "\\") {
      if (j + 1 >= source.length) return -1;
      j += 2;
      continue;
    }
    if (ch === "$" && source[j + 1] === "$") {
      if (source[j + 2] === "$") return -1;
      return source.slice(openIndex + 2, j).trim().length > 0 ? j + 2 : -1;
    }
    j++;
  }
  return -1;
}

function escapeInternalDollars(body: string): string {
  if (!body.includes("$")) return body;
  let out = "";
  let i = 0;
  while (i < body.length) {
    if (body[i] === "\\" && i + 1 < body.length) {
      out += body.slice(i, i + 2);
      i += 2;
      continue;
    }
    out += body[i] === "$" ? "\\$" : body[i];
    i++;
  }
  return out;
}

function escapeTableMathPipes(body: string): string {
  if (!body.includes("|")) return body;
  let out = "";
  let i = 0;
  while (i < body.length) {
    if (body[i] === "\\" && i + 1 < body.length) {
      out += body[i + 1] === "|" ? "\\Vert " : body.slice(i, i + 2);
      i += 2;
      continue;
    }
    out += body[i] === "|" ? "\\vert " : body[i];
    i++;
  }
  return out;
}

function findUnescapedPercent(line: string): number {
  let i = 0;
  while (i < line.length) {
    if (line[i] === "\\") {
      i += 2;
      continue;
    }
    if (line[i] === "%") return i;
    i++;
  }
  return -1;
}

function stripQuotePrefixFromBody(body: string, quoteDepth: number): string {
  if (quoteDepth === 0) return body;
  return body
    .replace(/\r\n|\r/g, "\n")
    .split("\n")
    .map((line) => {
      let offset = 0;
      let depth = 0;
      while (offset < line.length && depth < quoteDepth) {
        const { quoteDepth: stepDepth, offset: nextOffset } = stripBlockquotesAt(
          line,
          offset,
          line.length,
        );
        if (stepDepth === 0) break;
        depth += stepDepth;
        offset = nextOffset;
      }
      return line.slice(offset);
    })
    .join("\n");
}

function normalizeDisplayMathBody(body: string, quoteDepth: number): string {
  if (!LINE_BREAK_RE.test(body)) return body;
  const pieces: string[] = [];
  body.split(/\r\n|\r|\n/).forEach((line, idx) => {
    const commentIndex = findUnescapedPercent(line);
    const uncommented = commentIndex === -1 ? line : line.slice(0, commentIndex);
    const piece = idx === 0 ? uncommented : stripQuotePrefixFromBody(uncommented, quoteDepth);
    if (piece.trim()) pieces.push(piece.trim());
  });
  return pieces.join(" ");
}

function stripLeadingSpaces(line: string, maxSpaces: number): string {
  if (maxSpaces <= 0) return line;
  let removed = 0;
  let offset = 0;
  while (offset < line.length && removed < maxSpaces) {
    if (line[offset] === " ") {
      removed++;
      offset++;
    } else if (line[offset] === "\t") {
      const tabWidth = 4 - (removed % 4);
      if (removed + tabWidth > maxSpaces) {
        return " ".repeat(removed + tabWidth - maxSpaces) + line.slice(offset + 1);
      }
      removed += tabWidth;
      offset++;
    } else {
      break;
    }
  }
  return line.slice(offset);
}

function stripIndentFromBody(body: string, maxSpaces: number): string {
  if (maxSpaces <= 0) return body;
  return body
    .replace(/\r\n|\r/g, "\n")
    .split("\n")
    .map((line) => stripLeadingSpaces(line, maxSpaces))
    .join("\n");
}

function formatFencedDisplayMath(body: string, opener: FenceLine): string {
  const unquoted = stripQuotePrefixFromBody(body, opener.quoteDepth);
  const unindented = stripIndentFromBody(unquoted, opener.contentStripIndent);
  const trimmed = unindented.replace(/^\n+|\n+$/g, "");
  const adapted = normalizeDisplayMathBody(escapeInternalDollars(trimmed), 0);
  return `${opener.firstLinePrefix}$$${adapted}$$`;
}

function baselineSkipNonMathToken(source: string, i: number): number | null {
  const ch = source[i];
  if (ch === "`") {
    const end = baselineFindMatchingBacktickSpan(source, i);
    if (end !== -1) return end;
    let runEnd = i;
    while (runEnd < source.length && source[runEnd] === "`") runEnd++;
    return runEnd;
  }
  if (ch === "<") {
    const end = baselineFindHtmlCommentOrAutolinkEnd(source, i);
    return end !== -1 ? end : i + 1;
  }
  if (ch === "!" && source[i + 1] === "[") {
    const end = baselineFindImageSyntaxEnd(source, i);
    return end !== -1 ? end : i + 1;
  }
  return null;
}

function appendWithCjkFlanking(
  source: string,
  start: number,
  end: number,
  formatted: string,
  out: string,
  mathRanges: MathRange[],
): string {
  let next = out;
  if (isCjkCodePoint(codePointBefore(source, start)) && !next.endsWith(HAIR_SPACE)) {
    next += HAIR_SPACE;
  }
  const mathStart = next.length;
  next += formatted;
  mathRanges.push({ start: mathStart, end: next.length });
  if (isCjkCodePoint(source.codePointAt(end))) {
    next += HAIR_SPACE;
  }
  return next;
}

function hasNonBlankPrecedingLine(output: string): boolean {
  if (output.length === 0) return false;
  if (!output.endsWith("\n")) return true;
  const end = output.length - 1;
  if (end <= 0) return false;
  const prevBreak = output.lastIndexOf("\n", end - 1);
  return output.slice(prevBreak + 1, end).trim().length > 0;
}

function baselineNeedsTrailingBlankLine(source: string, afterCloseLine: number): boolean {
  if (afterCloseLine >= source.length) return false;
  const { contentEnd } = baselineFindLineEnd(source, afterCloseLine);
  return source.slice(afterCloseLine, contentEnd).trim().length > 0;
}

interface BaselineCursor {
  blockState: BlockScanState;
  lineContentEnd: number;
  lineNextStart: number;
  maxFenceIndent: number;
  quoteDepth: number;
}

type BaselineStepResult =
  | { action: "continue-line" }
  | { action: "skip"; nextIndex: number; isCode: boolean }
  | { action: "fence"; line: FenceLine; contentStart: number; closeRes: FenceCloseResult };

function baselineStepLineBoundary(
  source: string,
  i: number,
  cursor: BaselineCursor,
): BaselineStepResult {
  const { contentEnd, nextLineStart } = baselineFindLineEnd(source, i);
  cursor.lineContentEnd = contentEnd;
  cursor.lineNextStart = nextLineStart;
  if (!isAtLineStart(source, i)) {
    cursor.blockState.inParagraph = true;
    return { action: "continue-line" };
  }
  const line = baselineClassifyBlockLine(cursor.blockState, source, i, contentEnd);
  cursor.quoteDepth = line.quoteDepth;
  if (line.kind === "blank" || line.kind === "indented-code") {
    return { action: "skip", nextIndex: nextLineStart, isCode: line.kind === "indented-code" };
  }
  if (line.kind === "fence") {
    const closeRes = baselineFindClosingFence(
      source,
      nextLineStart,
      line.quoteDepth,
      line.maxCloseIndent,
      line.listMinIndent,
      line.char,
      line.length,
    );
    return { action: "fence", line, contentStart: nextLineStart, closeRes };
  }
  cursor.maxFenceIndent = line.containerIndent + 3;
  return { action: "continue-line" };
}

function baselineScanMarkdownMath(source: string): readonly MathRange[] {
  if (!hasPotentialMath(source)) return EMPTY_RANGES;
  const ranges: MathRange[] = [];
  const cursor: BaselineCursor = {
    blockState: createBlockScanState(),
    lineContentEnd: 0,
    lineNextStart: 0,
    maxFenceIndent: 3,
    quoteDepth: 0,
  };
  let i = 0;

  while (i < source.length) {
    if (i >= cursor.lineNextStart) {
      const step = baselineStepLineBoundary(source, i, cursor);
      if (step.action === "skip") {
        i = step.nextIndex;
        continue;
      }
      if (step.action === "fence") {
        if (
          step.closeRes.closed &&
          isMathFenceInfo(step.line.info) &&
          stripQuotePrefixFromBody(
            source.slice(step.contentStart, step.closeRes.bodyEnd),
            step.line.quoteDepth,
          ).trim().length > 0
        ) {
          ranges.push({ start: i, end: step.closeRes.closeLineEnd });
        }
        i = step.closeRes.closed ? step.closeRes.closeLineEnd : step.closeRes.exitedAt;
        continue;
      }
    }
    if (i === cursor.lineContentEnd) {
      i = cursor.lineNextStart;
      continue;
    }
    const skipped = baselineSkipNonMathToken(source, i);
    if (skipped !== null) {
      i = skipped;
      continue;
    }
    const ch = source[i];
    if (ch === "\\") {
      if (source[i + 1] === "(") {
        const end = matchClosedParenMath(source, i);
        if (end !== -1) {
          ranges.push({ start: i, end });
          i = end;
          continue;
        }
      } else if (source[i + 1] === "[") {
        const end = baselineMatchClosedBracketMath(source, i, cursor.maxFenceIndent);
        if (end !== -1) {
          ranges.push({ start: i, end });
          i = end;
          continue;
        }
      }
      i = i + 1 < source.length && isAsciiPunctuation(source[i + 1]) ? i + 2 : i + 1;
      continue;
    }
    if (ch === "$") {
      if (source[i + 1] === "$") {
        let runEnd = i;
        while (runEnd < source.length && source[runEnd] === "$") runEnd++;
        if (runEnd - i === 2) {
          const end = baselineMatchClosedDollarDisplayMath(source, i, cursor.maxFenceIndent);
          if (end !== -1) {
            ranges.push({ start: i, end });
            i = end;
            continue;
          }
        }
        i = runEnd;
        continue;
      }
      const end = matchClosedInlineMath(source, i);
      if (end !== -1) {
        ranges.push({ start: i, end });
        i = end;
      } else {
        i++;
      }
      continue;
    }
    i++;
  }
  return ranges.length === 0 ? EMPTY_RANGES : ranges;
}

function baselineAdaptMarkdownMath(source: string): AdaptedMarkdownMath {
  if (!hasPotentialMath(source)) return { source, mathRanges: EMPTY_RANGES };
  const mathRanges: MathRange[] = [];
  const table: TableLineTracker = { inTable: false, isSeparatorLine: false, quoteDepth: 0 };
  const cursor: BaselineCursor = {
    blockState: createBlockScanState(),
    lineContentEnd: 0,
    lineNextStart: 0,
    maxFenceIndent: 3,
    quoteDepth: 0,
  };
  let out = "";
  let i = 0;

  while (i < source.length) {
    if (i >= cursor.lineNextStart) {
      if (isAtLineStart(source, i)) baselineAdvanceTableTracker(source, i, table);
      const step = baselineStepLineBoundary(source, i, cursor);
      if (step.action === "skip") {
        if (step.isCode) table.inTable = false;
        out += source.slice(i, step.nextIndex);
        i = step.nextIndex;
        continue;
      }
      if (step.action === "fence") {
        table.inTable = false;
        const { closeRes, contentStart, line } = step;
        if (!closeRes.closed) {
          out += source.slice(i, closeRes.exitedAt);
          i = closeRes.exitedAt;
          continue;
        }
        if (isMathFenceInfo(line.info)) {
          const rawBody = source.slice(contentStart, closeRes.bodyEnd);
          if (stripQuotePrefixFromBody(rawBody, line.quoteDepth).trim().length > 0) {
            if (
              line.quoteDepth === 0 &&
              (!line.inList || line.firstLinePrefix === line.continuationPrefix) &&
              hasNonBlankPrecedingLine(out)
            ) {
              out += "\n";
            }
            const formatted = formatFencedDisplayMath(rawBody, line);
            const start = out.length + line.firstLinePrefix.length;
            out += formatted;
            mathRanges.push({ start, end: out.length });
            const prevChar =
              closeRes.closeLineEnd > contentStart ? source[closeRes.closeLineEnd - 1] : "";
            if (prevChar === "\n" || prevChar === "\r") {
              out += "\n";
              if (
                line.quoteDepth === 0 &&
                baselineNeedsTrailingBlankLine(source, closeRes.closeLineEnd)
              ) {
                out += "\n";
              }
            }
            i = closeRes.closeLineEnd;
            continue;
          }
        }
        out += source.slice(i, closeRes.closeLineEnd);
        i = closeRes.closeLineEnd;
        continue;
      }
    }
    if (i === cursor.lineContentEnd) {
      out += source.slice(i, cursor.lineNextStart);
      i = cursor.lineNextStart;
      continue;
    }
    const skipped = baselineSkipNonMathToken(source, i);
    if (skipped !== null) {
      out += source.slice(i, skipped);
      i = skipped;
      continue;
    }
    const ch = source[i];
    if (ch === "\\") {
      if (source[i + 1] === "(") {
        const end = matchClosedParenMath(source, i);
        if (end !== -1) {
          let body = escapeInternalDollars(source.slice(i + 2, end - 2).trim());
          if (table.inTable) body = escapeTableMathPipes(body);
          out = appendWithCjkFlanking(source, i, end, `$${body}$`, out, mathRanges);
          i = end;
          continue;
        }
      } else if (source[i + 1] === "[") {
        const end = baselineMatchClosedBracketMath(source, i, cursor.maxFenceIndent);
        if (end !== -1) {
          let body = escapeInternalDollars(source.slice(i + 2, end - 2));
          if (table.inTable && !LINE_BREAK_RE.test(body)) body = escapeTableMathPipes(body);
          body = normalizeDisplayMathBody(body, cursor.quoteDepth);
          out = appendWithCjkFlanking(source, i, end, `$$${body}$$`, out, mathRanges);
          i = end;
          continue;
        }
      }
      if (i + 1 < source.length && isAsciiPunctuation(source[i + 1])) {
        out += source.slice(i, i + 2);
        i += 2;
      } else {
        out += "\\";
        i++;
      }
      continue;
    }
    if (ch === "$") {
      if (source[i + 1] === "$") {
        let runEnd = i;
        while (runEnd < source.length && source[runEnd] === "$") runEnd++;
        if (runEnd - i === 2) {
          const end = baselineMatchClosedDollarDisplayMath(source, i, cursor.maxFenceIndent);
          if (end !== -1) {
            let body = escapeInternalDollars(source.slice(i + 2, end - 2));
            if (table.inTable && !LINE_BREAK_RE.test(body)) body = escapeTableMathPipes(body);
            body = normalizeDisplayMathBody(body, cursor.quoteDepth);
            out = appendWithCjkFlanking(source, i, end, `$$${body}$$`, out, mathRanges);
            i = end;
            continue;
          }
        }
        out += "\\$".repeat(runEnd - i);
        i = runEnd;
        continue;
      }
      const end = matchClosedInlineMath(source, i);
      if (end !== -1) {
        let body = source.slice(i + 1, end - 1);
        if (table.inTable) body = escapeTableMathPipes(body);
        out = appendWithCjkFlanking(source, i, end, `$${body}$`, out, mathRanges);
        i = end;
        continue;
      }
      out += "\\$";
      i++;
      continue;
    }
    let next = i + 1;
    while (next < cursor.lineContentEnd) {
      const code = source.charCodeAt(next);
      if (code === 33 || code === 36 || code === 92 || code === 96 || code === 60) break;
      next++;
    }
    out += source.slice(i, next);
    i = next;
  }
  return { source: out, mathRanges };
}

function baselineFindBlockMathSpans(source: string): readonly MathBlockSpan[] {
  if (!hasPotentialMath(source)) return EMPTY_SPANS;
  const spans: MathBlockSpan[] = [];
  const cursor: BaselineCursor = {
    blockState: createBlockScanState(),
    lineContentEnd: 0,
    lineNextStart: 0,
    maxFenceIndent: 3,
    quoteDepth: 0,
  };
  let i = 0;

  while (i < source.length) {
    if (i >= cursor.lineNextStart) {
      const step = baselineStepLineBoundary(source, i, cursor);
      if (step.action === "skip") {
        i = step.nextIndex;
        continue;
      }
      if (step.action === "fence") {
        if (isMathFenceInfo(step.line.info)) {
          spans.push({
            start: i,
            end: step.closeRes.closed ? step.closeRes.closeLineEnd : Number.POSITIVE_INFINITY,
          });
        }
        if (!step.closeRes.closed && step.closeRes.exitedAt === source.length) break;
        i = step.closeRes.closed ? step.closeRes.closeLineEnd : step.closeRes.exitedAt;
        continue;
      }
    }
    if (i === cursor.lineContentEnd) {
      i = cursor.lineNextStart;
      continue;
    }
    const skipped = baselineSkipNonMathToken(source, i);
    if (skipped !== null) {
      i = skipped;
      continue;
    }
    const ch = source[i];
    if (ch === "\\") {
      if (source[i + 1] === "[") {
        const end = baselineMatchClosedBracketMath(source, i, cursor.maxFenceIndent);
        if (end !== -1) {
          if (LINE_BREAK_RE.test(source.slice(i + 2, end - 2))) {
            spans.push({ start: i, end });
          }
          i = end;
          continue;
        }
        if (source.indexOf("\\]", i + 2) === -1) {
          spans.push({ start: i, end: Number.POSITIVE_INFINITY });
          break;
        }
      }
      i = i + 1 < source.length && isAsciiPunctuation(source[i + 1]) ? i + 2 : i + 1;
      continue;
    }
    if (ch === "$" && source[i + 1] === "$") {
      let runEnd = i;
      while (runEnd < source.length && source[runEnd] === "$") runEnd++;
      if (runEnd - i !== 2) {
        i = runEnd;
        continue;
      }
      const end = baselineMatchClosedDollarDisplayMath(source, i, cursor.maxFenceIndent);
      if (end !== -1) {
        if (LINE_BREAK_RE.test(source.slice(i + 2, end - 2))) {
          spans.push({ start: i, end });
        }
        i = end;
        continue;
      }
      spans.push({ start: i, end: Number.POSITIVE_INFINITY });
      break;
    }
    i++;
  }
  return spans.length === 0 ? EMPTY_SPANS : spans;
}

// ============================================================================
// Benchmark Workloads
// ============================================================================

function buildAngleBracketHeavyDoc(lines: number): string {
  const parts: string[] = ["Evaluate $x < y$ with TypeScript generics and HTML:\n"];
  for (let i = 0; i < lines; i++) {
    parts.push(
      `Line ${i}: Map<string, Array<Record<K, V>>> where a < b && c < d and <span>val</span> + <https://example.com/${i}>\n`,
    );
  }
  return parts.join("");
}

function buildUnclosedDelimiterDoc(repeats: number): string {
  const backticks: string[] = [];
  for (let i = 1; i <= 120; i++) {
    backticks.push(`${"`".repeat(i)} token_${i}`);
  }
  const bracketLines: string[] = [];
  for (let i = 0; i < repeats; i++) {
    bracketLines.push(`unclosed display \\[ x_${i} + y_${i} and <!-- comment ${i} and ![alt_${i}`);
  }
  return `${backticks.join(" ")}\n\n${bracketLines.join("\n")}\n\`\`\`ts\nconst x = 1;\n\`\`\`\n\\]\n`;
}

function buildCurrencyProseDoc(lines: number): string {
  const parts: string[] = [];
  for (let i = 0; i < lines; i++) {
    parts.push(
      `Quarter ${i}: revenue grew from $12,400 to $18,950 ($49/mo per seat) while $HOME/cache stayed under $250.\n`,
    );
  }
  return parts.join("");
}

function buildMathAndCodeDoc(sections: number): string {
  const parts: string[] = [];
  for (let i = 0; i < sections; i++) {
    parts.push(`## Section ${i + 1}: Optimization Notes

Inline math $E_${i} = m c^2$ and paren \\(\\alpha_${i} + \\beta_${i}\\) alongside \`const x = $100;\` and generics Array<Promise<T>>.

\\[
\\sum_{k=1}^{n} k^2 = \\frac{n(n+1)(2n+1)}{6}
\\]

| Metric | Formula | Value |
| --- | --- | --- |
| Norm ${i} | $\\|x\\| = |a| + |b|$ | $120 |

\`\`\`math
f_${i}(x) = \\int_0^x t^2 \\, dt
\`\`\`

\`\`\`ts
export function compute_${i}<T>(items: Array<T>): number {
  return items.length < 10 ? items.length : 10;
}
\`\`\`

> Quoted display math:
> $$
> a_${i}^2 + b_${i}^2 = c_${i}^2
> $$

`);
  }
  return parts.join("");
}

// ============================================================================
// Runner & Equivalence Verification
// ============================================================================

function formatSpeedup(baseMs: number, optMs: number): string {
  if (optMs <= 0) return "∞x";
  return `${(baseMs / optMs).toFixed(2)}x`;
}

function measureMedian(fn: () => void, runs: number): number {
  const samples: number[] = [];
  for (let r = 0; r < runs; r++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)];
}

function runWorkload(label: string, source: string, runs: number): void {
  const baseAdapt = baselineAdaptMarkdownMath(source);
  const optAdapt = adaptMarkdownMath(source);
  assert.deepEqual(optAdapt, baseAdapt, `${label}: adaptMarkdownMath mismatch`);

  const baseScan = baselineScanMarkdownMath(source);
  const optScan = scanMarkdownMath(source);
  assert.deepEqual(optScan, baseScan, `${label}: scanMarkdownMath mismatch`);

  const baseBlocks = baselineFindBlockMathSpans(source);
  const optBlocks = findBlockMathSpans(source);
  assert.deepEqual(optBlocks, baseBlocks, `${label}: findBlockMathSpans mismatch`);

  const adaptBaseMs = measureMedian(() => baselineAdaptMarkdownMath(source), runs);
  const adaptOptMs = measureMedian(() => adaptMarkdownMath(source), runs);

  const scanBaseMs = measureMedian(() => baselineScanMarkdownMath(source), runs);
  const scanOptMs = measureMedian(() => scanMarkdownMath(source), runs);

  const blockBaseMs = measureMedian(() => baselineFindBlockMathSpans(source), runs);
  const blockOptMs = measureMedian(() => findBlockMathSpans(source), runs);

  console.log(`\n=== ${label} (${source.length.toLocaleString()} chars, median of ${runs}) ===`);
  console.log(
    `  adaptMarkdownMath : base ${adaptBaseMs.toFixed(2)} ms | opt ${adaptOptMs.toFixed(2)} ms | speedup ${formatSpeedup(adaptBaseMs, adaptOptMs)}`,
  );
  console.log(
    `  scanMarkdownMath  : base ${scanBaseMs.toFixed(2)} ms | opt ${scanOptMs.toFixed(2)} ms | speedup ${formatSpeedup(scanBaseMs, scanOptMs)}`,
  );
  console.log(
    `  findBlockMathSpans: base ${blockBaseMs.toFixed(2)} ms | opt ${blockOptMs.toFixed(2)} ms | speedup ${formatSpeedup(blockBaseMs, blockOptMs)}`,
  );
}

function runStreamingWorkload(label: string, source: string, chunkSize: number): void {
  const prefixes: string[] = [];
  for (let end = chunkSize; end < source.length; end += chunkSize) {
    prefixes.push(source.slice(0, end));
  }
  prefixes.push(source);

  // Equivalence check across every streaming frame
  for (let idx = 0; idx < prefixes.length; idx++) {
    const chunk = prefixes[idx];
    assert.deepEqual(
      adaptMarkdownMath(chunk),
      baselineAdaptMarkdownMath(chunk),
      `${label} frame ${idx}: adaptMarkdownMath mismatch`,
    );
    assert.deepEqual(
      scanMarkdownMath(chunk),
      baselineScanMarkdownMath(chunk),
      `${label} frame ${idx}: scanMarkdownMath mismatch`,
    );
    assert.deepEqual(
      findBlockMathSpans(chunk),
      baselineFindBlockMathSpans(chunk),
      `${label} frame ${idx}: findBlockMathSpans mismatch`,
    );
  }

  const baseStart = performance.now();
  for (const chunk of prefixes) {
    baselineAdaptMarkdownMath(chunk);
    baselineScanMarkdownMath(chunk);
    baselineFindBlockMathSpans(chunk);
  }
  const baseMs = performance.now() - baseStart;

  const optStart = performance.now();
  for (const chunk of prefixes) {
    adaptMarkdownMath(chunk);
    scanMarkdownMath(chunk);
    findBlockMathSpans(chunk);
  }
  const optMs = performance.now() - optStart;

  console.log(
    `\n=== ${label} (${source.length.toLocaleString()} chars, ${prefixes.length} streaming frames) ===`,
  );
  console.log(
    `  all 3 scanners    : base ${baseMs.toFixed(2)} ms | opt ${optMs.toFixed(2)} ms | speedup ${formatSpeedup(baseMs, optMs)}`,
  );
}

// Warm up JIT
{
  const warm = buildMathAndCodeDoc(4);
  baselineAdaptMarkdownMath(warm);
  adaptMarkdownMath(warm);
  baselineScanMarkdownMath(warm);
  scanMarkdownMath(warm);
  baselineFindBlockMathSpans(warm);
  findBlockMathSpans(warm);
}

runWorkload("< heavy (generics/HTML/comparisons)", buildAngleBracketHeavyDoc(600), 5);
runWorkload("Unclosed delimiters (` / \\[ / <!-- / ![)", buildUnclosedDelimiterDoc(400), 5);
runWorkload("Currency $ prose (no tables)", buildCurrencyProseDoc(1500), 5);
runStreamingWorkload("Real math+code streaming doc", buildMathAndCodeDoc(25), 128);
