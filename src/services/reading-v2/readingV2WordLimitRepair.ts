// Pure IELTS Reading V2 word-limit repair helpers (Trim answer / Raise group word limit).
import type {
  ReadingV2Document,
  ReadingV2InstructionBlock,
  ReadingV2Interaction,
  ReadingV2TaskGroup,
} from '../../types/readingV2.types';
import { readReadingV2InstructionFacts } from './readingV2InstructionTemplates.service';
import {
  expandOptionalParentheticals,
  normalizeWhitespace,
  satisfiesReadingWordLimit,
  tokenizeReadingIeltsAnswer,
  type ReadingV2NumberAllowance,
  type ReadingV2WordLimitContext,
} from './readingV2TextNormalization';

export interface ReadingV2TrimWordLimitChange {
  readonly before: string;
  readonly after: string;
}

export interface ReadingV2TrimWordLimitPreview {
  readonly taskGroupId: string;
  readonly interactionId: string;
  readonly wordLimitContext: ReadingV2WordLimitContext;
  readonly canApply: boolean;
  readonly changes: readonly ReadingV2TrimWordLimitChange[];
  readonly nextAcceptableAnswers?: readonly string[];
}

export interface ReadingV2RaiseWordLimitPreview {
  readonly taskGroupId: string;
  readonly currentWordLimit: number;
  readonly currentNumberAllowance: ReadingV2NumberAllowance;
  readonly nextWordLimit: number;
  readonly nextNumberAllowance: ReadingV2NumberAllowance;
  readonly nextInstructionText: string;
  readonly updatesInstructions: boolean;
  readonly nextInstructionBlocks: readonly ReadingV2InstructionBlock[];
}

const LEADING_ARTICLE_RE = /^(?:the|a|an)$/iu;
const MD = '[*_]*';
const WORD_LIMIT_PHRASE_RE = new RegExp(
  `${MD}(?<![A-Za-z0-9])(?:NO${MD}\\s+${MD}MORE${MD}\\s+${MD}THAN${MD}\\s+${MD}(?:ONE|TWO|THREE|FOUR|FIVE|\\d+)${MD}\\s+${MD}WORDS?${MD}(?:\\s+${MD}(?:AND\\s*\\/\\s*OR|AND|OR)${MD}\\s+${MD}A${MD}\\s+${MD}NUMBER${MD})?|(?:ONE|TWO|THREE|FOUR|FIVE|\\d+)${MD}\\s+${MD}WORDS?${MD}\\s+${MD}(?:ONLY|(?:AND\\s*\\/\\s*OR|AND|OR)${MD}\\s+${MD}A${MD}\\s+${MD}NUMBER)${MD})(?![A-Za-z0-9])${MD}`,
  'i',
);

const LIMIT_NUMBER_WORDS: Readonly<Record<number, string>> = {
  1: 'ONE',
  2: 'TWO',
  3: 'THREE',
  4: 'FOUR',
};

export function readTaskGroupWordLimitContext(
  taskGroup: ReadingV2TaskGroup | undefined,
  fallbackWordLimit?: number,
): ReadingV2WordLimitContext | null {
  if (!taskGroup) return null;
  const instructionBlocks = Array.isArray(taskGroup.instructionBlocks) ? taskGroup.instructionBlocks : [];
  const instructionText = instructionBlocks.map((block) => block?.text ?? '').join('\n');
  const facts = readReadingV2InstructionFacts(instructionText);
  const answerRule = taskGroup.answerRule;
  const wordLimit =
    answerRule?.wordLimit
    ?? (answerRule?.responseShape?.kind === 'free-text'
      ? answerRule.responseShape.wordLimit
      : undefined)
    ?? facts.wordLimit
    ?? fallbackWordLimit;
  if (!wordLimit || wordLimit < 1) return null;
  return {
    wordLimit,
    numberAllowance: facts.numberAllowance ?? 'none',
  };
}

export function formatReadingWordLimitInstructionPhrase(
  wordLimit: number,
  numberAllowance: ReadingV2NumberAllowance,
): string {
  const word = LIMIT_NUMBER_WORDS[wordLimit] ?? String(wordLimit);
  const base = wordLimit === 1 ? 'ONE WORD' : `NO MORE THAN ${word} WORDS`;
  switch (numberAllowance) {
    case 'optional':
      return `${base} AND/OR A NUMBER`;
    case 'required':
      return `${base} AND A NUMBER`;
    case 'alternative':
      return `${base} OR A NUMBER`;
    case 'none':
    default:
      return wordLimit === 1 ? 'ONE WORD ONLY' : base;
  }
}

function allExpandedVariantsSatisfy(
  rawAnswer: string,
  context: ReadingV2WordLimitContext,
): boolean {
  const { variants } = expandOptionalParentheticals(rawAnswer);
  return variants.length > 0 && variants.every((variant) => satisfiesReadingWordLimit(variant, context));
}

