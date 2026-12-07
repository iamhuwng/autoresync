export type TabularPasteFormat = 'tsv' | 'markdown' | 'lines';

export interface ParsedTableGrid {
  readonly rows: readonly (readonly string[])[];
  readonly hasHeaderRow: boolean;
  readonly sourceFormat: TabularPasteFormat;
}

const MARKDOWN_SEPARATOR_CELL_PATTERN = /^:?-{3,}:?$/;

const isMarkdownSeparatorRow = (cells: readonly string[]): boolean =>
  cells.length > 0 && cells.every((cell) => MARKDOWN_SEPARATOR_CELL_PATTERN.test(cell.trim()));

const splitMarkdownRow = (line: string): string[] => {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) {
    trimmed = trimmed.slice(1);
  }
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) {
    trimmed = trimmed.slice(0, -1);
  }

  const cells: string[] = [];
  let current = '';

  for (let index = 0; index < trimmed.length; index += 1) {
    const ch = trimmed[index]!;
    if (ch === '\\' && trimmed[index + 1] === '|') {
      current += '|';
      index += 1;
    } else if (ch === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }

  cells.push(current.trim());
  return cells;
};

const parseTsvRows = (raw: string): string[][] => {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;
  let currentRowHadQuotes = false;
  let recordStartIndex = 0;

  const pushRowIfMeaningful = (row: string[], hadQuotes: boolean) => {
    if (row.length > 1 || hadQuotes || (row.length === 1 && row[0]!.length > 0)) {
      rows.push(row);
    }
  };

  for (let index = 0; index < raw.length; index += 1) {
    const ch = raw[index]!;

    if (inQuotes) {
      if (ch === '"') {
        if (raw[index + 1] === '"') {
          currentCell += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"' && currentCell.length === 0) {
      inQuotes = true;
      currentRowHadQuotes = true;
    } else if (ch === '\t') {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && raw[index + 1] === '\n') {
        index += 1;
      }
      currentRow.push(currentCell.trim());
      pushRowIfMeaningful(currentRow, currentRowHadQuotes);
      currentRow = [];
      currentCell = '';
      currentRowHadQuotes = false;
      recordStartIndex = index + 1;
    } else {
      currentCell += ch;
    }
  }

  if (inQuotes) {
    const trailing = raw
      .slice(recordStartIndex)
      .split(/\r?\n/)
      .filter((line) => line.length > 0 && (line.includes('\t') || line.trim().length > 0))
      .map((line) => line.split('\t').map((cell) => cell.trim()));
    return [...rows, ...trailing];
  }

  currentRow.push(currentCell.trim());
  pushRowIfMeaningful(currentRow, currentRowHadQuotes);

  return rows;
};

const normalizeRectangularRows = (rows: readonly (readonly string[])[]): string[][] => {
  if (rows.length === 0) {
    return [];
  }

  const maxColumns = rows.reduce((max, row) => Math.max(max, row.length), 0);
  if (maxColumns === 0) {
    return [];
  }

  return rows.map((row) =>
    Array.from({ length: maxColumns }, (_, columnIndex) => row[columnIndex] ?? ''),
  );
};

/**
 * Parses pasted tabular text (Excel/Google Sheets TSV, Markdown pipe tables, or
 * whitespace-aligned lines) into a rectangular string grid.
 */
export function parsePastedTableGrid(value: string): ParsedTableGrid {
  if (!value.trim()) {
    return { rows: [], hasHeaderRow: false, sourceFormat: 'lines' };
  }

  if (value.includes('\t')) {
    const tsvRows = normalizeRectangularRows(parseTsvRows(value));
    return {
      rows: tsvRows,
      hasHeaderRow: false,
      sourceFormat: 'tsv',
    };
  }

  const nonEmptyLines = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (nonEmptyLines.length === 0) {
    return { rows: [], hasHeaderRow: false, sourceFormat: 'lines' };
  }

  const firstLine = nonEmptyLines[0]!;
  const secondLine = nonEmptyLines[1];
  const hasMatchingMarkdownDivider = Boolean(
    secondLine
    && firstLine.includes('|')
    && secondLine.includes('|')
    && (() => {
      const headerCells = splitMarkdownRow(firstLine);
      const dividerCells = splitMarkdownRow(secondLine);
      return dividerCells.length === headerCells.length && isMarkdownSeparatorRow(dividerCells);
    })(),
  );

  const isMarkdown = hasMatchingMarkdownDivider || nonEmptyLines.every((line) => line.includes('|'));
  if (isMarkdown) {
    const rawPipeRows = nonEmptyLines.map((line) =>
      line.includes('|') ? splitMarkdownRow(line) : [line.trim()],
    );
    const hasHeaderRow = hasMatchingMarkdownDivider;
    const dataRows = hasHeaderRow
      ? [rawPipeRows[0]!, ...rawPipeRows.slice(2)]
      : rawPipeRows;

    return {
      rows: normalizeRectangularRows(dataRows),
      hasHeaderRow,
      sourceFormat: 'markdown',
    };
  }

  const hasMultilineQuotedRecord = /(?:^|\r?\n)"(?:""|[^"])*\r?\n(?:""|[^"])*"(?:\r?\n|$)/.test(value);
  const allLinesStandaloneQuoted = nonEmptyLines.every((line) => /^"(?:""|[^"])*"$/.test(line));
  if (hasMultilineQuotedRecord || allLinesStandaloneQuoted) {
    const quotedRows = normalizeRectangularRows(parseTsvRows(value));
    if (quotedRows.length > 0) {
      return {
        rows: quotedRows,
        hasHeaderRow: false,
        sourceFormat: 'lines',
      };
    }
  }

  const lineRows = nonEmptyLines.map((line) =>
    line.includes('|')
      ? splitMarkdownRow(line)
      : line.split(/\s{2,}/).map((cell) => cell.trim()),
  );

  return {
    rows: normalizeRectangularRows(lineRows),
    hasHeaderRow: false,
    sourceFormat: 'lines',
  };
}

export const parseTabularText = parsePastedTableGrid;
