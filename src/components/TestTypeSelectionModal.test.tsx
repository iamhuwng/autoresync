import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
vi.mock('./teacher-ui/TeacherMaterialsModals.css', () => ({}));
import TestTypeSelectionModal from './TestTypeSelectionModal';

describe('TestTypeSelectionModal', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('renders nothing when opened is false', () => {
        render(
            <TestTypeSelectionModal
                opened={false}
                onClose={vi.fn()}
                onConfirm={vi.fn()}
            />
        );

        expect(screen.queryByText('Create New Test')).not.toBeInTheDocument();
    });

    it('renders inside a native dialog when opened is true and closes via Cancel', async () => {
        const onClose = vi.fn();
        const user = userEvent.setup();

        render(
            <TestTypeSelectionModal
                opened
                onClose={onClose}
                onConfirm={vi.fn()}
            />
        );

        const dialog = document.querySelector('dialog.tm-modal.tm-modal--md');
        expect(dialog).toBeInTheDocument();
        expect(screen.getByText('Create New Test')).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('closes on native dialog Escape / cancel + close flow', () => {
        const onClose = vi.fn();

        render(
            <TestTypeSelectionModal
                opened
                onClose={onClose}
                onConfirm={vi.fn()}
            />
        );

        const dialog = document.querySelector('dialog') as HTMLDialogElement;
        expect(dialog).toBeTruthy();

        const cancelEvent = new Event('cancel', { cancelable: true });
        dialog.dispatchEvent(cancelEvent);
        expect(cancelEvent.defaultPrevented).toBe(false);

        dialog.removeAttribute('open');
        fireEvent(dialog, new Event('close'));
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('advances from IELTS to Skill selection and confirms the chosen skill', async () => {
        const onClose = vi.fn();
        const onConfirm = vi.fn();
        const user = userEvent.setup();

        render(
            <TestTypeSelectionModal
                opened
                onClose={onClose}
                onConfirm={onConfirm}
            />
        );

        await user.click(screen.getByRole('button', { name: /IELTS/i }));
        expect(screen.getByText('IELTS - Select Skill')).toBeInTheDocument();

        // Unavailable skills are disabled
        expect(screen.getByRole('button', { name: /Speaking/i })).toBeDisabled();

        // Back button returns to test types
        await user.click(screen.getByRole('button', { name: /Back to Test Types/i }));
        expect(screen.getByText('Create New Test')).toBeInTheDocument();

        // Re-select IELTS -> Listening
        await user.click(screen.getByRole('button', { name: /IELTS/i }));
        await user.click(screen.getByRole('button', { name: /Listening/i }));

        expect(onConfirm).toHaveBeenCalledWith('IELTS', 'Listening');
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('auto-confirms single-skill THCS-THPT without stale state closure', async () => {
        const onClose = vi.fn();
        const onConfirm = vi.fn();
        const user = userEvent.setup();

        render(
            <TestTypeSelectionModal
                opened
                onClose={onClose}
                onConfirm={onConfirm}
            />
        );

        await user.click(screen.getByRole('button', { name: /THCS-THPT/i }));

        expect(onConfirm).toHaveBeenCalledWith('THCS-THPT', 'Mixed-Test');
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});
