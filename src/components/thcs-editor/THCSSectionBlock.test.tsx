import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { THCSSection } from '../../types/thcs-test.types';
import THCSSectionBlock from './THCSSectionBlock';

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: null, profile: null }) }));

vi.mock('../modern/ToastNotification', () => ({ toast: { success: vi.fn() } }));
vi.mock('./THCSBulkPasteModal', () => ({ THCSBulkPasteModal: () => null }));
vi.mock('./THCSQuestionBlock', () => ({
    default: ({ globalNumber, canMoveDown, onMoveDown }: {
        globalNumber: number;
        canMoveDown: boolean;
        onMoveDown: () => void;
    }) => (
        <div data-testid="question">
            Question {globalNumber}
            <button type="button" aria-label={`Move down question ${globalNumber}`} disabled={!canMoveDown} onClick={onMoveDown} />
        </div>
    ),
}));

const section: THCSSection = {
    id: 'dialogue',
    name: 'Dialogue Response',
    order: 1,
    totalPoints: 1,
    pointMode: 'auto',
    instructionText: '',
    isCustomInstruction: false,
    layout: 'single-column',
    questions: [],
};

beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () {
        this.open = false;
        this.dispatchEvent(new Event('close'));
    };
});

afterEach(() => {
    cleanup();
});

describe('THCSSectionBlock delete confirmation', () => {
    it('opens a native modal and only removes the section after confirmation', () => {
        const onDelete = vi.fn();
        render(
            <THCSSectionBlock
                section={section}
                sectionIndex={1}
                totalSections={2}
                globalQuestionOffset={0}
                draftId={null}
                onUpdate={vi.fn()}
                onDelete={onDelete}
                onMoveUp={vi.fn()}
                onMoveDown={vi.fn()}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Delete Dialogue Response' }));
        const dialog = screen.getByRole('dialog', { name: 'Delete Section' });
        expect(dialog).toHaveAttribute('open');
        const outerEscape = vi.fn();
        document.addEventListener('keydown', outerEscape);
        fireEvent.keyDown(dialog, { key: 'Escape' });
        expect(outerEscape).not.toHaveBeenCalled();
        document.removeEventListener('keydown', outerEscape);
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(onDelete).not.toHaveBeenCalled();
        expect(dialog).not.toHaveAttribute('open');

        fireEvent.click(screen.getByRole('button', { name: 'Delete Dialogue Response' }));
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        expect(onDelete).toHaveBeenCalledOnce();
    });

    it('keeps section field edits wired to the draft update callback', () => {
        const onUpdate = vi.fn();
        render(<THCSSectionBlock section={section} sectionIndex={1} totalSections={2}
            globalQuestionOffset={0} draftId={null} onUpdate={onUpdate} onDelete={vi.fn()}
            onMoveUp={vi.fn()} onMoveDown={vi.fn()} />);

        fireEvent.change(screen.getByRole('textbox', { name: 'Section name' }), { target: { value: 'New name' } });
        expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'New name' }));

        fireEvent.click(screen.getByRole('radio', { name: '2 Col' }));
        expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ layout: 'two-column', isCustomLayout: true }));

        fireEvent.change(screen.getByRole('spinbutton', { name: 'Points' }), { target: { value: '1.5' } });
        expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ totalPoints: 1.5 }));
    });
});

