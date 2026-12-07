import type {
  ListeningV2Document,
  ListeningV2PartNumber,
  ListeningV2TaskGroup,
} from '../../types/listeningV2.types';
import type { ListeningV2ReviewIssue } from './listeningV2Validation.types';

export interface AdvisoryValidationContext {
  readonly partNumber: ListeningV2PartNumber;
  readonly taskGroupId: string;
}

const WORD_TO_COUNT: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  '1': 1,
  '2': 2,
  '3': 3,
  '4': 4,
};

const WORD_LIMIT_STRIP_RE =
  /\b(?:write\s+)?(?:no\s+more\s+than\s+)?(?:one|two|three|1|2|3)\s+words?(?:\s+only|\s+and\/or\s+a\s+number)?\b/giu;

const MS_VERB_COUNT_RE =
  /\b(?:choose|select|pick|which|circle|tick)\s+(two|three|four|2|3|4)\b(?!\s+words?\b)/giu;

const MS_NOUN_COUNT_RE =
  /\b(two|three|four|2|3|4)\s+(?:letters?|answers?|options?|statements?|reasons?|things?|items?|features?|facilities?|points?|factors?|activities?|problems?|advantages?|disadvantages?|benefits?|ways?|suggestions?|recommendations?|topics?|aspects?|elements?|places?|locations?|people|persons?)\b/giu;

const SHORT_ANSWER_VERB_COUNT_RE =
  /\b(?:list|name|give|mention|state|write\s+down|what\s+are(?:\s+the)?|which)\s+(one|two|three|1|2|3)\b(?!\s+words?\b)/giu;

const SHORT_ANSWER_NOUN_COUNT_RE =
  /\b(two|three|2|3)\s+(?:items?|things?|reasons?|ways?|examples?|factors?|problems?|benefits?|advantages?|disadvantages?|features?|places?|activities?|objects?|types?|kinds?|methods?|causes?|effects?|solutions?|points?|facts?|details?|stages?|steps?|answers?|facilities?|services?|materials?|requirements?|subjects?|topics?|areas?|changes?|differences?|similarities?|uses?|purposes?|goals?|aims?|qualities?|skills?|jobs?|roles?|tasks?|rules?|tips?|suggestions?|recommendations?)\b/giu;

function extractPreferredCounts(
  text: string,
  primaryPattern: RegExp,
  fallbackPattern: RegExp,
): number[] {
  const cleaned = text.replace(WORD_LIMIT_STRIP_RE, ' ');
  const collect = (pattern: RegExp): number[] => {
    const counts = new Set<number>();
    pattern.lastIndex = 0;
    for (const match of cleaned.matchAll(pattern)) {
      const token = match[1]?.toLowerCase();
      if (token && token in WORD_TO_COUNT) {
        counts.add(WORD_TO_COUNT[token]!);
      }
    }
    return Array.from(counts);
  };
  const primary = collect(primaryPattern);
  return primary.length > 0 ? primary : collect(fallbackPattern);
}

/**
 * Emits non-gating M1b advisory suggestions (`severity: 'suggestion'`):
 * - `missing-image-alt`
 * - `matching-fewer-options-than-items`
 * - `ms-prompt-count-mismatch`
 * - `short-answer-prompt-count-mismatch`
 */
export function validateListeningV2GroupAdvisories(
  group: ListeningV2TaskGroup,
  doc: ListeningV2Document,
  context: AdvisoryValidationContext,
): ListeningV2ReviewIssue[] {
  const issues: ListeningV2ReviewIssue[] = [];

  if (group.taskType === 'visual-labelling') {
    if (group.imageUrl.trim().length > 0 && group.imageAlt.trim().length === 0) {
      issues.push({
        code: 'missing-image-alt',
        severity: 'suggestion',
        message: 'Add descriptive alt text for the map, plan, or diagram image for accessibility.',
        ...context,
      });
    }
    return issues;
  }

  if (group.taskType === 'matching') {
    if (group.allowReuse !== true) {
      const optionSet = doc.optionSets[group.optionSetId];
      if (optionSet && optionSet.items.length > 0 && optionSet.items.length < group.items.length) {
        issues.push({
          code: 'matching-fewer-options-than-items',
          severity: 'suggestion',
          message: `Matching group has ${group.items.length} questions but only ${optionSet.items.length} options while option reuse is off. Add more options or enable Allow reuse.`,
          ...context,
          optionSetId: group.optionSetId,
        });
      }
    }
    return issues;
  }

  if (group.taskType === 'multiple-select') {
    const promptCounts = extractPreferredCounts(group.prompt, MS_VERB_COUNT_RE, MS_NOUN_COUNT_RE);
    const instructionCounts = extractPreferredCounts(group.instructions, MS_VERB_COUNT_RE, MS_NOUN_COUNT_RE);
    const detected = promptCounts.length > 0 ? promptCounts : instructionCounts;
    const mismatch = detected.find((count) => count !== group.selectionLimit);
    if (mismatch !== undefined) {
      issues.push({
        code: 'ms-prompt-count-mismatch',
        severity: 'suggestion',
        message: `Multiple-select prompt/instructions mention ${mismatch} selections, but selectionLimit is set to ${group.selectionLimit}.`,
        ...context,
        interactionId: group.interactionId,
      });
    }
    return issues;
  }

  if (group.taskType === 'short-answer') {
    const instructionCounts =
      group.items.length === 1
        ? extractPreferredCounts(group.instructions, SHORT_ANSWER_VERB_COUNT_RE, SHORT_ANSWER_NOUN_COUNT_RE)
        : [];

    for (const item of group.items) {
      const itemCounts = extractPreferredCounts(item.prompt, SHORT_ANSWER_VERB_COUNT_RE, SHORT_ANSWER_NOUN_COUNT_RE);
      const detected = itemCounts.length > 0 ? itemCounts : instructionCounts;
      const mismatch = detected.find((count) => count !== item.slotCount);
      if (mismatch !== undefined) {
        issues.push({
          code: 'short-answer-prompt-count-mismatch',
          severity: 'suggestion',
          message: `Short-answer prompt mentions ${mismatch} answers, but this item is configured for ${item.slotCount} slot(s).`,
          ...context,
          interactionId: item.interactionId,
        });
      }
    }
  }

  return issues;
}
