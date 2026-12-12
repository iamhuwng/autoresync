import { readingV2Ids, type ReadingV2Document } from '../../../types/readingV2.types';
import {
  READING_V2_TASK_TAXONOMY,
  type ReadingV2CanonicalTaskType,
} from '../../../types/readingV2Taxonomy';
import {
  bindReadingV2SourceRequirement,
  confirmReadingV2CurrentPassageText,
  correctReadingV2SourceQuestionRange,
  interpretReadingV2SourceRequirement,
  resolveReadingV2AnswerKeyRow,
  restoreReadingV2SourceInstruction,
  type ReadingV2AuthoringContext,
  type ReadingV2AuthoringSourceRecord,
  type ReadingV2FindingTarget,
} from '../../../services/reading-v2/readingV2AuthoringQuality.service';
import type { ReadingV2ReviewIssue } from '../../../services/reading-v2/readingV2ReviewIssueMapping.service';
import {
  createManualReadingV2TaskGroup,
  createQuestionForTaskGroup,
  ensurePassageDocument,
  getSectionIdForStimulus,
} from '../../../services/reading-v2/readingV2StudioMutations';
import type { ReadingV2SourceResolutionKind } from './ReadingV2SourceResolutionActions';

export interface ApplySourceResolutionInput {
  readonly document: ReadingV2Document;
  readonly authoringContext: ReadingV2AuthoringContext;
  readonly sourceEvidence: readonly ReadingV2AuthoringSourceRecord[];
  readonly selectedPassageSectionId?: string;
  readonly actorId: string;
  readonly issue: ReadingV2ReviewIssue;
  readonly kind: ReadingV2SourceResolutionKind;
  readonly selection: string | readonly string[];
}

export interface ApplySourceResolutionResult {
  readonly nextDocument: ReadingV2Document;
  readonly nextContext: ReadingV2AuthoringContext;
  readonly focusTaskGroupId?: string;
  readonly focusStimulusId?: string;
  readonly actionName: string;
}

