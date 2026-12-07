import type { ListeningV2Document, ListeningV2Interaction, ListeningV2TableCell, ListeningV2TableCompletionGroup, ListeningV2TaskGroup } from '../../../../types/listeningV2.types';
import { extractTemplateInteractionIds } from '../../../../services/listening-v2/listeningV2TextNormalization';
import {
  MAX_LISTENING_V2_TABLE_CELLS,
  MAX_LISTENING_V2_TABLE_ROWS,
} from '../../../../services/listening-v2/listeningV2TableValidation';
import {
  buildTableGridPlacements, deleteTableColumn, deleteTableRow, hasSpanCrossingColumn, hasSpanCrossingRow,
  insertTableColumn, insertTableRow, mergeTableSelection, parsePastedTableGrid, resolveSelectionRect,
  splitTableCell, type TableGridLayout,
} from '../../../shared/tableGridOps';
import { nextStudioId } from '../listeningV2StudioFactories';
import { sanitizeTemplatePlainText } from '../primitives';
import { createTextEntryInteraction, orderInteractionIdsByTemplates, templatePreviewWithBlanks } from './completionEditorHelpers';
import { pruneGroupAndCollectRemovedQuestions } from './useCompletionBlankActions';

const BLANK_UNDERSCORES_RE = /_{3,}/g;

export function isTableCompletionGroup(g: ListeningV2TaskGroup | undefined): g is ListeningV2TableCompletionGroup {
  return Boolean(g && g.taskType === 'table-completion');
}

export function isWithinListeningV2TableBounds(rowCount: number, columnCount: number): boolean {
  return (
    rowCount > 0
    && columnCount > 0
    && rowCount <= MAX_LISTENING_V2_TABLE_ROWS
    && rowCount * columnCount <= MAX_LISTENING_V2_TABLE_CELLS
  );
}

function withTableRows(
  doc: ListeningV2Document,
  taskGroupId: string,
  group: ListeningV2TableCompletionGroup,
  rows: readonly (readonly ListeningV2TableCell[])[],
): ListeningV2Document {
  return { ...doc, taskGroups: { ...doc.taskGroups, [taskGroupId]: { ...group, rows } } };
}

function syncTableGroupIds(doc: ListeningV2Document, taskGroupId: string): ListeningV2Document {
  const g = doc.taskGroups[taskGroupId];
  return isTableCompletionGroup(g)
    ? { ...doc, taskGroups: { ...doc.taskGroups, [taskGroupId]: { ...g, interactionIds: orderInteractionIdsByTemplates(g) } } }
    : doc;
}

export function buildTableCellContextMap(group: ListeningV2TableCompletionGroup): Record<string, string> {
  const grid = buildTableGridPlacements(group.rows);
  const headersByCol = new Map<number, { readonly rowIndex: number; readonly label: string }[]>();
  for (const p of grid.placements) {
    if (p.cell.role !== 'header') continue;
    const label = templatePreviewWithBlanks(p.cell.template);
    if (!label) continue;
    const headerRowBottom = p.rowIndex + p.rowSpan - 1;
    for (let dc = 0; dc < p.colSpan; dc += 1) {
      const col = p.columnIndex + dc;
      const list = headersByCol.get(col) ?? [];
      list.push({ rowIndex: headerRowBottom, label });
      headersByCol.set(col, list);
    }
  }
  const contextById: Record<string, string> = {};
  for (const p of grid.placements) {
    const ids = extractTemplateInteractionIds(p.cell.template);
    if (ids.length === 0) continue;
    let colHeader: string | undefined;
    if (p.cell.role !== 'header') {
      const colHeaders = headersByCol.get(p.columnIndex);
      if (colHeaders) {
        for (const h of colHeaders) {
          if (h.rowIndex < p.rowIndex) colHeader = h.label;
        }
      }
    }
    const label = colHeader ? `${colHeader} · Row ${p.rowIndex + 1}` : `Row ${p.rowIndex + 1} · Col ${p.columnIndex + 1}`;
    for (const id of ids) {
      if (!(id in contextById)) contextById[id] = label;
    }
  }
  return contextById;
}

