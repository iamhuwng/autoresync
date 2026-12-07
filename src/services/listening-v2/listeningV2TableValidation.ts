import type {
  ListeningV2PartNumber,
  ListeningV2TableCompletionGroup,
} from '../../types/listeningV2.types';
import type { ListeningV2ReviewIssue } from './listeningV2Validation.types';

export interface TableValidationContext {
  readonly partNumber: ListeningV2PartNumber;
  readonly taskGroupId: string;
}

/**
 * Validates `table-completion` grid geometry:
 * - integer `rowSpan >= 1` and `colSpan >= 1`
 * - no `rowSpan` exceeding the table's row bounds
 * - no overlapping cells caused by `rowSpan`/`colSpan`
 * - uniform effective row widths after accounting for spans (no ragged rows or trailing gaps)
 */
const MAX_HTML_TABLE_COL_SPAN = 1000;
export const MAX_LISTENING_V2_TABLE_ROWS = 200;
export const MAX_LISTENING_V2_TABLE_CELLS = 4000;

export function validateListeningV2TableGeometry(
  group: ListeningV2TableCompletionGroup,
  context: TableValidationContext,
): ListeningV2ReviewIssue[] {
  const issues: ListeningV2ReviewIssue[] = [];
  if (!Array.isArray(group.rows)) {
    issues.push({
      code: 'invalid-table-geometry',
      severity: 'publish-blocker',
      message: `Table "${group.tableTitle || group.taskGroupId}" has malformed row data.`,
      ...context,
    });
    return issues;
  }
  const rowCount = group.rows.length;
  if (rowCount === 0) return issues;
  if (rowCount > MAX_LISTENING_V2_TABLE_ROWS) {
    issues.push({
      code: 'invalid-table-geometry',
      severity: 'publish-blocker',
      message: `Table "${group.tableTitle || group.taskGroupId}" exceeds the maximum supported ${MAX_LISTENING_V2_TABLE_ROWS} rows.`,
      ...context,
    });
    return issues;
  }

  let hasInvalidSpan = false;
  for (const row of group.rows) {
    if (!Array.isArray(row)) {
      hasInvalidSpan = true;
      issues.push({
        code: 'invalid-table-span',
        severity: 'publish-blocker',
        message: `Table "${group.tableTitle || group.taskGroupId}" contains a malformed row entry.`,
        ...context,
      });
      continue;
    }
    for (const cell of row) {
      if (!cell || typeof cell !== 'object') {
        hasInvalidSpan = true;
        issues.push({
          code: 'invalid-table-span',
          severity: 'publish-blocker',
          message: `Table "${group.tableTitle || group.taskGroupId}" contains a malformed or empty cell slot.`,
          ...context,
        });
        continue;
      }
      const validRowSpan =
        Number.isInteger(cell.rowSpan)
        && cell.rowSpan >= 1
        && cell.rowSpan <= MAX_LISTENING_V2_TABLE_ROWS;
      const validColSpan =
        Number.isInteger(cell.colSpan)
        && cell.colSpan >= 1
        && cell.colSpan <= MAX_HTML_TABLE_COL_SPAN;
      if (!validRowSpan || !validColSpan) {
        hasInvalidSpan = true;
        issues.push({
          code: 'invalid-table-span',
          severity: 'publish-blocker',
          message: `Table cell "${cell.cellId}" must have integer rowSpan between 1 and ${MAX_LISTENING_V2_TABLE_ROWS} and colSpan between 1 and ${MAX_HTML_TABLE_COL_SPAN}.`,
          ...context,
        });
      }
    }
  }

  if (hasInvalidSpan) {
    issues.push({
      code: 'invalid-table-geometry',
      severity: 'publish-blocker',
      message: `Table "${group.tableTitle || group.taskGroupId}" has invalid rowSpan/colSpan values.`,
      ...context,
    });
    return issues;
  }

  let plannedCoveredCells = 0;
  for (let r = 0; r < rowCount; r += 1) {
    for (const cell of group.rows[r]!) {
      plannedCoveredCells += Math.min(cell.rowSpan, rowCount - r) * cell.colSpan;
      if (plannedCoveredCells > MAX_LISTENING_V2_TABLE_CELLS) {
        issues.push({
          code: 'invalid-table-geometry',
          severity: 'publish-blocker',
          message: `Table "${group.tableTitle || group.taskGroupId}" exceeds the maximum supported ${MAX_LISTENING_V2_TABLE_CELLS} grid cells.`,
          ...context,
        });
        return issues;
      }
    }
  }

  const occupied = new Map<string, string>();
  let hasOutOfBoundsSpan = false;
  let hasOverlappingSpan = false;
  let maxColumnWidth = 0;

  for (let r = 0; r < rowCount; r += 1) {
    const row = group.rows[r]!;
    let col = 0;
    for (const cell of row) {
      while (occupied.has(`${r}:${col}`)) {
        col += 1;
      }
      if (r + cell.rowSpan > rowCount) {
        hasOutOfBoundsSpan = true;
      }
      const boundedRowSpan = Math.min(cell.rowSpan, rowCount - r);
      for (let dr = 0; dr < boundedRowSpan; dr += 1) {
        for (let dc = 0; dc < cell.colSpan; dc += 1) {
          const key = `${r + dr}:${col + dc}`;
          if (occupied.has(key)) {
            hasOverlappingSpan = true;
          } else {
            occupied.set(key, cell.cellId);
          }
        }
      }
      col += cell.colSpan;
      if (col > maxColumnWidth) {
        maxColumnWidth = col;
      }
    }
    while (occupied.has(`${r}:${col}`)) {
      col += 1;
    }
    if (col > maxColumnWidth) {
      maxColumnWidth = col;
    }
  }

  let hasRaggedWidth = false;
  if (maxColumnWidth === 0) {
    hasRaggedWidth = true;
  } else if (rowCount * maxColumnWidth > MAX_LISTENING_V2_TABLE_CELLS) {
    issues.push({
      code: 'invalid-table-geometry',
      severity: 'publish-blocker',
      message: `Table "${group.tableTitle || group.taskGroupId}" exceeds the maximum supported ${MAX_LISTENING_V2_TABLE_CELLS} grid cells.`,
      ...context,
    });
    return issues;
  } else {
    for (let r = 0; r < rowCount && !hasRaggedWidth; r += 1) {
      for (let c = 0; c < maxColumnWidth; c += 1) {
        if (!occupied.has(`${r}:${c}`)) {
          hasRaggedWidth = true;
          break;
        }
      }
    }
  }

  if (hasOutOfBoundsSpan || hasOverlappingSpan || hasRaggedWidth) {
    const reasons: string[] = [];
    if (hasOutOfBoundsSpan) reasons.push('rowSpan exceeds table row count');
    if (hasOverlappingSpan) reasons.push('overlapping merged cells');
    if (hasRaggedWidth) reasons.push('uneven effective row widths');
    issues.push({
      code: 'invalid-table-geometry',
      severity: 'publish-blocker',
      message: `Table "${group.tableTitle || group.taskGroupId}" has invalid grid geometry (${reasons.join(', ')}).`,
      ...context,
    });
  }

  return issues;
}