export function applyReadingV2SourceResolution(
  input: ApplySourceResolutionInput,
): ApplySourceResolutionResult | null {
  const {
    document,
    authoringContext,
    sourceEvidence,
    selectedPassageSectionId,
    actorId,
    issue,
    kind,
    selection,
  } = input;

  const requirementId = issue.target.sourceRequirementId ?? (typeof selection === 'string' ? selection : '');
  const requirement = authoringContext.requirements.find((item) => item.requirementId === requirementId);
  if (!requirement) return null;

  let nextDocument = document;
  let nextContext = authoringContext;
  let target: ReadingV2FindingTarget = {
    sectionId: issue.target.sectionId,
    stimulusId: issue.target.stimulusId,
    taskGroupId: issue.target.taskGroupId,
    interactionId: issue.target.interactionId,
    anchorId: issue.target.anchorId,
  };

  const nowIso = new Date().toISOString();
  const source = sourceEvidence.find((entry) => entry.sourceId === requirement.sourceId);

  if (kind === 'exclude') {
    nextContext = resolveReadingV2AnswerKeyRow(authoringContext, requirementId, document, actorId, nowIso);
  } else if (kind === 'restore-instruction') {
    nextDocument = restoreReadingV2SourceInstruction(authoringContext, requirementId, document);
  } else if (kind === 'confirm-passage-text') {
    nextContext = confirmReadingV2CurrentPassageText(authoringContext, requirementId, document, actorId, nowIso);
  } else if (kind === 'question-range') {
    if (!source) throw new Error('Reload the supplied source before correcting its range.');
    const [start, end] = String(selection).split('-').map(Number);
    nextContext = correctReadingV2SourceQuestionRange(authoringContext, requirementId, start, end, source, actorId, nowIso);
  } else if (kind === 'interpret') {
    const group = target.taskGroupId ? document.taskGroups[target.taskGroupId] : undefined;
    if (!group && requirement.kind !== 'instruction') {
      throw new Error('Select a valid question group before changing this interpretation.');
    }
    const authoredBankItems =
      requirement.kind === 'bank' && group
        ? group.optionSetRefs
            .flatMap((id) => document.optionSets[id]?.options ?? [])
            .map((option) => ({ label: option.label, text: option.text, optionId: option.optionId }))
        : undefined;
    nextContext = interpretReadingV2SourceRequirement(
      authoringContext,
      {
        requirementId,
        ...(requirement.kind === 'bank' || requirement.kind === 'instruction' ? {} : { taskType: group!.officialTaskType }),
        ...(authoredBankItems ? { bankItems: authoredBankItems } : {}),
        actorId,
        updatedAt: nowIso,
      },
      document,
      source,
    );
  } else if (kind === 'add') {
    const sel = String(selection);
    if (requirement.kind === 'passage') {
      const created = ensurePassageDocument(document, document.sectionIds.length + 1);
      nextDocument = created.document;
      target = { sectionId: created.sectionId, stimulusId: created.stimulusId };
    } else {
      let group = sel.startsWith('group:') ? document.taskGroups[sel.slice(6)] : undefined;
      if (!group) {
        const taskType = sel.slice(4) as ReadingV2CanonicalTaskType;
        if (!sel.startsWith('new:') || !READING_V2_TASK_TAXONOMY[taskType]) {
          throw new Error('Choose a question group or a question type.');
        }
        nextDocument = createManualReadingV2TaskGroup(
          document,
          taskType,
          requirement.sourceSectionId
            ? readingV2Ids.sectionId(requirement.sourceSectionId)
            : selectedPassageSectionId
              ? readingV2Ids.sectionId(selectedPassageSectionId)
              : undefined,
        );
        group = Object.values(nextDocument.taskGroups).find((item) => !document.taskGroups[item.taskGroupId]);
        if (!group) throw new Error('Could not create a question group.');
        target = { taskGroupId: group.taskGroupId, interactionId: group.interactionIds[0], sectionId: group.sectionId, answerSlotIndex: 0 };
      } else {
        const created = createQuestionForTaskGroup(document, group);
        nextDocument = created.document;
        target = { taskGroupId: group.taskGroupId, interactionId: created.interactionId, sectionId: group.sectionId, answerSlotIndex: 0 };
      }
    }
    nextContext = bindReadingV2SourceRequirement(authoringContext, requirementId, target, nextDocument, source);
  } else {
    const sel = String(selection);
    if (requirement.kind === 'passage') {
      const stimulusId = readingV2Ids.stimulusId(sel);
      target = { stimulusId, sectionId: getSectionIdForStimulus(document, stimulusId) };
    } else if (requirement.kind === 'bank' || requirement.kind === 'instruction') {
      const group = document.taskGroups[sel];
      target = { taskGroupId: sel, sectionId: group?.sectionId };
    } else {
      const [interactionId, slot] = sel.split('#slot:');
      const interaction = document.interactions[interactionId];
      const group = interaction && document.taskGroups[interaction.taskGroupId];
      target = {
        interactionId,
        taskGroupId: group?.taskGroupId,
        sectionId: group?.sectionId,
        ...(slot !== undefined ? { answerSlotIndex: Number(slot) } : {}),
      };
    }
    nextContext = bindReadingV2SourceRequirement(authoringContext, requirementId, target, nextDocument, source);
  }

  const focusStimulusId =
    target.stimulusId ?? (target.sectionId ? nextDocument.sections[target.sectionId]?.stimulusIds[0] : undefined);
  const actionName =
    kind === 'add'
      ? 'sourceRequirementAdd'
      : kind === 'interpret' || kind === 'restore-instruction'
        ? 'sourceInterpretationChange'
        : kind === 'exclude' || kind === 'confirm-passage-text' || kind === 'question-range'
          ? 'sourceScopeCorrection'
          : 'sourceRequirementLink';

  return {
    nextDocument,
    nextContext,
    focusTaskGroupId: target.taskGroupId,
    focusStimulusId,
    actionName,
  };
}
