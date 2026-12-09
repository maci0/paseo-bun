import assert from "node:assert/strict";
import {
  resolveFilePanel,
  type FilePanelCandidate,
  type FilePanelFile,
  type FilePanelFiles,
  type FilePanelResolution,
  type FilePanelSelector,
} from "../paseo/packages/app/src/file-panels/resolve.ts";

function baselineExtensionOfName(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

function baselineBasename(path: string): string {
  const trimmed = path.trim();
  return trimmed.slice(Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\")) + 1);
}

function baselineClaimsFilename(files: FilePanelFiles, filename: string): boolean {
  return files !== "all" && Boolean(files.filenames?.includes(filename));
}

function baselineMatchesName(
  name: string,
  extension: string,
  selector: FilePanelSelector,
): boolean {
  if (selector.filenames?.includes(name)) return true;
  return selector.extensions.some((entry) => entry.toLowerCase() === extension);
}

function baselineIsBuiltinFloor(candidate: FilePanelCandidate): boolean {
  return candidate.builtin && candidate.files === "all";
}

function resolveFilePanelBaseline<Candidate extends FilePanelCandidate>(input: {
  file: FilePanelFile;
  candidates: readonly Candidate[];
  associations: Readonly<Record<string, string>>;
  choice?: string | null;
}): FilePanelResolution<Candidate> {
  const { file, associations } = input;
  const filename = baselineBasename(file.path);
  const extension = baselineExtensionOfName(filename);
  const matching = input.candidates.filter(
    (candidate) =>
      (candidate.fileKind === undefined || candidate.fileKind === file.kind) &&
      (candidate.files === "all" || baselineMatchesName(filename, extension, candidate.files)),
  );
  const claimedByBuiltin = matching.some(
    (candidate) => candidate.builtin && candidate.files !== "all",
  );
  const candidates = claimedByBuiltin
    ? matching.filter((candidate) => !baselineIsBuiltinFloor(candidate))
    : matching;
  const matchedFilename = candidates.some((candidate) =>
    baselineClaimsFilename(candidate.files, filename),
  );
  const selectorKey = matchedFilename ? `name:${filename}` : `ext:${extension}`;
  const associated = candidates.find((candidate) => candidate.id === associations[selectorKey]);
  const chosen = candidates.find((candidate) => candidate.id === input.choice);
  const panel = chosen ?? associated ?? candidates[0] ?? null;
  return { panel, candidates, selectorKey, associatedPanelId: associated?.id ?? null };
}

function buildCatalog(pluginCount: number): readonly FilePanelCandidate[] {
  const builtins: FilePanelCandidate[] = [
    {
      id: "builtin:markdown",
      builtin: true,
      files: { extensions: ["md", "markdown"] },
      fileKind: "text",
    },
    {
      id: "builtin:html",
      builtin: true,
      files: { extensions: ["html", "htm"] },
      fileKind: "text",
    },
    {
      id: "builtin:image",
      builtin: true,
      files: { extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg"] },
      fileKind: "image",
    },
  ];
  const plugins: FilePanelCandidate[] = Array.from({ length: pluginCount }, (_, index) => {
    if (index === pluginCount - 1) {
      return {
        id: `plugin:dual-${index}`,
        builtin: false,
        files: {
          extensions: [`EXT-${index}`, `alt-${index}`],
          filenames: ["Dockerfile", `SpecialFile-${index}.ext-${index}`],
        },
      };
    }
    if (index === Math.floor(pluginCount / 2)) {
      return {
        id: `plugin:markdown-${index}`,
        builtin: false,
        files: { extensions: ["MD", "markdown"], filenames: ["README.MD"] },
      };
    }
    return {
      id: `plugin:${index}`,
      builtin: false,
      files: { extensions: [`ext-${index}`, `ext2-${index}`] },
    };
  });
  const sourceFloor: FilePanelCandidate = {
    id: "builtin:source",
    builtin: true,
    files: "all",
    fileKind: "text",
  };
  return [...builtins, ...plugins, sourceFloor];
}

function buildInputs(pluginCount: number): readonly FilePanelFile[] {
  const last = pluginCount - 1;
  const mid = Math.floor(pluginCount / 2);
  return [
    { path: `/workspaces/app/docs/file.EXT-${last}`, kind: "text" },
    { path: ` C:\\workspace\\app\\docs\\SpecialFile-${last}.ext-${last} `, kind: "text" },
    { path: "/workspaces/app/README.MD", kind: "text" },
    { path: "/workspaces/app/Dockerfile", kind: "text" },
    { path: `/workspaces/app/data/item.ext2-${mid - 1}`, kind: "binary" },
    { path: "/workspaces/app/assets/logo.PNG", kind: "image" },
    { path: "/workspaces/app/src/index.ts", kind: "text" },
    { path: "/workspaces/app/archive.unknown", kind: "binary" },
  ];
}

interface Scenario {
  name: string;
  pluginCount: number;
  lookups: number;
  samples: number;
}

const scenarios: readonly Scenario[] = [
  { name: "realistic (25 panels x 10k lookups)", pluginCount: 21, lookups: 10_000, samples: 5 },
  { name: "medium (128 panels x 10k lookups)", pluginCount: 124, lookups: 10_000, samples: 5 },
  {
    name: "stress (10k candidates x 10k lookups = 100M checks)",
    pluginCount: 9_996,
    lookups: 10_000,
    samples: 3,
  },
];

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

for (const scenario of scenarios) {
  const candidates = buildCatalog(scenario.pluginCount);
  const files = buildInputs(scenario.pluginCount);
  const associations: Record<string, string> = {
    "name:README.MD": `plugin:markdown-${Math.floor(scenario.pluginCount / 2)}`,
    [`ext:ext-${scenario.pluginCount - 1}`]: `plugin:dual-${scenario.pluginCount - 1}`,
  };

  // Verify exact equivalence on every input before timing
  for (const file of files) {
    for (const choice of [
      undefined,
      null,
      "builtin:markdown",
      `plugin:dual-${scenario.pluginCount - 1}`,
    ]) {
      const input = { file, candidates, associations, choice };
      assert.deepEqual(resolveFilePanel(input), resolveFilePanelBaseline(input));
    }
  }

  // Warmup
  for (let i = 0; i < 200; i++) {
    const file = files[i % files.length]!;
    resolveFilePanel({ file, candidates, associations });
  }

  const baselineSamples: number[] = [];
  const indexedSamples: number[] = [];

  for (let s = 0; s < scenario.samples; s++) {
    const t0 = performance.now();
    for (let i = 0; i < scenario.lookups; i++) {
      const file = files[i % files.length]!;
      const res = resolveFilePanelBaseline({ file, candidates, associations });
      if (i === 0) assert.ok(res.selectorKey.length > 0);
    }
    baselineSamples.push(performance.now() - t0);

    const t1 = performance.now();
    for (let i = 0; i < scenario.lookups; i++) {
      const file = files[i % files.length]!;
      const res = resolveFilePanel({ file, candidates, associations });
      if (i === 0) assert.ok(res.selectorKey.length > 0);
    }
    indexedSamples.push(performance.now() - t1);
  }

  // Assert deepEqual across a full pass of lookups (using a fresh candidates array for cold + warm)
  const freshCandidates = [...candidates];
  for (let i = 0; i < Math.min(scenario.lookups, 500); i++) {
    const file = files[i % files.length]!;
    const input = { file, candidates: freshCandidates, associations };
    assert.deepEqual(resolveFilePanel(input), resolveFilePanelBaseline(input));
  }

  const beforeMs = median(baselineSamples);
  const afterMs = median(indexedSamples);
  const speedup = beforeMs / afterMs;
  console.log({
    scenario: scenario.name,
    candidates: candidates.length,
    lookups: scenario.lookups,
    beforeMs: Number(beforeMs.toFixed(2)),
    afterMs: Number(afterMs.toFixed(2)),
    speedup: `${speedup.toFixed(1)}x`,
  });
}
