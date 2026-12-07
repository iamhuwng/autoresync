import React, { useState } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Editor } from '@tiptap/react';
import type {
  ListeningV2Document,
  ListeningV2FormCompletionGroup,
} from '../../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../../services/listening-v2/listeningV2Numbering.service';
import { validateListeningV2Document } from '../../../../services/listening-v2/listeningV2Validation.service';
import {
  createBlankListeningV2Document,
  createTaskGroupInDocument,
  nextStudioId,
  removeTemplateBlankFromDocument,
} from '../listeningV2StudioFactories';
import type { ListeningV2PatchOptions } from '../listeningV2Studio.types';
import { FormCompletionEditor } from './FormCompletionEditor';
import {
  commitPrimaryAnswerFromAudit,
  formatRemovedQuestionsToast,
} from './completionEditorHelpers';
import { toast } from '../../../modern';

vi.mock('../../../modern', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

function buildTwoRowFormDoc(): {
  doc: ListeningV2Document;
  groupId: string;
  i1: string;
  i2: string;
} {
  const base = createBlankListeningV2Document('Form Test');
  const created = createTaskGroupInDocument(base, 1, 'form-completion');
  const groupId = created.taskGroupId;
  const g = created.doc.taskGroups[groupId] as ListeningV2FormCompletionGroup;
  const i1 = g.interactionIds[0]!;
  const i2 = nextStudioId('int');

  const doc: ListeningV2Document = {
    ...created.doc,
    taskGroups: {
      ...created.doc.taskGroups,
      [groupId]: {
        ...g,
        instructions: 'Write ONE WORD ONLY for each answer.',
        wordLimitRule: 'one-word-only',
        formTitle: 'Library Card Application',
        rows: [
          { rowId: g.rows[0]!.rowId, label: 'Full Name', template: `Mr {{${i1}}}` },
          { rowId: nextStudioId('row'), label: 'Street Address', template: `14 {{${i2}}} Road` },
        ],
        interactionIds: [i1, i2],
      },
    },
    interactions: {
      ...created.doc.interactions,
      [i1]: {
        ...created.doc.interactions[i1]!,
        scoringRule: {
          acceptedAnswers: ['Harrison', 'Harrisson'],
          caseSensitive: false,
          allowThousandsNormalization: true,
        },
      },
      [i2]: {
        interactionId: i2,
        taskGroupId: groupId,
        partId: g.partId,
        scoringRule: {
          acceptedAnswers: ['the central library'],
          caseSensitive: false,
          allowThousandsNormalization: true,
        },
      },
    },
  };

  return { doc, groupId, i1, i2 };
}

interface HarnessProps {
  readonly initialDoc: ListeningV2Document;
  readonly groupId: string;
  readonly editingLocked?: boolean;
  readonly onFindInTranscript?: (query: string) => void;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly onPatchSpy?: (options?: ListeningV2PatchOptions) => void;
  readonly docRef?: React.MutableRefObject<ListeningV2Document>;
}

const FormHarness: React.FC<HarnessProps> = ({
  initialDoc,
  groupId,
  editingLocked = false,
  onFindInTranscript,
  onTrackAction,
  onPatchSpy,
  docRef,
}) => {
  const [doc, setDoc] = useState<ListeningV2Document>(initialDoc);
  if (docRef) docRef.current = doc;
  const numbering = deriveListeningV2Numbers(doc);
  const group = doc.taskGroups[groupId] as ListeningV2FormCompletionGroup;

  return (
    <FormCompletionEditor
      doc={doc}
      group={group}
      numbering={numbering}
      localIssues={[]}
      editingLocked={editingLocked}
      onFindInTranscript={onFindInTranscript}
      onTrackAction={onTrackAction}
      onPatchDocument={(updater, options) => {
        if (editingLocked) return false;
        onPatchSpy?.(options);
        setDoc((prev) => {
          const next = updater(prev);
          if (docRef) docRef.current = next;
          return next;
        });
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

/** Tiptap stores its editor on the contenteditable DOM node, so tests can place an exact cursor. */
function getFieldEditor(name: string): { el: HTMLElement; editor: Editor } {
  const el = screen.getByRole('textbox', { name }) as HTMLElement & { editor?: Editor };
  if (!el.editor) throw new Error(`No Tiptap editor attached to "${name}"`);
  return { el, editor: el.editor };
}

/** Focuses a row field the way a click/Tab would, then places the cursor or selection. */
function placeCursor(name: string, selection: number | { from: number; to: number }): HTMLElement {
  const { el, editor } = getFieldEditor(name);
  act(() => {
    el.focus();
  });
  act(() => {
    editor.commands.setTextSelection(selection);
  });
  return el;
}

function getFormGroup(doc: ListeningV2Document, groupId: string): ListeningV2FormCompletionGroup {
  return doc.taskGroups[groupId] as ListeningV2FormCompletionGroup;
}

const TEMPLATE_INTEGRITY_CODES = new Set([
  'orphan-group-interaction',
  'unresolved-template-token',
  'duplicate-template-token',
]);

function expectNoTemplateIntegrityIssues(doc: ListeningV2Document) {
  const bad = validateListeningV2Document(doc).issues.filter((issue) => TEMPLATE_INTEGRITY_CODES.has(issue.code));
  expect(bad).toEqual([]);
}

/** Two-row form whose blanks live in Column 1 (`label`) instead of Column 2 (`template`). */
function buildLabelBlankFormDoc() {
  const built = buildTwoRowFormDoc();
  const g = getFormGroup(built.doc, built.groupId);
  const doc: ListeningV2Document = {
    ...built.doc,
    taskGroups: {
      ...built.doc.taskGroups,
      [built.groupId]: {
        ...g,
        wordLimitRule: 'three-words-only',
        rows: [
          { rowId: g.rows[0]!.rowId, label: `Name {{${built.i1}}}`, template: 'Mr' },
          { rowId: g.rows[1]!.rowId, label: `{{${built.i2}}} address`, template: '14 Road' },
        ],
      },
    },
  };
  return { ...built, doc };
}

describe('FormCompletionEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('formats removed question toast ranges and preserves synonyms on audit commit', () => {
    expect(formatRemovedQuestionsToast([7])).toBe('Removed Q7 · Ctrl+Z to undo');
    expect(formatRemovedQuestionsToast([7, 9])).toBe('Removed Q7, Q9 · Ctrl+Z to undo');
    expect(formatRemovedQuestionsToast([7, 8])).toBe('Removed Q7–8 · Ctrl+Z to undo');
    expect(formatRemovedQuestionsToast([8, 7, 10, 11, 12])).toBe(
      'Removed Q7–8, Q10–12 · Ctrl+Z to undo',
    );

    const { doc, groupId, i1 } = buildTwoRowFormDoc();
    const updated = commitPrimaryAnswerFromAudit(doc, groupId, i1, 'Henderson');
    expect(updated.interactions[i1]!.scoringRule.acceptedAnswers).toEqual([
      'Henderson',
      'Harrisson',
    ]);

    // Clearing primary promotes first non-empty synonym
    const promoted = commitPrimaryAnswerFromAudit(updated, groupId, i1, '   ');
    expect(promoted.interactions[i1]!.scoringRule.acceptedAnswers).toEqual(['Harrisson']);

    // Ownership guard: foreign groupId cannot overwrite i1
    const foreignAttempt = commitPrimaryAnswerFromAudit(updated, 'grp_other', i1, 'Hacked');
    expect(foreignAttempt.interactions[i1]!.scoringRule.acceptedAnswers).toEqual([
      'Henderson',
      'Harrisson',
    ]);
  });

  it('renders zero raw {{id}} tokens and displays inline blank pills with Q# and answer previews', async () => {
    const { doc, groupId } = buildTwoRowFormDoc();
    const { container } = render(<FormHarness initialDoc={doc} groupId={groupId} />);

    expect(await screen.findByRole('button', { name: /Q1 blank, answer Harrison/i })).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: /Q2 blank, answer the central library/i }),
    ).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\{\{[^}]+\}\}/);
    expect(screen.getByRole('textbox', { name: 'Form Title' })).toHaveTextContent('Library Card Application');
  });

  it('persists rich formatting in the form title through the selection toolbar', () => {
    const { doc, groupId } = buildTwoRowFormDoc();
    const docRef = { current: doc };
    render(<FormHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);

    const title = screen.getByRole('textbox', { name: 'Form Title' }) as HTMLElement & { editor: Editor };
    act(() => {
      title.focus();
      title.editor.commands.selectAll();
    });
    expect(screen.queryByRole('button', { name: 'Make blank' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Italic' }));
    expect(getFormGroup(docRef.current, groupId).formTitle).toBe('<em>Library Card Application</em>');
  });

  it('appends a blank via + Blank button, renumbers in visual order, and reorders rows cleanly', async () => {
    const { doc, groupId, i1, i2 } = buildTwoRowFormDoc();
    const docRef = { current: doc };

    render(<FormHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);
    await screen.findByRole('button', { name: /Q1 blank, answer Harrison/i });

    // Click + Blank on Row 1 -> inserts a new blank between Q1 and the former Q2 (which becomes Q3)
    fireEvent.click(screen.getByRole('button', { name: /Insert blank in row 1/i }));

    await waitFor(() => {
      const grp = docRef.current.taskGroups[groupId] as ListeningV2FormCompletionGroup;
      expect(grp.interactionIds).toHaveLength(3);
      expect(grp.interactionIds[0]).toBe(i1);
      expect(grp.interactionIds[2]).toBe(i2);
    });
    expect(toast.info).toHaveBeenCalledWith('Inserted Q2');

    // Move Row 2 up -> Row 2's blank (i2) becomes Q1
    fireEvent.click(screen.getByRole('button', { name: /Move row 2 up/i }));

    await waitFor(() => {
      const grp = docRef.current.taskGroups[groupId] as ListeningV2FormCompletionGroup;
      expect(grp.rows[0]!.label).toBe('Street Address');
      expect(grp.interactionIds[0]).toBe(i2);
      expect(grp.interactionIds[1]).toBe(i1);
    });
    expect(
      await screen.findByRole('button', { name: /Q1 blank, answer the central library/i }),
    ).toBeInTheDocument();
  });

  it('opens BlankKeyPopover on pill click, supports Trim / Raise limit, Find in transcript, and Remove blank with toast', async () => {
    const { doc, groupId, i2 } = buildTwoRowFormDoc();
    const docRef = { current: doc };
    const onFindInTranscript = vi.fn();

    render(
      <FormHarness
        initialDoc={doc}
        groupId={groupId}
        docRef={docRef}
        onFindInTranscript={onFindInTranscript}
      />,
    );

    const q2Pill = await screen.findByRole('button', {
      name: /Q2 blank, answer the central library/i,
    });
    fireEvent.click(q2Pill);

    const dialog = screen.getByRole('dialog', { name: /Q2 answer key/i });
    expect(dialog).toBeInTheDocument();

    // 1-click Raise limit updates wordLimitRule + instructions
    fireEvent.click(
      within(dialog).getByRole('button', {
        name: /Raise limit to Write NO MORE THAN THREE WORDS/i,
      }),
    );
    await waitFor(() => {
      const grp = docRef.current.taskGroups[groupId] as ListeningV2FormCompletionGroup;
      expect(grp.wordLimitRule).toBe('three-words-only');
    });

    // Edit primary answer inside popover
    const primaryInput = within(dialog).getByLabelText(/Primary accepted answer/i);
    fireEvent.change(primaryInput, { target: { value: 'Station' } });
    await waitFor(() => {
      expect(docRef.current.interactions[i2]!.scoringRule.acceptedAnswers[0]).toBe('Station');
    });

    // Find in transcript closes the popover (so the transcript drawer owns focus) and passes the query
    fireEvent.click(within(dialog).getByRole('button', { name: /Find in transcript/i }));
    expect(onFindInTranscript).toHaveBeenCalledWith('Station');
    expect(screen.queryByRole('dialog', { name: /Q2 answer key/i })).not.toBeInTheDocument();

    // Re-open Q2 pill and Remove blank -> removes token + interaction and announces Q2
    fireEvent.click(await screen.findByRole('button', { name: /Q2 blank, answer Station/i }));
    const reopenedDialog = screen.getByRole('dialog', { name: /Q2 answer key/i });
    fireEvent.click(within(reopenedDialog).getByRole('button', { name: /Remove blank/i }));
    await waitFor(() => {
      const grp = docRef.current.taskGroups[groupId] as ListeningV2FormCompletionGroup;
      expect(grp.interactionIds).not.toContain(i2);
      expect(docRef.current.interactions[i2]).toBeUndefined();
    });
    expect(toast.info).toHaveBeenCalledWith('Removed Q2 · Ctrl+Z to undo');
  });

  it('supports GroupKeysAuditTable with Form row.label context and preserves synonyms on edit', async () => {
    const { doc, groupId, i1 } = buildTwoRowFormDoc();
    const docRef = { current: doc };

    render(<FormHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);

    // Open collapsible audit table
    fireEvent.click(screen.getByRole('button', { name: /Keys \(2\)/i }));

    const table = screen.getByRole('table');
    expect(within(table).getByText('Full Name')).toBeInTheDocument();
    expect(within(table).getByText('Street Address')).toBeInTheDocument();

    const q1Input = within(table).getByLabelText(/Q1 answer key/i);
    fireEvent.focus(q1Input);
    fireEvent.change(q1Input, { target: { value: 'Harris' } });
    fireEvent.blur(q1Input);

    await waitFor(() => {
      expect(docRef.current.interactions[i1]!.scoringRule.acceptedAnswers).toEqual([
        'Harris',
        'Harrisson',
      ]);
    });

    // Clicking Q1 in audit table opens BlankKeyPopover
    fireEvent.click(within(table).getByRole('button', { name: 'Q1' }));
    expect(screen.getByRole('dialog', { name: /Q1 answer key/i })).toBeInTheDocument();
  });

  it('prunes orphaned interactions and announces removed Q# when removing a form row', async () => {
    const { doc, groupId, i2 } = buildTwoRowFormDoc();
    const docRef = { current: doc };

    render(<FormHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);
    await screen.findByRole('button', { name: /Q2 blank/i });

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /Remove row 2/i }));
    });

    await waitFor(() => {
      const grp = docRef.current.taskGroups[groupId] as ListeningV2FormCompletionGroup;
      expect(grp.rows).toHaveLength(1);
      expect(grp.interactionIds).not.toContain(i2);
      expect(docRef.current.interactions[i2]).toBeUndefined();
    });
    expect(toast.info).toHaveBeenCalledWith('Removed Q2 · Ctrl+Z to undo');
  });

  it('adds a new row via + Add row and disables controls when editingLocked is true', async () => {
    const { doc, groupId } = buildTwoRowFormDoc();
    const docRef = { current: doc };

    const { rerender } = render(
      <FormHarness initialDoc={doc} groupId={groupId} docRef={docRef} editingLocked={false} />,
    );
    await screen.findByRole('button', { name: /Q1 blank/i });

    fireEvent.click(screen.getByRole('button', { name: /\+ Add row/i }));
    await waitFor(() => {
      const grp = docRef.current.taskGroups[groupId] as ListeningV2FormCompletionGroup;
      expect(grp.rows).toHaveLength(3);
      expect(screen.getByRole('textbox', { name: 'Row 3 label' })).toHaveFocus();
    });

    rerender(
      <FormHarness initialDoc={docRef.current} groupId={groupId} docRef={docRef} editingLocked />,
    );
    expect(screen.getByRole('button', { name: /\+ Add row/i })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'Form Title' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('removes spaced {{ id }} placeholders cleanly and renders unregistered tokens as unresolved pills without raw braces', async () => {
    const { doc, groupId, i1, i2 } = buildTwoRowFormDoc();
    const g = doc.taskGroups[groupId] as ListeningV2FormCompletionGroup;
    const spacedAndMalformedDoc: ListeningV2Document = {
      ...doc,
      taskGroups: {
        ...doc.taskGroups,
        [groupId]: {
          ...g,
          rows: [
            { rowId: g.rows[0]!.rowId, label: 'Full Name', template: `Mr {{${i1}}} {{orphan_xyz}}` },
            { rowId: g.rows[1]!.rowId, label: 'Street Address', template: `14 {{ ${i2} }} Road` },
          ],
        },
      },
    };
    const docRef = { current: spacedAndMalformedDoc };

    const { container } = render(
      <FormHarness initialDoc={spacedAndMalformedDoc} groupId={groupId} docRef={docRef} />,
    );

    // Zero raw {{...}} tokens rendered even for unregistered placeholder {{orphan_xyz}}
    expect(await screen.findByRole('button', { name: /Q\? blank/i })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\{\{[^}]+\}\}/);

    // Clicking spaced {{ i2 }} pill and removing it strips the token and interaction cleanly
    fireEvent.click(
      await screen.findByRole('button', { name: /Q2 blank, answer the central library/i }),
    );
    const dialog = screen.getByRole('dialog', { name: /Q2 answer key/i });
    fireEvent.click(within(dialog).getByRole('button', { name: /Remove blank/i }));

    await waitFor(() => {
      const grp = docRef.current.taskGroups[groupId] as ListeningV2FormCompletionGroup;
      expect(grp.interactionIds).not.toContain(i2);
      expect(grp.rows[1]!.template).toBe('14 Road');
      expect(docRef.current.interactions[i2]).toBeUndefined();
    });
    expect(toast.info).toHaveBeenCalledWith('Removed Q2 · Ctrl+Z to undo');
  });

  it('blocks foreign-group placeholder pills from opening or overwriting another group key, preserves unrelated row whitespace, and aligns pill tone with validator', async () => {
    const { doc: formDoc, groupId: formGroupId, i1, i2 } = buildTwoRowFormDoc();
    const withSent = createTaskGroupInDocument(formDoc, 1, 'sentence-completion');
    const sentGroupId = withSent.taskGroupId;
    const sentId = withSent.doc.taskGroups[sentGroupId]!.interactionIds[0]!;
    const formGroup = withSent.doc.taskGroups[formGroupId] as ListeningV2FormCompletionGroup;

    const mixedDoc: ListeningV2Document = {
      ...withSent.doc,
      taskGroups: {
        ...withSent.doc.taskGroups,
        [formGroupId]: {
          ...formGroup,
          rows: [
            { rowId: formGroup.rows[0]!.rowId, label: 'Full Name', template: `Mr {{${i1}}} {{${sentId}}}` },
            { rowId: formGroup.rows[1]!.rowId, label: 'Street Address', template: `North  Hall {{${i2}}}` },
          ],
        },
      },
      interactions: {
        ...withSent.doc.interactions,
        [sentId]: {
          ...withSent.doc.interactions[sentId]!,
          scoringRule: { acceptedAnswers: ['original-sentence-key'] },
        },
        [i2]: {
          ...withSent.doc.interactions[i2]!,
          // Empty primary + violating synonym should show word-limit (matching validator), NOT missing-key
          scoringRule: { acceptedAnswers: ['', 'central library'] },
        },
      },
    };

    const docRef = { current: mixedDoc };
    render(<FormHarness initialDoc={mixedDoc} groupId={formGroupId} docRef={docRef} />);

    // Clicking the foreign Q? pill must NOT open a popover or touch the Sentence interaction
    const foreignPill = await screen.findByRole('button', { name: /Q\? blank/i });
    fireEvent.click(foreignPill);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(toast.warning).toHaveBeenCalled();
    expect(docRef.current.interactions[sentId]!.scoringRule.acceptedAnswers).toEqual(['original-sentence-key']);

    // Pill tone for ['', 'central library'] under one-word-only matches validator ('word-limit')
    const q2Pill = await screen.findByRole('button', { name: /Q2 blank, answer central library/i });
    expect(q2Pill).toHaveAttribute('data-tone', 'word-limit');

    // removeTemplateBlankFromDocument preserves double space in unrelated rows verbatim
    const cleaned = removeTemplateBlankFromDocument(mixedDoc, formGroupId, i1);
    const cleanedForm = cleaned.taskGroups[formGroupId] as ListeningV2FormCompletionGroup;
    expect(cleanedForm.rows[1]!.template).toBe(`North  Hall {{${i2}}}`);

    // Empty task group triggers typed empty-task-group blocker even when another group is populated
    const emptiedDoc: ListeningV2Document = {
      ...mixedDoc,
      taskGroups: {
        ...mixedDoc.taskGroups,
        [formGroupId]: { ...formGroup, rows: [{ rowId: 'r1', label: 'Empty', template: 'No blanks' }], interactionIds: [] },
      },
    };
    const report = validateListeningV2Document(emptiedDoc);
    expect(report.blockers.some((b) => b.code === 'empty-task-group' && b.taskGroupId === formGroupId)).toBe(true);
  });

  it('tracks word-limit Raise repair with success toast and disables audit Q link while editingLocked', async () => {
    const { doc, groupId } = buildTwoRowFormDoc();
    const docRef = { current: doc };
    const onTrackAction = vi.fn();

    const { rerender } = render(
      <FormHarness
        initialDoc={doc}
        groupId={groupId}
        docRef={docRef}
        onTrackAction={onTrackAction}
        editingLocked={false}
      />,
    );

    const q2Pill = await screen.findByRole('button', { name: /Q2 blank, answer the central library/i });
    fireEvent.click(q2Pill);
    const dialog = screen.getByRole('dialog', { name: /Q2 answer key/i });
    fireEvent.click(within(dialog).getByRole('button', { name: /Raise limit to/i }));

    expect(onTrackAction).toHaveBeenCalledWith(
      'listeningV2StudioWordLimitRepair',
      expect.objectContaining({ strategy: 'raise-limit', taskGroupId: groupId }),
    );
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('Raised group word limit'));

    // Locking closes popover and disables audit table Q button
    fireEvent.click(screen.getByRole('button', { name: /Keys \(2\)/i }));
    rerender(
      <FormHarness
        initialDoc={docRef.current}
        groupId={groupId}
        docRef={docRef}
        onTrackAction={onTrackAction}
        editingLocked
      />,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Q1' })).toBeDisabled();
  });

  it('inserts a form row before row 1 or between existing rows via hover seams and hides seams when locked', async () => {
    const { doc, groupId } = buildTwoRowFormDoc();
    const docRef = { current: doc };
    const onTrackAction = vi.fn();

    const { rerender } = render(
      <FormHarness
        initialDoc={doc}
        groupId={groupId}
        docRef={docRef}
        onTrackAction={onTrackAction}
      />,
    );
    await screen.findByRole('button', { name: /Q1 blank/i });

    // Insert between Row 1 ("Full Name") and Row 2 ("Street Address")
    fireEvent.click(screen.getByRole('button', { name: /Insert row between row 1 and row 2/i }));
    await waitFor(() => {
      const grp = docRef.current.taskGroups[groupId] as ListeningV2FormCompletionGroup;
      expect(grp.rows).toHaveLength(3);
      expect(grp.rows.map((r) => r.label)).toEqual(['Full Name', '', 'Street Address']);
    });
    expect(toast.info).toHaveBeenCalledWith('Added form row');
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Row 2 label' })).toHaveFocus());

    // Insert before Row 1
    fireEvent.click(screen.getByRole('button', { name: /Insert row before row 1/i }));
    await waitFor(() => {
      const grp = docRef.current.taskGroups[groupId] as ListeningV2FormCompletionGroup;
      expect(grp.rows).toHaveLength(4);
      expect(grp.rows.map((r) => r.label)).toEqual(['', 'Full Name', '', 'Street Address']);
    });
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Row 1 label' })).toHaveFocus());

    // Locking hides insertion seams
    rerender(
      <FormHarness
        initialDoc={docRef.current}
        groupId={groupId}
        docRef={docRef}
        editingLocked
      />,
    );
    expect(screen.queryByRole('button', { name: /Insert row before row 1/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Insert row between/i })).toBeNull();
  });

  describe('cursor-aware + Blank in Column 1 (label) and Column 2 (value)', () => {
    it('inserts a blank at the remembered cursor in Column 1 and numbers it before the same row Column 2 blank', async () => {
      const { doc, groupId, i1, i2 } = buildTwoRowFormDoc();
      const docRef = { current: doc };
      const onTrackAction = vi.fn();
      const { container } = render(
        <FormHarness initialDoc={doc} groupId={groupId} docRef={docRef} onTrackAction={onTrackAction} />,
      );
      await screen.findByRole('button', { name: /Q1 blank, answer Harrison/i });

      // Cursor between "Full " and "Name" (doc pos 6), then keyboard-Tab away to the row button
      const labelEl = placeCursor('Row 1 label', 6);
      const blankBtn = screen.getByRole('button', { name: /Insert blank in row 1/i });
      act(() => {
        blankBtn.focus();
      });
      expect(document.activeElement).not.toBe(labelEl);
      fireEvent.click(blankBtn);

      await waitFor(() => {
        expect(getFormGroup(docRef.current, groupId).interactionIds).toHaveLength(3);
      });
      const grp = getFormGroup(docRef.current, groupId);
      const match = /^Full \{\{([a-zA-Z0-9_-]+)\}\}Name$/.exec(grp.rows[0]!.label);
      expect(match).not.toBeNull();
      const newId = match![1]!;
      expect(grp.rows[0]!.template).toBe(`Mr {{${i1}}}`);
      expect(grp.rows[1]).toEqual(doc.taskGroups[groupId] && getFormGroup(doc, groupId).rows[1]);

      // Visual reading order: row 1 label -> row 1 value -> row 2
      expect(grp.interactionIds).toEqual([newId, i1, i2]);
      const numbers = deriveListeningV2Numbers(docRef.current).byInteractionId;
      expect(numbers[newId]!.displayRange).toBe('1');
      expect(numbers[i1]!.displayRange).toBe('2');
      expect(numbers[i2]!.displayRange).toBe('3');
      expect(docRef.current.interactions[newId]).toMatchObject({ taskGroupId: groupId, interactionId: newId });
      expect(toast.info).toHaveBeenCalledWith('Inserted Q1');
      expect(onTrackAction).toHaveBeenCalledWith(
        'listeningV2StudioCompletionBlankInsert',
        expect.objectContaining({ taskType: 'form-completion', source: 'button' }),
      );
      expectNoTemplateIntegrityIssues(docRef.current);

      // The label column renders a real pill (never a raw token) and the old Q1 is now Q2
      const labelPill = await within(screen.getByRole('textbox', { name: 'Row 1 label' })).findByRole('button', {
        name: /Q1 blank/i,
      });
      expect(labelPill).toBeInTheDocument();
      expect(await screen.findByRole('button', { name: /Q2 blank, answer Harrison/i })).toBeInTheDocument();
      expect(container.textContent).not.toMatch(/\{\{[^}]+\}\}/);
    });

    it('inserts mid-text at the cursor and replaces selected text with a seeded blank in Column 2 without stealing focus', async () => {
      const { doc, groupId, i1, i2 } = buildTwoRowFormDoc();
      const docRef = { current: doc };
      render(<FormHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);
      await screen.findByRole('button', { name: /Q2 blank, answer the central library/i });

      // Row 2 value is "14 [Q2] Road": cursor between "Ro" and "ad" (doc pos 8)
      const valueEl = placeCursor('Row 2 value', 8);
      const row2Btn = screen.getByRole('button', { name: /Insert blank in row 2/i });
      // mousedown is cancelled so the click cannot blur the editor or collapse its selection
      expect(fireEvent.mouseDown(row2Btn)).toBe(false);
      expect(document.activeElement).toBe(valueEl);
      fireEvent.click(row2Btn);

      await waitFor(() => {
        expect(getFormGroup(docRef.current, groupId).interactionIds).toHaveLength(3);
      });
      let grp = getFormGroup(docRef.current, groupId);
      const midMatch = new RegExp(`^14 \\{\\{${i2}\\}\\} Ro\\{\\{([a-zA-Z0-9_-]+)\\}\\}ad$`).exec(grp.rows[1]!.template);
      expect(midMatch).not.toBeNull();
      const midId = midMatch![1]!;
      expect(grp.rows[1]!.label).toBe('Street Address');
      expect(grp.interactionIds).toEqual([i1, i2, midId]);
      expect(toast.info).toHaveBeenCalledWith('Inserted Q3');

      // Row 1 value is "Mr [Q1]": select "Mr" (doc pos 1..3) and convert it into a seeded blank
      placeCursor('Row 1 value', { from: 1, to: 3 });
      const row1Btn = screen.getByRole('button', { name: /Insert blank in row 1/i });
      expect(fireEvent.mouseDown(row1Btn)).toBe(false);
      fireEvent.click(row1Btn);

      await waitFor(() => {
        expect(getFormGroup(docRef.current, groupId).interactionIds).toHaveLength(4);
      });
      grp = getFormGroup(docRef.current, groupId);
      const seededMatch = new RegExp(`^\\{\\{([a-zA-Z0-9_-]+)\\}\\} \\{\\{${i1}\\}\\}$`).exec(grp.rows[0]!.template);
      expect(seededMatch).not.toBeNull();
      const seededId = seededMatch![1]!;
      expect(grp.rows[0]!.label).toBe('Full Name');
      expect(grp.interactionIds).toEqual([seededId, i1, i2, midId]);
      expect(docRef.current.interactions[seededId]!.scoringRule.acceptedAnswers).toEqual(['Mr']);
      expect(toast.info).toHaveBeenCalledWith('Inserted Q1');
      expectNoTemplateIntegrityIssues(docRef.current);
    });

    it('routes + Blank to the last-active column of its own row only', async () => {
      const { doc, groupId, i1, i2 } = buildTwoRowFormDoc();
      const docRef = { current: doc };
      render(<FormHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);
      await screen.findByRole('button', { name: /Q1 blank, answer Harrison/i });

      // Row 1: the label held the cursor first, then the value column became the active field
      placeCursor('Row 1 label', 1);
      placeCursor('Row 1 value', 1);
      fireEvent.click(screen.getByRole('button', { name: /Insert blank in row 1/i }));
      await waitFor(() => {
        expect(getFormGroup(docRef.current, groupId).interactionIds).toHaveLength(3);
      });
      let grp = getFormGroup(docRef.current, groupId);
      expect(grp.rows[0]!.label).toBe('Full Name');
      expect(grp.rows[0]!.template).toMatch(new RegExp(`^\\{\\{[a-zA-Z0-9_-]+\\}\\}Mr \\{\\{${i1}\\}\\}$`));

      // Row 2 never held the cursor, so row 1's focus must not leak: append to row 2's value column
      fireEvent.click(screen.getByRole('button', { name: /Insert blank in row 2/i }));
      await waitFor(() => {
        expect(getFormGroup(docRef.current, groupId).interactionIds).toHaveLength(4);
      });
      grp = getFormGroup(docRef.current, groupId);
      expect(grp.rows[1]!.label).toBe('Street Address');
      expect(grp.rows[1]!.template).toMatch(new RegExp(`^14 \\{\\{${i2}\\}\\} Road \\{\\{[a-zA-Z0-9_-]+\\}\\}$`));
    });

    it('does not replace a stale Column 1 selection after clicking away, and supports direct Ctrl+Shift+B in Column 1', async () => {
      const { doc, groupId, i1 } = buildTwoRowFormDoc();
      const docRef = { current: doc };
      render(<FormHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);
      await screen.findByRole('button', { name: /Q1 blank, answer Harrison/i });

      // Highlight "Name" in Row 1 Column 1, then click away onto Form Title (clearing active cursor)
      const labelEl = placeCursor('Row 1 label', { from: 6, to: 10 });
      const titleInput = screen.getByLabelText('Form Title');
      act(() => {
        fireEvent.blur(labelEl, { relatedTarget: titleInput });
        titleInput.focus();
      });

      // Clicking Row 1 + Blank must NOT replace stale "Name" in Column 1 — it falls back to appending to Column 2
      fireEvent.click(screen.getByRole('button', { name: /Insert blank in row 1/i }));
      await waitFor(() => {
        expect(getFormGroup(docRef.current, groupId).interactionIds).toHaveLength(3);
      });
      let grp = getFormGroup(docRef.current, groupId);
      expect(grp.rows[0]!.label).toBe('Full Name');
      expect(grp.rows[0]!.template).toMatch(new RegExp(`^Mr \\{\\{${i1}\\}\\} \\{\\{[a-zA-Z0-9_-]+\\}\\}$`));

      // Direct keyboard Ctrl+Shift+B inserts at the collapsed caret inside Column 1 without Tabbing through Column 2
      placeCursor('Row 1 label', 5);
      act(() => {
        fireEvent.keyDown(labelEl, { key: 'B', ctrlKey: true, shiftKey: true });
      });
      await waitFor(() => {
        expect(getFormGroup(docRef.current, groupId).interactionIds).toHaveLength(4);
      });
      grp = getFormGroup(docRef.current, groupId);
      expect(grp.rows[0]!.label).toMatch(/^Full\{\{[a-zA-Z0-9_-]+\}\} Name$/);
      expectNoTemplateIntegrityIssues(docRef.current);
    });

    it('falls back to appending at the end of Column 2 when neither column was focused, and stays inert when locked', async () => {
      const { doc, groupId, i1, i2 } = buildTwoRowFormDoc();
      const docRef = { current: doc };
      const onTrackAction = vi.fn();
      const { rerender } = render(
        <FormHarness initialDoc={doc} groupId={groupId} docRef={docRef} onTrackAction={onTrackAction} />,
      );
      await screen.findByRole('button', { name: /Q1 blank, answer Harrison/i });

      fireEvent.click(screen.getByRole('button', { name: /Insert blank in row 1/i }));
      await waitFor(() => {
        expect(getFormGroup(docRef.current, groupId).interactionIds).toHaveLength(3);
      });
      const grp = getFormGroup(docRef.current, groupId);
      const appended = new RegExp(`^Mr \\{\\{${i1}\\}\\} \\{\\{([a-zA-Z0-9_-]+)\\}\\}$`).exec(grp.rows[0]!.template);
      expect(appended).not.toBeNull();
      expect(grp.rows[0]!.label).toBe('Full Name');
      expect(grp.interactionIds).toEqual([i1, appended![1]!, i2]);
      expect(toast.info).toHaveBeenCalledWith('Inserted Q2');
      expect(onTrackAction).toHaveBeenCalledWith(
        'listeningV2StudioCompletionBlankInsert',
        expect.objectContaining({ taskType: 'form-completion', source: 'button' }),
      );

      // Locked: both columns become read-only and + Blank is disabled
      const lockedDoc = docRef.current;
      rerender(<FormHarness initialDoc={lockedDoc} groupId={groupId} docRef={docRef} editingLocked />);
      expect(screen.getByRole('button', { name: /Insert blank in row 1/i })).toBeDisabled();
      await waitFor(() => {
        expect(screen.getByRole('textbox', { name: 'Row 1 label' })).toHaveAttribute('contenteditable', 'false');
      });
      expect(screen.getByRole('textbox', { name: 'Row 1 value' })).toHaveAttribute('contenteditable', 'false');
      fireEvent.click(screen.getByRole('button', { name: /Insert blank in row 1/i }));
      expect(docRef.current).toBe(lockedDoc);
    });

    it('keeps plain-string labels editable with zero migration and never emits a change on mount', async () => {
      const { doc, groupId } = buildTwoRowFormDoc();
      const docRef = { current: doc };
      const onPatchSpy = vi.fn();
      render(<FormHarness initialDoc={doc} groupId={groupId} docRef={docRef} onPatchSpy={onPatchSpy} />);
      await screen.findByRole('button', { name: /Q1 blank, answer Harrison/i });

      const { editor } = getFieldEditor('Row 1 label');
      expect(editor.getText()).toBe('Full Name');
      expect(onPatchSpy).not.toHaveBeenCalled();
      expect(docRef.current).toBe(doc);

      // Typing plain text in Column 1 is a coalesced label edit that touches no interactions
      act(() => {
        const end = editor.state.doc.content.size - 1;
        editor.view.dispatch(editor.state.tr.insertText(' (as on ID)', end, end));
      });
      await waitFor(() => {
        expect(getFormGroup(docRef.current, groupId).rows[0]!.label).toBe('Full Name (as on ID)');
      });
      expect(onPatchSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ label: 'Edited form row label' }),
      );
      expect(getFormGroup(docRef.current, groupId).interactionIds).toEqual(
        getFormGroup(doc, groupId).interactionIds,
      );
      expect(docRef.current.interactions).toEqual(doc.interactions);
    });

    it('validates, audits, removes, and prunes blanks that live in Column 1', async () => {
      const { doc, groupId, i1, i2 } = buildLabelBlankFormDoc();
      const docRef = { current: doc };
      const onTrackAction = vi.fn();
      const { container } = render(
        <FormHarness initialDoc={doc} groupId={groupId} docRef={docRef} onTrackAction={onTrackAction} />,
      );

      // Label blanks are first-class: numbered, keyed, valid, and never shown as raw tokens
      const q1Pill = await within(screen.getByRole('textbox', { name: 'Row 1 label' })).findByRole('button', {
        name: /Q1 blank, answer Harrison/i,
      });
      await within(screen.getByRole('textbox', { name: 'Row 2 label' })).findByRole('button', {
        name: /Q2 blank, answer the central library/i,
      });
      expect(container.textContent).not.toMatch(/\{\{[^}]+\}\}/);
      expectNoTemplateIntegrityIssues(doc);
      const groupIssues = validateListeningV2Document(doc).issues.filter(
        (issue) => issue.taskGroupId === groupId || issue.interactionId === i1 || issue.interactionId === i2,
      );
      expect(groupIssues.filter((issue) => issue.severity === 'blocker')).toEqual([]);

      // Audit table context shows the label with ___ placeholders instead of raw tokens
      fireEvent.click(screen.getByRole('button', { name: /Keys \(2\)/i }));
      const table = screen.getByRole('table');
      expect(within(table).getByText('Name ___')).toBeInTheDocument();
      expect(within(table).getByText('___ address')).toBeInTheDocument();

      // Remove the Column 1 blank through the same popover flow as Column 2
      fireEvent.click(q1Pill);
      const dialog = screen.getByRole('dialog', { name: /Q1 answer key/i });
      fireEvent.click(within(dialog).getByRole('button', { name: /Remove blank/i }));
      await waitFor(() => {
        expect(docRef.current.interactions[i1]).toBeUndefined();
      });
      let grp = getFormGroup(docRef.current, groupId);
      expect(grp.interactionIds).toEqual([i2]);
      expect(grp.rows[0]!.label.trim()).toBe('Name');
      expect(grp.rows[0]!.template).toBe('Mr');
      expect(toast.info).toHaveBeenCalledWith('Removed Q1 · Ctrl+Z to undo');
      expect(onTrackAction).toHaveBeenCalledWith(
        'listeningV2StudioCompletionBlankRemove',
        expect.objectContaining({ taskType: 'form-completion' }),
      );

      // Deleting the remaining Column 1 pill by editing the label prunes its interaction too
      vi.mocked(toast.info).mockClear();
      const { editor } = getFieldEditor('Row 2 label');
      let blankPos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'blank') blankPos = pos;
      });
      expect(blankPos).toBeGreaterThan(0);
      act(() => {
        editor.view.dispatch(editor.state.tr.delete(blankPos, blankPos + 1));
      });
      await waitFor(() => {
        expect(docRef.current.interactions[i2]).toBeUndefined();
      });
      grp = getFormGroup(docRef.current, groupId);
      expect(grp.interactionIds).toEqual([]);
      expect(grp.rows[1]!.label.trim()).toBe('address');
      expect(toast.info).toHaveBeenCalledWith('Removed Q1 · Ctrl+Z to undo');
      expectNoTemplateIntegrityIssues(docRef.current);
    });
  });
});
