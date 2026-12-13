import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  isAsciiAlnum,
  isAsciiPunctuation,
  isBlankRange,
  matchListMarkerAt,
  measureIndentAt,
  stripBlockquotesAt,
} from "../paseo/packages/app/src/components/markdown/block-scan.ts";
import {
  isUnclosedInlineMathCandidate,
  matchClosedBracketMath,
  matchClosedDollarDisplayMath,
  matchClosedInlineMath,
  matchClosedParenMath,
} from "../paseo/packages/app/src/components/markdown/math.ts";
import {
  createStreamingMarkdownStabilizer,
  PENDING_MARKDOWN_LINK,
} from "../paseo/packages/app/src/components/markdown/streaming-stabilize.ts";

// --- Exact pre-optimization baseline for the 4 optimized functions ---

interface LineSlice {
  start: number;
  end: number;
  contentEnd: number;
}

const KNOWN_HTML_TAGS = new Set([
  "a",
  "article",
  "b",
  "blockquote",
  "br",
  "code",
  "details",
  "div",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "i",
  "img",
  "li",
  "ol",
  "p",
  "pre",
  "section",
  "span",
  "strong",
  "summary",
  "table",
  "td",
  "th",
  "tr",
  "ul",
]);

function lastCrInRange(source: string, minOffset: number, maxExclusive: number): number {
  for (let i = maxExclusive - 1; i >= minOffset; i--) {
    if (source.charCodeAt(i) === 13) return i;
  }
  return -1;
}

function prevLineSlice(source: string, endOffset: number): LineSlice | null {
  if (endOffset <= 0) return null;
  let contentEnd = endOffset;
  if (source.charCodeAt(contentEnd - 1) === 10) {
    contentEnd--;
    if (contentEnd > 0 && source.charCodeAt(contentEnd - 1) === 13) contentEnd--;
  } else if (source.charCodeAt(contentEnd - 1) === 13) {
    contentEnd--;
  }
  const prevLf = source.lastIndexOf("\n", contentEnd - 1);
  const prevCr = lastCrInRange(source, prevLf + 1, contentEnd);
  const start = Math.max(prevLf, prevCr) + 1;
  return { start, end: endOffset, contentEnd };
}

function lineText(source: string, line: LineSlice): string {
  return source.slice(line.start, line.contentEnd);
}

function sourceEndsWithNewline(source: string): boolean {
  if (source.length === 0) return false;
  const last = source.charCodeAt(source.length - 1);
  return last === 10 || last === 13;
}

function stripBlockquotes(text: string) {
  return stripBlockquotesAt(text, 0, text.length);
}

function measureIndent(text: string, from: number) {
  return measureIndentAt(text, from, text.length);
}

function isBlankRest(text: string, from: number): boolean {
  return isBlankRange(text, from, text.length);
}

function matchListMarker(text: string, from: number, maxIndent = Number.POSITIVE_INFINITY) {
  return matchListMarkerAt(text, from, text.length, maxIndent);
}

function peelListMarkers(text: string, from: number) {
  let cursor = from;
  let peeledList = false;
  let lastListChar = "";
  let marker = matchListMarker(text, cursor);
  while (marker) {
    const firstNonSpace = measureIndent(text, cursor).offset;
    lastListChar = text[firstNonSpace] ?? "";
    peeledList = true;
    cursor = marker.markerEnd;
    marker = matchListMarker(text, cursor);
  }
  return { cursor, peeledList, lastListChar };
}

function baselineSplitTableCells(row: string): { cells: string[]; endsWithUnescapedPipe: boolean } {
  const trimmed = row.trim();
  const cells: string[] = [];
  let current = "";
  let escaped = false;
  let endsWithUnescapedPipe = false;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      current += ch;
      escaped = true;
      continue;
    }
    if (ch === "|") {
      cells.push(current);
      current = "";
      if (i === trimmed.length - 1) endsWithUnescapedPipe = true;
      continue;
    }
    current += ch;
  }
  cells.push(current);

  if (trimmed.startsWith("|") && cells.length > 0) cells.shift();
  if (endsWithUnescapedPipe && cells.length > 0) cells.pop();
  return { cells, endsWithUnescapedPipe };
}

function isTableSeparatorCell(cell: string): boolean {
  return /^[ \t]*:?-{1,}:?[ \t]*$/.test(cell);
}

