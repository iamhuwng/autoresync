import type { ListeningV2ScoringRule } from '../../../types/listeningV2.types';
import type { ListeningV2CanonicalTaskType, ListeningV2WordLimitRule } from '../../../types/listeningV2Taxonomy';
import { expandOptionalParentheticals, normalizeListeningAnswerText } from '../listeningV2TextNormalization';
import { findOptionReuseConflicts } from '../listeningV2OptionReuse';
import { detectUnsplitAlternativeReview, sanitizeStudentPlainText } from './listeningV2ImportTextHygiene';
import type {
  ListeningV2ImportAnswerEntry,
  ListeningV2ImportAnswerReviewItem,
  ListeningV2ImportIssue,
} from './listeningV2Import.types';

export interface ListeningV2ImportAnswerOwner {
  readonly ownerKey: string;
  readonly path: string;
  readonly groupPath: string;
  readonly taskType: ListeningV2CanonicalTaskType;
  readonly questionNumbers: readonly number[];
  readonly kind: 'text-single' | 'text-multi-slot' | 'option-single' | 'option-multi-select';
  readonly optionLabels?: ReadonlySet<string>;
  readonly allowReuse?: boolean;
  readonly selectionLimit?: 2 | 3;
  readonly wordLimitRule?: ListeningV2WordLimitRule;
}

/** Two-tier answer compilation result (§3.3 v3.1): never blocks the import. */
export interface ListeningV2AnswerCompileResult {
  readonly ok: true;
  readonly rulesByOwnerKey: Readonly<Record<string, ListeningV2ScoringRule>>;
  readonly missingCount: number;
  readonly answerReviews: readonly ListeningV2ImportAnswerReviewItem[];
  readonly warnings: readonly ListeningV2ImportIssue[];
}

interface IndexedKeyEntry {
  readonly canonicalKey: string;
  readonly start: number;
  readonly end: number;
  readonly entry: ListeningV2ImportAnswerEntry;
}

interface CompileState {
  readonly rulesByOwnerKey: Record<string, ListeningV2ScoringRule>;
  readonly answerReviews: ListeningV2ImportAnswerReviewItem[];
  readonly nonReusableEntriesByGroup: Map<
    string,
    Array<{ readonly ownerKey: string; readonly questionNumber: number; readonly label: string; readonly raw?: string }>
  >;
}

const RANGE_KEY_PATTERN = /^(\d+)\s*[-–—]\s*(\d+)$/;
const SINGLE_KEY_PATTERN = /^(\d+)$/;

function parseKeyRange(key: string): { start: number; end: number; canonicalKey: string } | null {
  const single = SINGLE_KEY_PATTERN.exec(key);
  if (single) { const n = Number(single[1]); return Number.isSafeInteger(n) && n >= 1 && n <= 40 ? { start: n, end: n, canonicalKey: String(n) } : null; }
  const range = RANGE_KEY_PATTERN.exec(key);
  if (range) {
    const [start, end] = [Number(range[1]), Number(range[2])];
    if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 1 && end >= start && end <= 40) {
      return { start, end, canonicalKey: start === end ? String(start) : `${start}-${end}` };
    }
  }
  return null;
}

function cleanStrings(list: readonly string[] | undefined): string[] {
  if (!list) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const trimmed = sanitizeStudentPlainText(raw);
    if (!trimmed) continue;
    const norm = normalizeListeningAnswerText(trimmed) || trimmed.toLowerCase();
    if (!seen.has(norm)) { seen.add(norm); out.push(trimmed); }
  }
  return out;
}

function hasDistinctRepresentativeMatching(groups: readonly (readonly string[])[]): boolean {
  const normalizedSets = groups.map((group) => {
    const set = new Set<string>();
    for (const raw of group) {
      for (const variant of expandOptionalParentheticals(raw).variants) {
        const norm = normalizeListeningAnswerText(variant);
        if (norm) set.add(norm);
      }
    }
    return Array.from(set);
  });
  const used = new Set<string>();
  const backtrack = (index: number): boolean => {
    if (index === normalizedSets.length) return true;
    for (const candidate of normalizedSets[index]!) {
      if (used.has(candidate)) continue;
      used.add(candidate);
      if (backtrack(index + 1)) return true;
      used.delete(candidate);
    }
    return false;
  };
  return backtrack(0);
}

function clearWithReview(state: CompileState, owner: ListeningV2ImportAnswerOwner, code: string, message: string, raw?: string): void {
  state.rulesByOwnerKey[owner.ownerKey] = { acceptedAnswers: [] };
  state.answerReviews.push({ ownerKey: owner.ownerKey, questionNumbers: owner.questionNumbers, code, message, ...(raw ? { raw } : {}) });
}

