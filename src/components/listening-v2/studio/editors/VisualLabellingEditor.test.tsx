import React, { useRef, useState } from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ListeningV2Document } from '../../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../../services/listening-v2/listeningV2Numbering.service';
import {
  createBlankListeningV2Document,
  createTaskGroupInDocument,
} from '../listeningV2StudioFactories';
import { VisualLabellingEditor } from './VisualLabellingEditor';
import { toast } from '../../../modern';

vi.mock('../../../modern', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

function VisualLabellingHarness({
  initialDoc,
  taskGroupId,
  editingLocked = false,
  onFindInTranscript,
}: {
  initialDoc: ListeningV2Document;
  taskGroupId: string;
  editingLocked?: boolean;
  onFindInTranscript?: (q: string) => void;
}) {
  const [doc, setDoc] = useState(initialDoc);
  const docRef = useRef(doc);
  docRef.current = doc;
  const group = doc.taskGroups[taskGroupId];
  if (!group || group.taskType !== 'visual-labelling') return null;
  return (
    <VisualLabellingEditor
      group={group}
      doc={doc}
      numbering={deriveListeningV2Numbers(doc)}
      localIssues={[]}
      editingLocked={editingLocked}
      onFindInTranscript={onFindInTranscript}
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

describe('VisualLabellingEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('supports keyboard pin placement via Arm pin -> Enter/Space and Arrow/Shift+Arrow nudging', () => {
    const blank = createBlankListeningV2Document('VL Keyboard');
    const { doc, taskGroupId } = createTaskGroupInDocument(blank, 1, 'visual-labelling');

    render(<VisualLabellingHarness initialDoc={doc} taskGroupId={taskGroupId} />);

    const armBtn = screen.getByRole('button', { name: /Arm pin for Q1/i });
    fireEvent.click(armBtn);

    const stage = screen.getByTestId(`lisv2-studio-hotspot-stage-${taskGroupId}`);
    expect(document.activeElement).toBe(stage);

    // ArrowRight nudges x by +1 (50 -> 51)
    fireEvent.keyDown(stage, { key: 'ArrowRight' });
    expect(screen.getByText('Q1 (51%, 50%)')).toBeInTheDocument();

    // Shift+ArrowUp nudges y by -5 (50 -> 45)
    fireEvent.keyDown(stage, { key: 'ArrowUp', shiftKey: true });
    expect(screen.getByText('Q1 (51%, 45%)')).toBeInTheDocument();

    // Enter confirms position and announces
    fireEvent.keyDown(stage, { key: 'Enter' });
    expect(toast.info).toHaveBeenCalledWith('Placed Q1 at (51%, 45%)');
  });

  it('detects option reuse conflicts when allowReuse is false and resolves via 1-click Allow reuse', () => {
    const blank = createBlankListeningV2Document('VL Reuse');
    const { doc, taskGroupId } = createTaskGroupInDocument(blank, 1, 'visual-labelling');

    render(<VisualLabellingHarness initialDoc={doc} taskGroupId={taskGroupId} />);

    // Add second location and assign both to A
    fireEvent.click(screen.getByRole('button', { name: /\+ Add location/i }));
    const q2Group = screen.getByRole('group', { name: /Q2 answer letter/i });
    fireEvent.click(q2Group.querySelector('button')!); // A

    expect(screen.getByRole('status')).toHaveTextContent(/Duplicate option key \(A\)/i);

    // Click Allow reuse
    fireEvent.click(screen.getByRole('button', { name: /^Allow reuse$/i }));
    expect(screen.queryByText(/Duplicate option key/i)).not.toBeInTheDocument();
  });

  it('switches to text-entry mode with inline answer editor and disables controls when editingLocked', () => {
    const blank = createBlankListeningV2Document('VL Text');
    const { doc, taskGroupId } = createTaskGroupInDocument(blank, 1, 'visual-labelling');
    const onFind = vi.fn();

    const { rerender } = render(
      <VisualLabellingHarness initialDoc={doc} taskGroupId={taskGroupId} onFindInTranscript={onFind} />,
    );

    fireEvent.change(screen.getByLabelText(/Visual presentation/i), {
      target: { value: 'text-entry' },
    });

    const primaryInput = screen.getByLabelText(/Q1 primary answer/i);
    fireEvent.change(primaryInput, { target: { value: 'reception' } });
    fireEvent.click(screen.getByRole('button', { name: /Find in transcript/i }));
    expect(onFind).toHaveBeenCalledWith('reception');

    rerender(<VisualLabellingHarness initialDoc={doc} taskGroupId={taskGroupId} editingLocked />);
    expect(screen.getByLabelText(/Visual presentation/i)).toBeDisabled();
    expect(screen.getByRole('button', { name: /\+ Add location/i })).toBeDisabled();
  });
});
