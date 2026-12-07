export const MAX_TABLE_COL_SPAN = 1000;
export const MAX_TABLE_GRID_OCCUPANCY_CELLS = 4000;

export interface TableGridCellBase {
  readonly cellId: string;
  readonly rowSpan?: number;
  readonly colSpan?: number;
}

export interface TableCellPlacement<T extends TableGridCellBase> {
  readonly cell: T;
  readonly rowIndex: number;
  readonly cellIndex: number;
  readonly columnIndex: number;
  readonly rowSpan: number;
  readonly colSpan: number;
}

export interface TableGridLayout<T extends TableGridCellBase> {
  readonly rowCount: number;
  readonly columnCount: number;
  readonly placements: readonly TableCellPlacement<T>[];
  readonly placementByCellId: ReadonlyMap<string, TableCellPlacement<T>>;
  readonly occupancy: ReadonlyMap<string, TableCellPlacement<T>>;
}

const cellCoordKey = (rowIndex: number, columnIndex: number): string => `${rowIndex}:${columnIndex}`;

export function normalizeTableSpan(span: number | undefined): number {
  if (typeof span !== 'number' || !Number.isFinite(span) || span < 1) {
    return 1;
  }
  return Math.floor(span);
}

export function buildTableGridPlacements<T extends TableGridCellBase>(
  rows: readonly (readonly T[])[],
): TableGridLayout<T> {
  const placements: TableCellPlacement<T>[] = [];
  const placementByCellId = new Map<string, TableCellPlacement<T>>();
  const occupancy = new Map<string, TableCellPlacement<T>>();
  let columnCount = 0;

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex]!;
    let columnIndex = 0;

    for (let cellIndex = 0; cellIndex < row.length; cellIndex += 1) {
      const cell = row[cellIndex]!;
      while (occupancy.has(cellCoordKey(rowIndex, columnIndex))) {
        columnIndex += 1;
      }

      const rowSpan = normalizeTableSpan(cell.rowSpan);
      const colSpan = Math.min(normalizeTableSpan(cell.colSpan), MAX_TABLE_COL_SPAN);
      const placement: TableCellPlacement<T> = {
        cell,
        rowIndex,
        cellIndex,
        columnIndex,
        rowSpan,
        colSpan,
      };

      placements.push(placement);
      placementByCellId.set(cell.cellId, placement);

      const boundedRowSpan = Math.min(rowSpan, rows.length - rowIndex);
      if (occupancy.size < MAX_TABLE_GRID_OCCUPANCY_CELLS) {
        let budgetExhausted = false;
        for (let dr = 0; dr < boundedRowSpan && !budgetExhausted; dr += 1) {
          for (let dc = 0; dc < colSpan; dc += 1) {
            const key = cellCoordKey(rowIndex + dr, columnIndex + dc);
            if (!occupancy.has(key)) {
              if (occupancy.size >= MAX_TABLE_GRID_OCCUPANCY_CELLS) {
                budgetExhausted = true;
                break;
              }
              occupancy.set(key, placement);
            }
          }
        }
      }

      columnIndex += colSpan;
      if (columnIndex > columnCount) {
        columnCount = columnIndex;
      }
    }

    while (occupancy.has(cellCoordKey(rowIndex, columnIndex))) {
      columnIndex += 1;
    }
    if (columnIndex > columnCount) {
      columnCount = columnIndex;
    }
  }

  return {
    rowCount: rows.length,
    columnCount,
    placements,
    placementByCellId,
    occupancy,
  };
}

export function getPlacementAt<T extends TableGridCellBase>(
  grid: TableGridLayout<T>,
  rowIndex: number,
  columnIndex: number,
): TableCellPlacement<T> | undefined {
  return grid.occupancy.get(cellCoordKey(rowIndex, columnIndex));
}

export function getTableColumnCount<T extends TableGridCellBase>(
  rows: readonly (readonly T[])[],
): number {
  return buildTableGridPlacements(rows).columnCount;
}

export function hasSpanCrossingRow<T extends TableGridCellBase>(
  grid: TableGridLayout<T>,
  rowIndex: number,
): boolean {
  return grid.placements.some(
    (placement) => placement.rowIndex < rowIndex && placement.rowIndex + placement.rowSpan - 1 >= rowIndex,
  );
}

export function hasSpanCrossingColumn<T extends TableGridCellBase>(
  grid: TableGridLayout<T>,
  columnIndex: number,
): boolean {
  return grid.placements.some(
    (placement) =>
      placement.columnIndex < columnIndex && placement.columnIndex + placement.colSpan - 1 >= columnIndex,
  );
}
