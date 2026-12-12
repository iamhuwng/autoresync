import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react';
import {
  parseMatchingHeadingsLayout,
  resolveProjectedMatchingHeadingsInlineLayout,
} from '../../../../services/reading-v2/readingV2MatchingHeadingsLayout';
import type {
  ReadingV2ProjectedInteraction,
  ReadingV2ProjectedOptionSet,
  ReadingV2ProjectedStimulus,
  ReadingV2ProjectedTaskGroup,
} from '../../../../services/reading-v2/readingV2Projection.service';
import type {
  ReadingV2AnswerPatchEntry,
  ReadingV2AnswerValue,
  ReadingV2ProjectedSection,
} from '../readingV2Runtime.types';
import {
  getOptionSet,
  isTaskGroupOptionReuseAllowed,
} from '../readingV2RuntimeHelpers';
import {
  READING_V2_OPTION_ID_MIME,
  READING_V2_SOURCE_SLOT_MIME,
  type ReadingV2OptionAssignmentController,
} from './useReadingV2OptionAssignment';

export interface ReadingV2InlineHeadingSlotDescriptor {
  readonly taskGroup: ReadingV2ProjectedTaskGroup;
  readonly interaction: ReadingV2ProjectedInteraction;
  readonly optionSet: ReadingV2ProjectedOptionSet;
  readonly allowReuse: boolean;
  readonly paragraphLabel: string;
  readonly value: string;
  readonly matchedOption?: ReadingV2ProjectedOptionSet['options'][number];
  readonly usedOptionIds: ReadonlySet<string>;
  readonly isSelectedSlot: boolean;
  readonly isDragOver: boolean;
  readonly isPickedActive: boolean;
  readonly disabled: boolean;
  readonly assignOption: (target: ReadingV2ProjectedInteraction, optionId: string, sourceSlotId?: string) => void;
  readonly clearSlot: (interaction: ReadingV2ProjectedInteraction) => void;
  readonly handleSlotClick: (interaction: ReadingV2ProjectedInteraction) => void;
  readonly handleSlotDragStart: (
    event: DragEvent<HTMLElement>,
    interaction: ReadingV2ProjectedInteraction,
    optionId: string,
  ) => void;
  readonly handleSlotDragOver: (event: DragEvent<HTMLElement>, interactionId: string) => void;
  readonly handleSlotDragLeave: (interactionId: string) => void;
  readonly handleSlotDrop: (event: DragEvent<HTMLElement>, target: ReadingV2ProjectedInteraction) => void;
}

interface ActiveInlineHeadingGroup {
  readonly taskGroup: ReadingV2ProjectedTaskGroup;
  readonly optionSet: ReadingV2ProjectedOptionSet;
  readonly allowReuse: boolean;
  readonly anchorToInteraction: ReadonlyMap<string, ReadingV2ProjectedInteraction>;
  readonly paragraphLabelByAnchorId: ReadonlyMap<string, string>;
}

export interface UseReadingV2InlineHeadingsOptions {
  readonly activeSection?: ReadingV2ProjectedSection;
  readonly activeStimulus?: ReadingV2ProjectedStimulus;
  readonly activeSectionTaskGroups: readonly ReadingV2ProjectedTaskGroup[];
  readonly stimuli: readonly ReadingV2ProjectedStimulus[];
  readonly optionSets: readonly ReadingV2ProjectedOptionSet[];
  readonly answers: Readonly<Record<string, ReadingV2AnswerValue>>;
  readonly disabled: boolean;
  readonly onAnswer: (interaction: ReadingV2ProjectedInteraction, value: ReadingV2AnswerValue) => void;
  readonly onAnswersBatchChange?: (entries: readonly ReadingV2AnswerPatchEntry[]) => void;
  readonly onClear: (interaction: ReadingV2ProjectedInteraction) => void;
  readonly onFocusInteraction: (interaction: ReadingV2ProjectedInteraction) => void;
}

