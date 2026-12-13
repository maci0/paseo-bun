import assert from "node:assert/strict";
import { isHardBlockedExternalProtocol } from "../paseo/packages/protocol/src/link-classification.ts";
import { ASSISTANT_FILE_EXTENSIONS } from "../paseo/packages/app/src/assistant-file-links/extensions.ts";
import {
  classifyAssistantFileLink,
  isFileLookingAssistantToken,
  parseAssistantFileLink,
  parseFileProtocolUrl,
  parseInlinePathToken,
  type AssistantFileLinkClassification,
  type AssistantHrefParseOptions,
  type InlinePathTarget,
} from "../paseo/packages/app/src/assistant-file-links/parse.ts";
import { isAbsolutePath } from "../paseo/packages/app/src/utils/path.ts";

// ---------------------------------------------------------------------------
// Exact pre-optimization baseline of `assistant-file-links/parse.ts`
// ---------------------------------------------------------------------------

function baselineSafeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

const FILE_PROTOCOL = "file:";
const INLINE_LINE_FRAGMENT = /^L([0-9]+)(?:C[0-9]+)?(?:-L?([0-9]+)(?:C[0-9]+)?)?$/i;
const INLINE_COLON_LINE_SUFFIX = /^(.+?):([0-9]+)(?::[0-9]+)?(?:-([0-9]+)(?::[0-9]+)?)?$/;
const INLINE_PAREN_LINE_SUFFIX = /^(.+?)\(([0-9]+)(?:,[0-9]+)?(?:-([0-9]+)(?:,[0-9]+)?)?\)$/;
const INLINE_WORD_LINE_SUFFIX = /^(.+?)\s+lines?\s+([0-9]+)(?:-([0-9]+))?$/i;

const OPAQUE_EXTERNAL_URI_SCHEMES = new Set([
  "tel:",
  "sms:",
  "mailto:",
  "callto:",
  "facetime:",
  "facetime-audio:",
  "geo:",
  "urn:",
]);

