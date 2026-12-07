import type {
  ListeningV2Document,
  ListeningV2Interaction,
  ListeningV2TaskGroup,
} from '../../../../types/listeningV2.types';
import {
  LISTENING_V2_WORD_LIMIT_SPECS,
  type ListeningV2WordLimitRule,
} from '../../../../types/listeningV2Taxonomy';
import type { DerivedListeningV2Numbering } from '../../../../services/listening-v2/listeningV2Numbering.service';
import {
  expandOptionalParentheticals,
  extractTemplateInteractionIds,
  satisfiesListeningWordLimit,
} from '../../../../services/listening-v2/listeningV2TextNormalization';
import { stripRichTextTags } from '../../../../services/listening-v2/listeningV2RichText';
import {
  collectGroupTemplates,
  type BlankPillInfo,
  type BlankPillTone,
  type GroupKeyAuditRow,
} from '../primitives';

const TEMPLATE_TOKEN_RE = /\{\{\s*[a-zA-Z0-9_-]+\s*\}\}/g;

/**
 * Creates a default text-entry interaction for completion task groups,
 * optionally seeded with highlighted text from `Make blank`.
 */
export function createTextEntryInteraction(
  interactionId: string,
  taskGroupId: string,
  partId: string,
  seedAnswer?: string,
): ListeningV2Interaction {
  return {
    interactionId,
    taskGroupId,
    partId,
    scoringRule: {
      acceptedAnswers: [seedAnswer?.trim() ?? ''],
      caseSensitive: false,
      allowThousandsNormalization: true,
    },
  };
}

/**
 * Returns true iff `interactionId` is both declared in `group.interactionIds`
 * and owned by `group.taskGroupId` in `doc.interactions`.
 */
export function isInteractionOwnedByGroup(
  doc: ListeningV2Document,
  taskGroupId: string,
  interactionId: string,
): boolean {
  const group = doc.taskGroups[taskGroupId];
  const interaction = doc.interactions[interactionId];
  return Boolean(
    group &&
      interaction &&
      interaction.taskGroupId === taskGroupId &&
      group.interactionIds.includes(interactionId),
  );
}

/**
 * Evaluates a text-entry interaction's pill status tone and tooltip against
 * all trimmed non-empty accepted answers (matching `listeningV2Validation.service.ts`)
 * and the group's word-limit rule.
 */
function evaluateTextEntryTone(
  answers: readonly string[],
  wordLimitRule?: ListeningV2WordLimitRule,
): { readonly tone: BlankPillTone; readonly toneTooltip?: string } {
  const nonEmpty = answers.map((ans) => ans.trim()).filter(Boolean);
  if (nonEmpty.length === 0) {
    return {
      tone: 'missing-key',
      toneTooltip: 'Answer key is empty',
    };
  }

  if (wordLimitRule) {
    const hasViolation = nonEmpty.some((ans) => {
      const { variants } = expandOptionalParentheticals(ans);
      return variants.some((variant) => !satisfiesListeningWordLimit(variant, wordLimitRule));
    });
    if (hasViolation) {
      return {
        tone: 'word-limit',
        toneTooltip: `Exceeds ${LISTENING_V2_WORD_LIMIT_SPECS[wordLimitRule].instructionText}`,
      };
    }
  }

  return { tone: 'ok' };
}

/**
 * Builds the `BlankPillContext` lookup map for all text-entry interactions in `group`.
 */
