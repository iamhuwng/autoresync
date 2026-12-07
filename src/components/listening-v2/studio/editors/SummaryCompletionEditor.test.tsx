import React, { useRef, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type {
  ListeningV2Document,
  ListeningV2SummaryCompletionListGroup,
  ListeningV2SummaryCompletionTextGroup,
} from '../../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../../services/listening-v2/listeningV2Numbering.service';
import {
  createBlankListeningV2Document,
  createTaskGroupInDocument,
  nextStudioId,
} from '../listeningV2StudioFactories';
import {
  SummaryCompletionEditor,
  type ListeningV2SummaryCompletionGroup,
} from './SummaryCompletionEditor';
import { toast } from '../../../modern';

vi.mock('../../../modern', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

function buildSummaryTextDoc() {
  const base = createBlankListeningV2Document('Summary Text Test');
  const created = createTaskGroupInDocument(base, 1, 'summary-completion-text');
  const groupId = created.taskGroupId;
  const g = created.doc.taskGroups[groupId] as ListeningV2SummaryCompletionTextGroup;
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
        summaryTitle: 'Urban Wildlife Study',
        paragraphs: [
          `Researchers observed {{${i1}}} nesting in city parks.`,
          `Food waste increased {{${i2}}} populations overnight.`,
        ],
        interactionIds: [i1, i2],
      },
    },
    interactions: {
      ...created.doc.interactions,
      [i1]: {
        ...created.doc.interactions[i1]!,
        scoringRule: { acceptedAnswers: ['red foxes'], caseSensitive: false, allowThousandsNormalization: true },
      },
      [i2]: {
        interactionId: i2,
        taskGroupId: groupId,
        partId: g.partId,
        scoringRule: { acceptedAnswers: ['pigeon'], caseSensitive: false, allowThousandsNormalization: true },
      },
    },
  };
  return { doc, groupId, i1, i2 };
}

function buildSummaryListDoc() {
  const base = createBlankListeningV2Document('Summary List Test');
  const created = createTaskGroupInDocument(base, 1, 'summary-completion-list');
  const groupId = created.taskGroupId;
  const g = created.doc.taskGroups[groupId] as ListeningV2SummaryCompletionListGroup;
  const i1 = g.interactionIds[0]!;
  const i2 = nextStudioId('int');

  const doc: ListeningV2Document = {
    ...created.doc,
    taskGroups: {
      ...created.doc.taskGroups,
      [groupId]: {
        ...g,
        summaryTitle: 'Solar Panel Evolution',
        allowReuse: false,
        paragraphs: [
          `Early panels suffered from {{${i1}}} efficiency.`,
          `Modern coatings reduced {{${i2}}} significantly.`,
        ],
        interactionIds: [i1, i2],
      },
    },
    interactions: {
      ...created.doc.interactions,
      [i1]: {
        ...created.doc.interactions[i1]!,
        scoringRule: { acceptedAnswers: ['A'] },
      },
      [i2]: {
        interactionId: i2,
        taskGroupId: groupId,
        partId: g.partId,
        optionSetId: g.optionSetId,
        scoringRule: { acceptedAnswers: ['A'] },
      },
    },
  };
  return { doc, groupId, i1, i2 };
}

