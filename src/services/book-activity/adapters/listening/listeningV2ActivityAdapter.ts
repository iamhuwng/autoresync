import type {
  ListeningV2OptionSet,
  ListeningV2TaskGroup,
} from '../../../../types/listeningV2.types';
import type {
  ListeningV2StudentPart,
  ListeningV2StudentProjection,
} from '../../../listening-v2/listeningV2Projection.service';
import type { StudentActivityProjection } from '../../../../types/bookActivity.types';
import type {
  BookActivityAdapterContext,
  BookActivityAdapterResult,
  BookActivityAuthorizedAssetRef,
} from '../bookActivityAdapter.types';
import {
  createBookActivityAdapterProjection,
  type AdapterInteraction,
} from '../bookActivityAdapterProjection.service';

export interface ListeningV2BookActivityAdapterInput {
  readonly projection: ListeningV2StudentProjection;
  readonly contextForTaskGroup?: (
    taskGroupId: string,
    part: ListeningV2StudentPart,
  ) => BookActivityAdapterContext | undefined;
}

const failure = (
  code: Exclude<BookActivityAdapterResult, { ok: true }>['code'],
  path: string,
  message: string,
): BookActivityAdapterResult => ({ ok: false, code, path, message });

function resolveTypeId(group: ListeningV2TaskGroup): string {
  switch (group.taskType) {
    case 'form-completion':
      return 'listening-form-completion';
    case 'note-completion':
      return 'listening-note-completion';
    case 'table-completion':
      return 'listening-table-completion';
    case 'sentence-completion':
      return 'listening-sentence-completion';
    case 'summary-completion-text':
    case 'summary-completion-list':
      return 'listening-summary-completion';
    case 'flowchart-completion-text':
    case 'flowchart-completion-list':
      return 'listening-flowchart-completion';
    case 'short-answer':
      return 'listening-short-answer';
    case 'multiple-choice':
      return 'listening-multiple-choice-single';
    case 'multiple-select':
      return 'listening-multiple-choice-multiple';
    case 'matching':
      return 'listening-matching';
    case 'visual-labelling':
      return group.visualKind === 'diagram'
        ? 'listening-diagram-labelling'
        : 'listening-map-plan-labelling';
  }
}

function mapOptionSetItems(optionSet: ListeningV2OptionSet) {
  return optionSet.items.map((item) => ({
    itemId: item.label,
    label: item.text ? `${item.label}. ${item.text}` : item.label,
  }));
}

function adaptGroupInteractions(
  projection: ListeningV2StudentProjection,
  group: ListeningV2TaskGroup,
): AdapterInteraction[] | null {
  switch (group.taskType) {
    case 'form-completion':
    case 'note-completion':
    case 'table-completion':
    case 'sentence-completion':
    case 'summary-completion-text':
    case 'flowchart-completion-text':
      return group.interactionIds.map((interactionId) => {
        const numbering = projection.numbering.byInteractionId[interactionId];
        const qLabel = numbering?.displayRange ?? interactionId;
        return {
          family: 'text-entry' as const,
          interactionId,
          prompt: `Question ${qLabel}`,
          questionLabel: qLabel,
        };
      });

    case 'summary-completion-list':
    case 'flowchart-completion-list': {
      const optionSet = projection.optionSets[group.optionSetId];
      if (!optionSet || optionSet.items.length === 0) return null;
      const options = mapOptionSetItems(optionSet);
      return group.interactionIds.map((interactionId) => {
        const numbering = projection.numbering.byInteractionId[interactionId];
        const qLabel = numbering?.displayRange ?? interactionId;
        return {
          family: 'choice' as const,
          interactionId,
          prompt: `Question ${qLabel}`,
          questionLabel: qLabel,
          options,
        };
      });
    }

    case 'short-answer': {
      const interactions: AdapterInteraction[] = [];
      for (const item of group.items) {
        const numbering = projection.numbering.byInteractionId[item.interactionId];
        const numbers = numbering?.numbers ?? [1];
        if (item.slotCount > 1) {
          numbers.forEach((num, slotIdx) => {
            interactions.push({
              family: 'text-entry',
              interactionId: `${item.interactionId}:slot-${slotIdx + 1}`,
              prompt: `${item.prompt} (${slotIdx + 1}/${item.slotCount})`,
              questionLabel: String(num),
            });
          });
        } else {
          interactions.push({
            family: 'text-entry',
            interactionId: item.interactionId,
            prompt: item.prompt,
            questionLabel: numbering?.displayRange ?? item.interactionId,
          });
        }
      }
      return interactions;
    }

    case 'multiple-choice': {
      const interactions: AdapterInteraction[] = [];
      for (const item of group.items) {
        const optionSet = projection.optionSets[item.optionSetId];
        if (!optionSet || optionSet.items.length === 0) return null;
        const numbering = projection.numbering.byInteractionId[item.interactionId];
        interactions.push({
          family: 'choice',
          interactionId: item.interactionId,
          prompt: item.prompt,
          questionLabel: numbering?.displayRange ?? item.interactionId,
          options: mapOptionSetItems(optionSet),
        });
      }
      return interactions;
    }

    case 'multiple-select': {
      const optionSet = projection.optionSets[group.optionSetId];
      if (!optionSet || optionSet.items.length === 0) return null;
      const interactionId = group.interactionIds[0];
      if (!interactionId) return null;
      const numbering = projection.numbering.byInteractionId[interactionId];
      return [
        {
          family: 'choice',
          interactionId,
          prompt: group.prompt,
          questionLabel: numbering?.displayRange ?? interactionId,
          options: mapOptionSetItems(optionSet),
          requiredSelectionCount: group.selectionLimit,
        },
      ];
    }

    case 'matching': {
      const optionSet = projection.optionSets[group.optionSetId];
      if (!optionSet || optionSet.items.length === 0 || group.items.length === 0) return null;
      const numbering = projection.numbering.byTaskGroupId[group.taskGroupId];
      return [
        {
          family: 'matching',
          interactionId: group.taskGroupId,
          prompt: group.instructions || group.optionBankTitle,
          questionLabel: numbering?.displayRange,
          leftItems: group.items.map((item) => {
            const qNum = projection.numbering.byInteractionId[item.interactionId]?.displayRange;
            return {
              itemId: item.interactionId,
              label: qNum ? `${qNum}. ${item.prompt}` : item.prompt,
            };
          }),
          rightItems: mapOptionSetItems(optionSet),
          allowOptionReuse: group.allowReuse,
        },
      ];
    }

    case 'visual-labelling': {
      const optionSet = group.optionSetId ? projection.optionSets[group.optionSetId] : undefined;
      if (group.presentation !== 'text-entry' && (!optionSet || optionSet.items.length === 0)) {
        return null;
      }
      const options = optionSet ? mapOptionSetItems(optionSet) : undefined;
      return group.items.map((item) => {
        const numbering = projection.numbering.byInteractionId[item.interactionId];
        const qLabel = numbering?.displayRange ?? item.interactionId;
        if (options && group.presentation !== 'text-entry') {
          return {
            family: 'choice' as const,
            interactionId: item.interactionId,
            prompt: item.label,
            questionLabel: qLabel,
            options,
          };
        }
        return {
          family: 'text-entry' as const,
          interactionId: item.interactionId,
          prompt: item.label,
          questionLabel: qLabel,
        };
      });
    }
  }
}

