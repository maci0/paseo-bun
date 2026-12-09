import assert from "node:assert/strict";
import {
  filterAndRankCommandAutocompleteEntries,
  findActiveSlashCommand,
  type SlashCommandRange,
} from "../paseo/packages/app/src/utils/agent-command-autocomplete.ts";
import {
  compareMatchScores,
  type MatchScore,
  scoreTextFields,
} from "../paseo/packages/protocol/src/search/text-match.ts";

type CommandAutocompleteSource = "provider" | "plugin" | "client";

interface CommandAutocompleteEntry {
  source: CommandAutocompleteSource;
  command: {
    name: string;
    aliases?: readonly string[];
    kind?: string;
  };
}

// Exact pre-optimization baseline from agent-command-autocomplete.ts.
const BASELINE_EMPTY_QUERY_SOURCE_ORDER: Record<CommandAutocompleteSource, number> = {
  provider: 0,
  plugin: 1,
  client: 2,
};

const BASELINE_INVALID_SLASH_COMMAND_QUERY_CHARS = /[/\s\n\r\t"']/;

function baselineScoreCommandAutocompleteEntry(
  entry: CommandAutocompleteEntry,
  query: string,
): MatchScore | null {
  return scoreTextFields(query, [entry.command.name, ...(entry.command.aliases ?? [])]);
}

function baselineFilterAndRankCommandAutocompleteEntries<TEntry extends CommandAutocompleteEntry>(
  entries: readonly TEntry[],
  query: string,
): TEntry[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (normalizedQuery.length === 0) {
    if (entries.every((entry) => entry.source === "client")) return [];
    return [...entries].sort(
      (a, b) =>
        BASELINE_EMPTY_QUERY_SOURCE_ORDER[a.source] - BASELINE_EMPTY_QUERY_SOURCE_ORDER[b.source],
    );
  }

  const scoredEntries: Array<{ entry: TEntry; score: MatchScore }> = [];
  for (const entry of entries) {
    const score = baselineScoreCommandAutocompleteEntry(entry, normalizedQuery);
    if (score) {
      scoredEntries.push({ entry, score });
    }
  }

  scoredEntries.sort((a, b) => {
    const scoreComparison = compareMatchScores(a.score, b.score);
    if (scoreComparison !== 0) {
      return scoreComparison;
    }
    return a.entry.command.name.localeCompare(b.entry.command.name);
  });

  return scoredEntries.map((scored) => scored.entry);
}

function baselineFindActiveSlashCommand(input: {
  text: string;
  cursorIndex: number;
}): SlashCommandRange | null {
  const clampedCursor = Math.max(0, Math.min(input.cursorIndex, input.text.length));
  const beforeCursor = input.text.slice(0, clampedCursor);

  for (
    let slashIndex = beforeCursor.lastIndexOf("/");
    slashIndex >= 0;
    slashIndex = slashIndex === 0 ? -1 : beforeCursor.lastIndexOf("/", slashIndex - 1)
  ) {
    const previousCharacter = slashIndex > 0 ? input.text[slashIndex - 1] : "";
    if (previousCharacter && !/\s/.test(previousCharacter)) {
      continue;
    }

    const query = beforeCursor.slice(slashIndex + 1);
    if (BASELINE_INVALID_SLASH_COMMAND_QUERY_CHARS.test(query)) {
      continue;
    }

    return {
      start: slashIndex,
      end: clampedCursor,
      query,
      position: slashIndex === 0 ? "start" : "inline",
    };
  }

  return null;
}

function buildCommands(count: number): CommandAutocompleteEntry[] {
  const sources: CommandAutocompleteSource[] = ["provider", "plugin", "client"];
  const namespaces = [
    "paseo",
    "git",
    "build",
    "test",
    "deploy",
    "review",
    "lint",
    "docs",
    "debug",
    "perf",
  ];
  const actions = [
    "commit",
    "status",
    "compact",
    "clear",
    "handoff",
    "search",
    "sync",
    "check",
    "fix",
    "run",
  ];
  let state = 0x51a5_c0de;
  const next = () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state;
  };

  const entries: CommandAutocompleteEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    const ns = namespaces[next() % namespaces.length]!;
    const act = actions[next() % actions.length]!;
    const source = sources[next() % sources.length]!;
    const hasAliases = (next() & 3) === 0;
    entries.push({
      source,
      command: {
        name: `${ns}-${act}-${i}`,
        aliases: hasAliases ? [`${ns[0]}${act[0]}${i}`, `${act}-${i}`] : undefined,
      },
    });
  }
  return entries;
}

function buildPrompt(targetBytes: number): string {
  const chunk =
    "Inspect /usr/local/src/paseo/packages/app/src/utils/agent-command-autocomplete.ts and https://example.com/a/b/c for regressions.\n";
  return chunk.repeat(Math.ceil(targetBytes / chunk.length));
}

function measureMs(fn: () => void, iterations: number): number {
  const start = performance.now();
  for (let i = 0; i < iterations; i += 1) {
    fn();
  }
  return performance.now() - start;
}

function runScenario(
  name: string,
  verify: () => void,
  baselineFn: () => void,
  optimizedFn: () => void,
  warmupIterations: number,
  measuredIterations: number,
) {
  verify();
  measureMs(baselineFn, warmupIterations);
  measureMs(optimizedFn, warmupIterations);
  const beforeMs = measureMs(baselineFn, measuredIterations);
  const afterMs = measureMs(optimizedFn, measuredIterations);
  const speedup = beforeMs / Math.max(afterMs, 1e-6);
  return {
    name,
    iterations: measuredIterations,
    beforeMs: Number(beforeMs.toFixed(2)),
    afterMs: Number(afterMs.toFixed(2)),
    speedup: `${speedup.toFixed(2)}x`,
  };
}

