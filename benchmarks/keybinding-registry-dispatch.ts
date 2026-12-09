import assert from "node:assert/strict";
import { createActionRegistry, createActionScopeStore } from "../paseo/packages/app/src/actions";
import {
  matchesCombo,
  type KeyboardShortcutContext,
  type KeyboardShortcutInput,
} from "../paseo/packages/app/src/keyboard/internal/key-event";
import {
  byPrecedence,
  createKeybindingRegistry,
  displayKeysFor,
  type ConflictQueryOptions,
  type EffectiveKeybinding,
  type KeybindingConflict,
  type KeybindingInput,
  type RankedBinding,
} from "../paseo/packages/app/src/keyboard/internal/keybinding-registry";
import { isModifierKeyCode, type KeyCombo } from "../paseo/packages/app/src/keyboard/shortcut-string";
import {
  rankWhen,
  toWhenClauses,
  whenClausesOverlap,
  type When,
  type WhenClause,
} from "../paseo/packages/app/src/keyboard/internal/when";

// --- Exact pre-optimization baseline helpers ---

function baselineAcceptedKeys(combo: KeyCombo): Set<string> | null {
  if (combo.key === undefined) return null;
  const keys = new Set<string>([combo.key.toLowerCase()]);
  if (combo.shift === true && combo.shiftedKey !== undefined) {
    keys.add(combo.shiftedKey.toLowerCase());
  }
  return keys;
}

function baselineUsesCodeFallback(combo: KeyCombo): boolean {
  return combo.key === undefined || combo.alt === true || combo.codeFallback === true;
}

function baselineModifiersMatch(left: KeyCombo, right: KeyCombo, mac: boolean): boolean {
  const leftMeta = Boolean(left.meta || (mac && left.mod));
  const rightMeta = Boolean(right.meta || (mac && right.mod));
  const leftCtrl = Boolean(left.ctrl || (!mac && left.mod));
  const rightCtrl = Boolean(right.ctrl || (!mac && right.mod));
  return (
    leftMeta === rightMeta &&
    leftCtrl === rightCtrl &&
    Boolean(left.alt) === Boolean(right.alt) &&
    Boolean(left.shift) === Boolean(right.shift)
  );
}

function baselineIsDigitWildcardOverlap(leftCode: string, rightCode: string): boolean {
  if (leftCode === "Digit" && rightCode === "Digit") return true;
  if (leftCode === "Digit" && /^Digit[1-9]$/.test(rightCode)) return true;
  return rightCode === "Digit" && /^Digit[1-9]$/.test(leftCode);
}

function baselineKeysOverlap(left: KeyCombo, right: KeyCombo): boolean {
  if (baselineUsesCodeFallback(left) || baselineUsesCodeFallback(right)) return true;
  const leftKeys = baselineAcceptedKeys(left);
  const rightKeys = baselineAcceptedKeys(right);
  if (!leftKeys || !rightKeys) return true;
  return [...leftKeys].some((key) => rightKeys.has(key));
}

function baselineCombosOverlap(left: KeyCombo, right: KeyCombo, mac: boolean): boolean {
  if (!baselineModifiersMatch(left, right, mac)) return false;
  if (baselineIsDigitWildcardOverlap(left.code, right.code)) return true;
  return left.code === right.code && baselineKeysOverlap(left, right);
}

function baselineChordConflictKind(
  left: readonly KeyCombo[],
  right: readonly KeyCombo[],
  mac: boolean,
): "exact" | "prefix" | null {
  if (left.length === 0 || right.length === 0) return null;
  const shared = Math.min(left.length, right.length);
  for (let i = 0; i < shared; i += 1) {
    if (!baselineCombosOverlap(left[i], right[i], mac)) return null;
  }
  return left.length === right.length ? "exact" : "prefix";
}

function baselineWhenOnPlatform(
  when: When | undefined,
  mac: boolean,
  desktop: boolean | undefined,
): When {
  const clauses: WhenClause[] = [];
  for (const clause of toWhenClauses(when)) {
    if (clause.mac !== undefined && clause.mac !== mac) continue;
    if (desktop !== undefined && clause.desktop !== undefined && clause.desktop !== desktop) {
      continue;
    }
    clauses.push({ ...clause, mac, ...(desktop !== undefined ? { desktop } : {}) });
  }
  return clauses;
}

