import React, { useCallback, useMemo, useRef } from 'react';
import type {
  ListeningV2TableCompletionGroup,
  ListeningV2TaskGroup,
} from '../../../../types/listeningV2.types';
import type { ListeningV2StudioEditorProps } from '../listeningV2Studio.types';
import { BlankPillProvider, InlineTemplateEditor, type InlineTemplateEditorHandle } from '../primitives';
import {
  buildTextEntryAuditRows,
  buildTextEntryBlankPills,
  createTextEntryInteraction,
} from './completionEditorHelpers';
import { CompletionTextKeyControls } from './CompletionTextKeyControls';
import { TableBoundaryStage } from './TableBoundaryStage';
import {
  buildTableCellContextMap,
  isTableCompletionGroup,
} from './tableCompletionHelpers';
import { TableCompletionToolbar } from './TableCompletionToolbar';
import { useCompletionBlankActions } from './useCompletionBlankActions';
import { useTableGridActions } from './useTableGridActions';
import './completionEditors.css';
import './tableSummaryEditors.css';

export const TableCompletionEditor: React.FC<
  ListeningV2StudioEditorProps<ListeningV2TableCompletionGroup>
> = ({ group, doc, numbering, onPatchDocument, editingLocked = false, onFindInTranscript, onTrackAction }) => {
  const tableRef = useRef<HTMLTableElement | null>(null);
  const mergeButtonRef = useRef<HTMLButtonElement | null>(null);
  const pendingFocusCellIdRef = useRef<string | null>(null);
  const cellHandlesRef = useRef<Map<string, InlineTemplateEditorHandle>>(new Map());
  const focusMergeButton = useCallback(() => {
    mergeButtonRef.current?.focus();
  }, []);

  const registerCellHandle = useCallback(
    (cellId: string, handle: InlineTemplateEditorHandle | null) => {
      if (handle) {
        cellHandlesRef.current.set(cellId, handle);
        if (pendingFocusCellIdRef.current === cellId) {
          pendingFocusCellIdRef.current = null;
          handle.focus();
        }
      } else {
        cellHandlesRef.current.delete(cellId);
      }
    },
    [],
  );

  const createTableInteraction = useCallback(
    (id: string, g: ListeningV2TaskGroup, seed?: string) => createTextEntryInteraction(id, g.taskGroupId, g.partId, seed),
    [],
  );

  const {
    activeBlank, setActiveBlank, handleBlankClick, handleCreateBlank,
    commitTemplateChange, appendBlankToField, runButtonBlankInsert, handleRemoveBlankFromPopover,
  } = useCompletionBlankActions({
    doc, taskGroupId: group.taskGroupId, taskType: group.taskType,
    editingLocked, onPatchDocument, onTrackAction, createInteraction: createTableInteraction,
  });

  const tableActions = useTableGridActions({
    group,
    editingLocked,
    onPatchDocument,
    onTrackAction,
    onRangeMergeReady: focusMergeButton,
  });
  const { grid, effectiveSelectedIds, activePlacement, selection } = tableActions;

  const queueInsertedCellFocus = useCallback((insertedCellId: string | null) => {
    if (!insertedCellId) return;
    const existingHandle = cellHandlesRef.current.get(insertedCellId);
    if (existingHandle) {
      pendingFocusCellIdRef.current = null;
      existingHandle.focus();
      return;
    }
    pendingFocusCellIdRef.current = insertedCellId;
  }, []);

  const handleBoundaryInsertRow = useCallback(
    (atRowIndex: number) => {
      queueInsertedCellFocus(tableActions.handleInsertRowAt(atRowIndex));
    },
    [queueInsertedCellFocus, tableActions],
  );

  const handleBoundaryInsertCol = useCallback(
    (atColIndex: number) => {
      queueInsertedCellFocus(tableActions.handleInsertColAt(atColIndex));
    },
    [queueInsertedCellFocus, tableActions],
  );

  const handleToolbarAddRow = useCallback(() => {
    queueInsertedCellFocus(tableActions.handleAddRow());
  }, [queueInsertedCellFocus, tableActions]);

  const handleToolbarAddCol = useCallback(() => {
    queueInsertedCellFocus(tableActions.handleAddCol());
  }, [queueInsertedCellFocus, tableActions]);

  const pillsByInteractionId = useMemo(
    () => buildTextEntryBlankPills(doc, group, numbering, activeBlank?.interactionId),
    [doc, group, numbering, activeBlank?.interactionId],
  );
  const auditRows = useMemo(
    () => buildTextEntryAuditRows(doc, group, numbering, buildTableCellContextMap(group)),
    [doc, group, numbering],
  );
  const pillContextValue = useMemo(
    () => ({ pillsByInteractionId, onBlankClick: handleBlankClick, disabled: editingLocked }),
    [pillsByInteractionId, handleBlankClick, editingLocked],
  );

  const blankTriggerScope = `table:${group.taskGroupId}`;
  const isMultiCellSelection = tableActions.rangeSelectMode || effectiveSelectedIds.size > 1;

  const handleInsertBlankInActiveCell = useCallback(() => {
    if (!activePlacement) return;
    const targetCellId = activePlacement.cell.cellId;
    // Only use cursor/selection insertion when a single cell is actively targeted with a live
    // cursor (never after clicking away or during a multi-cell grid selection).
    const handle = cellHandlesRef.current.get(targetCellId);
    const hasLiveSingleCellCursor = !isMultiCellSelection && Boolean(handle?.hasActiveCursor());
    if (hasLiveSingleCellCursor && handle && runButtonBlankInsert(handle.insertBlankAtCursor)) return;
    appendBlankToField({
      fieldKind: `table-cell:${targetCellId}`,
      getTargetTemplate: (g) => {
        if (!isTableCompletionGroup(g)) return null;
        for (const row of g.rows) {
          const found = row.find((c) => c.cellId === targetCellId);
          if (found) return found.template;
        }
        return null;
      },
      applyTemplate: (g, tpl) =>
        isTableCompletionGroup(g)
          ? { ...g, rows: g.rows.map((r) => r.map((c) => (c.cellId === targetCellId ? { ...c, template: tpl } : c))) }
          : g,
    });
  }, [activePlacement, appendBlankToField, isMultiCellSelection, runButtonBlankInsert]);

  return (
    <div className="lisv2-comp-editor" data-testid="lisv2-table-completion-editor">
      <div className="lisv2-comp-paper">
        <div className="lisv2-comp-title-field">
          <span className="lisv2-comp-title-label">Table Title</span>
          <InlineTemplateEditor
            ariaLabel="Table Title"
            className="lisv2-comp-title-editor"
            placeholder="e.g. Library Opening Hours"
            disabled={editingLocked}
            value={group.tableTitle}
            onChange={(val) => {
              onPatchDocument((current) => {
                const g = current.taskGroups[group.taskGroupId];
                return isTableCompletionGroup(g)
                  ? { ...current, taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, tableTitle: val } } }
                  : current;
              }, { label: 'Edited table title', coalesceKey: `group:${group.taskGroupId}:tableTitle` });
            }}
          />
        </div>

        <TableCompletionToolbar
          editingLocked={editingLocked}
          rangeSelectMode={tableActions.rangeSelectMode}
          rangeStartCellId={tableActions.rangeStartCellId}
          canMerge={selection.canMergeSelection}
          canSplit={tableActions.canSplit}
          hasSelection={effectiveSelectedIds.size > 0}
          allSelectedAreHeaders={tableActions.allSelectedAreHeaders}
          canAddRow={tableActions.canAddRow}
          canRemoveRow={tableActions.canRemoveRow}
          canAddCol={tableActions.canAddCol}
          canRemoveCol={tableActions.canRemoveCol}
          canInsertBlank={Boolean(activePlacement)}
          blankTriggerScope={blankTriggerScope}
          pasteOpen={tableActions.pasteOpen}
          pasteText={tableActions.pasteText}
          mergeButtonRef={mergeButtonRef}
          onToggleRangeSelect={tableActions.toggleRangeSelect}
          onMerge={tableActions.handleMerge}
          onSplit={tableActions.handleSplit}
          onToggleHeaderRole={tableActions.handleToggleHeaderRole}
          onAddRow={handleToolbarAddRow}
          onRemoveRow={tableActions.handleRemoveRow}
          onAddCol={handleToolbarAddCol}
          onRemoveCol={tableActions.handleRemoveCol}
          onInsertBlank={handleInsertBlankInActiveCell}
          onTogglePasteOpen={() => tableActions.setPasteOpen((prev) => !prev)}
          onPasteTextChange={tableActions.setPasteText}
          onCancelPaste={tableActions.cancelPaste}
          onApplyPaste={tableActions.handleApplyPaste}
        />

        <BlankPillProvider value={pillContextValue}>
          <div className="lisv2-studio-table-scroll" role="region" aria-label="Editable table">
            <TableBoundaryStage
              tableRef={tableRef}
              grid={grid}
              disabled={editingLocked || tableActions.rangeSelectMode}
              canInsertRowAt={tableActions.canInsertRowAt}
              canInsertColAt={tableActions.canInsertColAt}
              onInsertRowAt={handleBoundaryInsertRow}
              onInsertColAt={handleBoundaryInsertCol}
            >
              <table ref={tableRef} className="lisv2-studio-table-grid">
                <tbody>
                  {group.rows.map((row, rIdx) => (
                    <tr key={`row-${rIdx}`}>
                      {row.map((cell, cIdx) => {
                        const Tag = cell.role === 'header' ? 'th' : 'td';
                        const colStart = grid.placementByCellId.get(cell.cellId)?.columnIndex ?? cIdx;
                        const colNumber = colStart + 1;
                        return (
                          <Tag
                            key={cell.cellId}
                            rowSpan={cell.rowSpan > 1 ? cell.rowSpan : undefined}
                            colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
                            tabIndex={tableActions.rangeSelectMode && !editingLocked ? 0 : undefined}
                            data-cell-id={cell.cellId}
                            data-col-start={colStart}
                            data-selected={String(effectiveSelectedIds.has(cell.cellId))}
                            data-active={String(activePlacement?.cell.cellId === cell.cellId)}
                            onMouseDownCapture={(e) => {
                              if (tableActions.rangeSelectMode || e.shiftKey) {
                                e.preventDefault();
                                e.stopPropagation();
                              }
                            }}
                            onClickCapture={(e) => {
                              if (tableActions.rangeSelectMode || e.shiftKey) {
                                e.preventDefault();
                                e.stopPropagation();
                                const activeEl = tableRef.current?.ownerDocument.activeElement;
                                if (activeEl instanceof HTMLElement && tableRef.current?.contains(activeEl)) {
                                  activeEl.blur();
                                }
                                tableActions.handleCellSelect(cell.cellId, e.shiftKey);
                              }
                            }}
                            onFocusCapture={() => tableActions.handleFocusCell(cell.cellId)}
                            onKeyDown={(e) => {
                              if (tableActions.rangeSelectMode && (e.key === 'Enter' || e.key === ' ')) {
                                e.preventDefault();
                                tableActions.handleCellSelect(cell.cellId, false, { keyboard: true });
                              }
                            }}
                            onClick={(e) => tableActions.handleCellSelect(cell.cellId, e.shiftKey)}
                          >
                            <InlineTemplateEditor
                              singleLine
                              value={cell.template}
                              disabled={editingLocked}
                              ariaLabel={`Row ${rIdx + 1} Col ${colNumber} cell`}
                              placeholder={cell.role === 'header' ? 'Header' : 'Type text or ___'}
                              blankTriggerScope={blankTriggerScope}
                              onCreateBlank={editingLocked || isMultiCellSelection ? undefined : handleCreateBlank}
                              onChange={(nextTemplate, meta) =>
                                commitTemplateChange({
                                  fieldKind: `table-cell:${cell.cellId}`,
                                  editLabel: 'Edited table cell',
                                  coalesceKey: `group:${group.taskGroupId}:cell:${cell.cellId}:template`,
                                  prevTemplate: cell.template,
                                  nextTemplate,
                                  meta,
                                  applyTemplate: (g, tpl) =>
                                    isTableCompletionGroup(g)
                                      ? { ...g, rows: g.rows.map((r) => r.map((c) => (c.cellId === cell.cellId ? { ...c, template: tpl } : c))) }
                                      : g,
                                })
                              }
                              onHandleReady={(handle) => registerCellHandle(cell.cellId, handle)}
                            />
                          </Tag>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableBoundaryStage>
          </div>
          <p className="lisv2-comp-hint">
            Hover between rows or columns to insert. Click a cell and type <code>___</code> or press <code>Ctrl+Shift+B</code> to insert a blank.
          </p>
        </BlankPillProvider>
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
