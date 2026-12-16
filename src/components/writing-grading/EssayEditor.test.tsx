import { fireEvent, render, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastContainer, toast } from '../modern/ToastNotification';
import EssayEditor from './EssayEditor';

const scrollIntoViewMock = vi.fn();

const baseProps: ComponentProps<typeof EssayEditor> = {
    originalEssayText: 'Hello world',
    initialContent: null,
    wordCount: 2,
    activeTimeSeconds: 120,
    taskNumber: 1,
    viewMode: 'marked',
    onAddComment: vi.fn(),
    onGutterDotClick: vi.fn(),
    onCommentMarkClick: vi.fn(),
};

function renderEditor(overrides: Partial<ComponentProps<typeof EssayEditor>> = {}) {
    return render(
        <EssayEditor
            {...baseProps}
            {...overrides}
        />,
    );
}

function buildPendingCorrection(
    overrides: Partial<NonNullable<ComponentProps<typeof EssayEditor>['pendingCorrection']>> = {},
): NonNullable<ComponentProps<typeof EssayEditor>['pendingCorrection']> {
    return {
        taskNumber: 1,
        action: 'apply',
        from: 1,
        to: 6,
        correctionText: 'Hi',
        nonce: 1,
        ...overrides,
    };
}

function buildPendingQuickComment(
    overrides: Partial<NonNullable<ComponentProps<typeof EssayEditor>['pendingQuickComment']>> = {},
): NonNullable<ComponentProps<typeof EssayEditor>['pendingQuickComment']> {
    return {
        taskNumber: 1,
        preset: {
            id: 'preset-1',
            text: 'Check cohesion',
            categoryId: 'cc',
            categoryLabel: 'CC',
            color: '#22c55e',
            isDefault: true,
        },
        from: 1,
        to: 6,
        selectedText: 'Hello',
        docRevision: 0,
        nonce: 1,
        ...overrides,
    };
}

function buildPendingCommentDraft(
    overrides: Partial<NonNullable<ComponentProps<typeof EssayEditor>['pendingCommentDraft']>> = {},
): NonNullable<ComponentProps<typeof EssayEditor>['pendingCommentDraft']> {
    return {
        commentId: 'comment-draft-1',
        taskNumber: 1,
        anchorText: 'Hello',
        from: 1,
        to: 6,
        anchorViewportTop: 180,
        categoryId: 'uncategorized',
        html: '',
        ...overrides,
    };
}

function buildInitialContent(
    text: string,
    marks: Array<{ type: string; attrs?: Record<string, unknown> }> = [],
    trailingText = ' world',
) {
    return {
        type: 'doc',
        content: [
            {
                type: 'paragraph',
                content: [
                    {
                        type: 'text',
                        text,
                        marks,
                    },
                    {
                        type: 'text',
                        text: trailingText,
                    },
                ],
            },
        ],
    };
}

const rect = {
    x: 0,
    y: 0,
    width: 120,
    height: 24,
    top: 0,
    left: 0,
    right: 120,
    bottom: 24,
    toJSON() {
        return this;
    },
};