function baselineDetectConflict(
  left: EffectiveKeybinding,
  right: EffectiveKeybinding,
  options: ConflictQueryOptions | undefined,
): KeybindingConflict | null {
  if (left.id === right.id) return null;
  for (const mac of options?.mac !== undefined ? [options.mac] : [true, false]) {
    const kind = baselineChordConflictKind(left.parsedChord, right.parsedChord, mac);
    if (!kind) continue;
    const leftWhen = baselineWhenOnPlatform(left.when, mac, options?.desktop);
    const rightWhen = baselineWhenOnPlatform(right.when, mac, options?.desktop);
    if (whenClausesOverlap(leftWhen, rightWhen)) {
      return { binding: left, conflictingBinding: right, combo: left.combo, kind };
    }
  }
  return null;
}

function baselineGetConflicts(
  effectiveList: readonly EffectiveKeybinding[],
  options?: ConflictQueryOptions,
): KeybindingConflict[] {
  const conflicts: KeybindingConflict[] = [];
  for (let i = 0; i < effectiveList.length; i += 1) {
    for (let j = i + 1; j < effectiveList.length; j += 1) {
      const conflict = baselineDetectConflict(effectiveList[i], effectiveList[j], options);
      if (conflict) conflicts.push(conflict);
    }
  }
  return conflicts;
}

function baselineFindConflicts(
  effectiveList: readonly EffectiveKeybinding[],
  subject: EffectiveKeybinding,
  options?: ConflictQueryOptions,
): KeybindingConflict[] {
  const conflicts: KeybindingConflict[] = [];
  for (const candidate of effectiveList) {
    const conflict = baselineDetectConflict(subject, candidate, options);
    if (conflict) conflicts.push(conflict);
  }
  return conflicts;
}

function baselineDispatchStep0(
  effectiveList: readonly EffectiveKeybinding[],
  event: KeyboardShortcutInput,
  context: KeyboardShortcutContext,
  activeScopes: readonly string[],
  dispatchAction: (actionId: string) => boolean,
  canDispatch: (actionId: string) => boolean,
): EffectiveKeybinding | null {
  if (isModifierKeyCode(event.code)) return null;
  const candidates: Array<RankedBinding & { completes: boolean }> = [];
  for (const binding of effectiveList) {
    const combo = binding.parsedChord[0];
    if (!combo || !matchesCombo(combo, event, context.isMac)) continue;
    const rank = rankWhen(binding.when, context, activeScopes);
    if (rank === null) continue;
    const completes = binding.parsedChord.length === 1;
    if (completes || canDispatch(binding.actionId)) {
      candidates.push({ binding, rank, completes });
    }
  }
  for (const candidate of candidates.sort(byPrecedence)) {
    if (!candidate.completes) return null;
    if (dispatchAction(candidate.binding.actionId)) {
      return candidate.binding;
    }
  }
  return null;
}

// --- Synthetic workload builder ---

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
const MOD_PREFIXES = [
  "Mod+",
  "Mod+Shift+",
  "Mod+Alt+",
  "Ctrl+Shift+",
  "Alt+",
  "Alt+Shift+",
  "Ctrl+Alt+",
] as const;

function buildDataset(count: number): KeybindingInput[] {
  const inputs: KeybindingInput[] = [
    { id: "core-cmd-k", actionId: "paseo/command-center.toggle", combo: "Mod+K" },
    { id: "core-digit", actionId: "paseo/tab.select", combo: "Mod+Digit" },
    { id: "core-tab-3", actionId: "paseo/tab.pin", combo: "Mod+3" },
    { id: "core-chord", actionId: "paseo/chord.open", combo: "Mod+K J" },
    { id: "core-save", actionId: "paseo/file.save", combo: "Mod+S" },
    { id: "core-win-b", actionId: "paseo/sidebar.win", combo: "Ctrl+B", when: { mac: false } },
    { id: "core-mac-b", actionId: "paseo/sidebar.mac", combo: "Cmd+B", when: { mac: true } },
  ];
  for (let i = inputs.length; i < count; i += 1) {
    const mod = MOD_PREFIXES[i % MOD_PREFIXES.length];
    const key = LETTERS[Math.floor(i / MOD_PREFIXES.length) % LETTERS.length];
    const scope = `plugin/surface-${Math.floor(i / 4)}`;
    inputs.push({
      id: `plugin-binding-${i}`,
      actionId: `plugin/action-${i}`,
      combo: `${mod}${key}`,
      when: { scope },
    });
  }
  return inputs;
}

function makeKeyEvent(overrides: Partial<KeyboardShortcutInput>): KeyboardShortcutInput {
  return {
    key: "",
    code: "",
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    repeat: false,
    ...overrides,
  };
}

function formatRatio(baselineMs: number, optimizedMs: number): string {
  const ratio = baselineMs / Math.max(optimizedMs, 0.001);
  return `${ratio.toFixed(1)}x`;
}

