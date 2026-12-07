import type {
  ListeningV2Document,
  ListeningV2Interaction,
  ListeningV2OptionSet,
  ListeningV2ScoringRule,
  ListeningV2TaskGroup,
  ListeningV2VisualLabellingGroup,
} from '../../types/listeningV2.types';
import { deriveListeningV2Numbers } from './listeningV2Numbering.service';

export interface SetShortAnswerSlotCountResult {
  readonly doc: ListeningV2Document;
  readonly removedQuestionNumbers: readonly number[];
}

export interface SwitchVisualLabellingOptions {
  readonly createOptionSetId?: () => string;
}

let mutationSeq = 0;
const defaultOptionSetId = (): string => `opt_${Date.now().toString(36)}_${(++mutationSeq).toString(36)}`;

const SINGLE_LETTER_KEY_RE = /^[A-Z]$/i;
const DEFAULT_VL_INSTRUCTIONS_RE =
  /^Label\s+the\s+(?:map|plan|diagram)\s+below\.(?:\s+(?:Write\s+the\s+correct\s+letter(?:,\s*[A-Z]\s*[–-]\s*[A-Z])?\.?|Write\s+NO\s+MORE\s+THAN\s+[^.]+\.?))?$/i;
const DEFAULT_MS_INSTRUCTIONS_RE = /^Choose\s+(TWO|THREE)\s+letters((?:,\s*[A-Z]\s*[–-]\s*[A-Z])?\.?)$/i;

function buildDefaultVisualLabellingInstructions(
  visualKind: ListeningV2VisualLabellingGroup['visualKind'],
  presentation: ListeningV2VisualLabellingGroup['presentation'],
  optionSet?: ListeningV2OptionSet,
): string {
  if (presentation === 'text-entry') return `Label the ${visualKind} below.`;
  const first = optionSet?.items[0]?.label?.trim();
  const last = optionSet?.items[optionSet.items.length - 1]?.label?.trim();
  return first && last && optionSet && optionSet.items.length >= 2
    ? `Label the ${visualKind} below. Write the correct letter, ${first}–${last}.`
    : `Label the ${visualKind} below. Write the correct letter.`;
}

function pruneUnusedOptionSetsInDoc(
  optionSets: Readonly<Record<string, ListeningV2OptionSet>>,
  taskGroups: Readonly<Record<string, ListeningV2TaskGroup>>,
  interactions: Readonly<Record<string, ListeningV2Interaction>>,
): Record<string, ListeningV2OptionSet> {
  const used = new Set<string>();
  for (const group of Object.values(taskGroups)) {
    if ('optionSetId' in group && typeof group.optionSetId === 'string' && group.optionSetId) used.add(group.optionSetId);
    if (group.taskType === 'multiple-choice') {
      for (const item of group.items) if (item.optionSetId) used.add(item.optionSetId);
    }
    for (const intId of group.interactionIds) {
      const optId = interactions[intId]?.optionSetId;
      if (optId) used.add(optId);
    }
  }
  for (const interaction of Object.values(interactions)) {
    if (interaction.optionSetId) used.add(interaction.optionSetId);
  }
  const next: Record<string, ListeningV2OptionSet> = {};
  for (const [id, set] of Object.entries(optionSets)) {
    if (used.has(id)) next[id] = set;
  }
  return next;
}

const createDefaultVisualOptionSet = (optionSetId: string): ListeningV2OptionSet => ({
  optionSetId,
  title: 'Map Labels',
  items: [
    { label: 'A', text: 'Point A' },
    { label: 'B', text: 'Point B' },
    { label: 'C', text: 'Point C' },
    { label: 'D', text: 'Point D' },
  ],
});

