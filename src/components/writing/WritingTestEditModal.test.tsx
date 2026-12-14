import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '../../test/test-utils';
import userEvent from '@testing-library/user-event';
import WritingTestEditModal from './WritingTestEditModal';
import type { WritingTestDraft } from '../../types/ielts-writing.types';

const trackActionMock = vi.fn();
const saveWritingDraftMock = vi.fn();
const publishWritingTestMock = vi.fn();

vi.mock('../../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({
        trackAction: trackActionMock,
    }),
}));

vi.mock('../../services/writingTestService', () => ({
    saveWritingDraft: (...args: unknown[]) => saveWritingDraftMock(...args),
    publishWritingTest: (...args: unknown[]) => publishWritingTestMock(...args),
}));

vi.mock('../../services/r2Storage', () => ({
    default: {
        isTempFile: vi.fn(() => false),
        moveToPermanent: vi.fn(),
    },
}));

const baseDraft: WritingTestDraft = {
    id: 'writing-draft-1',
    userId: 'teacher-1',
    testType: 'IELTS',
    skill: 'Writing',
    isPublic: false,
    status: 'published',
    publishedTestId: 'test-1',
    createdAt: new Date('2026-04-01T00:00:00Z'),
    updatedAt: new Date('2026-04-01T01:00:00Z'),
    metadata: {
        title: 'Writing Mock 1',
        description: 'Practice set',
        duration: 60,
        format: 'full-test',
        difficulty: 'advanced',
        targetBand: 7,
        tags: ['academic'],
    },
    tasks: [
        {
            taskNumber: 1,
            taskType: 'line-graph',
            promptText: 'Describe the chart.',
            promptImageUrl: 'https://example.com/chart.png',
            wordMinimum: 150,
            recommendedTimeMinutes: 20,
            modelAnswer: 'Task 1 model answer',
            showModelAnswerToStudent: false,
        },
        {
            taskNumber: 2,
            taskType: 'opinion',
            promptText: 'Discuss both views and give your opinion.',
            wordMinimum: 250,
            recommendedTimeMinutes: 40,
            modelAnswer: 'Task 2 model answer',
            showModelAnswerToStudent: false,
        },
    ],
};

function renderModal(props: Partial<Parameters<typeof WritingTestEditModal>[0]> = {}) {
    const onClose = vi.fn();
    const onSaved = vi.fn();
    const onPublished = vi.fn();

    render(
        <WritingTestEditModal
            draft={baseDraft}
            isOpen={true}
            onClose={onClose}
            onSaved={onSaved}
            onPublished={onPublished}
            {...props}
        />
    );

    return { onClose, onSaved, onPublished };
}