function isPotentialTableSeparator(rest: string): boolean {
  return /^[ \t|:-]+$/.test(rest);
}

function baselineCollectTrailingTableLines(source: string, quoteDepth: number): LineSlice[] {
  const collected: LineSlice[] = [];
  let cursor = source.length;
  while (cursor > 0) {
    const line = prevLineSlice(source, cursor);
    if (!line) break;
    const text = lineText(source, line);
    const q = stripBlockquotes(text);
    if (q.quoteDepth !== quoteDepth) break;
    const { spaces, offset } = measureIndent(text, q.offset);
    if (spaces > 3 || text[offset] !== "|") break;
    collected.push(line);
    cursor = line.start;
  }
  collected.reverse();
  return collected;
}

function baselineStabilizeTrailingTable(source: string, endsWithNewline: boolean): string | null {
  const last = prevLineSlice(source, source.length);
  if (!last) return null;
  const lastText = lineText(source, last);
  const lastQuote = stripBlockquotes(lastText);
  if (isBlankRest(lastText, lastQuote.offset)) return null;

  const { spaces: lastSpaces, offset: lastOffset } = measureIndent(lastText, lastQuote.offset);
  if (lastSpaces > 3 || lastText[lastOffset] !== "|") return null;

  const tableLines = baselineCollectTrailingTableLines(source, lastQuote.quoteDepth);
  if (tableLines.length === 0) return null;
  if (tableLines.length === 1) return source.slice(0, tableLines[0].start);

  const restAt = (line: LineSlice) => {
    const text = lineText(source, line);
    return text.slice(stripBlockquotes(text).offset).trim();
  };
  const header = baselineSplitTableCells(restAt(tableLines[0]));
  const sepRest = restAt(tableLines[1]);
  if (!isPotentialTableSeparator(sepRest)) return null;

  const sepCells = header.cells.length === 0 ? null : baselineSplitTableCells(sepRest);
  const sepValid =
    sepCells !== null &&
    sepCells.cells.length >= header.cells.length &&
    sepCells.cells.every(isTableSeparatorCell);
  const sepEndsWithPipe = sepCells?.endsWithUnescapedPipe ?? false;

  if (tableLines.length === 2) {
    const complete =
      sepValid && (endsWithNewline || !header.endsWithUnescapedPipe || sepEndsWithPipe);
    return complete ? source : source.slice(0, tableLines[0].start);
  }
  if (!sepValid) return null;
  if (endsWithNewline) return source;

  const lastRowLine = tableLines[tableLines.length - 1];
  const lastRow = baselineSplitTableCells(restAt(lastRowLine));
  const lastRowComplete =
    header.endsWithUnescapedPipe &&
    lastRow.endsWithUnescapedPipe &&
    lastRow.cells.length >= header.cells.length;
  return lastRowComplete ? source : source.slice(0, lastRowLine.start);
}

