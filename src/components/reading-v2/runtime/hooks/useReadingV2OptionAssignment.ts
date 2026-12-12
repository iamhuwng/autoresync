import { useCallback, useMemo, useState, type DragEvent } from 'react';
import type {
  ReadingV2ProjectedInteraction,
  ReadingV2ProjectedOptionSet,
} from '../../../../services/reading-v2/readingV2Projection.service';
import type { ReadingV2AnswerPatchEntry, ReadingV2AnswerValue } from '../readingV2Runtime.types';

export const READING_V2_OPTION_ID_MIME = 'application/x-reading-v2-option-id';
export const READING_V2_SOURCE_SLOT_MIME = 'application/x-reading-v2-source-slot';

const OPTION_ID_MIME = READING_V2_OPTION_ID_MIME;
const SOURCE_SLOT_MIME = READING_V2_SOURCE_SLOT_MIME;

export interface UseReadingV2OptionAssignmentOptions {
  readonly interactions: readonly ReadingV2ProjectedInteraction[];
  readonly optionSet?: ReadingV2ProjectedOptionSet;
  readonly answers: Readonly<Record<string, ReadingV2AnswerValue>>;
  readonly allowReuse: boolean;
  readonly disabled: boolean;
  readonly onAnswer: (interaction: ReadingV2ProjectedInteraction, value: ReadingV2AnswerValue) => void;
  readonly onAnswersBatchChange?: (entries: readonly ReadingV2AnswerPatchEntry[]) => void;
  readonly onClear: (interaction: ReadingV2ProjectedInteraction) => void;
  readonly onFocusInteraction: (interaction: ReadingV2ProjectedInteraction) => void;
}