export function resolveActiveInlineHeadingGroupsForSection(input: {
  readonly section?: ReadingV2ProjectedSection;
  readonly activeStimulus?: ReadingV2ProjectedStimulus;
  readonly sectionTaskGroups: readonly ReadingV2ProjectedTaskGroup[];
  readonly stimuli: readonly ReadingV2ProjectedStimulus[];
  readonly optionSets: readonly ReadingV2ProjectedOptionSet[];
}): readonly ActiveInlineHeadingGroup[] {
  const { section, activeStimulus, sectionTaskGroups, stimuli, optionSets } = input;
  if (!activeStimulus || activeStimulus.content.kind !== 'passage-content') {
    return [];
  }

  // Count paragraph claims across ALL requested-inline matching-headings groups BEFORE filtering
  // invalid candidates so a group colliding with a partially-invalid group also falls back cleanly.
  const anchorGroupClaims = new Map<string, Set<string>>();
  for (const taskGroup of sectionTaskGroups) {
    if (
      taskGroup.officialTaskType !== 'matching-headings'
      || parseMatchingHeadingsLayout(taskGroup.layoutHint).display !== 'passage-inline'
    ) {
      continue;
    }
    for (const interaction of taskGroup.interactions) {
      const anchorId = interaction.primaryAnchorId?.trim();
      if (!anchorId) continue;
      let claimants = anchorGroupClaims.get(anchorId);
      if (!claimants) {
        claimants = new Set<string>();
        anchorGroupClaims.set(anchorId, claimants);
      }
      claimants.add(taskGroup.taskGroupId);
    }
  }

  const candidates: ActiveInlineHeadingGroup[] = [];

  for (const taskGroup of sectionTaskGroups) {
    if (taskGroup.officialTaskType !== 'matching-headings') {
      continue;
    }

    const resolution = resolveProjectedMatchingHeadingsInlineLayout(section, stimuli, taskGroup, optionSets);
    if (!resolution.isInlineActive || resolution.passageStimulusId !== activeStimulus.stimulusId) {
      continue;
    }

    const firstMatching = taskGroup.interactions.find(
      (interaction) => interaction.responseShape.kind === 'matching',
    );
    if (!firstMatching || firstMatching.responseShape.kind !== 'matching') {
      continue;
    }

    const optionSet = getOptionSet(optionSets, firstMatching.responseShape.optionSetId);
    if (!optionSet) {
      continue;
    }

    const interactionById = new Map(
      taskGroup.interactions.map((interaction) => [interaction.interactionId, interaction]),
    );
    const anchorToInteraction = new Map<string, ReadingV2ProjectedInteraction>();
    for (const [anchorId, interactionId] of resolution.anchorToInteractionId.entries()) {
      const interaction = interactionById.get(interactionId);
      if (interaction) {
        anchorToInteraction.set(anchorId, interaction);
      }
    }

    const paragraphLabelByAnchorId = new Map(
      resolution.availableParagraphs.map((paragraph) => [paragraph.anchorId, paragraph.label]),
    );

    candidates.push({
      taskGroup,
      optionSet,
      allowReuse: isTaskGroupOptionReuseAllowed(taskGroup),
      anchorToInteraction,
      paragraphLabelByAnchorId,
    });
  }

  // Whole-group safe fallback for EVERY colliding group if two requested-inline groups claim the same paragraph.
  return candidates.filter((candidate) =>
    [...candidate.anchorToInteraction.keys()].every((anchorId) => (anchorGroupClaims.get(anchorId)?.size ?? 0) === 1),
  );
}

export function resolveAllProjectedInlineInteractionIds(input: {
  readonly sections: readonly ReadingV2ProjectedSection[];
  readonly taskGroupsBySection: (section: ReadingV2ProjectedSection) => readonly ReadingV2ProjectedTaskGroup[];
  readonly stimuli: readonly ReadingV2ProjectedStimulus[];
  readonly optionSets: readonly ReadingV2ProjectedOptionSet[];
}): ReadonlySet<string> {
  const { sections, taskGroupsBySection, stimuli, optionSets } = input;
  const ids = new Set<string>();
  const stimulusById = new Map(stimuli.map((stimulus) => [stimulus.stimulusId, stimulus]));

  for (const section of sections) {
    const sectionStimulus = section.stimulusIds
      .map((id) => stimulusById.get(id))
      .find((stimulus): stimulus is ReadingV2ProjectedStimulus => Boolean(stimulus))
      ?? stimuli[0];
    const groups = resolveActiveInlineHeadingGroupsForSection({
      section,
      activeStimulus: sectionStimulus,
      sectionTaskGroups: taskGroupsBySection(section),
      stimuli,
      optionSets,
    });
    for (const group of groups) {
      for (const interaction of group.anchorToInteraction.values()) {
        ids.add(interaction.interactionId);
      }
    }
  }
  return ids;
}

