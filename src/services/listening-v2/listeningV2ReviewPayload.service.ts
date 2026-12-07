import type {
  ListeningV2Document,
  ListeningV2PartNumber,
  ListeningV2TaskGroup,
} from '../../types/listeningV2.types';
import type { ListeningV2CanonicalTaskType } from '../../types/listeningV2Taxonomy';
import { stripRichTextTags } from './listeningV2RichText';
import { extractTemplateInteractionIds } from './listeningV2TextNormalization';
import type {
  ListeningV2GradedItem,
  ListeningV2GradingResult,
  ListeningV2MatchedRule,
} from './listeningV2Grading.service';

const TEMPLATE_TOKEN_RE = /\{\{\s*[a-zA-Z0-9_-]+\s*\}\}/g;

/** Replaces `{{interactionId}}` tokens with `___` for a readable, token-free review prompt. */
function stripTemplateTokensToBlanks(template: string): string {
  return stripRichTextTags(template).replace(TEMPLATE_TOKEN_RE, '___').replace(/\s{2,}/g, ' ').trim();
}

function hasReadablePromptText(text: string): boolean {
  return text.replace(/___/g, '').trim().length > 0;
}

export type ListeningV2ReviewRowStatus = 'correct' | 'partial' | 'incorrect' | 'unanswered';

export interface ListeningV2ReviewRow {
  readonly interactionId: string;
  readonly displayRange: string;
  readonly numbers: readonly number[];
  readonly promptLabel: string;
  readonly taskType: ListeningV2CanonicalTaskType;
  readonly isGrouped: boolean;
  readonly studentDisplay: string;
  readonly correctDisplay: string;
  readonly earnedScore: number;
  readonly maxScore: number;
  readonly status: ListeningV2ReviewRowStatus;
  readonly matchedRule: ListeningV2MatchedRule;
  readonly matchedPattern?: string;
  readonly wordLimitViolated: boolean;
  readonly duplicateSelectionCount: number;
}

export interface ListeningV2ReviewVisualAsset {
  readonly imageUrl: string;
  readonly imageAlt: string;
  readonly visualKind: string;
}

export interface ListeningV2ReviewGroup {
  readonly taskGroupId: string;
  readonly taskType: ListeningV2CanonicalTaskType;
  readonly instructions: string;
  readonly displayRange: string;
  readonly visual?: ListeningV2ReviewVisualAsset;
  readonly rows: readonly ListeningV2ReviewRow[];
}

export interface ListeningV2ReviewPart {
  readonly partId: string;
  readonly partNumber: ListeningV2PartNumber;
  readonly title: string;
  readonly audioUrl?: string;
  readonly earnedScore: number;
  readonly maxScore: number;
  readonly groups: readonly ListeningV2ReviewGroup[];
}

export interface ListeningV2ReviewPayload {
  readonly version: 1;
  readonly testTitle: string;
  readonly totalScore: number;
  readonly maxScore: number;
  readonly percentage: number;
  readonly bandScore: number | null;
  readonly audioReplaced?: boolean;
  readonly parts: readonly ListeningV2ReviewPart[];
}

export interface ListeningV2PassageResultSummary {
  readonly passageIndex: number;
  readonly partNumber: ListeningV2PartNumber;
  readonly title: string;
  readonly correct: number;
  readonly total: number;
  readonly percentage: number;
}

export interface ListeningV2QuestionResultRow {
  readonly questionNumber: number;
  readonly questionType: ListeningV2CanonicalTaskType;
  readonly isCorrect: boolean;
  readonly score: number;
  readonly maxScore: number;
  readonly studentAnswer: string;
  readonly correctAnswer: string;
  readonly feedback: string;
}

export interface ListeningV2ReviewSectionSummary {
  readonly sectionNumber: ListeningV2PartNumber;
  readonly title: string;
  readonly audioUrl?: string;
  readonly questionStart: number;
  readonly questionEnd: number;
  readonly correct: number;
  readonly total: number;
}

