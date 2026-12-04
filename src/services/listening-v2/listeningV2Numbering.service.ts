import type {
  ListeningV2Document,
  ListeningV2PartNumber,
  ListeningV2TaskGroup,
} from '../../types/listeningV2.types';

export interface DerivedInteractionNumbering {
  readonly interactionId: string;
  readonly taskGroupId: string;
  readonly partId: string;
  readonly partNumber: ListeningV2PartNumber;
  readonly numbers: readonly number[];
  readonly start: number;
  readonly end: number;
  readonly displayRange: string;
}

export interface DerivedTaskGroupNumbering {
  readonly taskGroupId: string;
  readonly partId: string;
  readonly partNumber: ListeningV2PartNumber;
  readonly start: number;
  readonly end: number;
  readonly count: number;
  readonly displayRange: string;
}

export interface DerivedPartNumbering {
  readonly partId: string;
  readonly partNumber: ListeningV2PartNumber;
  readonly start: number | null;
  readonly end: number | null;
  readonly count: number;
  readonly questionNumbers: readonly number[];
}

export interface DerivedListeningV2Numbering {
  readonly totalQuestions: number;
  readonly byInteractionId: Readonly<Record<string, DerivedInteractionNumbering>>;
  readonly byTaskGroupId: Readonly<Record<string, DerivedTaskGroupNumbering>>;
  readonly byPartId: Readonly<Record<string, DerivedPartNumbering>>;
  readonly orderedInteractions: readonly DerivedInteractionNumbering[];
}

export function formatQuestionRange(start: number, end: number): string {
  return start === end ? String(start) : `${start}–${end}`;
}

/** Single source of truth for slot count: `group.selectionLimit` or `ShortAnswerItem.slotCount`. */
export function getInteractionSlotCount(
  group: ListeningV2TaskGroup,
  interactionId: string,
): number {
  if (group.taskType === 'multiple-select') {
    return group.selectionLimit;
  }
  if (group.taskType === 'short-answer') {
    const item = group.items.find((entry) => entry.interactionId === interactionId);
    return item?.slotCount ?? 1;
  }
  return 1;
}

/**
 * Derives globally continuous question numbers (1..N) across fixed Parts 1-4.
 * Multi-select (`selectionLimit: 2|3`) and multi-slot short-answer (`slotCount: 2|3`)
 * allocate consecutive question numbers (e.g. `[11, 12]`, `displayRange: "11–12"`).
 */
export function deriveListeningV2Numbers(
  doc: ListeningV2Document,
): DerivedListeningV2Numbering {
  const byInteractionId: Record<string, DerivedInteractionNumbering> = {};
  const byTaskGroupId: Record<string, DerivedTaskGroupNumbering> = {};
  const byPartId: Record<string, DerivedPartNumbering> = {};
  const orderedInteractions: DerivedInteractionNumbering[] = [];

  let cursor = 1;

  for (const part of doc.parts ?? []) {
    const partNumbers: number[] = [];

    for (const taskGroupId of part.taskGroupIds ?? []) {
      const group = doc.taskGroups?.[taskGroupId];
      if (!group) continue;

      const groupStart = cursor;
      let groupCount = 0;

      for (const interactionId of group.interactionIds ?? []) {
        const interaction = doc.interactions?.[interactionId];
        if (!interaction) continue;

        const slotCount = Math.max(1, getInteractionSlotCount(group, interactionId));
        const numbers = Array.from({ length: slotCount }, (_, idx) => cursor + idx);
        const start = numbers[0]!;
        const end = numbers[numbers.length - 1]!;
        const entry: DerivedInteractionNumbering = {
          interactionId,
          taskGroupId,
          partId: part.partId,
          partNumber: part.partNumber,
          numbers,
          start,
          end,
          displayRange: formatQuestionRange(start, end),
        };

        byInteractionId[interactionId] = entry;
        orderedInteractions.push(entry);
        partNumbers.push(...numbers);
        cursor += slotCount;
        groupCount += slotCount;
      }

      if (groupCount > 0) {
        const groupEnd = groupStart + groupCount - 1;
        byTaskGroupId[taskGroupId] = {
          taskGroupId,
          partId: part.partId,
          partNumber: part.partNumber,
          start: groupStart,
          end: groupEnd,
          count: groupCount,
          displayRange: formatQuestionRange(groupStart, groupEnd),
        };
      }
    }

    byPartId[part.partId] = {
      partId: part.partId,
      partNumber: part.partNumber,
      start: partNumbers.length > 0 ? partNumbers[0]! : null,
      end: partNumbers.length > 0 ? partNumbers[partNumbers.length - 1]! : null,
      count: partNumbers.length,
      questionNumbers: partNumbers,
    };
  }

  return {
    totalQuestions: cursor - 1,
    byInteractionId,
    byTaskGroupId,
    byPartId,
    orderedInteractions,
  };
}
