import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ListeningV2TableCell } from '../../../../types/listeningV2.types';
import type { TableGridLayout } from '../../../shared/tableGridOps';

export interface TableBoundaryStageProps {
  readonly tableRef: React.RefObject<HTMLTableElement | null>;
  readonly grid: TableGridLayout<ListeningV2TableCell>;
  readonly disabled: boolean;
  readonly canInsertRowAt: (atRowIndex: number) => boolean;
  readonly canInsertColAt: (atColIndex: number) => boolean;
  readonly onInsertRowAt: (atRowIndex: number) => void;
  readonly onInsertColAt: (atColIndex: number) => void;
  readonly children: React.ReactNode;
}

interface BoundaryMetrics {
  readonly hasLayout: boolean;
  readonly tableLeft: number;
  readonly tableTop: number;
  readonly tableWidth: number;
  readonly tableHeight: number;
  readonly rowYs: readonly number[];
  readonly colXs: readonly number[];
}

interface ActiveBoundary {
  readonly kind: 'row' | 'col';
  readonly index: number;
}

const EMPTY_METRICS: BoundaryMetrics = {
  hasLayout: false,
  tableLeft: 0,
  tableTop: 0,
  tableWidth: 0,
  tableHeight: 0,
  rowYs: [],
  colXs: [],
};

const IN_TABLE_THRESHOLD_PX = 8;
const GUTTER_THRESHOLD_PX = 16;

function formatBoundaryLabel(kind: 'row' | 'col', index: number, count: number): string {
  const unit = kind === 'row' ? 'row' : 'column';
  if (index === 0) return `Insert ${unit} before ${unit} 1`;
  if (index === count) return `Insert ${unit} after ${unit} ${count}`;
  return `Insert ${unit} between ${unit} ${index} and ${unit} ${index + 1}`;
}

function measureTableBoundaries(
  stageEl: HTMLDivElement,
  tableEl: HTMLTableElement,
  rowCount: number,
  columnCount: number,
): BoundaryMetrics {
  const stageRect = stageEl.getBoundingClientRect();
  const tableRect = tableEl.getBoundingClientRect();
  if (tableRect.width <= 0 || tableRect.height <= 0) return EMPTY_METRICS;

  const tableLeft = tableRect.left - stageRect.left;
  const tableTop = tableRect.top - stageRect.top;
  const tableWidth = tableRect.width;
  const tableHeight = tableRect.height;

  const trElements = tableEl.querySelectorAll<HTMLTableRowElement>('tbody > tr');
  const rowYs: number[] = [];
  for (let r = 0; r <= rowCount; r += 1) {
    if (r === 0) rowYs.push(tableTop);
    else if (r === rowCount) rowYs.push(tableTop + tableHeight);
    else {
      const tr = trElements[r];
      rowYs.push(
        tr
          ? tr.getBoundingClientRect().top - stageRect.top
          : tableTop + (r / Math.max(1, rowCount)) * tableHeight,
      );
    }
  }

  const colStartMap = new Map<number, number>();
  const cells = tableEl.querySelectorAll<HTMLTableCellElement>('tbody > tr > th, tbody > tr > td');
  cells.forEach((cell) => {
    const startAttr = cell.getAttribute('data-col-start');
    if (startAttr === null) return;
    const colStart = Number(startAttr);
    if (!Number.isInteger(colStart) || colStartMap.has(colStart)) return;
    colStartMap.set(colStart, cell.getBoundingClientRect().left - stageRect.left);
  });

  const colXs: number[] = [];
  for (let c = 0; c <= columnCount; c += 1) {
    if (c === 0) colXs.push(tableLeft);
    else if (c === columnCount) colXs.push(tableLeft + tableWidth);
    else colXs.push(colStartMap.get(c) ?? tableLeft + (c / Math.max(1, columnCount)) * tableWidth);
  }

  return { hasLayout: true, tableLeft, tableTop, tableWidth, tableHeight, rowYs, colXs };
}

