import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from '../../../modern';
import type {
  ListeningV2Document,
  ListeningV2Interaction,
  ListeningV2TaskGroup,
} from '../../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../../services/listening-v2/listeningV2Numbering.service';
import { extractTemplateInteractionIds } from '../../../../services/listening-v2/listeningV2TextNormalization';
import { appendBlankTokenToTemplate } from '../../../../services/listening-v2/listeningV2RichText';
import type { ListeningV2PatchDocumentFn } from '../listeningV2Studio.types';
import {
  nextStudioId,
  pruneOrphanedTemplateInteractions,
  removeTemplateBlankFromDocument,
} from '../listeningV2StudioFactories';
import { reconcileTemplateEdit, type InlineTemplateChangeMeta } from '../primitives';
import {
  formatRemovedQuestionsToast,
  isInteractionOwnedByGroup,
} from './completionEditorHelpers';
import type { ActiveBlankTarget } from './CompletionTextKeyControls';

export interface PruneGroupResult {
  readonly doc: ListeningV2Document;
  readonly removedQuestions: readonly number[];
}

/**
 * Replaces `doc.taskGroups[taskGroupId]` with `nextGroup`, prunes orphaned
 * template interactions, and returns sorted removed question numbers.
 */
export function pruneGroupAndCollectRemovedQuestions(
  doc: ListeningV2Document,
  taskGroupId: string,
  nextGroup: ListeningV2TaskGroup,
): PruneGroupResult {
  const prevGroup = doc.taskGroups[taskGroupId];
  const prevIds = prevGroup?.interactionIds ?? [];
  const prevNumbering = deriveListeningV2Numbers(doc);
  const pruned = pruneOrphanedTemplateInteractions(
    { ...doc, taskGroups: { ...doc.taskGroups, [taskGroupId]: nextGroup } },
    taskGroupId,
  );
  const nextIdSet = new Set(pruned.taskGroups[taskGroupId]?.interactionIds ?? []);
  const removedQuestions = prevIds
    .filter((id) => !nextIdSet.has(id))
    .flatMap((id) => prevNumbering.byInteractionId[id]?.numbers ?? [])
    .sort((a, b) => a - b);
  return { doc: pruned, removedQuestions };
}

export interface UseCompletionBlankActionsOptions {
  readonly doc: ListeningV2Document;
  readonly taskGroupId: string;
  readonly taskType: ListeningV2TaskGroup['taskType'];
  readonly editingLocked: boolean;
  readonly onPatchDocument: ListeningV2PatchDocumentFn;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly createInteraction: (
    interactionId: string,
    group: ListeningV2TaskGroup,
    seedAnswer?: string,
  ) => ListeningV2Interaction;
}