export function switchVisualLabellingPresentation(
  doc: ListeningV2Document,
  taskGroupId: string,
  nextPresentation: ListeningV2VisualLabellingGroup['presentation'],
  options?: SwitchVisualLabellingOptions,
): ListeningV2Document {
  const group = doc.taskGroups[taskGroupId];
  if (!group || group.taskType !== 'visual-labelling' || group.presentation === nextPresentation) return doc;
  const trimmedInstr = group.instructions.trim();
  const shouldUpdateInstructions = trimmedInstr.length === 0 || DEFAULT_VL_INSTRUCTIONS_RE.test(trimmedInstr);

  if (nextPresentation === 'text-entry') {
    const nextInteractions: Record<string, ListeningV2Interaction> = { ...doc.interactions };
    for (const intId of group.interactionIds) {
      const existing = nextInteractions[intId];
      if (!existing || existing.taskGroupId !== taskGroupId) continue;
      const preserved = existing.scoringRule.acceptedAnswers
        .map((ans) => ans.trim())
        .filter((ans) => ans.length > 0 && !SINGLE_LETTER_KEY_RE.test(ans));
      const { optionSetId: _removedOptId, ...restInt } = existing;
      nextInteractions[intId] = {
        ...restInt,
        scoringRule: {
          ...existing.scoringRule,
          acceptedAnswers: preserved.length > 0 ? preserved : [''],
          allowThousandsNormalization: existing.scoringRule.allowThousandsNormalization ?? true,
          caseSensitive: existing.scoringRule.caseSensitive ?? false,
        },
      };
    }
    const { optionSetId: _removedGroupOpt, ...restGroup } = group;
    const nextTaskGroups: Record<string, ListeningV2TaskGroup> = {
      ...doc.taskGroups,
      [taskGroupId]: {
        ...restGroup,
        presentation: 'text-entry',
        instructions: shouldUpdateInstructions
          ? buildDefaultVisualLabellingInstructions(group.visualKind, 'text-entry')
          : group.instructions,
      },
    };
    return {
      ...doc,
      taskGroups: nextTaskGroups,
      interactions: nextInteractions,
      optionSets: pruneUnusedOptionSetsInDoc(doc.optionSets, nextTaskGroups, nextInteractions),
    };
  }

  const existingOptSet = group.optionSetId && doc.optionSets[group.optionSetId] ? doc.optionSets[group.optionSetId] : undefined;
  const optionSetId = existingOptSet ? existingOptSet.optionSetId : (options?.createOptionSetId ?? defaultOptionSetId)();
  const targetOptSet = existingOptSet ?? createDefaultVisualOptionSet(optionSetId);

  const canonicalByUpper = new Map<string, string>();
  for (const item of targetOptSet.items) {
    const upper = item.label.trim().toUpperCase();
    if (upper && !canonicalByUpper.has(upper)) canonicalByUpper.set(upper, item.label);
  }

  const nextInteractions: Record<string, ListeningV2Interaction> = { ...doc.interactions };
  for (const intId of group.interactionIds) {
    const existing = nextInteractions[intId];
    if (!existing || existing.taskGroupId !== taskGroupId) continue;
    const matchingKeys = Array.from(
      new Set(
        existing.scoringRule.acceptedAnswers
          .map((ans) => canonicalByUpper.get(ans.trim().toUpperCase()) ?? null)
          .filter((ans): ans is string => Boolean(ans)),
      ),
    );
    nextInteractions[intId] = {
      ...existing,
      optionSetId,
      scoringRule: { ...existing.scoringRule, acceptedAnswers: matchingKeys },
    };
  }

  return {
    ...doc,
    optionSets: existingOptSet ? doc.optionSets : { ...doc.optionSets, [optionSetId]: targetOptSet },
    interactions: nextInteractions,
    taskGroups: {
      ...doc.taskGroups,
      [taskGroupId]: {
        ...group,
        presentation: nextPresentation,
        optionSetId,
        instructions: shouldUpdateInstructions
          ? buildDefaultVisualLabellingInstructions(group.visualKind, nextPresentation, targetOptSet)
          : group.instructions,
      },
    },
  };
}

