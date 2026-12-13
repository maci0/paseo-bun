import assert from "node:assert/strict";
import {
  DRAFT_STORE_VERSION,
  DraftStoreStateSchema,
  parsePersistedDraftEnvelope,
  type DraftRecord,
  type DraftStoreState,
} from "../paseo/packages/app/src/stores/draft-store/state.ts";

/** Exact pre-optimization `parsePersistedDraftEnvelope` baseline. */
function baselineParsePersistedDraftEnvelope(rawValue: string | null): DraftStoreState | null {
  if (!rawValue) {
    return null;
  }
  let parsedEnvelope: unknown;
  try {
    parsedEnvelope = JSON.parse(rawValue);
  } catch {
    return null;
  }
  if (
    typeof parsedEnvelope !== "object" ||
    parsedEnvelope === null ||
    !("version" in parsedEnvelope) ||
    parsedEnvelope.version !== DRAFT_STORE_VERSION ||
    !("state" in parsedEnvelope)
  ) {
    return null;
  }
  const parsedState = DraftStoreStateSchema.safeParse(parsedEnvelope.state);
  return parsedState.success ? parsedState.data : null;
}

function buildMixedRecord(index: number): DraftRecord {
  const lifecycle = index % 10 === 0 ? "sent" : index % 15 === 0 ? "abandoned" : "active";
  if (lifecycle !== "active") {
    return {
      input: { text: "", attachments: [] },
      lifecycle,
      updatedAt: 1_700_000_000_000 + index * 1000,
      version: 2,
    };
  }

  const attachments: DraftRecord["input"]["attachments"] = [];
  switch (index % 6) {
    case 0:
      attachments.push({
        kind: "image",
        metadata: {
          id: `img-${index}`,
          mimeType: "image/png",
          storageType: "desktop-file",
          storageKey: `/tmp/paseo/img-${index}.png`,
          fileName: `screenshot-${index}.png`,
          byteSize: 48_192 + index,
          createdAt: 1_700_000_000_000 + index,
        },
      });
      break;
    case 1:
      attachments.push({
        kind: "workspace_file",
        path: `packages/app/src/feature-${index % 20}.ts`,
        selection: { kind: "line_range", startLine: 10 + (index % 50), endLine: 40 + (index % 50) },
      });
      break;
    case 2:
      attachments.push({
        kind: "file",
        attachment: {
          type: "uploaded_file",
          id: `file-${index}`,
          fileName: `notes-${index}.md`,
          mimeType: "text/markdown",
          size: 1024 + index,
          path: `/tmp/paseo/notes-${index}.md`,
        },
      });
      break;
    case 3:
      attachments.push({
        kind: "github_pr",
        owner: "new-workspace-picker",
        item: {
          kind: "change_request",
          forge: "github",
          number: 100 + index,
          title: `Improve draft hydration #${index}`,
          url: `https://github.com/acme/repo/pull/${100 + index}`,
          state: "open",
          body: "Detailed PR description for benchmark.",
          labels: ["perf", "app"],
          baseRefName: "main",
          headRefName: `feat/opt-${index}`,
        },
      });
      break;
    case 4:
      attachments.push({
        kind: "plugin_resource",
        pluginId: "linear",
        sourceId: "issues",
        sourceTitle: "Linear issue",
        sourceIcon: index % 2 === 0 ? "CircleDot" : { svg: "<svg viewBox='0 0 16 16'/>" },
        item: {
          id: `lin-${index}`,
          identifier: `ENG-${1000 + index}`,
          title: `Optimize cross-tab sync ${index}`,
          subtitle: "In Progress",
          url: `https://linear.app/acme/issue/ENG-${1000 + index}`,
          text: `Linear issue ENG-${1000 + index}: Optimize cross-tab sync`,
          resourceType: "issue",
        },
      });
      break;
    case 5:
      attachments.push({
        kind: "agent_attachment",
        attachment: {
          type: "text",
          mimeType: "text/plain",
          contextKind: "chat_history",
          title: `Context ${index}`,
          text: `Queued context body for draft ${index}`,
          externalResource: {
            provider: "linear",
            providerLabel: "Linear",
            resourceType: "issue",
            id: `ext-${index}`,
            identifier: `ENG-${2000 + index}`,
            title: `Task ${index}`,
            url: `https://linear.app/acme/issue/ENG-${2000 + index}`,
          },
        },
      });
      break;
  }

  return {
    input: {
      text: `Draft message body for workspace tab ${index} with some realistic prompt text.`,
      attachments,
    },
    lifecycle: "active",
    updatedAt: 1_700_000_000_000 + index * 1000,
    version: 1 + (index % 5),
  };
}

