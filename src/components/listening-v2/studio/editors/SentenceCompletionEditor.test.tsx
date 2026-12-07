import React, { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type {
  ListeningV2Document,
  ListeningV2SentenceCompletionGroup,
} from '../../../../types/listeningV2.types';
import type { ListeningV2PatchOptions } from '../listeningV2Studio.types';
import { deriveListeningV2Numbers } from '../../../../services/listening-v2/listeningV2Numbering.service';
import {
  createBlankListeningV2Document,
  createTaskGroupInDocument,
  nextStudioId,
} from '../listeningV2StudioFactories';
import { SentenceCompletionEditor } from './SentenceCompletionEditor';
import { toast } from '../../../modern';

vi.mock('../../../modern', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

function buildSentenceDoc(): {
  doc: ListeningV2Document;
  groupId: string;
  i1: string;
  i2: string;
} {
  const base = createBlankListeningV2Document('Sentence Test');
  const created = createTaskGroupInDocument(base, 1, 'sentence-completion');
  const groupId = created.taskGroupId;
  const g = created.doc.taskGroups[groupId] as ListeningV2SentenceCompletionGroup;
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
        items: [
          { interactionId: i1, template: `The centre uses {{${i1}}} energy.` },
          { interactionId: i2, template: `Visitors park near the {{${i2}}}.` },
        ],
        interactionIds: [i1, i2],
      },
    },
    interactions: {
      ...created.doc.interactions,
      [i1]: {
        ...created.doc.interactions[i1]!,
        scoringRule: {
          acceptedAnswers: ['solar', 'sun'],
          caseSensitive: false,
          allowThousandsNormalization: true,
        },
      },
      [i2]: {
        interactionId: i2,
        taskGroupId: groupId,
        partId: g.partId,
        scoringRule: {
          acceptedAnswers: ['main entrance gate'],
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
  readonly onFindInTranscript?: (query: string) => void;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly onPatchSpy?: (options?: ListeningV2PatchOptions) => void;
  readonly docRef?: React.MutableRefObject<ListeningV2Document>;
}

const SentenceHarness: React.FC<HarnessProps> = ({
  initialDoc,
  groupId,
  onFindInTranscript,
  onTrackAction,
  onPatchSpy,
  docRef,
}) => {
  const [doc, setDoc] = useState<ListeningV2Document>(initialDoc);
  if (docRef) docRef.current = doc;
  const numbering = deriveListeningV2Numbers(doc);
  const group = doc.taskGroups[groupId] as ListeningV2SentenceCompletionGroup;

  return (
    <SentenceCompletionEditor
      doc={doc}
      group={group}
      numbering={numbering}
      localIssues={[]}
      onFindInTranscript={onFindInTranscript}
      onTrackAction={onTrackAction}
      onPatchDocument={(updater, options) => {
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

describe('SentenceCompletionEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders numbered sentences with inline blank pills and zero raw {{id}} tokens', async () => {
    const { doc, groupId } = buildSentenceDoc();
    const { container } = render(<SentenceHarness initialDoc={doc} groupId={groupId} />);

    expect(await screen.findByRole('button', { name: /Q1 blank, answer solar/i })).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: /Q2 blank, answer main entrance gate/i }),
    ).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\{\{[^}]+\}\}/);
  });

  it('reorders sentences and updates group.interactionIds + Q# numbering in visual order', async () => {
    const { doc, groupId, i1, i2 } = buildSentenceDoc();
    const docRef = { current: doc };

    render(<SentenceHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);
    await screen.findByRole('button', { name: /Q2 blank, answer main entrance gate/i });

    fireEvent.click(screen.getByRole('button', { name: /Move sentence Q2 up/i }));

    await waitFor(() => {
      const grp = docRef.current.taskGroups[groupId] as ListeningV2SentenceCompletionGroup;
      expect(grp.items.map((item) => item.interactionId)).toEqual([i2, i1]);
      expect(grp.interactionIds).toEqual([i2, i1]);
    });

    expect(
      await screen.findByRole('button', { name: /Q1 blank, answer main entrance gate/i }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Q2 blank, answer solar/i })).toBeInTheDocument();
  });

  it('adds a sentence via + Add sentence and removes a sentence with toast announcement', async () => {
    const { doc, groupId, i2 } = buildSentenceDoc();
    const docRef = { current: doc };

    render(<SentenceHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);
    await screen.findByRole('button', { name: /Q1 blank/i });

    fireEvent.click(screen.getByRole('button', { name: /\+ Add sentence/i }));
    await waitFor(() => {
      const grp = docRef.current.taskGroups[groupId] as ListeningV2SentenceCompletionGroup;
      expect(grp.items).toHaveLength(3);
      expect(grp.interactionIds).toHaveLength(3);
    });

    fireEvent.click(screen.getByRole('button', { name: /Remove sentence Q2/i }));
    await waitFor(() => {
      const grp = docRef.current.taskGroups[groupId] as ListeningV2SentenceCompletionGroup;
      expect(grp.items).toHaveLength(2);
      expect(grp.interactionIds).not.toContain(i2);
      expect(docRef.current.interactions[i2]).toBeUndefined();
    });
    expect(toast.info).toHaveBeenCalledWith('Removed Q2 · Ctrl+Z to undo');
  });

  it('opens BlankKeyPopover, trims word-limit violation, triggers Find in transcript, and removes sentence from popover when >1 sentence', async () => {
    const { doc, groupId, i2 } = buildSentenceDoc();
    const docRef = { current: doc };
    const onFindInTranscript = vi.fn();

    render(
      <SentenceHarness
        initialDoc={doc}
        groupId={groupId}
        docRef={docRef}
        onFindInTranscript={onFindInTranscript}
      />,
    );

    const q2Pill = await screen.findByRole('button', {
      name: /Q2 blank, answer main entrance gate/i,
    });
    fireEvent.click(q2Pill);

    const dialog = screen.getByRole('dialog', { name: /Q2 answer key/i });

    // Trim button repairs 3-word answer to 1 word
    fireEvent.click(within(dialog).getByRole('button', { name: /Trim to/i }));
    await waitFor(() => {
      expect(docRef.current.interactions[i2]!.scoringRule.acceptedAnswers[0]).toBe('main');
    });

    // Find in transcript closes popover and passes trimmed query
    fireEvent.click(within(dialog).getByRole('button', { name: /Find in transcript/i }));
    expect(onFindInTranscript).toHaveBeenCalledWith('main');
    expect(screen.queryByRole('dialog', { name: /Q2 answer key/i })).not.toBeInTheDocument();

    // Re-open Q2 pill and remove blank from popover -> removes sentence item + interaction atomically
    fireEvent.click(await screen.findByRole('button', { name: /Q2 blank, answer main/i }));
    const reopenedDialog = screen.getByRole('dialog', { name: /Q2 answer key/i });
    fireEvent.click(within(reopenedDialog).getByRole('button', { name: /Remove blank/i }));
    await waitFor(() => {
      const grp = docRef.current.taskGroups[groupId] as ListeningV2SentenceCompletionGroup;
      expect(grp.items).toHaveLength(1);
      expect(grp.interactionIds).not.toContain(i2);
      expect(docRef.current.interactions[i2]).toBeUndefined();
    });
    expect(toast.info).toHaveBeenCalledWith('Removed Q2 · Ctrl+Z to undo');

    // With only 1 sentence left, opening Q1 popover does NOT offer Remove blank
    fireEvent.click(await screen.findByRole('button', { name: /Q1 blank, answer solar/i }));
    const q1Dialog = screen.getByRole('dialog', { name: /Q1 answer key/i });
    expect(within(q1Dialog).queryByRole('button', { name: /Remove blank/i })).not.toBeInTheDocument();
  });

  it('shows sentence preview with ___ in GroupKeysAuditTable and preserves synonyms on edit', async () => {
    const { doc, groupId, i1 } = buildSentenceDoc();
    const docRef = { current: doc };

    render(<SentenceHarness initialDoc={doc} groupId={groupId} docRef={docRef} />);

    fireEvent.click(screen.getByRole('button', { name: /Keys \(2\)/i }));
    const table = screen.getByRole('table');
    expect(within(table).getByText('The centre uses ___ energy.')).toBeInTheDocument();
    expect(within(table).getByText('Visitors park near the ___.')).toBeInTheDocument();

    const q1Input = within(table).getByLabelText(/Q1 answer key/i);
    fireEvent.focus(q1Input);
    fireEvent.change(q1Input, { target: { value: 'wind' } });
    fireEvent.blur(q1Input);

    await waitFor(() => {
      expect(docRef.current.interactions[i1]!.scoringRule.acceptedAnswers).toEqual([
        'wind',
        'sun',
      ]);
    });
  });

  it('tracks Trim word-limit repair, announces Add sentence, and blocks deleting the sole blank when only 1 sentence remains', async () => {
    const base = createBlankListeningV2Document('Single Sentence');
    const created = createTaskGroupInDocument(base, 1, 'sentence-completion');
    const groupId = created.taskGroupId;
    const g = created.doc.taskGroups[groupId] as ListeningV2SentenceCompletionGroup;
    const i1 = g.interactionIds[0]!;
    const singleDoc: ListeningV2Document = {
      ...created.doc,
      taskGroups: {
        ...created.doc.taskGroups,
        [groupId]: {
          ...g,
          wordLimitRule: 'one-word-only',
          items: [{ interactionId: i1, template: `Use {{${i1}}} now.` }],
          interactionIds: [i1],
        },
      },
      interactions: {
        ...created.doc.interactions,
        [i1]: {
          ...created.doc.interactions[i1]!,
          scoringRule: { acceptedAnswers: ['solar power'], caseSensitive: false, allowThousandsNormalization: true },
        },
      },
    };
    const docRef = { current: singleDoc };
    const onTrackAction = vi.fn();
    const onPatchSpy = vi.fn();

    render(
      <SentenceHarness
        initialDoc={singleDoc}
        groupId={groupId}
        docRef={docRef}
        onTrackAction={onTrackAction}
        onPatchSpy={onPatchSpy}
      />,
    );

    const pill = await screen.findByRole('button', { name: /Q1 blank, answer solar power/i });
    fireEvent.click(pill);
    const dialog = screen.getByRole('dialog', { name: /Q1 answer key/i });
    fireEvent.click(within(dialog).getByRole('button', { name: /Trim to/i }));

    expect(onTrackAction).toHaveBeenCalledWith(
      'listeningV2StudioWordLimitRepair',
      expect.objectContaining({ strategy: 'trim', taskGroupId: groupId, interactionId: i1 }),
    );
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('Trimmed answer'));

    // Verify discrete undo label (no coalesceKey) on + Add sentence + announcement + focus transfer
    fireEvent.click(screen.getByRole('button', { name: /\+ Add sentence/i }));
    await waitFor(() => {
      const grp = docRef.current.taskGroups[groupId] as ListeningV2SentenceCompletionGroup;
      expect(grp.items).toHaveLength(2);
    });
    expect(onPatchSpy).toHaveBeenLastCalledWith({ label: 'Added sentence' });
    expect(toast.info).toHaveBeenCalledWith('Added sentence Q2');

    // Remove Q2 back to 1 sentence
    fireEvent.click(screen.getByRole('button', { name: /Remove sentence Q2/i }));
    await waitFor(() => {
      const grp = docRef.current.taskGroups[groupId] as ListeningV2SentenceCompletionGroup;
      expect(grp.items).toHaveLength(1);
    });

    // Attempting to delete the sole remaining blank node via ProseMirror transaction is blocked
    const textbox = screen.getByRole('textbox', { name: /Sentence Q1/i });
    act(() => {
      fireEvent.keyDown(textbox, { key: 'Backspace' });
    });
    const finalGroup = docRef.current.taskGroups[groupId] as ListeningV2SentenceCompletionGroup;
    expect(finalGroup.items).toHaveLength(1);
    expect(finalGroup.interactionIds).toEqual([i1]);
  });
});