function resolvePromptLabel(
  group: ListeningV2TaskGroup | undefined,
  item: ListeningV2GradedItem,
): string {
  if (!group) return `Question ${item.displayRange}`;

  switch (group.taskType) {
    case 'multiple-choice': {
      const mc = group.items.find((entry) => entry.interactionId === item.interactionId);
      return mc?.prompt || `Question ${item.displayRange}`;
    }
    case 'multiple-select':
      return group.prompt || `Questions ${item.displayRange}`;
    case 'matching': {
      const match = group.items.find((entry) => entry.interactionId === item.interactionId);
      return match?.prompt || `Question ${item.displayRange}`;
    }
    case 'visual-labelling': {
      const vis = group.items.find((entry) => entry.interactionId === item.interactionId);
      return vis?.label || `Question ${item.displayRange}`;
    }
    case 'short-answer': {
      const sa = group.items.find((entry) => entry.interactionId === item.interactionId);
      return sa?.prompt || `Question ${item.displayRange}`;
    }
    case 'form-completion': {
      const row = group.rows.find(
        (entry) => extractTemplateInteractionIds(entry.template).includes(item.interactionId)
          || extractTemplateInteractionIds(entry.label).includes(item.interactionId),
      );
      const fallback = stripRichTextTags(group.formTitle ?? '').trim() || `Question ${item.displayRange}`;
      if (!row) return fallback;
      const label = stripTemplateTokensToBlanks(row.label);
      if (hasReadablePromptText(label)) return label;
      const valueContext = stripTemplateTokensToBlanks(row.template);
      if (hasReadablePromptText(valueContext)) return valueContext;
      return fallback;
    }
    default:
      return `Question ${item.displayRange}`;
  }
}

function resolveRowStatus(item: ListeningV2GradedItem): ListeningV2ReviewRowStatus {
  if (item.matchedRule === 'unanswered') return 'unanswered';
  if (item.isCorrect) return 'correct';
  if (item.earnedScore > 0) return 'partial';
  return 'incorrect';
}

export function buildListeningV2ReviewPayload(
  doc: ListeningV2Document,
  gradingResult: ListeningV2GradingResult,
  options?: { readonly audioReplaced?: boolean },
): ListeningV2ReviewPayload {
  const itemsByGroup = new Map<string, ListeningV2GradedItem[]>();
  for (const item of gradingResult.items) {
    const list = itemsByGroup.get(item.taskGroupId) ?? [];
    list.push(item);
    itemsByGroup.set(item.taskGroupId, list);
  }

  const parts: ListeningV2ReviewPart[] = [];

  for (const part of doc.parts) {
    const groups: ListeningV2ReviewGroup[] = [];
    let partEarned = 0;
    let partMax = 0;

    for (const groupId of part.taskGroupIds) {
      const group = doc.taskGroups[groupId];
      const gradedItems = itemsByGroup.get(groupId) ?? [];
      if (!group || gradedItems.length === 0) continue;

      const rows: ListeningV2ReviewRow[] = gradedItems.map((item) => {
        partEarned += item.earnedScore;
        partMax += item.maxScore;
        return {
          interactionId: item.interactionId,
          displayRange: item.displayRange,
          numbers: item.numbers,
          promptLabel: resolvePromptLabel(group, item),
          taskType: item.taskType,
          isGrouped: item.maxScore > 1,
          studentDisplay: item.resolvedStudentDisplay,
          correctDisplay: item.resolvedCorrectDisplay,
          earnedScore: item.earnedScore,
          maxScore: item.maxScore,
          status: resolveRowStatus(item),
          matchedRule: item.matchedRule,
          ...(item.matchedPattern !== undefined ? { matchedPattern: item.matchedPattern } : {}),
          wordLimitViolated: item.wordLimitViolated,
          duplicateSelectionCount: item.duplicateSelectionCount,
        };
      });

      const firstNum = gradedItems[0]!.start;
      const lastNum = gradedItems[gradedItems.length - 1]!.end;
      const displayRange = firstNum === lastNum ? String(firstNum) : `${firstNum}–${lastNum}`;

      groups.push({
        taskGroupId: group.taskGroupId,
        taskType: group.taskType,
        instructions: group.instructions,
        displayRange,
        ...(group.taskType === 'visual-labelling'
          ? {
              visual: {
                imageUrl: group.imageUrl,
                imageAlt: group.imageAlt,
                visualKind: group.visualKind,
              },
            }
          : {}),
        rows,
      });
    }

    if (groups.length > 0) {
      const safeAudioUrl =
        part.audio?.streamUrl || (part.audio?.externalAudio ? undefined : part.audio?.audioUrl);
      parts.push({
        partId: part.partId,
        partNumber: part.partNumber,
        title: part.title,
        ...(safeAudioUrl ? { audioUrl: safeAudioUrl } : {}),
        earnedScore: partEarned,
        maxScore: partMax,
        groups,
      });
    }
  }

  const maxScore = gradingResult.totalQuestions;
  const totalScore = gradingResult.correctCount;
  const percentage = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;

  return {
    version: 1,
    testTitle: doc.title,
    totalScore,
    maxScore,
    percentage,
    bandScore: gradingResult.bandScore,
    ...(options?.audioReplaced !== undefined ? { audioReplaced: options.audioReplaced } : {}),
    parts,
  };
}

