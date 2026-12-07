import { describe, expect, it } from 'vitest';
import { validateListeningV2TableGeometry } from '../../services/listening-v2/listeningV2TableValidation';
import type {
  ListeningV2TableCell,
  ListeningV2TableCompletionGroup,
} from '../../types/listeningV2.types';
import {
  buildTableGridPlacements,
  deleteTableColumn,
  deleteTableRow,
  getPlacementAt,
  getTableColumnCount,
  hasSpanCrossingColumn,
  hasSpanCrossingRow,
  insertTableColumn,
  insertTableRow,
  mergeTableSelection,
  normalizeTableSpan,
  parsePastedTableGrid,
  parseTabularText,
  resolveSelectionRect,
  splitTableCell,
  type TableGridCellBase,
} from './tableGridOps';

const makeListeningCell = (
  cellId: string,
  template = '',
  options: { readonly role?: 'header' | 'body'; readonly rowSpan?: number; readonly colSpan?: number } = {},
): ListeningV2TableCell => ({
  cellId,
  role: options.role ?? 'body',
  rowSpan: options.rowSpan ?? 1,
  colSpan: options.colSpan ?? 1,
  template,
});

const assertValidListeningGeometry = (rows: readonly (readonly ListeningV2TableCell[])[]) => {
  const group: ListeningV2TableCompletionGroup = {
    taskGroupId: 'group-table-test',
    partId: 'part-1',
    taskType: 'table-completion',
    instructions: 'Complete the table.',
    interactionIds: [],
    tableTitle: 'Geometry Test Table',
    rows,
  };
  const issues = validateListeningV2TableGeometry(group, {
    partNumber: 1,
    taskGroupId: group.taskGroupId,
  });
  expect(issues).toEqual([]);
};

