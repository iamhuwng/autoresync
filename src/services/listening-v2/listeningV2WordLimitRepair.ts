import {
  isTextEntryTaskGroup,
  type ListeningV2Document,
  type ListeningV2TaskGroup,
} from '../../types/listeningV2.types';
import {
  LISTENING_V2_WORD_LIMIT_SPECS,
  type ListeningV2WordLimitRule,
} from '../../types/listeningV2Taxonomy';
import { getInteractionSlotCount } from './listeningV2Numbering.service';
import {
  expandOptionalParentheticals,
  normalizeWhitespace,
  satisfiesListeningWordLimit,
  tokenizeIeltsAnswer,
} from './listeningV2TextNormalization';

export interface ListeningV2TrimWordLimitChange {
  readonly poolIndex?: number;
  readonly before: string;
  readonly after: string;
}

export interface ListeningV2TrimWordLimitPreview {
  readonly taskGroupId: string;
  readonly interactionId: string;
  readonly rule: ListeningV2WordLimitRule;
  readonly canApply: boolean;
  readonly changes: readonly ListeningV2TrimWordLimitChange[];
  readonly nextAcceptedAnswers?: readonly string[];
  readonly nextAcceptedAnswerGroups?: readonly (readonly string[])[];
}

export interface ListeningV2RaiseWordLimitPreview {
  readonly taskGroupId: string;
  readonly currentRule: ListeningV2WordLimitRule;
  readonly nextRule: ListeningV2WordLimitRule;
  readonly nextInstructionText: string;
  readonly updatesInstructions: boolean;
  readonly nextInstructions?: string;
}

const ORDERED_WORD_LIMIT_RULES: readonly ListeningV2WordLimitRule[] = [
  'number-only',
  'one-word-only',
  'one-word-and-or-number',
  'two-words-only',
  'two-words-and-or-number',
  'three-words-only',
  'three-words-and-or-number',
];

function isRuleStrictlyLooser(
  candidate: ListeningV2WordLimitRule,
  current: ListeningV2WordLimitRule,
): boolean {
  if (candidate === current) return false;
  const candSpec = LISTENING_V2_WORD_LIMIT_SPECS[candidate];
  const currSpec = LISTENING_V2_WORD_LIMIT_SPECS[current];
  if (candSpec.numberOnly) return false;
  if (currSpec.numberOnly) {
    return candSpec.allowNumber && candSpec.maxWords >= 1;
  }
  if (currSpec.allowNumber && !candSpec.allowNumber) {
    return false;
  }
  return candSpec.maxWords >= currSpec.maxWords;
}

function allExpandedVariantsSatisfy(
  rawAnswer: string,
  rule: ListeningV2WordLimitRule,
): boolean {
  const { variants } = expandOptionalParentheticals(rawAnswer);
  return variants.length > 0 && variants.every((variant) => satisfiesListeningWordLimit(variant, rule));
}

const LEADING_ARTICLE_RE = /^(?:the|a|an)$/iu;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildUpdatedInstructions(
  instructions: string,
  currentRule: ListeningV2WordLimitRule,
  nextRule: ListeningV2WordLimitRule,
): { readonly updated: boolean; readonly nextInstructions: string } {
  const currentPhrase = LISTENING_V2_WORD_LIMIT_SPECS[currentRule].instructionText;
  const nextPhrase = LISTENING_V2_WORD_LIMIT_SPECS[nextRule].instructionText;
  const pattern = new RegExp(escapeRegExp(currentPhrase), 'giu');
  if (!pattern.test(instructions)) {
    return { updated: false, nextInstructions: instructions };
  }
  return {
    updated: true,
    nextInstructions: instructions.replace(pattern, nextPhrase),
  };
}