export function buildListeningV2PassageResults(
  reviewPayload: ListeningV2ReviewPayload,
): readonly ListeningV2PassageResultSummary[] {
  return reviewPayload.parts.map((part, idx) => ({
    passageIndex: idx,
    partNumber: part.partNumber,
    title: part.title,
    correct: part.earnedScore,
    total: part.maxScore,
    percentage: part.maxScore > 0 ? Math.round((part.earnedScore / part.maxScore) * 100) : 0,
  }));
}

export function buildListeningV2QuestionResults(
  gradingResult: ListeningV2GradingResult,
): readonly ListeningV2QuestionResultRow[] {
  const rows: ListeningV2QuestionResultRow[] = [];
  for (const item of gradingResult.items) {
    if (item.slotBreakdowns && item.slotBreakdowns.length > 0) {
      for (const slot of item.slotBreakdowns) {
        rows.push({
          questionNumber: slot.questionNumber,
          questionType: item.taskType,
          isCorrect: slot.score === 1,
          score: slot.score,
          maxScore: 1,
          studentAnswer: slot.studentAnswer,
          correctAnswer: slot.correctAnswer,
          feedback: '',
        });
      }
      continue;
    }
    const studentAnswer =
      typeof item.studentAnswer === 'string'
        ? item.studentAnswer
        : item.studentAnswer.join('; ');
    rows.push({
      questionNumber: item.start,
      questionType: item.taskType,
      isCorrect: item.isCorrect,
      score: item.earnedScore,
      maxScore: item.maxScore,
      studentAnswer,
      correctAnswer: item.canonicalAnswers[0] ?? '',
      feedback: '',
    });
  }
  return rows;
}

export function buildListeningV2ReviewSections(
  reviewPayload: ListeningV2ReviewPayload,
): readonly ListeningV2ReviewSectionSummary[] {
  return reviewPayload.parts.map((part) => {
    const allNums = part.groups.flatMap((g) => g.rows.flatMap((r) => r.numbers));
    const questionStart = allNums.length > 0 ? Math.min(...allNums) : 0;
    const questionEnd = allNums.length > 0 ? Math.max(...allNums) : 0;
    return {
      sectionNumber: part.partNumber,
      title: part.title,
      ...(part.audioUrl ? { audioUrl: part.audioUrl } : {}),
      questionStart,
      questionEnd,
      correct: part.earnedScore,
      total: part.maxScore,
    };
  });
}
