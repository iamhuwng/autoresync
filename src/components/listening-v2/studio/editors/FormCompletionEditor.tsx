import React, { useCallback, useMemo, useRef, useState } from 'react';
import { toast } from '../../../modern';
import type { ListeningV2FormCompletionGroup } from '../../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../../services/listening-v2/listeningV2Numbering.service';
import { appendBlankTokenToTemplate } from '../../../../services/listening-v2/listeningV2RichText';
import { extractTemplateInteractionIds } from '../../../../services/listening-v2/listeningV2TextNormalization';
import type { ListeningV2StudioEditorProps } from '../listeningV2Studio.types';
import {
  nextStudioId,
  pruneOrphanedTemplateInteractions,
  removeTemplateBlankFromDocument,
} from '../listeningV2StudioFactories';
import {
  BlankPillProvider,
  InlineTemplateEditor,
  reconcileTemplateEdit,
  type InlineTemplateChangeMeta,
  type InlineTemplateEditorHandle,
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

export const FormCompletionEditor: React.FC<
  ListeningV2StudioEditorProps<ListeningV2FormCompletionGroup>
> = ({
  group,
  doc,
  numbering,
  onPatchDocument,
  editingLocked = false,
  onFindInTranscript,
  onTrackAction,
}) => {
  const pendingFocusRowIdRef = useRef<string | null>(null);
  const pendingSeedRef = useRef<{ readonly interactionId: string; readonly seedAnswer?: string } | null>(null);
  const [activeBlank, setActiveBlank] = useState<ActiveBlankTarget | null>(null);

  type RowFieldKind = 'label' | 'template';
  const activeFieldByRowIdRef = useRef<Map<string, RowFieldKind>>(new Map());
  const rowFieldHandlesRef = useRef<Map<string, Partial<Record<RowFieldKind, InlineTemplateEditorHandle>>>>(
    new Map(),
  );

  // Distinguishes a toolbar-button cursor insert from a typed/highlighted inline insert for tracking.
  const blankInsertSourceRef = useRef<'inline' | 'button'>('inline');

  const registerRowFieldHandle = useCallback(
    (rowId: string, field: RowFieldKind, handle: InlineTemplateEditorHandle | null) => {
      const entry = rowFieldHandlesRef.current.get(rowId) ?? {};
      if (handle) {
        entry[field] = handle;
        rowFieldHandlesRef.current.set(rowId, entry);
        if (field === 'label' && pendingFocusRowIdRef.current === rowId) {
          pendingFocusRowIdRef.current = null;
          handle.focus();
        }
        return;
      }
      delete entry[field];
      if (entry.label || entry.template) return;
      // Row unmounted: forget its handles and remembered active column.
      rowFieldHandlesRef.current.delete(rowId);
      activeFieldByRowIdRef.current.delete(rowId);
    },
    [],
  );

  const pillsByInteractionId = useMemo(
    () => buildTextEntryBlankPills(doc, group, numbering, activeBlank?.interactionId),
    [doc, group, numbering, activeBlank?.interactionId],
  );

  const auditRows = useMemo(() => {
    const contextById: Record<string, string> = {};
    const hasReadableText = (text: string) => text.replace(/___/g, '').trim().length > 0;
    group.rows.forEach((row, idx) => {
      const labelPreview = templatePreviewWithBlanks(row.label).trim();
      const valuePreview = templatePreviewWithBlanks(row.template).trim();
      const contextLabel = hasReadableText(labelPreview)
        ? labelPreview
        : hasReadableText(valuePreview)
          ? valuePreview
          : `Row ${idx + 1}`;
      const rowInteractionIds = [
        ...extractTemplateInteractionIds(row.label),
        ...extractTemplateInteractionIds(row.template),
      ];
      for (const id of rowInteractionIds) {
        if (!(id in contextById)) contextById[id] = contextLabel;
      }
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

  const commitRowFieldChange = useCallback(
    (
      field: RowFieldKind,
      rowId: string,
      prevValue: string,
      nextValue: string,
      meta?: InlineTemplateChangeMeta,
    ) => {
      const prevTokens = extractTemplateInteractionIds(prevValue);
      const nextTokenSet = new Set(extractTemplateInteractionIds(nextValue));
      const hasRemovals = prevTokens.some((id) => !nextTokenSet.has(id));
      const isCreateBlank = meta?.reason === 'create-blank';
      const editLabel = field === 'label' ? 'Edited form row label' : 'Edited form row';
      const patchOptions = isCreateBlank
        ? { label: 'Inserted blank' }
        : hasRemovals
          ? { label: 'Removed blank' }
          : { label: editLabel, coalesceKey: `group:${group.taskGroupId}:row:${rowId}:${field}` };

      const seedPayload = pendingSeedRef.current;
      pendingSeedRef.current = null;
      let removedQuestions: readonly number[] = [];
      let insertedQuestionLabel: string | null = null;
      let mutated = false;

      const applied = onPatchDocument((current) => {
        const result = reconcileTemplateEdit(current, {
          taskGroupId: group.taskGroupId,
          fieldKind: `form-row:${rowId}:${field}`,
          nextTemplate: nextValue,
          applyTemplate: (g, tpl) =>
            g.taskType === 'form-completion'
              ? { ...g, rows: g.rows.map((r) => (r.rowId === rowId ? { ...r, [field]: tpl } : r)) }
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
        onTrackAction?.('listeningV2StudioCompletionBlankRemove', { taskType: 'form-completion', taskGroupId: group.taskGroupId });
        toast.info(formatRemovedQuestionsToast(removedQuestions));
      } else if (insertedQuestionLabel) {
        onTrackAction?.('listeningV2StudioCompletionBlankInsert', { taskType: 'form-completion', taskGroupId: group.taskGroupId, source: blankInsertSourceRef.current });
        toast.info(`Inserted Q${insertedQuestionLabel}`);
      }
    },
    [group.taskGroupId, onPatchDocument, onTrackAction],
  );

  const handleInsertRowAt = useCallback(
    (insertIndex: number, focusInserted = false) => {
      if (editingLocked) return;
      const newRowId = nextStudioId('row');
      if (focusInserted) pendingFocusRowIdRef.current = newRowId;
      let ranSynchronously = false;
      let mutated = false;
      const applied = onPatchDocument(
        (current) => {
          ranSynchronously = true;
          const g = current.taskGroups[group.taskGroupId];
          if (!g || g.taskType !== 'form-completion') return current;
          const nextRows = [...g.rows];
          nextRows.splice(insertIndex, 0, { rowId: newRowId, label: '', template: '' });
          mutated = true;
          return { ...current, taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, rows: nextRows } } };
        },
        { label: 'Added form row' },
      );
      if (applied === false || (ranSynchronously && !mutated)) {
        if (pendingFocusRowIdRef.current === newRowId) pendingFocusRowIdRef.current = null;
        return;
      }
      onTrackAction?.('listeningV2StudioCompletionItemMutate', { taskType: 'form-completion', taskGroupId: group.taskGroupId, operation: 'add' });
      toast.info('Added form row');
    },
    [editingLocked, group.taskGroupId, onPatchDocument, onTrackAction],
  );

  const handleAppendBlankToRow = useCallback(
    (rowId: string) => {
      if (editingLocked) return;
      const interactionId = nextStudioId('int');
      let insertedQuestionLabel: string | null = null;
      let mutated = false;
      const applied = onPatchDocument(
        (current) => {
          const g = current.taskGroups[group.taskGroupId];
          if (!g || g.taskType !== 'form-completion') return current;
          const targetRow = g.rows.find((r) => r.rowId === rowId);
          if (!targetRow) return current;
          const nextTemplate = appendBlankTokenToTemplate(targetRow.template, interactionId);
          const result = reconcileTemplateEdit(current, {
            taskGroupId: group.taskGroupId,
            fieldKind: `form-row:${rowId}`,
            nextTemplate,
            applyTemplate: (grp, tpl) =>
              grp.taskType === 'form-completion'
                ? { ...grp, rows: grp.rows.map((r) => (r.rowId === rowId ? { ...r, template: tpl } : r)) }
                : grp,
            createInteraction: (id, grp) => createTextEntryInteraction(id, grp.taskGroupId, grp.partId),
          });
          mutated = result.doc !== current;
          insertedQuestionLabel =
            deriveListeningV2Numbers(result.doc).byInteractionId[interactionId]?.displayRange ?? null;
          return result.doc;
        },
        { label: 'Inserted blank' },
      );
      if (applied === false || !mutated) return;
      onTrackAction?.('listeningV2StudioCompletionBlankInsert', { taskType: 'form-completion', taskGroupId: group.taskGroupId, source: 'button' });
      if (insertedQuestionLabel) toast.info(`Inserted Q${insertedQuestionLabel}`);
    },
    [editingLocked, group.taskGroupId, onPatchDocument, onTrackAction],
  );

  const handleRowBlankButtonClick = useCallback(
    (rowId: string) => {
      if (editingLocked) return;
      const activeField = activeFieldByRowIdRef.current.get(rowId);
      const handle = activeField ? rowFieldHandlesRef.current.get(rowId)?.[activeField] : undefined;
      if (handle?.hasActiveCursor()) {
        // The editor commits synchronously through `commitRowFieldChange`, which reads this ref.
        blankInsertSourceRef.current = 'button';
        try {
          if (handle.insertBlankAtCursor()) return;
        } finally {
          blankInsertSourceRef.current = 'inline';
        }
      }
      // Neither column of this row currently holds a live cursor: append to the value column.
      handleAppendBlankToRow(rowId);
    },
    [editingLocked, handleAppendBlankToRow],
  );

  const handleMoveRow = useCallback(
    (rowIndex: number, direction: -1 | 1) => {
      if (editingLocked) return;
      let mutated = false;
      const applied = onPatchDocument(
        (current) => {
          const g = current.taskGroups[group.taskGroupId];
          if (!g || g.taskType !== 'form-completion') return current;
          const nextRows = moveArrayItem(g.rows, rowIndex, direction);
          if (!nextRows) return current;
          mutated = true;
          const reordered: ListeningV2FormCompletionGroup = { ...g, rows: nextRows };
          return {
            ...current,
            taskGroups: {
              ...current.taskGroups,
              [group.taskGroupId]: { ...reordered, interactionIds: orderInteractionIdsByTemplates(reordered) },
            },
          };
        },
        { label: 'Reordered form rows' },
      );
      if (applied === false || !mutated) return;
      onTrackAction?.('listeningV2StudioCompletionItemMutate', { taskType: 'form-completion', taskGroupId: group.taskGroupId, operation: 'reorder' });
    },
    [editingLocked, group.taskGroupId, onPatchDocument, onTrackAction],
  );

  const handleRemoveRow = useCallback(
    (rowId: string) => {
      if (editingLocked) return;
      let mutated = false;
      let removedQuestions: readonly number[] = [];
      const applied = onPatchDocument(
        (current) => {
          const g = current.taskGroups[group.taskGroupId];
          if (!g || g.taskType !== 'form-completion' || g.rows.length <= 1) return current;
          const prevNumbering = deriveListeningV2Numbers(current);
          const prevIds = g.interactionIds;
          const pruned = pruneOrphanedTemplateInteractions(
            {
              ...current,
              taskGroups: {
                ...current.taskGroups,
                [group.taskGroupId]: { ...g, rows: g.rows.filter((r) => r.rowId !== rowId) },
              },
            },
            group.taskGroupId,
          );
          mutated = true;
          const nextIdSet = new Set(pruned.taskGroups[group.taskGroupId]?.interactionIds ?? []);
          removedQuestions = prevIds
            .filter((id) => !nextIdSet.has(id))
            .flatMap((id) => prevNumbering.byInteractionId[id]?.numbers ?? [])
            .sort((a, b) => a - b);
          return pruned;
        },
        { label: 'Removed form row' },
      );
      if (applied === false || !mutated) return;
      onTrackAction?.('listeningV2StudioCompletionItemMutate', { taskType: 'form-completion', taskGroupId: group.taskGroupId, operation: 'remove' });
      toast.info(removedQuestions.length > 0 ? formatRemovedQuestionsToast(removedQuestions) : 'Removed form row · Ctrl+Z to undo');
    },
    [editingLocked, group.taskGroupId, onPatchDocument, onTrackAction],
  );

  const handleRemoveBlankFromPopover = useCallback(
    (interactionId: string) => {
      if (editingLocked) return;
      let mutated = false;
      let removedQuestions: readonly number[] = [];
      const applied = onPatchDocument(
        (current) => {
          if (!isInteractionOwnedByGroup(current, group.taskGroupId, interactionId)) return current;
          const prevNumbers = deriveListeningV2Numbers(current).byInteractionId[interactionId]?.numbers ?? [];
          const nextDoc = removeTemplateBlankFromDocument(current, group.taskGroupId, interactionId);
          const nextGroup = nextDoc.taskGroups[group.taskGroupId];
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
      onTrackAction?.('listeningV2StudioCompletionBlankRemove', { taskType: 'form-completion', taskGroupId: group.taskGroupId });
      toast.info(formatRemovedQuestionsToast(removedQuestions));
    },
    [editingLocked, group.taskGroupId, onPatchDocument, onTrackAction],
  );

  return (
    <div className="lisv2-comp-editor" data-testid="lisv2-form-completion-editor">
      <div className="lisv2-comp-paper">
        <div className="lisv2-comp-title-field">
          <span className="lisv2-comp-title-label">Form Title</span>
          <InlineTemplateEditor
            ariaLabel="Form Title"
            className="lisv2-comp-title-editor"
            placeholder="e.g. Library Registration Form"
            disabled={editingLocked}
            value={group.formTitle}
            onChange={(val) => {
              onPatchDocument(
                (current) => {
                  const g = current.taskGroups[group.taskGroupId];
                  if (!g || g.taskType !== 'form-completion') return current;
                  return { ...current, taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, formTitle: val } } };
                },
                { label: 'Edited form title', coalesceKey: `group:${group.taskGroupId}:formTitle` },
              );
            }}
          />
        </div>

        <BlankPillProvider value={pillContextValue}>
          <div
            className="lisv2-studio-form-rows"
            role="list"
            aria-label="Form rows"
            data-locked={String(editingLocked)}
          >
            {group.rows.map((row, rIdx) => (
              <div key={row.rowId} role="listitem" className="lisv2-studio-form-row-slot">
                {!editingLocked && rIdx === 0 && (
                  <div className="lisv2-comp-row-seam is-edge">
                    <span className="lisv2-comp-row-seam-line" aria-hidden="true" />
                    <button
                      type="button"
                      className="lisv2-comp-row-seam-btn"
                      aria-label="Insert row before row 1"
                      title="Insert row before row 1"
                      onClick={() => handleInsertRowAt(0, true)}
                    >
                      <span aria-hidden="true">+ Insert row</span>
                    </button>
                  </div>
                )}
                <div className="lisv2-studio-form-row" data-row-id={row.rowId}>
                  <div className="lisv2-studio-form-label-cell">
                    <InlineTemplateEditor
                      singleLine
                      value={row.label}
                      disabled={editingLocked}
                      ariaLabel={`Row ${rIdx + 1} label`}
                      placeholder="Field label"
                      blankTriggerScope={`form-row:${row.rowId}`}
                      onCreateBlank={editingLocked ? undefined : handleCreateBlank}
                      onChange={(nextLabel, meta) => commitRowFieldChange('label', row.rowId, row.label, nextLabel, meta)}
                      onEnter={editingLocked ? undefined : () => handleInsertRowAt(rIdx + 1, true)}
                      onFocus={() => activeFieldByRowIdRef.current.set(row.rowId, 'label')}
                      onHandleReady={(handle) => registerRowFieldHandle(row.rowId, 'label', handle)}
                    />
                  </div>
                  <div className="lisv2-studio-form-value-cell">
                    <InlineTemplateEditor
                      singleLine
                      value={row.template}
                      disabled={editingLocked}
                      ariaLabel={`Row ${rIdx + 1} value`}
                      placeholder="Type value or ___ for a blank"
                      blankTriggerScope={`form-row:${row.rowId}`}
                      onCreateBlank={editingLocked ? undefined : handleCreateBlank}
                      onChange={(nextTemplate, meta) => commitRowFieldChange('template', row.rowId, row.template, nextTemplate, meta)}
                      onEnter={editingLocked ? undefined : () => handleInsertRowAt(rIdx + 1, true)}
                      onFocus={() => activeFieldByRowIdRef.current.set(row.rowId, 'template')}
                      onHandleReady={(handle) => registerRowFieldHandle(row.rowId, 'template', handle)}
                    />
                  </div>
                  <div className="lisv2-comp-row-actions">
                    <button
                      type="button"
                      className="lisv2-comp-icon-btn"
                      disabled={editingLocked}
                      aria-label={`Insert blank in row ${rIdx + 1}`}
                      title="Insert blank at cursor (Ctrl+Shift+B)"
                      data-lisv2-blank-trigger={`form-row:${row.rowId}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleRowBlankButtonClick(row.rowId)}
                    >
                      + Blank
                    </button>
                    <button type="button" className="lisv2-comp-icon-btn" disabled={editingLocked || rIdx === 0} aria-label={`Move row ${rIdx + 1} up`} title="Move row up" onClick={() => handleMoveRow(rIdx, -1)}>↑</button>
                    <button type="button" className="lisv2-comp-icon-btn" disabled={editingLocked || rIdx === group.rows.length - 1} aria-label={`Move row ${rIdx + 1} down`} title="Move row down" onClick={() => handleMoveRow(rIdx, 1)}>↓</button>
                    <button type="button" className="lisv2-comp-icon-btn is-danger" disabled={editingLocked || group.rows.length <= 1} aria-label={`Remove row ${rIdx + 1}`} title="Remove row" onClick={() => handleRemoveRow(row.rowId)}>×</button>
                  </div>
                </div>
                {!editingLocked && rIdx < group.rows.length - 1 && (
                  <div className="lisv2-comp-row-seam">
                    <span className="lisv2-comp-row-seam-line" aria-hidden="true" />
                    <button
                      type="button"
                      className="lisv2-comp-row-seam-btn"
                      aria-label={`Insert row between row ${rIdx + 1} and row ${rIdx + 2}`}
                      title={`Insert row between row ${rIdx + 1} and row ${rIdx + 2}`}
                      onClick={() => handleInsertRowAt(rIdx + 1, true)}
                    >
                      <span aria-hidden="true">+ Insert row</span>
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </BlankPillProvider>

        <div className="lisv2-comp-footer-actions">
          <button type="button" className="lisv2-studio-btn" disabled={editingLocked} onClick={() => handleInsertRowAt(group.rows.length, true)}>+ Add row</button>
          <p className="lisv2-comp-hint">Type <code>___</code>, press <code>Ctrl+Shift+B</code>, or highlight text to insert a blank. Hover between rows or press Enter to insert a row.</p>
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
        onRemoveBlank={handleRemoveBlankFromPopover}
      />
    </div>
  );
};