function trimSingleAnswerToContext(
  rawAnswer: string,
  context: ReadingV2WordLimitContext,
): string | null {
  const trimmed = normalizeWhitespace(rawAnswer);
  if (!trimmed) return '';
  if (allExpandedVariantsSatisfy(trimmed, context)) return trimmed;

  // 1. Strip optional parentheticals first (e.g. "(the) library" -> "library").
  const strippedOptional = normalizeWhitespace(trimmed.replace(/\([^()]*\)/g, ' '));
  if (strippedOptional && allExpandedVariantsSatisfy(strippedOptional, context)) {
    return strippedOptional;
  }

  // 2. Contiguous token trimming using official IELTS token boundaries; drop leading articles first.
  const baseText = strippedOptional || normalizeWhitespace(trimmed.replace(/[()]/g, ' '));
  let tokens = tokenizeReadingIeltsAnswer(baseText);
  while (
    tokens.length > 1
    && tokens[0]!.kind === 'word'
    && LEADING_ARTICLE_RE.test(tokens[0]!.text)
  ) {
    tokens = tokens.slice(1);
  }

  const allowNumber = Boolean(context.numberAllowance && context.numberAllowance !== 'none');
  const kept: string[] = [];
  let words = 0;
  let numberExpressions = 0;
  let inNumberRun = false;

  for (const token of tokens) {
    if (token.kind === 'number') {
      if (allowNumber) {
        if (context.numberAllowance === 'alternative' && words > 0) break;
        if (inNumberRun) {
          kept.push(token.text);
          continue;
        }
        if (numberExpressions + 1 <= 1) {
          kept.push(token.text);
          numberExpressions += 1;
          inNumberRun = true;
          continue;
        }
        break;
      }
      // numberAllowance === 'none': every token counts toward wordLimit
      if (kept.length + 1 <= context.wordLimit) {
        kept.push(token.text);
        continue;
      }
      break;
    }

    inNumberRun = false;
    if (allowNumber && context.numberAllowance === 'alternative' && numberExpressions > 0) {
      break;
    }
    const currentCount = allowNumber ? words : kept.length;
    if (currentCount + 1 <= context.wordLimit) {
      kept.push(token.text);
      words += 1;
      continue;
    }
    break;
  }

  const candidate = normalizeWhitespace(kept.join(' '));
  if (!candidate || !allExpandedVariantsSatisfy(candidate, context)) {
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

export function previewTrimReadingWordLimitRepair(
  document: ReadingV2Document,
  taskGroupId: string,
  interactionId: string,
): ReadingV2TrimWordLimitPreview | null {
  const taskGroup = document.taskGroups[taskGroupId];
  const interaction = document.interactions[interactionId];
  if (!taskGroup || !interaction) return null;
  const context = readTaskGroupWordLimitContext(taskGroup);
  if (!context) return null;

  const caseSensitive = interaction.scoringRule.caseSensitive === true;
  const changes: ReadingV2TrimWordLimitChange[] = [];
  const nextAnswers: string[] = [];

  for (const raw of interaction.scoringRule.acceptableAnswers ?? []) {
    const trimmed = trimSingleAnswerToContext(raw, context);
    if (trimmed === null) {
      return {
        taskGroupId,
        interactionId,
        wordLimitContext: context,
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
    wordLimitContext: context,
    canApply: changes.length > 0,
    changes,
    nextAcceptableAnswers: dedupePreservingOrder(nextAnswers, caseSensitive),
  };
}

export function applyTrimReadingWordLimitRepair(
  document: ReadingV2Document,
  taskGroupId: string,
  interactionId: string,
): ReadingV2Document {
  const preview = previewTrimReadingWordLimitRepair(document, taskGroupId, interactionId);
  if (!preview || !preview.canApply || preview.nextAcceptableAnswers === undefined) {
    return document;
  }
  const interaction = document.interactions[interactionId];
  if (!interaction) return document;

  return {
    ...document,
    interactions: {
      ...document.interactions,
      [interactionId]: {
        ...interaction,
        scoringRule: {
          ...interaction.scoringRule,
          acceptableAnswers: preview.nextAcceptableAnswers,
        },
      },
    },
  };
}

function collectAllGroupExpandedVariants(
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
): string[] {
  const variants: string[] = [];
  for (const interactionId of taskGroup.interactionIds) {
    const interaction = document.interactions[interactionId];
    if (!interaction) continue;
    for (const raw of interaction.scoringRule.acceptableAnswers ?? []) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      variants.push(...expandOptionalParentheticals(trimmed).variants);
    }
  }
  return variants;
}

function buildRaiseCandidates(
  currentWordLimit: number,
  currentAllowance: ReadingV2NumberAllowance,
): readonly ReadingV2WordLimitContext[] {
  const candidates: ReadingV2WordLimitContext[] = [];
  for (let limit = Math.max(1, currentWordLimit); limit <= 4; limit += 1) {
    if (currentAllowance === 'none') {
      if (limit > currentWordLimit) {
        candidates.push({ wordLimit: limit, numberAllowance: 'none' });
      }
      candidates.push({ wordLimit: limit, numberAllowance: 'optional' });
    } else if (currentAllowance === 'optional') {
      if (limit > currentWordLimit) {
        candidates.push({ wordLimit: limit, numberAllowance: 'optional' });
      }
    } else {
      if (limit > currentWordLimit) {
        candidates.push({ wordLimit: limit, numberAllowance: currentAllowance });
      }
      candidates.push({ wordLimit: limit, numberAllowance: 'optional' });
    }
  }
  return candidates;
}

function updateInstructionBlocksWithLimit(
  blocks: readonly ReadingV2InstructionBlock[],
  nextPhrase: string,
): { readonly updated: boolean; readonly nextBlocks: readonly ReadingV2InstructionBlock[] } {
  let updated = false;
  const nextBlocks = blocks.map((block) => {
    if (!WORD_LIMIT_PHRASE_RE.test(block.text)) return block;
    const replaced = block.text.replace(WORD_LIMIT_PHRASE_RE, nextPhrase);
    if (replaced !== block.text) {
      updated = true;
      return { ...block, text: replaced };
    }
    return block;
  });
  return { updated, nextBlocks };
}

/**
 * Finds the tightest valid IELTS Reading word-limit rule (1..4 words + AND/OR A NUMBER awareness)
 * strictly looser than the group's current rule that satisfies every expanded variant in the group.
 */
export function previewRaiseReadingGroupWordLimitRepair(
  document: ReadingV2Document,
  taskGroupId: string,
): ReadingV2RaiseWordLimitPreview | null {
  const taskGroup = document.taskGroups[taskGroupId];
  if (!taskGroup) return null;
  const current = readTaskGroupWordLimitContext(taskGroup);
  if (!current) return null;
  const currentAllowance: ReadingV2NumberAllowance = current.numberAllowance ?? 'none';

  const allVariants = collectAllGroupExpandedVariants(document, taskGroup);
  if (allVariants.length === 0) return null;

  const currentInstructionFacts = readReadingV2InstructionFacts(
    taskGroup.instructionBlocks.map((block) => block.text).join('\n'),
  );
  const candidates = buildRaiseCandidates(current.wordLimit, currentAllowance);
  for (const candidate of candidates) {
    if (allVariants.every((variant) => satisfiesReadingWordLimit(variant, candidate))) {
      const nextAllowance = candidate.numberAllowance ?? 'none';
      const nextPhrase = formatReadingWordLimitInstructionPhrase(candidate.wordLimit, nextAllowance);
      const instructionUpdate = updateInstructionBlocksWithLimit(taskGroup.instructionBlocks, nextPhrase);
      // Never offer a repair that leaves authored instructions disagreeing with the new word limit.
      if (candidate.wordLimit === current.wordLimit && !instructionUpdate.updated) {
        continue;
      }
      if (currentInstructionFacts.wordLimit !== undefined) {
        const nextFacts = readReadingV2InstructionFacts(
          instructionUpdate.nextBlocks.map((block) => block.text).join('\n'),
        );
        if (nextFacts.wordLimit !== candidate.wordLimit) {
          continue;
        }
      }
      return {
        taskGroupId,
        currentWordLimit: current.wordLimit,
        currentNumberAllowance: currentAllowance,
        nextWordLimit: candidate.wordLimit,
        nextNumberAllowance: nextAllowance,
        nextInstructionText: nextPhrase,
        updatesInstructions: instructionUpdate.updated,
        nextInstructionBlocks: instructionUpdate.nextBlocks,
      };
    }
  }

  return null;
}

export function applyRaiseReadingGroupWordLimitRepair(
  document: ReadingV2Document,
  taskGroupId: string,
): ReadingV2Document {
  const preview = previewRaiseReadingGroupWordLimitRepair(document, taskGroupId);
  if (!preview) return document;
  const taskGroup = document.taskGroups[taskGroupId];
  if (!taskGroup) return document;

  const nextTaskGroup: ReadingV2TaskGroup = {
    ...taskGroup,
    instructionBlocks: preview.nextInstructionBlocks,
    answerRule: {
      ...taskGroup.answerRule,
      wordLimit: preview.nextWordLimit,
      responseShape:
        taskGroup.answerRule.responseShape.kind === 'free-text'
          ? { kind: 'free-text', wordLimit: preview.nextWordLimit }
          : taskGroup.answerRule.responseShape,
    },
  };

  const nextInteractions: Record<string, ReadingV2Interaction> = { ...document.interactions };
  for (const interactionId of taskGroup.interactionIds) {
    const interaction = document.interactions[interactionId];
    if (interaction && interaction.responseShape.kind === 'free-text') {
      nextInteractions[interactionId] = {
        ...interaction,
        responseShape: { kind: 'free-text', wordLimit: preview.nextWordLimit },
      };
    }
  }

  return {
    ...document,
    taskGroups: {
      ...document.taskGroups,
      [taskGroupId]: nextTaskGroup,
    },
    interactions: nextInteractions,
  };
}