const SummaryHarness: React.FC<{
  readonly initialDoc: ListeningV2Document;
  readonly groupId: string;
  readonly editingLocked?: boolean;
  readonly onFindInTranscript?: (query: string) => void;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly docRef?: React.MutableRefObject<ListeningV2Document>;
}> = ({ initialDoc, groupId, editingLocked = false, onFindInTranscript, onTrackAction, docRef }) => {
  const [doc, setDoc] = useState(initialDoc);
  const latestDocRef = useRef(initialDoc);
  latestDocRef.current = doc;
  if (docRef) docRef.current = doc;
  const numbering = deriveListeningV2Numbers(doc);
  const group = doc.taskGroups[groupId] as ListeningV2SummaryCompletionGroup;
  return (
    <SummaryCompletionEditor
      doc={doc}
      group={group}
      numbering={numbering}
      localIssues={[]}
      editingLocked={editingLocked}
      onFindInTranscript={onFindInTranscript}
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

describe('SummaryCompletionEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('text-entry mode: renders zero raw tokens, supports BlankKeyPopover Trim/Raise + Find in transcript, and paragraph reorder/add/remove', async () => {
    const { doc, groupId, i1, i2 } = buildSummaryTextDoc();
    const docRef = { current: doc };
    const onFindInTranscript = vi.fn();

    const { container } = render(
      <SummaryHarness
        initialDoc={doc}
        groupId={groupId}
        onFindInTranscript={onFindInTranscript}
        docRef={docRef}
      />,
    );

    expect(container.textContent).not.toContain(`{{${i1}}}`);
    expect(container.textContent).not.toContain(`{{${i2}}}`);

    // Expand Keys audit table and verify Paragraph context
    fireEvent.click(screen.getByRole('button', { name: /Keys \(2\)/i }));
    const auditTable = container.querySelector('.lisv2-prim-audit-table') as HTMLElement;
    expect(within(auditTable).getByText('Paragraph 1')).toBeInTheDocument();
    expect(within(auditTable).getByText('Paragraph 2')).toBeInTheDocument();

    // Open Q1 popover (exceeds one-word-only: "red foxes") -> Find in transcript
    const q1Pill = await screen.findByRole('button', { name: /Q1 blank/i });
    fireEvent.click(q1Pill);
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /Find in transcript/i }));
    expect(onFindInTranscript).toHaveBeenCalledWith('red foxes');

    // Reopen Q1 popover and Trim to "red"
    fireEvent.click(await screen.findByRole('button', { name: /Q1 blank/i }));
    const dialog2 = screen.getByRole('dialog');
    fireEvent.click(within(dialog2).getByRole('button', { name: /Trim to/i }));
    expect(docRef.current.interactions[i1]!.scoringRule.acceptedAnswers).toEqual(['red']);

    // Reorder paragraph 2 up -> interactionIds swaps to [i2, i1] AND focus moves to paragraph 1's editor (the moved paragraph)
    fireEvent.click(screen.getByRole('button', { name: 'Move paragraph 2 up' }));
    expect(docRef.current.taskGroups[groupId]!.interactionIds).toEqual([i2, i1]);
    const movedParaBox = container.querySelector('[data-para-index="0"] [role="textbox"]');
    expect(document.activeElement).toBe(movedParaBox);

    // Add paragraph -> 3 paragraphs + toast + focuses new paragraph 3 editor
    fireEvent.click(screen.getByRole('button', { name: /\+ Add paragraph/i }));
    expect((docRef.current.taskGroups[groupId] as ListeningV2SummaryCompletionTextGroup).paragraphs).toHaveLength(3);
    expect(toast.info).toHaveBeenCalledWith('Added paragraph');
    expect(document.activeElement).toBe(container.querySelector('[data-para-index="2"] [role="textbox"]'));

    // Remove the last paragraph (paragraph 3) -> focus lands on nearest surviving paragraph (paragraph 2, index 1), NOT BODY
    fireEvent.click(screen.getByRole('button', { name: 'Remove paragraph 3' }));
    expect((docRef.current.taskGroups[groupId] as ListeningV2SummaryCompletionTextGroup).paragraphs).toHaveLength(2);
    expect(document.activeElement).toBe(container.querySelector('[data-para-index="1"] [role="textbox"]'));

    // Remove paragraph 1 (currently contains i2 = Q1) -> prunes i2 + toast + focuses remaining paragraph 1 (index 0)
    fireEvent.click(screen.getByRole('button', { name: 'Remove paragraph 1' }));
    expect(docRef.current.taskGroups[groupId]!.interactionIds).toEqual([i1]);
    expect(toast.info).toHaveBeenCalledWith('Removed Q1 · Ctrl+Z to undo');
    expect(document.activeElement).toBe(container.querySelector('[data-para-index="0"] [role="textbox"]'));
  });

  it('option-list mode: supports OptionPickerPopover reuse conflict 1-click Allow reuse, OptionBankPanel remap, and empty initial blank key', async () => {
    const { doc, groupId, i1, i2 } = buildSummaryListDoc();
    const docRef = { current: doc };

    render(<SummaryHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);

    // Both Q1 and Q2 currently have 'A' with allowReuse=false -> open Q1 popover -> 1-click Allow reuse
    const q1Pill = await screen.findByRole('button', { name: /Q1/i });
    fireEvent.click(q1Pill);
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /Allow reuse/i }));
    expect((docRef.current.taskGroups[groupId] as ListeningV2SummaryCompletionListGroup).allowReuse).toBe(true);

    // + Blank in paragraph 1 creates a new option-list blank with EMPTY acceptedAnswers (never 'A')
    fireEvent.click(screen.getByRole('button', { name: 'Insert blank in paragraph 1' }));
    const nextIds = docRef.current.taskGroups[groupId]!.interactionIds;
    const addedId = nextIds.find((id) => id !== i1 && id !== i2)!;
    expect(docRef.current.interactions[addedId]!.scoringRule.acceptedAnswers).toEqual([]);

    // Remove option A from OptionBankPanel -> clears Q1 & Q2 and announces
    const removeOptButtons = screen.getAllByRole('button', { name: /Remove option/i });
    fireEvent.click(removeOptButtons[0]!);
    expect(docRef.current.interactions[i1]!.scoringRule.acceptedAnswers).toEqual([]);
    expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('Removed option A'));

    // Audit table rejects unknown option letter Z with warning
    fireEvent.click(screen.getByRole('button', { name: /Keys \(3\)/i }));
    const auditInputs = screen.getAllByLabelText(/Q\d+ answer key/i);
    fireEvent.change(auditInputs[0]!, { target: { value: 'Z' } });
    fireEvent.blur(auditInputs[0]!);
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('Unknown option Z'));
  });

  it('initializes newly created summary-completion-list group with an empty answer key (never A)', () => {
    const base = createBlankListeningV2Document('Fresh Summary List');
    const created = createTaskGroupInDocument(base, 1, 'summary-completion-list');
    const group = created.doc.taskGroups[created.taskGroupId] as ListeningV2SummaryCompletionListGroup;
    const firstId = group.interactionIds[0]!;
    expect(created.doc.interactions[firstId]!.scoringRule.acceptedAnswers).toEqual([]);
  });

  it('rejects foreign pills and disables controls when editingLocked', async () => {
    const { doc, groupId } = buildSummaryTextDoc();
    const other = createTaskGroupInDocument(doc, 1, 'form-completion');
    const foreignId = other.doc.taskGroups[other.taskGroupId]!.interactionIds[0]!;
    const g = other.doc.taskGroups[groupId] as ListeningV2SummaryCompletionTextGroup;
    const withForeign: ListeningV2Document = {
      ...other.doc,
      taskGroups: {
        ...other.doc.taskGroups,
        [groupId]: { ...g, paragraphs: [...g.paragraphs, `Foreign {{${foreignId}}}`] },
      },
    };

    const { rerender } = render(<SummaryHarness initialDoc={withForeign} groupId={groupId} />);
    const unresolvedBtn = await screen.findByRole('button', { name: /Q\?/i });
    fireEvent.click(unresolvedBtn);
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('Unresolved placeholder'));
    expect(screen.queryByRole('dialog')).toBeNull();

    rerender(<SummaryHarness initialDoc={withForeign} groupId={groupId} editingLocked />);
    expect(screen.getByRole('textbox', { name: 'Summary Title' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: /\+ Add paragraph/i })).toBeDisabled();
  });
});