export function useReadingV2InlineHeadings({
  activeSection,
  activeStimulus,
  activeSectionTaskGroups,
  stimuli,
  optionSets,
  answers,
  disabled,
  onAnswer,
  onAnswersBatchChange,
  onClear,
  onFocusInteraction,
}: UseReadingV2InlineHeadingsOptions) {
  const [pickedOptionByGroup, setPickedOptionByGroup] = useState<Readonly<Record<string, string | null>>>({});
  const [selectedSlotByGroup, setSelectedSlotByGroup] = useState<Readonly<Record<string, string | null>>>({});
  const [dragOverSlotId, setDragOverSlotId] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  useEffect(() => {
    setPickedOptionByGroup({});
    setSelectedSlotByGroup({});
    setDragOverSlotId(null);
  }, [activeSection?.sectionId]);

  const activeGroups = useMemo<readonly ActiveInlineHeadingGroup[]>(
    () =>
      resolveActiveInlineHeadingGroupsForSection({
        section: activeSection,
        activeStimulus,
        sectionTaskGroups: activeSectionTaskGroups,
        stimuli,
        optionSets,
      }),
    [activeSection, activeSectionTaskGroups, activeStimulus, optionSets, stimuli],
  );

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

  const { controllerByTaskGroupId, inlineSlotByAnchorId, inlineInteractionIds } = useMemo(() => {
    const controllers = new Map<string, ReadingV2OptionAssignmentController>();
    const slots = new Map<string, ReadingV2InlineHeadingSlotDescriptor>();
    const interactionIds = new Set<string>();

    for (const group of activeGroups) {
      const { taskGroup, optionSet, allowReuse, anchorToInteraction, paragraphLabelByAnchorId } = group;
      const groupId = taskGroup.taskGroupId;
      const interactions = taskGroup.interactions;
      const pickedOptionId = pickedOptionByGroup[groupId] ?? null;
      const selectedSlotId = selectedSlotByGroup[groupId] ?? null;

      const optionById = new Map(optionSet.options.map((option) => [option.optionId, option]));
      const usedOptionIds = new Set<string>();
      for (const interaction of interactions) {
        const value = answers[interaction.interactionId];
        if (typeof value === 'string' && value.trim().length > 0) {
          usedOptionIds.add(value);
        }
      }

      const clearSlot = (interaction: ReadingV2ProjectedInteraction) => {
        if (disabled) return;
        onFocusInteraction(interaction);
        onClear(interaction);
        if (selectedSlotId === interaction.interactionId) {
          setSelectedSlotByGroup((current) => ({ ...current, [groupId]: null }));
        }
        setLiveAnnouncement(`Cleared Question ${interaction.displayNumber}`);
      };

      const assignOption = (
        target: ReadingV2ProjectedInteraction,
        optionId: string,
        sourceSlotId?: string,
      ) => {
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
        setPickedOptionByGroup((current) => ({ ...current, [groupId]: null }));
        setSelectedSlotByGroup((current) => ({ ...current, [groupId]: null }));
        setLiveAnnouncement(announcement);
      };

      const handleSlotClick = (interaction: ReadingV2ProjectedInteraction) => {
        if (disabled) return;
        onFocusInteraction(interaction);
        if (pickedOptionId) {
          assignOption(interaction, pickedOptionId);
          return;
        }
        setSelectedSlotByGroup((current) => ({
          ...current,
          [groupId]: current[groupId] === interaction.interactionId ? null : interaction.interactionId,
        }));
      };

      const handleBankOptionClick = (optionId: string) => {
        if (disabled) return;
        if (selectedSlotId) {
          const target = interactions.find((entry) => entry.interactionId === selectedSlotId);
          if (target) {
            assignOption(target, optionId);
            return;
          }
        }
        setPickedOptionByGroup((current) => ({
          ...current,
          [groupId]: current[groupId] === optionId ? null : optionId,
        }));
      };

      const handleBankOptionDragStart = (event: DragEvent<HTMLElement>, optionId: string) => {
        if (disabled) {
          event.preventDefault();
          return;
        }
        event.dataTransfer.setData(READING_V2_OPTION_ID_MIME, optionId);
        event.dataTransfer.setData('text/plain', optionId);
        event.dataTransfer.effectAllowed = 'move';
      };

      const handleSlotDragStart = (
        event: DragEvent<HTMLElement>,
        interaction: ReadingV2ProjectedInteraction,
        optionId: string,
      ) => {
        if (disabled || !optionId) {
          event.preventDefault();
          return;
        }
        event.dataTransfer.setData(READING_V2_OPTION_ID_MIME, optionId);
        event.dataTransfer.setData('text/plain', optionId);
        event.dataTransfer.setData(READING_V2_SOURCE_SLOT_MIME, interaction.interactionId);
        event.dataTransfer.effectAllowed = 'move';
      };

      const handleSlotDragOver = (event: DragEvent<HTMLElement>, interactionId: string) => {
        if (disabled) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setDragOverSlotId(interactionId);
      };

      const handleSlotDragLeave = (interactionId: string) => {
        setDragOverSlotId((current) => (current === interactionId ? null : current));
      };

      const handleSlotDrop = (event: DragEvent<HTMLElement>, target: ReadingV2ProjectedInteraction) => {
        setDragOverSlotId(null);
        if (disabled) return;
        event.preventDefault();
        const exactOptionId = event.dataTransfer.getData(READING_V2_OPTION_ID_MIME);
        const plainPayload = event.dataTransfer.getData('text/plain');
        const sourceSlotId = event.dataTransfer.getData(READING_V2_SOURCE_SLOT_MIME) || undefined;
        const rawOption = exactOptionId || plainPayload;
        if (!rawOption) return;

        const matched = optionById.get(rawOption)
          ?? optionById.get(rawOption.trim())
          ?? optionSet.options.find((entry) => entry.label.toUpperCase() === rawOption.trim().toUpperCase());
        if (!matched) return;
        assignOption(target, matched.optionId, sourceSlotId);
      };

      const handleBankDrop = (event: DragEvent<HTMLElement>) => {
        if (disabled) return;
        const sourceSlotId = event.dataTransfer.getData(READING_V2_SOURCE_SLOT_MIME);
        if (!sourceSlotId) return;
        event.preventDefault();
        const source = interactions.find((entry) => entry.interactionId === sourceSlotId);
        if (source) {
          clearSlot(source);
        }
      };

      controllers.set(groupId, {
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
      });

      for (const [anchorId, interaction] of anchorToInteraction.entries()) {
        const rawValue = answers[interaction.interactionId];
        const value = typeof rawValue === 'string' ? rawValue : '';
        interactionIds.add(interaction.interactionId);
        slots.set(anchorId, {
          taskGroup,
          interaction,
          optionSet,
          allowReuse,
          paragraphLabel: paragraphLabelByAnchorId.get(anchorId) ?? '',
          value,
          matchedOption: value ? optionById.get(value) : undefined,
          usedOptionIds,
          isSelectedSlot: selectedSlotId === interaction.interactionId,
          isDragOver: dragOverSlotId === interaction.interactionId,
          isPickedActive: Boolean(pickedOptionId),
          disabled,
          assignOption,
          clearSlot,
          handleSlotClick,
          handleSlotDragStart,
          handleSlotDragOver,
          handleSlotDragLeave,
          handleSlotDrop,
        });
      }
    }

    return {
      controllerByTaskGroupId: controllers,
      inlineSlotByAnchorId: slots,
      inlineInteractionIds: interactionIds,
    };
  }, [
    activeGroups,
    answers,
    applyBatch,
    disabled,
    dragOverSlotId,
    liveAnnouncement,
    onClear,
    onFocusInteraction,
    pickedOptionByGroup,
    selectedSlotByGroup,
  ]);

  return {
    controllerByTaskGroupId,
    inlineSlotByAnchorId,
    inlineInteractionIds,
    liveAnnouncement,
  };
}
