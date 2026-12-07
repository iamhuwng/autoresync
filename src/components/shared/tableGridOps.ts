import {
  buildTableGridPlacements,
  getPlacementAt,
  MAX_TABLE_COL_SPAN,
  type TableCellPlacement,
  type TableGridCellBase,
  type TableGridLayout,
} from './tableGridLayout';

export {
  buildTableGridPlacements,
  getPlacementAt,
  getTableColumnCount,
  hasSpanCrossingColumn,
  hasSpanCrossingRow,
  MAX_TABLE_COL_SPAN,
  normalizeTableSpan,
  type TableCellPlacement,
  type TableGridCellBase,
  type TableGridLayout,
} from './tableGridLayout';

export {
  deleteTableColumn,
  deleteTableRow,
  insertTableColumn,
  insertTableRow,
} from './tableGridRowColOps';

export {
  parsePastedTableGrid,
  parseTabularText,
  type ParsedTableGrid,
  type TabularPasteFormat,
} from './tablePasteParser';

export interface TableSelectionRect {
  readonly startRow: number;
  readonly endRow: number;
  readonly startCol: number;
  readonly endCol: number;
  readonly rowSpan: number;
  readonly colSpan: number;
}

export interface ResolvedTableSelection<T extends TableGridCellBase> {
  readonly rect: TableSelectionRect | null;
  readonly selectedPlacements: readonly TableCellPlacement<T>[];
  readonly coveredPlacements: readonly TableCellPlacement<T>[];
  readonly isCompleteRectangle: boolean;
  readonly canMergeSelection: boolean;
  readonly reason?: string;
}

export interface TableSplitCoord {
  readonly rowIndex: number;
  readonly columnIndex: number;
  readonly rowOffset: number;
  readonly colOffset: number;
  readonly index: number;
}

const placementIntersectsRect = <T extends TableGridCellBase>(
  placement: TableCellPlacement<T>,
  rect: TableSelectionRect,
): boolean =>
  placement.rowIndex <= rect.endRow
  && placement.rowIndex + placement.rowSpan - 1 >= rect.startRow
  && placement.columnIndex <= rect.endCol
  && placement.columnIndex + placement.colSpan - 1 >= rect.startCol;

export function resolveSelectionRect<T extends TableGridCellBase>(
  grid: TableGridLayout<T>,
  selectedCellIds: ReadonlySet<string>,
): ResolvedTableSelection<T> {
  const selectedPlacements = grid.placements.filter((placement) =>
    selectedCellIds.has(placement.cell.cellId),
  );

  if (selectedPlacements.length === 0) {
    return {
      rect: null,
      selectedPlacements: [],
      coveredPlacements: [],
      isCompleteRectangle: false,
      canMergeSelection: false,
      reason: 'Select cells first.',
    };
  }

  const selectedIdCounts = new Map<string, number>();
  for (const placement of grid.placements) {
    if (selectedCellIds.has(placement.cell.cellId)) {
      selectedIdCounts.set(
        placement.cell.cellId,
        (selectedIdCounts.get(placement.cell.cellId) ?? 0) + 1,
      );
    }
  }
  const hasAmbiguousSelectedId = Array.from(selectedIdCounts.values()).some((count) => count > 1);
  if (hasAmbiguousSelectedId) {
    return {
      rect: null,
      selectedPlacements,
      coveredPlacements: [],
      isCompleteRectangle: false,
      canMergeSelection: false,
      reason: 'Duplicate cell IDs cannot be merged safely.',
    };
  }

  let startRow = Infinity;
  let endRow = -Infinity;
  let startCol = Infinity;
  let endCol = -Infinity;
  let selectedArea = 0;

  for (const placement of selectedPlacements) {
    startRow = Math.min(startRow, placement.rowIndex);
    endRow = Math.max(endRow, placement.rowIndex + placement.rowSpan - 1);
    startCol = Math.min(startCol, placement.columnIndex);
    endCol = Math.max(endCol, placement.columnIndex + placement.colSpan - 1);
    selectedArea += placement.rowSpan * placement.colSpan;
  }

  const rowSpan = endRow - startRow + 1;
  const colSpan = endCol - startCol + 1;
  const rect: TableSelectionRect = {
    startRow,
    endRow,
    startCol,
    endCol,
    rowSpan,
    colSpan,
  };

  const selectedIdSet = new Set(selectedPlacements.map((placement) => placement.cell.cellId));
  const coveredPlacements = grid.placements.filter((placement) => placementIntersectsRect(placement, rect));
  const hasCrossingUnselected = coveredPlacements.some(
    (placement) => !selectedIdSet.has(placement.cell.cellId),
  );

  let allCoordsCoveredBySelection =
    endRow < grid.rowCount && selectedArea === rowSpan * colSpan && !hasCrossingUnselected;
  if (allCoordsCoveredBySelection) {
    for (let r = startRow; r <= endRow && allCoordsCoveredBySelection; r += 1) {
      for (let c = startCol; c <= endCol; c += 1) {
        const occupant = getPlacementAt(grid, r, c);
        if (!occupant || !selectedIdSet.has(occupant.cell.cellId)) {
          allCoordsCoveredBySelection = false;
          break;
        }
      }
    }
  }

  if (!allCoordsCoveredBySelection) {
    return {
      rect,
      selectedPlacements,
      coveredPlacements,
      isCompleteRectangle: false,
      canMergeSelection: false,
      reason: 'Selection must be one complete rectangle with no partial merged cells.',
    };
  }

  if (colSpan > MAX_TABLE_COL_SPAN) {
    return {
      rect,
      selectedPlacements,
      coveredPlacements,
      isCompleteRectangle: true,
      canMergeSelection: false,
      reason: `Column span cannot exceed ${MAX_TABLE_COL_SPAN}.`,
    };
  }

  const canMergeSelection = selectedPlacements.length > 1;
  return {
    rect,
    selectedPlacements,
    coveredPlacements,
    isCompleteRectangle: true,
    canMergeSelection,
    ...(canMergeSelection ? {} : { reason: 'Select a complete rectangle of two or more cells first.' }),
  };
}

