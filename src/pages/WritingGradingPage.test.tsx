import React, { forwardRef, useImperativeHandle } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastContainer, toast } from '../components/modern/ToastNotification';
import WritingGradingPage from './WritingGradingPage';

const {
    trackActionMock,
    navigateToMock,
    logoutMock,
    storageGetMock,
    storageSetMock,
    storageRemoveMock,
    sessionStoreGetStringMock,
    sessionStoreSetMock,
    getWritingSubmissionForGradingMock,
    saveGradingDraftMock,
    publishGradingMock,
    discardPrivateDraftMock,
    acquireWritingGradingLockMock,
    cancelWritingGradingLockDisconnectMock,
    getWritingGradingLockMock,
    releaseWritingGradingLockMock,
    renewWritingGradingLockMock,
    subscribeWritingGradingLockMock,
    lockSubscriberRef,
    getTeacherQuickCommentPresetsMock,
    addTeacherQuickCommentPresetMock,
    updateTeacherQuickCommentPresetMock,
    deleteTeacherQuickCommentPresetMock,
    getWritingTestTaskReferencesMock,
    getWritingSuggestionCacheMock,
    getOrCreateWritingSuggestionCacheMock,
    updateWritingSuggestionReviewStatusMock,
    essayEditorPropsRef,
    commentSidebarPropsRef,
    connectorBridgePropsRef,
    quickCommentsPropsRef,
    criteriaScoringPropsRef,
    focusCommentMarkMock,
    captureSelectionSnapshotMock,
    locationStateRef,
} = vi.hoisted(() => ({
    trackActionMock: vi.fn(),
    navigateToMock: vi.fn(),
    logoutMock: vi.fn(),
    storageGetMock: vi.fn(),
    storageSetMock: vi.fn(),
    storageRemoveMock: vi.fn(),
    sessionStoreGetStringMock: vi.fn(),
    sessionStoreSetMock: vi.fn(),
    getWritingSubmissionForGradingMock: vi.fn(),
    saveGradingDraftMock: vi.fn(),
    publishGradingMock: vi.fn(),
    discardPrivateDraftMock: vi.fn(),
    acquireWritingGradingLockMock: vi.fn(),
    cancelWritingGradingLockDisconnectMock: vi.fn(),
    getWritingGradingLockMock: vi.fn(),
    releaseWritingGradingLockMock: vi.fn(),
    renewWritingGradingLockMock: vi.fn(),
    subscribeWritingGradingLockMock: vi.fn(),
    lockSubscriberRef: { current: null as ((lock: any) => void) | null },
    getTeacherQuickCommentPresetsMock: vi.fn(),
    addTeacherQuickCommentPresetMock: vi.fn(),
    updateTeacherQuickCommentPresetMock: vi.fn(),
    deleteTeacherQuickCommentPresetMock: vi.fn(),
    getWritingTestTaskReferencesMock: vi.fn(),
    getWritingSuggestionCacheMock: vi.fn(),
    getOrCreateWritingSuggestionCacheMock: vi.fn(),
    updateWritingSuggestionReviewStatusMock: vi.fn(),
    essayEditorPropsRef: { current: null as any },
    commentSidebarPropsRef: { current: null as any },
    connectorBridgePropsRef: { current: null as any },
    quickCommentsPropsRef: { current: null as any },
    criteriaScoringPropsRef: { current: null as any },
    focusCommentMarkMock: vi.fn(),
    captureSelectionSnapshotMock: vi.fn(),
    locationStateRef: { current: null as unknown },
}));

vi.mock('../styles/teacher-workspace.css', () => ({}));
vi.mock('./WritingGradingPage.css', () => ({}));

vi.mock('react-router-dom', async () => {
    const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');

    return {
        ...actual,
        useParams: () => ({ submissionId: 'submission-1' }),
        useLocation: () => ({ state: locationStateRef.current }),
    };
});

vi.mock('../hooks/useAuth', () => ({
    useAuth: () => ({
        user: {
            uid: 'teacher-1',
            displayName: 'Teacher One',
            email: 'teacher@test.com',
        },
        profile: {
            displayName: 'Teacher One',
        },
        logout: logoutMock,
    }),
}));

vi.mock('../hooks/useAppNavigate', () => ({
    useAppNavigate: () => ({
        navigateTo: navigateToMock,
        goBack: vi.fn(),
    }),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({
        trackAction: trackActionMock,
    }),
}));

vi.mock('../core/platform', () => ({
    storage: {
        get: storageGetMock,
        set: storageSetMock,
        remove: storageRemoveMock,
    },
    sessionStore: {
        getString: sessionStoreGetStringMock,
        set: sessionStoreSetMock,
    },
    useScreenSize: () => ({
        isDesktop: true,
        isStudentDesktop: true,
        isMobile: false,
        isTablet: false,
        width: 1440,
        height: 900,
    }),
}));

vi.mock('../components/ai/AIMaintenanceBanner', () => ({
    __esModule: true,
    default: () => null,
}));

vi.mock('../services/writingSubmissionService', () => ({
    getWritingSubmissionForGrading: getWritingSubmissionForGradingMock,
    saveGradingDraft: saveGradingDraftMock,
    publishGrading: publishGradingMock,
    discardPrivateDraft: discardPrivateDraftMock,
}));

vi.mock('../services/writingGradingLockService', () => ({
    WRITING_GRADING_LOCK_HEARTBEAT_MS: 10000,
    acquireWritingGradingLock: acquireWritingGradingLockMock,
    cancelWritingGradingLockDisconnect: cancelWritingGradingLockDisconnectMock,
    getWritingGradingLock: getWritingGradingLockMock,
    releaseWritingGradingLock: releaseWritingGradingLockMock,
    renewWritingGradingLock: renewWritingGradingLockMock,
    subscribeWritingGradingLock: subscribeWritingGradingLockMock,
}));

vi.mock('../services/writingQuickCommentPresetService', () => ({
    DEFAULT_QUICK_COMMENT_PRESETS: [],
    addTeacherQuickCommentPreset: addTeacherQuickCommentPresetMock,
    updateTeacherQuickCommentPreset: updateTeacherQuickCommentPresetMock,
    deleteTeacherQuickCommentPreset: deleteTeacherQuickCommentPresetMock,
    getTeacherQuickCommentPresets: getTeacherQuickCommentPresetsMock,
}));

