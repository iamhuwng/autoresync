import React, { useCallback, useMemo, useRef } from 'react';
import { toast } from '../../../modern';
import type {
  ListeningV2SummaryCompletionListGroup,
  ListeningV2SummaryCompletionTextGroup,
  ListeningV2TaskGroup,
} from '../../../../types/listeningV2.types';
import { extractTemplateInteractionIds } from '../../../../services/listening-v2/listeningV2TextNormalization';
import type { ListeningV2StudioEditorProps } from '../listeningV2Studio.types';
import { BlankPillProvider, InlineTemplateEditor } from '../primitives';
import {
  buildOptionListAuditRows,
  buildOptionListBlankPills,
  buildTextEntryAuditRows,
  buildTextEntryBlankPills,
  createOptionListInteraction,
  createTextEntryInteraction,
  formatRemovedQuestionsToast,
  moveArrayItem,
  orderInteractionIdsByTemplates,
} from './completionEditorHelpers';
import { CompletionOptionKeyControls } from './CompletionOptionKeyControls';
import { CompletionTextKeyControls } from './CompletionTextKeyControls';
import {
  pruneGroupAndCollectRemovedQuestions,
  useCompletionBlankActions,
  usePendingItemFocus,
} from './useCompletionBlankActions';
import './completionEditors.css';
import './tableSummaryEditors.css';

export type ListeningV2SummaryCompletionGroup =
  | ListeningV2SummaryCompletionTextGroup
  | ListeningV2SummaryCompletionListGroup;

function isSummaryGroup(g: { readonly taskType: string } | undefined): g is ListeningV2SummaryCompletionGroup {
  return Boolean(g && (g.taskType === 'summary-completion-text' || g.taskType === 'summary-completion-list'));
}

export const SummaryCompletionEditor: React.FC<
  ListeningV2StudioEditorProps<ListeningV2SummaryCompletionGroup>
