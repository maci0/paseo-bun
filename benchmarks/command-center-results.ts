import assert from "node:assert/strict";
import { scoreMatch, tokenizeQuery } from "../paseo/packages/protocol/src/search/text-match.ts";
import type { CommandCenterContribution } from "../paseo/packages/app/src/command-center/contributions.ts";
import type { CommandCenterListMetrics } from "../paseo/packages/app/src/command-center/list-metrics.ts";
import {
  buildContributionSections,
  compareCommandCenterScores,
  CONTRIBUTION_SECTION_BAND,
  projectCommandCenterRows,
  type CommandCenterResult,
  type CommandCenterResultSection,
  type CommandCenterScore,
  type CommandCenterSearchFields,
} from "../paseo/packages/app/src/command-center/results.ts";

const VISIBLE_FIELD_RANK = 0;
const KEYWORD_FIELD_RANK = 1;
const FIELD_START_RANK = 0;
const WORD_START_RANK = 1;
const INSIDE_WORD_RANK = 2;
const SCATTERED_RANK = 3;

interface BaselineMutableSection {
  id: string;
  band: number;
  rank: number;
  title?: string;
  score?: CommandCenterScore;
  results: CommandCenterResult[];
}

function baselineScoreTokenInField(
  token: string,
  field: string,
  options?: { subsequence?: boolean },
): number | null {
  if (field.toLowerCase().startsWith(token)) return FIELD_START_RANK;
  const score = scoreMatch(token, field, options);
  if (!score) return null;
  if (score.tier <= 3) return WORD_START_RANK;
  if (score.tier === 4) return INSIDE_WORD_RANK;
  return SCATTERED_RANK;
}

function baselineBestFieldRank(
  token: string,
  fields: readonly string[],
  currentBest: number | null,
  options?: { subsequence?: boolean },
): number | null {
  let best = currentBest;
  for (const field of fields) {
    const rank = baselineScoreTokenInField(token, field, options);
    if (rank !== null && (best === null || rank < best)) {
      best = rank;
      if (best === FIELD_START_RANK) return best;
    }
  }
  return best;
}

function baselineScoreFieldsLeftEdge(
  tokens: readonly string[],
  visibleFields: readonly string[],
  hiddenFields: readonly string[] = [],
): number | null {
  let total = 0;
  for (const token of tokens) {
    let best = baselineBestFieldRank(token, visibleFields, null);
    if (best !== FIELD_START_RANK && hiddenFields.length > 0) {
      best = baselineBestFieldRank(token, hiddenFields, best, { subsequence: false });
    }
    if (best === null) return null;
    total += best;
  }
  return total;
}

function baselineScoreSearchFields(
  query: string,
  fields: CommandCenterSearchFields,
): CommandCenterScore | null {
  const tokens = tokenizeQuery(query);
  const visible = baselineScoreFieldsLeftEdge(tokens, fields.visible);
  if (visible !== null) return { fieldRank: VISIBLE_FIELD_RANK, matchRank: visible };
  if (fields.hidden.length === 0) return null;
  const matchRank = baselineScoreFieldsLeftEdge(tokens, fields.visible, fields.hidden);
  return matchRank !== null ? { fieldRank: KEYWORD_FIELD_RANK, matchRank } : null;
}

function baselineContributionSearchFields(
  contribution: CommandCenterContribution,
): CommandCenterSearchFields {
  const visible =
    contribution.presentation.kind === "action"
      ? [contribution.presentation.title, contribution.presentation.subtitle ?? ""]
      : [...contribution.presentation.path];
  return { visible, hidden: contribution.keywords };
}

function baselineCompareResultSections(
  left: CommandCenterResultSection,
  right: CommandCenterResultSection,
): number {
  if (left.band !== right.band) return left.band - right.band;
  if (left.score && right.score) {
    const delta = compareCommandCenterScores(left.score, right.score);
    if (delta !== 0) return delta;
  }
  return left.rank - right.rank || left.id.localeCompare(right.id);
}

