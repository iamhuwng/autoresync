import {
  readingV2Ids,
  type ReadingV2Anchor,
  type ReadingV2Document,
  type ReadingV2Interaction,
  type ReadingV2StimulusNode,
  type ReadingV2TableCellContent,
  type ReadingV2TaskGroup,
} from '../../../../types/readingV2.types';
import {
  mergeTableSelection,
  normalizeTableSpan,
  splitTableCell,
} from '../../../shared/tableGridOps';

export type TableStimulus = ReadingV2StimulusNode & {
  readonly content: Extract<ReadingV2StimulusNode['content'], { readonly kind: 'table-content' }>;
};

export type NormalizedTableCell = ReadingV2TableCellContent & {
  readonly cellId: string;
  readonly rowSpan: number;
  readonly colSpan: number;
};

type SplitSourceCellSnapshot = NonNullable<ReadingV2TableCellContent['splitSourceCells']>[number];

export interface BlankCellEntry {
  readonly cell: NormalizedTableCell;
  readonly rowIndex: number;
  readonly cellIndex: number;
  readonly anchorId: ReadingV2Anchor['anchorId'];
  readonly blankIndexInCell: number;
}

export const TABLE_BLANK_MARKER = '_____';
export const BLANK_PATTERN = /_{3,}|\[\s*blank\s*\]|\{\{\s*blank\s*\}\}|\{\s*blank\s*\}/i;
const BLANK_PATTERN_GLOBAL = /_{3,}|\[\s*blank\s*\]|\{\{\s*blank\s*\}\}|\{\s*blank\s*\}/gi;
export const NORMALIZED_BLANK_MARKER_PATTERN = /_{3,}/g;

const isTableStimulus = (stimulus: ReadingV2StimulusNode | undefined): stimulus is TableStimulus =>
  stimulus?.content.kind === 'table-content';

export const normalizeInlineBlankText = (value: string): string =>
  value.replace(BLANK_PATTERN_GLOBAL, TABLE_BLANK_MARKER);

export const countInlineBlankMarkers = (value: string): number =>
  normalizeInlineBlankText(value).match(NORMALIZED_BLANK_MARKER_PATTERN)?.length ?? 0;

export const appendInlineBlankMarker = (value: string): string => {
  const text = normalizeInlineBlankText(value).trimEnd();
  return text.length > 0 ? `${text} ${TABLE_BLANK_MARKER}` : TABLE_BLANK_MARKER;
};

export const insertInlineBlankMarkerAtSelection = (
  value: string,
  selectionStart?: number,
  selectionEnd?: number,
): string => {
  const source = normalizeInlineBlankText(value);
  const start = Math.max(0, Math.min(selectionStart ?? source.length, source.length));
  const end = Math.max(start, Math.min(selectionEnd ?? start, source.length));
  const before = source.slice(0, start).trimEnd();
  const after = source.slice(end).trimStart();
  return [before, TABLE_BLANK_MARKER, after].filter(Boolean).join(' ');
};

