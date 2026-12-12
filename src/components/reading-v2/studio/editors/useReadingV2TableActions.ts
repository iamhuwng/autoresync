import { useMemo, useState } from 'react';
import type {
  ReadingV2Document,
  ReadingV2Interaction,
  ReadingV2TableCellContent,
  ReadingV2TaskGroup,
} from '../../../../types/readingV2.types';
import {
  buildTableGridPlacements,
  deleteTableColumn,
  deleteTableRow,
  hasSpanCrossingColumn,
  hasSpanCrossingRow,
  insertTableColumn,
  insertTableRow,
  parsePastedTableGrid,
  resolveSelectionRect,
} from '../../../shared/tableGridOps';
import { rebuildTableDocument } from './tableCompletionDocBuilders';
import {
  appendInlineBlankMarker,
  BLANK_PATTERN,
  cleanPastedCellText,
  countInlineBlankMarkers,
  createCellId,
  createUniqueCellId,
  getBlankCells,
  insertInlineBlankMarkerAtSelection,
  mergeReadingV2TableCells,
  normalizeTableRows,
  removeInlineBlankMarkers,
  splitReadingV2MergedCell,
  type TableStimulus,
} from './tableCompletionHelpers';

interface TableCellCaret {
  readonly cellId: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

export interface UseReadingV2TableActionsOptions {
  readonly document: ReadingV2Document;
  readonly taskGroup: ReadingV2TaskGroup;
  readonly tableStimulus?: TableStimulus;
  readonly onDocumentChange: (document: ReadingV2Document) => void;
  readonly onTableCompletionAction?: (
    outcome: string,
    metadata?: Record<string, string | number | boolean | undefined>,
  ) => void;
}

export function useReadingV2TableActions({
  document,
  taskGroup,
  tableStimulus,
  onDocumentChange,
  onTableCompletionAction,
}: UseReadingV2TableActionsOptions) {
  const [pastedTableText, setPastedTableText] = useState('');
  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [selectedCellIds, setSelectedCellIds] = useState<ReadonlySet<string>>(() => new Set());
  const [selectionMode, setSelectionMode] = useState(false);
  const [cellCaret, setCellCaret] = useState<TableCellCaret | null>(null);

  const rows = useMemo(
    () => normalizeTableRows(tableStimulus?.content.rows ?? [], taskGroup),
    [tableStimulus?.content.rows, taskGroup],
  );
  const blankCells = useMemo(() => getBlankCells(rows), [rows]);
  const grid = useMemo(() => buildTableGridPlacements(rows), [rows]);
  const selection = useMemo(() => resolveSelectionRect(grid, selectedCellIds), [grid, selectedCellIds]);

  const selectedPlacements = selection.selectedPlacements;
  const selectedCells = selectedPlacements.map((p) => p.cell);
  const selectedCellId = selectedPlacements.length === 1 ? selectedPlacements[0]?.cell.cellId : undefined;
  const selectedCell = selectedCellId ? grid.placementByCellId.get(selectedCellId)?.cell : undefined;
  const selectedCellsAllBlank = selectedCells.length > 0 && selectedCells.every((c) => c.isBlank);
  const splitAvailable = Boolean(selectedCellId && selectedCell && (selectedCell.rowSpan > 1 || selectedCell.colSpan > 1));
  const mergeAvailable = selection.canMergeSelection;
  const blankActionLabel = selectedCellsAllBlank ? 'Clear blank' : 'Insert blank';
  const lastRowRemovable = rows.length > 1 && !hasSpanCrossingRow(grid, rows.length - 1);
  const lastColumnRemovable = grid.columnCount > 1 && !hasSpanCrossingColumn(grid, grid.columnCount - 1);

  const rowRemovalMessage = rows.length <= 1
    ? 'Tables need at least one row.'
    : lastRowRemovable ? null : 'Split merged cells that extend into the last row before removing it.';
  const columnRemovalMessage = grid.columnCount <= 1
    ? 'Tables need at least one column.'
    : lastColumnRemovable ? null : 'Split merged cells that extend into the last column before removing it.';

  const selectionStatusText = selectedPlacements.length === 0
    ? selectionMode
      ? 'Select Cells mode is on. Click adjacent cells to build a rectangle, then use Merge selected cells.'
      : 'Select a cell to insert an inline blank. Turn on Select Cells to choose a rectangle for Merge.'
    : selectedPlacements.length === 1
      ? splitAvailable
        ? '1 merged cell selected. Split selected cell is available. Insert blank adds an inline marker and answer-key row.'
        : '1 cell selected. Insert blank adds an inline marker and answer-key row. Turn on Select Cells and click adjacent cells for Merge.'
      : mergeAvailable
        ? `${selectedPlacements.length} cells selected. Ready to merge into one table cell. Split restores the original text and blank markers across the split cells.`
        : `${selectedPlacements.length} cells selected. ${selection.reason ?? 'Select a complete rectangle of two or more cells first.'}`;

  const commitRows = (
    stimulus: TableStimulus,
    nextRawRows: readonly (readonly ReadingV2TableCellContent[])[],
    outcome: string,
    metadata: Record<string, string | number | boolean | undefined> = {},
  ) => {
    const normalized = normalizeTableRows(nextRawRows, taskGroup);
    const nextDocument = rebuildTableDocument(document, taskGroup, stimulus, normalized);
    const nextGroup = nextDocument.taskGroups[taskGroup.taskGroupId];
    const nextStimulus = nextGroup?.stimulusRefs[0] ? nextDocument.stimuli[nextGroup.stimulusRefs[0].stimulusId] : undefined;
    const nextRows = nextStimulus?.content.kind === 'table-content' ? nextStimulus.content.rows : normalized;
    onDocumentChange(nextDocument);
    onTableCompletionAction?.(outcome, {
      taskGroupId: taskGroup.taskGroupId,
      rowCount: nextRows.length,
      blankCount: getBlankCells(nextRows).length,
      ...metadata,
    });
  };

  const selectCell = (cellId: string, additive = false) => {
    setSelectedCellIds((current) => {
      if (!additive) return new Set([cellId]);
      const next = new Set(current);
      if (next.has(cellId)) next.delete(cellId);
      else next.add(cellId);
      return next;
    });
  };

  const clearSelection = () => setSelectedCellIds(new Set());

  const updateCellCaret = (cellId: string, input: HTMLInputElement, fallbackToEnd = false) => {
    const end = input.value.length;
    setCellCaret({
      cellId,
      selectionStart: fallbackToEnd ? end : input.selectionStart ?? end,
      selectionEnd: fallbackToEnd ? end : input.selectionEnd ?? end,
    });
  };

  const commitAnswers = (interaction: ReadingV2Interaction, acceptableAnswers: readonly string[]) => {
    onDocumentChange({
      ...document,
      interactions: {
        ...document.interactions,
        [interaction.interactionId]: {
          ...interaction,
          scoringRule: { ...interaction.scoringRule, acceptableAnswers },
          placeholder: acceptableAnswers.length === 0,
        },
      },
    });
    onTableCompletionAction?.('table-answer-updated', { taskGroupId: taskGroup.taskGroupId, interactionId: interaction.interactionId });
  };

  const handleAddRow = () => {
    if (!tableStimulus) return;
    const reserved = new Set(rows.flatMap((r) => r.map((c) => c.cellId)));
    commitRows(
      tableStimulus,
      insertTableRow(rows, rows.length, (rIdx, cIdx) => ({
        cellId: createUniqueCellId(rows, taskGroup, rIdx, cIdx, reserved),
        text: '',
        role: 'body' as const,
        rowSpan: 1,
        colSpan: 1,
      })),
      'table-row-added',
    );
  };

  const handleRemoveRow = () => {
    if (!tableStimulus) return;
    if (!lastRowRemovable) {
      onTableCompletionAction?.('table-row-remove-blocked', { taskGroupId: taskGroup.taskGroupId, reason: 'merged-cell-crosses-last-row' });
      return;
    }
    commitRows(tableStimulus, deleteTableRow(rows, rows.length - 1), 'table-row-removed');
    clearSelection();
  };

  const handleAddColumn = () => {
    if (!tableStimulus) return;
    const reserved = new Set(rows.flatMap((r) => r.map((c) => c.cellId)));
    commitRows(
      tableStimulus,
      insertTableColumn(rows, grid.columnCount, (rIdx, cIdx) => ({
        cellId: createUniqueCellId(rows, taskGroup, rIdx, cIdx, reserved),
        text: '',
        role: 'body' as const,
        rowSpan: 1,
        colSpan: 1,
      })),
      'table-column-added',
    );
  };

  const handleRemoveColumn = () => {
    if (!tableStimulus) return;
    if (!lastColumnRemovable) {
      onTableCompletionAction?.('table-column-remove-blocked', { taskGroupId: taskGroup.taskGroupId, reason: 'merged-cell-crosses-last-column' });
      return;
    }
    commitRows(tableStimulus, deleteTableColumn(rows, grid.columnCount - 1), 'table-column-removed');
    clearSelection();
  };

  const handleMerge = () => {
    if (!tableStimulus) return;
    const merged = mergeReadingV2TableCells(rows, selectedCellIds);
    if (!merged) {
      onTableCompletionAction?.('table-merge-invalid', { taskGroupId: taskGroup.taskGroupId });
      return;
    }
    const targetId = selection.isCompleteRectangle
      ? [...selection.selectedPlacements].sort((a, b) => (a.rowIndex === b.rowIndex ? a.columnIndex - b.columnIndex : a.rowIndex - b.rowIndex))[0]?.cell.cellId
      : undefined;
    commitRows(tableStimulus, merged, 'table-cells-merged', { selectedCellCount: selectedCellIds.size });
    setSelectedCellIds(targetId ? new Set([targetId]) : new Set());
  };

  const handleSplit = () => {
    if (!tableStimulus || !selectedCellId) return;
    const split = splitReadingV2MergedCell(rows, selectedCellId);
    if (!split) return;
    commitRows(tableStimulus, split, 'table-cell-split', { cellId: selectedCellId });
    clearSelection();
  };

  const handleMarkHeaderRow = () => {
    if (!tableStimulus) return;
    commitRows(
      tableStimulus,
      rows.map((row, rIdx) => row.map((cell) => ({ ...cell, role: rIdx === 0 ? 'header' : cell.role ?? 'body' }))),
      'table-header-row-marked',
    );
  };

  const handleApplyPaste = () => {
    if (!tableStimulus) return;
    const { rows: parsedRows } = parsePastedTableGrid(pastedTableText);
    if (parsedRows.length === 0) {
      onTableCompletionAction?.('table-paste-empty', { taskGroupId: taskGroup.taskGroupId });
      return;
    }
    const nextRows = parsedRows.map((row, rIdx) =>
      row.map((val, cIdx) => {
        const text = cleanPastedCellText(val);
        return {
          cellId: createCellId(taskGroup, rIdx, cIdx),
          text,
          role: rIdx === 0 ? ('header' as const) : ('body' as const),
          isBlank: countInlineBlankMarkers(text) > 0 || BLANK_PATTERN.test(val),
          rowSpan: 1,
          colSpan: 1,
        } satisfies ReadingV2TableCellContent;
      }),
    );
    commitRows(tableStimulus, nextRows, 'table-paste-applied');
    setPasteModalOpen(false);
    clearSelection();
  };

  const handleToggleBlank = () => {
    if (!tableStimulus || selectedCellIds.size === 0) return;
    const inserting = !selectedCellsAllBlank;
    commitRows(
      tableStimulus,
      rows.map((row) =>
        row.map((cell) => {
          if (!selectedCellIds.has(cell.cellId)) return cell;
          const nextText = inserting
            ? selectedCellIds.size === 1 && cellCaret?.cellId === cell.cellId
              ? insertInlineBlankMarkerAtSelection(cell.text, cellCaret.selectionStart, cellCaret.selectionEnd)
              : appendInlineBlankMarker(cell.text)
            : removeInlineBlankMarkers(cell.text);
          if (!inserting) {
            const { anchorId: _a, anchorIds: _as, ...rest } = cell;
            return { ...rest, text: nextText, isBlank: countInlineBlankMarkers(nextText) > 0 };
          }
          return { ...cell, text: nextText, isBlank: countInlineBlankMarkers(nextText) > 0 };
        }),
      ),
      inserting ? 'table-inline-blanks-inserted' : 'table-inline-blanks-cleared',
      { selectedCellCount: selectedCellIds.size },
    );
  };

  return {
    rows,
    blankCells,
    selectedCellIds,
    selectedCount: selectedPlacements.length,
    selectionMode,
    pasteModalOpen,
    pastedTableText,
    mergeAvailable,
    splitAvailable,
    blankActionLabel,
    lastRowRemovable,
    lastColumnRemovable,
    rowRemovalMessage,
    columnRemovalMessage,
    selectionStatusText,
    setPasteModalOpen,
    setPastedTableText,
    toggleSelectionMode: () => setSelectionMode((prev) => !prev),
    selectCell,
    clearSelection,
    updateCellCaret,
    commitRows,
    commitAnswers,
    handleAddRow,
    handleRemoveRow,
    handleAddColumn,
    handleRemoveColumn,
    handleMerge,
    handleSplit,
    handleMarkHeaderRow,
    handleApplyPaste,
    handleToggleBlank,
  };
}