export function useCompletionBlankActions({
  doc,
  taskGroupId,
  taskType,
  editingLocked,
  onPatchDocument,
  onTrackAction,
  createInteraction,
}: UseCompletionBlankActionsOptions) {
  const pendingSeedRef = useRef<{ readonly interactionId: string; readonly seedAnswer?: string } | null>(null);
  const blankInsertSourceRef = useRef<'inline' | 'button'>('inline');
  const [activeBlank, setActiveBlank] = useState<ActiveBlankTarget | null>(null);

  /**
   * Runs a cursor-aware editor insert triggered by a "+ Blank" button so the resulting
   * synchronous `commitTemplateChange` is tracked with `source: 'button'`.
   */
  const runButtonBlankInsert = useCallback((insert: () => boolean): boolean => {
    blankInsertSourceRef.current = 'button';
    try {
      return insert();
    } finally {
      blankInsertSourceRef.current = 'inline';
    }
  }, []);

  const handleBlankClick = useCallback(
    (interactionId: string, anchorEl: HTMLElement) => {
      if (editingLocked) return;
      if (!isInteractionOwnedByGroup(doc, taskGroupId, interactionId)) {
        toast.warning('Unresolved placeholder — delete it or replace with a blank.');
        return;
      }
      setActiveBlank({ interactionId, anchorEl });
    },
    [doc, editingLocked, taskGroupId],
  );

  const handleCreateBlank = useCallback((seedAnswer?: string) => {
    const interactionId = nextStudioId('int');
    pendingSeedRef.current = { interactionId, seedAnswer };
    return { interactionId };
  }, []);

  const commitTemplateChange = useCallback(
    (params: {
      readonly fieldKind: string;
      readonly editLabel: string;
      readonly coalesceKey: string;
      readonly prevTemplate: string;
      readonly nextTemplate: string;
      readonly meta?: InlineTemplateChangeMeta;
      readonly applyTemplate: (group: ListeningV2TaskGroup, tpl: string) => ListeningV2TaskGroup;
    }) => {
      const prevTokens = extractTemplateInteractionIds(params.prevTemplate);
      const nextTokenSet = new Set(extractTemplateInteractionIds(params.nextTemplate));
      const hasRemovals = prevTokens.some((id) => !nextTokenSet.has(id));
      const isCreateBlank = params.meta?.reason === 'create-blank';
      const patchOptions = isCreateBlank
        ? { label: 'Inserted blank' }
        : hasRemovals
          ? { label: 'Removed blank' }
          : { label: params.editLabel, coalesceKey: params.coalesceKey };

      const seedPayload = pendingSeedRef.current;
      pendingSeedRef.current = null;
      let removedQuestions: readonly number[] = [];
      let insertedQuestionLabel: string | null = null;
      let mutated = false;

      const applied = onPatchDocument((current) => {
        const result = reconcileTemplateEdit(current, {
          taskGroupId,
          fieldKind: params.fieldKind,
          nextTemplate: params.nextTemplate,
          applyTemplate: params.applyTemplate,
          createInteraction: (id, g) =>
            createInteraction(id, g, seedPayload?.interactionId === id ? seedPayload.seedAnswer : undefined),
        });
        mutated = result.doc !== current;
        removedQuestions = result.removedQuestionNumbers;
        if (isCreateBlank && result.addedInteractionIds.length > 0) {
          insertedQuestionLabel =
            deriveListeningV2Numbers(result.doc).byInteractionId[result.addedInteractionIds[0]!]?.displayRange ?? null;
        }
        return result.doc;
      }, patchOptions);

      if (applied === false || !mutated) return;
      if (removedQuestions.length > 0) {
        onTrackAction?.('listeningV2StudioCompletionBlankRemove', { taskType, taskGroupId });
        toast.info(formatRemovedQuestionsToast(removedQuestions));
      } else if (insertedQuestionLabel) {
        onTrackAction?.('listeningV2StudioCompletionBlankInsert', { taskType, taskGroupId, source: blankInsertSourceRef.current });
        toast.info(`Inserted Q${insertedQuestionLabel}`);
      }
    },
    [createInteraction, onPatchDocument, onTrackAction, taskGroupId, taskType],
  );

  const appendBlankToField = useCallback(
    (params: {
      readonly fieldKind: string;
      readonly getTargetTemplate: (group: ListeningV2TaskGroup) => string | null;
      readonly applyTemplate: (group: ListeningV2TaskGroup, tpl: string) => ListeningV2TaskGroup;
    }) => {
      if (editingLocked) return;
      const interactionId = nextStudioId('int');
      let insertedQuestionLabel: string | null = null;
      let mutated = false;
      const applied = onPatchDocument(
        (current) => {
          const g = current.taskGroups[taskGroupId];
          if (!g) return current;
          const prevTpl = params.getTargetTemplate(g);
          if (prevTpl === null) return current;
          const nextTemplate = appendBlankTokenToTemplate(prevTpl, interactionId);
          const result = reconcileTemplateEdit(current, {
            taskGroupId,
            fieldKind: params.fieldKind,
            nextTemplate,
            applyTemplate: params.applyTemplate,
            createInteraction: (id, grp) => createInteraction(id, grp),
          });
          mutated = result.doc !== current;
          insertedQuestionLabel =
            deriveListeningV2Numbers(result.doc).byInteractionId[interactionId]?.displayRange ?? null;
          return result.doc;
        },
        { label: 'Inserted blank' },
      );
      if (applied === false || !mutated) return;
      onTrackAction?.('listeningV2StudioCompletionBlankInsert', { taskType, taskGroupId, source: 'button' });
      if (insertedQuestionLabel) toast.info(`Inserted Q${insertedQuestionLabel}`);
    },
    [createInteraction, editingLocked, onPatchDocument, onTrackAction, taskGroupId, taskType],
  );

  const handleRemoveBlankFromPopover = useCallback(
    (interactionId: string) => {
      if (editingLocked) return;
      let mutated = false;
      let removedQuestions: readonly number[] = [];
      const applied = onPatchDocument(
        (current) => {
          if (!isInteractionOwnedByGroup(current, taskGroupId, interactionId)) return current;
          const prevNumbers = deriveListeningV2Numbers(current).byInteractionId[interactionId]?.numbers ?? [];
          const nextDoc = removeTemplateBlankFromDocument(current, taskGroupId, interactionId);
          const nextGroup = nextDoc.taskGroups[taskGroupId];
          if (nextGroup && !nextGroup.interactionIds.includes(interactionId)) {
            mutated = true;
            removedQuestions = prevNumbers;
          }
          return nextDoc;
        },
        { label: 'Removed blank' },
      );
      setActiveBlank(null);
      if (applied === false || !mutated || removedQuestions.length === 0) return;
      onTrackAction?.('listeningV2StudioCompletionBlankRemove', { taskType, taskGroupId });
      toast.info(formatRemovedQuestionsToast(removedQuestions));
    },
    [editingLocked, onPatchDocument, onTrackAction, taskGroupId, taskType],
  );

  return {
    activeBlank,
    setActiveBlank,
    handleBlankClick,
    handleCreateBlank,
    commitTemplateChange,
    appendBlankToField,
    runButtonBlankInsert,
    handleRemoveBlankFromPopover,
  };
}

/**
 * Focuses a newly inserted item inside `rootRef` matching `[dataAttr="id"]`.
 */
export function usePendingItemFocus(
  rootRef: React.RefObject<HTMLDivElement | null>,
  pendingIdRef: React.MutableRefObject<string | null>,
  dataAttr: string,
  targetSelector: string,
  dep: unknown,
): void {
  useEffect(() => {
    const focusId = pendingIdRef.current;
    if (!focusId || !rootRef.current) return;
    const escaped =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(focusId)
        : focusId.replace(/"/g, '\\"');
    const rowEl = rootRef.current.querySelector<HTMLElement>(`[${dataAttr}="${escaped}"]`);
    const target = rowEl?.querySelector<HTMLElement>(targetSelector);
    if (target) {
      pendingIdRef.current = null;
      target.focus();
    }
  }, [rootRef, pendingIdRef, dataAttr, targetSelector, dep]);
}