describe('WritingTestEditModal', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal('alert', vi.fn());
        vi.stubGlobal('confirm', vi.fn(() => true));
    });

    it('renders the hydrated writing draft in the shared edit shell', async () => {
        const user = userEvent.setup();
        renderModal();

        expect(screen.getByRole('dialog')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /questions/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /context & resources/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /settings/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /save changes/i })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /publish updates/i })).not.toBeInTheDocument();
        expect(screen.getByText('Writing Mock 1')).toBeInTheDocument();
        expect(await screen.findByDisplayValue('Describe the chart.')).toBeInTheDocument();
        expect(screen.getByText('Discuss both views and give your opinion.')).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: /context & resources/i }));

        expect(await screen.findByRole('heading', { name: /test metadata/i })).toBeInTheDocument();
    });

    it('disables the task that is not part of a single-task writing format and publishes only the active task', async () => {
        const user = userEvent.setup();
        const task1OnlyDraft: WritingTestDraft = {
            ...baseDraft,
            metadata: {
                ...baseDraft.metadata,
                duration: 20,
                format: 'task1-only',
            },
            tasks: [baseDraft.tasks[0]],
        };

        renderModal({ draft: task1OnlyDraft });
        publishWritingTestMock.mockResolvedValue({
            success: true,
            testId: 'test-1',
            draftId: 'writing-draft-1',
        });

        expect(await screen.findByDisplayValue('Describe the chart.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /task 2/i })).toBeDisabled();

        await user.click(screen.getByRole('button', { name: /save changes/i }));

        await waitFor(() => {
            expect(publishWritingTestMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    metadata: expect.objectContaining({ format: 'task1-only' }),
                    tasks: [
                        expect.objectContaining({
                            taskNumber: 1,
                            promptText: 'Describe the chart.',
                        }),
                    ],
                })
            );
        });
        expect(vi.mocked(globalThis.alert)).not.toHaveBeenCalledWith(
            'Please fix all validation errors before publishing.'
        );
    });

    it('publishes a published writing test from the primary save action without warning confirmation', async () => {
        const user = userEvent.setup();
        const draftWithWarning: WritingTestDraft = {
            ...baseDraft,
            tasks: [
                baseDraft.tasks[0],
                { ...baseDraft.tasks[1], modelAnswer: undefined },
            ],
        };
        const { onClose, onPublished } = renderModal({ draft: draftWithWarning });

        publishWritingTestMock.mockResolvedValue({
            success: true,
            testId: 'test-1',
            draftId: 'writing-draft-1',
        });

        await user.click(screen.getByRole('button', { name: /save changes/i }));

        await waitFor(() => {
            expect(publishWritingTestMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    id: 'writing-draft-1',
                    userId: 'teacher-1',
                    testType: 'IELTS',
                    skill: 'Writing',
                    isPublic: false,
                })
            );
        });

        expect(saveWritingDraftMock).not.toHaveBeenCalled();
        expect(vi.mocked(globalThis.confirm)).not.toHaveBeenCalled();
        expect(onPublished).toHaveBeenCalledWith('test-1', 'writing-draft-1');
        expect(onClose).toHaveBeenCalled();
        expect(trackActionMock).toHaveBeenCalledWith(
            'publishTest',
            expect.objectContaining({
                draftId: 'writing-draft-1',
                testId: 'test-1',
                source: 'writing_edit_modal',
            })
        );
    });

    it('saves draft-only changes for an unpublished writing draft', async () => {
        const user = userEvent.setup();
        const { onSaved } = renderModal({
            draft: {
                ...baseDraft,
                status: 'editing',
                publishedTestId: undefined,
            },
        });

        saveWritingDraftMock.mockResolvedValue({
            success: true,
            draftId: 'writing-draft-1',
        });

        await user.click(screen.getByRole('button', { name: /settings/i }));
        await user.click(screen.getByRole('checkbox'));
        await user.click(screen.getByRole('button', { name: /save draft/i }));

        await waitFor(() => {
            expect(saveWritingDraftMock).toHaveBeenCalledWith(
                'teacher-1',
                expect.objectContaining({
                    id: 'writing-draft-1',
                    isPublic: true,
                    metadata: expect.objectContaining({
                        title: 'Writing Mock 1',
                        format: 'full-test',
                    }),
                    tasks: expect.arrayContaining([
                        expect.objectContaining({ taskNumber: 1 }),
                        expect.objectContaining({ taskNumber: 2 }),
                    ]),
                })
            );
        });

        expect(onSaved).toHaveBeenCalledWith('writing-draft-1');
        expect(trackActionMock).toHaveBeenCalledWith(
            'saveDraft',
            expect.objectContaining({
                draftId: 'writing-draft-1',
                source: 'writing_edit_modal',
            })
        );
        expect(trackActionMock).toHaveBeenCalledWith(
            'toggleVisibility',
            expect.objectContaining({
                draftId: 'writing-draft-1',
                isPublic: true,
                source: 'writing_edit_modal',
            })
        );
    });

    it('publishes an unpublished draft from the secondary action', async () => {
        const user = userEvent.setup();
        const { onClose, onPublished } = renderModal({
            draft: {
                ...baseDraft,
                status: 'editing',
                publishedTestId: undefined,
            },
        });

        publishWritingTestMock.mockResolvedValue({
            success: true,
            testId: 'test-2',
            draftId: 'writing-draft-1',
        });

        await user.click(screen.getByRole('button', { name: /settings/i }));
        await user.click(screen.getByRole('checkbox'));
        await user.click(screen.getByRole('button', { name: /publish test/i }));

        await waitFor(() => {
            expect(publishWritingTestMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    id: 'writing-draft-1',
                    userId: 'teacher-1',
                    testType: 'IELTS',
                    skill: 'Writing',
                    isPublic: true,
                    metadata: expect.objectContaining({
                        title: 'Writing Mock 1',
                    }),
                })
            );
        });

        expect(onPublished).toHaveBeenCalledWith('test-2', 'writing-draft-1');
        expect(onClose).toHaveBeenCalled();
        expect(trackActionMock).toHaveBeenCalledWith(
            'publishTest',
            expect.objectContaining({
                draftId: 'writing-draft-1',
                testId: 'test-2',
                source: 'writing_edit_modal',
            })
        );
    });

    it('uses native TeacherConfirmDialog instead of window.confirm when closing with unsaved changes', async () => {
        const user = userEvent.setup();
        const { onClose } = renderModal({
            draft: {
                ...baseDraft,
                status: 'editing',
                publishedTestId: undefined,
            },
        });

        await user.click(screen.getByRole('button', { name: /settings/i }));
        await user.click(screen.getByRole('checkbox'));
        await user.click(screen.getByRole('button', { name: /cancel/i }));

        expect(vi.mocked(globalThis.confirm)).not.toHaveBeenCalled();
        expect(screen.getByText('Discard unsaved changes?')).toBeInTheDocument();
        expect(onClose).not.toHaveBeenCalled();

        await user.click(screen.getByRole('button', { name: /^discard$/i }));
        expect(onClose).toHaveBeenCalledOnce();
    });

    it('uses native TeacherConfirmDialog for publish warnings on unpublished drafts', async () => {
        const user = userEvent.setup();
        const draftWithWarning: WritingTestDraft = {
            ...baseDraft,
            status: 'editing',
            publishedTestId: undefined,
            tasks: [
                baseDraft.tasks[0],
                { ...baseDraft.tasks[1], modelAnswer: undefined },
            ],
        };
        const { onClose, onPublished } = renderModal({ draft: draftWithWarning });
        publishWritingTestMock.mockResolvedValue({
            success: true,
            testId: 'test-warn-1',
            draftId: 'writing-draft-1',
        });

        await user.click(screen.getByRole('button', { name: /publish test/i }));

        expect(vi.mocked(globalThis.confirm)).not.toHaveBeenCalled();
        expect(screen.getByText('Publish with warnings?')).toBeInTheDocument();
        expect(publishWritingTestMock).not.toHaveBeenCalled();

        await user.click(screen.getByRole('button', { name: /publish anyway/i }));
        await waitFor(() => {
            expect(publishWritingTestMock).toHaveBeenCalledOnce();
        });
        expect(onPublished).toHaveBeenCalledWith('test-warn-1', 'writing-draft-1');
        expect(onClose).toHaveBeenCalledOnce();
    });

    it('cancels inline title editing on Escape without closing the modal', async () => {
        const user = userEvent.setup();
        const { onClose } = renderModal();

        await user.click(screen.getByRole('button', { name: /writing mock 1/i }));
        const titleInput = screen.getByLabelText('Test title');
        await user.clear(titleInput);
        await user.type(titleInput, 'Renamed Title');

        const escapeEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        titleInput.dispatchEvent(escapeEvent);

        expect(escapeEvent.defaultPrevented).toBe(true);
        expect(onClose).not.toHaveBeenCalled();
        expect(screen.queryByText('Discard unsaved changes?')).not.toBeInTheDocument();
        expect(await screen.findByRole('button', { name: /writing mock 1/i })).toBeInTheDocument();
    });
});
