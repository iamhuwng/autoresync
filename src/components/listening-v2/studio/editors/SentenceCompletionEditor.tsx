import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '../../../modern';
import type { ListeningV2SentenceCompletionGroup } from '../../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../../services/listening-v2/listeningV2Numbering.service';
import { extractTemplateInteractionIds } from '../../../../services/listening-v2/listeningV2TextNormalization';
import type { ListeningV2StudioEditorProps } from '../listeningV2Studio.types';
import { nextStudioId } from '../listeningV2StudioFactories';
import {
  BlankPillProvider,
  InlineTemplateEditor,
  reconcileTemplateEdit,
  type InlineTemplateChangeMeta,
} from '../primitives';
import {
  buildTextEntryAuditRows,
  buildTextEntryBlankPills,
  createTextEntryInteraction,
  formatRemovedQuestionsToast,
  isInteractionOwnedByGroup,
  moveArrayItem,
  orderInteractionIdsByTemplates,
  templatePreviewWithBlanks,
} from './completionEditorHelpers';
import {
  CompletionTextKeyControls,
  type ActiveBlankTarget,
} from './CompletionTextKeyControls';
import './completionEditors.css';

export const SentenceCompletionEditor: React.FC<
  ListeningV2StudioEditorProps<ListeningV2SentenceCompletionGroup>
