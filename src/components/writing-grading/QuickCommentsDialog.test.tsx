import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { QuickCommentPreset } from '../../types/ielts-writing.types';
import QuickCommentsDialog from './QuickCommentsDialog';

const SAMPLE_PRESETS: QuickCommentPreset[] = [
    {
        id: 'gra-1',
        text: 'Subject-verb agreement',
        categoryId: 'gra',
        categoryLabel: 'GRA',
        color: '#9B5A72',
        isDefault: true,
        taskScope: 'both',
    },
    {
        id: 'lr-1',
        text: 'Word choice',
        categoryId: 'lr',
        categoryLabel: 'LR',
        color: '#6B7330',
        isDefault: true,
        taskScope: 'both',
    },
    {
        id: 'cc-1',
        text: 'Needs transition word',
        categoryId: 'cc',
        categoryLabel: 'CC',
        color: '#6A67A6',
        isDefault: true,
        taskScope: 'both',
    },
    {
        id: 'ta-1',
        text: 'Missing key overview',
        categoryId: 'ta',
        categoryLabel: 'TA',
        color: '#4F7A8C',
        isDefault: true,
        taskScope: 1,
    },
    {
        id: 'tr-1',
        text: 'Position unclear or undeveloped',
        categoryId: 'tr',
        categoryLabel: 'TR',
        color: '#4F7A8C',
        isDefault: true,
        taskScope: 2,
    },
    {
        id: 'custom-1',
        text: 'Tighten topic sentence',
        categoryId: 'cc',
        categoryLabel: 'CC',
        color: '#6A67A6',
        isDefault: false,
        taskScope: 2,
    },
];