function baselineResultScore(result: CommandCenterResult): CommandCenterScore | undefined {
  return result.kind === "contribution" ? result.score : undefined;
}

/** Exact pre-optimization implementation of buildContributionSections from results.ts. */
function baselineBuildContributionSections(
  contributions: readonly CommandCenterContribution[],
  query: string,
  options: { includeQueryOnly?: boolean; hideSectionTitle?: boolean } = {},
): CommandCenterResultSection[] {
  const groups = new Map<string, BaselineMutableSection>();
  const registryIndexById = new Map<string, number>();
  const hasQuery = Boolean(query.trim());

  for (const [index, contribution] of contributions.entries()) {
    if (contribution.visibility === "query" && !hasQuery && !options.includeQueryOnly) continue;
    let score: CommandCenterScore | undefined;
    if (hasQuery) {
      const matched = baselineScoreSearchFields(
        query,
        baselineContributionSearchFields(contribution),
      );
      if (!matched) continue;
      score = matched;
    }
    const existing = groups.get(contribution.group);
    const title =
      !options.hideSectionTitle && contribution.presentation.kind === "action"
        ? contribution.presentation.sectionTitle
        : undefined;
    const section = existing ?? {
      id: contribution.group,
      band: CONTRIBUTION_SECTION_BAND,
      rank: contribution.groupRank,
      title,
      results: [],
    };
    registryIndexById.set(contribution.id, index);
    section.results.push({
      kind: "contribution",
      id: contribution.id,
      contribution,
      score,
      run: contribution.run,
    });
    if (score && (!section.score || compareCommandCenterScores(score, section.score) < 0)) {
      section.score = score;
    }
    groups.set(contribution.group, section);
  }

  const sections = [...groups.values()];
  if (!hasQuery) return sections;

  for (const section of sections) {
    section.results.sort((left, right) => {
      const leftScore = baselineResultScore(left);
      const rightScore = baselineResultScore(right);
      const delta = leftScore && rightScore ? compareCommandCenterScores(leftScore, rightScore) : 0;
      if (delta !== 0) return delta;
      return (registryIndexById.get(left.id) ?? 0) - (registryIndexById.get(right.id) ?? 0);
    });
  }
  return sections.sort(baselineCompareResultSections);
}

const DESKTOP_METRICS: CommandCenterListMetrics = {
  singleLineRow: 32,
  twoLineRow: 46,
  threeLineRow: 62,
  sectionTitle: 32,
  sectionDivider: 17,
};

function baselineProjectCommandCenterRows(
  sections: readonly CommandCenterResultSection[],
  metrics: CommandCenterListMetrics = DESKTOP_METRICS,
) {
  const populated = sections
    .filter((section) => section.results.length > 0)
    .sort(baselineCompareResultSections);
  const rows: Array<
    | { kind: "section"; key: string; title?: string; divider: boolean; height: number }
    | { kind: "result"; key: string; result: CommandCenterResult; height: number }
  > = [];
  const selectableResults: CommandCenterResult[] = [];
  const rowIndexByResultId = new Map<string, number>();
  const offsets: number[] = [];
  let offset = 0;

  for (const [sectionIndex, section] of populated.entries()) {
    const divider = sectionIndex > 0;
    const sectionHeight =
      (divider ? metrics.sectionDivider : 0) + (section.title ? metrics.sectionTitle : 0);
    if (sectionHeight > 0) {
      offsets.push(offset);
      rows.push({
        kind: "section",
        key: `section:${section.id}`,
        title: section.title,
        divider,
        height: sectionHeight,
      });
      offset += sectionHeight;
    }
    for (const result of section.results) {
      const presentation =
        result.kind === "contribution" ? result.contribution.presentation : undefined;
      let lines: 1 | 2 | 3 = 1;
      if (result.kind === "workspace") {
        lines = result.matchedAgent ? 3 : 2;
      } else if (
        result.kind !== "file" &&
        presentation?.kind === "action" &&
        presentation.subtitle
      ) {
        lines = 2;
      }
      let height = metrics.singleLineRow;
      if (lines === 3) {
        height = metrics.threeLineRow;
      } else if (lines === 2) {
        height = metrics.twoLineRow;
      }
      offsets.push(offset);
      rowIndexByResultId.set(result.id, rows.length);
      rows.push({ kind: "result", key: result.id, result, height });
      selectableResults.push(result);
      offset += height;
    }
  }

  return { rows, selectableResults, rowIndexByResultId, offsets };
}