function isParagraphLineForSetext(source: string, line: LineSlice, expectedQuoteDepth: number) {
  const text = lineText(source, line);
  const q = stripBlockquotes(text);
  if (q.quoteDepth !== expectedQuoteDepth) return false;
  const rest = text.slice(q.offset);
  if (isBlankRest(rest, 0)) return false;
  const { spaces, offset } = measureIndent(rest, 0);
  if (spaces > 3) return false;
  const trimmed = rest.slice(offset);
  if (/^#{1,6}(?:[ \t]|$)/.test(trimmed)) return false;
  if (/^(?:([-*_])(?:[ \t]*\1){2,})[ \t]*$/.test(trimmed)) return false;
  return true;
}

function isIncompleteBlockMarker(rest: string): boolean {
  const { spaces, offset } = measureIndent(rest, 0);
  const trimmed = rest.slice(offset);
  if (trimmed.length === 0) return false;
  if (/^[-*+][ \t]*$/.test(trimmed) || /^\d{1,4}(?:[.)][ \t]*)?$/.test(trimmed)) return true;
  if (spaces > 3) return false;
  return (
    /^#{1,6}[ \t]*$/.test(trimmed) ||
    /^(?:`{1,2}|~{1,2})$/.test(trimmed) ||
    /^(?:([-*_])(?:[ \t]*\1){1,2}|\*{3,}|_{3,})[ \t]*$/.test(trimmed)
  );
}

function isIncompleteTaskPrefix(peeledList: boolean, lastListChar: string, rest: string): boolean {
  if (!peeledList) return false;
  if (lastListChar !== "-" && lastListChar !== "*" && lastListChar !== "+") return false;
  return /^\[(?:[ xX](?:\][ \t]*)?)?$/.test(rest);
}

function stripTrailingIncompleteBlockPrefix(source: string): string {
  const last = prevLineSlice(source, source.length);
  if (!last) return source;
  const endsWithNewline = sourceEndsWithNewline(source);
  const lastText = lineText(source, last);
  const lastQ = stripBlockquotes(lastText);
  const prev = prevLineSlice(source, last.start);
  const prevQuoteDepth = prev ? stripBlockquotes(lineText(source, prev)).quoteDepth : 0;

  if (lastQ.quoteDepth > prevQuoteDepth && isBlankRest(lastText, lastQ.offset)) {
    return source.slice(0, last.start);
  }
  if (endsWithNewline) return source;

  const afterQuotes = lastText.slice(lastQ.offset);
  const { spaces: afterQuoteSpaces, offset: trimmedOffset } = measureIndent(afterQuotes, 0);
  const trimmed = afterQuotes.slice(trimmedOffset);

  const isSetextCandidate =
    prev !== null &&
    afterQuoteSpaces <= 3 &&
    /^(?:-+|=+)[ \t]*$/.test(trimmed) &&
    isParagraphLineForSetext(source, prev, lastQ.quoteDepth);
  if (isSetextCandidate || (afterQuoteSpaces <= 3 && /^\[[^\]\n]+\]:[^\n]*$/.test(trimmed))) {
    return source.slice(0, last.start);
  }

  const { cursor, peeledList, lastListChar } = peelListMarkers(lastText, lastQ.offset);
  const rest = lastText.slice(cursor);
  if (
    (peeledList && isBlankRest(rest, 0)) ||
    isIncompleteTaskPrefix(peeledList, lastListChar, rest) ||
    isIncompleteBlockMarker(rest)
  ) {
    return source.slice(0, last.start);
  }
  return source;
}

function baselineFindActiveInlineBlockStart(source: string): {
  blockStart: number;
  lineContentStarts: Map<number, number>;
} {
  const lineContentStarts = new Map<number, number>();
  const last = prevLineSlice(source, source.length);
  if (!last) return { blockStart: 0, lineContentStarts };

  const lastQ = stripBlockquotes(lineText(source, last));
  let blockStart = source.length;
  let cursor = source.length;
  let isLast = true;

  while (cursor > 0) {
    const line = prevLineSlice(source, cursor);
    if (!line) break;

    const text = lineText(source, line);
    const q = stripBlockquotes(text);
    if (q.quoteDepth !== lastQ.quoteDepth || isBlankRest(text, q.offset)) break;

    const rest = text.slice(q.offset);
    const { spaces, offset } = measureIndent(rest, 0);
    const trimmed = rest.slice(offset);

    if (spaces <= 3 && /^#{1,6}[ \t]+/.test(trimmed)) {
      if (isLast) {
        const headingMatch = /^#{1,6}[ \t]+/.exec(trimmed)!;
        const contentOffset = line.start + q.offset + offset + headingMatch[0].length;
        lineContentStarts.set(line.start, contentOffset);
        return { blockStart: contentOffset, lineContentStarts };
      }
      break;
    }
    if (spaces <= 3 && /^(?:([-*_])(?:[ \t]*\1){2,})[ \t]*$/.test(trimmed)) break;
    if (spaces <= 3 && trimmed.startsWith("|")) break;

    const { cursor: afterList, peeledList } = peelListMarkers(text, q.offset);
    if (peeledList) {
      let contentCursor = afterList;
      const taskMatch = /^\[[ xX]\][ \t]+/.exec(text.slice(contentCursor));
      if (taskMatch) contentCursor += taskMatch[0].length;
      const contentOffset = line.start + contentCursor;
      lineContentStarts.set(line.start, contentOffset);
      return { blockStart: contentOffset, lineContentStarts };
    }

    const contentOffset = line.start + q.offset;
    lineContentStarts.set(line.start, contentOffset);
    blockStart = contentOffset;
    cursor = line.start;
    isLast = false;
  }

  return { blockStart, lineContentStarts };
}

function isWhitespaceChar(ch: string | undefined): boolean {
  return ch === undefined || ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function isUnicodePunctuation(ch: string | undefined): boolean {
  if (!ch) return false;
  if (isAsciiPunctuation(ch)) return true;
  return /[\p{P}\p{S}]/u.test(ch);
}

function isAsciiWordChar(ch: string | undefined): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    code === 0x5f
  );
}

function findMatchingBacktickRun(source: string, from: number, length: number): number {
  let i = from;
  while (i < source.length) {
    if (source[i] === "`") {
      let end = i;
      while (end < source.length && source[end] === "`") end++;
      if (end - i === length) return i;
      i = end;
    } else {
      i++;
    }
  }
  return -1;
}

