import React from 'react';
import { act, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { toast, ToastContainer } from '../../components/modern/ToastNotification';
import { MaterialsPassageRestoreConfirmation } from './MaterialsReadingConfirmations';

it('hosts the shared failure announcement and its dismiss control inside the open confirmation', () => {
  const showModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
  const close = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value() { this.open = true; } },
    close: { configurable: true, value() { this.open = false; } },
  });
  try {
    const { unmount } = render(
      <>
        <MaterialsPassageRestoreConfirmation title="A Passage" onCancel={vi.fn()} onConfirm={vi.fn()} />
        <ToastContainer />
      </>,
    );
    act(() => {
      toast.error('Failed to restore Reading Passage.');
    });
    const modal = within(screen.getByRole('dialog', { name: 'Restore Reading Passage' }));
    expect(modal.getByRole('alert')).toHaveTextContent('Failed to restore Reading Passage.');
    expect(modal.getByRole('button', { name: 'Dismiss announcement' })).toBeInTheDocument();
    unmount();
  } finally {
    act(() => toast.clear());
    if (showModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', showModal);
    else delete HTMLDialogElement.prototype.showModal;
    if (close) Object.defineProperty(HTMLDialogElement.prototype, 'close', close);
    else delete HTMLDialogElement.prototype.close;
  }
});