vi.mock('../services/writingTestService', () => ({
    getWritingTestTaskReferences: getWritingTestTaskReferencesMock,
}));

vi.mock('../services/writingSuggestionService', () => ({
    getWritingSuggestionCache: getWritingSuggestionCacheMock,
    getOrCreateWritingSuggestionCache: getOrCreateWritingSuggestionCacheMock,
    updateWritingSuggestionReviewStatus: updateWritingSuggestionReviewStatusMock,
}));

vi.mock('../components/writing-grading/EssayEditor', () => {
    const MockEssayEditor = forwardRef((props: any, ref) => {
        essayEditorPropsRef.current = props;
        useImperativeHandle(props.editorRef ?? ref, () => ({
            undo: vi.fn(),
            redo: vi.fn(),
            scrollToComment: vi.fn(),
            focusCommentMark: focusCommentMarkMock,
            getDoc: vi.fn(() => null),
            captureSelectionSnapshot: captureSelectionSnapshotMock,
            getDocRevision: () => 0,
            canUndo: () => false,
            canRedo: () => false,
        }));

        return (
            <div data-testid="essay-editor" id="essay-editor-container">
                {props.toolbarSlot}
                <div className="essay-editor-body">
                    <span data-comment-id="comment-1">Hello</span>
                </div>
                Essay Editor
                <button
                    type="button"
                    onClick={() => props.onCorrectionRequest?.(1, 6, 'Hello')}
                >
                    Mock Open Correction
                </button>
                <button
                    type="button"
                    onClick={() => props.onCommentMarkClick?.('comment-1', 222)}
                >
                    Mock Click Comment Mark
                </button>
            </div>
        );
    });

    return {
        __esModule: true,
        default: MockEssayEditor,
    };
});

vi.mock('../components/writing-grading/CommentConnectorBridge', () => ({
    __esModule: true,
    default: (props: any) => {
        connectorBridgePropsRef.current = props;
        return null;
    },
}));

vi.mock('../components/writing-grading/CommentSidebar', () => ({
    __esModule: true,
    default: (props: any) => {
        commentSidebarPropsRef.current = props;
        return (
            <div data-testid="comment-sidebar-props">
                {`focused:${props.focusedCommentId ?? 'none'};anchor:${props.focusedCommentAnchorViewportTop ?? 'null'};request:${props.focusedCommentRequestKey ?? 0}`}
            </div>
        );
    },
}));

vi.mock('../components/writing-grading/QuickCommentsDialog', () => ({
    __esModule: true,
    default: (props: any) => {
        quickCommentsPropsRef.current = props;
        return props.open ? <div data-testid="quick-comments-mock">Quick Comments Open</div> : null;
    },
}));

vi.mock('../components/writing-grading/CorrectionPopup', () => ({
    __esModule: true,
    default: (props: any) => (
        props.isOpen ? (
            <div data-testid="correction-popup">
                {props.selectedText}
                <button type="button" onClick={() => props.onApply?.('Improved text', 'Reason from correction')}>
                    Mock Apply Correction
                </button>
                {props.onDelete ? (
                    <button type="button" onClick={() => props.onDelete?.()}>
                        Mock Delete Correction
                    </button>
                ) : null}
            </div>
        ) : null
    ),
}));

vi.mock('../components/writing-grading/CriteriaScoringPanel', () => ({
    __esModule: true,
    default: (props: any) => {
        criteriaScoringPropsRef.current = props;
        return (
            <div>
                Criteria Panel
                <button
                    type="button"
                    onClick={(event) => props.onToggleBandGuide?.(!props.bandGuideOpen, event.currentTarget)}
                >
                    Mock Band Guide Toggle
                </button>
            </div>
        );
    },
}));

vi.mock('../components/writing-grading/TabbedFeedbackEditor', () => ({
    __esModule: true,
    default: () => <div>Feedback Editor</div>,
}));

vi.mock('../components/writing-grading/GradingAuditTrail', () => ({
    __esModule: true,
    default: () => <div>Audit Trail</div>,
}));

vi.mock('../components/writing-grading/WritingSuggestionsReviewModal', () => ({
    __esModule: true,
    default: () => null,
}));

vi.mock('../components/writing-grading/WritingSuggestionsPanel', () => ({
    __esModule: true,
    default: ({
        approvalBlockedReason,
    }: {
        approvalBlockedReason?: string | null;
    }) => <div>{approvalBlockedReason || 'Suggestions Ready'}</div>,
}));

function createTaskState(taskNumber: 1 | 2, overrides: Record<string, unknown> = {}) {
    return {
        taskNumber,
        markedContent: null,
        comments: [],
        corrections: [],
        isVoided: false,
        criteriaScores: taskNumber === 1
            ? { TA: 6, CC: 6, LR: 6, GRA: 6 }
            : { TR: 7, CC: 7, LR: 7, GRA: 7 },
        taskBand: taskNumber === 1 ? 6 : 7,
        taskSummary: '<p>Task summary</p>',
        perCriteriaFeedback: taskNumber === 1
            ? { TA: '', CC: '', LR: '', GRA: '' }
            : { TR: '', CC: '', LR: '', GRA: '' },
        ...overrides,
    };
}

function createSubmissionForGrading(options: {
    task1?: Record<string, unknown>;
    task2?: Record<string, unknown>;
    pendingCommentDrafts?: Record<string, unknown>;
}) {
    return {
        success: true,
        data: {
            submission: {
                id: 'submission-1',
                studentId: 'student-1',
                studentName: 'Student One',
                context: { type: 'solo-practice' },
                testMeta: {
                    testId: 'test-1',
                    testTitle: 'IELTS Writing',
                    format: 'full-test',
                    duration: 60,
                },
                tasks: [
                    {
                        taskNumber: 1,
                        taskType: 'report',
                        promptText: 'Task 1 prompt',
                        wordMinimum: 150,
                        essayText: 'Task 1 essay',
                        wordCount: 180,
                        activeTimeSeconds: 900,
                    },
                    {
                        taskNumber: 2,
                        taskType: 'essay',
                        promptText: 'Task 2 prompt',
                        wordMinimum: 250,
                        essayText: 'Task 2 essay',
                        wordCount: 260,
                        activeTimeSeconds: 1500,
                    },
                ],
                submittedAt: 100,
                totalElapsedTimeSeconds: 2400,
                pasteAttemptCount: 0,
                markingStatus: 'pending-review',
                publishedGrading: null,
                gradingDraftMeta: null,
                grading: null,
                annotations: [],
                auditTrail: [],
            },
            publishedGrading: null,
            gradingDraft: {
                submissionId: 'submission-1',
                version: 1,
                ownerTeacherId: 'teacher-1',
                ownerTeacherName: 'Teacher One',
                basedOnPublishedVersion: 0,
                createdAt: 100,
                updatedAt: 200,
                overallSummary: '',
                perTask: {
                    1: createTaskState(1, options.task1),
                    2: createTaskState(2, options.task2),
                },
                pendingCommentDrafts: options.pendingCommentDrafts ?? {},
            },
        },
    };
}