function trimSingleAnswerToRule(
  rawAnswer: string,
  rule: ListeningV2WordLimitRule,
): string | null {
  const trimmed = normalizeWhitespace(rawAnswer);
  if (!trimmed) return '';
  if (allExpandedVariantsSatisfy(trimmed, rule)) return trimmed;

  // 1. If optional parentheticals push an answer over the limit (e.g. "(the) library"),
  //    try the required core first.
  const strippedOptional = normalizeWhitespace(trimmed.replace(/\([^()]*\)/g, ' '));
  if (strippedOptional && allExpandedVariantsSatisfy(strippedOptional, rule)) {
    return strippedOptional;
  }

  // 2. Contiguous token trimming using the same IELTS token boundaries as validation
  //    (keeps spaced phone/reference numbers like "87954 82361" intact and never skips middle tokens).
  //    Prefer dropping leading articles ("the", "a", "an") when other tokens follow.
  const baseText = strippedOptional || normalizeWhitespace(trimmed.replace(/[()]/g, ' '));
  let answerTokens = tokenizeIeltsAnswer(baseText);
  while (
    answerTokens.length > 1
    && answerTokens[0]!.kind === 'word'
    && LEADING_ARTICLE_RE.test(answerTokens[0]!.text)
  ) {
    answerTokens = answerTokens.slice(1);
  }
  const spec = LISTENING_V2_WORD_LIMIT_SPECS[rule];

  if (spec.numberOnly) {
    const numericTokens = answerTokens.filter((token) => token.kind === 'number');
    if (numericTokens.length === 1 && allExpandedVariantsSatisfy(numericTokens[0]!.text, rule)) {
      return numericTokens[0]!.text;
    }
    return null;
  }

  const kept: string[] = [];
  let words = 0;
  let numbers = 0;

  for (const token of answerTokens) {
    if (token.kind === 'number') {
      if (spec.allowNumber && numbers + 1 <= 1 && words <= spec.maxWords) {
        kept.push(token.text);
        numbers += 1;
        continue;
      }
      // Stop instead of skipping over an intervening token.
      break;
    }

    if (words + 1 <= spec.maxWords) {
      kept.push(token.text);
      words += 1;
      continue;
    }
    break;
  }

  const candidate = normalizeWhitespace(kept.join(' '));
  if (!candidate || !allExpandedVariantsSatisfy(candidate, rule)) {
    return null;
  }
  return candidate;
}

function dedupePreservingOrder(list: readonly string[], caseSensitive: boolean): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const key = caseSensitive ? item : item.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

function isMultiSlotShortAnswer(
  group: ListeningV2TaskGroup,
  interactionId: string,
): boolean {
  return group.taskType === 'short-answer' && getInteractionSlotCount(group, interactionId) > 1;
}

/**
 * Computes exact trimmed canonical answer strings before mutating the document.
 * Supports `(optional)` parenthetical expansions and multi-slot Short Answer pools.
 */
export function previewTrimWordLimitRepair(
  doc: ListeningV2Document,
  taskGroupId: string,
  interactionId: string,
): ListeningV2TrimWordLimitPreview | null {
  const group = doc.taskGroups[taskGroupId];
  const interaction = doc.interactions[interactionId];
  if (!group || !interaction || !isTextEntryTaskGroup(group) || !group.wordLimitRule) {
    return null;
  }
  const rule = group.wordLimitRule;
  const caseSensitive = interaction.scoringRule.caseSensitive === true;
  const changes: ListeningV2TrimWordLimitChange[] = [];

  if (isMultiSlotShortAnswer(group, interactionId)) {
    const rawGroups = interaction.scoringRule.acceptedAnswerGroups ?? [];
    const nextGroups: string[][] = [];
    for (let poolIndex = 0; poolIndex < rawGroups.length; poolIndex += 1) {
      const pool = rawGroups[poolIndex]!;
      const nextPool: string[] = [];
      for (const raw of pool) {
        const trimmed = trimSingleAnswerToRule(raw, rule);
        if (trimmed === null) {
          return {
            taskGroupId,
            interactionId,
            rule,
            canApply: false,
            changes,
          };
        }
        if (trimmed !== raw) {
          changes.push({ poolIndex, before: raw, after: trimmed });
        }
        if (trimmed) nextPool.push(trimmed);
      }
      nextGroups.push(dedupePreservingOrder(nextPool, caseSensitive));
    }
    return {
      taskGroupId,
      interactionId,
      rule,
      canApply: changes.length > 0,
      changes,
      nextAcceptedAnswerGroups: nextGroups,
    };
  }

  const nextAnswers: string[] = [];
  for (const raw of interaction.scoringRule.acceptedAnswers) {
    const trimmed = trimSingleAnswerToRule(raw, rule);
    if (trimmed === null) {
      return {
        taskGroupId,
        interactionId,
        rule,
        canApply: false,
        changes,
      };
    }
    if (trimmed !== raw) {
      changes.push({ before: raw, after: trimmed });
    }
    if (trimmed) nextAnswers.push(trimmed);
  }

  return {
    taskGroupId,
    interactionId,
    rule,
    canApply: changes.length > 0,
    changes,
    nextAcceptedAnswers: dedupePreservingOrder(nextAnswers, caseSensitive),
  };
}

