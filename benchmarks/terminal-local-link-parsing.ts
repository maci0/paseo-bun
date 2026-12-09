import assert from "node:assert/strict";
import {
  detectTerminalLocalLinks,
  type TerminalLinkPartialRange,
  type TerminalLinkSuffix,
  type TerminalParsedLink,
} from "../paseo/packages/app/src/terminal/local-links/terminal-local-link-parsing";

// Verbatim baseline implementation prior to optimization.
function createBaselineDetector(): (line: string) => TerminalParsedLink[] {
  function generateLinkSuffixRegex(eolOnly: boolean): RegExp {
    let rowIndex = 0;
    let colIndex = 0;
    let rowEndIndex = 0;
    let colEndIndex = 0;
    const row = () => `(?<row${rowIndex++}>\\d+)`;
    const col = () => `(?<col${colIndex++}>\\d+)`;
    const rowEnd = () => `(?<rowEnd${rowEndIndex++}>\\d+)`;
    const colEnd = () => `(?<colEnd${colEndIndex++}>\\d+)`;
    const eolSuffix = eolOnly ? "$" : "";

    const clauses = [
      `(?::|#| |['"],|, )${row()}([:.]${col()}(?:-(?:${rowEnd()}\\.)?${colEnd()})?)?${eolSuffix}`,
      `['"]?(?:,? |: ?| on )lines? ${row()}(?:-${rowEnd()})?(?:,? (?:col(?:umn)?|characters?) ${col()}(?:-${colEnd()})?)?${eolSuffix}`,
      `:? ?[\\[\\(]${row()}(?:(?:, ?|:)${col()})?[\\]\\)]${eolSuffix}`,
    ];

    return new RegExp(`(${clauses.join("|").replace(/ /g, "[\u00A0 ]")})`, eolOnly ? undefined : "g");
  }

  const linkSuffixRegex = generateLinkSuffixRegex(false);
  const linkWithSuffixPathCharacters = /(?<path>(?:file:\/\/\/)?[^\s|<>[({][^\s|<>]*)$/;

  const PathPrefix = "(?:\\.\\.?|\\~|file:\\/\\/)";
  const PathSeparatorClause = "\\/";
  const ExcludedPathCharactersClause = "[^\\0<>\\?\\s!`&*()'\":;\\\\]";
  const ExcludedStartPathCharactersClause = "[^\\0<>\\?\\s!`&*()\\[\\]'\":;\\\\]";
  const WinOtherPathPrefix = "\\.\\.?|\\~";
  const WinPathSeparatorClause = "(?:\\\\|\\/)";
  const WinExcludedPathCharactersClause = "[^\\0<>\\?\\|\\/\\s!`&*()'\":;]";
  const WinExcludedStartPathCharactersClause = "[^\\0<>\\?\\|\\/\\s!`&*()\\[\\]'\":;]";

  const unixLocalLinkClause = `(?:(?:${PathPrefix}|(?:${ExcludedStartPathCharactersClause}${ExcludedPathCharactersClause}*))?(?:${PathSeparatorClause}(?:${ExcludedPathCharactersClause})+)+)`;
  const winDrivePrefix = "(?:\\\\\\\\\\?\\\\|file:\\/\\/\\/)?[a-zA-Z]:";
  const winLocalLinkClause = `(?:(?:(?:${winDrivePrefix}|${WinOtherPathPrefix})|(?:${WinExcludedStartPathCharactersClause}${WinExcludedPathCharactersClause}*))?(?:${WinPathSeparatorClause}(?:${WinExcludedPathCharactersClause})+)+)`;

  const unixLocalLinkRegex = new RegExp(unixLocalLinkClause, "g");
  const winLocalLinkRegex = new RegExp(winLocalLinkClause, "g");

  function parseIntOptional(value: string | undefined): number | undefined {
    return value === undefined ? undefined : parseInt(value, 10);
  }

  function toLinkSuffix(match: RegExpExecArray | null): TerminalLinkSuffix | null {
    const groups = match?.groups;
    if (!groups || match.length < 1) {
      return null;
    }
    return {
      row: parseIntOptional(groups.row0 || groups.row1 || groups.row2),
      col: parseIntOptional(groups.col0 || groups.col1 || groups.col2),
      rowEnd: parseIntOptional(groups.rowEnd0 || groups.rowEnd1 || groups.rowEnd2),
      colEnd: parseIntOptional(groups.colEnd0 || groups.colEnd1 || groups.colEnd2),
      suffix: { index: match.index, text: match[0] },
    };
  }

  function detectLinkSuffixes(line: string): TerminalLinkSuffix[] {
    const results: TerminalLinkSuffix[] = [];
    linkSuffixRegex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = linkSuffixRegex.exec(line)) !== null) {
      const suffix = toLinkSuffix(match);
      if (!suffix) {
        break;
      }
      results.push(suffix);
    }
    return results;
  }

  function getTrimPrefixAmount(prefixText: string, suffix: TerminalLinkSuffix): number {
    const suffixQuote = suffix.suffix.text[0];
    if (
      prefixText.length > 1 &&
      suffixQuote?.match(/['"]/) &&
      prefixText[prefixText.length - 1] === suffixQuote
    ) {
      return prefixText.length - 1;
    }
    return 0;
  }

  function trimPathPrefix(input: {
    path: string;
    startIndex: number;
    suffix: TerminalLinkSuffix;
  }): { path: string; startIndex: number; prefix?: TerminalLinkPartialRange } | null {
    const prefixMatch = input.path.match(/^(?<prefix>['"]+)/);
    if (!prefixMatch?.groups?.prefix) {
      return { path: input.path, startIndex: input.startIndex };
    }
    const prefix: TerminalLinkPartialRange = {
      index: input.startIndex,
      text: prefixMatch.groups.prefix,
    };
    const path = input.path.substring(prefix.text.length);
    if (path.trim().length === 0) {
      return null;
    }
    const trimPrefixAmount = getTrimPrefixAmount(prefix.text, input.suffix);
    if (trimPrefixAmount === 0) {
      return { path, startIndex: input.startIndex, prefix };
    }
    prefix.index += trimPrefixAmount;
    prefix.text = prefix.text[prefix.text.length - 1] ?? prefix.text;
    return { path, startIndex: input.startIndex + trimPrefixAmount, prefix };
  }

  function detectLinksForSuffix(line: string, suffix: TerminalLinkSuffix): TerminalParsedLink[] {
    const beforeSuffix = line.substring(0, suffix.suffix.index);
    const possiblePathMatch = beforeSuffix.match(linkWithSuffixPathCharacters);
    if (!possiblePathMatch?.groups?.path || possiblePathMatch.index === undefined) {
      return [];
    }
    const pathWithPrefix = trimPathPrefix({
      path: possiblePathMatch.groups.path,
      startIndex: possiblePathMatch.index,
      suffix,
    });
    if (!pathWithPrefix) {
      return [];
    }
    const pathIndex = pathWithPrefix.startIndex + (pathWithPrefix.prefix?.text.length ?? 0);
    const links: TerminalParsedLink[] = [
      {
        path: { index: pathIndex, text: pathWithPrefix.path },
        prefix: pathWithPrefix.prefix,
        suffix,
      },
    ];
    for (const match of pathWithPrefix.path.matchAll(/(?<bracket>[[(])/g)) {
      const bracket = match.groups?.bracket;
      if (!bracket) {
        continue;
      }
      const nextCharacter = pathWithPrefix.path[match.index + bracket.length];
      if (nextCharacter === "]" || nextCharacter === ")") {
        continue;
      }
      links.push({
        path: {
          index: pathIndex + match.index + 1,
          text: pathWithPrefix.path.substring(match.index + bracket.length),
        },
        prefix: pathWithPrefix.prefix,
        suffix,
      });
    }
    return links;
  }

  function detectLinksViaSuffix(line: string): TerminalParsedLink[] {
    const results: TerminalParsedLink[] = [];
    const suffixes = detectLinkSuffixes(line);
    for (const suffix of suffixes) {
      results.push(...detectLinksForSuffix(line, suffix));
    }
    return results;
  }

  function detectPathsNoSuffix(line: string, regex: RegExp): TerminalParsedLink[] {
    const results: TerminalParsedLink[] = [];
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(line)) !== null) {
      let text = match[0];
      let index = match.index;
      if (!text) {
        break;
      }
      if (
        ((line.startsWith("--- a/") || line.startsWith("+++ b/")) && index === 4) ||
        (line.startsWith("diff --git") && (text.startsWith("a/") || text.startsWith("b/")))
      ) {
        text = text.substring(2);
        index += 2;
      }
      results.push({ path: { index, text }, prefix: undefined, suffix: undefined });
    }
    return results;
  }

  function insertNonConflicting(list: TerminalParsedLink[], newItems: TerminalParsedLink[]): void {
    for (const item of newItems) {
      const start = item.path.index;
      const end = item.path.index + item.path.text.length;
      const hasConflict = list.some((existing) => {
        const existingStart = existing.path.index;
        const existingEnd =
          existing.suffix?.suffix.index !== undefined
            ? existing.suffix.suffix.index + existing.suffix.suffix.text.length
            : existing.path.index + existing.path.text.length;
        return start < existingEnd && end > existingStart;
      });
      if (!hasConflict) {
        list.push(item);
      }
    }
    list.sort((left, right) => left.path.index - right.path.index);
  }

  return function baselineDetectTerminalLocalLinks(line: string): TerminalParsedLink[] {
    const results = detectLinksViaSuffix(line);
    insertNonConflicting(results, detectPathsNoSuffix(line, unixLocalLinkRegex));
    insertNonConflicting(results, detectPathsNoSuffix(line, winLocalLinkRegex));
    return results;
  };
}

const baselineDetect = createBaselineDetector();

function formatRatio(beforeMs: number, afterMs: number): string {
  if (afterMs <= 0) return "inf";
  return `${(beforeMs / afterMs).toFixed(1)}x`;
}

// 1. Exhaustive edge-case equivalence check
const edgeCases = [
  "",
  "a",
  "/",
  "\\",
  "plain log line without paths or numbers",
  "Processed 42 items in 10ms",
  "file.ts:42",
  "src/file.ts:42:7-45.9",
  '  File "pkg/file.py", line 12',
  '""pkg/file.py", 12',
  '""pkg/file.py:12',
  '""":12',
  "fn():10 fn[]:20 wrap(inner/file.ts:30",
  "a(b:1,c:2",
  "a(b/c.ts:10:2 d/e.ts",
  "x:1|bar/baz",
  "x:1//b",
  "a|b/c",
  "C:/foo/bar",
  "C:\\Users\\dev\\app.ts and D:\\src\\index.ts:24:8",
  "--- a/src/a.ts",
  "+++ b/src/b.ts",
  "diff --git a/src/a.ts b/src/b.ts",
  "file:///tmp/a.ts:5:1 file:///[a.ts:6 file:///:7",
  "prefix\u00A0src/a.ts:8\u3000src/b.ts:9",
  "([{foo/bar.ts:10",
  "([{:10",
  "   :10",
];

for (const line of edgeCases) {
  assert.deepEqual(detectTerminalLocalLinks(line), baselineDetect(line), `mismatch on: ${line}`);
}

function buildCompilerLine(count: number): string {
  return Array.from(
    { length: count },
    (_, i) => `a/f${i}.ts:${(i % 99) + 1}:${(i % 9) + 1}`,
  ).join(" ");
}

function buildMixedPathsLine(count: number): string {
  return Array.from({ length: count }, (_, i) => {
    const mod = i % 3;
    if (mod === 0) return `a/f${i}.ts:${(i % 99) + 1}:${(i % 9) + 1}`;
    if (mod === 1) return `pkg/m${i}/u.ts`;
    return `C:\\w\\m${i}\\w.ts`;
  }).join(" ");
}

function buildPlainLines(count: number): string[] {
  const templates = [
    "INFO building workspace bundle for target environment",
    "DEBUG waiting for file watcher events to settle",
    "WARN retrying background sync after transient disconnect",
    "TRACE flushed render frame without pending updates",
  ];
  const lines = new Array<string>(count);
  for (let i = 0; i < count; i += 1) {
    lines[i] = templates[i % templates.length]!;
  }
  return lines;
}

// 2. Long compiler/diagnostic lines with 1k and 5k path+line:col matches (baseline vs optimized)
for (const count of [1_000, 5_000]) {
  const line = buildCompilerLine(count);

  let start = performance.now();
  const expected = baselineDetect(line);
  const baselineMs = performance.now() - start;

  start = performance.now();
  const actual = detectTerminalLocalLinks(line);
  const optimizedMs = performance.now() - start;

  assert.deepEqual(actual, expected);
  assert.equal(actual.length, count);

  console.log(
    `compiler line (${count.toLocaleString()} matches, ${line.length.toLocaleString()} chars): baseline ${baselineMs.toFixed(2)} ms, optimized ${optimizedMs.toFixed(2)} ms (${formatRatio(baselineMs, optimizedMs)})`,
  );
}

// 3. Long mixed lines (suffix + unix + windows paths) with 1k and 10k total matches
for (const count of [1_000, 10_000]) {
  const line = buildMixedPathsLine(count);

  let start = performance.now();
  const expected = baselineDetect(line);
  const baselineMs = performance.now() - start;

  start = performance.now();
  const actual = detectTerminalLocalLinks(line);
  const optimizedMs = performance.now() - start;

  assert.deepEqual(actual, expected);
  assert.equal(actual.length, count);

  console.log(
    `mixed paths line (${count.toLocaleString()} matches, ${line.length.toLocaleString()} chars): baseline ${baselineMs.toFixed(2)} ms, optimized ${optimizedMs.toFixed(2)} ms (${formatRatio(baselineMs, optimizedMs)})`,
  );
}

// 4. Plain lines without paths or digits: 100k and 1M lines
for (const count of [100_000, 1_000_000]) {
  const lines = buildPlainLines(count);
  assert.deepEqual(detectTerminalLocalLinks(lines[0]!), baselineDetect(lines[0]!));

  let start = performance.now();
  let baselineTotal = 0;
  for (let i = 0; i < count; i += 1) {
    baselineTotal += baselineDetect(lines[i]!).length;
  }
  const baselineMs = performance.now() - start;

  start = performance.now();
  let optimizedTotal = 0;
  for (let i = 0; i < count; i += 1) {
    optimizedTotal += detectTerminalLocalLinks(lines[i]!).length;
  }
  const optimizedMs = performance.now() - start;

  assert.equal(optimizedTotal, baselineTotal);
  console.log(
    `plain lines (${count.toLocaleString()} lines): baseline ${baselineMs.toFixed(2)} ms, optimized ${optimizedMs.toFixed(2)} ms (${formatRatio(baselineMs, optimizedMs)})`,
  );
}