> = ({
  group,
  doc,
  numbering,
  onPatchDocument,
  editingLocked = false,
  onFindInTranscript,
  onTrackAction,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pendingFocusInteractionIdRef = useRef<string | null>(null);
  const pendingSeedRef = useRef<{ readonly interactionId: string; readonly seedAnswer?: string } | null>(null);
  const [activeBlank, setActiveBlank] = useState<ActiveBlankTarget | null>(null);

  useEffect(() => {
    const focusId = pendingFocusInteractionIdRef.current;
    if (!focusId || !rootRef.current) return;
    const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(focusId)
      : focusId.replace(/"/g, '\\"');
    const rowEl = rootRef.current.querySelector<HTMLElement>(`[data-interaction-id="${escaped}"]`);
    const target = rowEl?.querySelector<HTMLElement>('[role="textbox"]');
    if (target) {
      pendingFocusInteractionIdRef.current = null;
      target.focus();
    }
  }, [group.items]);

  const pillsByInteractionId = useMemo(
    () => buildTextEntryBlankPills(doc, group, numbering, activeBlank?.interactionId),
    [doc, group, numbering, activeBlank?.interactionId],
  );

  const auditRows = useMemo(() => {
    const contextById: Record<string, string> = {};
    group.items.forEach((item, idx) => {
      contextById[item.interactionId] = templatePreviewWithBlanks(item.template) || `Sentence ${idx + 1}`;
    });
    return buildTextEntryAuditRows(doc, group, numbering, contextById);
  }, [doc, group, numbering]);

  const handleBlankClick = useCallback(
    (interactionId: string, anchorEl: HTMLElement) => {
      if (editingLocked) return;
      if (!isInteractionOwnedByGroup(doc, group.taskGroupId, interactionId)) {
        toast.warning('Unresolved placeholder — delete it or replace with a blank.');
        return;
      }
      setActiveBlank({ interactionId, anchorEl });
    },
    [doc, editingLocked, group.taskGroupId],
  );

  const pillContextValue = useMemo(
    () => ({ pillsByInteractionId, onBlankClick: handleBlankClick, disabled: editingLocked }),
    [pillsByInteractionId, handleBlankClick, editingLocked],
  );

  const handleCreateBlank = useCallback((seedAnswer?: string) => {
    const interactionId = nextStudioId('int');
    pendingSeedRef.current = { interactionId, seedAnswer };
    return { interactionId };
  }, []);

  const handleLastBlankDeleteBlocked = useCallback(() => {
    toast.info('A sentence group must keep at least one blank.');
  }, []);

  const handleSentenceTemplateChange = useCallback(
    (
      itemInteractionId: string,
      prevTemplate: string,
      nextTemplate: string,
      meta?: InlineTemplateChangeMeta,
    ) => {
      const prevTokens = extractTemplateInteractionIds(prevTemplate);
      const nextTokens = extractTemplateInteractionIds(nextTemplate);
      const removedSoleBlank = prevTokens.length > 0 && nextTokens.length === 0;
      const isCreateBlank = meta?.reason === 'create-blank';
      const patchOptions = isCreateBlank
        ? { label: 'Inserted blank' }
        : removedSoleBlank
          ? { label: 'Removed sentence' }
          : { label: 'Edited sentence', coalesceKey: `group:${group.taskGroupId}:sentence:${itemInteractionId}:template` };

      const seedPayload = pendingSeedRef.current;
      pendingSeedRef.current = null;
      let removedQuestions: readonly number[] = [];
      let insertedQuestionLabel: string | null = null;
      let mutated = false;

      const applied = onPatchDocument((current) => {
        const currentGroup = current.taskGroups[group.taskGroupId];
        if (!currentGroup || currentGroup.taskType !== 'sentence-completion') return current;
        if (removedSoleBlank && currentGroup.items.length <= 1) return current;

        const result = reconcileTemplateEdit(current, {
          taskGroupId: group.taskGroupId,
          fieldKind: `sentence:${itemInteractionId}`,
          nextTemplate,
          applyTemplate: (g, tpl) =>
            g.taskType === 'sentence-completion'
              ? { ...g, items: g.items.map((e) => (e.interactionId === itemInteractionId ? { ...e, template: tpl } : e)) }
              : g,
          createInteraction: (interactionId, g) =>
            createTextEntryInteraction(
              interactionId,
              g.taskGroupId,
              g.partId,
              seedPayload?.interactionId === interactionId ? seedPayload.seedAnswer : undefined,
            ),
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
        onTrackAction?.('listeningV2StudioCompletionBlankRemove', { taskType: 'sentence-completion', taskGroupId: group.taskGroupId });
        toast.info(formatRemovedQuestionsToast(removedQuestions));
      } else if (insertedQuestionLabel) {
        onTrackAction?.('listeningV2StudioCompletionBlankInsert', { taskType: 'sentence-completion', taskGroupId: group.taskGroupId, source: 'inline' });
        toast.info(`Inserted Q${insertedQuestionLabel}`);
      }
    },
    [group.taskGroupId, onPatchDocument, onTrackAction],
  );

  const handleInsertSentenceAt = useCallback(
    (insertIndex: number, focusInserted = false) => {
      if (editingLocked) return;
      const newInteractionId = nextStudioId('int');
      let insertedQuestionLabel: string | null = null;
      let mutated = false;

      const applied = onPatchDocument(
        (current) => {
          const g = current.taskGroups[group.taskGroupId];
          if (!g || g.taskType !== 'sentence-completion') return current;
          const nextItems = [...g.items];
          nextItems.splice(insertIndex, 0, { interactionId: newInteractionId, template: `{{${newInteractionId}}}` });
          const updatedGroup: ListeningV2SentenceCompletionGroup = {
            ...g,
            items: nextItems,
            interactionIds: [...g.interactionIds, newInteractionId],
          };
          const nextDoc = {
            ...current,
            taskGroups: {
              ...current.taskGroups,
              [group.taskGroupId]: { ...updatedGroup, interactionIds: orderInteractionIdsByTemplates(updatedGroup) },
            },
            interactions: {
              ...current.interactions,
              [newInteractionId]: createTextEntryInteraction(newInteractionId, g.taskGroupId, g.partId),
            },
          };
          mutated = true;
          insertedQuestionLabel =
            deriveListeningV2Numbers(nextDoc).byInteractionId[newInteractionId]?.displayRange ?? null;
          return nextDoc;
        },
        { label: 'Added sentence' },
      );

      if (applied === false || !mutated) return;
      if (focusInserted) pendingFocusInteractionIdRef.current = newInteractionId;
      onTrackAction?.('listeningV2StudioCompletionItemMutate', { taskType: 'sentence-completion', taskGroupId: group.taskGroupId, operation: 'add' });
      toast.info(insertedQuestionLabel ? `Added sentence Q${insertedQuestionLabel}` : 'Added sentence');
    },
    [editingLocked, group.taskGroupId, onPatchDocument, onTrackAction],
  );

  const handleMoveSentence = useCallback(
    (itemIndex: number, direction: -1 | 1) => {
      if (editingLocked) return;
      let mutated = false;
      const applied = onPatchDocument(
        (current) => {
          const g = current.taskGroups[group.taskGroupId];
          if (!g || g.taskType !== 'sentence-completion') return current;
          const nextItems = moveArrayItem(g.items, itemIndex, direction);
          if (!nextItems) return current;
          mutated = true;
          const reordered: ListeningV2SentenceCompletionGroup = { ...g, items: nextItems };
          return {
            ...current,
            taskGroups: {
              ...current.taskGroups,
              [group.taskGroupId]: { ...reordered, interactionIds: orderInteractionIdsByTemplates(reordered) },
            },
          };
        },
        { label: 'Reordered sentences' },
      );
      if (applied === false || !mutated) return;
      onTrackAction?.('listeningV2StudioCompletionItemMutate', { taskType: 'sentence-completion', taskGroupId: group.taskGroupId, operation: 'reorder' });
    },
    [editingLocked, group.taskGroupId, onPatchDocument, onTrackAction],
  );

  const handleRemoveSentenceByInteractionId = useCallback(
    (interactionId: string) => {
      if (editingLocked) return;
      let mutated = false;
      let removedQuestions: readonly number[] = [];

      const applied = onPatchDocument(
        (current) => {
          const g = current.taskGroups[group.taskGroupId];
          if (!g || g.taskType !== 'sentence-completion' || g.items.length <= 1) return current;
          if (!g.items.some((entry) => entry.interactionId === interactionId)) return current;
          removedQuestions = deriveListeningV2Numbers(current).byInteractionId[interactionId]?.numbers ?? [];
          const nextInteractions = { ...current.interactions };
          if (nextInteractions[interactionId]?.taskGroupId === group.taskGroupId) {
            delete nextInteractions[interactionId];
          }
          mutated = true;
          return {
            ...current,
            taskGroups: {
              ...current.taskGroups,
              [group.taskGroupId]: {
                ...g,
                items: g.items.filter((entry) => entry.interactionId !== interactionId),
                interactionIds: g.interactionIds.filter((id) => id !== interactionId),
              },
            },
            interactions: nextInteractions,
          };
        },
        { label: 'Removed sentence' },
      );

      if (activeBlank?.interactionId === interactionId) setActiveBlank(null);
      if (applied === false || !mutated) return;
      onTrackAction?.('listeningV2StudioCompletionItemMutate', { taskType: 'sentence-completion', taskGroupId: group.taskGroupId, operation: 'remove' });
      if (removedQuestions.length > 0) toast.info(formatRemovedQuestionsToast(removedQuestions));
    },
    [activeBlank?.interactionId, editingLocked, group.taskGroupId, onPatchDocument, onTrackAction],
  );

  const canDeleteSoleBlank = group.items.length > 1;

  return (
    <div ref={rootRef} className="lisv2-comp-editor" data-testid="lisv2-sentence-completion-editor">
      <div className="lisv2-comp-paper">
        <BlankPillProvider value={pillContextValue}>
          <div className="lisv2-studio-sentence-list" role="list" aria-label="Sentences">
            {group.items.map((item, idx) => {
              const qLabel = numbering.byInteractionId[item.interactionId]?.displayRange ?? String(idx + 1);
              const allowCreateBlank = !editingLocked && extractTemplateInteractionIds(item.template).length === 0;

              return (
                <div
                  key={item.interactionId}
                  role="listitem"
                  className="lisv2-studio-sentence-row"
                  data-interaction-id={item.interactionId}
                  tabIndex={-1}
                >
                  <span className="lisv2-studio-sentence-qbadge">Q{qLabel}</span>
                  <div className="lisv2-studio-sentence-editor-cell">
                    <InlineTemplateEditor
                      singleLine
                      value={item.template}
                      disabled={editingLocked}
                      ariaLabel={`Sentence Q${qLabel}`}
                      placeholder="Type sentence around the blank"
                      onCreateBlank={allowCreateBlank ? handleCreateBlank : undefined}
                      canDeleteBlank={canDeleteSoleBlank ? undefined : () => false}
                      onDeleteBlocked={handleLastBlankDeleteBlocked}
                      onChange={(nextTemplate, meta) =>
                        handleSentenceTemplateChange(item.interactionId, item.template, nextTemplate, meta)
                      }
                      onEnter={editingLocked ? undefined : () => handleInsertSentenceAt(idx + 1, true)}
                    />
                  </div>
                  <div className="lisv2-comp-row-actions">
                    <button type="button" className="lisv2-comp-icon-btn" disabled={editingLocked || idx === 0} aria-label={`Move sentence Q${qLabel} up`} title="Move sentence up" onClick={() => handleMoveSentence(idx, -1)}>↑</button>
                    <button type="button" className="lisv2-comp-icon-btn" disabled={editingLocked || idx === group.items.length - 1} aria-label={`Move sentence Q${qLabel} down`} title="Move sentence down" onClick={() => handleMoveSentence(idx, 1)}>↓</button>
                    <button type="button" className="lisv2-comp-icon-btn is-danger" disabled={editingLocked || group.items.length <= 1} aria-label={`Remove sentence Q${qLabel}`} title="Remove sentence" onClick={() => handleRemoveSentenceByInteractionId(item.interactionId)}>×</button>
                  </div>
                </div>
              );
            })}
          </div>
        </BlankPillProvider>

        <div className="lisv2-comp-footer-actions">
          <button type="button" className="lisv2-studio-btn" disabled={editingLocked} onClick={() => handleInsertSentenceAt(group.items.length, true)}>+ Add sentence</button>
          <p className="lisv2-comp-hint">Each sentence contains one blank. Press Enter to add the next sentence.</p>
        </div>
      </div>

      <CompletionTextKeyControls
        doc={doc}
        group={group}
        numbering={numbering}
        auditRows={auditRows}
        activeBlank={activeBlank}
        editingLocked={editingLocked}
        onSelectBlank={setActiveBlank}
        onPatchDocument={onPatchDocument}
        onFindInTranscript={onFindInTranscript}
        onTrackAction={onTrackAction}
        onRemoveBlank={canDeleteSoleBlank ? handleRemoveSentenceByInteractionId : undefined}
      />
    </div>
  );
};