export function buildTextEntryBlankPills(
  doc: ListeningV2Document,
  group: ListeningV2TaskGroup,
  numbering: DerivedListeningV2Numbering,
  selectedInteractionId?: string | null,
): Record<string, BlankPillInfo> {
  const pills: Record<string, BlankPillInfo> = {};

  for (const interactionId of group.interactionIds) {
    const interaction = doc.interactions[interactionId];
    if (!interaction || interaction.taskGroupId !== group.taskGroupId) continue;
    const answers = interaction.scoringRule.acceptedAnswers ?? [];
    const nonEmpty = answers.map((a) => a.trim()).filter(Boolean);
    const primary = nonEmpty[0] ?? '';
    const synonymCount = Math.max(0, nonEmpty.length - 1);
    const caseSensitive = interaction.scoringRule.caseSensitive === true;
    const { tone, toneTooltip } = evaluateTextEntryTone(answers, group.wordLimitRule);
    const questionLabel = numbering.byInteractionId[interactionId]?.displayRange ?? '?';

    pills[interactionId] = {
      interactionId,
      questionLabel,
      answerPreview: primary,
      synonymCount,
      caseSensitive,
      tone,
      toneTooltip,
      isSelected: selectedInteractionId === interactionId,
    };
  }

  // Also provide unresolved pill metadata for any unregistered {{id}} token in templates
  // so malformed drafts never render raw {{id}} syntax while keeping validation issues intact.
  for (const tpl of collectGroupTemplates(group) ?? []) {
    for (const id of extractTemplateInteractionIds(tpl)) {
      if (!(id in pills)) {
        pills[id] = {
          interactionId: id,
          questionLabel: '?',
          answerPreview: '',
          tone: 'missing-key',
          toneTooltip: 'Unregistered blank placeholder — edit or remove to repair',
          isSelected: selectedInteractionId === id,
        };
      }
    }
  }

  return pills;
}

/**
 * Builds `GroupKeyAuditRow[]` sorted in ascending question order for `GroupKeysAuditTable`.
 */