export function setShortAnswerSlotCount(
  doc: ListeningV2Document,
  taskGroupId: string,
  interactionId: string,
  nextSlotCount: 1 | 2 | 3,
): SetShortAnswerSlotCountResult {
  const group = doc.taskGroups[taskGroupId];
  const existingInt = doc.interactions[interactionId];
  if (
    !group ||
    group.taskType !== 'short-answer' ||
    !existingInt ||
    existingInt.taskGroupId !== taskGroupId ||
    !group.interactionIds.includes(interactionId)
  ) {
    return { doc, removedQuestionNumbers: [] };
  }
  const targetItem = group.items.find((item) => item.interactionId === interactionId);
  if (!targetItem || targetItem.slotCount === nextSlotCount) return { doc, removedQuestionNumbers: [] };

  const prevSlotCount = targetItem.slotCount;
  const beforeNumbers = deriveListeningV2Numbers(doc).byInteractionId[interactionId]?.numbers ?? [];
  const removedQuestionNumbers = nextSlotCount < prevSlotCount ? beforeNumbers.slice(nextSlotCount) : [];

  const { caseSensitive, allowThousandsNormalization } = existingInt.scoringRule;
  const sharedFlags = {
    ...(caseSensitive !== undefined ? { caseSensitive } : {}),
    ...(allowThousandsNormalization !== undefined ? { allowThousandsNormalization } : {}),
  };

  let nextScoringRule: ListeningV2ScoringRule;
  if (nextSlotCount === 1) {
    const firstPool = (existingInt.scoringRule.acceptedAnswerGroups?.[0] ?? []).map((ans) => ans.trim()).filter(Boolean);
    nextScoringRule = { acceptedAnswers: firstPool.length > 0 ? firstPool : [''], ...sharedFlags };
  } else if (prevSlotCount === 1) {
    const carried = existingInt.scoringRule.acceptedAnswers.map((ans) => ans.trim()).filter(Boolean);
    nextScoringRule = {
      acceptedAnswers: [],
      acceptedAnswerGroups: [carried, ...Array.from({ length: nextSlotCount - 1 }, () => [] as string[])],
      ...sharedFlags,
    };
  } else {
    const existingGroups = existingInt.scoringRule.acceptedAnswerGroups ?? [];
    nextScoringRule = {
      acceptedAnswers: [],
      acceptedAnswerGroups: Array.from({ length: nextSlotCount }, (_, idx) =>
        idx < existingGroups.length ? [...existingGroups[idx]!] : [],
      ),
      ...sharedFlags,
    };
  }

  const nextItems = group.items.map((item) =>
    item.interactionId === interactionId ? { ...item, slotCount: nextSlotCount } : item,
  );
  return {
    removedQuestionNumbers,
    doc: {
      ...doc,
      interactions: { ...doc.interactions, [interactionId]: { ...existingInt, scoringRule: nextScoringRule } },
      taskGroups: {
        ...doc.taskGroups,
        [taskGroupId]: {
          ...group,
          mode: nextItems.some((item) => item.slotCount > 1) ? 'multi-slot' : 'single',
          items: nextItems,
        },
      },
    },
  };
}

export function setMultipleSelectLimit(
  doc: ListeningV2Document,
  taskGroupId: string,
  nextLimit: 2 | 3,
): ListeningV2Document {
  const group = doc.taskGroups[taskGroupId];
  if (!group || group.taskType !== 'multiple-select' || group.selectionLimit === nextLimit) return doc;

  const word = nextLimit === 3 ? 'THREE' : 'TWO';
  const trimmedInstructions = group.instructions.trim();
  let nextInstructions = group.instructions;
  if (!trimmedInstructions) {
    const optSet = doc.optionSets[group.optionSetId];
    const first = optSet?.items[0]?.label?.trim();
    const last = optSet?.items[optSet.items.length - 1]?.label?.trim();
    nextInstructions =
      first && last && optSet && optSet.items.length >= 2
        ? `Choose ${word} letters, ${first}–${last}.`
        : `Choose ${word} letters.`;
  } else if (DEFAULT_MS_INSTRUCTIONS_RE.test(trimmedInstructions)) {
    nextInstructions = trimmedInstructions.replace(
      DEFAULT_MS_INSTRUCTIONS_RE,
      (_match, _prevWord, suffix: string) => `Choose ${word} letters${suffix}`,
    );
  }

  return {
    ...doc,
    taskGroups: { ...doc.taskGroups, [taskGroupId]: { ...group, selectionLimit: nextLimit, instructions: nextInstructions } },
  };
}
