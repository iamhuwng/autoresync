import React, { useRef, useState } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Editor } from '@tiptap/react';
import type {
  ListeningV2Document,
  ListeningV2TableCompletionGroup,
} from '../../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../../services/listening-v2/listeningV2Numbering.service';
import { hydrateListeningV2Document } from '../../../../services/listening-v2/listeningV2Hydration';
import { validateListeningV2Document } from '../../../../services/listening-v2/listeningV2Validation.service';
import {
  insertTableColumnInGroup,
  insertTableRowInGroup,
  isWithinListeningV2TableBounds,
  mergeSelectedTableCells,
  splitSelectedTableCell,
} from './tableCompletionHelpers';
import {
  createBlankListeningV2Document,
  createTaskGroupInDocument,
  nextStudioId,
} from '../listeningV2StudioFactories';
import { TableCompletionEditor } from './TableCompletionEditor';
import { toast } from '../../../modern';

vi.mock('../../../modern', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

function buildTableDoc() {
  const base = createBlankListeningV2Document('Table Test');
  const created = createTaskGroupInDocument(base, 1, 'table-completion');
  const groupId = created.taskGroupId;
  const g = created.doc.taskGroups[groupId] as ListeningV2TableCompletionGroup;
  const i1 = g.interactionIds[0]!;
  const i2 = nextStudioId('int');

  const doc: ListeningV2Document = {
    ...created.doc,
    taskGroups: {
      ...created.doc.taskGroups,
      [groupId]: {
        ...g,
        tableTitle: 'Museum Tour Schedule',
        wordLimitRule: 'one-word-only',
        rows: [
          [
            { cellId: 'c_h1', role: 'header', rowSpan: 1, colSpan: 1, template: 'Day' },
            { cellId: 'c_h2', role: 'header', rowSpan: 1, colSpan: 1, template: 'Activity' },
            { cellId: 'c_h3', role: 'header', rowSpan: 1, colSpan: 1, template: 'Location' },
          ],
          [
            { cellId: 'c_r1c1', role: 'body', rowSpan: 1, colSpan: 1, template: 'Monday' },
            { cellId: 'c_r1c2', role: 'body', rowSpan: 1, colSpan: 1, template: `Guided {{${i1}}}` },
            { cellId: 'c_r1c3', role: 'body', rowSpan: 1, colSpan: 1, template: 'Main Hall' },
          ],
          [
            { cellId: 'c_r2c1', role: 'body', rowSpan: 1, colSpan: 1, template: 'Tuesday' },
            { cellId: 'c_r2c2', role: 'body', rowSpan: 1, colSpan: 1, template: 'Lecture' },
            { cellId: 'c_r2c3', role: 'body', rowSpan: 1, colSpan: 1, template: `East {{${i2}}}` },
          ],
        ],
        interactionIds: [i1, i2],
      },
    },
    interactions: {
      ...created.doc.interactions,
      [i1]: {
        ...created.doc.interactions[i1]!,
        scoringRule: { acceptedAnswers: ['walk'], caseSensitive: false, allowThousandsNormalization: true },
      },
      [i2]: {
        interactionId: i2,
        taskGroupId: groupId,
        partId: g.partId,
        scoringRule: { acceptedAnswers: ['wing'], caseSensitive: false, allowThousandsNormalization: true },
      },
    },
  };

  return { doc, groupId, i1, i2 };
}

function expectNoTableIntegrityIssues(doc: ListeningV2Document) {
  const issues = validateListeningV2Document(doc).issues;
  const bad = issues.filter(
    (issue) =>
      issue.code === 'invalid-table-geometry' ||
      issue.code === 'orphan-group-interaction' ||
      issue.code === 'duplicate-template-token',
  );
  expect(bad).toEqual([]);
}

const TableHarness: React.FC<{
  readonly initialDoc: ListeningV2Document;
  readonly groupId: string;
  readonly editingLocked?: boolean;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly docRef?: React.MutableRefObject<ListeningV2Document>;
}> = ({ initialDoc, groupId, editingLocked = false, onTrackAction, docRef }) => {
  const [doc, setDoc] = useState(initialDoc);
  const latestDocRef = useRef(initialDoc);
  latestDocRef.current = doc;
  if (docRef) docRef.current = doc;
  const numbering = deriveListeningV2Numbers(doc);
  const group = doc.taskGroups[groupId] as ListeningV2TableCompletionGroup;
  return (
    <TableCompletionEditor
      doc={doc}
      group={group}
      numbering={numbering}
      localIssues={[]}
      editingLocked={editingLocked}
      onTrackAction={onTrackAction}
      onPatchDocument={(updater) => {
        if (editingLocked) return false;
        const next = updater(latestDocRef.current);
        latestDocRef.current = next;
        if (docRef) docRef.current = next;
        setDoc(next);
        return true;
      }}
    />
  );
};

// jsdom has no layout: Tiptap's deferred `focus()` scrolls the selection into view on the next
// animation frame, which needs Range client rects.
beforeAll(() => {
  const emptyRect = { x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0, toJSON: () => ({}) };
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => emptyRect as DOMRect;
});

/** Focuses a cell editor the way a click/Tab would, then places an exact cursor or selection. */
function placeCellCursor(
  container: HTMLElement,
  cellId: string,
  selection: number | { from: number; to: number },
): HTMLElement {
  const el = container.querySelector(`[data-cell-id="${cellId}"] [role="textbox"]`) as
    | (HTMLElement & { editor?: Editor })
    | null;
  if (!el?.editor) throw new Error(`No Tiptap editor attached to cell "${cellId}"`);
  const editor = el.editor;
  act(() => {
    el.focus();
  });
  act(() => {
    editor.commands.setTextSelection(selection);
  });
  return el;
}

function getTableGroup(doc: ListeningV2Document, groupId: string): ListeningV2TableCompletionGroup {
  return doc.taskGroups[groupId] as ListeningV2TableCompletionGroup;
}

function cellTemplates(doc: ListeningV2Document, groupId: string): Record<string, string> {
  return Object.fromEntries(
    getTableGroup(doc, groupId).rows.flatMap((row) => row.map((cell) => [cell.cellId, cell.template])),
  );
}

describe('TableCompletionEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders zero raw {{id}} tokens, shows column-header audit context, and blocks foreign pills', async () => {
    const { doc, groupId, i1, i2 } = buildTableDoc();
    const other = createTaskGroupInDocument(doc, 1, 'form-completion');
    const foreignId = other.doc.taskGroups[other.taskGroupId]!.interactionIds[0]!;
    const g = other.doc.taskGroups[groupId] as ListeningV2TableCompletionGroup;
    const withForeign: ListeningV2Document = {
      ...other.doc,
      taskGroups: {
        ...other.doc.taskGroups,
        [groupId]: {
          ...g,
          rows: g.rows.map((row, rIdx) =>
            rIdx === 1
              ? row.map((c) => (c.cellId === 'c_r1c3' ? { ...c, template: `Hall {{${foreignId}}}` } : c))
              : row,
          ),
        },
      },
    };

    const { container } = render(<TableHarness initialDoc={withForeign} groupId={groupId} />);
    expect(container.textContent).not.toContain(`{{${i1}}}`);
    expect(container.textContent).not.toContain(`{{${i2}}}`);
    expect(container.textContent).not.toContain(`{{${foreignId}}}`);

    // Expand audit table and verify header context
    fireEvent.click(screen.getByRole('button', { name: /Keys \(2\)/i }));
    expect(screen.getByText('Activity · Row 2')).toBeInTheDocument();
    expect(screen.getByText('Location · Row 3')).toBeInTheDocument();

    // Foreign pill warns instead of opening popover
    const unresolvedBtn = await screen.findByRole('button', { name: /Q\?/i });
    fireEvent.click(unresolvedBtn);
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('Unresolved placeholder'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('supports Shift+Click merge (preserving blanks), Split, and touch two-corner Select range', () => {
    const { doc, groupId, i1, i2 } = buildTableDoc();
    const docRef = { current: doc };
    const { container } = render(<TableHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);

    // Shift+Click from c_r1c2 (has i1) to c_r2c3 (has i2) -> 2x2 merge preserving both blanks
    const cellA = container.querySelector('[data-cell-id="c_r1c2"]')!;
    const cellB = container.querySelector('[data-cell-id="c_r2c3"]')!;
    fireEvent.click(cellA);
    fireEvent.click(cellB, { shiftKey: true });

    const mergeBtn = screen.getByRole('button', { name: /^Merge$/i });
    expect(mergeBtn).not.toBeDisabled();
    fireEvent.click(mergeBtn);

    const afterMerge = docRef.current.taskGroups[groupId] as ListeningV2TableCompletionGroup;
    const mergedCell = afterMerge.rows[1]!.find((c) => c.cellId === 'c_r1c2')!;
    expect(mergedCell.rowSpan).toBe(2);
    expect(mergedCell.colSpan).toBe(2);
    expect(mergedCell.template).toContain(`{{${i1}}}`);
    expect(mergedCell.template).toContain(`{{${i2}}}`);
    expect(afterMerge.interactionIds).toEqual([i1, i2]);
    expectNoTableIntegrityIssues(docRef.current);

    // Split merged cell -> template stays in top-left, remaining 3 cells empty
    const splitBtn = screen.getByRole('button', { name: /^Split$/i });
    expect(splitBtn).not.toBeDisabled();
    fireEvent.click(splitBtn);

    const afterSplit = docRef.current.taskGroups[groupId] as ListeningV2TableCompletionGroup;
    const topLeft = afterSplit.rows[1]!.find((c) => c.cellId === 'c_r1c2')!;
    expect(topLeft.rowSpan).toBe(1);
    expect(topLeft.colSpan).toBe(1);
    expect(topLeft.template).toContain(`{{${i1}}}`);
    expect(topLeft.template).toContain(`{{${i2}}}`);
    expect(afterSplit.rows[2]).toHaveLength(3);
    expectNoTableIntegrityIssues(docRef.current);

    // Touch two-corner Select range toggle: select c_h1 -> c_h2 -> auto-exits pick mode -> Merge
    const rangeBtn = screen.getByRole('button', { name: /Select range/i });
    fireEvent.click(rangeBtn);
    expect(rangeBtn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(container.querySelector('[data-cell-id="c_h1"]')!);
    fireEvent.click(container.querySelector('[data-cell-id="c_h2"]')!);
    expect(rangeBtn).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: /^Merge$/i })).not.toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /^Merge$/i }));
    expectNoTableIntegrityIssues(docRef.current);
  });

  it('guards span-crossing Row/Col delete, prunes orphans with toast, and toggles Header/Body', () => {
    const { doc, groupId } = buildTableDoc();
    const docRef = { current: doc };
    const { container } = render(<TableHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);

    // Merge c_r1c1 + c_r2c1 vertically (rowSpan=2) so row 3 (index 2) has a crossing span
    fireEvent.click(container.querySelector('[data-cell-id="c_r1c1"]')!);
    fireEvent.click(container.querySelector('[data-cell-id="c_r2c1"]')!, { shiftKey: true });
    fireEvent.click(screen.getByRole('button', { name: /^Merge$/i }));
    expectNoTableIntegrityIssues(docRef.current);

    // Select c_r2c2 (on row 3, which is crossed by c_r1c1's rowSpan=2) -> Remove Row must be disabled
    fireEvent.click(container.querySelector('[data-cell-id="c_r2c2"]')!);
    expect(screen.getByRole('button', { name: /^Remove Row$/i })).toBeDisabled();

    // Toggle Header role on c_r2c2 -> becomes <th>
    fireEvent.click(screen.getByRole('button', { name: /^Header$/i }));
    expect((docRef.current.taskGroups[groupId] as ListeningV2TableCompletionGroup).rows[2]![0]!.role).toBe('header');

    // Select c_r2c3 (col 3, contains Q2) -> Remove Col prunes Q2 and announces toast
    fireEvent.click(container.querySelector('[data-cell-id="c_r2c3"]')!);
    fireEvent.click(screen.getByRole('button', { name: /^Remove Col$/i }));
    expect((docRef.current.taskGroups[groupId] as ListeningV2TableCompletionGroup).interactionIds).toHaveLength(1);
    expect(toast.info).toHaveBeenCalledWith('Removed Q2 · Ctrl+Z to undo');
    expectNoTableIntegrityIssues(docRef.current);

    // + Row and + Col keep geometry valid
    fireEvent.click(screen.getByRole('button', { name: /^\+ Row$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^\+ Col$/i }));
    expectNoTableIntegrityIssues(docRef.current);
  });

  it('pastes TSV and Markdown tables with ___ blanks, neutralizes raw {{id}}, and prunes old blanks', () => {
    const { doc, groupId } = buildTableDoc();
    const docRef = { current: doc };
    const { container } = render(<TableHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);

    // Open Paste table panel and paste Markdown with header divider + ___ + raw {{fake___id}}
    fireEvent.click(screen.getByRole('button', { name: /Paste table/i }));
    const textarea = screen.getByLabelText(/Paste from Excel/i);
    fireEvent.change(textarea, {
      target: {
        value: '| Room | Capacity | Notes |\n| --- | --- | --- |\n| Hall A | ___ people | Ignore {{fake___id}} |\n| Hall B | 40 | Open ___ |',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: /Apply table/i }));

    const pastedGroup = docRef.current.taskGroups[groupId] as ListeningV2TableCompletionGroup;
    expect(pastedGroup.rows).toHaveLength(3);
    expect(pastedGroup.rows[0]!.every((c) => c.role === 'header')).toBe(true);
    expect(pastedGroup.rows[1]!.every((c) => c.role === 'body')).toBe(true);
    expect(pastedGroup.interactionIds).toHaveLength(2);
    expect(container.textContent).not.toContain('{{fake___id}}');
    expectNoTableIntegrityIssues(docRef.current);

    // Paste TSV table -> replaces cleanly
    fireEvent.click(screen.getByRole('button', { name: /Paste table/i }));
    fireEvent.change(screen.getByLabelText(/Paste from Excel/i), {
      target: { value: 'Item\tPrice\nTicket\t___ dollars' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Apply table/i }));
    const tsvGroup = docRef.current.taskGroups[groupId] as ListeningV2TableCompletionGroup;
    expect(tsvGroup.rows).toHaveLength(2);
    expect(tsvGroup.interactionIds).toHaveLength(1);
    expectNoTableIntegrityIssues(docRef.current);
  });

  it('inserts blank via + Blank, removes blank via popover, and respects editingLocked', async () => {
    const { doc, groupId } = buildTableDoc();
    const docRef = { current: doc };
    const { rerender } = render(<TableHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);

    // Insert a blank in active cell -> 3 interactions
    fireEvent.click(screen.getByRole('button', { name: /^\+ Blank$/i }));
    expect((docRef.current.taskGroups[groupId] as ListeningV2TableCompletionGroup).interactionIds).toHaveLength(3);
    expectNoTableIntegrityIssues(docRef.current);

    // Open blank popover and remove Q1
    const q1Pill = await screen.findByRole('button', { name: /Q1/i });
    fireEvent.click(q1Pill);
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /Remove blank/i }));
    expect((docRef.current.taskGroups[groupId] as ListeningV2TableCompletionGroup).interactionIds).toHaveLength(2);
    expectNoTableIntegrityIssues(docRef.current);

    // Lock editing -> all toolbar buttons & title disabled
    rerender(<TableHarness initialDoc={docRef.current} groupId={groupId} editingLocked docRef={docRef} />);
    expect(screen.getByRole('textbox', { name: 'Table Title' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: /^\+ Row$/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^\+ Blank$/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Paste table/i })).toBeDisabled();
  });

  it('intercepts range-select & Shift+Click on blank pills without opening popover, guards span-crossing insert, and survives RTDB full-width vertical merge round-trip', async () => {
    const { doc, groupId } = buildTableDoc();
    const docRef = { current: doc };
    const { container } = render(<TableHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);

    // 1. Blank pill clicked while Select range is active -> selects corner cell, does NOT open popover
    const q1Pill = await screen.findByRole('button', { name: /Q1 blank/i });
    const q2Pill = await screen.findByRole('button', { name: /Q2 blank/i });
    fireEvent.click(screen.getByRole('button', { name: /Select range/i }));
    fireEvent.click(q1Pill);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(q2Pill);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: /^Merge$/i })).not.toBeDisabled();

    // Shift+Click on pill also extends selection without opening popover
    fireEvent.click(container.querySelector('[data-cell-id="c_r1c1"]')!);
    fireEvent.click(q1Pill, { shiftKey: true });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: /^Merge$/i })).not.toBeDisabled();

    // 2. Span-crossing guard disables + Row when a neighboring merged cell crosses the insertion boundary
    fireEvent.click(container.querySelector('[data-cell-id="c_r1c1"]')!);
    fireEvent.click(container.querySelector('[data-cell-id="c_r2c1"]')!, { shiftKey: true });
    fireEvent.click(screen.getByRole('button', { name: /^Merge$/i }));
    fireEvent.click(container.querySelector('[data-cell-id="c_r1c2"]')!);
    expect(screen.getByRole('button', { name: /^\+ Row$/i })).toBeDisabled();

    // 3. Full-width vertical merge RTDB round-trip: trailing empty row & interior empty row
    const base = createBlankListeningV2Document('RTDB Merge');
    const created = createTaskGroupInDocument(base, 1, 'table-completion');
    const gId = created.taskGroupId;
    const g0 = created.doc.taskGroups[gId] as ListeningV2TableCompletionGroup;
    const trailingMerge = mergeSelectedTableCells(
      created.doc,
      gId,
      new Set([g0.rows[0]![0]!.cellId, g0.rows[0]![1]!.cellId, g0.rows[1]![0]!.cellId, g0.rows[1]![1]!.cellId]),
    )!;
    // Simulate RTDB dropping empty row 1
    const rtdbTrailingRaw = structuredClone(trailingMerge.doc) as unknown as {
      taskGroups: Record<string, { rows: Record<string, unknown> }>;
    };
    rtdbTrailingRaw.taskGroups[gId]!.rows = { '0': (trailingMerge.doc.taskGroups[gId] as ListeningV2TableCompletionGroup).rows[0] };
    const hydratedTrailing = hydrateListeningV2Document(rtdbTrailingRaw as unknown as ListeningV2Document);
    expectNoTableIntegrityIssues(hydratedTrailing);
    const splitTrailing = splitSelectedTableCell(hydratedTrailing, gId, g0.rows[0]![0]!.cellId);
    expect(splitTrailing).not.toBeNull();
    expectNoTableIntegrityIssues(splitTrailing!.doc);

    // Interior empty row: 3-row table with rows 0..1 merged full-width -> RTDB stores { "0": [...], "2": [...] }
    const threeRowDoc: ListeningV2Document = {
      ...created.doc,
      taskGroups: {
        ...created.doc.taskGroups,
        [gId]: {
          ...g0,
          rows: [
            ...g0.rows,
            [
              { cellId: 'c_tail_1', role: 'body', rowSpan: 1, colSpan: 1, template: 'Footer A' },
              { cellId: 'c_tail_2', role: 'body', rowSpan: 1, colSpan: 1, template: 'Footer B' },
            ],
          ],
        },
      },
    };
    const interiorMerge = mergeSelectedTableCells(
      threeRowDoc,
      gId,
      new Set([g0.rows[0]![0]!.cellId, g0.rows[0]![1]!.cellId, g0.rows[1]![0]!.cellId, g0.rows[1]![1]!.cellId]),
    )!;
    const mergedInteriorGroup = interiorMerge.doc.taskGroups[gId] as ListeningV2TableCompletionGroup;
    const rtdbInteriorRaw = structuredClone(interiorMerge.doc) as unknown as {
      taskGroups: Record<string, { rows: Record<string, unknown> }>;
    };
    rtdbInteriorRaw.taskGroups[gId]!.rows = {
      '0': mergedInteriorGroup.rows[0],
      '2': mergedInteriorGroup.rows[2],
    };
    const hydratedInterior = hydrateListeningV2Document(rtdbInteriorRaw as unknown as ListeningV2Document);
    expect((hydratedInterior.taskGroups[gId] as ListeningV2TableCompletionGroup).rows).toHaveLength(3);
    expectNoTableIntegrityIssues(hydratedInterior);
    const splitInterior = splitSelectedTableCell(hydratedInterior, gId, g0.rows[0]![0]!.cellId);
    expect(splitInterior).not.toBeNull();
    expectNoTableIntegrityIssues(splitInterior!.doc);
  });

  it('updates the active target cell when keyboard focus moves to another cell after a multi-cell range selection', () => {
    const { doc, groupId } = buildTableDoc();
    const docRef = { current: doc };
    const { container } = render(<TableHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);

    // Select a 2-cell rectangle anchored at row 1 col 1 -> row 1 col 2
    const c1 = container.querySelector('[data-cell-id="c_r1c1"]') as HTMLElement;
    const c2 = container.querySelector('[data-cell-id="c_r1c2"]') as HTMLElement;
    fireEvent.click(c1);
    fireEvent.click(c2, { shiftKey: true });
    expect(c1).toHaveAttribute('data-selected', 'true');
    expect(c2).toHaveAttribute('data-selected', 'true');
    expect(c1).toHaveAttribute('data-active', 'true');

    // Simulate keyboard Tab focus entering row 1 col 2's editor
    const c2Editor = c2.querySelector('[role="textbox"]') ?? c2;
    fireEvent.focus(c2Editor);
    expect(c2).toHaveAttribute('data-active', 'true');
    expect(c1).toHaveAttribute('data-selected', 'false');

    // Clicking + Blank must insert into row 1 col 2 (c_r1c2, not old anchor c_r1c1)
    const beforeCol2Blanks = ((docRef.current.taskGroups[groupId] as ListeningV2TableCompletionGroup).rows[1]![1]!.template.match(/\{\{[^}]+\}\}/g) ?? []).length;
    fireEvent.click(screen.getByRole('button', { name: /^\+ Blank$/i }));
    const updatedGroup = docRef.current.taskGroups[groupId] as ListeningV2TableCompletionGroup;
    expect(updatedGroup.rows[1]![0]!.template).toBe('Monday');
    const afterCol2Blanks = (updatedGroup.rows[1]![1]!.template.match(/\{\{[^}]+\}\}/g) ?? []).length;
    expect(afterCol2Blanks).toBe(beforeCol2Blanks + 1);

    // Pasting 201 valid TSV rows warns clearly about the 200-row limit instead of claiming bad format
    fireEvent.click(screen.getByRole('button', { name: /Paste table/i }));
    const tooManyRows = Array.from({ length: 201 }, (_, i) => `R${i + 1}\tV${i + 1}`).join('\n');
    fireEvent.change(screen.getByLabelText(/Paste from Excel/i), { target: { value: tooManyRows } });
    fireEvent.click(screen.getByRole('button', { name: /Apply table/i }));
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('200 rows'));
  });

  it('moves focus directly to the enabled Merge button when keyboard Select range finishes a mergeable rectangle', () => {
    const { doc, groupId } = buildTableDoc();
    const docRef = { current: doc };
    const { container } = render(<TableHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);

    fireEvent.click(screen.getByRole('button', { name: /Select range/i }));
    const c1 = container.querySelector('[data-cell-id="c_r1c1"]') as HTMLElement;
    const c2 = container.querySelector('[data-cell-id="c_r1c2"]') as HTMLElement;
    fireEvent.keyDown(c1, { key: 'Enter' });
    fireEvent.keyDown(c2, { key: 'Enter' });

    const mergeBtn = screen.getByRole('button', { name: /^Merge$/i });
    expect(mergeBtn).not.toBeDisabled();
    expect(document.activeElement).toBe(mergeBtn);
    expect(c1).toHaveAttribute('data-selected', 'true');
    expect(c2).toHaveAttribute('data-selected', 'true');
  });

  it('inserts rows and columns at any valid boundary (before first, between existing, or after last) and omits span-crossed or locked boundaries', () => {
    const { doc, groupId } = buildTableDoc();
    const docRef = { current: doc };
    const { container, rerender } = render(
      <TableHarness initialDoc={doc} groupId={groupId} docRef={docRef} />,
    );

    // Insert row between row 2 (Monday) and row 3 (Tuesday)
    fireEvent.click(screen.getByRole('button', { name: /Insert row between row 2 and row 3/i }));
    let grp = docRef.current.taskGroups[groupId] as ListeningV2TableCompletionGroup;
    expect(grp.rows).toHaveLength(4);
    expect(grp.rows[1]![0]!.template).toBe('Monday');
    expect(grp.rows[2]![0]!.template).toBe('');
    expect(grp.rows[3]![0]!.template).toBe('Tuesday');
    expectNoTableIntegrityIssues(docRef.current);

    // Insert row before row 1
    fireEvent.click(screen.getByRole('button', { name: /Insert row before row 1/i }));
    grp = docRef.current.taskGroups[groupId] as ListeningV2TableCompletionGroup;
    expect(grp.rows).toHaveLength(5);
    expect(grp.rows[0]![0]!.template).toBe('');
    expect(grp.rows[1]![0]!.template).toBe('Day');
    expectNoTableIntegrityIssues(docRef.current);

    // Insert column between column 1 and column 2 -> Row 2 (header row, shifted down after inserting above) inherits 'header'
    fireEvent.click(
      screen.getByRole('button', { name: /Insert column between column 1 and column 2/i }),
    );
    grp = docRef.current.taskGroups[groupId] as ListeningV2TableCompletionGroup;
    expect(grp.rows[0]![1]!.role).toBe('body');
    expect(grp.rows[1]!.map((c) => c.template)).toEqual(['Day', '', 'Activity', 'Location']);
    expect(grp.rows[1]![1]!.role).toBe('header');
    expectNoTableIntegrityIssues(docRef.current);

    // Keys audit still resolves column headers even after the header row moved from row 0 to row 1
    fireEvent.click(screen.getByRole('button', { name: /Keys \(2\)/i }));
    expect(screen.getByText(/Activity · Row 3/i)).toBeInTheDocument();
    expect(screen.getByText(/Location · Row 5/i)).toBeInTheDocument();

    // Row handles live in the sticky left rail and corner edge handles expose start/end anchors
    expect(container.querySelector('.lisv2-studio-table-row-rail [data-boundary-kind="row"][data-boundary-index="0"]')).toHaveAttribute(
      'data-edge',
      'start',
    );
    expect(container.querySelector('[data-boundary-kind="col"][data-boundary-index="0"]')).toHaveAttribute(
      'data-edge',
      'start',
    );

    // Insert column before column 1
    fireEvent.click(screen.getByRole('button', { name: /Insert column before column 1/i }));
    grp = docRef.current.taskGroups[groupId] as ListeningV2TableCompletionGroup;
    expect(grp.rows[1]!.map((c) => c.template)).toEqual(['', 'Day', '', 'Activity', 'Location']);
    expectNoTableIntegrityIssues(docRef.current);

    // Merging across row 2..3 (vertical merge) hides the span-crossed boundary between row 2 and row 3
    const row2First = grp.rows[1]![0]!.cellId;
    const row3First = grp.rows[2]![0]!.cellId;
    fireEvent.click(container.querySelector(`[data-cell-id="${row2First}"]`)!);
    fireEvent.click(container.querySelector(`[data-cell-id="${row3First}"]`)!, { shiftKey: true });
    fireEvent.click(screen.getByRole('button', { name: /^Merge$/i }));
    expect(
      screen.queryByRole('button', { name: /Insert row between row 2 and row 3/i }),
    ).toBeNull();
    expectNoTableIntegrityIssues(docRef.current);

    // Range-select mode hides boundary buttons so cell picking has no interference
    fireEvent.click(screen.getByRole('button', { name: /Select range/i }));
    expect(screen.queryByRole('button', { name: /Insert row before row 1/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Insert column before column 1/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Select range/i }));

    // Locking also hides boundary buttons
    rerender(
      <TableHarness initialDoc={docRef.current} groupId={groupId} docRef={docRef} editingLocked />,
    );
    expect(screen.queryByRole('button', { name: /Insert row before row 1/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Insert column before column 1/i })).toBeNull();

    // Shared 4,000-cell cap blocks inserting a row or column past MAX_LISTENING_V2_TABLE_CELLS
    expect(isWithinListeningV2TableBounds(200, 20)).toBe(true);
    expect(isWithinListeningV2TableBounds(201, 20)).toBe(false);
    expect(isWithinListeningV2TableBounds(200, 21)).toBe(false);
    const maxCellsRows = Array.from({ length: 100 }, (_, r) =>
      Array.from({ length: 40 }, (_, c) => ({
        cellId: `c_${r}_${c}`,
        role: (r === 0 ? 'header' : 'body') as 'header' | 'body',
        rowSpan: 1,
        colSpan: 1,
        template: '',
      })),
    );
    const maxCellsDoc: ListeningV2Document = {
      ...doc,
      taskGroups: {
        ...doc.taskGroups,
        [groupId]: { ...(doc.taskGroups[groupId] as ListeningV2TableCompletionGroup), rows: maxCellsRows },
      },
    };
    expect(insertTableRowInGroup(maxCellsDoc, groupId, 100)).toBeNull();
    expect(insertTableColumnInGroup(maxCellsDoc, groupId, 40)).toBeNull();
  });

  describe('cursor-aware toolbar + Blank', () => {
    it('inserts a blank mid-text at the cursor of the focused active cell without stealing focus', () => {
      const { doc, groupId, i1, i2 } = buildTableDoc();
      const docRef = { current: doc };
      const onTrackAction = vi.fn();
      const { container } = render(
        <TableHarness initialDoc={doc} groupId={groupId} docRef={docRef} onTrackAction={onTrackAction} />,
      );
      const before = cellTemplates(doc, groupId);

      // "Lecture" in row 3 col 2: cursor between "Lec" and "ture" (doc pos 4)
      const cellEditor = placeCellCursor(container, 'c_r2c2', 4);
      expect(container.querySelector('[data-cell-id="c_r2c2"]')).toHaveAttribute('data-active', 'true');

      const blankBtn = screen.getByRole('button', { name: /^\+ Blank$/i });
      // mousedown is cancelled so the toolbar click cannot blur the cell or collapse its selection
      expect(fireEvent.mouseDown(blankBtn)).toBe(false);
      expect(document.activeElement).toBe(cellEditor);
      fireEvent.click(blankBtn);

      const after = cellTemplates(docRef.current, groupId);
      const match = /^Lec\{\{([a-zA-Z0-9_-]+)\}\}ture$/.exec(after.c_r2c2!);
      expect(match).not.toBeNull();
      const newId = match![1]!;
      expect({ ...after, c_r2c2: before.c_r2c2 }).toEqual(before);

      // Visual reading order: row 2 blank, the new row 3 col 2 blank, then row 3 col 3
      expect(getTableGroup(docRef.current, groupId).interactionIds).toEqual([i1, newId, i2]);
      expect(docRef.current.interactions[newId]).toMatchObject({ taskGroupId: groupId });
      expect(toast.info).toHaveBeenCalledWith('Inserted Q2');
      expect(onTrackAction).toHaveBeenCalledWith(
        'listeningV2StudioCompletionBlankInsert',
        expect.objectContaining({ taskType: 'table-completion', source: 'button' }),
      );
      expectNoTableIntegrityIssues(docRef.current);
    });

    it('replaces the selected text inside the active cell with a seeded blank', () => {
      const { doc, groupId, i1, i2 } = buildTableDoc();
      const docRef = { current: doc };
      const { container } = render(<TableHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);
      const before = cellTemplates(doc, groupId);

      // "Main Hall" in row 2 col 3: select "Hall" (doc pos 6..10)
      placeCellCursor(container, 'c_r1c3', { from: 6, to: 10 });
      const blankBtn = screen.getByRole('button', { name: /^\+ Blank$/i });
      expect(fireEvent.mouseDown(blankBtn)).toBe(false);
      fireEvent.click(blankBtn);

      const after = cellTemplates(docRef.current, groupId);
      const match = /^Main \{\{([a-zA-Z0-9_-]+)\}\}$/.exec(after.c_r1c3!);
      expect(match).not.toBeNull();
      const seededId = match![1]!;
      expect({ ...after, c_r1c3: before.c_r1c3 }).toEqual(before);
      expect(docRef.current.interactions[seededId]!.scoringRule.acceptedAnswers).toEqual(['Hall']);
      expect(getTableGroup(docRef.current, groupId).interactionIds).toEqual([i1, seededId, i2]);
      expect(toast.info).toHaveBeenCalledWith('Inserted Q2');
      expectNoTableIntegrityIssues(docRef.current);
    });

    it('inserts at the remembered cursor after keyboard focus moves directly to the toolbar + Blank button', () => {
      const { doc, groupId } = buildTableDoc();
      const docRef = { current: doc };
      const { container } = render(<TableHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);

      // "Tuesday" in row 3 col 1: cursor between "Tues" and "day" (doc pos 5), then focus moves directly to + Blank
      const cellEditor = placeCellCursor(container, 'c_r2c1', 5);
      const blankBtn = screen.getByRole('button', { name: /^\+ Blank$/i });
      act(() => {
        fireEvent.blur(cellEditor, { relatedTarget: blankBtn });
        blankBtn.focus();
      });
      expect(document.activeElement).toBe(blankBtn);
      fireEvent.click(blankBtn);

      expect(cellTemplates(docRef.current, groupId).c_r2c1).toMatch(/^Tues\{\{[a-zA-Z0-9_-]+\}\}day$/);
      expectNoTableIntegrityIssues(docRef.current);
    });

    it('falls back to appending after unrelated blur or multi-cell range selection (never replaces stale selection), and focuses new cells on toolbar + Row / + Col', async () => {
      const { doc, groupId } = buildTableDoc();
      const docRef = { current: doc };
      const { container } = render(<TableHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);

      // Highlight "Hall" in c_r1c3 ("Main Hall"), then click away onto Table Title
      const hallEditor = placeCellCursor(container, 'c_r1c3', { from: 6, to: 10 });
      const titleInput = screen.getByLabelText('Table Title');
      act(() => {
        fireEvent.blur(hallEditor, { relatedTarget: titleInput });
        titleInput.focus();
      });
      fireEvent.click(screen.getByRole('button', { name: /^\+ Blank$/i }));
      expect(cellTemplates(docRef.current, groupId).c_r1c3).toMatch(/^Main Hall \{\{[a-zA-Z0-9_-]+\}\}$/);

      // Highlight "Monday" in c_r1c1, then Shift+Click c_r1c2 (multi-cell selection) ->
      // floating Make blank disappears, Ctrl+Shift+B is inert, and + Blank appends without deleting "Monday"
      const mondayEditor = placeCellCursor(container, 'c_r1c1', { from: 1, to: 7 });
      expect(screen.getByRole('button', { name: 'Make blank' })).toBeInTheDocument();
      fireEvent.click(container.querySelector('[data-cell-id="c_r1c2"]')!, { shiftKey: true });
      expect(screen.queryByRole('button', { name: 'Make blank' })).toBeNull();
      act(() => {
        fireEvent.keyDown(mondayEditor, { key: 'B', ctrlKey: true, shiftKey: true });
      });
      expect(cellTemplates(docRef.current, groupId).c_r1c1).toBe('Monday');
      fireEvent.click(screen.getByRole('button', { name: /^\+ Blank$/i }));
      expect(cellTemplates(docRef.current, groupId).c_r1c1).toMatch(/^Monday \{\{[a-zA-Z0-9_-]+\}\}$/);

      // Direct keyboard Ctrl+Shift+B inside Row 3 Col 2 inserts right at cursor without Shift+Tabbing
      const lectureEditor = placeCellCursor(container, 'c_r2c2', 4);
      act(() => {
        fireEvent.keyDown(lectureEditor, { key: 'B', ctrlKey: true, shiftKey: true });
      });
      expect(cellTemplates(docRef.current, groupId).c_r2c2).toMatch(/^Lec\{\{[a-zA-Z0-9_-]+\}\}ture$/);

      // Toolbar + Row focuses the newly created row's first cell textbox just like hover-seam insertion
      fireEvent.click(screen.getByRole('button', { name: /^\+ Row$/i }));
      await waitFor(() => {
        const grp = getTableGroup(docRef.current, groupId);
        const insertedRow = grp.rows[3]!;
        const insertedCell = container.querySelector(`[data-cell-id="${insertedRow[0]!.cellId}"] [role="textbox"]`);
        expect(insertedCell).toHaveFocus();
      });
      expectNoTableIntegrityIssues(docRef.current);
    });

    it('falls back to appending when the active cell was selected without placing a cursor in it', () => {
      const { doc, groupId } = buildTableDoc();
      const docRef = { current: doc };
      const onTrackAction = vi.fn();
      const { container } = render(
        <TableHarness initialDoc={doc} groupId={groupId} docRef={docRef} onTrackAction={onTrackAction} />,
      );
      const before = cellTemplates(doc, groupId);

      // Another cell holds a real cursor first; its position must not leak into the newly active cell
      placeCellCursor(container, 'c_r2c2', 4);

      // Select row 2 col 1 by clicking the cell itself (its editor never receives focus)
      const targetCell = container.querySelector('[data-cell-id="c_r1c1"]') as HTMLElement;
      fireEvent.click(targetCell);
      expect(targetCell).toHaveAttribute('data-active', 'true');
      fireEvent.click(screen.getByRole('button', { name: /^\+ Blank$/i }));

      const after = cellTemplates(docRef.current, groupId);
      expect(after.c_r1c1).toMatch(/^Monday \{\{[a-zA-Z0-9_-]+\}\}$/);
      expect({ ...after, c_r1c1: before.c_r1c1 }).toEqual(before);
      expect(toast.info).toHaveBeenCalledWith('Inserted Q1');
      expect(onTrackAction).toHaveBeenCalledWith(
        'listeningV2StudioCompletionBlankInsert',
        expect.objectContaining({ taskType: 'table-completion', source: 'button' }),
      );
      expectNoTableIntegrityIssues(docRef.current);
    });
  });
});