function findNearestBoundary(
  pointerX: number,
  pointerY: number,
  metrics: BoundaryMetrics,
  validRowIndices: readonly number[],
  validColIndices: readonly number[],
): ActiveBoundary | null {
  const { tableLeft, tableTop, tableWidth, tableHeight, rowYs, colXs } = metrics;
  const tableRight = tableLeft + tableWidth;
  const tableBottom = tableTop + tableHeight;

  let bestRow: { readonly index: number; readonly dist: number } | null = null;
  if (pointerX >= 0 && pointerX <= tableRight + 10) {
    const threshold = pointerX < tableLeft ? GUTTER_THRESHOLD_PX : IN_TABLE_THRESHOLD_PX;
    for (const r of validRowIndices) {
      const y = rowYs[r];
      if (y === undefined) continue;
      const dist = Math.abs(pointerY - y);
      if (dist <= threshold && (!bestRow || dist < bestRow.dist)) bestRow = { index: r, dist };
    }
  }

  let bestCol: { readonly index: number; readonly dist: number } | null = null;
  if (pointerY >= 0 && pointerY <= tableBottom + 10) {
    const threshold = pointerY < tableTop ? GUTTER_THRESHOLD_PX : IN_TABLE_THRESHOLD_PX;
    for (const c of validColIndices) {
      const x = colXs[c];
      if (x === undefined) continue;
      const dist = Math.abs(pointerX - x);
      if (dist <= threshold && (!bestCol || dist < bestCol.dist)) bestCol = { index: c, dist };
    }
  }

  if (bestRow && bestCol) {
    return bestRow.dist <= bestCol.dist
      ? { kind: 'row', index: bestRow.index }
      : { kind: 'col', index: bestCol.index };
  }
  if (bestRow) return { kind: 'row', index: bestRow.index };
  if (bestCol) return { kind: 'col', index: bestCol.index };
  return null;
}

interface BoundaryHandleProps {
  readonly kind: 'row' | 'col';
  readonly index: number;
  readonly count: number;
  readonly active: boolean;
  readonly metrics: BoundaryMetrics;
  readonly onHover: (boundary: ActiveBoundary) => void;
  readonly onFocus: (boundary: ActiveBoundary) => void;
  readonly onBlur: (boundary: ActiveBoundary) => void;
  readonly onInsert: (index: number) => void;
}

const BoundaryHandle: React.FC<BoundaryHandleProps> = ({
  kind,
  index,
  count,
  active,
  metrics,
  onHover,
  onFocus,
  onBlur,
  onInsert,
}) => {
  const label = formatBoundaryLabel(kind, index, count);
  const edge = index === 0 ? 'start' : index === count ? 'end' : 'mid';
  const coord = kind === 'row' ? metrics.rowYs[index] : metrics.colXs[index];
  const style =
    metrics.hasLayout && coord !== undefined
      ? kind === 'row'
        ? { top: `${coord - metrics.tableTop}px` }
        : { left: `${coord}px`, top: `${Math.max(0, metrics.tableTop - 4)}px` }
      : undefined;

  return (
    <button
      type="button"
      className={`lisv2-studio-table-boundary-btn is-${kind}`}
      data-boundary-kind={kind}
      data-boundary-index={index}
      data-edge={edge}
      data-active={String(active)}
      aria-label={label}
      title={label}
      style={style}
      onMouseEnter={() => onHover({ kind, index })}
      onFocus={() => onFocus({ kind, index })}
      onBlur={() => onBlur({ kind, index })}
      onClick={() => onInsert(index)}
    >
      <span aria-hidden="true">+</span>
    </button>
  );
};

function useTableBoundaryMetrics(
  stageRef: React.RefObject<HTMLDivElement | null>,
  tableRef: React.RefObject<HTMLTableElement | null>,
  grid: TableGridLayout<ListeningV2TableCell>,
): BoundaryMetrics {
  const [metrics, setMetrics] = useState<BoundaryMetrics>(EMPTY_METRICS);

  useLayoutEffect(() => {
    const stageEl = stageRef.current;
    const tableEl = tableRef.current;
    if (!stageEl || !tableEl) return;

    const update = () => {
      setMetrics(measureTableBoundaries(stageEl, tableEl, grid.rowCount, grid.columnCount));
    };
    update();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(tableEl);
    observer.observe(stageEl);
    return () => observer.disconnect();
  }, [grid, stageRef, tableRef]);

  return metrics;
}

function collectValidIndices(count: number, disabled: boolean, check: (index: number) => boolean): number[] {
  if (disabled) return [];
  const list: number[] = [];
  for (let i = 0; i <= count; i += 1) {
    if (check(i)) list.push(i);
  }
  return list;
}

