import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '../../../modern';
import type {
  ListeningV2Document,
  ListeningV2TableCompletionGroup,
} from '../../../../types/listeningV2.types';
import {
  buildTableGridPlacements,
  hasSpanCrossingColumn,
  hasSpanCrossingRow,
  parsePastedTableGrid,
  resolveSelectionRect,
} from '../../../shared/tableGridOps';
import type { ListeningV2PatchDocumentFn } from '../listeningV2Studio.types';
import { formatRemovedQuestionsToast } from './completionEditorHelpers';
import {
  MAX_LISTENING_V2_TABLE_CELLS,
  MAX_LISTENING_V2_TABLE_ROWS,
} from '../../../../services/listening-v2/listeningV2TableValidation';
import {
  applyPastedTableToGroup,
  computeRectangularSelectionCellIds,
  deleteTableColumnInGroup,
  deleteTableRowInGroup,
  insertTableColumnInGroup,
  insertTableRowInGroup,
  isWithinListeningV2TableBounds,
  mergeSelectedTableCells,
  splitSelectedTableCell,
  toggleSelectedTableCellsRole,
} from './tableCompletionHelpers';

export interface UseTableGridActionsOptions {
  readonly group: ListeningV2TableCompletionGroup;
  readonly editingLocked: boolean;
  readonly onPatchDocument: ListeningV2PatchDocumentFn;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly onRangeMergeReady?: () => void;
}