async function openEditingMode() {
    render(<WritingGradingPage />);

    await waitFor(() => {
        expect(getWritingSubmissionForGradingMock).toHaveBeenCalled();
    });

    const entryBtn = await screen.findByRole('button', { name: /Resume Draft|Start Grading/ });
    fireEvent.click(entryBtn);

    await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Submit Grading' })).toBeInTheDocument();
    });
}

describe('WritingGradingPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        toast.clear();
        essayEditorPropsRef.current = null;
        commentSidebarPropsRef.current = null;
        connectorBridgePropsRef.current = null;
        quickCommentsPropsRef.current = null;
        criteriaScoringPropsRef.current = null;
        captureSelectionSnapshotMock.mockReturnValue({
            taskNumber: 1,
            from: 1,
            to: 6,
            selectedText: 'Hello',
            docRevision: 0,
            rect: { top: 120, bottom: 144, left: 100, right: 200 },
        });
        locationStateRef.current = null;
        storageGetMock.mockResolvedValue(null);
        storageSetMock.mockResolvedValue(undefined);
        storageRemoveMock.mockResolvedValue(undefined);
        sessionStoreGetStringMock.mockResolvedValue('tab-session-1');
        sessionStoreSetMock.mockResolvedValue(undefined);
        getTeacherQuickCommentPresetsMock.mockResolvedValue([]);
        updateTeacherQuickCommentPresetMock.mockResolvedValue([]);
        getWritingTestTaskReferencesMock.mockResolvedValue({});
        getWritingSuggestionCacheMock.mockResolvedValue({
            submissionId: 'submission-1',
            status: 'ready',
            updatedAt: 100,
            perTask: {},
            generatedFromEssayHashByTask: {},
            reviewStateByTask: {},
            runStateByTask: {},
        });
        getOrCreateWritingSuggestionCacheMock.mockResolvedValue({
            success: true,
            data: {
                submissionId: 'submission-1',
                status: 'ready',
                updatedAt: 100,
                perTask: {},
                generatedFromEssayHashByTask: {},
                reviewStateByTask: {},
                runStateByTask: {},
            },
        });
        updateWritingSuggestionReviewStatusMock.mockResolvedValue({
            success: true,
            data: {
                submissionId: 'submission-1',
                status: 'ready',
                updatedAt: 100,
                perTask: {},
                generatedFromEssayHashByTask: {},
                reviewStateByTask: {},
                runStateByTask: {},
            },
        });
        acquireWritingGradingLockMock.mockImplementation(async ({
            submissionId,
            teacherId,
            teacherName,
            sessionId,
        }: {
            submissionId: string;
            teacherId: string;
            teacherName: string;
            sessionId: string;
        }) => ({
            success: true,
            lock: {
                submissionId,
                teacherId,
                teacherName,
                sessionId,
                heartbeatAt: Date.now(),
                expiresAt: Date.now() + 60000,
            },
        }));
        getWritingGradingLockMock.mockResolvedValue(null);
        releaseWritingGradingLockMock.mockResolvedValue({ success: true });
        cancelWritingGradingLockDisconnectMock.mockResolvedValue(undefined);
        lockSubscriberRef.current = null;
        subscribeWritingGradingLockMock.mockImplementation((_submissionId: string, onChange: (lock: any) => void) => {
            lockSubscriberRef.current = onChange;
            return () => {
                if (lockSubscriberRef.current === onChange) {
                    lockSubscriberRef.current = null;
                }
            };
        });
        renewWritingGradingLockMock.mockImplementation(async (
            submissionId: string,
            teacherId: string,
            sessionId: string,
            teacherName?: string,
        ) => ({
            success: true,
            lock: {
                submissionId,
                teacherId,
                teacherName,
                sessionId,
                heartbeatAt: Date.now(),
                expiresAt: Date.now() + 60000,
            },
        }));
        saveGradingDraftMock.mockResolvedValue({ success: true, data: { version: 2, basedOnPublishedVersion: 0, updatedAt: 300 } });
        publishGradingMock.mockResolvedValue({ success: true, data: { auditVersion: 1 } });
        discardPrivateDraftMock.mockResolvedValue({ success: true });
    });

    afterEach(() => {
        act(() => {
            toast.clear();
        });
    });

    it('treats whitespace-only task summaries as not ready and disables publishing', async () => {
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({
            task1: { taskSummary: '<p>&nbsp;</p>' },
        }));

        await openEditingMode();

        expect(screen.getByText('Summary written').closest('.wgp-readiness-item')?.querySelector('.wgp-readiness-indicator.not-ready')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Submit Grading' })).toBeDisabled();
        expect(screen.getByText('1/2 tasks ready')).toBeInTheDocument();
    });

    it('shows submission readiness separately from the active task card', async () => {
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({
            task1: { taskSummary: '<p>Ready summary</p>' },
            task2: { taskSummary: '<p>&nbsp;</p>' },
        }));

        await openEditingMode();

        expect(screen.getByText('4/4 scored').closest('.wgp-readiness-item')?.querySelector('.wgp-readiness-indicator.ready')).toBeTruthy();
        expect(screen.getByText('1/2 tasks ready')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Submit Grading' })).toBeDisabled();
    });

    it('auto-acquires lock and enters editing mode immediately when opened with gradingIntent="grade"', async () => {
        locationStateRef.current = {
            gradingIntent: 'grade',
            queueSubmissionIds: ['submission-1', 'submission-2'],
        };
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({}));

        render(<WritingGradingPage />);

        await waitFor(() => {
            expect(acquireWritingGradingLockMock).toHaveBeenCalled();
            expect(screen.getByRole('button', { name: 'Submit Grading' })).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /Submit & Next/ })).toBeInTheDocument();
        });

        // Passive cache read only — never auto-triggers LLM generation on open!
        await waitFor(() => {
            expect(getWritingSuggestionCacheMock).toHaveBeenCalledWith('submission-1');
        });
        expect(getOrCreateWritingSuggestionCacheMock).not.toHaveBeenCalled();
    });

    it('shows Draft Scores (Unpublished) and Resume Draft CTA in review mode when teacher owns a draft', async () => {
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({}));

        render(<WritingGradingPage />);

        expect(await screen.findByRole('button', { name: 'Resume Draft' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Scoring' }));

        expect(await screen.findByText('Draft Scores (Unpublished)')).toBeInTheDocument();
        expect(screen.getAllByText('6.0').length).toBeGreaterThan(0);
    });

    it('offers same-teacher other-tab takeover when another tab of the same teacher holds a live lock', async () => {
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({}));
        getWritingGradingLockMock.mockResolvedValue({
            submissionId: 'submission-1',
            teacherId: 'teacher-1',
            teacherName: 'Teacher One',
            sessionId: 'other-tab-session',
            heartbeatAt: Date.now(),
            expiresAt: Date.now() + 60_000,
        });

        render(<WritingGradingPage />);

        const takeoverBtn = await screen.findByRole('button', { name: 'Take Over From My Other Tab' });
        fireEvent.click(takeoverBtn);

        await waitFor(() => {
            expect(acquireWritingGradingLockMock).toHaveBeenCalledWith(expect.objectContaining({
                submissionId: 'submission-1',
                forceSameTeacherTakeover: true,
            }));
        });
    });

    it('keeps teacher in edit mode across heartbeat renewals and exits cleanly if another tab takes over via live lock subscription', async () => {
        locationStateRef.current = { gradingIntent: 'grade' };
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({}));

        render(<WritingGradingPage />);

        expect(await screen.findByRole('button', { name: 'Submit Grading' })).toBeInTheDocument();
        expect(subscribeWritingGradingLockMock).toHaveBeenCalledWith('submission-1', expect.any(Function));

        // Receiving null (e.g., transient onDisconnect) must NOT kick teacher out of edit mode
        act(() => {
            lockSubscriberRef.current?.(null);
        });
        expect(screen.getByRole('button', { name: 'Submit Grading' })).toBeInTheDocument();

        // Receiving another tab's takeover lock exits cleanly to review mode and cancels our onDisconnect
        act(() => {
            lockSubscriberRef.current?.({
                submissionId: 'submission-1',
                teacherId: 'teacher-1',
                teacherName: 'Teacher One',
                sessionId: 'other-tab-session',
                heartbeatAt: Date.now(),
                expiresAt: Date.now() + 60_000,
            });
        });

        await waitFor(() => {
            expect(cancelWritingGradingLockDisconnectMock).toHaveBeenCalledWith('submission-1');
            expect(screen.getByRole('button', { name: 'Take Over From My Other Tab' })).toBeInTheDocument();
        });
    });

    it('blocks publishing and suggestion approval while a pending comment draft is open', async () => {
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({
            pendingCommentDrafts: {
                1: {
                    commentId: 'pending-comment-1',
                    taskNumber: 1,
                    anchorText: 'Task 1',
                    from: 0,
                    to: 4,
                    categoryId: 'cc',
                    html: '<p>Pending draft</p>',
                },
            },
        }));

        await openEditingMode();

        expect(screen.getByText('No open drafts').closest('.wgp-readiness-item')?.querySelector('.wgp-readiness-indicator.not-ready')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Submit Grading' })).toBeDisabled();

        fireEvent.click(screen.getByRole('button', { name: 'Suggestions' }));

        expect(await screen.findByText('Finish or cancel the open comment before approving another suggestion.')).toBeInTheDocument();
    });

    it('routes correction-popup comments into the comment rail when the original source text is clicked', async () => {
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({
            task1: {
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
            },
        }));

        await openEditingMode();

        fireEvent.click(screen.getByRole('button', { name: 'Mock Open Correction' }));
        expect(screen.getByTestId('correction-popup')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Mock Click Comment Mark' }));

        await waitFor(() => {
            expect(screen.getByTestId('comment-sidebar-props')).toHaveTextContent('focused:comment-1;anchor:222');
        });
        expect(screen.queryByTestId('correction-popup')).toBeNull();
    });

    it('persists canonical corrections in the grading draft after applying a correction', async () => {
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({}));

        await openEditingMode();

        fireEvent.click(screen.getByRole('button', { name: 'Mock Open Correction' }));
        fireEvent.click(screen.getByRole('button', { name: 'Mock Apply Correction' }));
        fireEvent.click(screen.getByRole('button', { name: 'Save Draft' }));

        await waitFor(() => {
            expect(saveGradingDraftMock).toHaveBeenCalled();
        });

        const [, savedDraft] = saveGradingDraftMock.mock.calls.at(-1) ?? [];
        expect(savedDraft.perTask[1].corrections).toEqual([
            {
                id: expect.any(String),
                taskNumber: 1,
                anchorText: 'Hello',
                correctionText: 'Improved text',
                from: 1,
                to: 6,
                createdAt: expect.any(Number),
                updatedAt: expect.any(Number),
            },
        ]);
    });

    it('treats repeated essay clicks on the same comment as fresh rail-focus requests', async () => {
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({
            task1: {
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
            },
        }));

        await openEditingMode();

        fireEvent.click(screen.getByRole('button', { name: 'Mock Click Comment Mark' }));

        await waitFor(() => {
            expect(screen.getByTestId('comment-sidebar-props')).toHaveTextContent('focused:comment-1;anchor:222;request:1');
        });

        fireEvent.click(screen.getByRole('button', { name: 'Mock Click Comment Mark' }));

        await waitFor(() => {
            expect(screen.getByTestId('comment-sidebar-props')).toHaveTextContent('focused:comment-1;anchor:222;request:2');
        });
    });

    it('renders on the Warm-Matte Focused Studio shell without legacy TeacherHeader and restores TeacherOriginState on back', async () => {
        locationStateRef.current = {
            teacherOrigin: {
                originRoute: 'TEACHER_GRADING',
                originLabel: 'Grading',
                tab: 'writing',
                search: 'Student One',
                scrollTop: 120,
            },
        };
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({}));

        const { container } = render(<WritingGradingPage />);

        await waitFor(() => {
            expect(screen.getByRole('heading', { level: 1, name: 'Student One' })).toBeInTheDocument();
        });

        expect(container.querySelector('.teacher-workspace-viewport.wgp-shell')).toBeTruthy();
        expect(container.querySelector('.wgp-studio-bar')).toBeTruthy();
        expect(screen.queryByText('Teacher Header')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Back to Grading' }));

        await waitFor(() => {
            expect(navigateToMock).toHaveBeenCalledWith(
                'TEACHER_GRADING',
                undefined,
                expect.objectContaining({
                    state: {
                        teacherOrigin: expect.objectContaining({
                            originRoute: 'TEACHER_GRADING',
                            originLabel: 'Grading',
                            tab: 'writing',
                            search: 'Student One',
                            scrollTop: 120,
                        }),
                    },
                }),
            );
        });
    });

    it('opens the native leave dialog when navigating back with unsaved edits and releases lock on discard', async () => {
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({}));

        await openEditingMode();

        fireEvent.click(screen.getByRole('button', { name: 'Mock Open Correction' }));
        fireEvent.click(screen.getByRole('button', { name: 'Mock Apply Correction' }));
        fireEvent.click(screen.getByRole('button', { name: 'Back to Grading' }));

        expect(await screen.findByText('Leave grading page?')).toBeInTheDocument();
        expect(navigateToMock).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', { name: 'Discard and Leave' }));

        await waitFor(() => {
            expect(releaseWritingGradingLockMock).toHaveBeenCalled();
            expect(navigateToMock).toHaveBeenCalledWith('TEACHER_GRADING', undefined, {
                state: { tab: 'writing' },
            });
        });
    });

    it('renders load errors inside the Warm-Matte studio shell with recovery back action', async () => {
        getWritingSubmissionForGradingMock.mockResolvedValue({
            success: false,
            error: 'Permission denied',
        });

        const { container } = render(<WritingGradingPage />);

        expect(await screen.findByText('Unable to open grading page')).toBeInTheDocument();
        expect(screen.getByText('Permission denied')).toBeInTheDocument();
        expect(container.querySelector('.teacher-workspace-viewport.wgp-shell')).toBeTruthy();
        expect(container.querySelector('.teacher-state-block--error')).toBeTruthy();

        const backButtons = screen.getAllByRole('button', { name: 'Back to Grading' });
        fireEvent.click(backButtons[backButtons.length - 1]);

        expect(navigateToMock).toHaveBeenCalledWith('TEACHER_GRADING', undefined, {
                state: { tab: 'writing' },
            });
    });

    it('keeps gutter marker positions invariant when #essay-editor-container scrolls (no double-scroll offset)', async () => {
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({
            task1: {
                comments: [{
                    id: 'comment-1',
                    taskNumber: 1,
                    text: '<p>Check verb</p>',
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
            },
        }));

        await openEditingMode();

        const container = document.querySelector('#essay-editor-container') as HTMLElement;
        const bodyEl = container.querySelector('.essay-editor-body') as HTMLElement;
        const markEl = container.querySelector('[data-comment-id="comment-1"]') as HTMLElement;

        vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
            top: 100, left: 0, right: 800, bottom: 700, width: 800, height: 600, x: 0, y: 100, toJSON: () => ({}),
        } as DOMRect);
        vi.spyOn(bodyEl, 'getBoundingClientRect').mockReturnValue({
            top: -140, left: 0, right: 800, bottom: 1060, width: 800, height: 1200, x: 0, y: -140, toJSON: () => ({}),
        } as DOMRect);
        vi.spyOn(markEl, 'getBoundingClientRect').mockReturnValue({
            top: 180, left: 60, right: 160, bottom: 204, width: 100, height: 24, x: 60, y: 180, toJSON: () => ({}),
        } as DOMRect);

        Object.defineProperty(container, 'scrollTop', { configurable: true, writable: true, value: 240 });
        fireEvent.scroll(container);

        await waitFor(() => {
            expect(essayEditorPropsRef.current.commentPositions).toEqual([
                expect.objectContaining({
                    commentId: 'comment-1',
                    // markRect.top (180) - bodyRect.top (-140) = 320, NOT subtracted by scrollTop (240)
                    top: 320,
                }),
            ]);
        });
    });

    it('gives focusedCommentId precedence over activePendingCommentDraft in CommentConnectorBridge', async () => {
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({
            task1: {
                comments: [{
                    id: 'comment-1',
                    taskNumber: 1,
                    text: '<p>Saved comment</p>',
                    categoryId: 'cc',
                    categoryLabel: 'CC',
                    color: '#6A67A6',
                    status: 'active',
                    anchorText: 'Hello',
                    from: 1,
                    to: 6,
                    createdAt: 1,
                    updatedAt: 1,
                }],
            },
            pendingCommentDrafts: {
                1: {
                    commentId: 'pending-1',
                    taskNumber: 1,
                    anchorText: 'Task 1',
                    from: 10,
                    to: 16,
                    categoryId: 'gra',
                    html: '<p>Pending</p>',
                },
            },
        }));

        await openEditingMode();

        // Initially unfocused -> pending draft is active target
        expect(connectorBridgePropsRef.current).toEqual(expect.objectContaining({
            activeId: 'pending-1',
            isPending: true,
            isDesktop: true,
        }));

        // Click existing comment mark -> focusedCommentId takes precedence over pending draft
        fireEvent.click(screen.getByRole('button', { name: 'Mock Click Comment Mark' }));

        await waitFor(() => {
            expect(connectorBridgePropsRef.current).toEqual(expect.objectContaining({
                activeId: 'comment-1',
                isPending: false,
            }));
        });
    });

    it('reconciles Undo/Redo via Contract 1 preserving unchanged resolved/deleted comments and restoring corrections from docJson', async () => {
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({
            task1: {
                comments: [
                    {
                        id: 'comment-1',
                        taskNumber: 1,
                        text: '<p>Active comment</p>',
                        categoryId: 'gra',
                        categoryLabel: 'GRA',
                        color: '#9B5A72',
                        status: 'active',
                        anchorText: 'Hello',
                        from: 1,
                        to: 6,
                        createdAt: 1,
                        updatedAt: 1,
                    },
                    {
                        id: 'comment-resolved',
                        taskNumber: 1,
                        text: '<p>Already resolved</p>',
                        categoryId: 'lr',
                        categoryLabel: 'LR',
                        color: '#6B7330',
                        status: 'resolved',
                        anchorText: 'Old',
                        from: 8,
                        to: 11,
                        createdAt: 1,
                        updatedAt: 1,
                        resolvedAt: 50,
                    },
                ],
                corrections: [
                    {
                        id: 'corr-keep',
                        taskNumber: 1,
                        anchorText: 'keep',
                        correctionText: 'kept',
                        from: 1,
                        to: 5,
                        createdAt: 10,
                        updatedAt: 10,
                    },
                ],
            },
        }));

        await openEditingMode();

        fireEvent.click(screen.getByRole('button', { name: 'Mock Click Comment Mark' }));
        await waitFor(() => {
            expect(commentSidebarPropsRef.current.focusedCommentId).toBe('comment-1');
        });

        // Undo removes comment-1 and restores corr-restored from docJson while leaving comment-resolved untouched
        act(() => {
            essayEditorPropsRef.current.onMarksReconcile({
                origin: 'undo',
                previousCommentIds: new Set(['comment-1']),
                presentCommentIds: new Set(),
                presentCorrectionIds: new Set(['corr-keep', 'corr-restored']),
                docJson: {
                    type: 'doc',
                    content: [
                        {
                            type: 'paragraph',
                            content: [
                                {
                                    type: 'text',
                                    text: 'keep',
                                    marks: [{ type: 'correctionMark', attrs: { correctionId: 'corr-keep', correctionText: 'kept' } }],
                                },
                                { type: 'text', text: ' ' },
                                {
                                    type: 'text',
                                    text: 'mistake',
                                    marks: [{ type: 'correctionMark', attrs: { correctionId: 'corr-restored', correctionText: 'fixed' } }],
                                },
                            ],
                        },
                    ],
                },
            });
        });

        await waitFor(() => {
            expect(commentSidebarPropsRef.current.focusedCommentId).toBeNull();
            const c1 = commentSidebarPropsRef.current.comments.find((c: any) => c.id === 'comment-1');
            const cResolved = commentSidebarPropsRef.current.comments.find((c: any) => c.id === 'comment-resolved');
            expect(c1.status).toBe('deleted');
            expect(cResolved.status).toBe('resolved');
        });

        // Redo restores comment-1 back to active while comment-resolved remains resolved
        act(() => {
            essayEditorPropsRef.current.onMarksReconcile({
                origin: 'redo',
                previousCommentIds: new Set(),
                presentCommentIds: new Set(['comment-1']),
                presentCorrectionIds: new Set(['corr-keep', 'corr-restored']),
                docJson: {
                    type: 'doc',
                    content: [
                        {
                            type: 'paragraph',
                            content: [
                                {
                                    type: 'text',
                                    text: 'keep',
                                    marks: [{ type: 'correctionMark', attrs: { correctionId: 'corr-keep', correctionText: 'kept' } }],
                                },
                                { type: 'text', text: ' ' },
                                {
                                    type: 'text',
                                    text: 'mistake',
                                    marks: [{ type: 'correctionMark', attrs: { correctionId: 'corr-restored', correctionText: 'fixed' } }],
                                },
                            ],
                        },
                    ],
                },
            });
        });

        await waitFor(() => {
            const c1 = commentSidebarPropsRef.current.comments.find((c: any) => c.id === 'comment-1');
            const cResolved = commentSidebarPropsRef.current.comments.find((c: any) => c.id === 'comment-resolved');
            expect(c1.status).toBe('active');
            expect(cResolved.status).toBe('resolved');
        });

        // Verify reconstructed correction persists on draft save
        fireEvent.click(screen.getByRole('button', { name: 'Save Draft' }));
        await waitFor(() => {
            expect(saveGradingDraftMock).toHaveBeenCalled();
        });
        const [, savedDraft] = saveGradingDraftMock.mock.calls.at(-1) ?? [];
        expect(savedDraft.perTask[1].corrections.map((c: any) => c.id)).toEqual(
            expect.arrayContaining(['corr-keep', 'corr-restored']),
        );
    });

    it('enforces Contract 2 capture-phase Escape priority: overlay > composer > focused card', async () => {
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({
            task1: {
                comments: [{
                    id: 'comment-1',
                    taskNumber: 1,
                    text: '<p>Comment</p>',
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
            },
        }));

        await openEditingMode();

        // Focus comment-1
        fireEvent.click(screen.getByRole('button', { name: 'Mock Click Comment Mark' }));
        await waitFor(() => {
            expect(commentSidebarPropsRef.current.focusedCommentId).toBe('comment-1');
        });

        // Register a composer Escape handler AND open an overlay simultaneously
        const composerEscSpy = vi.fn(() => true);
        act(() => {
            commentSidebarPropsRef.current.registerComposerEscapeHandler(composerEscSpy);
            commentSidebarPropsRef.current.onOpenOverlay({ kind: 'card-overflow-menu', commentId: 'comment-1' }, null);
        });
        await waitFor(() => {
            expect(essayEditorPropsRef.current.suppressBubbleMenu).toBe(true);
        });

        // 1st Escape closes ONLY the active overlay (Priority 2), composer does NOT see it
        fireEvent.keyDown(document, { key: 'Escape' });
        await waitFor(() => {
            expect(essayEditorPropsRef.current.suppressBubbleMenu).toBe(false);
        });
        expect(composerEscSpy).not.toHaveBeenCalled();
        expect(commentSidebarPropsRef.current.focusedCommentId).toBe('comment-1');

        // 2nd Escape delegates to registered composer handler (Priority 3)
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(composerEscSpy).toHaveBeenCalledTimes(1);

        // Unregister composer -> 3rd Escape clears focused card & focuses essay mark (Priority 4)
        act(() => {
            commentSidebarPropsRef.current.registerComposerEscapeHandler(null);
        });
        fireEvent.keyDown(document, { key: 'Escape' });
        await waitFor(() => {
            expect(commentSidebarPropsRef.current.focusedCommentId).toBeNull();
        });
        expect(focusCommentMarkMock).toHaveBeenCalledWith('comment-1');
    });

    it('replaces prior Undo toast on rapid consecutive resolves and dismisses tracked undo toasts on task switch without clearing unrelated toasts', async () => {
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({
            task1: {
                comments: [
                    {
                        id: 'comment-1',
                        taskNumber: 1,
                        text: '<p>First</p>',
                        categoryId: 'gra',
                        categoryLabel: 'GRA',
                        color: '#9B5A72',
                        status: 'active',
                        anchorText: 'Hello',
                        from: 1,
                        to: 6,
                        createdAt: 1,
                        updatedAt: 1,
                    },
                    {
                        id: 'comment-2',
                        taskNumber: 1,
                        text: '<p>Second</p>',
                        categoryId: 'lr',
                        categoryLabel: 'LR',
                        color: '#6B7330',
                        status: 'active',
                        anchorText: 'world',
                        from: 7,
                        to: 12,
                        createdAt: 2,
                        updatedAt: 2,
                    },
                ],
            },
        }));

        render(
            <>
                <WritingGradingPage />
                <ToastContainer />
            </>,
        );

        await waitFor(() => {
            expect(getWritingSubmissionForGradingMock).toHaveBeenCalled();
        });
        fireEvent.click(await screen.findByRole('button', { name: /Resume Draft|Start Grading/ }));
        await waitFor(() => {
            expect(screen.getByRole('button', { name: 'Submit Grading' })).toBeInTheDocument();
        });

        // Push an unrelated error toast that must survive tracked undo dismissal
        act(() => {
            toast.error('Unrelated network warning');
        });
        expect(screen.getByRole('alert')).toHaveTextContent('Unrelated network warning');

        // Rapidly resolve comment-1 then comment-2 -> prior Undo toast transitions to leaving, only 1 active Undo button
        act(() => {
            commentSidebarPropsRef.current.onResolveComment('comment-1');
        });
        act(() => {
            commentSidebarPropsRef.current.onResolveComment('comment-2');
        });

        const enabledUndoButtons = screen.getAllByRole('button', { name: 'Undo' }).filter(
            (btn) => !(btn as HTMLButtonElement).disabled,
        );
        expect(enabledUndoButtons).toHaveLength(1);

        // Clicking Undo reopens comment-2 and disables/dismisses the toast
        fireEvent.click(enabledUndoButtons[0]);
        await waitFor(() => {
            const c2 = commentSidebarPropsRef.current.comments.find((c: any) => c.id === 'comment-2');
            expect(c2.status).toBe('active');
        });

        // Resolve again, then switch to Task 2 -> tracked undo toast is dismissed while unrelated error toast remains intact
        act(() => {
            commentSidebarPropsRef.current.onResolveComment('comment-2');
        });
        fireEvent.click(screen.getByRole('button', { name: /Task 2/ }));

        await waitFor(() => {
            const activeUndoBtns = screen.queryAllByRole('button', { name: 'Undo' }).filter(
                (btn) => !(btn as HTMLButtonElement).disabled,
            );
            expect(activeUndoBtns).toHaveLength(0);
        });
        expect(screen.getByRole('alert')).toHaveTextContent('Unrelated network warning');
    });

    it('renders Submission N of M queue counter, static Saved · HH:mm status in Asia/Ho_Chi_Minh, and supports Ctrl+S, Alt+C, Alt+Q shortcuts', async () => {
        // 2026-06-15T07:30:00.000Z === 14:30 in Asia/Ho_Chi_Minh (UTC+7)
        const savedTimestamp = Date.UTC(2026, 5, 15, 7, 30, 0);
        locationStateRef.current = {
            gradingIntent: 'grade',
            queueSubmissionIds: ['submission-1', 'submission-2'],
        };
        saveGradingDraftMock.mockResolvedValue({
            success: true,
            data: {
                version: 2,
                basedOnPublishedVersion: 0,
                updatedAt: savedTimestamp,
                ownerTeacherId: 'teacher-1',
                ownerTeacherName: 'Teacher One',
            },
        });
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({}));

        render(<WritingGradingPage />);

        await waitFor(() => {
            expect(screen.getByRole('button', { name: 'Submit Grading' })).toBeInTheDocument();
        });

        expect(screen.getByText(/Submission 1 of 2/)).toBeInTheDocument();

        // Simulate active selection -> Alt+C opens CorrectionPopup
        act(() => {
            essayEditorPropsRef.current.onSelectionStateChange({
                hasSelection: true,
                from: 1,
                to: 6,
                selectedText: 'Hello',
                containsComment: false,
                containsCorrection: false,
            });
        });

        const altCEvent = new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', altKey: true, bubbles: true, cancelable: true });
        act(() => {
            document.dispatchEvent(altCEvent);
        });
        expect(altCEvent.defaultPrevented).toBe(true);
        expect(screen.getByTestId('correction-popup')).toBeInTheDocument();

        // Apply correction -> marks draft dirty ("Unsaved draft" without lock icon)
        fireEvent.click(screen.getByRole('button', { name: 'Mock Apply Correction' }));
        expect(screen.getByText('Unsaved draft')).toBeInTheDocument();

        // Ctrl+S saves draft with source: 'shortcut' and updates static Vietnam HH:mm label
        const ctrlSEvent = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true });
        act(() => {
            document.dispatchEvent(ctrlSEvent);
        });
        expect(ctrlSEvent.defaultPrevented).toBe(true);

        await waitFor(() => {
            expect(saveGradingDraftMock).toHaveBeenCalled();
            expect(trackActionMock).toHaveBeenCalledWith('saveDraft', {
                submissionId: 'submission-1',
                source: 'shortcut',
            });
            expect(screen.getByText('Saved · 14:30')).toBeInTheDocument();
        });

        // Alt+Q toggles QuickCommentsDialog open and then closed
        const altQOpen = new KeyboardEvent('keydown', { key: 'q', code: 'KeyQ', altKey: true, bubbles: true, cancelable: true });
        act(() => {
            document.dispatchEvent(altQOpen);
        });
        expect(altQOpen.defaultPrevented).toBe(true);
        expect(screen.getByTestId('quick-comments-mock')).toBeInTheDocument();

        const altQClose = new KeyboardEvent('keydown', { key: 'q', code: 'KeyQ', altKey: true, bubbles: true, cancelable: true });
        act(() => {
            document.dispatchEvent(altQClose);
        });
        expect(screen.queryByTestId('quick-comments-mock')).toBeNull();
    });

    it('opens per-task Void <dialog>, renders top danger banner + Task voided readiness label, and supports Undo void with tracking and toasts', async () => {
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({}));

        render(
            <>
                <WritingGradingPage />
                <ToastContainer />
            </>,
        );

        await waitFor(() => {
            expect(getWritingSubmissionForGradingMock).toHaveBeenCalled();
        });
        fireEvent.click(await screen.findByRole('button', { name: /Resume Draft|Start Grading/ }));
        await waitFor(() => {
            expect(screen.getByRole('button', { name: 'Submit Grading' })).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('button', { name: 'Void Task 1…' }));
        expect(await screen.findByRole('heading', { name: 'Void Task 1' })).toBeInTheDocument();
        expect(screen.getByText(/Task 1 essay/)).toBeInTheDocument();

        const confirmBtn = screen.getByRole('button', { name: 'Void Task 1' });
        expect(confirmBtn).toBeDisabled();

        fireEvent.change(screen.getByLabelText('Reason for voiding Task 1'), {
            target: { value: 'Student copied prompt verbatim without writing an answer.' },
        });
        expect(confirmBtn).not.toBeDisabled();

        fireEvent.click(confirmBtn);

        await waitFor(() => {
            expect(screen.getByText('Task 1 voided')).toBeInTheDocument();
            expect(screen.getByText('Task voided')).toBeInTheDocument();
        });
        expect(trackActionMock).toHaveBeenCalledWith('voidTask', { submissionId: 'submission-1', taskNumber: 1 });
        expect(screen.getByText('Task 1 voided.')).toBeInTheDocument();

        // Undo void from top danger banner restores Task 1
        fireEvent.click(screen.getByRole('button', { name: 'Undo void' }));

        await waitFor(() => {
            expect(screen.queryByText('Task voided')).toBeNull();
            expect(screen.getByText('4/4 scored')).toBeInTheDocument();
        });
        expect(trackActionMock).toHaveBeenCalledWith('unvoidTask', { submissionId: 'submission-1', taskNumber: 1 });
        expect(screen.getByText('Task 1 restored.')).toBeInTheDocument();
    });

    it('renders 1-line annotation evidence strip, arbitrates ? Band Guide via Contract 2, and forwards Quick Comments taskScope + teacherId Recent storage', async () => {
        addTeacherQuickCommentPresetMock.mockResolvedValue([]);
        deleteTeacherQuickCommentPresetMock.mockResolvedValue([]);
        getWritingSubmissionForGradingMock.mockResolvedValue(createSubmissionForGrading({
            task1: {
                comments: [
                    {
                        id: 'c1',
                        taskNumber: 1,
                        text: '<p>Verb</p>',
                        categoryId: 'gra',
                        categoryLabel: 'GRA',
                        color: '#9B5A72',
                        status: 'active',
                        anchorText: 'Hello',
                        from: 1,
                        to: 6,
                        createdAt: 1,
                        updatedAt: 1,
                    },
                    {
                        id: 'c2',
                        taskNumber: 1,
                        text: '<p>Tense</p>',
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
                    {
                        id: 'c3',
                        taskNumber: 1,
                        text: '<p>Lexis</p>',
                        categoryId: 'lr',
                        categoryLabel: 'LR',
                        color: '#6B7330',
                        status: 'active',
                        anchorText: 'essay',
                        from: 13,
                        to: 18,
                        createdAt: 3,
                        updatedAt: 3,
                    },
                ],
                corrections: [
                    {
                        id: 'corr-1',
                        taskNumber: 1,
                        anchorText: 'go',
                        correctionText: 'went',
                        from: 1,
                        to: 3,
                        createdAt: 1,
                        updatedAt: 1,
                    },
                ],
            },
        }));

        await openEditingMode();

        // Scoring tab shows live 1-line Annotation Evidence Strip + Band Guide overlay arbitration
        fireEvent.click(screen.getByRole('button', { name: 'Scoring' }));
        expect(screen.getByLabelText('Task annotation evidence')).toHaveTextContent('Marked: 2 GRA · 1 LR · 1 correction');

        fireEvent.click(screen.getByRole('button', { name: 'Mock Band Guide Toggle' }));
        await waitFor(() => {
            expect(criteriaScoringPropsRef.current.bandGuideOpen).toBe(true);
            expect(essayEditorPropsRef.current.suppressBubbleMenu).toBe(true);
        });
        expect(trackActionMock).toHaveBeenCalledWith('toggleBandGuide', {
            submissionId: 'submission-1',
            taskNumber: 1,
            open: true,
        });

        // Escape closes Band Guide via Contract 2 arbiter
        fireEvent.keyDown(document, { key: 'Escape' });
        await waitFor(() => {
            expect(criteriaScoringPropsRef.current.bandGuideOpen).toBe(false);
        });

        // Quick Comments: taskScope forwarded on create/update + Recent persisted via platform storage under teacherId key
        await act(async () => {
            await quickCommentsPropsRef.current.onCreatePreset('Custom T2 tip', 'tr', 2);
        });
        expect(addTeacherQuickCommentPresetMock).toHaveBeenCalledWith(
            'teacher-1',
            expect.objectContaining({
                text: 'Custom T2 tip',
                categoryId: 'tr',
                taskScope: 2,
            }),
        );

        await act(async () => {
            await quickCommentsPropsRef.current.onUpdatePreset('custom-99', {
                text: 'Updated tip',
                categoryId: 'gra',
                taskScope: 'both',
            });
        });
        expect(updateTeacherQuickCommentPresetMock).toHaveBeenCalledWith('teacher-1', 'custom-99', {
            text: 'Updated tip',
            categoryId: 'gra',
            taskScope: 'both',
        });

        // Open Quick Comments to capture snapshot, then select preset -> persists Recent under teacherId key
        act(() => {
            quickCommentsPropsRef.current.onOpenChange(true);
        });
        act(() => {
            quickCommentsPropsRef.current.onSelectPreset({
                id: 'gra-1',
                text: 'Subject-verb agreement',
                categoryId: 'gra',
                categoryLabel: 'GRA',
                color: '#9B5A72',
                isDefault: true,
                taskScope: 'both',
            });
        });

        expect(storageSetMock).toHaveBeenCalledWith('writing_quick_comment_recent_teacher-1', ['gra-1']);
        expect(essayEditorPropsRef.current.pendingQuickComment).toEqual(expect.objectContaining({
            taskNumber: 1,
            from: 1,
            to: 6,
            selectedText: 'Hello',
            docRevision: 0,
        }));

        await act(async () => {
            await quickCommentsPropsRef.current.onDeletePreset('custom-99');
        });
        expect(trackActionMock).toHaveBeenCalledWith('deleteQuickCommentPreset', {
            submissionId: 'submission-1',
            presetId: 'custom-99',
        });
    });
});
