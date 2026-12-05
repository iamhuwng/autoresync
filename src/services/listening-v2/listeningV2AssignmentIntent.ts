import type { HomeworkAssignmentIntent } from '../../components/homework/HomeworkAssignmentFlow';
import type { BulkHomeworkDraftInput, BulkHomeworkSessionItem } from '../../components/homework/bulkHomeworkSession';
import type { HomeworkContentRef } from '../../types/homework.types';
import { createHomeworkAssignmentViaWorker } from '../homeworkAssignmentClient';

export interface ListeningV2AssignmentTarget {
  readonly id: string;
  readonly version: string;
  readonly title: string;
}

export function listeningV2AssignmentIntent(input: ListeningV2AssignmentTarget): HomeworkAssignmentIntent {
  const contentRef: HomeworkContentRef = {
    contentKind: 'ielts_listening', contentId: input.id, title: input.title,
    source: 'listening-v2', version: input.version,
  };
  return {
    kind: 'material', materialId: input.id, materialFilter: 'test',
    material: {
      id: input.id, title: input.title, type: 'test', skill: 'listening', versionKey: input.version,
    },
    contentRef,
    createHomeworkAssignment: (assignment) => createHomeworkAssignmentViaWorker({ ...assignment, contentRef }),
  };
}

export function listeningV2BatchAssignmentIntent(
  targets: readonly ListeningV2AssignmentTarget[],
): HomeworkAssignmentIntent {
  if (targets.length === 1) return listeningV2AssignmentIntent(targets[0]);
  const items = targets.map((t): BulkHomeworkSessionItem<ListeningV2AssignmentTarget> => ({
    kind: 'listening-v2-part',
    item: t,
    contentRef: {
      contentKind: 'ielts_listening',
      contentId: t.id,
      title: t.title,
      source: 'listening-v2',
      version: t.version,
    },
  })) as [BulkHomeworkSessionItem, ...BulkHomeworkSessionItem[]];

  return {
    kind: 'batch',
    items,
    mapItemToModalProps: (sessionItem) => {
      const target = sessionItem.item as ListeningV2AssignmentTarget;
      return {
        preselectedMaterialId: target.id,
        preselectedMaterialFilter: 'test',
        preselectedMaterial: {
          id: target.id,
          title: target.title,
          type: 'test',
          skill: 'listening',
          versionKey: target.version,
        },
        preselectedContentRef: sessionItem.contentRef,
      };
    },
    submitItem: (draftInput: BulkHomeworkDraftInput, index: number) => {
      const contentRef = draftInput.contentRef ?? items[index].contentRef;
      return createHomeworkAssignmentViaWorker({
        ...draftInput,
        contentRef,
      });
    },
  };
}