export function useTableGridActions({
  group,
  editingLocked,
  onPatchDocument,
  onTrackAction,
  onRangeMergeReady,
}: UseTableGridActionsOptions) {
  const [anchorCellId, setAnchorCellId] = useState<string | null>(null);
  const [selectedCellIds, setSelectedCellIds] = useState<ReadonlySet<string>>(() => new Set());
  const [rangeSelectMode, setRangeSelectMode] = useState(false);
  const [rangeStartCellId, setRangeStartCellId] = useState<string | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const pendingMergeFocusRef = useRef(false);

  useEffect(() => {
    if (!editingLocked) return;
    setPasteOpen(false);
    setRangeSelectMode(false);
    setRangeStartCellId(null);
  }, [editingLocked]);

  const grid = useMemo(() => buildTableGridPlacements(group.rows), [group.rows]);

  const effectiveSelectedIds = useMemo(() => {
    const valid = new Set<string>();
    for (const id of selectedCellIds) {
      if (grid.placementByCellId.has(id)) valid.add(id);
    }
    if (valid.size === 0 && grid.placements[0]) valid.add(grid.placements[0].cell.cellId);
    return valid;
  }, [grid, selectedCellIds]);

  const effectiveAnchorCellId = useMemo(() => {
    if (anchorCellId && grid.placementByCellId.has(anchorCellId)) return anchorCellId;
    return (effectiveSelectedIds.values().next().value as string | undefined) ?? grid.placements[0]?.cell.cellId ?? null;
  }, [anchorCellId, effectiveSelectedIds, grid]);

  const activePlacement = effectiveAnchorCellId
    ? grid.placementByCellId.get(effectiveAnchorCellId) ?? grid.placements[0]
    : grid.placements[0];
  const selection = useMemo(() => resolveSelectionRect(grid, effectiveSelectedIds), [grid, effectiveSelectedIds]);

  useEffect(() => {
    if (!pendingMergeFocusRef.current) return;
    pendingMergeFocusRef.current = false;
    if (!editingLocked && selection.canMergeSelection) {
      onRangeMergeReady?.();
    }
  }, [editingLocked, onRangeMergeReady, selection.canMergeSelection]);

  const canSplit = Boolean(
    selection.selectedPlacements.length === 1 &&
      (selection.selectedPlacements[0]!.rowSpan > 1 || selection.selectedPlacements[0]!.colSpan > 1),
  );
  const allSelectedAreHeaders = Boolean(
    selection.selectedPlacements.length > 0 &&
      selection.selectedPlacements.every((p) => p.cell.role === 'header'),
  );
  const canRemoveRow = Boolean(activePlacement && grid.rowCount > 1 && !hasSpanCrossingRow(grid, activePlacement.rowIndex));
  const canRemoveCol = Boolean(activePlacement && grid.columnCount > 1 && !hasSpanCrossingColumn(grid, activePlacement.columnIndex));
  const insertRowAt = activePlacement ? activePlacement.rowIndex + activePlacement.rowSpan : group.rows.length;
  const insertColAt = activePlacement ? activePlacement.columnIndex + activePlacement.colSpan : grid.columnCount;

  const canInsertRowAt = useCallback(
    (atRowIndex: number): boolean =>
      Number.isInteger(atRowIndex)
      && atRowIndex >= 0
      && atRowIndex <= grid.rowCount
      && isWithinListeningV2TableBounds(grid.rowCount + 1, grid.columnCount)
      && !(atRowIndex > 0 && atRowIndex < grid.rowCount && hasSpanCrossingRow(grid, atRowIndex)),
    [grid],
  );

  const canInsertColAt = useCallback(
    (atColIndex: number): boolean =>
      Number.isInteger(atColIndex)
      && atColIndex >= 0
      && atColIndex <= grid.columnCount
      && isWithinListeningV2TableBounds(grid.rowCount, grid.columnCount + 1)
      && !(atColIndex > 0 && atColIndex < grid.columnCount && hasSpanCrossingColumn(grid, atColIndex)),
    [grid],
  );

  const canAddRow = canInsertRowAt(insertRowAt);
  const canAddCol = canInsertColAt(insertColAt);

  const runMutation = useCallback(
    <T,>(
      label: string,
      operation: string,
      applyFn: (current: ListeningV2Document) => { readonly doc: ListeningV2Document; readonly meta: T } | null,
      onCommitted: (meta: T) => void,
    ): boolean => {
      if (editingLocked) return false;
      let outcome: { readonly meta: T } | null = null;
      const applied = onPatchDocument((current) => {
        const res = applyFn(current);
        if (!res) return current;
        outcome = { meta: res.meta };
        return res.doc;
      }, { label });
      if (applied === false || !outcome) return false;
      onTrackAction?.('listeningV2StudioCompletionItemMutate', {
        taskType: group.taskType,
        taskGroupId: group.taskGroupId,
        operation,
      });
      onCommitted((outcome as { readonly meta: T }).meta);
      return true;
    },
    [editingLocked, group.taskGroupId, group.taskType, onPatchDocument, onTrackAction],
  );

  const handleCellSelect = useCallback(
    (cellId: string, shiftKey: boolean, options?: { readonly keyboard?: boolean }) => {
      if (editingLocked) return;
      if (rangeSelectMode) {
        if (!rangeStartCellId || !grid.placementByCellId.has(rangeStartCellId)) {
          setRangeStartCellId(cellId);
          setAnchorCellId(cellId);
          setSelectedCellIds(new Set([cellId]));
        } else {
          const nextSelected = computeRectangularSelectionCellIds(grid, rangeStartCellId, cellId);
          setSelectedCellIds(nextSelected);
          setAnchorCellId(rangeStartCellId);
          setRangeSelectMode(false);
          setRangeStartCellId(null);
          if (options?.keyboard && resolveSelectionRect(grid, nextSelected).canMergeSelection) {
            pendingMergeFocusRef.current = true;
          }
        }
        return;
      }
      if (shiftKey && effectiveAnchorCellId) {
        setSelectedCellIds(computeRectangularSelectionCellIds(grid, effectiveAnchorCellId, cellId));
        return;
      }
      setAnchorCellId(cellId);
      setSelectedCellIds(new Set([cellId]));
    },
    [editingLocked, effectiveAnchorCellId, grid, rangeSelectMode, rangeStartCellId],
  );

  const handleMerge = useCallback(() => {
    if (!selection.canMergeSelection) return;
    runMutation('Merged table cells', 'merge-cells', (current) => {
      const res = mergeSelectedTableCells(current, group.taskGroupId, effectiveSelectedIds);
      return res ? { doc: res.doc, meta: res.mergedCellId } : null;
    }, (mergedId) => {
      setAnchorCellId(mergedId);
      setSelectedCellIds(new Set([mergedId]));
      toast.info('Merged table cells · Ctrl+Z to undo');
    });
  }, [effectiveSelectedIds, group.taskGroupId, runMutation, selection.canMergeSelection]);

  const handleSplit = useCallback(() => {
    const targetId = selection.selectedPlacements[0]?.cell.cellId;
    if (!canSplit || !targetId) return;
    runMutation('Split table cell', 'split-cell', (current) => {
      const res = splitSelectedTableCell(current, group.taskGroupId, targetId);
      return res ? { doc: res.doc, meta: targetId } : null;
    }, (id) => {
      setAnchorCellId(id);
      setSelectedCellIds(new Set([id]));
      toast.info('Split table cell · Ctrl+Z to undo');
    });
  }, [canSplit, group.taskGroupId, runMutation, selection.selectedPlacements]);

  const handleToggleHeaderRole = useCallback(() => {
    const nextRole = allSelectedAreHeaders ? 'body' : 'header';
    runMutation('Toggled table cell header', 'toggle-header', (current) => {
      const next = toggleSelectedTableCellsRole(current, group.taskGroupId, effectiveSelectedIds, nextRole);
      return next ? { doc: next, meta: nextRole } : null;
    }, (role) => toast.info(role === 'header' ? 'Marked selected cells as header' : 'Marked selected cells as body'));
  }, [allSelectedAreHeaders, effectiveSelectedIds, group.taskGroupId, runMutation]);

  const handleFocusCell = useCallback(
    (cellId: string) => {
      if (editingLocked || rangeSelectMode) return;
      if (effectiveSelectedIds.size !== 1 || effectiveAnchorCellId !== cellId) {
        setAnchorCellId(cellId);
        setSelectedCellIds(new Set([cellId]));
      }
    },
    [editingLocked, effectiveAnchorCellId, effectiveSelectedIds.size, rangeSelectMode],
  );

  const handleInsertRowAt = useCallback(
    (atRowIndex: number): string | null => {
      if (!canInsertRowAt(atRowIndex)) return null;
      let insertedCellId: string | null = null;
      runMutation('Added table row', 'add-row', (current) => {
        const next = insertTableRowInGroup(current, group.taskGroupId, atRowIndex);
        if (!next) return null;
        const nextGroup = next.taskGroups[group.taskGroupId];
        const firstCellId =
          nextGroup && nextGroup.taskType === 'table-completion'
            ? nextGroup.rows[atRowIndex]?.[0]?.cellId ?? null
            : null;
        return { doc: next, meta: firstCellId };
      }, (firstCellId) => {
        insertedCellId = firstCellId;
        if (firstCellId) {
          setAnchorCellId(firstCellId);
          setSelectedCellIds(new Set([firstCellId]));
        }
        toast.info('Added table row');
      });
      return insertedCellId;
    },
    [canInsertRowAt, group.taskGroupId, runMutation],
  );

  const handleAddRow = useCallback((): string | null => {
    return handleInsertRowAt(insertRowAt);
  }, [handleInsertRowAt, insertRowAt]);

  const handleRemoveRow = useCallback(() => {
    if (!activePlacement || !canRemoveRow) return;
    runMutation('Removed table row', 'remove-row', (current) => {
      const res = deleteTableRowInGroup(current, group.taskGroupId, activePlacement.rowIndex);
      return res ? { doc: res.doc, meta: res.removedQuestions } : null;
    }, (removed) => toast.info(removed.length > 0 ? formatRemovedQuestionsToast(removed) : 'Removed table row · Ctrl+Z to undo'));
  }, [activePlacement, canRemoveRow, group.taskGroupId, runMutation]);

  const handleInsertColAt = useCallback(
    (atColIndex: number): string | null => {
      if (!canInsertColAt(atColIndex)) return null;
      let insertedCellId: string | null = null;
      runMutation('Added table column', 'add-col', (current) => {
        const next = insertTableColumnInGroup(current, group.taskGroupId, atColIndex);
        if (!next) return null;
        const nextGroup = next.taskGroups[group.taskGroupId];
        let firstCellId: string | null = null;
        if (nextGroup && nextGroup.taskType === 'table-completion') {
          const nextGrid = buildTableGridPlacements(nextGroup.rows);
          firstCellId =
            nextGrid.placements.find((p) => p.columnIndex === atColIndex)?.cell.cellId ?? null;
        }
        return { doc: next, meta: firstCellId };
      }, (firstCellId) => {
        insertedCellId = firstCellId;
        if (firstCellId) {
          setAnchorCellId(firstCellId);
          setSelectedCellIds(new Set([firstCellId]));
        }
        toast.info('Added table column');
      });
      return insertedCellId;
    },
    [canInsertColAt, group.taskGroupId, runMutation],
  );

  const handleAddCol = useCallback((): string | null => {
    return handleInsertColAt(insertColAt);
  }, [handleInsertColAt, insertColAt]);

  const handleRemoveCol = useCallback(() => {
    if (!activePlacement || !canRemoveCol) return;
    runMutation('Removed table column', 'remove-col', (current) => {
      const res = deleteTableColumnInGroup(current, group.taskGroupId, activePlacement.columnIndex);
      return res ? { doc: res.doc, meta: res.removedQuestions } : null;
    }, (removed) => toast.info(removed.length > 0 ? formatRemovedQuestionsToast(removed) : 'Removed table column · Ctrl+Z to undo'));
  }, [activePlacement, canRemoveCol, group.taskGroupId, runMutation]);

  const handleApplyPaste = useCallback(() => {
    const parsed = parsePastedTableGrid(pasteText);
    const maxCols = parsed.rows.reduce((max, row) => Math.max(max, row.length), 0);
    if (
      parsed.rows.length > MAX_LISTENING_V2_TABLE_ROWS
      || parsed.rows.length * maxCols > MAX_LISTENING_V2_TABLE_CELLS
    ) {
      if (!editingLocked) {
        toast.warning(
          `Tables support up to ${MAX_LISTENING_V2_TABLE_ROWS} rows and ${MAX_LISTENING_V2_TABLE_CELLS} cells. Trim the table and try again.`,
        );
      }
      return;
    }
    const ok = runMutation('Pasted table', 'paste-table', (current) => {
      const res = applyPastedTableToGroup(current, group.taskGroupId, pasteText);
      return res ? { doc: res.doc, meta: res } : null;
    }, ({ rowCount, colCount, blankCount }) => {
      setPasteOpen(false);
      setPasteText('');
      setAnchorCellId(null);
      setSelectedCellIds(new Set());
      toast.info(
        blankCount > 0
          ? `Pasted ${rowCount}×${colCount} table with ${blankCount} ${blankCount === 1 ? 'blank' : 'blanks'} · Ctrl+Z to undo`
          : `Pasted ${rowCount}×${colCount} table · Ctrl+Z to undo`,
      );
    });
    if (!ok && !editingLocked) toast.warning('Paste tab-separated or Markdown table rows first.');
  }, [editingLocked, group.taskGroupId, pasteText, runMutation]);

  return {
    grid, effectiveSelectedIds, activePlacement, selection,
    canSplit, allSelectedAreHeaders, canAddRow, canRemoveRow, canAddCol, canRemoveCol,
    canInsertRowAt, canInsertColAt,
    rangeSelectMode, rangeStartCellId, pasteOpen, pasteText,
    setPasteOpen, setPasteText,
    toggleRangeSelect: () => { setRangeSelectMode((prev) => !prev); setRangeStartCellId(null); },
    cancelPaste: () => { setPasteOpen(false); setPasteText(''); },
    handleCellSelect, handleFocusCell, handleMerge, handleSplit, handleToggleHeaderRole,
    handleAddRow, handleInsertRowAt, handleRemoveRow, handleAddCol, handleInsertColAt, handleRemoveCol, handleApplyPaste,
  };
}
