import { useCallback, useMemo, useState } from 'react';
import type { ListeningV2OptionSet } from '../../../../types/listeningV2.types';
import type { ListeningV2RawAnswers } from '../../../../services/listening-v2/listeningV2Grading.service';
import type { ListeningV2StudentProjection } from '../../../../services/listening-v2/listeningV2Projection.service';
import type { TapAssignRequest } from '../listeningV2Runtime.types';

export interface UseOptionAssignmentOptions {
  readonly groupInteractionIds: readonly string[];
  readonly projection: ListeningV2StudentProjection;
  readonly answers: ListeningV2RawAnswers;
  readonly allowReuse: boolean;
  readonly disabled: boolean;
  readonly activeInteractionId: string | null;
  readonly onAnswerChange: (interactionId: string, value: string | readonly string[]) => void;
  readonly onAnswersBatchChange?: (patch: Record<string, string | readonly string[]>) => void;
  readonly isMobile: boolean;
  readonly onRequestTapAssign?: (request: TapAssignRequest) => void;
  readonly optionSet?: ListeningV2OptionSet;
}

export interface UseOptionAssignmentResult {
  readonly pickedLabel: string | null;
  readonly usedLabels: ReadonlySet<string>;
  readonly liveAnnouncement: string;
  readonly assignOption: (interactionId: string, label: string) => void;
  readonly clearSlot: (interactionId: string) => void;
  readonly handleSlotClick: (
    interactionId: string,
    promptLabel: string,
    triggerEl?: HTMLElement | null,
  ) => void;
  readonly handlePickOption: (label: string) => void;
}

/**
 * Shared option-bank assignment hook for Completion (list), Matching, and Visual Labelling.
 * - Supports atomic `allowReuse: false` moves across slots with screen-reader announcements.
 * - Desktop click on a filled slot focuses/selects it without silently erasing the answer.
 */
export function useOptionAssignment({
  groupInteractionIds,
  projection,
  answers,
  allowReuse,
  disabled,
  activeInteractionId,
  onAnswerChange,
  onAnswersBatchChange,
  isMobile,
  onRequestTapAssign,
  optionSet,
}: UseOptionAssignmentOptions): UseOptionAssignmentResult {
  const [pickedLabel, setPickedLabel] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>('');

  const usedLabels = useMemo(() => {
    const set = new Set<string>();
    for (const id of groupInteractionIds) {
      const val = answers[id];
      if (typeof val === 'string' && val.trim()) {
        set.add(val.trim().toUpperCase());
      }
    }
    return set;
  }, [answers, groupInteractionIds]);

  const assignOption = useCallback(
    (interactionId: string, label: string) => {
      if (disabled) return;
      const upper = label.toUpperCase();
      const patch: Record<string, string> = {};
      let movedFromId: string | null = null;

      if (!allowReuse) {
        for (const otherId of groupInteractionIds) {
          if (otherId === interactionId) continue;
          const otherVal = answers[otherId];
          if (typeof otherVal === 'string' && otherVal.trim().toUpperCase() === upper) {
            patch[otherId] = '';
            movedFromId = otherId;
          }
        }
      }

      patch[interactionId] = label;

      if (onAnswersBatchChange) {
        onAnswersBatchChange(patch);
      } else {
        for (const [id, val] of Object.entries(patch)) {
          onAnswerChange(id, val);
        }
      }

      if (movedFromId) {
        const fromQ =
          projection.numbering.byInteractionId[movedFromId]?.displayRange ?? movedFromId;
        const toQ =
          projection.numbering.byInteractionId[interactionId]?.displayRange ?? interactionId;
        setLiveAnnouncement(`Moved ${label} from Question ${fromQ} to Question ${toQ}`);
      } else {
        setLiveAnnouncement('');
      }

      setPickedLabel(null);
    },
    [
      disabled,
      allowReuse,
      groupInteractionIds,
      answers,
      onAnswersBatchChange,
      onAnswerChange,
      projection.numbering.byInteractionId,
    ],
  );

  const clearSlot = useCallback(
    (interactionId: string) => {
      if (disabled) return;
      onAnswerChange(interactionId, '');
    },
    [disabled, onAnswerChange],
  );

  const handleSlotClick = useCallback(
    (interactionId: string, promptLabel: string, triggerEl?: HTMLElement | null) => {
      if (!optionSet || disabled) return;
      const numbering = projection.numbering.byInteractionId[interactionId];
      const qLabel = numbering?.displayRange ?? interactionId;
      if (isMobile && onRequestTapAssign) {
        const currentRaw = answers[interactionId];
        onRequestTapAssign({
          interactionId,
          groupInteractionIds,
          questionNumberLabel: qLabel,
          promptLabel,
          optionSet,
          allowReuse,
          usedLabels,
          currentValue: typeof currentRaw === 'string' ? currentRaw : '',
          triggerEl: triggerEl ?? null,
        });
        return;
      }
      // On desktop, clicking a slot with a picked option assigns it.
      // Clicking a filled slot without a picked option simply focuses it (never silently erases).
      if (pickedLabel) {
        assignOption(interactionId, pickedLabel);
      }
    },
    [
      optionSet,
      disabled,
      projection.numbering.byInteractionId,
      isMobile,
      onRequestTapAssign,
      answers,
      groupInteractionIds,
      allowReuse,
      usedLabels,
      pickedLabel,
      assignOption,
    ],
  );

  const handlePickOption = useCallback(
    (label: string) => {
      if (
        activeInteractionId &&
        groupInteractionIds.includes(activeInteractionId) &&
        !disabled
      ) {
        assignOption(activeInteractionId, label);
        return;
      }
      setPickedLabel((prev) => (prev === label ? null : label));
    },
    [activeInteractionId, groupInteractionIds, disabled, assignOption],
  );

  return {
    pickedLabel,
    usedLabels,
    liveAnnouncement,
    assignOption,
    clearSlot,
    handleSlotClick,
    handlePickOption,
  };
}
