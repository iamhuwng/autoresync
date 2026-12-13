import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { setDoc } from 'firebase/firestore';
import ClassSelectionModal from './ClassSelectionModal';
import UseAsIsModal from './UseAsIsModal';

vi.mock('../services/firebase', () => ({ firestore: {} }));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  doc: vi.fn(() => ({ id: 'linked-test' })),
  setDoc: vi.fn(),
}));

describe('Materials session dialogs', () => {
  it('supports a standalone session after clearing a class selection', () => {
    const onClassChange = vi.fn();
    const props = {
      opened: true,
      classes: [{ value: 'class-1', label: 'Class One' }],
      onClassChange,
    };
    const { rerender } = render(<ClassSelectionModal {...props} selectedClassId={null} />);
    expect(screen.getByRole('dialog', { name: 'Start Session' })).toBeVisible();
    const select = screen.getByRole('combobox', { name: 'Select Class (Optional)' });
    expect(select).toHaveAttribute('autofocus');
    expect(select).toHaveValue('');
    fireEvent.change(select, { target: { value: 'class-1' } });
    expect(onClassChange).toHaveBeenLastCalledWith('class-1');

    rerender(<ClassSelectionModal {...props} selectedClassId="class-1" />);
    fireEvent.change(select, { target: { value: '' } });
    expect(onClassChange).toHaveBeenLastCalledWith(null);
  });

  it('displays listening validation and forwards audio and exam mode selections', () => {
    const onAudioModeChange = vi.fn();
    const onExamModeChange = vi.fn();
    const onConfirm = vi.fn();
    render(
      <ClassSelectionModal
        opened
        classes={[]}
        isListening
        showAudioModeError
        lastUsedAudioMode="offline"
        examMode={false}
        onAudioModeChange={onAudioModeChange}
        onExamModeChange={onExamModeChange}
        onConfirm={onConfirm}
      />
    );

    expect(screen.getByRole('dialog', { name: 'Start Listening Test Session' })).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('You must select an audio mode');
    expect(screen.getByText(/Last time you used: Offline Class/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Online Class/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Exam Mode/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Start Session' }));
    expect(onAudioModeChange).toHaveBeenCalledWith('online');
    expect(onExamModeChange).toHaveBeenCalledWith(true);
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it.each([
    ['Start Live Session', 'onStartLiveSession', 'onAssignHomework'],
    ['Assign as Homework', 'onAssignHomework', 'onStartLiveSession'],
  ])('saves a linked reference and calls the action for %s', async (action, callback, otherCallback) => {
    let finishSave;
    vi.mocked(setDoc).mockClear().mockReturnValueOnce(new Promise((resolve) => {
      finishSave = resolve;
    }));
    const test = { id: 'original-test', ownerId: 'owner', metadata: { title: 'THCS Test' } };
    const callbacks = { onStartLiveSession: vi.fn(), onAssignHomework: vi.fn() };
    const onClose = vi.fn();
    render(<UseAsIsModal {...callbacks} test={test} userId="teacher" opened onClose={onClose} />);

    const dialog = screen.getByRole('dialog', { name: 'Use Test As-Is' });
    expect(dialog).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: new RegExp(action) }));
    const cancel = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    expect(callbacks[callback]).not.toHaveBeenCalled();
    for (const name of [/Start Live Session/, /Assign as Homework/, /Close Use Test As-Is/]) {
      const button = screen.getByRole('button', { name });
      expect(button).toBeDisabled();
      fireEvent.click(button);
    }

    finishSave();
    await waitFor(() => expect(callbacks[callback]).toHaveBeenCalledWith(test));
    expect(screen.getByRole('button', { name: /Close Use Test As-Is/ })).toBeEnabled();
    expect(callbacks[otherCallback]).not.toHaveBeenCalled();
    expect(setDoc).toHaveBeenCalledOnce();
    expect(setDoc).toHaveBeenCalledWith(
      { id: 'linked-test' },
      expect.objectContaining({ originalTestId: 'original-test', linkedFrom: 'owner' })
    );
  });
});