function compileSingleOptionOwner(owner: ListeningV2ImportAnswerOwner, meta: IndexedKeyEntry, state: CompileState): void {
  const first = owner.questionNumbers[0]!;
  const raw = meta.entry.raw?.trim() || undefined;
  if (meta.entry.groups !== undefined) {
    clearWithReview(state, owner, 'unexpected_groups_field', `Q${first}: single-option question cannot use "groups"; provide one option label.`, raw);
    return;
  }
  const accepted = Array.from(new Set(cleanStrings(meta.entry.accepted).map((v) => v.toUpperCase())));
  if (accepted.length === 0) {
    if (raw) clearWithReview(state, owner, 'missing_structured_answer', `Q${first}: answer key provides "raw" text without a structured option label.`, raw);
    else state.rulesByOwnerKey[owner.ownerKey] = { acceptedAnswers: [] };
    return;
  }
  if (accepted.length > 1) {
    clearWithReview(state, owner, 'single_option_expected', `Q${first} (${owner.taskType}): requires 1 option label (found ${accepted.length}).`, raw);
    return;
  }
  const label = accepted[0]!;
  if (owner.optionLabels && !owner.optionLabels.has(label)) {
    clearWithReview(state, owner, 'unknown_option_answer', `Q${first}: answer "${label}" is not in the group's option bank.`, raw);
    return;
  }
  if (owner.allowReuse === false) {
    let entries = state.nonReusableEntriesByGroup.get(owner.groupPath);
    if (!entries) {
      entries = [];
      state.nonReusableEntriesByGroup.set(owner.groupPath, entries);
    }
    entries.push({ ownerKey: owner.ownerKey, questionNumber: first, label, raw });
  }
  state.rulesByOwnerKey[owner.ownerKey] = { acceptedAnswers: [label] };
}

function compileMultiSelectOwner(
  owner: ListeningV2ImportAnswerOwner,
  boundRange: IndexedKeyEntry | undefined,
  byNumber: Map<number, IndexedKeyEntry>,
  state: CompileState,
): void {
  const first = owner.questionNumbers[0]!;
  const last = owner.questionNumbers[owner.questionNumbers.length - 1]!;
  const limit = owner.selectionLimit ?? 2;
  const rawLabels: string[] = [];
  const rawDiag = boundRange?.entry.raw?.trim() || undefined;

  if (boundRange) {
    if (boundRange.entry.groups !== undefined) {
      clearWithReview(state, owner, 'unexpected_groups_field', `Q${first}-${last}: multiple-select cannot use "groups"; provide option labels in "accepted".`, rawDiag);
      return;
    }
    const cleaned = cleanStrings(boundRange.entry.accepted).map((v) => v.toUpperCase());
    if (cleaned.length === 0) {
      if (rawDiag) clearWithReview(state, owner, 'missing_structured_answer', `Q${first}-${last}: answer key provides "raw" without structured option labels.`, rawDiag);
      else state.rulesByOwnerKey[owner.ownerKey] = { acceptedAnswers: [] };
      return;
    }
    rawLabels.push(...cleaned);
  } else {
    for (const q of owner.questionNumbers) {
      const entry = byNumber.get(q)!.entry;
      if (entry.groups !== undefined) {
        clearWithReview(state, owner, 'unexpected_groups_field', `Q${first}-${last}: multiple-select key "${q}" cannot use "groups".`, entry.raw);
        return;
      }
      const vals = cleanStrings(entry.accepted).map((v) => v.toUpperCase());
      if (vals.length !== 1) {
        clearWithReview(state, owner, 'invalid_multislot_individual_entry', `Q${first}-${last}: individual key "${q}" must contain exactly 1 option label.`, entry.raw);
        return;
      }
      rawLabels.push(vals[0]!);
    }
  }
  const uniqueLabels = Array.from(new Set(rawLabels));
  if (rawLabels.length !== uniqueLabels.length || uniqueLabels.length !== limit) {
    clearWithReview(state, owner, 'multi_select_answer_count_mismatch', `Q${first}-${last}: multiple-select requires ${limit} unique option labels (found ${uniqueLabels.length}).`, rawDiag);
    return;
  }
  const unknown = uniqueLabels.find((label) => owner.optionLabels && !owner.optionLabels.has(label));
  if (unknown) {
    clearWithReview(state, owner, 'unknown_option_answer', `Q${first}-${last}: answer "${unknown}" is not in the option bank.`, rawDiag);
    return;
  }
  state.rulesByOwnerKey[owner.ownerKey] = { acceptedAnswers: uniqueLabels };
}