function baselineNormalizePathToken(value: string): string | null {
  const trimmed = value
    .trim()
    .replace(/^['"`]/, "")
    .replace(/['"`]$/, "");

  if (!trimmed) {
    return null;
  }

  return trimmed.replace(/\\/g, "/");
}

function baselineParseLineFragment(
  value: string,
): Pick<InlinePathTarget, "lineStart" | "lineEnd"> | null {
  const rawFragment = value.startsWith("#") ? value.slice(1) : value;
  if (!rawFragment) {
    return { lineStart: undefined, lineEnd: undefined };
  }

  const lineMatch = rawFragment.match(INLINE_LINE_FRAGMENT);
  const lineStart = lineMatch?.[1] ? parseInt(lineMatch[1], 10) : undefined;
  const lineEnd = lineMatch?.[2] ? parseInt(lineMatch[2], 10) : undefined;

  if (
    (lineStart !== undefined && (!Number.isFinite(lineStart) || lineStart <= 0)) ||
    (lineEnd !== undefined && (!Number.isFinite(lineEnd) || lineEnd <= 0)) ||
    (lineStart !== undefined && lineEnd !== undefined && lineEnd < lineStart)
  ) {
    return null;
  }

  return { lineStart, lineEnd };
}

function baselineParseInlinePathToken(value: string): InlinePathTarget | null {
  const rawValue = value ?? "";
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return null;
  }

  const match =
    trimmed.match(INLINE_COLON_LINE_SUFFIX) ??
    trimmed.match(INLINE_PAREN_LINE_SUFFIX) ??
    trimmed.match(INLINE_WORD_LINE_SUFFIX);
  if (!match) {
    return null;
  }

  const basePathRaw = match[1]?.trim();
  if (!basePathRaw) {
    return null;
  }

  if (basePathRaw.includes("://")) {
    return null;
  }

  const normalizedPath = baselineNormalizePathToken(basePathRaw);
  if (!normalizedPath) {
    return null;
  }

  const lineStart = parseInt(match[2], 10);
  if (!Number.isFinite(lineStart) || lineStart <= 0) {
    return null;
  }

  const lineEnd = match[3] ? parseInt(match[3], 10) : undefined;
  if (lineEnd !== undefined) {
    if (!Number.isFinite(lineEnd) || lineEnd <= 0) {
      return null;
    }
    if (lineEnd < lineStart) {
      return null;
    }
  }

  return {
    raw: rawValue,
    path: normalizedPath,
    lineStart,
    lineEnd,
  };
}

function baselineNormalizeFileUrlPath(pathname: string): string | null {
  if (!pathname) {
    return null;
  }

  const decoded = baselineSafeDecodeURIComponent(pathname).replace(/\\/g, "/");
  if (!decoded) {
    return null;
  }

  if (/^\/[A-Za-z]:\//.test(decoded)) {
    return decoded.slice(1);
  }

  return decoded;
}

function baselineParseFileProtocolUrl(value: string): InlinePathTarget | null {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsedUrl.protocol !== FILE_PROTOCOL) {
    return null;
  }

  const normalizedPath = baselineNormalizeFileUrlPath(parsedUrl.pathname);
  if (!normalizedPath) {
    return null;
  }

  const lines = baselineParseLineFragment(parsedUrl.hash);
  if (!lines) {
    return null;
  }

  return {
    raw: value,
    path: normalizedPath,
    ...lines,
  };
}

function baselineParseAssistantInlinePathLink(
  value: string,
  options: Pick<AssistantHrefParseOptions, "decodeHref"> = {},
): InlinePathTarget | null {
  const inlinePathTarget = baselineParseInlinePathToken(value);
  if (!inlinePathTarget) {
    return null;
  }

  let pathPart = inlinePathTarget.path;
  if (options.decodeHref) {
    pathPart = baselineSafeDecodeURIComponent(pathPart);
  }
  const normalizedPath = baselineNormalizePathToken(pathPart);
  if (!normalizedPath || !isAbsolutePath(normalizedPath)) {
    return null;
  }

  return {
    ...inlinePathTarget,
    path: normalizedPath,
  };
}

function baselineNormalizeWindowsLinkPath(value: string, workspaceRoot?: string): string {
  return /^[A-Za-z]:[\\/]/.test(workspaceRoot?.trim() ?? "") && /^\/[A-Za-z]:[\\/]/.test(value)
    ? value.slice(1)
    : value;
}

function baselineParseWindowsFileLink(
  trimmed: string,
  raw: string,
  options: Pick<AssistantHrefParseOptions, "decodeHref"> = {},
): InlinePathTarget | null {
  const windowsPathMatch = trimmed.match(/^([A-Za-z]:[\\/][^?#]*)(#[^?]+)?$/);
  if (!windowsPathMatch) {
    return null;
  }

  let pathPart = windowsPathMatch[1] ?? "";
  if (options.decodeHref) {
    pathPart = baselineSafeDecodeURIComponent(pathPart);
  }
  const normalizedPath = baselineNormalizePathToken(pathPart);
  if (!normalizedPath) {
    return null;
  }

  const lines = baselineParseLineFragment(windowsPathMatch[2] ?? "");
  if (!lines) {
    return null;
  }

  return {
    raw,
    path: normalizedPath,
    ...lines,
  };
}

function baselineNormalizePathInput(value: string | undefined): string | null {
  if (!value) {
    return null;
  }

  const trimmed = value
    .trim()
    .replace(/^['"`]/, "")
    .replace(/['"`]$/, "");
  if (!trimmed) {
    return null;
  }

  return trimmed.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
}

function baselineNormalizePathForCompare(value: string): string {
  return /^[A-Za-z]:/.test(value) ? value.toLowerCase() : value;
}

function baselineIsAllowedAbsolutePath(pathValue: string, workspaceRoot?: string): boolean {
  const normalizedWorkspaceRoot = baselineNormalizePathInput(workspaceRoot);
  if (!normalizedWorkspaceRoot) {
    return true;
  }

  const comparePath = baselineNormalizePathForCompare(pathValue);
  const compareWorkspaceRoot = baselineNormalizePathForCompare(
    normalizedWorkspaceRoot.replace(/\/+$/, "") || "/",
  );
  const comparePrefix = compareWorkspaceRoot === "/" ? "/" : `${compareWorkspaceRoot}/`;

  return comparePath === compareWorkspaceRoot || comparePath.startsWith(comparePrefix);
}

function baselineIsHomeRelativePath(pathValue: string): boolean {
  return pathValue === "~" || pathValue.startsWith("~/") || pathValue.startsWith("~\\");
}

function baselineIsPlausibleAssistantFileName(fileName: string | undefined): boolean {
  if (!fileName) {
    return false;
  }

  if (fileName.startsWith(".") && fileName.length > 1) {
    return true;
  }

  const lastDot = fileName.lastIndexOf(".");
  if (lastDot < 0) {
    return false;
  }

  const extension = fileName.slice(lastDot + 1).toLowerCase();
  return ASSISTANT_FILE_EXTENSIONS.has(extension);
}

function baselineIsDomainLikePathSegment(segment: string): boolean {
  return /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(segment);
}

function baselineIsPlausibleAssistantLocalPath(pathValue: string): boolean {
  const normalized = baselineNormalizePathToken(pathValue);
  if (!normalized) {
    return false;
  }

  if (isAbsolutePath(normalized)) {
    return true;
  }

  const explicitRelative =
    normalized.startsWith("./") || normalized.startsWith("../") || normalized.startsWith("~/");
  if (explicitRelative) {
    return true;
  }

  const segments = normalized.split("/").filter(Boolean);
  const firstSegment = segments[0];
  if (!firstSegment) {
    return false;
  }

  if (segments.length > 1) {
    const lastSegment = segments[segments.length - 1];
    return (
      !baselineIsDomainLikePathSegment(firstSegment) &&
      baselineIsPlausibleAssistantFileName(lastSegment)
    );
  }

  return baselineIsPlausibleAssistantFileName(firstSegment);
}

function baselineResolveDocumentRelativePath(relativePath: string, baseDirectory: string): string {
  const prefix = baseDirectory.startsWith("/") ? "/" : "";
  const segments = baseDirectory.split("/").filter(Boolean);
  for (const segment of relativePath.split("/")) {
    const last = segments.at(-1) ?? "";
    if (!segment || segment === ".") continue;
    if (segment !== "..") {
      segments.push(segment);
    } else if (last && last !== "~" && last !== ".." && !/^[A-Za-z]:$/.test(last)) {
      segments.pop();
    } else if (!prefix && !/^[A-Za-z]:$/.test(last)) {
      segments.push("..");
    }
  }
  const resolved = prefix + segments.join("/");
  return /^[A-Za-z]:$/.test(resolved) ? `${resolved}/` : resolved;
}

function baselineResolveRelativePathUnderRoot(
  pathValue: string,
  workspaceRoot: string,
): string | null {
  const normalizedPath = baselineNormalizePathToken(pathValue);
  if (!normalizedPath || isAbsolutePath(normalizedPath)) {
    return null;
  }

  const root = workspaceRoot.replace(/\/+$/, "") || "/";
  const pathSegments = normalizedPath.split("/");
  const resolvedSegments: string[] = [];
  for (const segment of pathSegments) {
    if (!segment || segment === ".") {
      continue;
    }
    if (segment === "..") {
      if (resolvedSegments.length === 0) {
        return null;
      }
      resolvedSegments.pop();
      continue;
    }
    resolvedSegments.push(segment);
  }

  if (resolvedSegments.length === 0) {
    return root;
  }

  return root === "/" ? `/${resolvedSegments.join("/")}` : `${root}/${resolvedSegments.join("/")}`;
}

function baselineParseLocalPathParts(
  value: string,
  options: Pick<AssistantHrefParseOptions, "decodeHref" | "explicitLink"> = {},
): {
  path: string;
  lines: Pick<InlinePathTarget, "lineStart" | "lineEnd">;
} | null {
  const normalized = baselineNormalizePathToken(value);
  if (!normalized || normalized.includes("?")) {
    return null;
  }

  const hashIndex = normalized.indexOf("#");
  const beforeHash = hashIndex >= 0 ? normalized.slice(0, hashIndex) : normalized;
  const hash = hashIndex >= 0 ? normalized.slice(hashIndex) : "";
  const fragmentLines = baselineParseLineFragment(hash);
  if (!fragmentLines) {
    return null;
  }

  const inlinePathTarget = baselineParseInlinePathToken(beforeHash);
  if (inlinePathTarget) {
    let pathPart = inlinePathTarget.path;
    if (options.decodeHref) {
      pathPart = baselineSafeDecodeURIComponent(pathPart);
    }
    if (!options.explicitLink && !baselineIsPlausibleAssistantLocalPath(pathPart)) {
      return null;
    }
    return {
      path: pathPart,
      lines: {
        lineStart: inlinePathTarget.lineStart,
        lineEnd: inlinePathTarget.lineEnd,
      },
    };
  }

  if (!beforeHash || beforeHash.includes(":")) {
    return null;
  }

  let decodedBeforeHash = beforeHash;
  if (options.decodeHref) {
    decodedBeforeHash = baselineSafeDecodeURIComponent(beforeHash);
  }
  const plausiblePath = baselineParseInlinePathToken(decodedBeforeHash)?.path ?? decodedBeforeHash;
  if (!options.explicitLink && !baselineIsPlausibleAssistantLocalPath(plausiblePath)) {
    return null;
  }

  return {
    path: decodedBeforeHash,
    lines: fragmentLines,
  };
}

function baselineParseWorkspaceRelativeFileLink(
  value: string,
  options: AssistantHrefParseOptions,
): InlinePathTarget | null {
  if (
    !options.explicitLink &&
    /^(?:[A-Za-z]:[\\/]|[\\/]{2})/.test(options.workspaceRoot ?? "") &&
    /^%[^%\\/]+%[\\/]/.test(value)
  ) {
    return null;
  }
  const parsed = baselineParseLocalPathParts(value, options);
  if (!parsed || isAbsolutePath(parsed.path)) {
    return null;
  }

  if (baselineIsHomeRelativePath(parsed.path)) {
    return {
      raw: value,
      path: parsed.path,
      ...parsed.lines,
    };
  }

  const documentBase = options.explicitLink && baselineNormalizePathInput(options.relativePathBase);
  if (documentBase) {
    return {
      raw: value,
      path: baselineResolveDocumentRelativePath(parsed.path, documentBase),
      ...parsed.lines,
    };
  }

  const workspaceRoot = baselineNormalizePathInput(options.workspaceRoot);
  if (!workspaceRoot) {
    return null;
  }

  const normalizedPath = baselineResolveRelativePathUnderRoot(parsed.path, workspaceRoot);
  if (!normalizedPath) {
    return null;
  }

  return {
    raw: value,
    path: normalizedPath,
    ...parsed.lines,
  };
}

function baselineIsExternalHref(value: string): boolean {
  if (value.includes("://")) {
    return !value.toLowerCase().startsWith(`${FILE_PROTOCOL}//`);
  }

  const schemeMatch = value.match(/^([A-Za-z][A-Za-z0-9+.-]*:)/);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (isHardBlockedExternalProtocol(scheme) || OPAQUE_EXTERNAL_URI_SCHEMES.has(scheme)) {
      return true;
    }
  }

  const inlinePathTarget = baselineParseInlinePathToken(value);
  if (inlinePathTarget) {
    return false;
  }

  return /^[A-Za-z][A-Za-z0-9+.-]*:/.test(value) && !/^[A-Za-z]:[\\/]/.test(value);
}

function baselineIsAmbiguousWorkspaceCandidate(
  value: string,
  target: InlinePathTarget,
  options: AssistantHrefParseOptions = {},
): boolean {
  const normalizedWorkspaceRoot = baselineNormalizePathInput(options.workspaceRoot);
  if (
    !normalizedWorkspaceRoot ||
    !baselineIsAllowedAbsolutePath(target.path, normalizedWorkspaceRoot)
  ) {
    return false;
  }

  const parsed = baselineParseLocalPathParts(value, options);
  if (!parsed || isAbsolutePath(parsed.path)) {
    return false;
  }

  return !parsed.path.includes("/");
}

function baselineParseAssistantFileLink(
  value: string,
  options: AssistantHrefParseOptions = {},
): InlinePathTarget | null {
  const fileUrlTarget = baselineParseFileProtocolUrl(value);
  if (fileUrlTarget) {
    return fileUrlTarget;
  }

  const trimmed = baselineNormalizeWindowsLinkPath(value?.trim(), options.workspaceRoot);
  if (!trimmed) {
    return null;
  }

  if (baselineIsExternalHref(trimmed)) {
    return null;
  }

  const inlinePathTarget = baselineParseAssistantInlinePathLink(trimmed, options);
  if (inlinePathTarget) {
    return { ...inlinePathTarget, raw: value };
  }

  const windowsTarget = baselineParseWindowsFileLink(trimmed, value, options);
  if (windowsTarget) {
    return windowsTarget;
  }

  const relativeTarget = baselineParseWorkspaceRelativeFileLink(trimmed, {
    workspaceRoot: options.workspaceRoot,
    decodeHref: options.decodeHref,
    explicitLink: options.explicitLink,
    relativePathBase: options.relativePathBase,
  });
  if (relativeTarget) {
    return relativeTarget;
  }

  if (!isAbsolutePath(trimmed)) {
    return null;
  }

  let pathPart: string;
  let hashPart: string;
  if (options.decodeHref) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(trimmed, "http://paseo.invalid");
    } catch {
      return null;
    }
    pathPart = baselineSafeDecodeURIComponent(parsedUrl.pathname);
    hashPart = parsedUrl.hash;
  } else {
    const hashIndex = trimmed.indexOf("#");
    pathPart = hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed;
    hashPart = hashIndex >= 0 ? trimmed.slice(hashIndex) : "";
  }

  const normalizedPath = baselineNormalizePathToken(pathPart);
  if (!normalizedPath || !isAbsolutePath(normalizedPath)) {
    return null;
  }

  const lines = baselineParseLineFragment(hashPart);
  if (!lines) {
    return null;
  }

  return {
    raw: value,
    path: normalizedPath,
    ...lines,
  };
}

function baselineClassifyAssistantFileLink(
  value: string,
  options: AssistantHrefParseOptions = {},
): AssistantFileLinkClassification | null {
  const raw = value ?? "";
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  if (baselineIsExternalHref(trimmed)) {
    return {
      kind: "external",
      raw,
    };
  }

  if (!options.explicitLink && /\s/.test(trimmed)) {
    return null;
  }

  const target = baselineParseAssistantFileLink(trimmed, options);
  if (!target) {
    return null;
  }

  if (!options.explicitLink && baselineIsAmbiguousWorkspaceCandidate(trimmed, target, options)) {
    return {
      kind: "ambiguousFileCandidate",
      target,
    };
  }

  return {
    kind: "directFile",
    target,
  };
}

function baselineGetHeuristicLocalPath(value: string): string | null {
  const hashIndex = value.indexOf("#");
  const beforeHash = hashIndex >= 0 ? value.slice(0, hashIndex) : value;
  const hash = hashIndex >= 0 ? value.slice(hashIndex) : "";
  if (!baselineParseLineFragment(hash)) {
    return null;
  }

  const inlinePathTarget = baselineParseInlinePathToken(beforeHash);
  if (inlinePathTarget) {
    return inlinePathTarget.path;
  }

  if (!beforeHash || beforeHash.includes(":")) {
    return null;
  }

  return beforeHash;
}

function baselineIsFileLookingAssistantToken(value: string): boolean {
  const normalized = baselineNormalizePathToken(value);
  if (
    !normalized ||
    /\s/.test(normalized) ||
    normalized.includes("?") ||
    normalized.includes("://")
  ) {
    return false;
  }

  const path = baselineGetHeuristicLocalPath(normalized);
  if (!path) {
    return false;
  }

  return baselineIsPlausibleAssistantLocalPath(path);
}

// ---------------------------------------------------------------------------
// Deterministic corpus generator (2,000 mixed tokens + edge cases)
// ---------------------------------------------------------------------------

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const EDGE_CASES: readonly string[] = [
  "",
  "   ",
  "'",
  "''",
  '""',
  "main",
  "origin/main",
  "1f7fc232b",
  "25994904967",
  "babysit main 1f7fc232b",
  "dumm.md",
  "README.md",
  "Makefile:12",
  "file.ts:12",
  "file.ts:12:4",
  "file.ts:12-20",
  "file.ts(12,4)",
  "file.ts(12,4-20,8)",
  "src/app.ts lines 12-20",
  "src/app.ts line 5",
  ":12",
  ":12-20",
  "src/components/message.tsx#L33",
  "src/components/message.tsx#L33C2-L40C9",
  "src/components/message.tsx#L40-L10",
  "src/components/message.tsx#section-heading",
  "./relative/file.ts",
  "../parent/file.ts",
  "~/.paseo/plans/file-preview.md",
  "~/.paseo/plans/file-preview.md:12",
  "~\\.paseo\\plans\\file-preview.md",
  "~",
  "/Users/test/project/src/app.tsx",
  "/Users/test/project/src/app.tsx:33",
  "/Users/test/project/src/app.tsx#L33",
  "/tmp/开户.md",
  "/tmp/开户.md#L4",
  "/tmp/%E5%BC%80%E6%88%B7.md:3",
  "docs/my%20file.md#L5",
  "docs/report.md%3A12",
  "docs/report.md%2812%2C4%29",
  "/tmp/100% packet loss",
  "file:///Users/test/project/src/app.tsx#L81",
  "FILE:///Users/test/project/src/app.tsx#L81C5-L83C2",
  "file:///C:/Users/test/project/src/app.tsx#L12-L20",
  "file:///tmp/100% packet loss",
  "file:///tmp/outside.txt",
  "f\tile:///tmp/tab.txt",
  "file:12",
  "file:foo.ts",
  "C:/repo/src/app.tsx",
  "C:/repo/src/app.tsx#L12-L20",
  "C:/repo/src/app.tsx:12-20",
  "C:\\repo\\src\\app.tsx",
  "/E:/demo/repo/tools/tool.vbs",
  "/E:/demo/repo/docs/my%20file.md#L12",
  "/E:/demo/repo/docs/guide.md:12",
  "%TEMP%\\debug.md",
  "%LOCALAPPDATA%/debug.md:3",
  "https://example.com/Users/test/project/src/app.tsx",
  "http://dumm.md",
  "mailto:test@example.com",
  "tel:5550100",
  "sms:5550100",
  "TEL:5550100",
  "javascript:alert(1)",
  "google.com",
  "google.com:80",
  "openai.com/path",
  "openai.com/path.ts",
  ".env",
  ".gitignore",
  "src/.env",
  "src//nested///file.ts",
  "src/app.ts/",
  "foo/",
  "'src/app.ts:12'",
  '""dumm.md""',
  "npm run lint -- packages/app/src/parse.ts",
];

function buildTokenCorpus(count: number, seed: number): string[] {
  const rand = createMulberry32(seed);
  const dirs = ["src", "packages/app/src", "docs", "benchmarks", "tests/unit", "scripts"];
  const names = [
    "parse",
    "resolver",
    "index",
    "message-renderer",
    "workspace-store",
    "report",
    "config",
    "README",
    "Makefile",
    "notes",
  ];
  const exts = ["ts", "tsx", "md", "json", "csv", "js", "py", "rs", "go", "css", "yaml"];
  const proseWords = [
    "function",
    "const",
    "return",
    "workspaceRoot",
    "parseAssistantFileLink",
    "main",
    "origin/main",
    "1f7fc232b",
    "25994904967",
    "example.com",
    "docs.github.com/en/actions",
    "true",
    "false",
    "null",
    "undefined",
    "npm run test -- src/parse.ts",
    "check the output in terminal",
    "status=200",
    "v1.2.3",
  ];

  const tokens: string[] = [...EDGE_CASES];
  while (tokens.length < count) {
    const bucket = rand();
    const dir = dirs[Math.floor(rand() * dirs.length)]!;
    const name = names[Math.floor(rand() * names.length)]!;
    const ext = exts[Math.floor(rand() * exts.length)]!;
    const line = 1 + Math.floor(rand() * 500);
    const lineEnd = line + 1 + Math.floor(rand() * 40);

    if (bucket < 0.35) {
      // Plain prose / identifiers / domains (most common in real markdown)
      tokens.push(proseWords[Math.floor(rand() * proseWords.length)]!);
    } else if (bucket < 0.55) {
      // Relative file paths (with optional line/hash suffix)
      const sub = rand();
      if (sub < 0.45) {
        tokens.push(`${dir}/${name}.${ext}`);
      } else if (sub < 0.7) {
        tokens.push(`${dir}/${name}.${ext}:${line}`);
      } else if (sub < 0.85) {
        tokens.push(`${dir}/${name}.${ext}#L${line}`);
      } else if (sub < 0.93) {
        tokens.push(`${dir}/${name}.${ext}:${line}-${lineEnd}`);
      } else {
        tokens.push(`${dir}/${name}.${ext}(${line},4)`);
      }
    } else if (bucket < 0.68) {
      // Bare filenames (ambiguous candidates)
      tokens.push(rand() < 0.7 ? `${name}.${ext}` : `${name}.${ext}:${line}`);
    } else if (bucket < 0.78) {
      // Absolute POSIX paths
      const suffix = rand() < 0.4 ? "" : rand() < 0.7 ? `:${line}` : `#L${line}`;
      tokens.push(`/Users/test/project/${dir}/${name}.${ext}${suffix}`);
    } else if (bucket < 0.85) {
      // Windows paths
      const suffix = rand() < 0.5 ? "" : rand() < 0.8 ? `#L${line}` : `:${line}-${lineEnd}`;
      tokens.push(
        rand() < 0.5
          ? `C:/repo/${dir}/${name}.${ext}${suffix}`
          : `/E:/demo/repo/${dir}/${name}.${ext}${suffix}`,
      );
    } else if (bucket < 0.91) {
      // External URLs and opaque schemes
      const extKind = rand();
      if (extKind < 0.5) {
        tokens.push(`https://example.com/${dir}/${name}.${ext}#L${line}`);
      } else if (extKind < 0.75) {
        tokens.push(`http://docs.example.org/${name}`);
      } else if (extKind < 0.9) {
        tokens.push(`mailto:user${line}@example.com`);
      } else {
        tokens.push(`tel:5550${line}`);
      }
    } else if (bucket < 0.96) {
      // file:// URLs
      const suffix = rand() < 0.5 ? `#L${line}` : "";
      tokens.push(`file:///Users/test/project/${dir}/${name}.${ext}${suffix}`);
    } else {
      // Home-relative or percent-encoded paths
      tokens.push(
        rand() < 0.5
          ? `~/.paseo/${dir}/${name}.${ext}:${line}`
          : `${dir}/my%20${name}.${ext}#L${line}`,
      );
    }
  }
  return tokens;
}

function measureMedianMs(runs: number, fn: () => unknown): number {
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

const tokens = buildTokenCorpus(2_000, 2026);

const optionSets: Array<{ label: string; options: AssistantHrefParseOptions }> = [
  { label: "POSIX inferred", options: { workspaceRoot: "/Users/test/project" } },
  {
    label: "POSIX explicit+decode",
    options: { workspaceRoot: "/Users/test/project", explicitLink: true, decodeHref: true },
  },
  {
    label: "Windows workspace",
    options: { workspaceRoot: "E:\\demo\\repo", decodeHref: true },
  },
  {
    label: "Document relative base",
    options: {
      workspaceRoot: "/Users/test/project",
      relativePathBase: "/Users/test/project/docs",
      explicitLink: true,
    },
  },
];

// Verify 100% equivalence across all 2,000 tokens and all option sets
for (const token of tokens) {
  assert.deepEqual(
    parseFileProtocolUrl(token),
    baselineParseFileProtocolUrl(token),
    `parseFileProtocolUrl mismatch for ${JSON.stringify(token)}`,
  );
  assert.deepEqual(
    parseInlinePathToken(token),
    baselineParseInlinePathToken(token),
    `parseInlinePathToken mismatch for ${JSON.stringify(token)}`,
  );
  assert.deepEqual(
    isFileLookingAssistantToken(token),
    baselineIsFileLookingAssistantToken(token),
    `isFileLookingAssistantToken mismatch for ${JSON.stringify(token)}`,
  );
}

for (const { label, options } of optionSets) {
  for (const token of tokens) {
    assert.deepEqual(
      classifyAssistantFileLink(token, options),
      baselineClassifyAssistantFileLink(token, options),
      `classifyAssistantFileLink mismatch (${label}) for ${JSON.stringify(token)}`,
    );
    assert.deepEqual(
      parseAssistantFileLink(token, options),
      baselineParseAssistantFileLink(token, options),
      `parseAssistantFileLink mismatch (${label}) for ${JSON.stringify(token)}`,
    );
  }
}

interface Scenario {
  name: string;
  warmupRuns: number;
  runs: number;
  runBaseline: () => unknown;
  runOptimized: () => unknown;
}

const posixOptions: AssistantHrefParseOptions = { workspaceRoot: "/Users/test/project" };
const explicitDecodeOptions: AssistantHrefParseOptions = {
  workspaceRoot: "/Users/test/project",
  explicitLink: true,
  decodeHref: true,
};
const windowsOptions: AssistantHrefParseOptions = {
  workspaceRoot: "E:\\demo\\repo",
  decodeHref: true,
};

const scenarios: Scenario[] = [
  {
    name: "classifyAssistantFileLink (2,000 mixed tokens, POSIX inferred)",
    warmupRuns: 3,
    runs: 15,
    runBaseline: () => tokens.map((t) => baselineClassifyAssistantFileLink(t, posixOptions)),
    runOptimized: () => tokens.map((t) => classifyAssistantFileLink(t, posixOptions)),
  },
  {
    name: "classifyAssistantFileLink (2,000 mixed tokens, explicit+decode)",
    warmupRuns: 3,
    runs: 15,
    runBaseline: () =>
      tokens.map((t) => baselineClassifyAssistantFileLink(t, explicitDecodeOptions)),
    runOptimized: () => tokens.map((t) => classifyAssistantFileLink(t, explicitDecodeOptions)),
  },
  {
    name: "parseAssistantFileLink (2,000 mixed tokens, POSIX inferred)",
    warmupRuns: 3,
    runs: 15,
    runBaseline: () => tokens.map((t) => baselineParseAssistantFileLink(t, posixOptions)),
    runOptimized: () => tokens.map((t) => parseAssistantFileLink(t, posixOptions)),
  },
  {
    name: "parseAssistantFileLink (2,000 mixed tokens, Windows workspace)",
    warmupRuns: 3,
    runs: 15,
    runBaseline: () => tokens.map((t) => baselineParseAssistantFileLink(t, windowsOptions)),
    runOptimized: () => tokens.map((t) => parseAssistantFileLink(t, windowsOptions)),
  },
  {
    name: "parseFileProtocolUrl (2,000 mixed tokens)",
    warmupRuns: 3,
    runs: 15,
    runBaseline: () => tokens.map((t) => baselineParseFileProtocolUrl(t)),
    runOptimized: () => tokens.map((t) => parseFileProtocolUrl(t)),
  },
  {
    name: "parseInlinePathToken (2,000 mixed tokens)",
    warmupRuns: 3,
    runs: 15,
    runBaseline: () => tokens.map((t) => baselineParseInlinePathToken(t)),
    runOptimized: () => tokens.map((t) => parseInlinePathToken(t)),
  },
];

console.log(
  "App assistant-file-links benchmark (baseline vs optimized: parseFileProtocolUrl, parseInlinePathToken, parseAssistantFileLink, classifyAssistantFileLink)\n",
);

for (const scenario of scenarios) {
  let baselineResult = scenario.runBaseline();
  let optimizedResult = scenario.runOptimized();
  assert.deepEqual(
    optimizedResult,
    baselineResult,
    `Equivalence mismatch for scenario: ${scenario.name}`,
  );
  for (let i = 1; i < scenario.warmupRuns; i++) {
    baselineResult = scenario.runBaseline();
    optimizedResult = scenario.runOptimized();
  }

  const baselineMs = measureMedianMs(scenario.runs, scenario.runBaseline);
  const optimizedMs = measureMedianMs(scenario.runs, scenario.runOptimized);
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);

  console.log(
    `${scenario.name}: baseline=${baselineMs.toFixed(3)}ms optimized=${optimizedMs.toFixed(3)}ms speedup=${speedup.toFixed(2)}x`,
  );
}

console.log("\nAll assert.deepEqual equivalence checks passed.");