// --- 1. Dispatch benchmark (2,000 bindings × 50,000 keydowns) ---
{
  const bindingCount = 2_000;
  const keydownCount = 50_000;
  const scopes = createActionScopeStore();
  const actions = createActionRegistry({ scopes });
  const registry = createKeybindingRegistry({ actions, scopes });

  const inputs = buildDataset(bindingCount);
  for (const id of [
    "paseo/command-center.toggle",
    "paseo/tab.select",
    "paseo/tab.pin",
    "paseo/file.save",
    "paseo/sidebar.mac",
  ]) {
    actions.registerAction({ id, title: id, run: () => {} });
  }
  registry.registerBindings(inputs);

  const effectiveList = registry.getBindings();
  const context: KeyboardShortcutContext = {
    isMac: true,
    usesDesktopBindings: true,
    focusScope: "message-input",
    commandCenterOpen: false,
  };
  const activeScopes = scopes.getActiveScopes();

  // Mix: 8/11 plain typing, 2/11 matching shortcuts (Cmd+S, Cmd+5 Digit wildcard), 1/11 unmatched modified key
  const events: KeyboardShortcutInput[] = [
    makeKeyEvent({ key: "a", code: "KeyA" }),
    makeKeyEvent({ key: "e", code: "KeyE" }),
    makeKeyEvent({ key: "t", code: "KeyT" }),
    makeKeyEvent({ key: " ", code: "Space" }),
    makeKeyEvent({ key: "n", code: "KeyN" }),
    makeKeyEvent({ key: "r", code: "KeyR" }),
    makeKeyEvent({ key: "i", code: "KeyI" }),
    makeKeyEvent({ key: "o", code: "KeyO" }),
    makeKeyEvent({ key: "s", code: "KeyS", metaKey: true }),
    makeKeyEvent({ key: "5", code: "Digit5", metaKey: true }),
    makeKeyEvent({ key: "z", code: "KeyZ", metaKey: true, altKey: true }),
  ];

  // Exact equivalence check across all sample events
  const canDispatch = (id: string) => actions.canDispatch(id);
  const dispatchAction = (id: string) => actions.dispatch(id);
  for (const event of events) {
    const base = baselineDispatchStep0(
      effectiveList,
      event,
      context,
      activeScopes,
      dispatchAction,
      canDispatch,
    );
    const opt = registry.dispatchKeyDown(event, context).binding;
    assert.equal(opt?.id ?? null, base?.id ?? null);
  }

  let baseHandled = 0;
  const baseStart = performance.now();
  for (let i = 0; i < keydownCount; i += 1) {
    const res = baselineDispatchStep0(
      effectiveList,
      events[i % events.length],
      context,
      activeScopes,
      dispatchAction,
      canDispatch,
    );
    if (res !== null) baseHandled += 1;
  }
  const baseMs = performance.now() - baseStart;

  let optHandled = 0;
  const optStart = performance.now();
  for (let i = 0; i < keydownCount; i += 1) {
    const res = registry.dispatchKeyDown(events[i % events.length], context);
    if (res.handled) optHandled += 1;
  }
  const optMs = performance.now() - optStart;

  assert.equal(optHandled, baseHandled);
  console.log(
    `dispatchKeyDown (${bindingCount} bindings, ${keydownCount} events): baseline ${baseMs.toFixed(3)} ms, optimized ${optMs.toFixed(3)} ms (${formatRatio(baseMs, optMs)})`,
  );
  registry.dispose();
}

// --- 2. getConflicts benchmark (2,000 bindings) ---
{
  const bindingCount = 2_000;
  const scopes = createActionScopeStore();
  const actions = createActionRegistry({ scopes });
  const registry = createKeybindingRegistry({ actions, scopes });
  registry.registerBindings(buildDataset(bindingCount));

  const effectiveList = registry.getBindings();
  const baseStart = performance.now();
  const baseConflicts = baselineGetConflicts(effectiveList, { mac: true });
  const baseMs = performance.now() - baseStart;

  const optStart = performance.now();
  const optConflicts = registry.getConflicts({ mac: true });
  const optMs = performance.now() - optStart;

  assert.deepEqual(
    optConflicts.map((c) => [c.binding.id, c.conflictingBinding.id, c.kind]),
    baseConflicts.map((c) => [c.binding.id, c.conflictingBinding.id, c.kind]),
  );
  console.log(
    `getConflicts (${bindingCount} bindings, ${optConflicts.length} conflicts): baseline ${baseMs.toFixed(3)} ms, optimized ${optMs.toFixed(3)} ms (${formatRatio(baseMs, optMs)})`,
  );
  registry.dispose();
}