function findMatchingBracket(source: string, openPos: number): number {
  let depth = 1;
  for (let i = openPos + 1; i < source.length; i++) {
    const ch = source[i];
    if (ch === "\\" && i + 1 < source.length) {
      i++;
      continue;
    }
    if (ch === "`") {
      let runEnd = i;
      while (runEnd < source.length && source[runEnd] === "`") runEnd++;
      const runLen = runEnd - i;
      const closeCode = findMatchingBacktickRun(source, runEnd, runLen);
      if (closeCode === -1) return -1;
      i = closeCode + runLen - 1;
      continue;
    }
    if (ch === "[") depth++;
    else if (ch === "]") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findMatchingDestinationParen(source: string, openPos: number): number {
  let depth = 0;
  let quote = "";
  for (let i = openPos; i < source.length; i++) {
    const ch = source[i];
    if (ch === "\\" && i + 1 < source.length) {
      i++;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === "<") quote = ">";
    else if ((ch === '"' || ch === "'") && i > openPos && isWhitespaceChar(source[i - 1])) {
      quote = ch;
    } else if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function baselineIsKnownHtmlTagPrefix(fragment: string): boolean {
  if (fragment.includes("\n") || fragment.includes(">")) return false;
  if (fragment === "</") return true;
  const match = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)(?:$|[\s/])/.exec(fragment);
  if (!match) return false;
  const closing = match[1] === "/";
  const name = match[2].toLowerCase();
  if (KNOWN_HTML_TAGS.has(name)) return true;
  if (fragment.length === 1 + match[1].length + name.length) {
    if (closing || name.length >= 2) {
      for (const tag of KNOWN_HTML_TAGS) {
        if (tag.startsWith(name)) return true;
      }
    }
  }
  return false;
}

type InlineStackEntry =
  | { kind: "emph"; char: "*" | "_" | "~"; count: number; pos: number; contentStart: number }
  | {
      kind: "link";
      image: boolean;
      pos: number;
      labelStart: number;
      labelEnd?: number;
      hasTailAfterBracket?: boolean;
    };

interface InlineScanState {
  stack: InlineStackEntry[];
  openCode: { pos: number; length: number; contentStart: number } | null;
  openHtmlPos: number | null;
  openInlineMathPos: number | null;
  trailingBackslash: boolean;
}

function baselineScanHtmlToken(source: string, i: number, state: InlineScanState): number | null {
  if (source.startsWith("<!--", i)) {
    const closeComment = source.indexOf("-->", i + 4);
    if (closeComment !== -1) return closeComment + 3;
    state.openHtmlPos = i;
    return null;
  }
  const tail = source.slice(i);
  if (tail === "<!" || tail === "<!-") {
    state.openHtmlPos = i;
    return null;
  }
  const completeTag =
    /^<(?:[a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*|\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^<>]*)?\/?)>/.exec(
      tail,
    );
  if (completeTag) return i + completeTag[0].length;
  if (baselineIsKnownHtmlTagPrefix(tail)) {
    state.openHtmlPos = i;
    return null;
  }
  return i + 1;
}

function findMatchingEmphIndex(stack: readonly InlineStackEntry[], ch: "*" | "_" | "~"): number {
  for (let s = stack.length - 1; s >= 0; s--) {
    const entry = stack[s];
    if (entry.kind === "link") break;
    if (entry.char === ch) return s;
  }
  return -1;
}

function closeMatchingEmph(stack: InlineStackEntry[], ch: "*" | "_" | "~", runLen: number): number {
  let remaining = runLen;
  while (remaining > 0) {
    const matchIdx = findMatchingEmphIndex(stack, ch);
    if (matchIdx === -1) break;
    const opener = stack[matchIdx];
    if (opener.kind !== "emph") break;
    if (ch === "~" && remaining < 2) break;
    const used = ch === "~" ? 2 : Math.min(remaining, opener.count);
    opener.count -= used;
    remaining -= used;
    if (opener.count === 0) stack.splice(matchIdx);
  }
  return remaining;
}

function closeEmphasisBeforeTrailingWhitespace(output: string, closer: string): string {
  let split = output.length;
  while (split > 0) {
    const ch = output[split - 1];
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      split--;
      continue;
    }
    if (ch === ">") {
      const lineStart = output.lastIndexOf("\n", split - 1) + 1;
      if (/^[ \t>]*$/.test(output.slice(lineStart, split))) {
        split = lineStart;
        continue;
      }
    }
    break;
  }
  return output.slice(0, split) + closer + output.slice(split);
}

function baselineStabilizeInlineBlock(
  source: string,
  blockStart: number,
  lineContentStarts: ReadonlyMap<number, number>,
): string {
  if (blockStart >= source.length) return source;
  const state: InlineScanState = {
    stack: [],
    openCode: null,
    openHtmlPos: null,
    openInlineMathPos: null,
    trailingBackslash: false,
  };

  let i: number | null = blockStart;
  while (i !== null && i < source.length) {
    const ch = source[i];
    if (ch === "\n") {
      i = lineContentStarts.get(i + 1) ?? i + 1;
    } else if (ch === "\\") {
      if (source[i + 1] === "(") {
        const closed = matchClosedParenMath(source, i);
        if (closed !== -1) {
          i = closed;
          continue;
        }
        if (source.indexOf("\n", i + 2) === -1 && source.indexOf("\r", i + 2) === -1) {
          if (i + 2 === source.length) state.openInlineMathPos = i;
          i = null;
          continue;
        }
      }
      if (source[i + 1] === "[") {
        const closed = matchClosedBracketMath(source, i);
        if (closed !== -1) {
          i = closed;
          continue;
        }
      }
      if (i + 1 === source.length) {
        state.trailingBackslash = true;
        i = null;
        continue;
      }
      i += isAsciiPunctuation(source[i + 1]) ? 2 : 1;
    } else if (ch === "$") {
      if (source[i + 1] === "$") {
        const closed = matchClosedDollarDisplayMath(source, i);
        if (closed !== -1) {
          i = closed;
          continue;
        }
        let runEnd = i;
        while (runEnd < source.length && source[runEnd] === "$") runEnd++;
        i = runEnd;
        continue;
      }
      const closed = matchClosedInlineMath(source, i);
      if (closed !== -1) {
        i = closed;
        continue;
      }
      if (source.indexOf("\n", i + 1) === -1 && source.indexOf("\r", i + 1) === -1) {
        const charBefore = i > 0 ? source[i - 1] : undefined;
        const validOpenerFlank =
          charBefore !== "\\" && charBefore !== "$" && !isAsciiAlnum(charBefore);
        if (i + 1 === source.length && validOpenerFlank) {
          state.openInlineMathPos = i;
          i = null;
          continue;
        }
        if (isUnclosedInlineMathCandidate(source, i)) {
          i = null;
          continue;
        }
      }
      i++;
    } else if (ch === "`") {
      let runEnd = i;
      while (runEnd < source.length && source[runEnd] === "`") runEnd++;
      const runLen = runEnd - i;
      const closePos = findMatchingBacktickRun(source, runEnd, runLen);
      if (closePos !== -1) {
        i = closePos + runLen;
      } else {
        state.openCode = { pos: i, length: runLen, contentStart: runEnd };
        i = null;
      }
    } else if (ch === "<") {
      i = baselineScanHtmlToken(source, i, state);
    } else if (ch === "[" || (ch === "!" && source[i + 1] === "[")) {
      const image = ch === "!";
      const bracketPos = image ? i + 1 : i;
      const labelStart = bracketPos + 1;
      if (!image && isAsciiWordChar(i > blockStart ? source[i - 1] : undefined)) {
        i++;
        continue;
      }
      const closeBracket = findMatchingBracket(source, bracketPos);
      if (closeBracket === -1) {
        state.stack.push({ kind: "link", image, pos: i, labelStart });
        i = image ? null : labelStart;
      } else if (closeBracket + 1 === source.length) {
        if (image || closeBracket > labelStart) {
          state.stack.push({ kind: "link", image, pos: i, labelStart, labelEnd: closeBracket });
        }
        i = null;
      } else {
        const next = source[closeBracket + 1];
        if (next === "(" || next === "[") {
          const closeTail =
            next === "("
              ? findMatchingDestinationParen(source, closeBracket + 1)
              : findMatchingBracket(source, closeBracket + 1);
          if (closeTail !== -1) {
            i = closeTail + 1;
          } else {
            state.stack.push({
              kind: "link",
              image,
              pos: i,
              labelStart,
              labelEnd: closeBracket,
              hasTailAfterBracket: true,
            });
            i = null;
          }
        } else {
          i = labelStart;
        }
      }
    } else if (ch === "*" || ch === "_" || ch === "~") {
      let runEnd = i;
      while (runEnd < source.length && source[runEnd] === ch) runEnd++;
      const runLen = runEnd - i;
      const charBefore = i > blockStart ? source[i - 1] : undefined;
      const charAfter = runEnd < source.length ? source[runEnd] : undefined;
      const beforeSpace = isWhitespaceChar(charBefore);
      const afterSpace = isWhitespaceChar(charAfter);
      const beforePunct = !beforeSpace && isUnicodePunctuation(charBefore);
      const afterPunct = !afterSpace && isUnicodePunctuation(charAfter);
      const leftFlanking = !afterSpace && (!afterPunct || beforeSpace || beforePunct);
      const rightFlanking = !beforeSpace && (!beforePunct || afterSpace || afterPunct);
      const canOpen =
        ch === "*"
          ? leftFlanking &&
            !(runLen === 1 && isAsciiWordChar(charBefore) && isAsciiWordChar(charAfter))
          : ch === "_"
            ? leftFlanking && (!rightFlanking || beforePunct)
            : runLen === 2 && !afterSpace;
      const canClose =
        ch === "*"
          ? rightFlanking
          : ch === "_"
            ? rightFlanking && (!leftFlanking || afterPunct)
            : runLen === 2 && !beforeSpace;
      const validOpener = (n: number) => (ch === "~" ? n === 2 : n >= 1 && n <= 3);

      if (runEnd === source.length) {
        const matchIdx = findMatchingEmphIndex(state.stack, ch);
        if (matchIdx !== -1 && !beforeSpace) {
          const opener = state.stack[matchIdx];
          if (opener.kind === "emph") {
            if (runLen < opener.count && (ch !== "_" || !isAsciiWordChar(charBefore))) {
              i = null;
              continue;
            }
            if (runLen >= opener.count && canClose) {
              const remaining = closeMatchingEmph(state.stack, ch, runLen);
              if (validOpener(remaining) && (ch !== "_" || beforeSpace || beforePunct)) {
                state.stack.push({
                  kind: "emph",
                  char: ch,
                  count: remaining,
                  pos: runEnd - remaining,
                  contentStart: runEnd,
                });
              }
              i = null;
              continue;
            }
          }
        }
        if (validOpener(runLen) && (beforeSpace || beforePunct)) {
          state.stack.push({ kind: "emph", char: ch, count: runLen, pos: i, contentStart: runEnd });
        }
        i = null;
      } else {
        const remaining = canClose ? closeMatchingEmph(state.stack, ch, runLen) : runLen;
        if (canOpen && validOpener(remaining)) {
          state.stack.push({
            kind: "emph",
            char: ch,
            count: remaining,
            pos: i + (runLen - remaining),
            contentStart: runEnd,
          });
        }
        i = runEnd;
      }
    } else {
      i++;
    }
  }

  const hasOpenState =
    state.openCode !== null ||
    state.openHtmlPos !== null ||
    state.openInlineMathPos !== null ||
    state.stack.length > 0 ||
    state.trailingBackslash;
  if (!hasOpenState) return source;

  let output = source;
  if (state.openCode) {
    let codeContent = output.slice(state.openCode.contentStart);
    const partialClose = /`+$/.exec(codeContent);
    if (partialClose && partialClose[0].length < state.openCode.length) {
      codeContent = codeContent.slice(0, -partialClose[0].length);
    }
    output =
      codeContent.trim().length === 0
        ? output.slice(0, state.openCode.pos)
        : output.slice(0, state.openCode.contentStart) +
          codeContent +
          "`".repeat(state.openCode.length);
  } else if (state.openHtmlPos !== null) {
    output = output.slice(0, state.openHtmlPos);
  } else if (state.openInlineMathPos !== null) {
    output = output.slice(0, state.openInlineMathPos);
  } else if (state.trailingBackslash) {
    output = output.slice(0, -1);
  }

  let hasSyntheticCloser = state.openCode !== null && output.length > source.length;
  for (let s = state.stack.length - 1; s >= 0; s--) {
    const entry = state.stack[s];
    if (entry.kind === "link") {
      if (entry.image) {
        output = output.slice(0, entry.pos);
        hasSyntheticCloser = false;
      } else if (entry.labelEnd !== undefined) {
        if (output.slice(entry.labelStart, entry.labelEnd).trim().length === 0) {
          output = entry.hasTailAfterBracket ? output.slice(0, entry.pos) : output;
          hasSyntheticCloser = false;
        } else {
          output = `${output.slice(0, entry.labelEnd)}](${PENDING_MARKDOWN_LINK})`;
          hasSyntheticCloser = true;
        }
      } else if (output.slice(entry.labelStart).trim().length === 0) {
        output = output.slice(0, entry.pos);
        hasSyntheticCloser = false;
      } else {
        output = `${output}](${PENDING_MARKDOWN_LINK})`;
        hasSyntheticCloser = true;
      }
      continue;
    }
    if (
      output.length <= entry.contentStart ||
      output.slice(entry.contentStart).trim().length === 0
    ) {
      output = output.slice(0, entry.pos);
      hasSyntheticCloser = false;
      continue;
    }
    if (!hasSyntheticCloser) {
      let partialCloseLen = 0;
      while (
        partialCloseLen < entry.count &&
        output.length - 1 - partialCloseLen >= entry.contentStart &&
        output[output.length - 1 - partialCloseLen] === entry.char
      ) {
        partialCloseLen++;
      }
      if (
        partialCloseLen > 0 &&
        partialCloseLen < entry.count &&
        !isWhitespaceChar(output[output.length - 1 - partialCloseLen]) &&
        output[output.length - 1 - partialCloseLen] !== "\\"
      ) {
        output = output.slice(0, -partialCloseLen);
      }
      if (output.slice(entry.contentStart).trim().length === 0) {
        output = output.slice(0, entry.pos);
        continue;
      }
    }
    output = closeEmphasisBeforeTrailingWhitespace(output, entry.char.repeat(entry.count));
    hasSyntheticCloser = true;
  }
  return output;
}

/** Pre-optimization stabilizer for non-fence/non-admonition streaming workloads. */
function baselineStabilize(source: string): string {
  if (source.length === 0) return source;
  const endsWithNewline = sourceEndsWithNewline(source);

  const tableStabilized = baselineStabilizeTrailingTable(source, endsWithNewline);
  if (tableStabilized !== null) return tableStabilized;

  const blockStabilized = stripTrailingIncompleteBlockPrefix(source);
  if (blockStabilized !== source) return blockStabilized;

  const { blockStart, lineContentStarts } = baselineFindActiveInlineBlockStart(source);
  const inlineStabilized = baselineStabilizeInlineBlock(source, blockStart, lineContentStarts);
  if (inlineStabilized === source) return source;
  return stripTrailingIncompleteBlockPrefix(inlineStabilized);
}

// --- Benchmark scenarios ---

function buildTsGenericsProse(repeats: number): string {
  const parts: string[] = [];
  for (let i = 0; i < repeats; i++) {
    parts.push(
      `Step ${i}: map Promise<Map<Key<T${i}>, Array<Result<Value<U${i}>, Error>>>> when a < b and count < ${i + 10}, yielding ReadonlyArray<Partial<Record<string, Node<T>>>>.`,
    );
  }
  return parts.join("\n");
}

function buildGfmTable(rows: number): string {
  const lines = ["| Row | Key | Metric | Details |", "| --- | :--- | ---: | :---: |"];
  for (let i = 0; i < rows; i++) {
    lines.push(`| ${i + 1} | key-${i} | ${(i * 31) % 1000} | value \\| item ${i} |`);
  }
  return `${lines.join("\n")}\n`;
}

function buildMultiLineParagraph(lineCount: number): string {
  const lines: string[] = [];
  for (let i = 0; i < lineCount; i++) {
    lines.push(
      `Line ${i + 1} explains how the streaming markdown stabilizer keeps **formatting** and \`token_${i}\` steady without flashing.`,
    );
  }
  return lines.join("\n");
}

function buildFrames(source: string, step: number): string[] {
  const frames: string[] = [];
  for (let end = step; end < source.length; end += step) {
    frames.push(source.slice(0, end));
  }
  frames.push(source);
  return frames;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

interface Scenario {
  name: string;
  source: string;
  step: number;
  iterations: number;
  samples: number;
}

const scenarios: Scenario[] = [
  {
    name: "<T>-heavy TypeScript prose (60 generics sentences, step=32)",
    source: buildTsGenericsProse(60),
    step: 32,
    iterations: 2,
    samples: 7,
  },
  {
    name: "150-row streaming GFM table (step=16)",
    source: `Summary:\n\n${buildGfmTable(150)}`,
    step: 16,
    iterations: 2,
    samples: 7,
  },
  {
    name: "60-line plain paragraph (quoteDepth=0, step=24)",
    source: buildMultiLineParagraph(60),
    step: 24,
    iterations: 3,
    samples: 7,
  },
  {
    name: "Mixed TS generics + 80-row table + paragraphs (step=24)",
    source: [
      "# Streaming Analysis",
      "",
      buildTsGenericsProse(25),
      "",
      buildGfmTable(80),
      buildMultiLineParagraph(30),
    ].join("\n"),
    step: 24,
    iterations: 2,
    samples: 7,
  },
];

console.log("App markdown streaming-stabilize benchmark (baseline vs optimized)\n");

for (const scenario of scenarios) {
  const frames = buildFrames(scenario.source, scenario.step);

  const runBaseline = (): string[] => {
    const out = Array.from<string>({ length: frames.length });
    for (let i = 0; i < frames.length; i++) {
      out[i] = baselineStabilize(frames[i]!);
    }
    return out;
  };

  const runOptimized = (): string[] => {
    const stabilizer = createStreamingMarkdownStabilizer();
    const out = Array.from<string>({ length: frames.length });
    for (let i = 0; i < frames.length; i++) {
      out[i] = stabilizer.stabilize(frames[i]!);
    }
    return out;
  };

  const baselineOut = runBaseline();
  const optimizedOut = runOptimized();
  assert.deepEqual(
    optimizedOut,
    baselineOut,
    `Frame equivalence mismatch in scenario: ${scenario.name}`,
  );

  // Warmup
  runBaseline();
  runOptimized();

  const timeRun = (fn: () => string[]): number => {
    const start = performance.now();
    let checksum = 0;
    for (let iter = 0; iter < scenario.iterations; iter++) {
      const res = fn();
      checksum += res[res.length - 1]!.length;
    }
    const elapsed = performance.now() - start;
    assert.equal(checksum, baselineOut[baselineOut.length - 1]!.length * scenario.iterations);
    return elapsed / scenario.iterations;
  };

  const baselineSamples: number[] = [];
  const optimizedSamples: number[] = [];
  for (let s = 0; s < scenario.samples; s++) {
    if (s % 2 === 0) {
      baselineSamples.push(timeRun(runBaseline));
      optimizedSamples.push(timeRun(runOptimized));
    } else {
      optimizedSamples.push(timeRun(runOptimized));
      baselineSamples.push(timeRun(runBaseline));
    }
  }

  const baselineMs = median(baselineSamples);
  const optimizedMs = median(optimizedSamples);
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);

  console.log(
    `${scenario.name} (${frames.length} frames, ${scenario.source.length} chars): baseline=${baselineMs.toFixed(2)}ms optimized=${optimizedMs.toFixed(2)}ms speedup=${speedup.toFixed(2)}x`,
  );
}