export function buildTextEntryAuditRows(
  doc: ListeningV2Document,
  group: ListeningV2TaskGroup,
  numbering: DerivedListeningV2Numbering,
  contextByInteractionId: Readonly<Record<string, string>>,
): GroupKeyAuditRow[] {
  const pills = buildTextEntryBlankPills(doc, group, numbering);

  return group.interactionIds
    .map((interactionId, idx): GroupKeyAuditRow => {
      const numInfo = numbering.byInteractionId[interactionId];
      const pill = pills[interactionId];
      const interaction = doc.interactions[interactionId];
      const answers = interaction?.scoringRule.acceptedAnswers ?? [];
      const nonEmpty = answers.map((a) => a.trim()).filter(Boolean);
      const primaryAnswer = answers[0]?.trim() ? answers[0]! : (nonEmpty[0] ?? '');

      return {
        interactionId,
        questionLabel: numInfo?.displayRange ?? String(idx + 1),
        sortOrder: numInfo?.numbers[0] ?? idx + 1,
        contextLabel: contextByInteractionId[interactionId] ?? '',
        answerText: primaryAnswer,
        status: pill?.tone ?? 'missing-key',
        statusDetail: pill?.toneTooltip,
      };
    })
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

/**
 * Updates `acceptedAnswers[0]` from `GroupKeysAuditTable`, trimming whitespace,
 * preserving existing synonyms, and promoting the first non-empty synonym when
 * the primary answer is cleared (matching `BlankKeyPopover` semantics).
 */
export function commitPrimaryAnswerFromAudit(
  doc: ListeningV2Document,
  taskGroupId: string,
  interactionId: string,
  nextPrimary: string,
): ListeningV2Document {
  if (!isInteractionOwnedByGroup(doc, taskGroupId, interactionId)) return doc;
  const interaction = doc.interactions[interactionId]!;

  const existingSynonyms = (interaction.scoringRule.acceptedAnswers ?? [])
    .slice(1)
    .map((ans) => ans.trim())
    .filter(Boolean);

  const trimmedPrimary = nextPrimary.trim();
  const nextAcceptedAnswers = trimmedPrimary
    ? [trimmedPrimary, ...existingSynonyms]
    : existingSynonyms.length > 0
      ? existingSynonyms
      : [''];

  return {
    ...doc,
    interactions: {
      ...doc.interactions,
      [interactionId]: {
        ...interaction,
        scoringRule: {
          ...interaction.scoringRule,
          acceptedAnswers: nextAcceptedAnswers,
        },
      },
    },
  };
}

/**
 * Updates a group's `wordLimitRule` and optionally its `instructions` atomically.
 */
export function patchGroupWordLimitAndInstructions(
  doc: ListeningV2Document,
  taskGroupId: string,
  nextRule: ListeningV2WordLimitRule,
  nextInstructions?: string,
): ListeningV2Document {
  const group = doc.taskGroups[taskGroupId];
  if (!group) return doc;

  return {
    ...doc,
    taskGroups: {
      ...doc.taskGroups,
      [taskGroupId]: {
        ...group,
        wordLimitRule: nextRule,
        ...(nextInstructions !== undefined ? { instructions: nextInstructions } : {}),
      },
    },
  };
}

/**
 * Formats removed question numbers into a concise, announcements-compliant toast message:
 * - `[7]` → `"Removed Q7 · Ctrl+Z to undo"`
 * - `[7, 9]` → `"Removed Q7, Q9 · Ctrl+Z to undo"`
 * - `[7, 8]` → `"Removed Q7–8 · Ctrl+Z to undo"`
 */
export function formatRemovedQuestionsToast(removedQuestionNumbers: readonly number[]): string {
  const uniqueSorted = Array.from(
    new Set(removedQuestionNumbers.filter((n) => Number.isFinite(n) && n > 0)),
  ).sort((a, b) => a - b);

  if (uniqueSorted.length === 0) {
    return 'Removed blank · Ctrl+Z to undo';
  }

  const ranges: string[] = [];
  let start = uniqueSorted[0]!;
  let prev = start;

  for (let i = 1; i < uniqueSorted.length; i += 1) {
    const current = uniqueSorted[i]!;
    if (current === prev + 1) {
      prev = current;
      continue;
    }
    ranges.push(start === prev ? `Q${start}` : `Q${start}–${prev}`);
    start = current;
    prev = current;
  }
  ranges.push(start === prev ? `Q${start}` : `Q${start}–${prev}`);

  return `Removed ${ranges.join(', ')} · Ctrl+Z to undo`;
}

/**
 * Replaces `{{interactionId}}` tokens with `___` for readable context previews.
 */
export function templatePreviewWithBlanks(template: string): string {
  return stripRichTextTags(template).replace(TEMPLATE_TOKEN_RE, '___').replace(/\s{2,}/g, ' ').trim();
}

/**
 * Orders a template-bearing group's `interactionIds` in visual reading order
 * (matching `collectGroupTemplates`), preserving any unreferenced IDs at the end
 * so structural reorders immediately update derived question numbers.
 */
export function orderInteractionIdsByTemplates(group: ListeningV2TaskGroup): readonly string[] {
  const templates = collectGroupTemplates(group);
  if (!templates) return group.interactionIds;

  const allowed = new Set(group.interactionIds);
  const ordered: string[] = [];
  const seen = new Set<string>();

  for (const tpl of templates) {
    for (const id of extractTemplateInteractionIds(tpl)) {
      if (allowed.has(id) && !seen.has(id)) {
        seen.add(id);
        ordered.push(id);
      }
    }
  }

  for (const id of group.interactionIds) {
    if (!seen.has(id)) {
      ordered.push(id);
    }
  }

  return ordered;
}

/**
 * Purely moves an item in an array by `direction` (-1 or +1), or `null` if out of bounds.
 */
export function moveArrayItem<T>(
  items: readonly T[],
  index: number,
  direction: -1 | 1,
): T[] | null {
  const targetIndex = index + direction;
  if (index < 0 || targetIndex < 0 || targetIndex >= items.length) return null;
  const copy = [...items];
  const [moved] = copy.splice(index, 1);
  copy.splice(targetIndex, 0, moved!);
  return copy;
}

export {
  buildOptionListAuditRows,
  buildOptionListBlankPills,
  buildOptionReuseEntries,
  createOptionListInteraction,
  parseOptionListAuditInput,
  patchOptionInteractionAnswers,
  stripTemplateTokens,
  stripTemplateTokensPreservingWhitespace,
  type ListeningV2OptionListCompletionGroup,
} from './completionOptionHelpers';

