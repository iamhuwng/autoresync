import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { useUIStore } from '../../store/ui.store';
import { ConfirmDialog } from './ConfirmDialog';

describe('ConfirmDialog', () => {
    beforeEach(() => {
        useUIStore.getState().hideConfirm();
    });

    it('renders as native <dialog> when ui.store opens confirmation, focuses Cancel safely, and handles confirm/cancel/Escape', () => {
        const onConfirm = vi.fn();
        const onCancel = vi.fn();

        useUIStore.getState().showConfirm({
            title: 'Leave test?',
            message: 'Unsaved answers will be discarded.',
            confirmText: 'Leave now',
            cancelText: 'Stay',
            onConfirm,
            onCancel,
        });

        const { container } = render(<ConfirmDialog />);
        const dialog = container.querySelector('dialog') as HTMLDialogElement;
        expect(dialog).toBeInTheDocument();
        expect(dialog).toHaveAttribute('closedby', 'closerequest');
        expect(screen.getByRole('heading', { name: 'Leave test?' })).toBeInTheDocument();
        expect(screen.getByText('Unsaved answers will be discarded.')).toBeInTheDocument();

        const cancelBtn = screen.getByRole('button', { name: 'Stay' });
        expect(cancelBtn).toHaveAttribute('autofocus', '');

        // Native close (e.g. Escape) invokes onCancel and hides dialog
        dialog.removeAttribute('open');
        dialog.dispatchEvent(new Event('close'));
        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(useUIStore.getState().showConfirmDialog).toBe(false);

        // Reopen and confirm
        useUIStore.getState().showConfirm({
            title: 'Leave test?',
            message: 'Unsaved answers will be discarded.',
            confirmText: 'Leave now',
            cancelText: 'Stay',
            onConfirm,
            onCancel,
        });
        render(<ConfirmDialog />);
        fireEvent.click(screen.getByRole('button', { name: 'Leave now' }));
        expect(onConfirm).toHaveBeenCalledTimes(1);
        expect(useUIStore.getState().showConfirmDialog).toBe(false);
    });
});
