import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { AddToClassModal } from './AddToClassModal';

describe('AddToClassModal', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    const student = {
        uid: 'student-1',
        displayName: 'Minh Anh',
        email: 'minhanh@example.com',
    };

    const classes = [
        { value: 'class-1', label: 'IELTS 6.5 Evening' },
        { value: 'class-2', label: 'IELTS Foundation B1' },
    ];

    it('renders interactive class cards, disables already-enrolled classes, and submits selected class', async () => {
        const onConfirm = vi.fn().mockResolvedValue(undefined);
        const onClose = vi.fn();

        render(
            <AddToClassModal
                opened={true}
                onClose={onClose}
                student={student}
                classes={classes}
                enrolledClassIds={['class-1']}
                onConfirm={onConfirm}
            />
        );

        const enrolledCard = screen.getByRole('button', { name: /IELTS 6\.5 Evening/i });
        expect(enrolledCard).toBeDisabled();

        const submitBtn = screen.getByRole('button', { name: 'Add to Class' });
        expect(submitBtn).toBeDisabled();

        const availableCard = screen.getByRole('button', { name: /IELTS Foundation B1/i });
        fireEvent.click(availableCard);
        expect(availableCard).toHaveAttribute('aria-pressed', 'true');
        expect(submitBtn).not.toBeDisabled();

        fireEvent.click(submitBtn);
        await waitFor(() => {
            expect(onConfirm).toHaveBeenCalledWith('class-2');
        });
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('keeps synchronized native select accessible and displays API error without closing', async () => {
        const onConfirm = vi.fn().mockRejectedValue(new Error('Class is full'));
        const onClose = vi.fn();

        render(
            <AddToClassModal
                opened={true}
                onClose={onClose}
                student={student}
                classes={classes}
                enrolledClassIds={[]}
                onConfirm={onConfirm}
            />
        );

        const select = screen.getByLabelText('Select Class');
        fireEvent.change(select, { target: { value: 'class-1' } });
        fireEvent.click(screen.getByRole('button', { name: 'Add to Class' }));

        await waitFor(() => {
            expect(screen.getByRole('alert')).toHaveTextContent('Class is full');
        });
        expect(onClose).not.toHaveBeenCalled();
    });
});