describe('THCSSectionBlock group pills and focused question editor', () => {
    const manyQuestions = (): THCSSection => ({
        ...section,
        id: 'question-pills',
        questions: Array.from({ length: 45 }, (_, index) => ({
            id: `question-${index + 1}`,
            questionNumber: index + 1,
            type: 'mcq-grammar',
            intent: 'mcq-grammar',
            questionText: `Question ${index + 1}`,
            options: ['', '', '', ''],
            correctAnswer: index % 2 === 0 ? 'A' : ('' as any),
        })),
    });

    it('renders all questions as lightweight pills and opens a focused single-question editor on click', () => {
        render(
            <THCSSectionBlock
                section={manyQuestions()}
                sectionIndex={0}
                totalSections={1}
                globalQuestionOffset={0}
                draftId={null}
                onUpdate={vi.fn()}
                onDelete={vi.fn()}
                onMoveUp={vi.fn()}
                onMoveDown={vi.fn()}
            />,
        );

        // Overview shows pills without mounting heavy question editors
        expect(screen.queryByTestId('question')).not.toBeInTheDocument();
        expect(screen.getByText('Q1')).toBeInTheDocument();
        expect(screen.getByText('Q45')).toBeInTheDocument();

        // Click Q20 pill to enter focused single-question editor
        fireEvent.click(screen.getByRole('button', { name: /Edit question 20:/i }));
        expect(screen.getAllByTestId('question')).toHaveLength(1);
        expect(screen.getByTestId('question')).toHaveTextContent('Question 20');

        // Compact floating arrows step between adjacent questions
        fireEvent.click(screen.getByRole('button', { name: 'Next question' }));
        expect(screen.getByTestId('question')).toHaveTextContent('Question 21');

        fireEvent.click(screen.getByRole('button', { name: 'Previous question' }));
        expect(screen.getByTestId('question')).toHaveTextContent('Question 20');

        // Alt+Arrow keyboard navigation works
        fireEvent.keyDown(window, { key: 'ArrowRight', altKey: true });
        expect(screen.getByTestId('question')).toHaveTextContent('Question 21');

        fireEvent.keyDown(window, { key: 'ArrowLeft', altKey: true });
        expect(screen.getByTestId('question')).toHaveTextContent('Question 20');

        // Return to group overview
        fireEvent.click(screen.getByRole('button', { name: /Dialogue Response \(45\)/i }));
        expect(screen.queryByTestId('question')).not.toBeInTheDocument();
        expect(screen.getByText('Q20')).toBeInTheDocument();
    });

    it('disables floating arrows at first and last question boundaries', () => {
        render(
            <THCSSectionBlock
                section={manyQuestions()}
                sectionIndex={0}
                totalSections={1}
                globalQuestionOffset={0}
                draftId={null}
                onUpdate={vi.fn()}
                onDelete={vi.fn()}
                onMoveUp={vi.fn()}
                onMoveDown={vi.fn()}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: /Edit question 1:/i }));
        expect(screen.getByRole('button', { name: 'Previous question' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Next question' })).toBeEnabled();

        fireEvent.click(screen.getByRole('button', { name: 'Q45' }));
        expect(screen.getByRole('button', { name: 'Next question' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Previous question' })).toBeEnabled();
    });

    it('allows moving a question down inside the focused editor', () => {
        const onUpdate = vi.fn();
        render(
            <THCSSectionBlock
                section={manyQuestions()}
                sectionIndex={0}
                totalSections={1}
                globalQuestionOffset={0}
                draftId={null}
                onUpdate={onUpdate}
                onDelete={vi.fn()}
                onMoveUp={vi.fn()}
                onMoveDown={vi.fn()}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: /Edit question 20:/i }));
        fireEvent.click(screen.getByRole('button', { name: 'Move down question 20' }));
        const moved = onUpdate.mock.lastCall?.[0] as THCSSection;
        expect(moved.questions[19]?.id).toBe('question-21');
        expect(moved.questions[20]?.id).toBe('question-20');
        expect(moved.questions).toHaveLength(45);
    });

    it('resets back to Group Overview when switching sections', () => {
        const first = { ...manyQuestions(), id: 'switch-first', name: 'First' };
        const second = { ...manyQuestions(), id: 'switch-second', name: 'Second' };
        const props = {
            sectionIndex: 0,
            totalSections: 2,
            globalQuestionOffset: 0,
            draftId: null,
            onUpdate: vi.fn(),
            onDelete: vi.fn(),
            onMoveUp: vi.fn(),
            onMoveDown: vi.fn(),
        };

        const view = render(<THCSSectionBlock {...props} section={first} />);
        fireEvent.click(screen.getByRole('button', { name: /Edit question 5:/i }));
        expect(screen.getByTestId('question')).toHaveTextContent('Question 5');

        view.rerender(<THCSSectionBlock {...props} section={second} />);
        expect(screen.queryByTestId('question')).not.toBeInTheDocument();
        expect(screen.getByRole('region', { name: 'Second questions' })).toBeInTheDocument();
    });

    it('appends and opens a new question when clicking + Add Question', () => {
        const onUpdate = vi.fn();
        const props = {
            sectionIndex: 0,
            totalSections: 1,
            globalQuestionOffset: 0,
            draftId: null,
            onUpdate,
            onDelete: vi.fn(),
            onMoveUp: vi.fn(),
            onMoveDown: vi.fn(),
        };
        const view = render(<THCSSectionBlock {...props} section={manyQuestions()} />);
        fireEvent.click(screen.getByRole('button', { name: '+ Add Question' }));
        const updated = onUpdate.mock.lastCall?.[0] as THCSSection;
        expect(updated.questions).toHaveLength(46);

        view.rerender(<THCSSectionBlock {...props} section={updated} />);
        expect(screen.getByTestId('question')).toHaveTextContent('Question 46');
    });

    it('hides destructive and authoring controls in readOnly mode', () => {
        render(
            <THCSSectionBlock
                section={manyQuestions()}
                sectionIndex={0}
                totalSections={2}
                globalQuestionOffset={0}
                draftId={null}
                readOnly={true}
                onUpdate={vi.fn()}
                onDelete={vi.fn()}
                onMoveUp={vi.fn()}
                onMoveDown={vi.fn()}
            />,
        );

        expect(screen.getByRole('textbox', { name: 'Section name' })).toBeDisabled();
        expect(screen.queryByRole('button', { name: '+ Add Question' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Delete/i })).not.toBeInTheDocument();
    });
});

it('requires deliberate source review and synchronizes the student text carrier', () => {
    const onUpdate = vi.fn();
    const onTrackAction = vi.fn();
    const sourceSection = {
        ...section,
        importSourceNeedsReview: true,
        isRawTextFallback: true,
        rawText: 'Question\nAnswer key: A',
        questions: [{
            id: 'raw',
            questionNumber: 1,
            type: 'raw-text-fallback',
            questionText: 'Question\nAnswer key: A',
            options: ['', '', '', ''],
            correctAnswer: '',
        }],
    } as THCSSection;
    const props = {
        sectionIndex: 0,
        totalSections: 1,
        globalQuestionOffset: 0,
        draftId: null,
        onUpdate,
        onTrackAction,
        onDelete: vi.fn(),
        onMoveUp: vi.fn(),
        onMoveDown: vi.fn(),
    };
    const view = render(<THCSSectionBlock {...props} section={sourceSection} />);
    expect(screen.queryByTestId('question')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ Add Question' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit text' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Section source text' }), { target: { value: 'Question' } });
    const edited = onUpdate.mock.lastCall?.[0] as THCSSection;
    expect(edited.importSourceNeedsReview).toBe(true);
    expect(edited.rawText).toBe('Question');
    expect(edited.questions[0]?.questionText).toBe('Question');
    view.rerender(<THCSSectionBlock {...props} section={edited} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use edited text' }));
    expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ importSourceNeedsReview: false }));
    expect(onTrackAction).toHaveBeenCalledWith('thcsImportSourceReviewed', { sectionId: section.id });
    const reviewed = onUpdate.mock.lastCall?.[0] as THCSSection;
    view.rerender(<THCSSectionBlock {...props} section={reviewed} />);
    expect(screen.queryByText(/Needs review/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit text' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Section source text' }), { target: { value: 'New question' } });
    expect(onUpdate.mock.lastCall?.[0].importSourceNeedsReview).toBe(true);
});