function compileMultiSlotShortAnswerOwner(
  owner: ListeningV2ImportAnswerOwner,
  boundRange: IndexedKeyEntry | undefined,
  byNumber: Map<number, IndexedKeyEntry>,
  state: CompileState,
): void {
  const first = owner.questionNumbers[0]!;
  const last = owner.questionNumbers[owner.questionNumbers.length - 1]!;
  const slotCount = owner.questionNumbers.length;
  const rawDiag = boundRange?.entry.raw?.trim() || undefined;
  let compiledGroups: string[][];
  if (boundRange) {
    const entry = boundRange.entry;
    if (!entry.groups) {
      if (!rawDiag && (!entry.accepted || entry.accepted.length === 0)) { state.rulesByOwnerKey[owner.ownerKey] = { acceptedAnswers: [] }; return; }
      clearWithReview(state, owner, 'missing_short_answer_groups', `Q${first}-${last}: multi-slot short-answer requires "groups" (${slotCount} synonym arrays).`, rawDiag);
      return;
    }
    compiledGroups = entry.groups.map((g) => cleanStrings(g));
  } else {
    compiledGroups = owner.questionNumbers.map((q) => cleanStrings(byNumber.get(q)!.entry.accepted));
  }
  if (compiledGroups.length !== slotCount || compiledGroups.some((g) => g.length === 0)) {
    clearWithReview(state, owner, 'multi_slot_group_mismatch', `Q${first}-${last}: requires ${slotCount} non-empty synonym groups.`, rawDiag);
    return;
  }
  if (!hasDistinctRepresentativeMatching(compiledGroups)) {
    clearWithReview(state, owner, 'duplicate_multislot_synonym_groups', `Q${first}-${last}: synonym groups cannot be satisfied by ${slotCount} distinct normalized answers.`, rawDiag);
    return;
  }
  state.rulesByOwnerKey[owner.ownerKey] = { acceptedAnswers: [], acceptedAnswerGroups: compiledGroups };
  const unsplit = detectUnsplitAlternativeReview({ ownerKey: owner.ownerKey, questionNumbers: owner.questionNumbers, answers: compiledGroups.flat(), wordLimitRule: owner.wordLimitRule, raw: rawDiag });
  if (unsplit) state.answerReviews.push(unsplit);
}