// --- 3. findConflictsForBinding & checkCapture benchmark (5,000 bindings × 1,000 queries) ---
{
  const bindingCount = 5_000;
  const queryCount = 1_000;
  const scopes = createActionScopeStore();
  const actions = createActionRegistry({ scopes });
  const registry = createKeybindingRegistry({ actions, scopes });
  registry.registerBindings(buildDataset(bindingCount));

  const effectiveList = registry.getBindings();
  const queryIds = ["core-cmd-k", "core-digit", "core-tab-3", "core-save", "plugin-binding-4200"];
  const subjects = queryIds.map((id) => {
    const binding = registry.getBinding(id);
    assert(binding);
    return binding;
  });

  // Equivalence check
  for (let i = 0; i < queryIds.length; i += 1) {
    const base = baselineFindConflicts(effectiveList, subjects[i], { mac: true });
    const opt = registry.findConflictsForBinding(queryIds[i], { mac: true });
    assert.deepEqual(
      opt.map((c) => [c.conflictingBinding.id, c.kind]),
      base.map((c) => [c.conflictingBinding.id, c.kind]),
    );
  }

  let baseTotal = 0;
  const baseStart = performance.now();
  for (let i = 0; i < queryCount; i += 1) {
    baseTotal += baselineFindConflicts(effectiveList, subjects[i % subjects.length], { mac: true }).length;
  }
  const baseMs = performance.now() - baseStart;

  let optTotal = 0;
  const optStart = performance.now();
  for (let i = 0; i < queryCount; i += 1) {
    optTotal += registry.findConflictsForBinding(queryIds[i % queryIds.length], { mac: true }).length;
  }
  const optMs = performance.now() - optStart;

  assert.equal(optTotal, baseTotal);
  console.log(
    `findConflictsForBinding (${bindingCount} bindings, ${queryCount} queries): baseline ${baseMs.toFixed(3)} ms, optimized ${optMs.toFixed(3)} ms (${formatRatio(baseMs, optMs)})`,
  );

  // checkCapture baseline vs optimized
  const captureSubject: EffectiveKeybinding = {
    ...subjects[1],
    id: "core-save",
  };
  const baseCaptureStart = performance.now();
  let baseCaptureConflicts = 0;
  for (let i = 0; i < queryCount; i += 1) {
    baseCaptureConflicts += baselineFindConflicts(effectiveList, captureSubject, { mac: true }).length;
  }
  const baseCaptureMs = performance.now() - baseCaptureStart;

  const optCaptureStart = performance.now();
  let optCaptureConflicts = 0;
  for (let i = 0; i < queryCount; i += 1) {
    optCaptureConflicts += registry.checkCapture("core-save", "Mod+Digit", { mac: true }).conflicts.length;
  }
  const optCaptureMs = performance.now() - optCaptureStart;
  assert.equal(optCaptureConflicts, baseCaptureConflicts);
  console.log(
    `checkCapture (${bindingCount} bindings, ${queryCount} queries): baseline ${baseCaptureMs.toFixed(3)} ms, optimized ${optCaptureMs.toFixed(3)} ms (${formatRatio(baseCaptureMs, optCaptureMs)})`,
  );
  registry.dispose();
}

// --- 4. getDisplayKeys benchmark (5,000 bindings × 100,000 lookups) ---
{
  const bindingCount = 5_000;
  const lookupCount = 100_000;
  const scopes = createActionScopeStore();
  const actions = createActionRegistry({ scopes });
  const registry = createKeybindingRegistry({ actions, scopes });
  registry.registerBindings(buildDataset(bindingCount));

  const effectiveList = registry.getBindings();
  const platform = { isMac: true, usesDesktopBindings: true };
  const actionIds = [
    "paseo/command-center.toggle",
    "plugin/action-2500",
    "plugin/action-4999",
    "plugin/missing-action",
  ];

  for (const actionId of actionIds) {
    assert.deepEqual(
      registry.getDisplayKeys(actionId, platform),
      displayKeysFor(effectiveList, actionId, platform),
    );
  }

  let baseFound = 0;
  const baseStart = performance.now();
  for (let i = 0; i < lookupCount; i += 1) {
    if (displayKeysFor(effectiveList, actionIds[i % actionIds.length], platform) !== null) {
      baseFound += 1;
    }
  }
  const baseMs = performance.now() - baseStart;

  let optFound = 0;
  const optStart = performance.now();
  for (let i = 0; i < lookupCount; i += 1) {
    if (registry.getDisplayKeys(actionIds[i % actionIds.length], platform) !== null) {
      optFound += 1;
    }
  }
  const optMs = performance.now() - optStart;

  assert.equal(optFound, baseFound);
  console.log(
    `getDisplayKeys (${bindingCount} bindings, ${lookupCount} lookups): baseline ${baseMs.toFixed(3)} ms, optimized ${optMs.toFixed(3)} ms (${formatRatio(baseMs, optMs)})`,
  );
  registry.dispose();
}