const VERBS = [
  "Open",
  "Toggle",
  "Switch",
  "Create",
  "Rename",
  "Delete",
  "Archive",
  "Pin",
  "Label",
  "Review",
  "Inspect",
  "Restart",
];
const NOUNS = [
  "Workspace",
  "Explorer",
  "Sidebar",
  "Terminal",
  "Changes",
  "Pull Request",
  "Auto Mode",
  "Design System",
  "Schedules",
  "Settings",
  "Theme",
  "Model",
];
const SUBTITLES = [
  "Review the working tree",
  "Switch active agent session",
  "Configure workspace preferences",
  "Manage recurring automation",
  undefined,
];
const KEYWORDS = [
  ["automation", "recurring", "cron"],
  ["permission", "approval", "access"],
  ["git", "diff", "working-tree"],
  ["litellm/anthropic/claude-haiku-latest", "model"],
  ["shell", "console", "pty"],
  ["hotkeys", "shortcuts", "keybindings"],
  [],
];

function noop() {
  return undefined;
}

function buildContributions(count: number, groupCount: number): CommandCenterContribution[] {
  const contributions: CommandCenterContribution[] = [];
  let state = 0x12345678;
  for (let i = 0; i < count; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const groupIdx = state % groupCount;
    const groupRank = groupIdx % 5; // Intentional rank ties across groups to exercise section id collation
    const verb = VERBS[(state >>> 5) % VERBS.length]!;
    const noun = NOUNS[(state >>> 10) % NOUNS.length]!;
    const subtitle = SUBTITLES[(state >>> 15) % SUBTITLES.length];
    const keywords = KEYWORDS[(state >>> 19) % KEYWORDS.length]!;
    const isChoice = (state & 3) === 0;
    const visibility = (state & 7) === 0 ? "query" : "always";
    const group = `group-${String(groupIdx).padStart(3, "0")}`;

    if (isChoice) {
      contributions.push({
        id: `choice:${i}`,
        group,
        groupRank,
        rank: i,
        keywords,
        visibility,
        run: noop,
        presentation: {
          kind: "choice",
          path: [verb, `${noun} ${i % 100}`],
          selected: false,
        },
      });
    } else {
      contributions.push({
        id: `action:${i}`,
        group,
        groupRank,
        rank: i,
        keywords,
        visibility,
        run: noop,
        presentation: {
          kind: "action",
          title: `${verb} ${noun} ${i % 100}`,
          subtitle,
          sectionTitle: `Section ${groupIdx}`,
        },
      });
    }
  }
  return contributions;
}