/** Compiles structured IR `answerKey` entries onto single-owner scored slots (§3.3 Two-Tier Policy). */
export function compileListeningV2ImportAnswers(
  owners: readonly ListeningV2ImportAnswerOwner[],
  answerKey: Readonly<Record<string, ListeningV2ImportAnswerEntry>>,
): ListeningV2AnswerCompileResult {
  const warnings: ListeningV2ImportIssue[] = [];
  const state: CompileState = { rulesByOwnerKey: {}, answerReviews: [], nonReusableEntriesByGroup: new Map() };
  const keyMeta = new Map<string, IndexedKeyEntry>();
  const duplicateCanonicalKeys = new Set<string>();

  for (const [rawKey, entry] of Object.entries(answerKey)) {
    const parsed = parseKeyRange(rawKey.trim());
    if (!parsed) {
      warnings.push({ path: `$.answerKey["${rawKey}"]`, code: 'invalid_answer_key_format', message: `Ignored malformed answer key "${rawKey}" (expected "21" or "11-12").`, severity: 'warning' });
      continue;
    }
    if (keyMeta.has(parsed.canonicalKey) || duplicateCanonicalKeys.has(parsed.canonicalKey)) {
      duplicateCanonicalKeys.add(parsed.canonicalKey);
      keyMeta.delete(parsed.canonicalKey);
      continue;
    }
    keyMeta.set(parsed.canonicalKey, { ...parsed, entry });
  }

  const consumedKeys = new Set<string>();
  for (const owner of owners) {
    const first = owner.questionNumbers[0]!;
    const last = owner.questionNumbers[owner.questionNumbers.length - 1]!;
    const isMulti = owner.questionNumbers.length > 1;
    const ownerCanonical = isMulti ? `${first}-${last}` : String(first);

    if (duplicateCanonicalKeys.has(ownerCanonical) || owner.questionNumbers.some((q) => duplicateCanonicalKeys.has(String(q)))) {
      clearWithReview(state, owner, 'duplicate_answer_key', `Q${ownerCanonical}: duplicate canonical answer keys found; cleared for review.`);
      continue;
    }

    const matchingRanges: IndexedKeyEntry[] = [];
    const byNumber = new Map<number, IndexedKeyEntry>();
    const conflicts: IndexedKeyEntry[] = [];
    for (const meta of keyMeta.values()) {
      if (!(meta.start <= last && meta.end >= first)) continue;
      if (meta.start === meta.end) byNumber.set(meta.start, meta);
      else if (isMulti && meta.start === first && meta.end === last) matchingRanges.push(meta);
      else conflicts.push(meta);
    }

    if (conflicts.length > 0 || matchingRanges.length > 1) {
      for (const c of [...conflicts, ...matchingRanges]) consumedKeys.add(c.canonicalKey);
      clearWithReview(state, owner, 'overlapping_answer_key', `Q${ownerCanonical}: conflicting or overlapping answer keys; cleared for review.`);
      continue;
    }
    if (matchingRanges.length === 1 && byNumber.size > 0) {
      consumedKeys.add(matchingRanges[0]!.canonicalKey);
      for (const m of byNumber.values()) consumedKeys.add(m.canonicalKey);
      clearWithReview(state, owner, 'overlapping_answer_key', `Q${first}-${last}: cannot combine range key "${matchingRanges[0]!.canonicalKey}" with individual key(s); cleared for review.`);
      continue;
    }
    const allIndividualsCovered = isMulti && owner.questionNumbers.every((q) => byNumber.has(q));
    if (isMulti && matchingRanges.length === 0 && byNumber.size > 0 && !allIndividualsCovered) {
      for (const m of byNumber.values()) consumedKeys.add(m.canonicalKey);
      clearWithReview(state, owner, 'partial_multislot_answer_key', `Q${first}-${last}: partial multi-slot answer keys supplied; cleared for review.`);
      continue;
    }

    const boundRange = matchingRanges[0];
    if (boundRange) consumedKeys.add(boundRange.canonicalKey);
    for (const m of byNumber.values()) consumedKeys.add(m.canonicalKey);

    if (!boundRange && byNumber.size === 0) {
      state.rulesByOwnerKey[owner.ownerKey] = { acceptedAnswers: [] };
      continue;
    }

    if (owner.kind === 'text-single') {
      const meta = byNumber.get(first)!;
      const rawDiag = meta.entry.raw?.trim() || undefined;
      if (meta.entry.groups !== undefined) {
        clearWithReview(state, owner, 'unexpected_groups_field', `Q${first}: single-slot text question cannot use "groups"; provide "accepted".`, rawDiag);
        continue;
      }
      const accepted = cleanStrings(meta.entry.accepted);
      if (accepted.length === 0) {
        if (rawDiag) clearWithReview(state, owner, 'missing_structured_answer', `Q${first}: answer key provides "raw" text without structured "accepted" answers.`, rawDiag);
        else state.rulesByOwnerKey[owner.ownerKey] = { acceptedAnswers: [] };
      } else {
        state.rulesByOwnerKey[owner.ownerKey] = { acceptedAnswers: accepted };
        const unsplit = detectUnsplitAlternativeReview({ ownerKey: owner.ownerKey, questionNumbers: owner.questionNumbers, answers: accepted, wordLimitRule: owner.wordLimitRule, raw: rawDiag });
        if (unsplit) state.answerReviews.push(unsplit);
      }
    } else if (owner.kind === 'option-single') {
      compileSingleOptionOwner(owner, byNumber.get(first)!, state);
    } else if (owner.kind === 'option-multi-select') {
      compileMultiSelectOwner(owner, boundRange, byNumber, state);
    } else {
      compileMultiSlotShortAnswerOwner(owner, boundRange, byNumber, state);
    }
  }

  // Check non-reusable option groups via shared bipartite conflict detector; KEEP AI keys for Studio resolution.
  for (const entries of state.nonReusableEntriesByGroup.values()) {
    const conflict = findOptionReuseConflicts(
      entries.map((entry) => ({ id: entry.ownerKey, acceptedLabels: [entry.label] })),
    );
    if (!conflict.hasConflict) continue;
    const byKey = new Map(entries.map((entry) => [entry.ownerKey, entry]));
    for (const comp of conflict.components) {
      const compEntries = comp.ids
        .map((id) => byKey.get(id))
        .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined);
      for (const entry of compEntries) {
        const peerQs = compEntries
          .filter((other) => other.ownerKey !== entry.ownerKey)
          .map((other) => `Q${other.questionNumber}`)
          .join(', ');
        state.answerReviews.push({
          ownerKey: entry.ownerKey,
          questionNumbers: [entry.questionNumber],
          code: 'duplicate_non_reusable_option_answer',
          message: `Q${entry.questionNumber}: option "${entry.label}" conflicts with ${peerQs} while allowReuse is false (kept for review — re-key or enable Allow reuse in Studio).`,
          ...(entry.raw ? { raw: entry.raw } : {}),
        });
      }
    }
  }

  for (const key of keyMeta.keys()) {
    if (!consumedKeys.has(key)) {
      warnings.push({ path: `$.answerKey["${key}"]`, code: 'unbound_answer_key', message: `Answer key "${key}" did not match any question in the imported parts.`, severity: 'warning' });
    }
  }

  let missingCount = 0;
  for (const owner of owners) {
    const rule = state.rulesByOwnerKey[owner.ownerKey];
    if (!rule?.acceptedAnswers?.length && !rule?.acceptedAnswerGroups?.length) missingCount += 1;
  }

  return { ok: true, rulesByOwnerKey: state.rulesByOwnerKey, missingCount, answerReviews: state.answerReviews, warnings };
}
