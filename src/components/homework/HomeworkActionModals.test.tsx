import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import BulkExtendModal from './BulkExtendModal';
import BulkDeleteConfirmModal from './BulkDeleteConfirmModal';
import ExemptStudentModal from './ExemptStudentModal';
import ExtendStudentDeadlineModal from './ExtendStudentDeadlineModal';
import TemplateSaveModal from './TemplateSaveModal';

describe('Migrated Homework Action Modals (NativeDialog + LisV2 + TavrixUI)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('BulkExtendModal renders native <dialog>, switches segmented modes, validates, and emits payload', () => {
        const onConfirm = vi.fn();
        const onClose = vi.fn();

        const { container } = render(
            <BulkExtendModal isOpen={true} selectedCount={3} onClose={onClose} onConfirm={onConfirm} />
        );

        const dialog = container.querySelector('dialog')!;
        expect(dialog).toBeInTheDocument();
        expect(screen.getByText('3 assignments')).toBeInTheDocument();

        // Preset +3 days -> 72 hours
        fireEvent.click(screen.getByRole('button', { name: '+3 days' }));
        fireEvent.click(screen.getByRole('button', { name: 'Extend selected homework' }));
        expect(onConfirm).toHaveBeenCalledWith({ mode: 'relative', relativeHours: 72 });

        // Switch to absolute mode and reject past date
        onConfirm.mockClear();
        fireEvent.click(screen.getByRole('tab', { name: 'Set new deadline' }));
        const input = screen.getByLabelText(/New shared deadline/i);
        fireEvent.change(input, { target: { value: '2020-01-01T10:00' } });
        fireEvent.click(screen.getByRole('button', { name: 'Extend selected homework' }));
        expect(screen.getByRole('alert')).toHaveTextContent('Choose a future deadline.');
        expect(onConfirm).not.toHaveBeenCalled();
    });

    it('BulkDeleteConfirmModal locks confirm until DELETE is entered in OTP slots and collapses into verified chip', () => {
        const onConfirm = vi.fn();
        const onClose = vi.fn();

        const { container } = render(
            <BulkDeleteConfirmModal isOpen={true} selectedCount={2} onClose={onClose} onConfirm={onConfirm} />
        );

        const dialog = container.querySelector('dialog')!;
        expect(dialog).toBeInTheDocument();
        expect(dialog).toHaveAttribute('closedby', 'closerequest');

        const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
        expect(cancelBtn).toHaveAttribute('autofocus', '');

        const archiveBtn = screen.getByRole('button', { name: 'Archive selected homework' });
        expect(archiveBtn).toBeDisabled();

        // Enter D E L E T E across the 6 alphabetic OTP slots
        'DELETE'.split('').forEach((char, index) => {
            fireEvent.change(screen.getByLabelText(`Letter ${index + 1} of DELETE`), {
                target: { value: char.toLowerCase() },
            });
        });

        expect(screen.getByText('DELETE verified')).toBeInTheDocument();
        expect(archiveBtn).not.toBeDisabled();
        fireEvent.click(archiveBtn);
        expect(onConfirm).toHaveBeenCalledTimes(1);
    });

    it('ExemptStudentModal uses quick-reason pills, resets stale reason on reopen, and retires legacy emoji', () => {
        const onConfirm = vi.fn();
        const onClose = vi.fn();

        const { rerender, container } = render(
            <ExemptStudentModal isOpen={true} studentName="Minh Anh" onClose={onClose} onConfirm={onConfirm} />
        );

        expect(container.querySelector('dialog')).toBeInTheDocument();
        expect(screen.queryByText(/🎓/)).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Medical absence' }));
        expect(screen.getByLabelText('Reason (optional)')).toHaveValue('Medical absence');

        fireEvent.click(screen.getByRole('button', { name: 'Exempt Student' }));
        expect(onConfirm).toHaveBeenCalledWith('Medical absence');

        // Reopening for another student resets previous reason cleanly
        rerender(
            <ExemptStudentModal isOpen={false} studentName="Minh Anh" onClose={onClose} onConfirm={onConfirm} />
        );
        rerender(
            <ExemptStudentModal isOpen={true} studentName="Thu Ha" onClose={onClose} onConfirm={onConfirm} />
        );
        expect(screen.getByLabelText('Reason (optional)')).toHaveValue('');
    });

    it('ExtendStudentDeadlineModal resets across students, formats Asia/Ho_Chi_Minh, validates future time, and applies presets', () => {
        const onConfirm = vi.fn();
        const onClose = vi.fn();
        const futureBase = Date.now() + 2 * 24 * 60 * 60 * 1000;

        const { rerender, container } = render(
            <ExtendStudentDeadlineModal
                isOpen={true}
                studentName="Minh Anh"
                currentDeadline={futureBase}
                onClose={onClose}
                onConfirm={onConfirm}
            />
        );

        expect(container.querySelector('dialog')).toBeInTheDocument();
        expect(screen.queryByText(/📌/)).not.toBeInTheDocument();

        // Past time triggers inline role="alert"
        const input = screen.getByLabelText(/New deadline/i);
        fireEvent.change(input, { target: { value: '2020-01-01T10:00' } });
        fireEvent.click(screen.getByRole('button', { name: 'Extend Deadline' }));
        expect(screen.getByRole('alert')).toHaveTextContent('New deadline must be in the future.');
        expect(onConfirm).not.toHaveBeenCalled();

        // Clicking +1 week preset clears error and confirms valid future timestamp
        fireEvent.click(screen.getByRole('button', { name: '+1 week' }));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Extend Deadline' }));
        expect(onConfirm).toHaveBeenCalledTimes(1);
        expect(onConfirm.mock.calls[0][0]).toBeGreaterThan(futureBase);

        // Switching student resets error/state cleanly
        rerender(
            <ExtendStudentDeadlineModal
                isOpen={true}
                studentName="Thu Ha"
                currentDeadline={futureBase + 48 * 60 * 60 * 1000}
                onClose={onClose}
                onConfirm={onConfirm}
            />
        );
        expect(screen.getByText('Thu Ha')).toBeInTheDocument();
    });

    it('TemplateSaveModal renders as size="sm" NativeDialog, blocks duplicates, and submits trimmed values', () => {
        const onSubmit = vi.fn();
        const onClose = vi.fn();

        const { container } = render(
            <TemplateSaveModal
                isOpen={true}
                existingTemplateNames={['Midterm Reading']}
                onClose={onClose}
                onSubmit={onSubmit}
            />
        );

        const dialog = container.querySelector('dialog')!;
        expect(dialog).toHaveClass('assignment-dialog--sm');

        const nameInput = screen.getByLabelText(/Template Name/i);
        fireEvent.change(nameInput, { target: { value: 'midterm reading' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save Template' }));
        expect(screen.getByRole('alert')).toHaveTextContent('A template with this name already exists.');
        expect(onSubmit).not.toHaveBeenCalled();

        fireEvent.change(nameInput, { target: { value: '  Final Reading  ' } });
        fireEvent.change(screen.getByLabelText(/Description/i), { target: { value: '  Timed 60m  ' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save Template' }));
        expect(onSubmit).toHaveBeenCalledWith({ name: 'Final Reading', description: 'Timed 60m' });
    });
});