function buildAssetRefsForGroup(
  part: ListeningV2StudentPart,
  group: ListeningV2TaskGroup,
  provided?: readonly BookActivityAuthorizedAssetRef[],
): readonly BookActivityAuthorizedAssetRef[] {
  const refs: BookActivityAuthorizedAssetRef[] = [...(provided ?? [])];
  const hasAudio = refs.some((r) => r.kind === 'audio');
  if (!hasAudio) {
    const audioAssetId = part.audio?.assetId || `${part.partId}-audio`;
    refs.push({
      assetId: audioAssetId,
      kind: 'audio',
      sourceRef: `listening-v2:${part.partId}:audio`,
    });
  }
  if (group.taskType === 'visual-labelling') {
    const hasImage = refs.some((r) => r.kind === 'image');
    if (!hasImage && group.imageUrl) {
      refs.push({
        assetId: `${group.taskGroupId}-image`,
        kind: 'image',
        sourceRef: `listening-v2:${group.taskGroupId}:image`,
      });
    }
  }
  return refs;
}

/**
 * Adapts a Listening V2 student-safe projection (all 13 canonical task types)
 * into Book Materials `StudentActivityProjection` records.
 */
export function adaptListeningV2ProjectionToBookActivities(
  input: ListeningV2BookActivityAdapterInput,
): BookActivityAdapterResult {
  const { projection } = input;
  if (!projection || projection.engine !== 'listening-v2' || !Array.isArray(projection.parts)) {
    return failure('malformed-export', '$.projection', 'Valid Listening V2 student projection is required.');
  }

  const projections: StudentActivityProjection[] = [];

  for (const part of projection.parts) {
    for (const groupId of part.taskGroupIds) {
      const group = projection.taskGroups[groupId];
      if (!group) {
        return failure(
          'malformed-export',
          `$.projection.taskGroups.${groupId}`,
          `Task group ${groupId} is missing from projection.`,
        );
      }

      const interactions = adaptGroupInteractions(projection, group);
      if (!interactions || interactions.length === 0) {
        return failure(
          'malformed-export',
          `$.projection.taskGroups.${groupId}`,
          `Task group ${groupId} (${group.taskType}) produced no valid interactions.`,
        );
      }

      const callerContext = input.contextForTaskGroup?.(groupId, part);
      const groupNumbering = projection.numbering.byTaskGroupId[group.taskGroupId];
      const context: BookActivityAdapterContext = {
        authorizedAssetRefs: buildAssetRefsForGroup(part, group, callerContext?.authorizedAssetRefs),
        sourceContext: callerContext?.sourceContext ?? {
          available: true,
          sourcePartLabel: projection.materialKind === 'listening-v2-part' ? (part.title || projection.title) : `Part ${part.partNumber}: ${part.title}`,
          sourceExerciseLabel: groupNumbering ? `Questions ${groupNumbering.displayRange}` : group.taskGroupId,
          description: group.instructions || part.title,
        },
      };

      const adapted = createBookActivityAdapterProjection({
        taxonomyId: 'ielts-listening',
        typeId: resolveTypeId(group),
        title: `${part.title} — ${group.taskType}`,
        instructions: [group.instructions || 'Listen and answer the questions.'],
        interactions,
        context,
      });

      if (!adapted.ok) {
        return adapted;
      }
      projections.push(...adapted.projections);
    }
  }

  if (projections.length === 0) {
    return failure('malformed-export', '$.projection.parts', 'Projection contains no adaptable task groups.');
  }

  return { ok: true, projections };
}