export function applyTrimWordLimitRepair(
  doc: ListeningV2Document,
  taskGroupId: string,
  interactionId: string,
): ListeningV2Document {
  const preview = previewTrimWordLimitRepair(doc, taskGroupId, interactionId);
  if (!preview || !preview.canApply) return doc;
  const interaction = doc.interactions[interactionId];
  if (!interaction) return doc;

  return {
    ...doc,
    interactions: {
      ...doc.interactions,
      [interactionId]: {
        ...interaction,
        scoringRule: {
          ...interaction.scoringRule,
          ...(preview.nextAcceptedAnswers !== undefined
            ? { acceptedAnswers: preview.nextAcceptedAnswers }
            : {}),
          ...(preview.nextAcceptedAnswerGroups !== undefined
            ? { acceptedAnswerGroups: preview.nextAcceptedAnswerGroups }
            : {}),
        },
      },
    },
  };
}

function collectAllGroupAnswerVariants(
  doc: ListeningV2Document,
  group: ListeningV2TaskGroup,
): string[] {
  const variants: string[] = [];
  for (const interactionId of group.interactionIds) {
    const interaction = doc.interactions[interactionId];
    if (!interaction) continue;
    const rawAnswers = isMultiSlotShortAnswer(group, interactionId)
      ? (interaction.scoringRule.acceptedAnswerGroups ?? []).flat()
      : interaction.scoringRule.acceptedAnswers;
    for (const raw of rawAnswers) {
      const cleaned = raw.trim();
      if (!cleaned) continue;
      variants.push(...expandOptionalParentheticals(cleaned).variants);
    }
  }
  return variants;
}

/**
 * Finds the tightest `ListeningV2WordLimitRule` strictly looser than the group's
 * current rule that satisfies EVERY expanded variant across EVERY interaction
 * (including all Short Answer multi-slot pools), or `null` if no IELTS rule suffices.
 */
export function previewRaiseGroupWordLimitRepair(
  doc: ListeningV2Document,
  taskGroupId: string,
): ListeningV2RaiseWordLimitPreview | null {
  const group = doc.taskGroups[taskGroupId];
  if (!group || !isTextEntryTaskGroup(group) || !group.wordLimitRule) {
    return null;
  }
  const currentRule = group.wordLimitRule;
  const allVariants = collectAllGroupAnswerVariants(doc, group);
  if (allVariants.length === 0) return null;

  for (const candidate of ORDERED_WORD_LIMIT_RULES) {
    if (!isRuleStrictlyLooser(candidate, currentRule)) continue;
    if (allVariants.every((variant) => satisfiesListeningWordLimit(variant, candidate))) {
      const instructionUpdate = buildUpdatedInstructions(group.instructions, currentRule, candidate);
      return {
        taskGroupId,
        currentRule,
        nextRule: candidate,
        nextInstructionText: LISTENING_V2_WORD_LIMIT_SPECS[candidate].instructionText,
        updatesInstructions: instructionUpdate.updated,
        ...(instructionUpdate.updated ? { nextInstructions: instructionUpdate.nextInstructions } : {}),
      };
    }
  }

  return null;
}

export function applyRaiseGroupWordLimitRepair(
  doc: ListeningV2Document,
  taskGroupId: string,
): ListeningV2Document {
  const preview = previewRaiseGroupWordLimitRepair(doc, taskGroupId);
  if (!preview) return doc;
  const group = doc.taskGroups[taskGroupId];
  if (!group) return doc;

  return {
    ...doc,
    taskGroups: {
      ...doc.taskGroups,
      [taskGroupId]: {
        ...group,
        wordLimitRule: preview.nextRule,
        ...(preview.updatesInstructions && preview.nextInstructions !== undefined
          ? { instructions: preview.nextInstructions }
          : {}),
      },
    },
  };
}
