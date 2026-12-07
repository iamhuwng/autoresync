import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import WritingEditor from './WritingEditor';
import WritingPromptPanel from './WritingPromptPanel';
import SubmitToTeacherModal from '../writing-practice/SubmitToTeacherModal';
import type { WritingPromptAnnotation } from './WritingExamShell';

describe('WritingEditor, WritingPromptPanel, and SubmitToTeacherModal', () => {
    it('renders calm factual Inspera word counter and disables browser assist attributes', () => {
        const text160 = Array(160).fill('essay').join(' ');
        const { rerender } = render(
            <WritingEditor
                value={text160}
                onChange={vi.fn()}
                disabled={false}
                taskNumber={2}
            />,
        );

        const editor = screen.getByLabelText('Task 2 essay editor');
        expect(editor).toBeInTheDocument();
        expect(editor).toHaveAttribute('spellcheck', 'false');
        expect(editor).toHaveAttribute('autocapitalize', 'off');
        expect(editor).toHaveAttribute('autocorrect', 'off');
        expect(screen.getByText('Words: 160')).toBeInTheDocument();

        const text260 = Array(260).fill('essay').join(' ');
        rerender(
            <WritingEditor
                value={text260}
                onChange={vi.fn()}
                disabled={false}
                taskNumber={2}
            />,
        );
        expect(screen.getByText('Words: 260')).toBeInTheDocument();
    });

    it('defaults Task 2 recommended time to 40 minutes, handles missing task, and opens image lightbox', () => {
        const { rerender } = render(<WritingPromptPanel task={undefined} taskNumber={2} />);
        expect(screen.getByText(/prompt unavailable for task 2/i)).toBeInTheDocument();

        rerender(
            <WritingPromptPanel
                taskNumber={2}
                task={{
                    taskNumber: 2,
                    taskType: 'opinion',
                    promptText: 'Write an essay about renewable energy.',
                    promptImageUrl: 'https://example.com/chart.png',
                    promptImageCaption: 'Global energy mix',
                    wordMinimum: 250,
                    recommendedTimeMinutes: 0,
                    showModelAnswerToStudent: false,
                }}
            />,
        );

        expect(screen.getByText(/spend about 40 minutes/i)).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /zoom task image/i }));
        expect(screen.getByRole('button', { name: /close enlarged image/i })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /close enlarged image/i }));
        expect(screen.queryByRole('button', { name: /close enlarged image/i })).not.toBeInTheDocument();
    });

    it('supports per-highlight Clear and inline note editing on prompt highlights', () => {
        const onAnnotationsChange = vi.fn();
        const annotations: WritingPromptAnnotation[] = [
            {
                id: 'hl-1',
                taskNumber: 1,
                startOffset: 4,
                endOffset: 9,
                quote: 'chart',
                note: 'Key visual',
            },
            {
                id: 'hl-2',
                taskNumber: 1,
                startOffset: 20,
                endOffset: 30,
                quote: 'households',
            },
        ];

        render(
            <WritingPromptPanel
                taskNumber={1}
                showInlineTaskHeader={false}
                annotations={annotations}
                onAnnotationsChange={onAnnotationsChange}
                task={{
                    taskNumber: 1,
                    taskType: 'bar-chart',
                    promptText: 'The chart shows all households in 2011.',
                    wordMinimum: 150,
                    recommendedTimeMinutes: 20,
                    showModelAnswerToStudent: false,
                }}
            />,
        );

        const firstHighlight = screen.getByText('chart');
        fireEvent.click(firstHighlight);

        // Open inline note editor from highlight popover
        fireEvent.click(screen.getByRole('button', { name: 'Edit Note' }));
        const noteInput = screen.getByPlaceholderText(/write a brief reminder/i);
        fireEvent.change(noteInput, { target: { value: 'Compare 1918 and 2011' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));

        expect(onAnnotationsChange).toHaveBeenCalledWith([
            expect.objectContaining({ id: 'hl-1', note: 'Compare 1918 and 2011' }),
            annotations[1],
        ]);

        // Clear a single highlight without removing the other
        onAnnotationsChange.mockClear();
        fireEvent.click(screen.getByText('households'));
        fireEvent.click(screen.getByRole('button', { name: 'Clear' }));

        expect(onAnnotationsChange).toHaveBeenCalledWith([annotations[0]]);
    });

    it('keeps selection offsets exact after a noted highlight (no badge text shift)', () => {
        const promptText = 'The chart shows all households in 2011.';
        const onAnnotationsChange = vi.fn();
        const initial: WritingPromptAnnotation[] = [
            {
                id: 'hl-note',
                taskNumber: 1,
                startOffset: 4,
                endOffset: 9,
                quote: 'chart',
                note: 'Important',
            },
        ];

        const { container } = render(
            <WritingPromptPanel
                taskNumber={1}
                showInlineTaskHeader={false}
                annotations={initial}
                onAnnotationsChange={onAnnotationsChange}
                task={{
                    taskNumber: 1,
                    taskType: 'bar-chart',
                    promptText,
                    wordMinimum: 150,
                    recommendedTimeMinutes: 20,
                    showModelAnswerToStudent: false,
                }}
            />,
        );

        const promptEl = container.querySelector('.wtp-prompt-text')!;
        // Verify DOM textContent has no injected "N" badge characters
        expect(promptEl.textContent).toBe(promptText);

        // Select "households" after the noted "chart" highlight
        const trailingTextNode = Array.from(promptEl.childNodes).find(
            (node) => node.nodeType === Node.TEXT_NODE && (node.textContent || '').includes('households'),
        )!;
        const localStart = (trailingTextNode.textContent || '').indexOf('households');
        const range = document.createRange();
        range.setStart(trailingTextNode, localStart);
        range.setEnd(trailingTextNode, localStart + 'households'.length);
        range.getBoundingClientRect = () => ({
            top: 40, left: 40, right: 120, bottom: 56, width: 80, height: 16, x: 40, y: 40, toJSON: () => ({}),
        });

        const selection = window.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);

        fireEvent.mouseUp(promptEl);
        fireEvent.click(screen.getByRole('button', { name: 'Highlight' }));

        expect(onAnnotationsChange).toHaveBeenCalledWith([
            initial[0],
            expect.objectContaining({
                startOffset: promptText.indexOf('households'),
                endOffset: promptText.indexOf('households') + 'households'.length,
                quote: 'households',
            }),
        ]);
    });

    it('preserves existing noted annotations when a new selection overlaps two noted highlights', () => {
        const promptText = 'The chart shows all households in 2011.';
        const onAnnotationsChange = vi.fn();
        const initial: WritingPromptAnnotation[] = [
            { id: 'n1', taskNumber: 1, startOffset: 4, endOffset: 9, quote: 'chart', note: 'First note' },
            { id: 'n2', taskNumber: 1, startOffset: 20, endOffset: 30, quote: 'households', note: 'Second note' },
        ];

        const { container } = render(
            <WritingPromptPanel
                taskNumber={1}
                showInlineTaskHeader={false}
                annotations={initial}
                onAnnotationsChange={onAnnotationsChange}
                task={{
                    taskNumber: 1,
                    taskType: 'bar-chart',
                    promptText,
                    wordMinimum: 150,
                    recommendedTimeMinutes: 20,
                    showModelAnswerToStudent: false,
                }}
            />,
        );

        const promptEl = container.querySelector('.wtp-prompt-text')!;
        const range = document.createRange();
        range.selectNodeContents(promptEl);
        range.getBoundingClientRect = () => ({
            top: 40, left: 40, right: 200, bottom: 56, width: 160, height: 16, x: 40, y: 40, toJSON: () => ({}),
        });
        const selection = window.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);

        fireEvent.mouseUp(promptEl);
        fireEvent.click(screen.getByRole('button', { name: 'Highlight' }));

        const result = onAnnotationsChange.mock.calls[0]?.[0] as WritingPromptAnnotation[];
        expect(result).toEqual(expect.arrayContaining([initial[0], initial[1]]));
        // Existing noted anchors are untouched
        expect(result.find((a) => a.id === 'n1')).toEqual(initial[0]);
        expect(result.find((a) => a.id === 'n2')).toEqual(initial[1]);
    });

    it('supports keyboard activation on highlights and valid accessible name on mobile prompt dialog', () => {
        const initial: WritingPromptAnnotation[] = [
            { id: 'n1', taskNumber: 1, startOffset: 4, endOffset: 9, quote: 'chart', note: 'Key chart' },
        ];

        render(
            <WritingPromptPanel
                taskNumber={1}
                showInlineTaskHeader={false}
                annotations={initial}
                onAnnotationsChange={vi.fn()}
                task={{
                    taskNumber: 1,
                    taskType: 'bar-chart',
                    promptText: 'The chart shows households.',
                    wordMinimum: 150,
                    recommendedTimeMinutes: 20,
                    showModelAnswerToStudent: false,
                }}
            />,
        );

        const mark = screen.getByRole('button', { name: /highlighted text with note: chart/i });
        fireEvent.keyDown(mark, { key: 'Enter' });
        expect(screen.getByRole('button', { name: 'Edit Note' })).toBeInTheDocument();

        // Mobile prompt sheet has a valid heading for aria-labelledby even when showInlineTaskHeader=false
        fireEvent.click(screen.getByText('Show Prompt'));
        expect(screen.getByRole('heading', { name: /part 1 prompt/i })).toBeInTheDocument();
    });

    it('respects custom wordMinimum per task in SubmitToTeacherModal', () => {
        render(
            <SubmitToTeacherModal
                isOpen={true}
                onClose={vi.fn()}
                onSubmit={vi.fn()}
                studentTeachers={[{ id: 't1', name: 'Ms. Lan' }]}
                tasks={[{ taskNumber: 1, wordCount: 160, wordMinimum: 180 }]}
            />,
        );

        expect(screen.getByText('160 words (min 180)')).toBeInTheDocument();
    });
});