export const TableBoundaryStage: React.FC<TableBoundaryStageProps> = ({
  tableRef,
  grid,
  disabled,
  canInsertRowAt,
  canInsertColAt,
  onInsertRowAt,
  onInsertColAt,
  children,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const metrics = useTableBoundaryMetrics(stageRef, tableRef, grid);
  const [hoveredBoundary, setHoveredBoundary] = useState<ActiveBoundary | null>(null);
  const [focusedBoundary, setFocusedBoundary] = useState<ActiveBoundary | null>(null);

  const validRowIndices = useMemo(
    () => collectValidIndices(grid.rowCount, disabled, canInsertRowAt),
    [canInsertRowAt, disabled, grid.rowCount],
  );
  const validColIndices = useMemo(
    () => collectValidIndices(grid.columnCount, disabled, canInsertColAt),
    [canInsertColAt, disabled, grid.columnCount],
  );

  const activeBoundary = disabled ? null : (focusedBoundary ?? hoveredBoundary);

  const handleStageMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (disabled || !metrics.hasLayout || !stageRef.current) return;
      if ((e.target as HTMLElement | null)?.closest('.lisv2-studio-table-boundary-btn')) return;

      const stageRect = stageRef.current.getBoundingClientRect();
      const next = findNearestBoundary(
        e.clientX - stageRect.left,
        e.clientY - stageRect.top,
        metrics,
        validRowIndices,
        validColIndices,
      );
      setHoveredBoundary((prev) =>
        prev?.kind === next?.kind && prev?.index === next?.index ? prev : next,
      );
    },
    [disabled, metrics, validColIndices, validRowIndices],
  );

  const handleBlur = useCallback((boundary: ActiveBoundary) => {
    setFocusedBoundary((prev) =>
      prev?.kind === boundary.kind && prev.index === boundary.index ? null : prev,
    );
  }, []);

  const handleInsert = useCallback(
    (kind: 'row' | 'col', index: number) => {
      setHoveredBoundary(null);
      setFocusedBoundary(null);
      if (kind === 'row') onInsertRowAt(index);
      else onInsertColAt(index);
    },
    [onInsertColAt, onInsertRowAt],
  );

  const activeRowY = activeBoundary?.kind === 'row' && metrics.hasLayout ? metrics.rowYs[activeBoundary.index] : undefined;
  const activeColX = activeBoundary?.kind === 'col' && metrics.hasLayout ? metrics.colXs[activeBoundary.index] : undefined;

  return (
    <div
      ref={stageRef}
      className="lisv2-studio-table-stage"
      data-boundaries-enabled={String(!disabled)}
      onMouseMove={handleStageMouseMove}
      onMouseLeave={() => setHoveredBoundary(null)}
    >
      {!disabled && activeRowY !== undefined && (
        <div
          className="lisv2-studio-table-boundary-line is-row"
          aria-hidden="true"
          style={{ top: `${activeRowY}px`, left: `${metrics.tableLeft}px`, width: `${metrics.tableWidth}px` }}
        />
      )}
      {!disabled && activeColX !== undefined && (
        <div
          className="lisv2-studio-table-boundary-line is-col"
          aria-hidden="true"
          style={{ left: `${activeColX}px`, top: `${metrics.tableTop}px`, height: `${metrics.tableHeight}px` }}
        />
      )}
      {!disabled &&
        validColIndices.map((colIndex) => (
          <BoundaryHandle
            key={`col-insert-${colIndex}`}
            kind="col"
            index={colIndex}
            count={grid.columnCount}
            active={activeBoundary?.kind === 'col' && activeBoundary.index === colIndex}
            metrics={metrics}
            onHover={setHoveredBoundary}
            onFocus={setFocusedBoundary}
            onBlur={handleBlur}
            onInsert={(idx) => handleInsert('col', idx)}
          />
        ))}
      {!disabled && validRowIndices.length > 0 && (
        <div className="lisv2-studio-table-row-rail">
          {validRowIndices.map((rowIndex) => (
            <BoundaryHandle
              key={`row-insert-${rowIndex}`}
              kind="row"
              index={rowIndex}
              count={grid.rowCount}
              active={activeBoundary?.kind === 'row' && activeBoundary.index === rowIndex}
              metrics={metrics}
              onHover={setHoveredBoundary}
              onFocus={setFocusedBoundary}
              onBlur={handleBlur}
              onInsert={(idx) => handleInsert('row', idx)}
            />
          ))}
        </div>
      )}
      {children}
    </div>
  );
};