> = ({ group, doc, numbering, onPatchDocument, editingLocked = false, onFindInTranscript, onTrackAction }) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pendingFocusIndexRef = useRef<string | null>(null);

  const isOptionList = group.taskType === 'summary-completion-list';
  const optionSet = isOptionList ? doc.optionSets[group.optionSetId] : undefined;

  const createSummaryInteraction = useCallback(
    (id: string, g: ListeningV2TaskGroup, seed?: string) =>
      g.taskType === 'summary-completion-list'
        ? createOptionListInteraction(id, g.taskGroupId, g.partId, g.optionSetId)
        : createTextEntryInteraction(id, g.taskGroupId, g.partId, seed),
    [],
  );

  const {
    activeBlank, setActiveBlank, handleBlankClick, handleCreateBlank,
    commitTemplateChange, appendBlankToField, handleRemoveBlankFromPopover,
  } = useCompletionBlankActions({
    doc, taskGroupId: group.taskGroupId, taskType: group.taskType,
    editingLocked, onPatchDocument, onTrackAction, createInteraction: createSummaryInteraction,
  });

  usePendingItemFocus(rootRef, pendingFocusIndexRef, 'data-para-index', '[role="textbox"]', group.paragraphs);

  const pillsByInteractionId = useMemo(
    () =>
      isOptionList
        ? buildOptionListBlankPills(doc, group, optionSet, numbering, activeBlank?.interactionId)
        : buildTextEntryBlankPills(doc, group, numbering, activeBlank?.interactionId),
    [doc, group, isOptionList, optionSet, numbering, activeBlank?.interactionId],
  );

  const auditRows = useMemo(() => {
    const contextById: Record<string, string> = {};
    group.paragraphs.forEach((para, idx) => {
      for (const id of extractTemplateInteractionIds(para)) {
        if (!(id in contextById)) contextById[id] = `Paragraph ${idx + 1}`;
      }
    });
    return isOptionList
      ? buildOptionListAuditRows(doc, group, optionSet, numbering, contextById)
      : buildTextEntryAuditRows(doc, group, numbering, contextById);
  }, [doc, group, isOptionList, optionSet, numbering]);

  const pillContextValue = useMemo(
    () => ({ pillsByInteractionId, onBlankClick: handleBlankClick, disabled: editingLocked }),
    [pillsByInteractionId, handleBlankClick, editingLocked],
  );

  const handleAddParagraph = useCallback(() => {
    if (editingLocked) return;
    let nextIndex = group.paragraphs.length;
    let mutated = false;
    const applied = onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      if (!isSummaryGroup(g)) return current;
      nextIndex = g.paragraphs.length;
      mutated = true;
      return { ...current, taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, paragraphs: [...g.paragraphs, ''] } } };
    }, { label: 'Added paragraph' });
    if (applied === false || !mutated) return;
    pendingFocusIndexRef.current = String(nextIndex);
    onTrackAction?.('listeningV2StudioCompletionItemMutate', { taskType: group.taskType, taskGroupId: group.taskGroupId, operation: 'add' });
    toast.info('Added paragraph');
  }, [editingLocked, group.paragraphs.length, group.taskGroupId, group.taskType, onPatchDocument, onTrackAction]);

  const handleMoveParagraph = useCallback(
    (paraIndex: number, direction: -1 | 1) => {
      if (editingLocked) return;
      let mutated = false;
      const applied = onPatchDocument((current) => {
        const g = current.taskGroups[group.taskGroupId];
        if (!isSummaryGroup(g)) return current;
        const nextParagraphs = moveArrayItem(g.paragraphs, paraIndex, direction);
        if (!nextParagraphs) return current;
        mutated = true;
        const reordered: ListeningV2SummaryCompletionGroup = { ...g, paragraphs: nextParagraphs };
        return {
          ...current,
          taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...reordered, interactionIds: orderInteractionIdsByTemplates(reordered) } },
        };
      }, { label: 'Reordered paragraphs' });
      if (applied === false || !mutated) return;
      pendingFocusIndexRef.current = String(paraIndex + direction);
      onTrackAction?.('listeningV2StudioCompletionItemMutate', { taskType: group.taskType, taskGroupId: group.taskGroupId, operation: 'reorder' });
    },
    [editingLocked, group.taskGroupId, group.taskType, onPatchDocument, onTrackAction],
  );

  const handleRemoveParagraph = useCallback(
    (paraIndex: number) => {
      if (editingLocked) return;
      let mutated = false;
      let nextLength = group.paragraphs.length;
      let removedQuestions: readonly number[] = [];
      const applied = onPatchDocument((current) => {
        const g = current.taskGroups[group.taskGroupId];
        if (!isSummaryGroup(g) || g.paragraphs.length <= 1) return current;
        const remainingParagraphs = g.paragraphs.filter((_, idx) => idx !== paraIndex);
        nextLength = remainingParagraphs.length;
        const res = pruneGroupAndCollectRemovedQuestions(current, group.taskGroupId, {
          ...g,
          paragraphs: remainingParagraphs,
        });
        mutated = true;
        removedQuestions = res.removedQuestions;
        const prunedGroup = res.doc.taskGroups[group.taskGroupId];
        if (!isSummaryGroup(prunedGroup)) return res.doc;
        return {
          ...res.doc,
          taskGroups: { ...res.doc.taskGroups, [group.taskGroupId]: { ...prunedGroup, interactionIds: orderInteractionIdsByTemplates(prunedGroup) } },
        };
      }, { label: 'Removed paragraph' });
      if (applied === false || !mutated) return;
      pendingFocusIndexRef.current = String(Math.max(0, Math.min(paraIndex, nextLength - 1)));
      onTrackAction?.('listeningV2StudioCompletionItemMutate', { taskType: group.taskType, taskGroupId: group.taskGroupId, operation: 'remove' });
      toast.info(removedQuestions.length > 0 ? formatRemovedQuestionsToast(removedQuestions) : 'Removed paragraph · Ctrl+Z to undo');
    },
    [editingLocked, group.paragraphs.length, group.taskGroupId, group.taskType, onPatchDocument, onTrackAction],
  );

  return (
    <div ref={rootRef} className="lisv2-comp-editor" data-testid="lisv2-summary-completion-editor">
      <div className="lisv2-comp-paper">
        <div className="lisv2-comp-title-field">
          <span className="lisv2-comp-title-label">Summary Title</span>
          <InlineTemplateEditor
            ariaLabel="Summary Title"
            className="lisv2-comp-title-editor"
            placeholder="e.g. History of Urban Parks"
            disabled={editingLocked}
            value={group.summaryTitle}
            onChange={(val) => {
              onPatchDocument((current) => {
                const g = current.taskGroups[group.taskGroupId];
                if (!isSummaryGroup(g)) return current;
                return { ...current, taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, summaryTitle: val } } };
              }, { label: 'Edited summary title', coalesceKey: `group:${group.taskGroupId}:summaryTitle` });
            }}
          />
        </div>

        <BlankPillProvider value={pillContextValue}>
          <div className="lisv2-studio-summary-list" role="list" aria-label="Summary paragraphs">
            {group.paragraphs.map((paragraph, pIdx) => (
              <div key={`para-${pIdx}`} role="listitem" className="lisv2-studio-summary-para" data-para-index={String(pIdx)}>
                <div className="lisv2-studio-summary-para-header">
                  <span className="lisv2-studio-summary-para-badge">Paragraph {pIdx + 1}</span>
                  <div className="lisv2-comp-row-actions">
                    <button
                      type="button"
                      className="lisv2-comp-icon-btn"
                      disabled={editingLocked}
                      aria-label={`Insert blank in paragraph ${pIdx + 1}`}
                      onClick={() =>
                        appendBlankToField({
                          fieldKind: `summary-para:${pIdx}`,
                          getTargetTemplate: (g) => (isSummaryGroup(g) ? (g.paragraphs[pIdx] ?? null) : null),
                          applyTemplate: (g, tpl) =>
                            isSummaryGroup(g)
                              ? { ...g, paragraphs: g.paragraphs.map((p, idx) => (idx === pIdx ? tpl : p)) }
                              : g,
                        })
                      }
                    >+ Blank</button>
                    <button type="button" className="lisv2-comp-icon-btn" disabled={editingLocked || pIdx === 0} aria-label={`Move paragraph ${pIdx + 1} up`} title="Move paragraph up" onClick={() => handleMoveParagraph(pIdx, -1)}>↑</button>
                    <button type="button" className="lisv2-comp-icon-btn" disabled={editingLocked || pIdx === group.paragraphs.length - 1} aria-label={`Move paragraph ${pIdx + 1} down`} title="Move paragraph down" onClick={() => handleMoveParagraph(pIdx, 1)}>↓</button>
                    <button type="button" className="lisv2-comp-icon-btn is-danger" disabled={editingLocked || group.paragraphs.length <= 1} aria-label={`Remove paragraph ${pIdx + 1}`} title="Remove paragraph" onClick={() => handleRemoveParagraph(pIdx)}>×</button>
                  </div>
                </div>
                <div className="lisv2-studio-summary-para-body">
                  <InlineTemplateEditor
                    singleLine={false}
                    className="lisv2-studio-summary-editor"
                    value={paragraph}
                    disabled={editingLocked}
                    ariaLabel={`Paragraph ${pIdx + 1} text`}
                    placeholder="Write summary text or type ___ for a blank"
                    onCreateBlank={editingLocked ? undefined : handleCreateBlank}
                    onChange={(nextTemplate, meta) =>
                      commitTemplateChange({
                        fieldKind: `summary-para:${pIdx}`,
                        editLabel: 'Edited summary paragraph',
                        coalesceKey: `group:${group.taskGroupId}:para:${pIdx}`,
                        prevTemplate: paragraph,
                        nextTemplate,
                        meta,
                        applyTemplate: (g, tpl) =>
                          isSummaryGroup(g)
                            ? { ...g, paragraphs: g.paragraphs.map((p, idx) => (idx === pIdx ? tpl : p)) }
                            : g,
                      })
                    }
                  />
                </div>
              </div>
            ))}
          </div>
        </BlankPillProvider>

        <div className="lisv2-comp-footer-actions">
          <button type="button" className="lisv2-studio-btn" disabled={editingLocked} onClick={handleAddParagraph}>
            + Add paragraph
          </button>
          <p className="lisv2-comp-hint">
            {isOptionList
              ? 'Type ___ or highlight text to insert an option-list blank. Click any pill to pick an option letter.'
              : 'Type ___ or highlight text to insert a blank. Click any pill to edit its answer key.'}
          </p>
        </div>
      </div>

      {isOptionList ? (
        <CompletionOptionKeyControls
          doc={doc}
          group={group}
          numbering={numbering}
          auditRows={auditRows}
          activeBlank={activeBlank}
          editingLocked={editingLocked}
          onSelectBlank={setActiveBlank}
          onPatchDocument={onPatchDocument}
          onTrackAction={onTrackAction}
          onRemoveBlank={handleRemoveBlankFromPopover}
        />
      ) : (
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
          onRemoveBlank={handleRemoveBlankFromPopover}
        />
      )}
    </div>
  );
};
