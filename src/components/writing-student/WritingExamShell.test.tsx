import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import WritingExamShell from './WritingExamShell';

vi.mock('../../core/platform/hooks/useScreenSize', () => ({
    useScreenSize: () => ({ isMobile: false, isTablet: false, isDesktop: true }),
}));

vi.mock('../../core/platform/storage', () => ({
    storage: {
        get: vi.fn().mockResolvedValue(null),
        set: vi.fn().mockResolvedValue(undefined),
    },
}));

describe('WritingExamShell (Inspera exam chrome)', () => {
    const baseProps = {
        title: 'Academic Writing Test 1',
        subtitle: 'Candidate: Minh Nguyen',
        modeLabel: 'Live Exam',
        timeRemaining: 1200,
        sessionStatus: 'in-progress',
        autoSaveLabel: 'Saved',
        autoSaveState: 'saved' as const,
        activeTask: 1 as const,
        recommendedMinutes: 20,
        wordMinimum: 150,
        parts: [
            { taskNumber: 1 as const, wordCount: 45 },
            { taskNumber: 2 as const, wordCount: 0 },
        ],
        onSelectPart: vi.fn(),
        submitLabel: 'Submit Test',
        onSubmitClick: vi.fn(),
        promptPane: <div data-testid="prompt-pane">Prompt</div>,
        editorPane: <div data-testid="editor-pane">Editor</div>,
    };

    it('switches Contrast modes and Text Size via Options menu', () => {
        const { container } = render(<WritingExamShell {...baseProps} />);
        const shell = container.querySelector('.wxs-shell');
        expect(shell).toHaveAttribute('data-contrast', 'standard');
        expect(shell).toHaveAttribute('data-text-size', 'standard');

        fireEvent.click(screen.getByRole('button', { name: /display options/i }));
        fireEvent.click(screen.getByRole('button', { name: /yellow on black/i }));
        fireEvent.click(screen.getByRole('button', { name: 'Extra Large' }));

        expect(shell).toHaveAttribute('data-contrast', 'yellow-on-black');
        expect(shell).toHaveAttribute('data-text-size', 'xlarge');
    });

    it('toggles minutes remaining vs MM:SS, allows hiding timer, and auto-escalates under 5 minutes', () => {
        const { rerender } = render(<WritingExamShell {...baseProps} timeRemaining={620} />);

        // Default > 5m shows "minutes remaining"
        expect(screen.getByText('11 minutes remaining')).toBeInTheDocument();

        // Clicking timer toggles exact MM:SS
        fireEvent.click(screen.getByRole('button', { name: '11 minutes remaining' }));
        expect(screen.getByText('10:20')).toBeInTheDocument();

        // Hide timer collapses clock
        fireEvent.click(screen.getByRole('button', { name: /hide timer/i }));
        expect(screen.getByRole('button', { name: /show timer/i })).toBeInTheDocument();

        // Crossing 10 minutes fires 10m milestone notice
        rerender(<WritingExamShell {...baseProps} timeRemaining={600} />);
        expect(screen.getByText(/10 minutes remaining/i)).toBeInTheDocument();

        // Crossing 5 minutes auto-unhides timer, forces exact MM:SS, removes Hide button, and fires 5m notice
        rerender(<WritingExamShell {...baseProps} timeRemaining={295} />);
        expect(screen.getByText('4:55')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /hide timer/i })).not.toBeInTheDocument();
        expect(screen.getByText(/5 minutes remaining/i)).toBeInTheDocument();
    });

    it('navigates between Part 1 and Part 2 via bottom tabs and Prev/Next arrows', () => {
        const onSelectPart = vi.fn();
        render(<WritingExamShell {...baseProps} onSelectPart={onSelectPart} />);

        expect(screen.getByRole('button', { name: /previous part/i })).toBeDisabled();
        fireEvent.click(screen.getByRole('button', { name: /next part/i }));
        expect(onSelectPart).toHaveBeenCalledWith(2);

        fireEvent.click(screen.getByRole('tab', { name: /part 2/i }));
        expect(onSelectPart).toHaveBeenCalledWith(2);
    });

    it('keeps a note mounted in the Notes drawer when cleared mid-edit and opens Help dialog', () => {
        const onUpdateNote = vi.fn();
        const { rerender } = render(
            <WritingExamShell
                {...baseProps}
                notes={[
                    {
                        id: 'n-1',
                        taskNumber: 1,
                        startOffset: 0,
                        endOffset: 5,
                        quote: 'chart',
                        note: 'Initial note',
                    },
                ]}
                onUpdateNote={onUpdateNote}
                onDeleteNote={vi.fn()}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: /prompt notes \(1\)/i }));
        const textarea = screen.getByLabelText(/edit note for chart/i);
        fireEvent.change(textarea, { target: { value: '' } });
        expect(onUpdateNote).toHaveBeenCalledWith('n-1', '');

        // Re-render with empty string note: card stays mounted so user can retype
        rerender(
            <WritingExamShell
                {...baseProps}
                notes={[
                    {
                        id: 'n-1',
                        taskNumber: 1,
                        startOffset: 0,
                        endOffset: 5,
                        quote: 'chart',
                        note: '',
                    },
                ]}
                onUpdateNote={onUpdateNote}
                onDeleteNote={vi.fn()}
            />,
        );
        expect(screen.getByLabelText(/edit note for chart/i)).toBeInTheDocument();

        // Help dialog opens and closes
        fireEvent.click(screen.getByRole('button', { name: /exam help and instructions/i }));
        expect(screen.getByText(/writing test instructions & help/i)).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        expect(screen.queryByText(/writing test instructions & help/i)).not.toBeInTheDocument();
    });

    it('shows accurate low-time notice on resume inside final 5 minutes and moves focus on tablist arrow keys', () => {
        const onSelectPart = vi.fn();
        render(<WritingExamShell {...baseProps} timeRemaining={125} onSelectPart={onSelectPart} />);

        // Resuming with 2:05 left displays accurate remaining time rather than claiming 5 minutes
        expect(screen.getByText(/less than 3 minutes remaining/i)).toBeInTheDocument();
        expect(screen.getByText('2:05')).toBeInTheDocument();

        const tab1 = screen.getByRole('tab', { name: /part 1/i });
        const tab2 = screen.getByRole('tab', { name: /part 2/i });
        tab1.focus();
        fireEvent.keyDown(tab1, { key: 'ArrowRight' });
        expect(onSelectPart).toHaveBeenCalledWith(2);
        expect(document.activeElement).toBe(tab2);
    });
});