describe('tableGridOps', () => {
  describe('normalizeTableSpan & buildTableGridPlacements', () => {
    it('normalizes invalid, fractional, and missing spans to integer >= 1', () => {
      expect(normalizeTableSpan(undefined)).toBe(1);
      expect(normalizeTableSpan(0)).toBe(1);
      expect(normalizeTableSpan(-3)).toBe(1);
      expect(normalizeTableSpan(Number.NaN)).toBe(1);
      expect(normalizeTableSpan(Number.POSITIVE_INFINITY)).toBe(1);
      expect(normalizeTableSpan(2.9)).toBe(2);
      expect(normalizeTableSpan(3)).toBe(3);
    });

    it('computes placements and 2D occupancy accurately on complex rowSpan + colSpan grids', () => {
      // 3x4 grid:
      // r0: [A(2x2), B(1x1), C(3x1)]
      // r1: [D(1x1)] -> lands at col 2 (cols 0-1 occupied by A, col 3 occupied by C)
      // r2: [E(1x3)] -> covers cols 0-2 (col 3 occupied by C)
      const rows: readonly (readonly ListeningV2TableCell[])[] = [
        [
          makeListeningCell('A', 'A', { rowSpan: 2, colSpan: 2 }),
          makeListeningCell('B', 'B'),
          makeListeningCell('C', 'C', { rowSpan: 3, colSpan: 1 }),
        ],
        [makeListeningCell('D', 'D')],
        [makeListeningCell('E', 'E', { rowSpan: 1, colSpan: 3 })],
      ];

      assertValidListeningGeometry(rows);

      const grid = buildTableGridPlacements(rows);
      expect(grid.rowCount).toBe(3);
      expect(grid.columnCount).toBe(4);
      expect(getTableColumnCount(rows)).toBe(4);

      expect(grid.placementByCellId.get('A')).toMatchObject({ rowIndex: 0, columnIndex: 0, rowSpan: 2, colSpan: 2 });
      expect(grid.placementByCellId.get('B')).toMatchObject({ rowIndex: 0, columnIndex: 2, rowSpan: 1, colSpan: 1 });
      expect(grid.placementByCellId.get('C')).toMatchObject({ rowIndex: 0, columnIndex: 3, rowSpan: 3, colSpan: 1 });
      expect(grid.placementByCellId.get('D')).toMatchObject({ rowIndex: 1, columnIndex: 2, rowSpan: 1, colSpan: 1 });
      expect(grid.placementByCellId.get('E')).toMatchObject({ rowIndex: 2, columnIndex: 0, rowSpan: 1, colSpan: 3 });

      expect(getPlacementAt(grid, 1, 0)?.cell.cellId).toBe('A');
      expect(getPlacementAt(grid, 1, 1)?.cell.cellId).toBe('A');
      expect(getPlacementAt(grid, 1, 2)?.cell.cellId).toBe('D');
      expect(getPlacementAt(grid, 1, 3)?.cell.cellId).toBe('C');
      expect(getPlacementAt(grid, 2, 2)?.cell.cellId).toBe('E');
      expect(getPlacementAt(grid, 2, 3)?.cell.cellId).toBe('C');
      expect(getPlacementAt(grid, 3, 0)).toBeUndefined();

      expect(hasSpanCrossingRow(grid, 1)).toBe(true);
      expect(hasSpanCrossingRow(grid, 2)).toBe(true);
      expect(hasSpanCrossingColumn(grid, 1)).toBe(true);
      expect(hasSpanCrossingColumn(grid, 3)).toBe(false);
    });
  });

  describe('resolveSelectionRect', () => {
    const baseGridRows: readonly (readonly ListeningV2TableCell[])[] = [
      [makeListeningCell('r0c0'), makeListeningCell('r0c1'), makeListeningCell('r0c2')],
      [makeListeningCell('r1c0'), makeListeningCell('r1c1'), makeListeningCell('r1c2')],
      [makeListeningCell('r2c0'), makeListeningCell('r2c1'), makeListeningCell('r2c2')],
    ];

    it('accepts a complete rectangular selection of 2+ cells', () => {
      const grid = buildTableGridPlacements(baseGridRows);
      const selection = resolveSelectionRect(grid, new Set(['r0c0', 'r0c1', 'r1c0', 'r1c1']));

      expect(selection.isCompleteRectangle).toBe(true);
      expect(selection.canMergeSelection).toBe(true);
      expect(selection.rect).toEqual({
        startRow: 0,
        endRow: 1,
        startCol: 0,
        endCol: 1,
        rowSpan: 2,
        colSpan: 2,
      });
      expect(selection.coveredPlacements.map((p) => p.cell.cellId)).toEqual(['r0c0', 'r0c1', 'r1c0', 'r1c1']);
    });

    it('rejects empty selection and single-cell selection for merge', () => {
      const grid = buildTableGridPlacements(baseGridRows);

      const empty = resolveSelectionRect(grid, new Set());
      expect(empty.isCompleteRectangle).toBe(false);
      expect(empty.canMergeSelection).toBe(false);
      expect(empty.rect).toBeNull();

      const single = resolveSelectionRect(grid, new Set(['r1c1']));
      expect(single.isCompleteRectangle).toBe(true);
      expect(single.canMergeSelection).toBe(false);
    });

    it('rejects non-rectangular L-shaped and disjoint selections', () => {
      const grid = buildTableGridPlacements(baseGridRows);

      const lShape = resolveSelectionRect(grid, new Set(['r0c0', 'r0c1', 'r1c0']));
      expect(lShape.isCompleteRectangle).toBe(false);
      expect(lShape.canMergeSelection).toBe(false);

      const disjoint = resolveSelectionRect(grid, new Set(['r0c0', 'r0c2']));
      expect(disjoint.isCompleteRectangle).toBe(false);
      expect(disjoint.canMergeSelection).toBe(false);
    });

    it('rejects selections where a spanning cell sits partially inside the bounding rectangle', () => {
      // r0: [A(1x1), B(1x2)]
      // r1: [C(1x1), D(1x1), E(1x1)]
      // Selecting A + C + D gives bounding rect (0..1, 0..1) which intersects unselected B (0, 1..2)!
      const rows: readonly (readonly ListeningV2TableCell[])[] = [
        [makeListeningCell('A'), makeListeningCell('B', '', { colSpan: 2 })],
        [makeListeningCell('C'), makeListeningCell('D'), makeListeningCell('E')],
      ];
      const grid = buildTableGridPlacements(rows);
      const selection = resolveSelectionRect(grid, new Set(['A', 'C', 'D']));

      expect(selection.isCompleteRectangle).toBe(false);
      expect(selection.canMergeSelection).toBe(false);
    });

    it('rejects out-of-bounds rowSpan cells and merges exceeding MAX_TABLE_COL_SPAN', () => {
      const outOfBoundsRows: readonly (readonly ListeningV2TableCell[])[] = [
        [
          makeListeningCell('A', 'A', { rowSpan: 2 }),
          makeListeningCell('B', 'B', { rowSpan: 2 }),
        ],
      ];
      const oobGrid = buildTableGridPlacements(outOfBoundsRows);
      const oobSelection = resolveSelectionRect(oobGrid, new Set(['A', 'B']));
      expect(oobSelection.isCompleteRectangle).toBe(false);
      expect(oobSelection.canMergeSelection).toBe(false);

      const wideRows: readonly (readonly ListeningV2TableCell[])[] = [
        [
          makeListeningCell('W1', 'W1', { colSpan: 1000 }),
          makeListeningCell('W2', 'W2', { colSpan: 1 }),
        ],
      ];
      const wideGrid = buildTableGridPlacements(wideRows);
      const wideSelection = resolveSelectionRect(wideGrid, new Set(['W1', 'W2']));
      expect(wideSelection.canMergeSelection).toBe(false);
      expect(mergeTableSelection(wideRows, new Set(['W1', 'W2']), (a) => a)).toBeNull();
    });
  });

  describe('mergeTableSelection & splitTableCell', () => {
    it('supports ListeningV2TableCell merge -> split roundtrip with zero geometry blockers', () => {
      const rows: readonly (readonly ListeningV2TableCell[])[] = [
        [
          makeListeningCell('h0', 'Topic', { role: 'header' }),
          makeListeningCell('h1', 'Morning', { role: 'header' }),
          makeListeningCell('h2', 'Afternoon', { role: 'header' }),
        ],
        [
          makeListeningCell('r1c0', 'Session'),
          makeListeningCell('r1c1', 'Talk A'),
          makeListeningCell('r1c2', 'Talk B'),
        ],
        [
          makeListeningCell('r2c0', 'Room'),
          makeListeningCell('r2c1', 'Hall 1'),
          makeListeningCell('r2c2', 'Hall 2'),
        ],
      ];

      const merged = mergeTableSelection(
        rows,
        new Set(['r1c1', 'r1c2', 'r2c1', 'r2c2']),
        (anchor, absorbed) => ({
          ...anchor,
          template: [anchor.template, ...absorbed.map((c) => c.template)].filter(Boolean).join(' '),
        }),
      );

      expect(merged).not.toBeNull();
      assertValidListeningGeometry(merged!);
      expect(merged![1]).toHaveLength(2);
      expect(merged![1]![1]).toMatchObject({
        cellId: 'r1c1',
        rowSpan: 2,
        colSpan: 2,
        template: 'Talk A Talk B Hall 1 Hall 2',
      });
      expect(merged![2]).toHaveLength(1);

      const split = splitTableCell(merged!, 'r1c1', (mergedCell, coords) =>
        coords.map((coord) => ({
          cellId: coord.index === 0 ? mergedCell.cellId : `${mergedCell.cellId}-s${coord.rowOffset}-${coord.colOffset}`,
          role: mergedCell.role,
          rowSpan: 1,
          colSpan: 1,
          template: coord.index === 0 ? mergedCell.template : '',
        })),
      );

      expect(split).not.toBeNull();
      assertValidListeningGeometry(split!);
      expect(split![1]).toHaveLength(3);
      expect(split![2]).toHaveLength(3);
      expect(split![1]![1]?.template).toBe('Talk A Talk B Hall 1 Hall 2');
      expect(split![1]![2]?.template).toBe('');
      expect(split![2]![1]?.template).toBe('');
      expect(split![2]![2]?.template).toBe('');
    });

    it('supports Reading-style splitSourceCells preservation across merge -> split', () => {
      interface ReadingLikeCell extends TableGridCellBase {
        readonly text: string;
        readonly role: 'header' | 'body';
        readonly splitSourceCells?: readonly { readonly text: string; readonly role: 'header' | 'body' }[];
      }

      const rows: readonly (readonly ReadingLikeCell[])[] = [
        [
          { cellId: 'c1', text: 'Feature', role: 'header', rowSpan: 1, colSpan: 1 },
          { cellId: 'c2', text: 'Detail', role: 'header', rowSpan: 1, colSpan: 1 },
        ],
        [
          { cellId: 'c3', text: 'Plant', role: 'body', rowSpan: 1, colSpan: 1 },
          { cellId: 'c4', text: '_____', role: 'body', rowSpan: 1, colSpan: 1 },
        ],
      ];

      const merged = mergeTableSelection(rows, new Set(['c1', 'c2']), (anchor, absorbed) => ({
        ...anchor,
        text: [anchor.text, ...absorbed.map((c) => c.text)].join(' '),
        splitSourceCells: [anchor, ...absorbed].map(({ text, role }) => ({ text, role })),
      }));

      expect(merged).not.toBeNull();
      expect(merged![0]![0]).toMatchObject({
        cellId: 'c1',
        colSpan: 2,
        text: 'Feature Detail',
      });

      const split = splitTableCell(merged!, 'c1', (mergedCell, coords) =>
        coords.map((coord) => {
          const snapshot = mergedCell.splitSourceCells?.[coord.index];
          return {
            cellId: `${mergedCell.cellId}-split-${coord.index}`,
            text: snapshot?.text ?? '',
            role: snapshot?.role ?? mergedCell.role,
            rowSpan: 1,
            colSpan: 1,
          };
        }),
      );

      expect(split).not.toBeNull();
      expect(split![0]?.map((c) => c.text)).toEqual(['Feature', 'Detail']);
      expect(split![0]?.map((c) => c.role)).toEqual(['header', 'header']);
    });
  });

  describe('span-safe row & column operations (verified against validateListeningV2TableGeometry)', () => {
    it('insertTableRow extends straddling rowSpan cells and stays rectangular', () => {
      // 2x3 grid with A(rowSpan:2, colSpan:1) at col 0
      const rows: readonly (readonly ListeningV2TableCell[])[] = [
        [
          makeListeningCell('A', 'A', { rowSpan: 2, colSpan: 1 }),
          makeListeningCell('B', 'B'),
          makeListeningCell('C', 'C'),
        ],
        [makeListeningCell('D', 'D'), makeListeningCell('E', 'E')],
      ];
      assertValidListeningGeometry(rows);

      // Insert row at index 1 (middle of A's vertical span)
      const inserted = insertTableRow(rows, 1, (r, c) => makeListeningCell(`new-${r}-${c}`, `new-${c}`));
      assertValidListeningGeometry(inserted);

      expect(inserted).toHaveLength(3);
      expect(inserted[0]![0]).toMatchObject({ cellId: 'A', rowSpan: 3, colSpan: 1 });
      expect(inserted[1]!.map((c) => c.cellId)).toEqual(['new-1-1', 'new-1-2']);
      expect(inserted[2]!.map((c) => c.cellId)).toEqual(['D', 'E']);

      // Insert row at top (index 0) and bottom (index 3)
      const withTop = insertTableRow(inserted, 0, (r, c) => makeListeningCell(`top-${r}-${c}`));
      assertValidListeningGeometry(withTop);
      expect(withTop[0]).toHaveLength(3);

      const withBottom = insertTableRow(withTop, withTop.length, (r, c) => makeListeningCell(`bot-${r}-${c}`));
      assertValidListeningGeometry(withBottom);
      expect(withBottom.at(-1)).toHaveLength(3);
    });

    it('deleteTableRow promotes rowSpan > 1 cells starting on the deleted row and shrinks straddling cells', () => {
      // 3x3 grid:
      // r0: [A(rowSpan:2, colSpan:1), B(1x1), C(rowSpan:3, colSpan:1)]
      // r1: [D(1x1)] (col 1)
      // r2: [E(1x1), F(1x1)] (cols 0, 1)
      const rows: readonly (readonly ListeningV2TableCell[])[] = [
        [
          makeListeningCell('A', 'A', { rowSpan: 2, colSpan: 1 }),
          makeListeningCell('B', 'B'),
          makeListeningCell('C', 'C', { rowSpan: 3, colSpan: 1 }),
        ],
        [makeListeningCell('D', 'D')],
        [makeListeningCell('E', 'E'), makeListeningCell('F', 'F')],
      ];
      assertValidListeningGeometry(rows);

      // Delete top row (row 0): A promoted to row 0 (rowSpan: 1) at col 0; C promoted to row 0 (rowSpan: 2) at col 2!
      const afterDeleteTop = deleteTableRow(rows, 0);
      assertValidListeningGeometry(afterDeleteTop);
      expect(afterDeleteTop).toHaveLength(2);
      expect(afterDeleteTop[0]!.map((c) => ({ id: c.cellId, rs: c.rowSpan }))).toEqual([
        { id: 'A', rs: 1 },
        { id: 'D', rs: 1 },
        { id: 'C', rs: 2 },
      ]);
      expect(afterDeleteTop[1]!.map((c) => c.cellId)).toEqual(['E', 'F']);

      // Delete middle row (row 1) of original grid: A shrinks to rowSpan 1, C shrinks to rowSpan 2
      const afterDeleteMid = deleteTableRow(rows, 1);
      assertValidListeningGeometry(afterDeleteMid);
      expect(afterDeleteMid).toHaveLength(2);
      expect(afterDeleteMid[0]!.map((c) => ({ id: c.cellId, rs: c.rowSpan }))).toEqual([
        { id: 'A', rs: 1 },
        { id: 'B', rs: 1 },
        { id: 'C', rs: 2 },
      ]);

      // Refuses to delete last remaining row
      const singleRow = [[makeListeningCell('only')]];
      expect(deleteTableRow(singleRow, 0)).toBe(singleRow);
    });

    it('insertTableColumn extends straddling colSpan cells and stays rectangular', () => {
      // 2x3 grid:
      // r0: [A(1x2), B(1x1)]
      // r1: [C(1x1), D(1x2)]
      const rows: readonly (readonly ListeningV2TableCell[])[] = [
        [makeListeningCell('A', 'A', { colSpan: 2 }), makeListeningCell('B', 'B')],
        [makeListeningCell('C', 'C'), makeListeningCell('D', 'D', { colSpan: 2 })],
      ];
      assertValidListeningGeometry(rows);

      // Insert at col 1: A straddles col 1 (colSpan -> 3), r1 gets a new cell before D
      const insertedMid = insertTableColumn(rows, 1, (r, c) => makeListeningCell(`ins-${r}-${c}`));
      assertValidListeningGeometry(insertedMid);
      expect(getTableColumnCount(insertedMid)).toBe(4);
      expect(insertedMid[0]![0]).toMatchObject({ cellId: 'A', colSpan: 3 });
      expect(insertedMid[1]!.map((c) => c.cellId)).toEqual(['C', 'ins-1-1', 'D']);

      // Insert at col 0 (left edge) and col 4 (right edge)
      const insertedLeft = insertTableColumn(insertedMid, 0, (r, c) => makeListeningCell(`left-${r}-${c}`));
      assertValidListeningGeometry(insertedLeft);
      expect(getTableColumnCount(insertedLeft)).toBe(5);

      const insertedRight = insertTableColumn(insertedLeft, 5, (r, c) => makeListeningCell(`right-${r}-${c}`));
      assertValidListeningGeometry(insertedRight);
      expect(getTableColumnCount(insertedRight)).toBe(6);
    });

    it('deleteTableColumn shrinks straddling colSpan cells and removes 1-col cells cleanly', () => {
      // 2x3 grid:
      // r0: [A(1x2), B(2x1)]
      // r1: [C(1x1), D(1x1)]
      const rows: readonly (readonly ListeningV2TableCell[])[] = [
        [
          makeListeningCell('A', 'A', { colSpan: 2 }),
          makeListeningCell('B', 'B', { rowSpan: 2, colSpan: 1 }),
        ],
        [makeListeningCell('C', 'C'), makeListeningCell('D', 'D')],
      ];
      assertValidListeningGeometry(rows);

      // Delete col 0: A shrinks to colSpan 1, C removed
      const afterDel0 = deleteTableColumn(rows, 0);
      assertValidListeningGeometry(afterDel0);
      expect(getTableColumnCount(afterDel0)).toBe(2);
      expect(afterDel0[0]!.map((c) => ({ id: c.cellId, cs: c.colSpan }))).toEqual([
        { id: 'A', cs: 1 },
        { id: 'B', cs: 1 },
      ]);
      expect(afterDel0[1]!.map((c) => c.cellId)).toEqual(['D']);

      // Delete col 2 (contains rowSpan:2, colSpan:1 cell B): B removed cleanly
      const afterDel2 = deleteTableColumn(rows, 2);
      assertValidListeningGeometry(afterDel2);
      expect(getTableColumnCount(afterDel2)).toBe(2);
      expect(afterDel2[0]!.map((c) => c.cellId)).toEqual(['A']);
      expect(afterDel2[1]!.map((c) => c.cellId)).toEqual(['C', 'D']);

      // Refuses to delete last remaining column
      const singleCol = [[makeListeningCell('only')]];
      expect(deleteTableColumn(singleCol, 0)).toBe(singleCol);

      // Handles duplicate cellIds safely by position without removing both
      const dupRows: readonly (readonly ListeningV2TableCell[])[] = [
        [makeListeningCell('A', 'first'), makeListeningCell('A', 'second'), makeListeningCell('B', 'third')],
      ];
      const afterDupDel = deleteTableColumn(dupRows, 0);
      assertValidListeningGeometry(afterDupDel);
      expect(afterDupDel[0]!.map((c) => c.template)).toEqual(['second', 'third']);

      // Refuses to expand a colSpan past MAX_TABLE_COL_SPAN (1000)
      const maxSpanRows: readonly (readonly ListeningV2TableCell[])[] = [
        [makeListeningCell('max', 'max', { colSpan: 1000 })],
      ];
      const unchanged = insertTableColumn(maxSpanRows, 1, (r, c) => makeListeningCell(`n-${r}-${c}`));
      expect(unchanged).toBe(maxSpanRows);
    });
  });

  describe('parsePastedTableGrid / parseTabularText', () => {
    it('parses TSV with quoted cells, escaped quotes, and ragged rows normalized to rectangular width', () => {
      const tsv = 'Category\t"Notes ""quoted"""\tValue\r\n"Alpha\tBeta"\tPlain\r\nSingle';
      const parsed = parsePastedTableGrid(tsv);

      expect(parsed.sourceFormat).toBe('tsv');
      expect(parsed.hasHeaderRow).toBe(false);
      expect(parsed.rows).toEqual([
        ['Category', 'Notes "quoted"', 'Value'],
        ['Alpha\tBeta', 'Plain', ''],
        ['Single', '', ''],
      ]);
    });

    it('parses Markdown pipe tables with header divider row and strips the divider', () => {
      const md = [
        '| Feature | Detail | Notes |',
        '| --- | :---: | ---: |',
        '| Plant | _____ | Native \\| Rare |',
        '| Use | Medicine |',
      ].join('\n');

      const parsed = parseTabularText(md);
      expect(parsed.sourceFormat).toBe('markdown');
      expect(parsed.hasHeaderRow).toBe(true);
      expect(parsed.rows).toEqual([
        ['Feature', 'Detail', 'Notes'],
        ['Plant', '_____', 'Native | Rare'],
        ['Use', 'Medicine', ''],
      ]);
    });

    it('parses Markdown pipe tables without header divider row', () => {
      const md = '| Item 1 | Value 1 |\n| Item 2 | Value 2 |';
      const parsed = parsePastedTableGrid(md);

      expect(parsed.sourceFormat).toBe('markdown');
      expect(parsed.hasHeaderRow).toBe(false);
      expect(parsed.rows).toEqual([
        ['Item 1', 'Value 1'],
        ['Item 2', 'Value 2'],
      ]);
    });

    it('handles empty paste, 1-column paste, and multi-space aligned lines', () => {
      expect(parsePastedTableGrid('   \n\t  ')).toEqual({
        rows: [],
        hasHeaderRow: false,
        sourceFormat: 'lines',
      });
      expect(parsePastedTableGrid('')).toEqual({
        rows: [],
        hasHeaderRow: false,
        sourceFormat: 'lines',
      });

      const oneCol = parsePastedTableGrid('First\nSecond\nThird');
      expect(oneCol.sourceFormat).toBe('lines');
      expect(oneCol.hasHeaderRow).toBe(false);
      expect(oneCol.rows).toEqual([['First'], ['Second'], ['Third']]);

      const aligned = parsePastedTableGrid('Col A   Col B\nVal 1   Val 2');
      expect(aligned.sourceFormat).toBe('lines');
      expect(aligned.rows).toEqual([
        ['Col A', 'Col B'],
        ['Val 1', 'Val 2'],
      ]);
    });

    it('preserves TSV row boundaries for quoted multiline 1-col, unmatched quotes, and tab-delimited empty rows', () => {
      const multilineSingleCol = parsePastedTableGrid('"line 1\nline 2"\n"row 2"');
      expect(multilineSingleCol.sourceFormat).toBe('lines');
      expect(multilineSingleCol.rows).toEqual([['line 1\nline 2'], ['row 2']]);

      const unmatchedQuote = parsePastedTableGrid('A\t"unclosed\nB\tC');
      expect(unmatchedQuote.sourceFormat).toBe('tsv');
      expect(unmatchedQuote.rows).toEqual([
        ['A', '"unclosed'],
        ['B', 'C'],
      ]);

      const tabEmptyRow = parsePastedTableGrid('A\tB\n\t\nC\tD');
      expect(tabEmptyRow.sourceFormat).toBe('tsv');
      expect(tabEmptyRow.rows).toEqual([
        ['A', 'B'],
        ['', ''],
        ['C', 'D'],
      ]);
    });

    it('requires matching column count for Markdown header dividers and tolerates pipe-less body rows', () => {
      const mismatchedDivider = parsePastedTableGrid('| A | B |\n| --- |\n| 1 | 2 |');
      expect(mismatchedDivider.sourceFormat).toBe('markdown');
      expect(mismatchedDivider.hasHeaderRow).toBe(false);
      expect(mismatchedDivider.rows).toHaveLength(3);

      const trailingPlainBody = parsePastedTableGrid('| A | B |\n| --- | --- |\nNote only');
      expect(trailingPlainBody.sourceFormat).toBe('markdown');
      expect(trailingPlainBody.hasHeaderRow).toBe(true);
      expect(trailingPlainBody.rows).toEqual([
        ['A', 'B'],
        ['Note only', ''],
      ]);
    });

    it('handles leading quotes in whitespace-aligned/Markdown pastes, multiline quotes mid-input, empty quoted rows, and preserves valid TSV rows before an unmatched quote', () => {
      // Leading quote with whitespace-aligned blank stays 2 columns (Reading V2 parity)
      expect(parsePastedTableGrid('"A"  _____').rows).toEqual([['"A"', '_____']]);

      // Markdown table starting with a quoted cell still parses as Markdown with header divider removed
      const quotedMd = parsePastedTableGrid('"Term" | Meaning\n--- | ---\n"Alpha" | First');
      expect(quotedMd.sourceFormat).toBe('markdown');
      expect(quotedMd.hasHeaderRow).toBe(true);
      expect(quotedMd.rows).toEqual([
        ['"Term"', 'Meaning'],
        ['"Alpha"', 'First'],
      ]);

      // Multiline quoted record mid-input stays one row
      expect(parsePastedTableGrid('one\n"two\nthree"\nfour').rows).toEqual([
        ['one'],
        ['two\nthree'],
        ['four'],
      ]);

      // Explicitly empty quoted rows survive consistently
      expect(parsePastedTableGrid('"A"\n""\n"B"').rows).toEqual([['A'], [''], ['B']]);
      expect(parsePastedTableGrid('""').rows).toEqual([['']]);

      // Unmatched quote in TSV preserves completed earlier records without reparsing them
      const tsvMixed = parsePastedTableGrid('Good\t"A\tB"\nNext\t"unfinished');
      expect(tsvMixed.sourceFormat).toBe('tsv');
      expect(tsvMixed.rows).toEqual([
        ['Good', 'A\tB'],
        ['Next', '"unfinished'],
      ]);
    });

    it('rejects ambiguous duplicate cellIds on merge/split and ignores fractional row/column indices', () => {
      const dupRows: readonly (readonly ListeningV2TableCell[])[] = [
        [makeListeningCell('A', 'Left'), makeListeningCell('A', 'Right')],
        [makeListeningCell('C', 'C'), makeListeningCell('D', 'D')],
      ];
      assertValidListeningGeometry(dupRows);
      expect(mergeTableSelection(dupRows, new Set(['A']), (anchor) => anchor)).toBeNull();

      const dupMerged: readonly (readonly ListeningV2TableCell[])[] = [
        [
          makeListeningCell('A', 'Merged', { colSpan: 2 }),
          makeListeningCell('A', 'Other'),
        ],
        [makeListeningCell('C'), makeListeningCell('D'), makeListeningCell('E')],
      ];
      expect(splitTableCell(dupMerged, 'A', (_m, coords) => coords.map((_, i) => makeListeningCell(`s-${i}`)))).toBeNull();

      // Fractional row/col indices are no-ops and never corrupt spans
      const spanned: readonly (readonly ListeningV2TableCell[])[] = [
        [makeListeningCell('s0', 'Tall', { rowSpan: 2 }), makeListeningCell('s1', 'Top')],
        [makeListeningCell('s2', 'Bottom')],
      ];
      assertValidListeningGeometry(spanned);
      expect(insertTableRow(spanned, 0.5, (r, c) => makeListeningCell(`f-${r}-${c}`))).toBe(spanned);
      expect(deleteTableRow(spanned, 0.5)).toBe(spanned);
      expect(insertTableColumn(spanned, 0.5, (r, c) => makeListeningCell(`f-${r}-${c}`))).toBe(spanned);
      expect(deleteTableColumn(spanned, 0.5)).toBe(spanned);
    });
  });
});
