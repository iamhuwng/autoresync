import React, { useRef, useState } from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ListeningV2Document } from '../../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../../services/listening-v2/listeningV2Numbering.service';
import {
  createBlankListeningV2Document,
  createTaskGroupInDocument,
} from '../listeningV2StudioFactories';
import { MatchingEditor } from './MatchingEditor';
import { toast } from '../../../modern';

vi.mock('../../../modern', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

function MatchingHarness({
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
  if (!group || group.taskType !== 'matching') return null;
  return (
    <div>
      <span data-testid="instructions-out">{group.instructions}</span>
      <MatchingEditor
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
    </div>
  );
}

describe('MatchingEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('switches to clickable Radio Matrix, detects reuse conflicts, and resolves via Allow reuse', () => {
    const blank = createBlankListeningV2Document('Matching Test');
    const { doc, taskGroupId } = createTaskGroupInDocument(blank, 1, 'matching');

    render(<MatchingHarness initialDoc={doc} taskGroupId={taskGroupId} />);

    // Add second item and switch to radio-matrix
    fireEvent.click(screen.getByRole('button', { name: /\+ Add item/i }));
    fireEvent.change(screen.getByLabelText(/Matching layout/i), {
      target: { value: 'radio-matrix' },
    });

    expect(screen.getByRole('table', { name: /Matching answer matrix/i })).toBeInTheDocument();

    // Click Q2 option A -> conflicts with Q1 option A
    fireEvent.click(screen.getByRole('radio', { name: /Q2 option A/i }));
    expect(screen.getByRole('status')).toHaveTextContent(/Duplicate option key \(A\)/i);

    // 1-click Allow reuse syncs instructions and clears banner
    fireEvent.click(screen.getByRole('button', { name: /^Allow reuse$/i }));
    expect(screen.queryByText(/Duplicate option key/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('instructions-out')).toHaveTextContent(/You may use any letter more than once/i);
  });

  it('supports reordering and removing items with announcements and respects editingLocked', () => {
    const blank = createBlankListeningV2Document('Matching Reorder');
    const { doc, taskGroupId } = createTaskGroupInDocument(blank, 1, 'matching');

    const { rerender } = render(<MatchingHarness initialDoc={doc} taskGroupId={taskGroupId} />);
    fireEvent.click(screen.getByRole('button', { name: /\+ Add item/i }));
    fireEvent.click(screen.getByRole('button', { name: /Move Q2 up/i }));
    expect(toast.info).toHaveBeenCalledWith('Reordered items');

    fireEvent.click(screen.getByRole('button', { name: /Remove Q2/i }));
    expect(toast.info).toHaveBeenCalledWith('Removed Q2 · Ctrl+Z to undo');

    rerender(<MatchingHarness initialDoc={doc} taskGroupId={taskGroupId} editingLocked />);
    expect(screen.getByRole('button', { name: /\+ Add item/i })).toBeDisabled();
  });
});
