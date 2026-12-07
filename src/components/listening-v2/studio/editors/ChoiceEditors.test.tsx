import React, { useRef, useState } from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ListeningV2Document } from '../../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../../services/listening-v2/listeningV2Numbering.service';
import {
  createBlankListeningV2Document,
  createTaskGroupInDocument,
} from '../listeningV2StudioFactories';
import { ChoiceEditors } from './ChoiceEditors';
import { toast } from '../../../modern';

vi.mock('../../../modern', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

function ChoiceHarness({
  initialDoc,
  taskGroupId,
  editingLocked = false,
}: {
  initialDoc: ListeningV2Document;
  taskGroupId: string;
  editingLocked?: boolean;
}) {
  const [doc, setDoc] = useState(initialDoc);
  const docRef = useRef(doc);
  docRef.current = doc;
  const group = doc.taskGroups[taskGroupId];
  if (!group || (group.taskType !== 'multiple-choice' && group.taskType !== 'multiple-select')) {
    return null;
  }
  return (
    <ChoiceEditors
      group={group}
      doc={doc}
      numbering={deriveListeningV2Numbers(doc)}
      localIssues={[]}
      editingLocked={editingLocked}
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

describe('ChoiceEditors', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('supports Multiple Choice option image attachment, clickable answer pills, and add/remove question', () => {
    const blank = createBlankListeningV2Document('MC Test');
    const { doc, taskGroupId } = createTaskGroupInDocument(blank, 1, 'multiple-choice');

    render(<ChoiceHarness initialDoc={doc} taskGroupId={taskGroupId} />);

    // Attach image to Q1 option A via VisualImagePopover
    fireEvent.click(screen.getByRole('button', { name: /Attach image for Q1 option A/i }));
    fireEvent.change(screen.getByLabelText(/Or paste permanent https:\/\/ image URL/i), {
      target: { value: 'https://cdn.example.com/images/opt-a.png' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Apply image/i }));
    expect(screen.getByAltText('Option A')).toHaveAttribute(
      'src',
      'https://cdn.example.com/images/opt-a.png',
    );

    // Click answer pill B
    const keyGroup = screen.getByRole('group', { name: /Q1 correct answer/i });
    const btnB = Array.from(keyGroup.querySelectorAll('button')).find((b) => b.textContent === 'B')!;
    fireEvent.click(btnB);
    expect(btnB).toHaveAttribute('aria-pressed', 'true');

    // Add and remove second question
    fireEvent.click(screen.getByRole('button', { name: /\+ Add question/i }));
    expect(screen.getByText('Question 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Remove Q2/i }));
    expect(toast.info).toHaveBeenCalledWith('Removed Q2 · Ctrl+Z to undo');
  });

  it('keeps excess Multiple Select checked keys visible in red when switching 3 -> 2 and allows unchecking', () => {
    const blank = createBlankListeningV2Document('MS Test');
    const { doc, taskGroupId } = createTaskGroupInDocument(blank, 1, 'multiple-select');

    render(<ChoiceHarness initialDoc={doc} taskGroupId={taskGroupId} />);

    // Switch to 3 and select B (A and C are initially selected -> A, B, C)
    fireEvent.change(screen.getByLabelText(/Required selections/i), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: /Correct option B/i }));
    expect(screen.getByRole('status')).toHaveTextContent('3 / 3 selected');

    // Switch back to 2 -> keeps all 3 checked and shows excess warning
    fireEvent.change(screen.getByLabelText(/Required selections/i), { target: { value: '2' } });
    expect(screen.getByRole('status')).toHaveTextContent('3 / 2 selected — uncheck 1 or switch limit');

    // Unchecking B resolves to 2 / 2 selected
    fireEvent.click(screen.getByRole('button', { name: /Correct option B/i }));
    expect(screen.getByRole('status')).toHaveTextContent('2 / 2 selected');
  });
});