export function mergeTableSelection<T extends TableGridCellBase>(
  rows: readonly (readonly T[])[],
  selectedCellIds: ReadonlySet<string>,
  combineCells: (
    anchorCell: T,
    absorbedCells: readonly T[],
    rect: TableSelectionRect,
    selectedPlacements: readonly TableCellPlacement<T>[],
  ) => T,
): readonly (readonly T[])[] | null {
  const grid = buildTableGridPlacements(rows);
  const selection = resolveSelectionRect(grid, selectedCellIds);

  if (!selection.canMergeSelection || !selection.rect) {
    return null;
  }

  const sortedPlacements = [...selection.selectedPlacements].sort((a, b) =>
    a.rowIndex === b.rowIndex ? a.columnIndex - b.columnIndex : a.rowIndex - b.rowIndex,
  );
  const anchorPlacement = sortedPlacements[0];
  if (!anchorPlacement) {
    return null;
  }

  const absorbedCells = sortedPlacements.slice(1).map((placement) => placement.cell);
  const combined = combineCells(anchorPlacement.cell, absorbedCells, selection.rect, sortedPlacements);
  const mergedCell: T = {
    ...combined,
    rowSpan: selection.rect.rowSpan,
    colSpan: selection.rect.colSpan,
  };
  const selectedPosSet = new Set(
    sortedPlacements.map((placement) => `${placement.rowIndex}:${placement.cellIndex}`),
  );

  return rows.map((row, rowIndex) =>
    row.flatMap((cell, cellIndex) => {
      if (rowIndex === anchorPlacement.rowIndex && cellIndex === anchorPlacement.cellIndex) {
        return [mergedCell];
      }
      return selectedPosSet.has(`${rowIndex}:${cellIndex}`) ? [] : [cell];
    }),
  );
}

export function splitTableCell<T extends TableGridCellBase>(
  rows: readonly (readonly T[])[],
  cellId: string,
  createSplitCells: (
    mergedCell: T,
    coords: readonly TableSplitCoord[],
  ) => readonly T[],
): readonly (readonly T[])[] | null {
  const grid = buildTableGridPlacements(rows);
  const matchingTargets = grid.placements.filter((placement) => placement.cell.cellId === cellId);
  if (matchingTargets.length !== 1) {
    return null;
  }
  const target = matchingTargets[0];

  if (!target || (target.rowSpan <= 1 && target.colSpan <= 1)) {
    return null;
  }

  const coords: TableSplitCoord[] = [];
  for (let rowOffset = 0; rowOffset < target.rowSpan; rowOffset += 1) {
    for (let colOffset = 0; colOffset < target.colSpan; colOffset += 1) {
      coords.push({
        rowIndex: target.rowIndex + rowOffset,
        columnIndex: target.columnIndex + colOffset,
        rowOffset,
        colOffset,
        index: rowOffset * target.colSpan + colOffset,
      });
    }
  }

  const createdCells = createSplitCells(target.cell, coords);
  if (createdCells.length !== coords.length) {
    return null;
  }

  const normalizedCreated: T[] = createdCells.map((cell) => ({
    ...cell,
    rowSpan: 1,
    colSpan: 1,
  }));

  return rows.map((row, rowIndex) => {
    if (rowIndex < target.rowIndex || rowIndex >= target.rowIndex + target.rowSpan) {
      return row;
    }

    const rowOffset = rowIndex - target.rowIndex;
    const rowGenerated = normalizedCreated.slice(
      rowOffset * target.colSpan,
      (rowOffset + 1) * target.colSpan,
    );

    if (rowIndex === target.rowIndex) {
      return row.flatMap((cell, cellIndex) =>
        cellIndex === target.cellIndex ? rowGenerated : [cell],
      );
    }

    const rowPlacements = grid.placements.filter((placement) => placement.rowIndex === rowIndex);
    const insertBefore = rowPlacements.find((placement) => placement.columnIndex > target.columnIndex);
    const insertIndex = insertBefore ? insertBefore.cellIndex : row.length;

    return [
      ...row.slice(0, insertIndex),
      ...rowGenerated,
      ...row.slice(insertIndex),
    ];
  });
}