export function computeRectangularSelectionCellIds(
  grid: TableGridLayout<ListeningV2TableCell>,
  anchorCellId: string,
  targetCellId: string,
): Set<string> {
  const anchor = grid.placementByCellId.get(anchorCellId);
  const target = grid.placementByCellId.get(targetCellId);
  if (!anchor || !target) return new Set(target ? [target.cell.cellId] : anchor ? [anchor.cell.cellId] : []);

  let startRow = Math.min(anchor.rowIndex, target.rowIndex);
  let endRow = Math.max(anchor.rowIndex + anchor.rowSpan - 1, target.rowIndex + target.rowSpan - 1);
  let startCol = Math.min(anchor.columnIndex, target.columnIndex);
  let endCol = Math.max(anchor.columnIndex + anchor.colSpan - 1, target.columnIndex + target.colSpan - 1);

  for (let pass = 0; pass < grid.placements.length; pass += 1) {
    let expanded = false;
    for (const p of grid.placements) {
      const pEndRow = p.rowIndex + p.rowSpan - 1;
      const pEndCol = p.columnIndex + p.colSpan - 1;
      if (p.rowIndex <= endRow && pEndRow >= startRow && p.columnIndex <= endCol && pEndCol >= startCol) {
        if (p.rowIndex < startRow) { startRow = p.rowIndex; expanded = true; }
        if (pEndRow > endRow) { endRow = pEndRow; expanded = true; }
        if (p.columnIndex < startCol) { startCol = p.columnIndex; expanded = true; }
        if (pEndCol > endCol) { endCol = pEndCol; expanded = true; }
      }
    }
    if (!expanded) break;
  }

  const selected = new Set<string>();
  for (const p of grid.placements) {
    if (p.rowIndex <= endRow && p.rowIndex + p.rowSpan - 1 >= startRow && p.columnIndex <= endCol && p.columnIndex + p.colSpan - 1 >= startCol) {
      selected.add(p.cell.cellId);
    }
  }
  return selected;
}

export function mergeSelectedTableCells(
  doc: ListeningV2Document,
  taskGroupId: string,
  selectedCellIds: ReadonlySet<string>,
): { readonly doc: ListeningV2Document; readonly mergedCellId: string } | null {
  const group = doc.taskGroups[taskGroupId];
  if (!isTableCompletionGroup(group) || !resolveSelectionRect(buildTableGridPlacements(group.rows), selectedCellIds).canMergeSelection) {
    return null;
  }
  let mergedCellId = '';
  const mergedRows = mergeTableSelection(group.rows, selectedCellIds, (anchorCell, absorbedCells) => {
    mergedCellId = anchorCell.cellId;
    const template = [anchorCell.template, ...absorbedCells.map((c) => c.template)].map((t) => t.trim()).filter(Boolean).join(' ');
    return { ...anchorCell, template };
  });
  return mergedRows && mergedCellId
    ? { mergedCellId, doc: syncTableGroupIds(withTableRows(doc, taskGroupId, group, mergedRows), taskGroupId) }
    : null;
}

export function splitSelectedTableCell(
  doc: ListeningV2Document,
  taskGroupId: string,
  cellId: string,
): { readonly doc: ListeningV2Document } | null {
  const group = doc.taskGroups[taskGroupId];
  if (!isTableCompletionGroup(group)) return null;
  const splitRows = splitTableCell(group.rows, cellId, (mergedCell, coords) =>
    coords.map((coord) =>
      coord.index === 0
        ? { ...mergedCell, rowSpan: 1, colSpan: 1 }
        : { cellId: nextStudioId('cell'), role: mergedCell.role, rowSpan: 1, colSpan: 1, template: '' },
    ),
  );
  return splitRows ? { doc: syncTableGroupIds(withTableRows(doc, taskGroupId, group, splitRows), taskGroupId) } : null;
}

export function toggleSelectedTableCellsRole(
  doc: ListeningV2Document,
  taskGroupId: string,
  selectedCellIds: ReadonlySet<string>,
  nextRole: 'header' | 'body',
): ListeningV2Document | null {
  const group = doc.taskGroups[taskGroupId];
  if (!isTableCompletionGroup(group) || selectedCellIds.size === 0) return null;
  let changed = false;
  const nextRows = group.rows.map((row) =>
    row.map((cell) => {
      if (!selectedCellIds.has(cell.cellId) || cell.role === nextRole) return cell;
      changed = true;
      return { ...cell, role: nextRole };
    }),
  );
  return changed ? withTableRows(doc, taskGroupId, group, nextRows) : null;
}

export function insertTableRowInGroup(doc: ListeningV2Document, taskGroupId: string, atRowIndex: number): ListeningV2Document | null {
  const group = doc.taskGroups[taskGroupId];
  if (!isTableCompletionGroup(group)) return null;
  const grid = buildTableGridPlacements(group.rows);
  if (!isWithinListeningV2TableBounds(grid.rowCount + 1, grid.columnCount)) return null;
  if (atRowIndex > 0 && atRowIndex < grid.rowCount && hasSpanCrossingRow(grid, atRowIndex)) return null;
  const nextRows = insertTableRow<ListeningV2TableCell>(group.rows, atRowIndex, () => ({ cellId: nextStudioId('cell'), role: 'body', rowSpan: 1, colSpan: 1, template: '' }));
  return nextRows === group.rows ? null : withTableRows(doc, taskGroupId, group, nextRows);
}

