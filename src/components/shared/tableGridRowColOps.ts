import {
  buildTableGridPlacements,
  MAX_TABLE_COL_SPAN,
  type TableCellPlacement,
  type TableGridCellBase,
} from './tableGridLayout';

const cellPosKey = (rowIndex: number, cellIndex: number): string => `${rowIndex}:${cellIndex}`;

export function insertTableRow<T extends TableGridCellBase>(
  rows: readonly (readonly T[])[],
  atRowIndex: number,
  createCell: (rowIndex: number, columnIndex: number) => T,
): readonly (readonly T[])[] {
  if (!Number.isInteger(atRowIndex)) {
    return rows;
  }
  const insertAt = Math.max(0, Math.min(atRowIndex, rows.length));
  const grid = buildTableGridPlacements(rows);
  const columnCount = Math.max(1, grid.columnCount);

  const straddlingByPos = new Map<string, TableCellPlacement<T>>();
  const coveredColumns = new Set<number>();

  for (const placement of grid.placements) {
    if (placement.rowIndex < insertAt && placement.rowIndex + placement.rowSpan > insertAt) {
      straddlingByPos.set(cellPosKey(placement.rowIndex, placement.cellIndex), placement);
      for (let dc = 0; dc < placement.colSpan; dc += 1) {
        coveredColumns.add(placement.columnIndex + dc);
      }
    }
  }

  const newRow: T[] = [];
  for (let columnIndex = 0; columnIndex < columnCount; columnIndex += 1) {
    if (!coveredColumns.has(columnIndex)) {
      newRow.push({
        ...createCell(insertAt, columnIndex),
        rowSpan: 1,
        colSpan: 1,
      });
    }
  }

  const updatedRows = rows.map((row, rowIndex) =>
    row.map((cell, cellIndex) => {
      const straddling = straddlingByPos.get(cellPosKey(rowIndex, cellIndex));
      return straddling ? { ...cell, rowSpan: straddling.rowSpan + 1 } : cell;
    }),
  );

  return [
    ...updatedRows.slice(0, insertAt),
    newRow,
    ...updatedRows.slice(insertAt),
  ];
}

export function deleteTableRow<T extends TableGridCellBase>(
  rows: readonly (readonly T[])[],
  rowIndex: number,
  _createFallbackCell?: (rowIndex: number, columnIndex: number) => T,
): readonly (readonly T[])[] {
  if (!Number.isInteger(rowIndex) || rows.length <= 1 || rowIndex < 0 || rowIndex >= rows.length) {
    return rows;
  }

  const grid = buildTableGridPlacements(rows);
  const shrinkByPos = new Map<string, number>();
  const promotedToNextRow: Array<{ readonly columnIndex: number; readonly cell: T }> = [];

  for (const placement of grid.placements) {
    if (placement.rowIndex < rowIndex && placement.rowIndex + placement.rowSpan > rowIndex) {
      shrinkByPos.set(cellPosKey(placement.rowIndex, placement.cellIndex), placement.rowSpan - 1);
    } else if (placement.rowIndex === rowIndex && placement.rowSpan > 1 && rowIndex + 1 < rows.length) {
      promotedToNextRow.push({
        columnIndex: placement.columnIndex,
        cell: { ...placement.cell, rowSpan: placement.rowSpan - 1 },
      });
    }
  }

  const nextRows: (readonly T[])[] = [];

  for (let r = 0; r < rows.length; r += 1) {
    if (r === rowIndex) {
      continue;
    }

    const row = rows[r]!;
    if (r === rowIndex + 1 && promotedToNextRow.length > 0) {
      const existingEntries = grid.placements
        .filter((placement) => placement.rowIndex === r)
        .map((placement) => ({
          columnIndex: placement.columnIndex,
          cell: placement.cell,
        }));
      const combined = [...existingEntries, ...promotedToNextRow].sort(
        (a, b) => a.columnIndex - b.columnIndex,
      );
      nextRows.push(combined.map((entry) => entry.cell));
      continue;
    }

    nextRows.push(
      row.map((cell, cellIndex) => {
        const nextRowSpan = shrinkByPos.get(cellPosKey(r, cellIndex));
        return nextRowSpan !== undefined ? { ...cell, rowSpan: nextRowSpan } : cell;
      }),
    );
  }

  return nextRows;
}

export function insertTableColumn<T extends TableGridCellBase>(
  rows: readonly (readonly T[])[],
  atColIndex: number,
  createCell: (rowIndex: number, columnIndex: number) => T,
): readonly (readonly T[])[] {
  if (!Number.isInteger(atColIndex) || rows.length === 0) {
    return rows;
  }

  const grid = buildTableGridPlacements(rows);
  const insertAt = Math.max(0, Math.min(atColIndex, grid.columnCount));

  const straddlingByPos = new Map<string, TableCellPlacement<T>>();
  const coveredRows = new Set<number>();

  for (const placement of grid.placements) {
    if (placement.columnIndex < insertAt && placement.columnIndex + placement.colSpan > insertAt) {
      if (placement.colSpan + 1 > MAX_TABLE_COL_SPAN) {
        return rows;
      }
      straddlingByPos.set(cellPosKey(placement.rowIndex, placement.cellIndex), placement);
      for (let dr = 0; dr < placement.rowSpan; dr += 1) {
        coveredRows.add(placement.rowIndex + dr);
      }
    }
  }

  return rows.map((row, rowIndex) => {
    const updatedRow = row.map((cell, cellIndex) => {
      const straddling = straddlingByPos.get(cellPosKey(rowIndex, cellIndex));
      return straddling ? { ...cell, colSpan: straddling.colSpan + 1 } : cell;
    });

    if (coveredRows.has(rowIndex)) {
      return updatedRow;
    }

    const rowPlacements = grid.placements.filter((placement) => placement.rowIndex === rowIndex);
    const insertBefore = rowPlacements.find((placement) => placement.columnIndex >= insertAt);
    const insertIndex = insertBefore ? insertBefore.cellIndex : updatedRow.length;
    const newCell: T = {
      ...createCell(rowIndex, insertAt),
      rowSpan: 1,
      colSpan: 1,
    };

    return [
      ...updatedRow.slice(0, insertIndex),
      newCell,
      ...updatedRow.slice(insertIndex),
    ];
  });
}

export function deleteTableColumn<T extends TableGridCellBase>(
  rows: readonly (readonly T[])[],
  colIndex: number,
): readonly (readonly T[])[] {
  const grid = buildTableGridPlacements(rows);
  if (!Number.isInteger(colIndex) || grid.columnCount <= 1 || colIndex < 0 || colIndex >= grid.columnCount) {
    return rows;
  }

  const removeByPos = new Set<string>();
  const shrinkByPos = new Map<string, number>();

  for (const placement of grid.placements) {
    const coversCol = placement.columnIndex <= colIndex && placement.columnIndex + placement.colSpan > colIndex;
    if (!coversCol) {
      continue;
    }

    const posKey = cellPosKey(placement.rowIndex, placement.cellIndex);
    if (placement.colSpan > 1) {
      shrinkByPos.set(posKey, placement.colSpan - 1);
    } else {
      removeByPos.add(posKey);
    }
  }

  return rows.map((row, rowIndex) =>
    row.flatMap((cell, cellIndex) => {
      const posKey = cellPosKey(rowIndex, cellIndex);
      if (removeByPos.has(posKey)) {
        return [];
      }
      const nextColSpan = shrinkByPos.get(posKey);
      return nextColSpan !== undefined ? [{ ...cell, colSpan: nextColSpan }] : [cell];
    }),
  );
}
