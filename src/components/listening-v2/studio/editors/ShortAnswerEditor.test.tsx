import React, { useRef, useState } from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ListeningV2Document } from '../../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../../services/listening-v2/listeningV2Numbering.service';
import {
  createBlankListeningV2Document,
  createTaskGroupInDocument,
} from '../listeningV2StudioFactories';
import { ShortAnswerEditor } from './ShortAnswerEditor';
import { toast } from '../../../modern';

vi.mock('../../../modern', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

function ShortAnswerHarness({
  initialDoc,
  taskGroupId,
  editingLocked = false,
  onFindInTranscript,
  onTrackAction,
}: {
  initialDoc: ListeningV2Document;
  taskGroupId: string;
  editingLocked?: boolean;
  onFindInTranscript?: (q: string) => void;
  onTrackAction?: (action: string, meta?: Record<string, unknown>) => void;
}) {
  const [doc, setDoc] = useState(initialDoc);
  const docRef = useRef(doc);
  docRef.current = doc;
  const group = doc.taskGroups[taskGroupId];
  if (!group || group.taskType !== 'short-answer') return null;
  return (
    <ShortAnswerEditor
      group={group}
      doc={doc}
      numbering={deriveListeningV2Numbers(doc)}
      localIssues={[]}
      editingLocked={editingLocked}
      onFindInTranscript={onFindInTranscript}
      onTrackAction={onTrackAction}
      onPatchDocument={(updater) => {
        const next = updater(docRef.current);
        if (next === docRef.current) return false;
        docRef.current = next;
        setDoc(next);
        return true;
      }}
    />
  );
}

describe('ShortAnswerEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('switches 1 -> 3 -> 1 slots, announces removed question numbers on shrink, and preserves 1,500', () => {
    const blank = createBlankListeningV2Document('SA Test');
    const { doc, taskGroupId } = createTaskGroupInDocument(blank, 1, 'short-answer');

    render(<ShortAnswerHarness initialDoc={doc} taskGroupId={taskGroupId} />);

    // Switch to 3 slots
    fireEvent.change(screen.getByLabelText(/Answer slots/i), { target: { value: '3' } });
    expect(screen.getByText('Questions 1–3')).toBeInTheDocument();

    // Enter thousands-formatted synonym in Item 1
    fireEvent.change(screen.getByLabelText(/Item 1 synonyms/i), {
      target: { value: '1,500 / fifteen hundred' },
    });

    // Shrink 3 -> 1 -> announces Removed Q2–3
    fireEvent.change(screen.getByLabelText(/Answer slots/i), { target: { value: '1' } });
    expect(toast.info).toHaveBeenCalledWith('Removed Q2–3 · Ctrl+Z to undo');
    expect(screen.getByLabelText(/Q1 primary answer/i)).toHaveValue('1,500');
  });

  it('supports inline word-limit trim repair, Find in transcript, and editingLocked', () => {
    const blank = createBlankListeningV2Document('SA Word Limit');
    const { doc, taskGroupId } = createTaskGroupInDocument(blank, 1, 'short-answer');
    const intId = doc.taskGroups[taskGroupId]!.interactionIds[0]!;
    const withLongAnswer: ListeningV2Document = {
      ...doc,
      taskGroups: {
        ...doc.taskGroups,
        [taskGroupId]: { ...doc.taskGroups[taskGroupId]!, wordLimitRule: 'one-word-only' },
      },
      interactions: {
        ...doc.interactions,
        [intId]: {
          ...doc.interactions[intId]!,
          scoringRule: { acceptedAnswers: ['the blue passport'], allowThousandsNormalization: true },
        },
      },
    };
    const onTrackAction = vi.fn();
    const onFind = vi.fn();

    const { rerender } = render(
      <ShortAnswerHarness
        initialDoc={withLongAnswer}
        taskGroupId={taskGroupId}
        onTrackAction={onTrackAction}
        onFindInTranscript={onFind}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Trim to/i }));
    expect(onTrackAction).toHaveBeenCalledWith(
      'listeningV2StudioWordLimitRepair',
      expect.objectContaining({ strategy: 'trim' }),
    );
    expect(toast.success).toHaveBeenCalledWith('Trimmed answer to fit word limit');

    fireEvent.click(screen.getByRole('button', { name: /Find in transcript/i }));
    expect(onFind).toHaveBeenCalledWith('blue');

    rerender(<ShortAnswerHarness initialDoc={withLongAnswer} taskGroupId={taskGroupId} editingLocked />);
    expect(screen.getByRole('button', { name: /\+ Add question/i })).toBeDisabled();
  });

  it('preserves trailing spaces and "/" delimiters while sequentially typing in multi-slot synonym inputs', () => {
    const blank = createBlankListeningV2Document('SA Typing');
    const { doc, taskGroupId } = createTaskGroupInDocument(blank, 1, 'short-answer');

    render(<ShortAnswerHarness initialDoc={doc} taskGroupId={taskGroupId} />);
    fireEvent.change(screen.getByLabelText(/Answer slots/i), { target: { value: '2' } });

    const item1Input = screen.getByLabelText(/Item 1 synonyms/i) as HTMLInputElement;
    fireEvent.focus(item1Input);
    fireEvent.change(item1Input, { target: { value: 'red ' } });
    expect(item1Input.value).toBe('red ');

    fireEvent.change(item1Input, { target: { value: 'red bus / ' } });
    expect(item1Input.value).toBe('red bus / ');

    fireEvent.change(item1Input, { target: { value: 'red bus / coach' } });
    expect(item1Input.value).toBe('red bus / coach');

    fireEvent.blur(item1Input);
    expect(item1Input.value).toBe('red bus / coach');
  });
});