export function deleteTableRowInGroup(
  doc: ListeningV2Document,
  taskGroupId: string,
  rowIndex: number,
): { readonly doc: ListeningV2Document; readonly removedQuestions: readonly number[] } | null {
  const group = doc.taskGroups[taskGroupId];
  if (!isTableCompletionGroup(group)) return null;
  const grid = buildTableGridPlacements(group.rows);
  if (grid.rowCount <= 1 || rowIndex < 0 || rowIndex >= grid.rowCount || hasSpanCrossingRow(grid, rowIndex)) return null;
  const nextRows = deleteTableRow(group.rows, rowIndex);
  if (nextRows === group.rows) return null;
  const pruned = pruneGroupAndCollectRemovedQuestions(doc, taskGroupId, { ...group, rows: nextRows });
  return { removedQuestions: pruned.removedQuestions, doc: syncTableGroupIds(pruned.doc, taskGroupId) };
}

export function insertTableColumnInGroup(doc: ListeningV2Document, taskGroupId: string, atColIndex: number): ListeningV2Document | null {
  const group = doc.taskGroups[taskGroupId];
  if (!isTableCompletionGroup(group)) return null;
  const grid = buildTableGridPlacements(group.rows);
  if (!isWithinListeningV2TableBounds(grid.rowCount, grid.columnCount + 1)) return null;
  if (atColIndex > 0 && atColIndex < grid.columnCount && hasSpanCrossingColumn(grid, atColIndex)) return null;
  const nextRows = insertTableColumn<ListeningV2TableCell>(group.rows, atColIndex, (rowIndex) => {
    const targetRow = group.rows[rowIndex];
    const rowIsAllHeader = Boolean(targetRow && targetRow.length > 0 && targetRow.every((c) => c.role === 'header'));
    return { cellId: nextStudioId('cell'), role: rowIsAllHeader ? 'header' : 'body', rowSpan: 1, colSpan: 1, template: '' };
  });
  return nextRows === group.rows ? null : withTableRows(doc, taskGroupId, group, nextRows);
}

export function deleteTableColumnInGroup(
  doc: ListeningV2Document,
  taskGroupId: string,
  colIndex: number,
): { readonly doc: ListeningV2Document; readonly removedQuestions: readonly number[] } | null {
  const group = doc.taskGroups[taskGroupId];
  if (!isTableCompletionGroup(group)) return null;
  const grid = buildTableGridPlacements(group.rows);
  if (grid.columnCount <= 1 || colIndex < 0 || colIndex >= grid.columnCount || hasSpanCrossingColumn(grid, colIndex)) return null;
  const nextRows = deleteTableColumn(group.rows, colIndex);
  if (nextRows === group.rows) return null;
  const pruned = pruneGroupAndCollectRemovedQuestions(doc, taskGroupId, { ...group, rows: nextRows });
  return { removedQuestions: pruned.removedQuestions, doc: syncTableGroupIds(pruned.doc, taskGroupId) };
}

export interface PasteTableResult {
  readonly doc: ListeningV2Document;
  readonly rowCount: number;
  readonly colCount: number;
  readonly blankCount: number;
  readonly removedQuestions: readonly number[];
}

export function applyPastedTableToGroup(doc: ListeningV2Document, taskGroupId: string, rawPasteText: string): PasteTableResult | null {
  const group = doc.taskGroups[taskGroupId];
  if (!isTableCompletionGroup(group)) return null;
  const parsed = parsePastedTableGrid(rawPasteText);
  if (
    parsed.rows.length === 0
    || parsed.rows.length > MAX_LISTENING_V2_TABLE_ROWS
    || (parsed.rows[0]?.length ?? 0) === 0
  ) {
    return null;
  }

  const addedInteractions: Record<string, ListeningV2Interaction> = {};
  const addedInteractionIds: string[] = [];
  const nextRows: ListeningV2TableCell[][] = parsed.rows.map((row, rowIndex) =>
    row.map((rawCell) => {
      const template = rawCell
        .split(/(\{\{[^{}]*\}\})/)
        .map((segment) =>
          segment.startsWith('{{') && segment.endsWith('}}')
            ? segment.replace(/[{}]/g, '')
            : sanitizeTemplatePlainText(segment).replace(BLANK_UNDERSCORES_RE, () => {
                const id = nextStudioId('int');
                addedInteractions[id] = createTextEntryInteraction(id, group.taskGroupId, group.partId);
                addedInteractionIds.push(id);
                return `{{${id}}}`;
              }),
        )
        .join('');
      return { cellId: nextStudioId('cell'), role: rowIndex === 0 && parsed.hasHeaderRow ? 'header' : 'body', rowSpan: 1, colSpan: 1, template };
    }),
  );

  const pruned = pruneGroupAndCollectRemovedQuestions(
    { ...doc, interactions: { ...doc.interactions, ...addedInteractions } },
    taskGroupId,
    { ...group, rows: nextRows, interactionIds: [...group.interactionIds, ...addedInteractionIds] },
  );
  return {
    rowCount: nextRows.length,
    colCount: nextRows[0]!.length,
    blankCount: addedInteractionIds.length,
    removedQuestions: pruned.removedQuestions,
    doc: syncTableGroupIds(pruned.doc, taskGroupId),
  };
}