describe('QuickCommentsDialog', () => {
    it('renders Recent group (capped at 3) at top and supports ArrowDown/ArrowUp + Enter keyboard insertion', () => {
        const onSelectPreset = vi.fn();
        const onOpenChange = vi.fn();

        render(
            <QuickCommentsDialog
                taskNumber={1}
                hasSelection
                selectionSnapshot={{
                    taskNumber: 1,
                    from: 1,
                    to: 6,
                    selectedText: 'Hello',
                    docRevision: 1,
                    rect: { top: 120, bottom: 144, left: 100, right: 200 },
                }}
                presets={SAMPLE_PRESETS}
                recentPresetIds={['lr-1', 'gra-1', 'cc-1', 'ta-1']}
                open
                onOpenChange={onOpenChange}
                onSelectPreset={onSelectPreset}
                onCreatePreset={vi.fn()}
                onUpdatePreset={vi.fn()}
                onDeletePreset={vi.fn()}
            />,
        );

        expect(screen.getByText('Recent')).toBeInTheDocument();
        // Recent group shows only 3 items even though 4 recentPresetIds were passed
        const recentOptions = document.querySelectorAll('[id^="qc-opt-recent-"]');
        expect(recentOptions).toHaveLength(3);
        expect(recentOptions[0]).toHaveTextContent('Word choice');
        expect(recentOptions[1]).toHaveTextContent('Subject-verb agreement');
        expect(recentOptions[2]).toHaveTextContent('Needs transition word');

        const searchInput = screen.getByRole('combobox', { name: 'Search quick comments' });
        expect(searchInput).toHaveAttribute('aria-activedescendant', 'qc-opt-recent-lr-1');

        fireEvent.keyDown(searchInput, { key: 'ArrowDown' });
        expect(searchInput).toHaveAttribute('aria-activedescendant', 'qc-opt-recent-gra-1');

        fireEvent.keyDown(searchInput, { key: 'Enter' });
        expect(onSelectPreset).toHaveBeenCalledWith(expect.objectContaining({ id: 'gra-1' }));
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('anchors below selectionSnapshot.rect when space allows, and above when bottom space is < 240px', () => {
        Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 1280 });
        Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: 700 });

        const { rerender } = render(
            <QuickCommentsDialog
                taskNumber={1}
                hasSelection
                selectionSnapshot={{
                    taskNumber: 1,
                    from: 1,
                    to: 6,
                    selectedText: 'Hello',
                    docRevision: 0,
                    rect: { top: 100, bottom: 124, left: 160, right: 260 },
                }}
                presets={SAMPLE_PRESETS}
                open
                onOpenChange={vi.fn()}
                onSelectPreset={vi.fn()}
                onCreatePreset={vi.fn()}
                onDeletePreset={vi.fn()}
            />,
        );

        const dialogBelow = document.getElementById('quick-comments-dialog') as HTMLElement;
        expect(dialogBelow.style.top).toBe('132px');
        expect(dialogBelow.style.left).toBe('160px');

        // Move selection near the bottom (< 240px below, > 240px above) -> flips above
        rerender(
            <QuickCommentsDialog
                taskNumber={1}
                hasSelection
                selectionSnapshot={{
                    taskNumber: 1,
                    from: 1,
                    to: 6,
                    selectedText: 'Hello',
                    docRevision: 0,
                    rect: { top: 560, bottom: 584, left: 160, right: 260 },
                }}
                presets={SAMPLE_PRESETS}
                open
                onOpenChange={vi.fn()}
                onSelectPreset={vi.fn()}
                onCreatePreset={vi.fn()}
                onDeletePreset={vi.fn()}
            />,
        );

        const dialogAbove = document.getElementById('quick-comments-dialog') as HTMLElement;
        expect(dialogAbove.style.top).toBe('');
        expect(dialogAbove.style.bottom).toBe('148px');
    });

    it('supports Manage view with taskScope T1|T2|All, Show all tasks toggle, and duplicate validation excluding editingPresetId', async () => {
        const onCreatePreset = vi.fn().mockResolvedValue(undefined);
        const onUpdatePreset = vi.fn().mockResolvedValue(undefined);

        render(
            <QuickCommentsDialog
                taskNumber={1}
                hasSelection
                presets={SAMPLE_PRESETS}
                open
                onOpenChange={vi.fn()}
                onSelectPreset={vi.fn()}
                onCreatePreset={onCreatePreset}
                onUpdatePreset={onUpdatePreset}
                onDeletePreset={vi.fn()}
            />,
        );

        // Switch to Manage view
        fireEvent.click(screen.getByRole('button', { name: 'Manage' }));

        // Task 2 custom preset is hidden until "Show all tasks" is checked
        expect(screen.queryByText('Tighten topic sentence')).toBeNull();
        fireEvent.click(screen.getByLabelText('Show all tasks'));
        expect(screen.getByText('Tighten topic sentence')).toBeInTheDocument();

        // Duplicate text in same category/scope is rejected on Add
        const addInput = screen.getByLabelText('New preset text');
        fireEvent.change(addInput, { target: { value: 'Subject-verb agreement' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
        expect(screen.getByRole('alert')).toHaveTextContent(/already exists/i);
        expect(onCreatePreset).not.toHaveBeenCalled();

        // Valid new preset forwards explicit user-selected taskScope (T2)
        fireEvent.change(addInput, { target: { value: 'Clarify thesis link' } });
        fireEvent.click(screen.getByRole('button', { name: 'Task 2 only' }));
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => {
            expect(onCreatePreset).toHaveBeenCalledWith('Clarify thesis link', 'gra', 2);
        });

        // Editing an existing custom preset excludes editingPresetId from duplicate check when keeping text & changing scope
        fireEvent.click(screen.getByRole('button', { name: 'Edit preset Tighten topic sentence' }));
        fireEvent.click(screen.getByRole('button', { name: 'Edit scope All tasks' }));
        fireEvent.click(screen.getByRole('button', { name: 'Save preset' }));
        await waitFor(() => {
            expect(onUpdatePreset).toHaveBeenCalledWith('custom-1', {
                text: 'Tighten topic sentence',
                categoryId: 'cc',
                taskScope: 'both',
            });
        });

        // Editing to collide with another existing preset in same category/scope IS rejected
        fireEvent.click(screen.getByRole('button', { name: 'Edit preset Tighten topic sentence' }));
        fireEvent.change(screen.getByLabelText('Edit preset text'), { target: { value: 'Needs transition word' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save preset' }));
        expect(screen.getByRole('alert')).toHaveTextContent(/already exists/i);
        expect(onUpdatePreset).toHaveBeenCalledTimes(1);
    });

    it('renders mobile bottom sheet class and skips search autofocus when isMobileSheet is true', () => {
        const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            cb(0);
            return 1;
        });

        render(
            <QuickCommentsDialog
                taskNumber={1}
                hasSelection
                isMobileSheet
                presets={SAMPLE_PRESETS}
                open
                onOpenChange={vi.fn()}
                onSelectPreset={vi.fn()}
                onCreatePreset={vi.fn()}
                onDeletePreset={vi.fn()}
            />,
        );

        const dialog = document.getElementById('quick-comments-dialog');
        expect(dialog).toHaveClass('quick-comments-dialog--mobile-sheet');
        const searchInput = screen.getByRole('combobox', { name: 'Search quick comments' });
        expect(document.activeElement).not.toBe(searchInput);

        rafSpy.mockRestore();
    });
});