export const removeInlineBlankMarkers = (value: string): string =>
  normalizeInlineBlankText(value)
    .replace(NORMALIZED_BLANK_MARKER_PATTERN, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

export const cleanPastedCellText = (value: string): string =>
  normalizeInlineBlankText(value).replace(/\s+/g, ' ').trim();

const ensureInlineBlankMarkers = (value: string, desiredCount: number): string => {
  let text = normalizeInlineBlankText(value);
  const missingCount = Math.max(0, desiredCount - countInlineBlankMarkers(text));
  for (let index = 0; index < missingCount; index += 1) {
    text = appendInlineBlankMarker(text);
  }
  return text;
};

export const createCellId = (taskGroup: ReadingV2TaskGroup, rowIndex: number, cellIndex: number): string =>
  `${taskGroup.taskGroupId}-table-cell-r${rowIndex + 1}-c${cellIndex + 1}`;

export const createUniqueCellId = (
  rows: readonly (readonly { readonly cellId?: string }[])[],
  taskGroup: ReadingV2TaskGroup,
  rowIndex: number,
  cellIndex: number,
  reservedIds?: Set<string>,
): string => {
  const existing =
    reservedIds
    ?? new Set(rows.flatMap((row) => row.map((cell) => cell.cellId).filter((id): id is string => Boolean(id))));
  const base = createCellId(taskGroup, rowIndex, cellIndex);
  let candidate = base;
  let suffix = 2;
  while (existing.has(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  existing.add(candidate);
  return candidate;
};

export const getCellAnchorIds = (cell: ReadingV2TableCellContent): readonly ReadingV2Anchor['anchorId'][] => {
  const anchors = cell.anchorIds && cell.anchorIds.length > 0 ? cell.anchorIds : cell.anchorId ? [cell.anchorId] : [];
  return anchors.filter((anchorId, index) => anchors.indexOf(anchorId) === index);
};

export const normalizeTableRows = (
  rows: readonly (readonly ReadingV2TableCellContent[])[],
  taskGroup: ReadingV2TaskGroup,
): readonly (readonly NormalizedTableCell[])[] =>
  rows.map((row, rowIndex) =>
    row.map((cell, cellIndex) => {
      const anchorIds = getCellAnchorIds(cell);
      const desiredBlankCount = cell.isBlank
        ? Math.max(1, anchorIds.length, countInlineBlankMarkers(cell.text))
        : countInlineBlankMarkers(cell.text);
      const text = ensureInlineBlankMarkers(cell.text, desiredBlankCount);
      const inlineBlankCount = countInlineBlankMarkers(text);
      const inlineAnchorIds = anchorIds.slice(0, inlineBlankCount);
      return {
        ...cell,
        text,
        cellId: cell.cellId ?? createCellId(taskGroup, rowIndex, cellIndex),
        rowSpan: normalizeTableSpan(cell.rowSpan),
        colSpan: normalizeTableSpan(cell.colSpan),
        anchorId: inlineAnchorIds[0],
        anchorIds: inlineAnchorIds.length > 0 ? inlineAnchorIds : undefined,
        isBlank: inlineBlankCount > 0,
      };
    }),
  );

export const getTableStimulus = (document: ReadingV2Document, taskGroup: ReadingV2TaskGroup): TableStimulus | undefined => {
  const linked = taskGroup.stimulusRefs.map((ref) => document.stimuli[ref.stimulusId]).find(isTableStimulus);
  if (linked) return linked;
  const section = document.sections[taskGroup.sectionId];
  return section?.stimulusIds.map((id) => document.stimuli[id]).find(isTableStimulus);
};

export const getBlankCells = (rows: readonly (readonly ReadingV2TableCellContent[])[]): readonly BlankCellEntry[] =>
  rows.flatMap((row, rowIndex) =>
    row.flatMap((cell, cellIndex) =>
      cell.isBlank
        ? getCellAnchorIds(cell).map((anchorId, blankIndexInCell) => ({
            cell: {
              ...cell,
              cellId: cell.cellId ?? `legacy-cell-${rowIndex + 1}-${cellIndex + 1}`,
              rowSpan: normalizeTableSpan(cell.rowSpan),
              colSpan: normalizeTableSpan(cell.colSpan),
            },
            rowIndex,
            cellIndex,
            anchorId,
            blankIndexInCell,
          }))
        : [],
    ),
  );

export const createTableResponseShape = (): ReadingV2Interaction['responseShape'] => ({
  kind: 'structured-entry',
  structure: 'table',
});

export const createUniqueTableAnchorId = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
  rowIndex: number,
  cellIndex: number,
  blankIndex = 0,
): ReadingV2Anchor['anchorId'] => {
  const base = `${taskGroup.taskGroupId}-table-r${rowIndex + 1}-c${cellIndex + 1}${blankIndex > 0 ? `-blank-${blankIndex + 1}` : ''}`;
  let candidate = readingV2Ids.anchorId(base);
  let suffix = 2;
  while (document.anchors[candidate]) {
    candidate = readingV2Ids.anchorId(`${base}-${suffix}`);
    suffix += 1;
  }
  return candidate;
};

const sanitizeIdPart = (value: string): string =>
  value.replace(/[^a-z0-9-]/gi, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'item';

export const createUniqueTableInteractionId = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
  anchorId: string,
): ReadingV2Interaction['interactionId'] => {
  const base = `${taskGroup.taskGroupId}-question-${sanitizeIdPart(anchorId)}`;
  let candidate = readingV2Ids.interactionId(base);
  let suffix = 2;
  while (document.interactions[candidate]) {
    candidate = readingV2Ids.interactionId(`${base}-${suffix}`);
    suffix += 1;
  }
  return candidate;
};

export const mergeReadingV2TableCells = (
  rows: readonly (readonly NormalizedTableCell[])[],
  selectedCellIds: ReadonlySet<string>,
) =>
  mergeTableSelection(rows, selectedCellIds, (anchorCell, _absorbedCells, rect, selectedPlacements) => {
    const splitSourceCells = Array.from({ length: rect.rowSpan * rect.colSpan }, (_, index): SplitSourceCellSnapshot => {
      const rowIndex = rect.startRow + Math.floor(index / rect.colSpan);
      const columnIndex = rect.startCol + (index % rect.colSpan);
      const source = selectedPlacements.find((p) => p.rowIndex === rowIndex && p.columnIndex === columnIndex);
      if (!source) {
        return { text: '', ...(anchorCell.role !== undefined ? { role: anchorCell.role } : {}), isBlank: false };
      }
      const sourceAnchorIds = getCellAnchorIds(source.cell);
      return {
        text: source.cell.text,
        ...(source.cell.role !== undefined ? { role: source.cell.role } : {}),
        isBlank: source.cell.isBlank,
        ...(sourceAnchorIds[0] !== undefined ? { anchorId: sourceAnchorIds[0] } : {}),
        ...(sourceAnchorIds.length > 0 ? { anchorIds: sourceAnchorIds } : {}),
      };
    });
    const mergedAnchorIds = selectedPlacements
      .flatMap((p) => getCellAnchorIds(p.cell))
      .filter((id, index, list) => list.indexOf(id) === index);
    const mergedText = selectedPlacements.map((p) => p.cell.text.trim()).filter(Boolean).join(' ');
    return {
      ...anchorCell,
      text: mergedText,
      rowSpan: rect.rowSpan,
      colSpan: rect.colSpan,
      isBlank: mergedAnchorIds.length > 0,
      anchorId: mergedAnchorIds[0],
      anchorIds: mergedAnchorIds.length > 0 ? mergedAnchorIds : undefined,
      splitSourceCells,
    };
  });

export const splitReadingV2MergedCell = (
  rows: readonly (readonly NormalizedTableCell[])[],
  targetCellId: string,
) =>
  splitTableCell(rows, targetCellId, (mergedCell, coords) => {
    const targetAnchorIds = getCellAnchorIds(mergedCell);
    return coords.map(({ rowOffset, colOffset, index }) => {
      const snap = mergedCell.splitSourceCells?.[index];
      const snapAnchorIds = snap ? getCellAnchorIds(snap) : [];
      const anchorIds = snapAnchorIds.length > 0 ? snapAnchorIds : targetAnchorIds[index] ? [targetAnchorIds[index]] : [];
      return {
        cellId: `${mergedCell.cellId}-split-r${rowOffset + 1}-c${colOffset + 1}`,
        text: snap?.text ?? (rowOffset === 0 && colOffset === 0 ? mergedCell.text : ''),
        role: snap?.role ?? mergedCell.role,
        rowSpan: 1,
        colSpan: 1,
        isBlank: snap?.isBlank ?? anchorIds.length > 0,
        anchorId: anchorIds[0],
        anchorIds: anchorIds.length > 0 ? anchorIds : undefined,
      };
    });
  });