const commands10k = buildCommands(10_000);
const commands100k = buildCommands(100_000);
const prompt100k = buildPrompt(100 * 1024);
const prompt1m = buildPrompt(1024 * 1024);

const prompt100kMidSlash = `${prompt100k}/comm trailing text`;
const prompt100kMidCursor = prompt100k.length + "/comm".length;
const prompt100kPlain = `${prompt100k}typing-plain-text`;
const prompt1mSlash = `${prompt1m}/comm`;
const prompt1mPlain = `${prompt1m}typing-plain-text`;

const results = [
  runScenario(
    "filterAndRank 10k empty query",
    () =>
      assert.deepEqual(
        filterAndRankCommandAutocompleteEntries(commands10k, ""),
        baselineFilterAndRankCommandAutocompleteEntries(commands10k, ""),
      ),
    () => baselineFilterAndRankCommandAutocompleteEntries(commands10k, ""),
    () => filterAndRankCommandAutocompleteEntries(commands10k, ""),
    5,
    50,
  ),
  runScenario(
    "filterAndRank 100k empty query",
    () =>
      assert.deepEqual(
        filterAndRankCommandAutocompleteEntries(commands100k, ""),
        baselineFilterAndRankCommandAutocompleteEntries(commands100k, ""),
      ),
    () => baselineFilterAndRankCommandAutocompleteEntries(commands100k, ""),
    () => filterAndRankCommandAutocompleteEntries(commands100k, ""),
    2,
    10,
  ),
  runScenario(
    "filterAndRank 10k typed query ('comm')",
    () =>
      assert.deepEqual(
        filterAndRankCommandAutocompleteEntries(commands10k, "comm"),
        baselineFilterAndRankCommandAutocompleteEntries(commands10k, "comm"),
      ),
    () => baselineFilterAndRankCommandAutocompleteEntries(commands10k, "comm"),
    () => filterAndRankCommandAutocompleteEntries(commands10k, "comm"),
    3,
    20,
  ),
  runScenario(
    "filterAndRank 100k typed query ('comm')",
    () =>
      assert.deepEqual(
        filterAndRankCommandAutocompleteEntries(commands100k, "comm"),
        baselineFilterAndRankCommandAutocompleteEntries(commands100k, "comm"),
      ),
    () => baselineFilterAndRankCommandAutocompleteEntries(commands100k, "comm"),
    () => filterAndRankCommandAutocompleteEntries(commands100k, "comm"),
    1,
    3,
  ),
  runScenario(
    "filterAndRank 10k multi-token ('git comm')",
    () =>
      assert.deepEqual(
        filterAndRankCommandAutocompleteEntries(commands10k, "git comm"),
        baselineFilterAndRankCommandAutocompleteEntries(commands10k, "git comm"),
      ),
    () => baselineFilterAndRankCommandAutocompleteEntries(commands10k, "git comm"),
    () => filterAndRankCommandAutocompleteEntries(commands10k, "git comm"),
    3,
    20,
  ),
  runScenario(
    "findActiveSlashCommand 100KB active slash (mid-prompt)",
    () =>
      assert.deepEqual(
        findActiveSlashCommand({ text: prompt100kMidSlash, cursorIndex: prompt100kMidCursor }),
        baselineFindActiveSlashCommand({
          text: prompt100kMidSlash,
          cursorIndex: prompt100kMidCursor,
        }),
      ),
    () =>
      baselineFindActiveSlashCommand({
        text: prompt100kMidSlash,
        cursorIndex: prompt100kMidCursor,
      }),
    () => findActiveSlashCommand({ text: prompt100kMidSlash, cursorIndex: prompt100kMidCursor }),
    100,
    5_000,
  ),
  runScenario(
    "findActiveSlashCommand 100KB non-slash tail",
    () =>
      assert.deepEqual(
        findActiveSlashCommand({ text: prompt100kPlain, cursorIndex: prompt100kPlain.length }),
        baselineFindActiveSlashCommand({
          text: prompt100kPlain,
          cursorIndex: prompt100kPlain.length,
        }),
      ),
    () =>
      baselineFindActiveSlashCommand({
        text: prompt100kPlain,
        cursorIndex: prompt100kPlain.length,
      }),
    () => findActiveSlashCommand({ text: prompt100kPlain, cursorIndex: prompt100kPlain.length }),
    2,
    10,
  ),
  runScenario(
    "findActiveSlashCommand 1MB active slash",
    () =>
      assert.deepEqual(
        findActiveSlashCommand({ text: prompt1mSlash, cursorIndex: prompt1mSlash.length }),
        baselineFindActiveSlashCommand({ text: prompt1mSlash, cursorIndex: prompt1mSlash.length }),
      ),
    () =>
      baselineFindActiveSlashCommand({ text: prompt1mSlash, cursorIndex: prompt1mSlash.length }),
    () => findActiveSlashCommand({ text: prompt1mSlash, cursorIndex: prompt1mSlash.length }),
    100,
    5_000,
  ),
  runScenario(
    "findActiveSlashCommand 1MB non-slash tail",
    () =>
      assert.deepEqual(
        findActiveSlashCommand({ text: prompt1mPlain, cursorIndex: prompt1mPlain.length }),
        baselineFindActiveSlashCommand({ text: prompt1mPlain, cursorIndex: prompt1mPlain.length }),
      ),
    () =>
      baselineFindActiveSlashCommand({ text: prompt1mPlain, cursorIndex: prompt1mPlain.length }),
    () => findActiveSlashCommand({ text: prompt1mPlain, cursorIndex: prompt1mPlain.length }),
    1,
    3,
  ),
];

console.log(JSON.stringify({ results, peakRssKiB: process.resourceUsage().maxRSS }, null, 2));