export function useReadingV2OptionAssignment({
  interactions,
  optionSet,
  answers,
  allowReuse,
  disabled,
  onAnswer,
  onAnswersBatchChange,
  onClear,
  onFocusInteraction,
}: UseReadingV2OptionAssignmentOptions) {
  const [pickedOptionId, setPickedOptionId] = useState<string | null>(null);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [dragOverSlotId, setDragOverSlotId] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  const optionById = useMemo(
    () => new Map((optionSet?.options ?? []).map((option) => [option.optionId, option])),
    [optionSet],
  );

  const usedOptionIds = useMemo(() => {
    const used = new Set<string>();
    for (const interaction of interactions) {
      const value = answers[interaction.interactionId];
      if (typeof value === 'string' && value.trim().length > 0) {
        used.add(value);
      }
    }
    return used;
  }, [answers, interactions]);

  const applyBatch = useCallback(
    (entries: readonly ReadingV2AnswerPatchEntry[]) => {
      if (onAnswersBatchChange) {
        onAnswersBatchChange(entries);
        return;
      }
      for (const entry of entries) {
        if (entry.value === null || (typeof entry.value === 'string' && entry.value === '')) {
          onClear(entry.interaction);
        } else {
          onAnswer(entry.interaction, entry.value);
        }
      }
    },
    [onAnswer, onAnswersBatchChange, onClear],
  );

  const clearSlot = useCallback(
    (interaction: ReadingV2ProjectedInteraction) => {
      if (disabled) return;
      onFocusInteraction(interaction);
      onClear(interaction);
      if (selectedSlotId === interaction.interactionId) {
        setSelectedSlotId(null);
      }
      setLiveAnnouncement(`Cleared Question ${interaction.displayNumber}`);
    },
    [disabled, onClear, onFocusInteraction, selectedSlotId],
  );

  const assignOption = useCallback(
    (target: ReadingV2ProjectedInteraction, optionId: string, sourceSlotId?: string) => {
      if (disabled) return;
      onFocusInteraction(target);
      if (!optionId) {
        clearSlot(target);
        return;
      }

      const optionLabel = optionById.get(optionId)?.label ?? optionId;
      const entries: ReadingV2AnswerPatchEntry[] = [];
      let announcement = `Assigned ${optionLabel} to Question ${target.displayNumber}`;

      if (sourceSlotId && sourceSlotId !== target.interactionId) {
        const source = interactions.find((entry) => entry.interactionId === sourceSlotId);
        if (source) {
          const targetCurrent = answers[target.interactionId];
          const swapValue = typeof targetCurrent === 'string' && targetCurrent.trim().length > 0
            ? targetCurrent
            : null;
          entries.push({ interaction: source, value: swapValue });
          announcement = swapValue
            ? `Swapped Question ${source.displayNumber} and Question ${target.displayNumber}`
            : `Moved ${optionLabel} from Question ${source.displayNumber} to Question ${target.displayNumber}`;
        }
      } else if (!allowReuse) {
        for (const other of interactions) {
          if (other.interactionId !== target.interactionId && answers[other.interactionId] === optionId) {
            entries.push({ interaction: other, value: null });
            announcement = `Moved ${optionLabel} from Question ${other.displayNumber} to Question ${target.displayNumber}`;
          }
        }
      }

      entries.push({ interaction: target, value: optionId });
      applyBatch(entries);
      setPickedOptionId(null);
      setSelectedSlotId(null);
      setLiveAnnouncement(announcement);
    },
    [allowReuse, answers, applyBatch, clearSlot, disabled, interactions, onFocusInteraction, optionById],
  );

  const handleSlotClick = useCallback(
    (interaction: ReadingV2ProjectedInteraction) => {
      if (disabled) return;
      onFocusInteraction(interaction);
      if (pickedOptionId) {
        assignOption(interaction, pickedOptionId);
        return;
      }
      setSelectedSlotId((current) => (current === interaction.interactionId ? null : interaction.interactionId));
    },
    [assignOption, disabled, onFocusInteraction, pickedOptionId],
  );

  const handleBankOptionClick = useCallback(
    (optionId: string) => {
      if (disabled) return;
      if (selectedSlotId) {
        const target = interactions.find((entry) => entry.interactionId === selectedSlotId);
        if (target) {
          assignOption(target, optionId);
          return;
        }
      }
      setPickedOptionId((current) => (current === optionId ? null : optionId));
    },
    [assignOption, disabled, interactions, selectedSlotId],
  );

  const handleBankOptionDragStart = useCallback(
    (event: DragEvent<HTMLElement>, optionId: string) => {
      if (disabled) {
        event.preventDefault();
        return;
      }
      event.dataTransfer.setData(OPTION_ID_MIME, optionId);
      event.dataTransfer.setData('text/plain', optionId);
      event.dataTransfer.effectAllowed = 'move';
    },
    [disabled],
  );

  const handleSlotDragStart = useCallback(
    (event: DragEvent<HTMLElement>, interaction: ReadingV2ProjectedInteraction, optionId: string) => {
      if (disabled || !optionId) {
        event.preventDefault();
        return;
      }
      event.dataTransfer.setData(OPTION_ID_MIME, optionId);
      event.dataTransfer.setData('text/plain', optionId);
      event.dataTransfer.setData(SOURCE_SLOT_MIME, interaction.interactionId);
      event.dataTransfer.effectAllowed = 'move';
    },
    [disabled],
  );

  const handleSlotDragOver = useCallback(
    (event: DragEvent<HTMLElement>, interactionId: string) => {
      if (disabled) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      setDragOverSlotId(interactionId);
    },
    [disabled],
  );

  const handleSlotDragLeave = useCallback((interactionId: string) => {
    setDragOverSlotId((current) => (current === interactionId ? null : current));
  }, []);

  const handleSlotDrop = useCallback(
    (event: DragEvent<HTMLElement>, target: ReadingV2ProjectedInteraction) => {
      setDragOverSlotId(null);
      if (disabled) return;
      event.preventDefault();
      const exactOptionId = event.dataTransfer.getData(OPTION_ID_MIME);
      const plainPayload = event.dataTransfer.getData('text/plain');
      const sourceSlotId = event.dataTransfer.getData(SOURCE_SLOT_MIME) || undefined;
      const rawOption = exactOptionId || plainPayload;
      if (!rawOption) return;

      const matched = optionById.get(rawOption)
        ?? optionById.get(rawOption.trim())
        ?? (optionSet?.options ?? []).find((entry) => entry.label.toUpperCase() === rawOption.trim().toUpperCase());
      if (!matched) return;
      assignOption(target, matched.optionId, sourceSlotId);
    },
    [assignOption, disabled, optionById, optionSet],
  );

  const handleBankDrop = useCallback(
    (event: DragEvent<HTMLElement>) => {
      if (disabled) return;
      const sourceSlotId = event.dataTransfer.getData(SOURCE_SLOT_MIME);
      if (!sourceSlotId) return;
      event.preventDefault();
      const source = interactions.find((entry) => entry.interactionId === sourceSlotId);
      if (source) {
        clearSlot(source);
      }
    },
    [clearSlot, disabled, interactions],
  );

  return {
    pickedOptionId,
    selectedSlotId,
    dragOverSlotId,
    usedOptionIds,
    optionById,
    liveAnnouncement,
    assignOption,
    clearSlot,
    handleSlotClick,
    handleBankOptionClick,
    handleBankOptionDragStart,
    handleSlotDragStart,
    handleSlotDragOver,
    handleSlotDragLeave,
    handleSlotDrop,
    handleBankDrop,
  };
}

export type ReadingV2OptionAssignmentController = ReturnType<typeof useReadingV2OptionAssignment>;
