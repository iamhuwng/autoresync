import React, { useRef, useState } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Editor } from '@tiptap/react';
import type {
  ListeningV2Document,
  ListeningV2NoteCompletionGroup,
} from '../../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../../services/listening-v2/listeningV2Numbering.service';
import {
  createBlankListeningV2Document,
  createTaskGroupInDocument,
  nextStudioId,
} from '../listeningV2StudioFactories';
import { NoteCompletionEditor } from './NoteCompletionEditor';
import type { ListeningV2PatchDocumentFn } from '../listeningV2Studio.types';
import { toast } from '../../../modern';

vi.mock('../../../modern', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

function buildNoteDoc() {
  const base = createBlankListeningV2Document('Note Test');
  const created = createTaskGroupInDocument(base, 1, 'note-completion');
  const groupId = created.taskGroupId;
  const g = created.doc.taskGroups[groupId] as ListeningV2NoteCompletionGroup;
  const i1 = g.interactionIds[0]!;
  const i2 = nextStudioId('int');
  const bHead = nextStudioId('blk');
  const bSub = nextStudioId('blk');
  const b1 = nextStudioId('blk');
  const b2 = nextStudioId('blk');

  const doc: ListeningV2Document = {
    ...created.doc,
    taskGroups: {
      ...created.doc.taskGroups,
      [groupId]: {
        ...g,
        instructions: 'Write ONE WORD ONLY for each answer.',
        wordLimitRule: 'one-word-only',
        notesTitle: 'Marine Biology Lecture',
        blocks: [
          { blockId: bHead, kind: 'heading', indent: 0, template: 'Coral Reefs' },
          { blockId: b1, kind: 'bullet', indent: 1, template: `Found in {{${i1}}} waters` },
          { blockId: bSub, kind: 'subheading', indent: 1, template: 'Threats' },
          { blockId: b2, kind: 'bullet', indent: 2, template: `Rising {{${i2}}} levels` },
        ],
        interactionIds: [i1, i2],
      },
    },
    interactions: {
      ...created.doc.interactions,
      [i1]: {
        ...created.doc.interactions[i1]!,
        scoringRule: { acceptedAnswers: ['tropical', 'warm'], caseSensitive: false, allowThousandsNormalization: true },
      },
      [i2]: {
        interactionId: i2,
        taskGroupId: groupId,
        partId: g.partId,
        scoringRule: { acceptedAnswers: ['temperature'], caseSensitive: false, allowThousandsNormalization: true },
      },
    },
  };

  return { doc, groupId, i1, i2, bHead, bSub, b1, b2 };
}

function getBulletEditor(blockNumber: number) {
  const el = screen.getByRole('textbox', { name: `Note block ${blockNumber} bullet` }) as HTMLElement & { editor?: Editor };
  if (!el.editor) throw new Error(`Missing Tiptap editor for note block ${blockNumber}`);
  return { el, editor: el.editor };
}

const NoteHarness: React.FC<{
  readonly initialDoc: ListeningV2Document;
  readonly groupId: string;
  readonly editingLocked?: boolean;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly docRef?: React.MutableRefObject<ListeningV2Document>;
  readonly patchOverride?: ListeningV2PatchDocumentFn;
}> = ({ initialDoc, groupId, editingLocked = false, onTrackAction, docRef, patchOverride }) => {
  const [doc, setDoc] = useState(initialDoc);
  const latestDocRef = useRef(initialDoc);
  latestDocRef.current = doc;
  if (docRef) docRef.current = doc;
  const numbering = deriveListeningV2Numbers(doc);
  const group = doc.taskGroups[groupId] as ListeningV2NoteCompletionGroup;
  return (
    <NoteCompletionEditor
      doc={doc}
      group={group}
      numbering={numbering}
      localIssues={[]}
      editingLocked={editingLocked}
      onTrackAction={onTrackAction}
      onPatchDocument={patchOverride ?? ((updater) => {
        if (editingLocked) return false;
        const next = updater(latestDocRef.current);
        latestDocRef.current = next;
        if (docRef) docRef.current = next;
        setDoc(next);
        return true;
      })}
    />
  );
};

describe('NoteCompletionEditor', () => {
  beforeAll(() => {
    // ProseMirror asks for selection geometry when Tiptap's deferred focus scrolls into view.
    Range.prototype.getClientRects ??= () => document.createElement('span').getClientRects();
    Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders zero raw {{id}} tokens, shows 3 indent levels, and blocks foreign pill overwrite', async () => {
    const { doc, groupId, i1, i2 } = buildNoteDoc();
    const other = createTaskGroupInDocument(doc, 1, 'form-completion');
    const foreignId = other.doc.taskGroups[other.taskGroupId]!.interactionIds[0]!;
    const g = other.doc.taskGroups[groupId] as ListeningV2NoteCompletionGroup;
    const withForeign: ListeningV2Document = {
      ...other.doc,
      taskGroups: {
        ...other.doc.taskGroups,
        [groupId]: {
          ...g,
          blocks: [
            ...g.blocks,
            { blockId: nextStudioId('blk'), kind: 'bullet', indent: 1, template: `Bad {{${foreignId}}}` },
          ],
        },
      },
    };

    const { container } = render(<NoteHarness initialDoc={withForeign} groupId={groupId} />);
    expect(container.textContent).not.toContain(`{{${i1}}}`);
    expect(container.textContent).not.toContain(`{{${i2}}}`);
    expect(container.textContent).not.toContain(`{{${foreignId}}}`);

    const blocks = container.querySelectorAll('.lisv2-studio-note-block');
    expect(blocks[0]?.getAttribute('data-indent')).toBe('0');
    expect(blocks[1]?.getAttribute('data-indent')).toBe('1');
    expect(blocks[3]?.getAttribute('data-indent')).toBe('2');

    // Headings render rich textboxes with no + Blank button
    expect(screen.getByRole('textbox', { name: 'Note block 1 heading' })).toHaveTextContent('Coral Reefs');
    expect(screen.queryByLabelText('Insert blank in block 1')).toBeNull();

    // Clicking unresolved foreign pill warns and does not open popover
    const unresolvedBtn = await screen.findByRole('button', { name: /Q\?/i });
    fireEvent.click(unresolvedBtn);
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('Unresolved placeholder'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('supports indent/outdent via buttons and Ctrl+]/[ shortcuts clamped to 0..2', () => {
    const { doc, groupId } = buildNoteDoc();
    const docRef = { current: doc };
    const { container } = render(<NoteHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);

    // Block 2 starts at indent 1 -> Indent button -> 2 (and then disabled)
    fireEvent.click(screen.getByRole('button', { name: 'Indent block 2' }));
    expect((docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup).blocks[1]!.indent).toBe(2);
    expect(screen.getByRole('button', { name: 'Indent block 2' })).toBeDisabled();

    // Ctrl+[ outdents back to 1
    const block2El = container.querySelectorAll('.lisv2-studio-note-block')[1]!;
    fireEvent.keyDown(block2El, { key: '[', ctrlKey: true });
    expect((docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup).blocks[1]!.indent).toBe(1);

    // Ctrl+] indents back to 2
    fireEvent.keyDown(block2El, { key: ']', ctrlKey: true });
    expect((docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup).blocks[1]!.indent).toBe(2);
  });

  it('prunes blanks and announces toast when switching a bullet with blanks to heading', () => {
    const { doc, groupId, i1 } = buildNoteDoc();
    const docRef = { current: doc };
    const onTrackAction = vi.fn();
    render(<NoteHarness initialDoc={doc} groupId={groupId} docRef={docRef} onTrackAction={onTrackAction} />);

    const kindSelect = screen.getByLabelText('Block 2 type');
    fireEvent.change(kindSelect, { target: { value: 'heading' } });

    const nextGroup = docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup;
    expect(nextGroup.blocks[1]!.kind).toBe('heading');
    expect(nextGroup.blocks[1]!.template).toBe('Found in waters');
    expect(nextGroup.interactionIds).not.toContain(i1);
    expect(docRef.current.interactions[i1]).toBeUndefined();
    expect(toast.info).toHaveBeenCalledWith('Removed Q1 · Ctrl+Z to undo');
    expect(onTrackAction).toHaveBeenCalledWith(
      'listeningV2StudioCompletionBlankRemove',
      expect.objectContaining({ taskType: 'note-completion' }),
    );
  });

  it('inserts blanks, reorders blocks syncing interactionIds, removes blocks, and focuses Enter-added bullets', async () => {
    const { doc, groupId, i1, i2 } = buildNoteDoc();
    const docRef = { current: doc };
    render(<NoteHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);

    // Reorder block 4 (with i2) up above block 3, then above block 2 (with i1)
    fireEvent.click(screen.getByRole('button', { name: 'Move block 4 up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move block 3 up' }));
    expect((docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup).interactionIds).toEqual([i2, i1]);

    // + Blank appends a new question
    fireEvent.click(screen.getByRole('button', { name: 'Insert blank in block 2' }));
    expect((docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup).interactionIds.length).toBe(3);
    expect(toast.info).toHaveBeenCalledWith(expect.stringMatching(/^Inserted Q/));

    // Enter on heading inserts a bullet below at indent 1 and focuses it
    const headingInput = screen.getByLabelText('Note block 1 heading');
    fireEvent.keyDown(headingInput, { key: 'Enter' });
    expect((docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup).blocks[1]!.kind).toBe('bullet');
    expect((docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup).blocks[1]!.indent).toBe(1);
    expect(toast.info).toHaveBeenCalledWith('Added bullet');
    await waitFor(() => {
      expect(document.activeElement?.getAttribute('role')).toBe('textbox');
    });

    // + Add heading adds heading at indent 0
    fireEvent.click(screen.getByRole('button', { name: '+ Add heading' }));
    const blocksAfterAdd = (docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup).blocks;
    expect(blocksAfterAdd[blocksAfterAdd.length - 1]!.kind).toBe('heading');
    expect(blocksAfterAdd[blocksAfterAdd.length - 1]!.indent).toBe(0);
    expect(toast.info).toHaveBeenCalledWith('Added heading');

    // Remove a block containing blanks prunes orphans and announces
    fireEvent.click(screen.getByRole('button', { name: 'Remove block 3' }));
    expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('Ctrl+Z to undo'));
  });

  it('uses nearest preceding heading/subheading in GroupKeysAuditTable and preserves synonyms', () => {
    const { doc, groupId, i1 } = buildNoteDoc();
    const docRef = { current: doc };
    render(<NoteHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);

    fireEvent.click(screen.getByRole('button', { name: /Keys \(2\)/i }));
    const table = screen.getByRole('table');
    expect(within(table).getByText('Coral Reefs')).toBeInTheDocument();
    expect(within(table).getByText('Threats')).toBeInTheDocument();

    const q1Input = screen.getByLabelText('Q1 answer key');
    fireEvent.focus(q1Input);
    fireEvent.change(q1Input, { target: { value: 'coastal' } });
    fireEvent.blur(q1Input);

    expect(docRef.current.interactions[i1]!.scoringRule.acceptedAnswers).toEqual(['coastal', 'warm']);
  });

  it('enforces editingLocked across all controls and closes open popovers', async () => {
    const { doc, groupId } = buildNoteDoc();
    const { rerender } = render(<NoteHarness initialDoc={doc} groupId={groupId} editingLocked={false} />);

    fireEvent.click(await screen.findByRole('button', { name: /Q1/i }));
    expect(screen.getByRole('dialog', { name: /Q1 answer key/i })).toBeInTheDocument();

    rerender(<NoteHarness initialDoc={doc} groupId={groupId} editingLocked={true} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Notes Title' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('textbox', { name: 'Notes Title' })).toHaveAttribute('contenteditable', 'false');
    expect(screen.getByLabelText('Block 1 type')).toBeDisabled();
    expect(screen.getByRole('button', { name: /Keys \(2\)/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: '+ Add bullet' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '+ Add heading' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Insert blank in block 2' })).toBeDisabled();
    const { el, editor } = getBulletEditor(2);
    fireEvent.keyDown(el, { key: 'B', ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(el, { key: 'Enter' });
    expect(editor.isEditable).toBe(false);
    expect(toast.info).not.toHaveBeenCalled();
  });

  it('sanitizes raw {{tokens}} in headings and ignores Enter during IME composition', () => {
    const { doc, groupId } = buildNoteDoc();
    const docRef = { current: doc };
    render(<NoteHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);

    const headingEl = screen.getByRole('textbox', { name: 'Note block 1 heading' }) as HTMLElement & { editor?: Editor };
    expect(headingEl.editor).toBeDefined();
    act(() => {
      headingEl.focus();
      headingEl.editor!.commands.setContent('<p>Section {{manual}}</p>', { emitUpdate: true });
    });
    const updatedBlock = (docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup).blocks[0]!;
    expect(updatedBlock.template).not.toContain('{{');
    expect(updatedBlock.template).not.toContain('}}');

    const prevCount = (docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup).blocks.length;
    fireEvent.keyDown(headingEl, { key: 'Enter', isComposing: true });
    expect((docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup).blocks.length).toBe(prevCount);

    // Sequential typing with trailing space preserves whitespace (never joins words)
    act(() => {
      headingEl.editor!.commands.setContent(
        { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Key Topic ' }] }] },
        { emitUpdate: true },
      );
    });
    expect(headingEl.editor!.getText()).toBe('Key Topic ');
    act(() => {
      headingEl.editor!.commands.insertContentAt(headingEl.editor!.state.doc.content.size - 1, 'w');
    });
    expect(headingEl).toHaveTextContent('Key Topic w');
  });

  it('surfaces embedded blanks in pre-existing headings and repairs them atomically without leaving orphans', () => {
    const { doc, groupId, i1 } = buildNoteDoc();
    const g = doc.taskGroups[groupId] as ListeningV2NoteCompletionGroup;
    const malformedDoc: ListeningV2Document = {
      ...doc,
      taskGroups: {
        ...doc.taskGroups,
        [groupId]: {
          ...g,
          blocks: g.blocks.map((b, idx) =>
            idx === 0 ? { ...b, template: `Coral {{${i1}}}` } : idx === 1 ? { ...b, template: 'No blank here' } : b,
          ),
        },
      },
    };
    const docRef = { current: malformedDoc };
    render(<NoteHarness initialDoc={malformedDoc} groupId={groupId} docRef={docRef} />);

    expect(screen.getByRole('status')).toHaveTextContent(/Headings cannot contain scored blanks/i);
    fireEvent.click(screen.getByRole('button', { name: /Remove embedded blank/i }));

    const nextGroup = docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup;
    expect(nextGroup.blocks[0]!.template).toBe('Coral');
    expect(nextGroup.interactionIds).not.toContain(i1);
    expect(docRef.current.interactions[i1]).toBeUndefined();
    expect(toast.info).toHaveBeenCalledWith('Removed Q1 · Ctrl+Z to undo');
  });

  it('inserts bullets and headings before block 1 or between existing blocks via hover seams, focuses the new block, and hides seams when locked', async () => {
    const { doc, groupId, i1, i2 } = buildNoteDoc();
    const docRef = { current: doc };
    const { rerender } = render(<NoteHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);

    // Insert a heading between block 2 (bullet) and block 3 (subheading)
    fireEvent.click(screen.getByRole('button', { name: /Insert heading between block 2 and block 3/i }));
    let grp = docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup;
    expect(grp.blocks).toHaveLength(5);
    expect(grp.blocks[2]!.kind).toBe('heading');
    expect(grp.blocks[2]!.indent).toBe(0);
    expect(toast.info).toHaveBeenCalledWith('Added heading');
    await waitFor(() => {
      expect(screen.getByLabelText('Note block 3 heading')).toHaveFocus();
    });

    // Insert a bullet between block 3 (newly inserted heading) and block 4 (subheading) -> inherits indent 1 & focuses Tiptap textbox
    fireEvent.click(screen.getByRole('button', { name: /Insert bullet between block 3 and block 4/i }));
    grp = docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup;
    expect(grp.blocks).toHaveLength(6);
    expect(grp.blocks[3]!.kind).toBe('bullet');
    expect(grp.blocks[3]!.indent).toBe(1);
    expect(toast.info).toHaveBeenCalledWith('Added bullet');
    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'Note block 4 bullet' })).toHaveFocus();
    });

    // Insert a heading before block 1
    fireEvent.click(screen.getByRole('button', { name: /Insert heading before block 1/i }));
    grp = docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup;
    expect(grp.blocks).toHaveLength(7);
    expect(grp.blocks[0]!.kind).toBe('heading');
    expect(grp.blocks[1]!.template).toBe('Coral Reefs');
    expect(grp.interactionIds).toEqual([i1, i2]);

    // Locked: hides all hover insertion seams
    rerender(<NoteHarness initialDoc={docRef.current} groupId={groupId} docRef={docRef} editingLocked />);
    expect(screen.queryByRole('button', { name: /Insert bullet before block 1/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Insert heading before block 1/i })).toBeNull();
  });

  it('keeps focus and announcements unchanged when the insertion patch is cancelled', async () => {
    const { doc, groupId } = buildNoteDoc();
    const cancelPatch = vi.fn<ListeningV2PatchDocumentFn>();
    const onTrackAction = vi.fn();
    const { rerender } = render(
      <NoteHarness initialDoc={doc} groupId={groupId} patchOverride={cancelPatch} onTrackAction={onTrackAction} />,
    );
    const seam = screen.getByRole('button', { name: 'Insert bullet before block 1' });
    seam.focus();
    fireEvent.click(seam);
    expect(seam).toHaveFocus();
    expect(cancelPatch).toHaveBeenCalledWith(expect.any(Function), { label: 'Added note bullet' });
    expect(onTrackAction).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();

    rerender(<NoteHarness initialDoc={doc} groupId={groupId} onTrackAction={onTrackAction} />);
    fireEvent.click(seam);
    await waitFor(() => expect(getBulletEditor(1).el).toHaveFocus());
    expect(toast.info).toHaveBeenCalledExactlyOnceWith('Added bullet');
  });

  it('keeps the selection through Tab to the same bullet’s blank buttons and renumbers the following bullets', async () => {
    const { doc, groupId, i1, i2 } = buildNoteDoc();
    const docRef = { current: doc };
    const user = userEvent.setup();
    render(<NoteHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);
    await user.tab();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Insert bullet before block 1' })).toHaveFocus();
    await user.keyboard('{Enter}');
    const { el, editor } = getBulletEditor(1);
    await waitFor(() => expect(el).toHaveFocus());
    act(() => {
      editor.commands.insertContent('Ocean research');
      editor.commands.setTextSelection({ from: 1, to: 6 });
    });

    await user.tab();
    expect(screen.getByRole('button', { name: 'Make blank' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Insert blank in block 1' })).toHaveFocus();
    await user.keyboard('{Enter}');

    const nextGroup = docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup;
    const [insertedId] = nextGroup.interactionIds;
    expect(nextGroup.blocks[0]!.indent).toBe(1);
    expect(nextGroup.blocks[0]!.template).toBe(`{{${insertedId}}} research`);
    expect(docRef.current.interactions[insertedId!]!.scoringRule.acceptedAnswers).toEqual(['Ocean']);
    expect(nextGroup.interactionIds).toEqual([insertedId, i1, i2]);
    expect(screen.getByRole('button', { name: /Q2 blank, answer tropical/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Q3 blank, answer temperature/i })).toBeInTheDocument();
  });

  it('supports cursor-aware + Blank on note bullets (mid-text, seeded selection, stale-blur fallback, and Ctrl+Shift+B)', async () => {
    const { doc, groupId, i1, i2 } = buildNoteDoc();
    const docRef = { current: doc };
    render(<NoteHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);
    await screen.findByRole('button', { name: /Q1 blank, answer tropical/i });

    // Block 2 bullet is "Found in [Q1] waters": place cursor between "Fou" and "nd" (pos 4), click + Blank
    const { el: b2El, editor: b2Editor } = getBulletEditor(2);
    act(() => {
      b2El.focus();
      b2Editor.commands.setTextSelection(4);
    });
    const b2BlankBtn = screen.getByRole('button', { name: 'Insert blank in block 2' });
    expect(fireEvent.mouseDown(b2BlankBtn)).toBe(false);
    fireEvent.click(b2BlankBtn);

    let grp = docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup;
    const [insertedId] = grp.interactionIds;
    expect(grp.blocks[1]!.template).toBe(`Fou{{${insertedId}}}nd in {{${i1}}} waters`);
    expect(grp.interactionIds).toEqual([insertedId, i1, i2]);
    expect(screen.getByRole('button', { name: /Q2 blank, answer tropical/i })).toBeInTheDocument();

    // Block 4 bullet is "Rising [Q2] levels": highlight "levels" (pos 10..16), click + Blank -> replaces & seeds "levels"
    const { el: b4El, editor: b4Editor } = getBulletEditor(4);
    act(() => {
      b4El.focus();
      b4Editor.commands.setTextSelection({ from: 10, to: 16 });
    });
    const b4BlankBtn = screen.getByRole('button', { name: 'Insert blank in block 4' });
    expect(fireEvent.mouseDown(b4BlankBtn)).toBe(false);
    fireEvent.click(b4BlankBtn);

    grp = docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup;
    const seededMatch = /Rising \{\{[^}]+\}\} \{\{([a-zA-Z0-9_-]+)\}\}$/.exec(grp.blocks[3]!.template);
    expect(seededMatch).not.toBeNull();
    expect(docRef.current.interactions[seededMatch![1]!]!.scoringRule.acceptedAnswers).toEqual(['levels']);

    // Ctrl+Shift+B keyboard shortcut inserts a blank at the live cursor inside a bullet
    act(() => {
      b4El.focus();
      b4Editor.commands.setTextSelection(4); // between "Ris" and "ing"
    });
    act(() => {
      fireEvent.keyDown(b4El, { key: 'B', ctrlKey: true, shiftKey: true });
    });
    grp = docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup;
    expect(grp.blocks[3]!.template).toMatch(/^Ris\{\{[a-zA-Z0-9_-]+\}\}ing /);

    // Stale blur fallback: highlight "Ris" (pos 1..4), click away onto Notes Title -> + Blank appends without replacing "Ris"
    act(() => {
      b4El.focus();
      b4Editor.commands.setTextSelection({ from: 1, to: 4 });
    });
    const titleInput = screen.getByLabelText('Notes Title');
    act(() => {
      fireEvent.blur(b4El, { relatedTarget: titleInput });
      titleInput.focus();
    });
    const prevBlock4Tpl = (docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup).blocks[3]!.template;
    fireEvent.click(b4BlankBtn);
    grp = docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup;
    expect(grp.blocks[3]!.template.startsWith(prevBlock4Tpl)).toBe(true);
    expect(grp.blocks[3]!.template.length).toBeGreaterThan(prevBlock4Tpl.length);
  });

  it('appends in the clicked bullet when a different bullet owns the selection', async () => {
    const { doc, groupId, i1, i2 } = buildNoteDoc();
    const docRef = { current: doc };
    const user = userEvent.setup();
    render(<NoteHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);
    const { el, editor } = getBulletEditor(2);
    act(() => {
      el.focus();
      editor.commands.setTextSelection({ from: 1, to: 6 });
    });
    await user.click(screen.getByRole('button', { name: 'Insert blank in block 4' }));

    const nextGroup = docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup;
    const appendedId = nextGroup.interactionIds[2]!;
    expect(nextGroup.blocks[1]!.template).toBe(`Found in {{${i1}}} waters`);
    expect(nextGroup.blocks[3]!.template).toBe(`Rising {{${i2}}} levels {{${appendedId}}}`);
    expect(docRef.current.interactions[appendedId]!.scoringRule.acceptedAnswers).toEqual(['']);
    expect(el).toHaveFocus();
  });

  it('supports floating toolbar rich formatting on Notes Title, headings, and bullets while keeping audit labels plain text', async () => {
    const { doc, groupId } = buildNoteDoc();
    const docRef = { current: doc };
    render(<NoteHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);

    // Format heading ("Coral Reefs") as Bold + Center
    const headingEl = screen.getByRole('textbox', { name: 'Note block 1 heading' }) as HTMLElement & { editor?: Editor };
    act(() => {
      headingEl.focus();
      headingEl.editor!.commands.setTextSelection({ from: 1, to: 12 });
    });
    const toolbar = await screen.findByRole('toolbar', { name: 'Text formatting' });
    fireEvent.click(within(toolbar).getByRole('button', { name: 'Bold' }));
    fireEvent.click(within(toolbar).getByRole('button', { name: 'Align center' }));

    const nextGroup = docRef.current.taskGroups[groupId] as ListeningV2NoteCompletionGroup;
    expect(nextGroup.blocks[0]!.template).toBe('<p data-align="center"><strong>Coral Reefs</strong></p>');

    // Keys audit table strips tags and still displays plain "Coral Reefs" context
    fireEvent.click(screen.getByRole('button', { name: /Keys \(2\)/i }));
    const table = screen.getByRole('table');
    expect(within(table).getByText('Coral Reefs')).toBeInTheDocument();
  });
});