function buildPluginAndAgentRecord(index: number): DraftRecord {
  const attachments: DraftRecord["input"]["attachments"] = [
    {
      kind: "plugin_resource",
      pluginId: "linear",
      sourceId: "issues",
      sourceTitle: "Linear issue",
      sourceIcon: { svg: "<svg viewBox='0 0 16 16'/>" },
      item: {
        id: `lin-${index}`,
        identifier: `ENG-${3000 + index}`,
        title: `Plugin attachment ${index}`,
        url: `https://linear.app/acme/issue/ENG-${3000 + index}`,
        text: `Plugin text ${index}`,
        resourceType: "issue",
      },
    },
    index % 2 === 0
      ? {
          kind: "agent_attachment",
          attachment: {
            type: "forge_change_request",
            mimeType: "application/paseo-forge-change-request",
            forge: "github",
            number: 500 + index,
            title: `PR ${index}`,
            url: `https://github.com/acme/repo/pull/${500 + index}`,
            body: "Review changes",
            baseRefName: "main",
            headRefName: `branch-${index}`,
          },
        }
      : {
          kind: "agent_attachment",
          attachment: {
            type: "review",
            mimeType: "application/paseo-review",
            cwd: "/workspace/repo",
            mode: "uncommitted",
            baseRef: null,
            comments: [
              {
                filePath: `src/file-${index}.ts`,
                side: "new",
                lineNumber: 42,
                body: "Check edge case",
                context: {
                  hunkHeader: "@@ -40,3 +40,4 @@",
                  targetLine: {
                    oldLineNumber: null,
                    newLineNumber: 42,
                    type: "add",
                    content: "+return parseDraftStoreState(state);",
                  },
                  lines: [
                    {
                      oldLineNumber: 41,
                      newLineNumber: 41,
                      type: "context",
                      content: " const state = envelope.state;",
                    },
                  ],
                },
              },
            ],
          },
        },
  ];

  return {
    input: {
      text: `Prompt with plugin and agent attachments #${index}`,
      attachments,
    },
    lifecycle: "active",
    updatedAt: 1_700_000_000_000 + index * 1000,
    version: 1,
  };
}

function buildEnvelopeJson(count: number, mode: "mixed" | "plugin_agent"): string {
  const drafts: Record<string, DraftRecord> = {};
  for (let i = 0; i < count; i += 1) {
    drafts[`workspace:server-1:ws-${String(i).padStart(4, "0")}`] =
      mode === "mixed" ? buildMixedRecord(i) : buildPluginAndAgentRecord(i);
  }
  const state: DraftStoreState = {
    drafts,
    createModalDraft: buildMixedRecord(0),
  };
  return JSON.stringify({
    version: DRAFT_STORE_VERSION,
    state,
  });
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

interface Scenario {
  name: string;
  count: number;
  mode: "mixed" | "plugin_agent";
  iterations: number;
  samples: number;
}

const scenarios: Scenario[] = [
  {
    name: "100 persisted drafts (mixed attachments)",
    count: 100,
    mode: "mixed",
    iterations: 20,
    samples: 7,
  },
  {
    name: "1,000 persisted drafts (mixed attachments)",
    count: 1_000,
    mode: "mixed",
    iterations: 5,
    samples: 7,
  },
  {
    name: "100 persisted drafts (plugin_resource + agent_attachment)",
    count: 100,
    mode: "plugin_agent",
    iterations: 15,
    samples: 7,
  },
  {
    name: "1,000 persisted drafts (plugin_resource + agent_attachment)",
    count: 1_000,
    mode: "plugin_agent",
    iterations: 3,
    samples: 7,
  },
];

console.log("App draft-store parsePersistedDraftEnvelope benchmark (baseline vs optimized)\n");

for (const scenario of scenarios) {
  const payload = buildEnvelopeJson(scenario.count, scenario.mode);
  const baselineResult = baselineParsePersistedDraftEnvelope(payload);
  const optimizedResult = parsePersistedDraftEnvelope(payload);

  assert.notEqual(baselineResult, null, `Baseline returned null for ${scenario.name}`);
  assert.deepEqual(
    optimizedResult,
    baselineResult,
    `Equivalence mismatch for scenario: ${scenario.name}`,
  );

  // Warmup
  for (let i = 0; i < 3; i += 1) {
    baselineParsePersistedDraftEnvelope(payload);
    parsePersistedDraftEnvelope(payload);
  }

  const baselineSamples: number[] = [];
  const optimizedSamples: number[] = [];

  const timeFn = (fn: typeof parsePersistedDraftEnvelope): number => {
    const start = performance.now();
    let count = 0;
    for (let i = 0; i < scenario.iterations; i += 1) {
      const parsed = fn(payload);
      if (parsed) count += 1;
    }
    const elapsed = performance.now() - start;
    assert.equal(count, scenario.iterations);
    return elapsed / scenario.iterations;
  };

  for (let s = 0; s < scenario.samples; s += 1) {
    if (s % 2 === 0) {
      baselineSamples.push(timeFn(baselineParsePersistedDraftEnvelope));
      optimizedSamples.push(timeFn(parsePersistedDraftEnvelope));
    } else {
      optimizedSamples.push(timeFn(parsePersistedDraftEnvelope));
      baselineSamples.push(timeFn(baselineParsePersistedDraftEnvelope));
    }
  }

  const baselineMs = median(baselineSamples);
  const optimizedMs = median(optimizedSamples);
  const speedup = baselineMs / Math.max(optimizedMs, 1e-6);

  console.log(
    `${scenario.name} (payload=${(payload.length / 1024).toFixed(1)} KiB): baseline=${baselineMs.toFixed(3)}ms optimized=${optimizedMs.toFixed(3)}ms speedup=${speedup.toFixed(2)}x`,
  );
}