describe('EssayEditor', () => {
    beforeEach(() => {
        scrollIntoViewMock.mockClear();
        toast.clear();
        Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
            configurable: true,
            value: () => rect,
        });
        Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
            configurable: true,
            value: scrollIntoViewMock,
        });
        Object.defineProperty(HTMLElement.prototype, 'getClientRects', {
            configurable: true,
            value: () => ({
                0: rect,
                length: 1,
                item: () => rect,
                [Symbol.iterator]: function* iterator() {
                    yield rect;
                },
            }),
        });
        Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
            configurable: true,
            value: () => rect,
        });
        Object.defineProperty(Range.prototype, 'getClientRects', {
            configurable: true,
            value: () => ({
                0: rect,
                length: 1,
                item: () => rect,
                [Symbol.iterator]: function* iterator() {
                    yield rect;
                },
            }),
        });
        Object.defineProperty(document, 'elementFromPoint', {
            configurable: true,
            value: () => document.querySelector('.ProseMirror'),
        });
    });

    it('renders correction replacement text outside the struck-through original span', async () => {
        const { container } = renderEditor({
            pendingCorrection: buildPendingCorrection(),
        });

        await waitFor(() => {
            expect(container.querySelector('.correction-mark')).toBeTruthy();
        });

        expect(container.querySelector('.correction-mark-original')?.textContent).toBe('Hello');
        expect(container.querySelector('.correction-mark-replacement')?.textContent).toBe(' \u2192 Hi');
    });

    it('renders the visible replacement text as a non-editable span', async () => {
        const { container } = renderEditor({
            pendingCorrection: buildPendingCorrection(),
        });

        await waitFor(() => {
            expect(container.querySelector('.correction-mark-replacement')).toBeTruthy();
        });

        expect(container.querySelector('.correction-mark-replacement')).toHaveAttribute('contenteditable', 'false');
        expect(container.querySelector('.correction-mark-replacement')?.textContent).toBe(' \u2192 Hi');
    });

    it('preserves spacing after the replacement when the selection includes a trailing space', async () => {
        const { container } = renderEditor({
            pendingCorrection: buildPendingCorrection({ to: 7 }),
        });

        await waitFor(() => {
            expect(container.querySelector('.correction-mark')).toBeTruthy();
        });

        expect(container.querySelector('.correction-mark-original')?.textContent).toBe('Hello');
        expect(container.querySelector('.ProseMirror p')?.textContent).toContain('Hi world');
    });

    it('keeps the selected space after punctuation visible in correction marks', async () => {
        const { container } = renderEditor({
            originalEssayText: 'growth, rose',
            pendingCorrection: buildPendingCorrection({
                from: 1,
                to: 9,
                selectedText: 'growth, ',
                correctionText: 'increase,',
            }),
        });

        await waitFor(() => {
            expect(container.querySelector('.correction-mark')).toBeTruthy();
        });

        expect(container.querySelector('.correction-mark-original')?.textContent).toBe('growth, ');
        expect(container.querySelector('.correction-mark-replacement')?.textContent).toBe(' \u2192 increase, ');
        expect(getComputedStyle(container.querySelector('.correction-mark-replacement') as Element).whiteSpace).toBe('pre-wrap');
    });

    it('adds exactly one separating space when the replacement would otherwise glue to the next word', async () => {
        const { container } = renderEditor({
            originalEssayText: 'Helloworld',
            pendingCorrection: buildPendingCorrection(),
        });

        await waitFor(() => {
            expect(container.querySelector('.correction-mark')).toBeTruthy();
        });

        expect(container.querySelector('.ProseMirror p')?.textContent).toContain('Hi world');
        expect(container.querySelector('.correction-mark-replacement')?.textContent).toBe(' \u2192 Hi ');
    });

    it('does not create a double space when the teacher enters a trailing space before an existing gap', async () => {
        const { container } = renderEditor({
            pendingCorrection: buildPendingCorrection({ correctionText: 'Hi   ' }),
        });

        await waitFor(() => {
            expect(container.querySelector('.correction-mark')).toBeTruthy();
        });

        expect(container.querySelector('.ProseMirror p')?.textContent).toContain('Hi world');
        expect(container.querySelector('.ProseMirror p')?.textContent).not.toContain('Hi  world');
    });

    it('opens correction mark editing when the replacement text is clicked', async () => {
        const onCorrectionMarkClick = vi.fn();
        const { container } = renderEditor({
            onCorrectionMarkClick,
            pendingCorrection: buildPendingCorrection(),
        });

        await waitFor(() => {
            expect(container.querySelector('.correction-mark-replacement')).toBeTruthy();
        });

        fireEvent.click(container.querySelector('.correction-mark-replacement') as Element);

        await waitFor(() => {
            expect(onCorrectionMarkClick).toHaveBeenCalledWith(expect.objectContaining({
                id: expect.stringMatching(/^correction-/),
                from: 1,
                to: 6,
                selectedText: 'Hello',
                correctionText: 'Hi',
            }));
        });
    });

    it('opens correction editing when the struck-through source text of a standalone correction is clicked', async () => {
        const onCorrectionMarkClick = vi.fn();
        const { container } = renderEditor({
            onCorrectionMarkClick,
            pendingCorrection: buildPendingCorrection(),
        });

        await waitFor(() => {
            expect(container.querySelector('.correction-mark-original')).toBeTruthy();
        });

        fireEvent.click(container.querySelector('.correction-mark-original') as Element);

        expect(onCorrectionMarkClick).toHaveBeenCalledWith(expect.objectContaining({
            from: 1,
            to: 6,
            selectedText: 'Hello',
            correctionText: 'Hi',
        }));
    });

    it('omits edit-correction title and edit target attributes when read-only', async () => {
        const { container } = renderEditor({
            readOnly: true,
            initialContent: buildInitialContent('Hello', [
                { type: 'correctionMark', attrs: { correctionId: 'corr-ro', correctionText: 'Hi' } },
            ]),
        });

        await waitFor(() => {
            expect(container.querySelector('.correction-mark-replacement')).toBeTruthy();
        });

        const replacement = container.querySelector('.correction-mark-replacement');
        expect(replacement).not.toHaveAttribute('title', 'Edit correction');
        expect(replacement).not.toHaveAttribute('data-correction-edit-target');
    });

    it('emits correction items when correction marks exist', async () => {
        const onCorrectionItemsChange = vi.fn();

        const { container } = renderEditor({
            onCorrectionItemsChange,
            pendingCorrection: buildPendingCorrection(),
        });

        await waitFor(() => {
            expect(onCorrectionItemsChange).toHaveBeenLastCalledWith([
                expect.objectContaining({
                    id: expect.stringMatching(/^correction-/),
                    taskNumber: 1,
                    anchorText: 'Hello',
                    correctionText: 'Hi',
                    from: 1,
                    to: 6,
                }),
            ]);
        });

        expect(container.querySelector('.correction-mark')).toHaveAttribute('data-correction-id');
    });

    it('removes the correction mark without deleting the student text', async () => {
        const { container, rerender } = renderEditor({
            pendingCorrection: buildPendingCorrection(),
        });

        await waitFor(() => {
            expect(container.querySelector('.correction-mark')).toBeTruthy();
        });

        rerender(
            <EssayEditor
                {...baseProps}
                pendingCorrection={buildPendingCorrection({
                    action: 'remove',
                    nonce: 2,
                    correctionText: undefined,
                })}
            />,
        );

        await waitFor(() => {
            expect(container.querySelector('.correction-mark')).toBeNull();
        });

        expect(container.querySelector('.ProseMirror p')?.textContent).toBe('Hello world');
    });

    it('rehydrates the editor state when the task source changes', async () => {
        const { container, rerender } = renderEditor({
            pendingCorrection: buildPendingCorrection(),
        });

        await waitFor(() => {
            expect(container.querySelector('.correction-mark')).toBeTruthy();
        });

        rerender(
            <EssayEditor
                {...baseProps}
                viewMode="original"
                pendingCorrection={buildPendingCorrection()}
            />,
        );

        await waitFor(() => {
            expect(container.querySelector('#essay-original-view')).toBeTruthy();
            expect(container.querySelector('.essay-original-text')?.textContent).toBe('Hello world');
        });

        rerender(
            <EssayEditor
                {...baseProps}
                taskNumber={2}
                originalEssayText="Second task response"
                viewMode="marked"
                pendingCorrection={null}
            />,
        );

        await waitFor(() => {
            expect(container.querySelector('.correction-mark')).toBeNull();
            expect(container.querySelector('.ProseMirror p')?.textContent).toBe('Second task response');
        });
    });

    it('ignores correction commands queued for another task', async () => {
        const { container } = renderEditor({
            pendingCorrection: buildPendingCorrection({ taskNumber: 2 }),
        });

        await waitFor(() => {
            expect(container.querySelector('.ProseMirror p')?.textContent).toBe('Hello world');
        });

        expect(container.querySelector('.correction-mark')).toBeNull();
    });

    it('replays quick comments against the anchored selection provided by the page even when the range is corrected', async () => {
        const onAddComment = vi.fn();

        renderEditor({
            onAddComment,
            initialContent: buildInitialContent('Hello', [
                { type: 'correctionMark', attrs: { correctionText: 'Hi' } },
            ]),
            pendingQuickComment: buildPendingQuickComment(),
        });

        await waitFor(() => {
            expect(onAddComment).toHaveBeenCalledWith(
                'Hello',
                1,
                6,
                expect.stringMatching(/^comment-/),
                null,
                expect.objectContaining({ id: 'preset-1' }),
            );
        });
    });

    it('reapplies an edited correction even when the range already has both correction and comment marks', async () => {
        const { container } = renderEditor({
            comments: [{
                id: 'comment-1',
                taskNumber: 1,
                text: '<p>Clarify the wording.</p>',
                categoryId: 'cc',
                categoryLabel: 'CC',
                color: '#22c55e',
                status: 'active',
                anchorText: 'Hello',
                from: 1,
                to: 6,
                createdAt: 1,
                updatedAt: 1,
            }],
            initialContent: buildInitialContent('Hello', [
                { type: 'commentMark', attrs: { commentId: 'comment-1', color: '#22c55e' } },
                { type: 'correctionMark', attrs: { correctionId: 'correction-1', correctionText: 'Hi' } },
            ]),
            pendingCorrection: buildPendingCorrection({
                correctionId: 'correction-1',
                correctionText: 'Hey',
            }),
        });

        await waitFor(() => {
            expect(container.querySelector('.correction-mark-replacement')?.textContent).toBe(' \u2192 Hey');
        });

        expect(container.querySelector('[data-comment-id="comment-1"]')).toBeTruthy();
    });

    it('does not apply queued tool commands while read-only', async () => {
        const { container } = renderEditor({
            readOnly: true,
            pendingCorrection: buildPendingCorrection(),
            pendingQuickComment: buildPendingQuickComment(),
        });

        await waitFor(() => {
            expect(container.querySelector('.ProseMirror p')?.textContent).toBe('Hello world');
        });

        expect(container.querySelector('.correction-mark')).toBeNull();
        expect(container.querySelector('.essay-bubble-menu')).toBeNull();
    });

    it('renders the sticky editor tool strip in editable marked mode', async () => {
        const { container } = renderEditor();

        await waitFor(() => {
            expect(container.querySelector('#essay-editor-toolbar')).toBeTruthy();
        });

        expect(container.querySelector('[aria-label="Undo"]')).toBeTruthy();
        expect(container.querySelector('[aria-label="Redo"]')).toBeTruthy();
        expect(container.querySelector('[aria-label="Add comment"]')).toBeTruthy();
        expect(container.querySelector('[aria-label="Add correction"]')).toBeTruthy();
        expect(container.querySelector('[aria-label="Add comment"]')).toBeDisabled();
        expect(container.querySelector('[aria-label="Add correction"]')).toBeDisabled();
        expect(container.querySelectorAll('#essay-editor-toolbar svg').length).toBeGreaterThanOrEqual(4);
        expect(container.querySelector('.material-symbols-outlined')).toBeNull();
    });

    it('preserves visible whitespace in the marked editor view', async () => {
        const { container } = renderEditor({
            originalEssayText: 'product A    rose',
        });

        await waitFor(() => {
            expect(container.querySelector('.ProseMirror')).toBeTruthy();
        });

        expect(getComputedStyle(container.querySelector('.ProseMirror') as Element).whiteSpace).toBe('pre-wrap');
    });

    it('hides the sticky editor tool strip when the editor is not interactive', async () => {
        const { container, rerender } = renderEditor({
            readOnly: true,
        });

        await waitFor(() => {
            expect(container.querySelector('#essay-editor-toolbar')).toBeNull();
        });

        rerender(
            <EssayEditor
                {...baseProps}
                viewMode="original"
            />,
        );

        await waitFor(() => {
            expect(container.querySelector('#essay-editor-toolbar')).toBeNull();
        });
    });

    it('renders gutter dots with a dedicated gutter identifier instead of comment mark selector attributes', async () => {
        const onGutterDotClick = vi.fn();
        const { container } = renderEditor({
            commentPositions: [{ commentId: 'comment-1', color: '#facc15', top: 48 }],
            onGutterDotClick,
        });

        await waitFor(() => {
            expect(container.querySelector('#gutter-dot-comment-1')).toBeTruthy();
        });

        const gutterDot = container.querySelector('#gutter-dot-comment-1');
        expect(gutterDot).toHaveAttribute('data-gutter-comment-id', 'comment-1');
        expect(gutterDot).not.toHaveAttribute('data-comment-id');

        fireEvent.click(gutterDot as Element);
        expect(onGutterDotClick).toHaveBeenCalledWith('comment-1', expect.any(Number));
    });

    it('does not force the parent view mode back to marked on mount or task change', async () => {
        const { rerender } = render(
            <EssayEditor
                {...baseProps}
                viewMode="original"
                onAddComment={vi.fn()}
                onGutterDotClick={vi.fn()}
                onCommentMarkClick={vi.fn()}
                onSelectionStateChange={vi.fn()}
            />,
        );

        await waitFor(() => {
            expect(document.querySelector('#essay-original-view')).toBeTruthy();
        });

        rerender(
            <EssayEditor
                {...baseProps}
                taskNumber={2}
                originalEssayText="Second task response"
                viewMode="original"
                onAddComment={vi.fn()}
                onGutterDotClick={vi.fn()}
                onCommentMarkClick={vi.fn()}
                onSelectionStateChange={vi.fn()}
            />,
        );

        await waitFor(() => {
            expect(document.querySelector('#essay-original-view')).toBeTruthy();
        });
    });

    it('strips highlight, strike, and text color from a range before applying a correction', async () => {
        const { container } = renderEditor({
            initialContent: buildInitialContent('Hello', [
                { type: 'highlight', attrs: { color: '#fef08a' } },
                { type: 'strike' },
                { type: 'textStyle', attrs: { color: '#ef4444' } },
            ]),
            pendingCorrection: buildPendingCorrection(),
        });

        await waitFor(() => {
            expect(container.querySelector('.correction-mark')).toBeTruthy();
        });

        expect(container.querySelector('.correction-mark-original mark')).toBeNull();
        expect(container.querySelector('.correction-mark-original s')).toBeNull();
        expect(container.querySelector('.correction-mark-original span[style*="color"]')).toBeNull();
        expect(container.querySelector('.ProseMirror p')?.textContent).toContain('Hi world');
    });

    it('keeps comment and highlight overlap available when no correction mark is involved', async () => {
        const { container } = renderEditor({
            initialContent: buildInitialContent('Hello', [
                { type: 'highlight', attrs: { color: '#fef08a' } },
            ]),
            pendingCommentMutation: {
                action: 'apply',
                taskNumber: 1,
                from: 1,
                to: 6,
                commentId: 'comment-1',
                color: '#22c55e',
                nonce: 1,
            },
        });

        await waitFor(() => {
            expect(container.querySelector('[data-comment-id="comment-1"]')).toBeTruthy();
        });

        expect(container.querySelector('[data-comment-id="comment-1"] mark, mark [data-comment-id="comment-1"]')).toBeTruthy();
    });

    it('renders unified comment marks without inline presentation styles while preserving data-comment-color', async () => {
        const { container } = renderEditor({
            initialContent: buildInitialContent('Hello', [
                { type: 'commentMark', attrs: { commentId: 'comment-1', color: '#4F7A8C' } },
            ]),
        });

        await waitFor(() => {
            expect(container.querySelector('[data-comment-id="comment-1"]')).toBeTruthy();
        });

        const markEl = container.querySelector('[data-comment-id="comment-1"]');
        expect(markEl).toHaveClass('comment-mark');
        expect(markEl).toHaveAttribute('data-comment-color', '#4F7A8C');
        expect(markEl?.getAttribute('style')).toBeNull();
    });

    it('renders a transient pending-comment underline on the selected source range without persisting a real comment mark', async () => {
        const { container, rerender } = renderEditor({
            pendingCommentDraft: buildPendingCommentDraft(),
        });

        await waitFor(() => {
            expect(container.querySelector('.pending-comment-preview')).toBeTruthy();
        });

        expect(container.querySelector('.pending-comment-preview')).toHaveAttribute('data-pending-comment-id', 'comment-draft-1');
        expect(container.querySelector('[data-comment-id]')).toBeNull();

        rerender(
            <EssayEditor
                {...baseProps}
                pendingCommentDraft={null}
            />,
        );

        await waitFor(() => {
            expect(container.querySelector('.pending-comment-preview')).toBeNull();
        });
    });

    it('prefers correction editing over comment clicks when old overlapping marks already exist', async () => {
        const onCommentMarkClick = vi.fn();
        const onCorrectionMarkClick = vi.fn();
        const { container } = renderEditor({
            onCommentMarkClick,
            onCorrectionMarkClick,
            comments: [{
                id: 'comment-1',
                taskNumber: 1,
                text: 'Keep this precise.',
                categoryId: 'cc',
                categoryLabel: 'CC',
                color: '#22c55e',
                status: 'active',
                anchorText: 'Hello',
                from: 1,
                to: 6,
                createdAt: 1,
                updatedAt: 1,
            }],
            initialContent: buildInitialContent('Hello', [
                { type: 'commentMark', attrs: { commentId: 'comment-1', color: '#22c55e' } },
                { type: 'correctionMark', attrs: { correctionText: 'Hi' } },
            ]),
        });

        await waitFor(() => {
            expect(container.querySelector('.correction-mark-replacement')).toBeTruthy();
        });

        fireEvent.click(container.querySelector('.correction-mark-replacement') as Element);

        await waitFor(() => {
            expect(onCorrectionMarkClick).toHaveBeenCalledWith(expect.objectContaining({
                selectedText: 'Hello',
                correctionText: 'Hi',
            }));
        });

        expect(onCommentMarkClick).not.toHaveBeenCalled();
    });

    it('lets the original source text keep comment-click behavior when a piggyback comment overlaps a correction', async () => {
        const onCommentMarkClick = vi.fn();
        const onCorrectionMarkClick = vi.fn();
        const { container } = renderEditor({
            onCommentMarkClick,
            onCorrectionMarkClick,
            comments: [{
                id: 'comment-1',
                taskNumber: 1,
                text: 'Keep this precise.',
                categoryId: 'cc',
                categoryLabel: 'CC',
                color: '#22c55e',
                status: 'active',
                anchorText: 'Hello',
                from: 1,
                to: 6,
                createdAt: 1,
                updatedAt: 1,
            }],
            initialContent: buildInitialContent('Hello', [
                { type: 'commentMark', attrs: { commentId: 'comment-1', color: '#22c55e' } },
                { type: 'correctionMark', attrs: { correctionText: 'Hi' } },
            ]),
        });

        await waitFor(() => {
            expect(container.querySelector('.correction-mark-original [data-comment-id="comment-1"]')).toBeTruthy();
        });

        fireEvent.click(container.querySelector('.correction-mark-original [data-comment-id="comment-1"]') as Element);

        expect(onCommentMarkClick).toHaveBeenCalledWith('comment-1', 0);
        expect(onCorrectionMarkClick).not.toHaveBeenCalled();
    });

    it('keeps the piggyback comment markup off the rendered correction replacement text', async () => {
        const { container } = renderEditor({
            comments: [{
                id: 'comment-1',
                taskNumber: 1,
                text: '<p>Reason</p>',
                categoryId: 'uncategorized',
                categoryLabel: 'Uncategorized',
                categoryColor: '#facc15',
                status: 'active',
                anchorText: 'Hello',
                from: 1,
                to: 6,
                createdAt: 1,
                updatedAt: 1,
            }],
            initialContent: buildInitialContent('Hello', [
                { type: 'commentMark', attrs: { commentId: 'comment-1', color: '#facc15' } },
                { type: 'correctionMark', attrs: { correctionId: 'correction-1', correctionText: 'Hi' } },
            ]),
        });

        await waitFor(() => {
            expect(container.querySelector('.correction-mark-replacement')).toBeTruthy();
        });

        expect(container.querySelector('.correction-mark-original [data-comment-id="comment-1"]')).toBeTruthy();
        expect(container.querySelector('.correction-mark-replacement')?.closest('[data-comment-id="comment-1"]')).toBeNull();
    });

    it('renders the essay hover tooltip through a body portal instead of inside the editor tree', async () => {
        const { container } = renderEditor({
            comments: [{
                id: 'comment-1',
                taskNumber: 1,
                text: '<p>Reason</p>',
                categoryId: 'uncategorized',
                categoryLabel: 'Uncategorized',
                categoryColor: '#facc15',
                status: 'active',
                anchorText: 'Hello',
                from: 1,
                to: 6,
                createdAt: 1,
                updatedAt: 1,
            }],
            initialContent: buildInitialContent('Hello', [
                { type: 'commentMark', attrs: { commentId: 'comment-1', color: '#facc15' } },
            ]),
        });

        await waitFor(() => {
            expect(container.querySelector('[data-comment-id="comment-1"]')).toBeTruthy();
        });

        const commentMark = container.querySelector('[data-comment-id="comment-1"]') as HTMLElement;
        Object.defineProperty(commentMark, 'getBoundingClientRect', {
            configurable: true,
            value: () => ({
                top: 100,
                right: 180,
                bottom: 120,
                left: 140,
                width: 40,
                height: 20,
                x: 140,
                y: 100,
                toJSON: () => ({}),
            }),
        });

        fireEvent.mouseMove(commentMark);

        await waitFor(() => {
            expect(document.body.querySelector('.essay-comment-tooltip')).toBeTruthy();
        });

        expect(document.body.querySelector('.essay-comment-tooltip')).toHaveAttribute('data-placement', 'bottom');
        expect(container.querySelector('.essay-comment-tooltip')).toBeNull();
    });

    it('backfills a correction id for legacy review-mode corrections so focus styling still works', async () => {
        const { container } = renderEditor({
            readOnly: true,
            focusedCorrectionId: 'correction-1-6',
            initialContent: buildInitialContent('Hello', [
                { type: 'correctionMark', attrs: { correctionText: 'Hi' } },
            ]),
        });

        await waitFor(() => {
            expect(container.querySelector('.correction-mark')).toHaveAttribute('data-correction-id', 'correction-1-6');
        });

        expect(container.querySelector('.correction-mark')).toHaveClass('correction-focused');
    });

    it('does not scroll the page when a saved comment becomes focused', async () => {
        const { container } = renderEditor({
            focusedCommentId: 'comment-1',
            comments: [{
                id: 'comment-1',
                taskNumber: 1,
                text: '<p>Reason</p>',
                categoryId: 'uncategorized',
                categoryLabel: 'Uncategorized',
                color: '#facc15',
                status: 'active',
                anchorText: 'Hello',
                from: 1,
                to: 6,
                createdAt: 1,
                updatedAt: 1,
            }],
            initialContent: buildInitialContent('Hello', [
                { type: 'commentMark', attrs: { commentId: 'comment-1', color: '#facc15' } },
            ]),
        });

        await waitFor(() => {
            expect(container.querySelector('[data-comment-id="comment-1"]')).toHaveClass('comment-focused');
        });

        expect(scrollIntoViewMock).not.toHaveBeenCalled();
    });

    it('does not scroll the page when a correction becomes focused', async () => {
        const { container } = renderEditor({
            focusedCorrectionId: 'correction-1',
            initialContent: buildInitialContent('Hello', [
                { type: 'correctionMark', attrs: { correctionId: 'correction-1', correctionText: 'Hi' } },
            ]),
        });

        await waitFor(() => {
            expect(container.querySelector('.correction-mark')).toHaveClass('correction-focused');
        });

        expect(scrollIntoViewMock).not.toHaveBeenCalled();
    });

    it('applies .cm-abut decoration ONLY to abutting distinct comment marks and not separated or same-id fragments', async () => {
        const { container } = renderEditor({
            initialContent: {
                type: 'doc',
                content: [
                    {
                        type: 'paragraph',
                        content: [
                            { type: 'text', text: 'First', marks: [{ type: 'commentMark', attrs: { commentId: 'c-1', color: '#4F7A8C' } }] },
                            { type: 'text', text: 'Second', marks: [{ type: 'commentMark', attrs: { commentId: 'c-2', color: '#6A67A6' } }] },
                            { type: 'text', text: 'BoldSame', marks: [{ type: 'commentMark', attrs: { commentId: 'c-2', color: '#6A67A6' } }, { type: 'bold' }] },
                            { type: 'text', text: ' gap ' },
                            { type: 'text', text: 'Third', marks: [{ type: 'commentMark', attrs: { commentId: 'c-3', color: '#6B7330' } }] },
                        ],
                    },
                ],
            },
        });

        await waitFor(() => {
            expect(container.querySelector('[data-comment-id="c-2"]')).toBeTruthy();
        });

        const abutNodes = container.querySelectorAll('.cm-abut');
        expect(abutNodes).toHaveLength(1);
        expect(abutNodes[0]?.textContent).toBe('Second');
    });

    it('renders shared EditorialHighlight with .essay-editorial-highlight and nested .correction-mark-arrow preserving textContent', async () => {
        const { container } = renderEditor({
            initialContent: buildInitialContent('Hello', [
                { type: 'highlight' },
            ]),
            pendingCorrection: buildPendingCorrection({ from: 7, to: 12, correctionText: 'earth' }),
        });

        await waitFor(() => {
            expect(container.querySelector('mark.essay-editorial-highlight')).toBeTruthy();
            expect(container.querySelector('.correction-mark-arrow')).toBeTruthy();
        });

        expect(container.querySelector('.correction-mark-arrow')?.textContent).toBe(' \u2192 ');
        expect(container.querySelector('.correction-mark-replacement')?.textContent).toBe(' \u2192 earth');
    });

    it('fires onMarksReconcile with EssayHistoryOrigin and docJson on undo/redo and skips when no history step runs', async () => {
        const onMarksReconcile = vi.fn();
        const { container, rerender } = renderEditor({
            onMarksReconcile,
        });

        await waitFor(() => {
            expect(container.querySelector('[aria-label="Undo"]')).toBeDisabled();
        });

        // Apply a comment mark so there is a real ProseMirror history step
        rerender(
            <EssayEditor
                {...baseProps}
                onMarksReconcile={onMarksReconcile}
                pendingCommentMutation={{
                    taskNumber: 1,
                    action: 'apply',
                    commentId: 'c-hist-1',
                    color: '#4F7A8C',
                    from: 1,
                    to: 6,
                    nonce: 1,
                }}
            />,
        );

        await waitFor(() => {
            expect(container.querySelector('[data-comment-id="c-hist-1"]')).toBeTruthy();
            expect(container.querySelector('[aria-label="Undo"]')).not.toBeDisabled();
        });

        fireEvent.click(container.querySelector('[aria-label="Undo"]') as Element);

        await waitFor(() => {
            expect(onMarksReconcile).toHaveBeenCalledTimes(1);
        });
        const undoPayload = onMarksReconcile.mock.calls[0][0];
        expect(undoPayload.origin).toBe('undo');
        expect(undoPayload.previousCommentIds.has('c-hist-1')).toBe(true);
        expect(undoPayload.presentCommentIds.has('c-hist-1')).toBe(false);
        expect(undoPayload.docJson).toEqual(expect.objectContaining({ type: 'doc' }));

        // Redo restores the mark
        fireEvent.click(container.querySelector('[aria-label="Redo"]') as Element);

        await waitFor(() => {
            expect(onMarksReconcile).toHaveBeenCalledTimes(2);
        });
        const redoPayload = onMarksReconcile.mock.calls[1][0];
        expect(redoPayload.origin).toBe('redo');
        expect(redoPayload.previousCommentIds.has('c-hist-1')).toBe(false);
        expect(redoPayload.presentCommentIds.has('c-hist-1')).toBe(true);
    });

    it('renders neutral gutter markers without inline backgroundColor and opens Top-Layer cluster jump menu for same-line comments', async () => {
        const onGutterDotClick = vi.fn();
        const { container } = renderEditor({
            onGutterDotClick,
            commentOrderById: { 'c-1': 1, 'c-2': 2 },
            comments: [
                {
                    id: 'c-1',
                    taskNumber: 1,
                    text: '<p>First</p>',
                    categoryId: 'ta',
                    categoryLabel: 'TA',
                    color: '#4F7A8C',
                    status: 'active',
                    anchorText: 'Hello',
                    from: 1,
                    to: 6,
                    createdAt: 1,
                    updatedAt: 1,
                },
                {
                    id: 'c-2',
                    taskNumber: 1,
                    text: '<p>Second</p>',
                    categoryId: 'gra',
                    categoryLabel: 'GRA',
                    color: '#9B5A72',
                    status: 'active',
                    anchorText: 'world',
                    from: 7,
                    to: 12,
                    createdAt: 2,
                    updatedAt: 2,
                },
            ],
            commentPositions: [
                { commentId: 'c-1', color: '#4F7A8C', top: 48 },
                { commentId: 'c-2', color: '#9B5A72', top: 52 },
            ],
        });

        await waitFor(() => {
            expect(container.querySelector('.gutter-marker.is-cluster')).toBeTruthy();
        });

        const clusterBtn = container.querySelector('.gutter-marker.is-cluster') as HTMLButtonElement;
        expect(clusterBtn.style.backgroundColor).toBe('');
        expect(clusterBtn).toHaveAttribute('aria-label', 'Comments #1, #2 on this line');

        fireEvent.click(clusterBtn);

        const menu = await waitFor(() => {
            const el = document.body.querySelector('[role="menu"]');
            expect(el).toBeTruthy();
            return el as HTMLElement;
        });

        const items = menu.querySelectorAll('[role="menuitem"]');
        expect(items).toHaveLength(2);
        expect(items[0]?.textContent).toContain('#1 · TA');
        expect(items[1]?.textContent).toContain('#2 · GRA');

        fireEvent.click(items[1] as Element);
        expect(onGutterDotClick).toHaveBeenCalledWith('c-2', expect.any(Number));
    });

    it('suppresses the hover tooltip when isCommentCardVisible returns true', async () => {
        const { container } = renderEditor({
            isCommentCardVisible: (id) => id === 'comment-1',
            comments: [{
                id: 'comment-1',
                taskNumber: 1,
                text: '<p>Visible in rail</p>',
                categoryId: 'gra',
                categoryLabel: 'GRA',
                color: '#9B5A72',
                status: 'active',
                anchorText: 'Hello',
                from: 1,
                to: 6,
                createdAt: 1,
                updatedAt: 1,
            }],
            initialContent: buildInitialContent('Hello', [
                { type: 'commentMark', attrs: { commentId: 'comment-1', color: '#9B5A72' } },
            ]),
        });

        await waitFor(() => {
            expect(container.querySelector('[data-comment-id="comment-1"]')).toBeTruthy();
        });

        fireEvent.mouseMove(container.querySelector('[data-comment-id="comment-1"]') as Element);
        expect(document.body.querySelector('.essay-comment-tooltip')).toBeNull();
    });

    it('renders isolated .quick-comment-selection-preview separate from PendingCommentPreview and clears on null', async () => {
        const { container, rerender } = renderEditor({
            pendingCommentDraft: buildPendingCommentDraft({ from: 7, to: 12, anchorText: 'world' }),
            quickCommentSelectionSnapshot: {
                taskNumber: 1,
                from: 1,
                to: 6,
                selectedText: 'Hello',
                docRevision: 0,
                rect: { top: 20, bottom: 40, left: 10, right: 80 },
            },
        });

        await waitFor(() => {
            expect(container.querySelector('.quick-comment-selection-preview')).toBeTruthy();
            expect(container.querySelector('.pending-comment-preview')).toBeTruthy();
        });

        const qcPreview = container.querySelector('.quick-comment-selection-preview');
        expect(qcPreview?.textContent).toBe('Hello');
        expect(qcPreview).not.toHaveAttribute('data-pending-comment-id');
        expect(qcPreview).not.toHaveAttribute('data-comment-id');

        rerender(
            <EssayEditor
                {...baseProps}
                pendingCommentDraft={buildPendingCommentDraft({ from: 7, to: 12, anchorText: 'world' })}
                quickCommentSelectionSnapshot={null}
            />,
        );

        await waitFor(() => {
            expect(container.querySelector('.quick-comment-selection-preview')).toBeNull();
            expect(container.querySelector('.pending-comment-preview')).toBeTruthy();
        });
    });

    it('enforces Contract 3 five-invariant snapshot validation and rejects stale docRevision or invalid bounds with a toast', async () => {
        const onAddComment = vi.fn();
        const onQuickCommentRejected = vi.fn();

        const { container, rerender } = render(
            <>
                <EssayEditor
                    {...baseProps}
                    onAddComment={onAddComment}
                    onQuickCommentRejected={onQuickCommentRejected}
                />
                <ToastContainer />
            </>,
        );

        await waitFor(() => {
            expect(container.querySelector('.ProseMirror')).toBeTruthy();
        });

        // Apply a correction to increment docRevisionRef from 0 -> 1
        rerender(
            <>
                <EssayEditor
                    {...baseProps}
                    onAddComment={onAddComment}
                    onQuickCommentRejected={onQuickCommentRejected}
                    pendingCorrection={buildPendingCorrection({ nonce: 1 })}
                />
                <ToastContainer />
            </>,
        );

        await waitFor(() => {
            expect(container.querySelector('.correction-mark')).toBeTruthy();
        });

        const invalidCases = [
            // Stale docRevision (0 instead of 1)
            buildPendingQuickComment({ docRevision: 0, nonce: 10 }),
            // Negative from
            buildPendingQuickComment({ from: -1, to: 4, docRevision: 1, nonce: 11 }),
            // Reversed bounds
            buildPendingQuickComment({ from: 6, to: 1, docRevision: 1, nonce: 12 }),
            // Empty range
            buildPendingQuickComment({ from: 3, to: 3, docRevision: 1, nonce: 13 }),
            // Out of bounds
            buildPendingQuickComment({ from: 1, to: 999, docRevision: 1, nonce: 14 }),
            // Mismatched text
            buildPendingQuickComment({ from: 1, to: 6, selectedText: 'Different', docRevision: 1, nonce: 15 }),
        ];

        for (const badCmd of invalidCases) {
            rerender(
                <>
                    <EssayEditor
                        {...baseProps}
                        onAddComment={onAddComment}
                        onQuickCommentRejected={onQuickCommentRejected}
                        pendingCorrection={buildPendingCorrection({ nonce: 1 })}
                        pendingQuickComment={badCmd}
                    />
                    <ToastContainer />
                </>,
            );
        }

        await waitFor(() => {
            expect(onQuickCommentRejected).toHaveBeenCalledTimes(invalidCases.length);
        });
        expect(onAddComment).not.toHaveBeenCalled();
        expect(onQuickCommentRejected).toHaveBeenLastCalledWith(
            'Selection changed — highlight the text again to insert.',
        );
    });
});