function measureMedian(runs: number, fn: () => unknown): number {
  fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

function formatSpeedup(baseMs: number, optMs: number): string {
  return `${(baseMs / Math.max(optMs, 1e-6)).toFixed(2)}x`;
}

interface Scenario {
  name: string;
  count: number;
  groupCount: number;
  query: string;
  runs: number;
  includeProjection?: boolean;
}

const scenarios: Scenario[] = [
  {
    name: "10k contributions, 2-token query ('open work')",
    count: 10_000,
    groupCount: 25,
    query: "open work",
    runs: 7,
  },
  {
    name: "50k contributions, 2-token query ('toggle side')",
    count: 50_000,
    groupCount: 60,
    query: "toggle side",
    runs: 5,
  },
  {
    name: "50k contributions, 3-token mixed visible+hidden ('rev work git')",
    count: 50_000,
    groupCount: 60,
    query: "rev work git",
    runs: 5,
  },
  {
    name: "100k contributions, 2-token query ('auto mode')",
    count: 100_000,
    groupCount: 100,
    query: "auto mode",
    runs: 5,
    includeProjection: true,
  },
  {
    name: "100k contributions, 3-token no-match-heavy ('lbl dsgn sys')",
    count: 100_000,
    groupCount: 100,
    query: "lbl dsgn sys",
    runs: 5,
  },
  {
    name: "100k contributions, 500 tied sections + projectCommandCenterRows ('open')",
    count: 100_000,
    groupCount: 500,
    query: "open",
    runs: 5,
    includeProjection: true,
  },
];

const metrics = DESKTOP_METRICS;

console.log("=== Command Center Results Benchmark ===");
for (const scenario of scenarios) {
  const contributions = buildContributions(scenario.count, scenario.groupCount);
  const expectedSections = baselineBuildContributionSections(contributions, scenario.query);
  const actualSections = buildContributionSections(contributions, scenario.query);
  assert.deepEqual(actualSections, expectedSections, `Section mismatch: ${scenario.name}`);

  const baseMs = measureMedian(scenario.runs, () =>
    baselineBuildContributionSections(contributions, scenario.query),
  );
  const optMs = measureMedian(scenario.runs, () =>
    buildContributionSections(contributions, scenario.query),
  );

  let matchedCount = 0;
  for (const s of actualSections) matchedCount += s.results.length;

  console.log(
    `${scenario.name}: baseline ${baseMs.toFixed(2)} ms -> optimized ${optMs.toFixed(2)} ms (${formatSpeedup(baseMs, optMs)}) [sections=${actualSections.length}, matched=${matchedCount}]`,
  );

  if (scenario.includeProjection) {
    const shuffled = actualSections.toReversed();
    const expectedProj = baselineProjectCommandCenterRows(shuffled, metrics);
    const actualProj = projectCommandCenterRows(shuffled, metrics);
    assert.deepEqual(actualProj, expectedProj, `Projection mismatch: ${scenario.name}`);

    const baseProjMs = measureMedian(scenario.runs, () =>
      baselineProjectCommandCenterRows(shuffled, metrics),
    );
    const optProjMs = measureMedian(scenario.runs, () =>
      projectCommandCenterRows(shuffled, metrics),
    );
    console.log(
      `  + projectCommandCenterRows (${shuffled.length} shuffled sections): baseline ${baseProjMs.toFixed(2)} ms -> optimized ${optProjMs.toFixed(2)} ms (${formatSpeedup(baseProjMs, optProjMs)}) [rows=${actualProj.rows.length}]`,
    );
  }
}

// Dedicated compareResultSections stress test: 5,000 shuffled sections with tied band/score/rank.
const tiedSections: CommandCenterResultSection[] = [];
for (let i = 0; i < 5_000; i += 1) {
  const id = `section-${String((i * 7919) % 5_000).padStart(4, "0")}`;
  tiedSections.push({
    id,
    band: CONTRIBUTION_SECTION_BAND,
    rank: 0,
    score: { fieldRank: 0, matchRank: 0 },
    title: id,
    results: [
      {
        kind: "file",
        id: `file:${i}`,
        filePath: `/src/${id}.ts`,
        title: `${id}.ts`,
        subtitle: "src",
        run: noop,
      },
    ],
  });
}
const expectedTiedProj = baselineProjectCommandCenterRows(tiedSections, metrics);
const actualTiedProj = projectCommandCenterRows(tiedSections, metrics);
assert.deepEqual(actualTiedProj, expectedTiedProj, "Projection mismatch: 5k tied sections");
const baseTiedMs = measureMedian(5, () => baselineProjectCommandCenterRows(tiedSections, metrics));
const optTiedMs = measureMedian(5, () => projectCommandCenterRows(tiedSections, metrics));
console.log(
  `projectCommandCenterRows (5k shuffled tied sections): baseline ${baseTiedMs.toFixed(2)} ms -> optimized ${optTiedMs.toFixed(2)} ms (${formatSpeedup(baseTiedMs, optTiedMs)}) [rows=${actualTiedProj.rows.length}]`,
);
