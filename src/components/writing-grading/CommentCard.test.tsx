import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CommentCard from './CommentCard';
import type { GradingComment } from '../../types/ielts-writing.types';
import { COMMENT_CATEGORIES } from '../../types/ielts-writing.types';

const baseComment: GradingComment = {
    id: 'comment-1',
    taskNumber: 1,
    text: '<p>Improve cohesion between these clauses.</p>',
    categoryId: 'lr',
    categoryLabel: 'LR',
    color: COMMENT_CATEGORIES.lr.color,
    status: 'active',
    anchorText: 'significantly increased during the period',
    from: 10,
    to: 48,
    createdAt: Date.now() - 86_400_000 * 261,
    updatedAt: Date.now(),
};

describe('CommentCard', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('renders compact collapsed layout with inline #N · CAT chip, excerpt, preview, zero timestamps, and zero action buttons', () => {
        const { container } = render(
            <CommentCard
                comment={baseComment}
                orderIndex={3}
                isFocused={false}
                isHovered={false}
                taskNumber={1}
                onFocus={vi.fn()}
                onHover={vi.fn()}
                onEdit={vi.fn()}
                onResolve={vi.fn()}
                onReopen={vi.fn()}
                onDelete={vi.fn()}
                onRecover={vi.fn()}
                onCategoryChange={vi.fn()}
                onSaveAsPreset={vi.fn()}
            />,
        );

        const card = container.querySelector('.comment-card') as HTMLElement;
        expect(card).toHaveClass('comment-card-collapsed');
        expect(card.style.getPropertyValue('--comment-accent')).toBe(COMMENT_CATEGORIES.lr.color);
        expect(screen.getByText('#3 · LR')).toBeInTheDocument();
        expect(screen.getByText(/significantly increased during the period/)).toBeInTheDocument();
        expect(screen.getByText('Improve cohesion between these clauses.')).toBeInTheDocument();
        expect(container.querySelector('.comment-card-time')).toBeNull();
        expect(container.querySelector('.category-dot-inline')).toBeNull();
        expect(screen.queryAllByRole('button')).toHaveLength(0);
    });

    it('opens Top-Layer category listbox from focused header chip and Top-Layer overflow menu from footer', () => {
        const onCategoryChange = vi.fn();
        const onSaveAsPreset = vi.fn();
        const onDelete = vi.fn();

        render(
            <CommentCard
                comment={baseComment}
                orderIndex={3}
                isFocused
                isHovered={false}
                taskNumber={1}
                onFocus={vi.fn()}
                onHover={vi.fn()}
                onEdit={vi.fn()}
                onResolve={vi.fn()}
                onReopen={vi.fn()}
                onDelete={onDelete}
                onRecover={vi.fn()}
                onCategoryChange={onCategoryChange}
                onSaveAsPreset={onSaveAsPreset}
            />,
        );

        // Focused header category chip is a button opening 5-row role="listbox"
        const categoryBtn = screen.getByRole('button', { name: /Change category/ });
        expect(categoryBtn).toHaveTextContent('#3 · LR');
        fireEvent.click(categoryBtn);

        const listbox = screen.getByRole('listbox', { name: 'Comment category' });
        const options = within(listbox).getAllByRole('option');
        expect(options).toHaveLength(5);
        expect(options.map((opt) => opt.textContent)).toEqual(['TA', 'CC', 'LR', 'GRA', 'General']);

        fireEvent.click(within(listbox).getByRole('option', { name: 'GRA' }));
        expect(onCategoryChange).toHaveBeenCalledWith('comment-1', 'gra');

        // Footer overflow button opens Top-Layer role="menu" with Save as preset + Delete
        const overflowBtn = screen.getByRole('button', { name: 'More actions' });
        fireEvent.click(overflowBtn);

        const menu = screen.getByRole('menu', { name: 'Comment actions' });
        fireEvent.click(within(menu).getByRole('menuitem', { name: 'Save as preset' }));
        expect(onSaveAsPreset).toHaveBeenCalledWith(baseComment);

        fireEvent.click(overflowBtn);
        const menuAgain = screen.getByRole('menu', { name: 'Comment actions' });
        fireEvent.click(within(menuAgain).getByRole('menuitem', { name: 'Delete' }));
        expect(onDelete).toHaveBeenCalledWith('comment-1');
    });

    it('cleans up the 200ms resolve timer on unmount and task switch', () => {
        const onResolve = vi.fn();
        const { unmount, rerender } = render(
            <CommentCard
                comment={baseComment}
                orderIndex={1}
                isFocused
                isHovered={false}
                taskNumber={1}
                onFocus={vi.fn()}
                onHover={vi.fn()}
                onEdit={vi.fn()}
                onResolve={onResolve}
                onReopen={vi.fn()}
                onDelete={vi.fn()}
                onRecover={vi.fn()}
                onCategoryChange={vi.fn()}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
        // Switch task before 200ms elapses
        rerender(
            <CommentCard
                comment={baseComment}
                orderIndex={1}
                isFocused
                isHovered={false}
                taskNumber={2}
                onFocus={vi.fn()}
                onHover={vi.fn()}
                onEdit={vi.fn()}
                onResolve={onResolve}
                onReopen={vi.fn()}
                onDelete={vi.fn()}
                onRecover={vi.fn()}
                onCategoryChange={vi.fn()}
            />,
        );

        act(() => {
            vi.advanceTimersByTime(300);
        });
        expect(onResolve).not.toHaveBeenCalled();

        // Trigger resolve again then unmount before 200ms
        fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
        unmount();

        act(() => {
            vi.advanceTimersByTime(300);
        });
        expect(onResolve).not.toHaveBeenCalled();
    });

    it('supports double-click/Enter edit and R resolve while ignoring Ctrl+R and Alt+R modifiers', () => {
        const onResolve = vi.fn();
        const onFocus = vi.fn();
        const { container } = render(
            <CommentCard
                comment={baseComment}
                orderIndex={1}
                isFocused
                isHovered={false}
                tabIndex={0}
                taskNumber={1}
                onFocus={onFocus}
                onHover={vi.fn()}
                onEdit={vi.fn()}
                onResolve={onResolve}
                onReopen={vi.fn()}
                onDelete={vi.fn()}
                onRecover={vi.fn()}
                onCategoryChange={vi.fn()}
            />,
        );

        const card = container.querySelector('.comment-card') as HTMLElement;

        // Ctrl+R / Meta+R must NOT resolve
        fireEvent.keyDown(card, { key: 'r', ctrlKey: true });
        fireEvent.keyDown(card, { key: 'R', metaKey: true });
        fireEvent.keyDown(card, { key: 'r', altKey: true });
        act(() => {
            vi.advanceTimersByTime(250);
        });
        expect(onResolve).not.toHaveBeenCalled();

        // Plain R resolves after 200ms
        fireEvent.keyDown(card, { key: 'r' });
        act(() => {
            vi.advanceTimersByTime(220);
        });
        expect(onResolve).toHaveBeenCalledWith('comment-1');

        // Enter on the card itself enters edit mode
        fireEvent.keyDown(card, { key: 'Enter' });
        expect(container.querySelector('[data-comment-composer="edit"]')).toBeTruthy();

        // Double-click also opens edit mode when closed
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(container.querySelector('[data-comment-composer="edit"]')).toBeNull();
        fireEvent.doubleClick(card);
        expect(container.querySelector('[data-comment-composer="edit"]')).toBeTruthy();
    });
});
