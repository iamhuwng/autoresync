import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WritingSubmission } from '../types/ielts-writing.types';
import { createTeacherOriginState } from '../utils/teacherOriginState';

const {
    mockGetPendingSubmissions,
    mockGetRecentlyGradedSubmissions,
    mockNavigateTo,
    mockTrackAction,
    mockUseLocation,
    mockGetDocs,
    mockRtdbGet,
    mockToastSuccess,
} = vi.hoisted(() => ({
    mockGetPendingSubmissions: vi.fn(),
    mockGetRecentlyGradedSubmissions: vi.fn(),
    mockNavigateTo: vi.fn(),
    mockTrackAction: vi.fn(),
    mockUseLocation: vi.fn(),
    mockGetDocs: vi.fn(),
    mockRtdbGet: vi.fn(),
    mockToastSuccess: vi.fn(),
}));

vi.mock('react-router-dom', async (importOriginal) => {
    const actual = await importOriginal<typeof import('react-router-dom')>();
    return {
        ...actual,
        useLocation: () => mockUseLocation(),
    };
});

vi.mock('../hooks/useAuth', () => ({
    useAuth: () => ({
        user: { uid: 'teacher-1', email: 'teacher@test.com', displayName: 'Teacher One' },
        profile: { role: 'teacher', displayName: 'Teacher One', email: 'teacher@test.com' },
        logout: vi.fn(),
    }),
}));

vi.mock('../hooks/useAppNavigate', () => ({
    useAppNavigate: () => ({ navigateTo: mockNavigateTo, goBack: vi.fn() }),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({ trackAction: mockTrackAction }),
}));

vi.mock('../components/navigation', () => ({
    TeacherHeader: ({ pageTitle }: { pageTitle?: string }) => <header>{pageTitle || 'Teacher'}</header>,
}));

vi.mock('../components/modern/ToastNotification', () => ({
    toast: {
        success: (...args: unknown[]) => mockToastSuccess(...args),
        error: vi.fn(),
        info: vi.fn(),
        warning: vi.fn(),
        show: vi.fn(),
    },
}));

vi.mock('firebase/firestore', () => ({
    collection: vi.fn((_db, name) => ({ name })),
    getDocs: (...args: unknown[]) => mockGetDocs(...args),
    query: vi.fn((...args) => args),
    where: vi.fn((...args) => args),
}));

vi.mock('firebase/database', () => ({
    get: (...args: unknown[]) => mockRtdbGet(...args),
    ref: vi.fn((_db, path: string) => ({ path })),
}));

vi.mock('../services/firebase', () => ({
    database: {},
    firestore: {},
}));

vi.mock('../services/writingSubmissionService', () => ({
    getPendingSubmissions: (...args: unknown[]) => mockGetPendingSubmissions(...args),
    getRecentlyGradedSubmissions: (...args: unknown[]) => mockGetRecentlyGradedSubmissions(...args),
}));

vi.mock('../components/writing-grading/ImportWritingSubmissionModal', () => ({
    default: (props: {
        isOpen: boolean;
        onClose: () => void;
        onImported: (result: unknown, options: { gradeNow: boolean }) => void;
    }) =>
        props.isOpen ? (
            <div role="dialog" aria-label="Import modal">
                <button
                    type="button"
                    onClick={() =>
                        props.onImported(
                            {
                                submissionId: 'shared-submission-id',
                                homeworkSubmissionId: 'shared-submission-id',
                                resultId: 'shared-submission-id',
                                isLate: false,
                                attemptNumber: 1,
                            },
                            { gradeNow: true }
                        )
                    }
                >
                    Complete mocked import
                </button>
                <button type="button" onClick={props.onClose}>
                    Close mocked import
                </button>
            </div>
        ) : null,
}));

import { TeacherGradingPage } from './TeacherGradingPage';

function buildWritingSubmission(overrides: Partial<WritingSubmission> = {}): WritingSubmission {
    return {
        id: 'sub-1',
        studentId: 'student-1',
        studentName: 'Nguyen Minh Anh',
        context: {
            type: 'homework',
            className: 'IELTS 6.5 · 11A',
            isLate: false,
        },
        testMeta: {
            testId: 'test-1',
            testTitle: 'Cambridge 18 · Test 2 Writing',
            format: 'full-test',
            duration: 60,
        },
        tasks: [
            {
                taskNumber: 1,
                taskType: 'bar-chart',
                promptText: 'Summarize the bar chart.',
                wordMinimum: 150,
                essayText: 'The bar chart illustrates renewable energy adoption across regions.',
                wordCount: 168,
                activeTimeSeconds: 900,
            },
            {
                taskNumber: 2,
                taskType: 'opinion',
                promptText: 'Discuss renewable investment.',
                wordMinimum: 250,
                essayText: 'Governments should prioritize clean grid infrastructure.',
                wordCount: 274,
                activeTimeSeconds: 1800,
            },
        ],
        // 2026-12-14T18:30:00Z -> 15 Dec · 01:30 ICT (Asia/Ho_Chi_Minh UTC+7 boundary test)
        submittedAt: Date.UTC(2026, 11, 14, 18, 30, 0),
        totalElapsedTimeSeconds: 2700,
        pasteAttemptCount: 0,
        markingStatus: 'pending-review',
        annotations: [],
        auditTrail: [],
        ...overrides,
    };
}

function setupThcsMocks(
    sessions: Array<{
        id: string;
        testId: string;
        sessionCode: string;
        testTitle: string;
        testType?: string;
        deadline?: number;
        players?: Record<string, unknown>;
        results?: Record<string, unknown>;
    }>
) {
    mockGetDocs.mockResolvedValue({
        docs: sessions.map((session) => ({
            id: session.id,
            data: () => ({
                testId: session.testId,
                sessionCode: session.sessionCode,
                players: session.players ?? { s1: {}, s2: {} },
                deadline: session.deadline,
            }),
        })),
    });

    mockRtdbGet.mockImplementation(async (refObj: { path: string }) => {
        for (const session of sessions) {
            if (refObj.path === `tests/${session.testId}/testType`) {
                return { exists: () => true, val: () => session.testType ?? 'THCS-THPT' };
            }
            if (refObj.path === `tests/${session.testId}/title`) {
                return { exists: () => true, val: () => session.testTitle };
            }
            if (refObj.path === `game_sessions/${session.sessionCode}/results`) {
                return { exists: () => true, val: () => session.results ?? {} };
            }
        }
        return { exists: () => false, val: () => null };
    });
}

describe('TeacherGradingPage overhaul', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockUseLocation.mockReturnValue({
            pathname: '/teacher/grading/writing',
            state: { tab: 'writing' },
        });
        mockGetPendingSubmissions.mockResolvedValue({ success: true, data: [] });
        mockGetRecentlyGradedSubmissions.mockResolvedValue({ success: true, data: [] });
        mockGetDocs.mockResolvedValue({ docs: [] });
        mockRtdbGet.mockResolvedValue({ exists: () => false, val: () => null });
    });

    it('opens IELTS Writing by default on the base grading route and renders KPI metrics', async () => {
        mockUseLocation.mockReturnValue({
            pathname: '/teacher/grading',
            state: null,
        });
        mockGetPendingSubmissions.mockResolvedValue({
            success: true,
            data: [
                buildWritingSubmission({
                    id: 'sub-draft',
                    gradingDraftMeta: {
                        ownerTeacherId: 'teacher-1',
                        ownerTeacherName: 'Teacher One',
                        updatedAt: Date.now(),
                    },
                }),
                buildWritingSubmission({
                    id: 'sub-conflict',
                    studentName: 'Vo Khanh Linh',
                    pasteAttemptCount: 2,
                    gradingDraftMeta: {
                        ownerTeacherId: 'teacher-2',
                        ownerTeacherName: 'Ms. Lan',
                        updatedAt: Date.now(),
                    },
                }),
            ],
        });

        render(<TeacherGradingPage />);

        expect(await screen.findByText('Nguyen Minh Anh')).toBeTruthy();
        expect(screen.getByText('Draft saved')).toBeTruthy();
        expect(screen.getByText('Lock conflict')).toBeTruthy();
        expect(screen.queryByText('draft-in-progress')).toBeNull();
        expect(screen.queryByText('pending-review')).toBeNull();

        // Explicit Asia/Ho_Chi_Minh UTC+7 rollover formatting (18:30Z -> 15 Dec · 01:30)
        expect(screen.getAllByText('15 Dec · 01:30').length).toBeGreaterThan(0);

        expect(screen.getByTestId('grading-metric-total').textContent).toBe('2');
        expect(screen.getByTestId('grading-metric-drafts').textContent).toBe('1');
        expect(screen.getByTestId('grading-metric-attention').textContent).toBe('1');
        expect(screen.getByRole('button', { name: 'Import submission' })).toBeTruthy();
    });

    it('opens Quick-Preview Inspector on row click without shifting the docked import action, and enters WritingGradingPage in 1 click with TeacherOriginState', async () => {
        const user = userEvent.setup();
        mockGetPendingSubmissions.mockResolvedValue({
            success: true,
            data: [
                buildWritingSubmission({
                    id: 'sub-1',
                    studentName: 'Nguyen Minh Anh',
                    context: {
                        type: 'homework',
                        className: 'IELTS 6.5 · 11A',
                        externalImport: {
                            source: 'external-admin-import',
                            importedByTeacherId: 'teacher-1',
                            importedAt: Date.now(),
                            sourceNote: 'Transcribed from paper script',
                        },
                    },
                }),
            ],
        });

        render(<TeacherGradingPage />);

        const row = await screen.findByRole('listitem');
        await user.click(row);

        const inspector = screen.getByRole('dialog', { name: 'Nguyen Minh Anh' });
        expect(within(inspector).getByText('168 / 150 words')).toBeTruthy();
        expect(within(inspector).getByText('Task 1 excerpt')).toBeTruthy();
        expect(within(inspector).getByText('Task 2 excerpt')).toBeTruthy();
        expect(within(inspector).getByText(/Transcribed from paper script/)).toBeTruthy();
        // Docked import button stays mounted so the header does not shift behind the overlay scrim
        expect(screen.getByRole('button', { name: 'Import submission' })).toBeTruthy();

        // Close inspector with Escape
        fireEvent.keyDown(document, { key: 'Escape' });
        await waitFor(() => {
            expect(screen.queryByRole('dialog', { name: 'Nguyen Minh Anh' })).toBeNull();
        });
        expect(screen.getByRole('button', { name: 'Import submission' })).toBeTruthy();

        // Direct 1-click inline CTA opens WritingGradingPage with TeacherOriginState
        await user.click(screen.getByRole('button', { name: 'Grade' }));
        expect(mockTrackAction).toHaveBeenCalledWith(
            'openSubmission',
            expect.objectContaining({
                source: 'teacher_grading_queue_button',
                submissionId: 'sub-1',
                queueState: 'pending-review',
            })
        );
        expect(mockNavigateTo).toHaveBeenCalledWith(
            'TEACHER_GRADING_DETAIL',
            { submissionId: 'sub-1' },
            expect.objectContaining({
                state: expect.objectContaining({
                    gradingIntent: 'grade',
                    queueSubmissionIds: ['sub-1'],
                    teacherOrigin: expect.objectContaining({
                        originRoute: 'TEACHER_GRADING_QUEUE',
                        originLabel: 'Grading',
                        tab: 'writing',
                    }),
                }),
            })
        );
    });

    it('filters writing submissions with grouped FilterMenu popover, removable chips, and Reset filters', async () => {
        const user = userEvent.setup();
        mockGetPendingSubmissions.mockResolvedValue({
            success: true,
            data: [
                buildWritingSubmission({
                    id: 'sub-hw',
                    studentName: 'Homework Student',
                    context: { type: 'homework' },
                    submittedAt: Date.UTC(2026, 11, 14, 10, 0, 0),
                }),
                buildWritingSubmission({
                    id: 'sub-solo',
                    studentName: 'Solo Student',
                    context: { type: 'solo-practice' },
                    pasteAttemptCount: 3,
                    submittedAt: Date.UTC(2026, 11, 13, 10, 0, 0),
                }),
            ],
        });

        render(<TeacherGradingPage />);
        expect(await screen.findByText('Homework Student')).toBeTruthy();
        expect(screen.getByText('Solo Student')).toBeTruthy();

        // Open grouped FilterMenu popover and select Solo practice
        await user.click(screen.getByRole('button', { name: /Filters/ }));
        const popover = screen.getByRole('dialog', { name: 'Filter writing queue' });
        await user.click(within(popover).getByLabelText('Solo practice'));

        expect(screen.queryByText('Homework Student')).toBeNull();
        expect(screen.getByText('Solo Student')).toBeTruthy();

        // Active chip bar appears with removable chip
        const chipRegion = screen.getByRole('region', { name: 'Active filters' });
        expect(within(chipRegion).getByText('Solo practice')).toBeTruthy();

        // Combine with non-matching search -> filtered-empty state with Reset filters
        await user.type(screen.getByRole('searchbox', { name: 'Search writing submissions' }), 'nonexistent');
        expect(screen.getByText('No matching submissions')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Reset filters' }));

        expect(screen.getByText('Homework Student')).toBeTruthy();
        expect(screen.getByText('Solo Student')).toBeTruthy();
    });

    it('retires no-op THCS By Test / By Question toggle, keeps THCS Grading unlocked (T-Q36), and supports in-place Retry', async () => {
        const user = userEvent.setup();
        mockUseLocation.mockReturnValue({
            pathname: '/teacher/grading',
            state: { tab: 'thcs' },
        });
        mockGetDocs.mockRejectedValueOnce(new Error('Temporary Firestore outage'));

        render(<TeacherGradingPage />);

        // Error state shows in-place Retry button
        expect(await screen.findByText('Could not load THCS grading queue')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'By Test' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'By Question' })).toBeNull();

        // Retry resolves THCS tests cleanly without reloading window
        setupThcsMocks([
            {
                id: 'doc-1',
                testId: 'thcs-test-1',
                sessionCode: 'THCS88',
                testTitle: 'Grade 9 Midterm Writing',
                deadline: Date.UTC(2026, 11, 13, 13, 0, 0),
                results: {
                    stu1: {
                        questionResults: {
                            q1: { writingResult: { gradingTier: 'pending-review' } },
                            q2: { writingResult: { gradingTier: 'teacher-graded' } },
                        },
                    },
                },
            },
            {
                id: 'doc-2',
                testId: 'thcs-test-2',
                sessionCode: 'THCS91',
                testTitle: 'Grade 8 Completed Quiz',
                results: {
                    stu1: {
                        questionResults: {
                            q1: { writingResult: { gradingTier: 'teacher-graded' } },
                        },
                    },
                },
            },
        ]);

        await user.click(screen.getByRole('button', { name: 'Retry' }));

        expect(await screen.findByText('Grade 9 Midterm Writing')).toBeTruthy();
        expect(screen.getByText('Grade 8 Completed Quiz')).toBeTruthy();

        // Needs review segmented control filters out completed test
        await user.click(screen.getByRole('button', { name: 'Needs review' }));
        expect(screen.getByText('Grade 9 Midterm Writing')).toBeTruthy();
        expect(screen.queryByText('Grade 8 Completed Quiz')).toBeNull();

        // Unlocked THCS grading opens via TEACHER_TEST_MONITOR
        await user.click(screen.getByRole('button', { name: 'Open grading' }));
        expect(mockTrackAction).toHaveBeenCalledWith('openThcsGrading', { sessionCode: 'THCS88' });
        expect(mockNavigateTo).toHaveBeenCalledWith(
            'TEACHER_TEST_MONITOR',
            { sessionCode: 'THCS88' },
            expect.objectContaining({
                state: expect.objectContaining({
                    teacherOrigin: expect.objectContaining({
                        originRoute: 'TEACHER_GRADING_QUEUE',
                        originLabel: 'Grading',
                    }),
                }),
            })
        );
    });

    it('ignores stale out-of-order Writing fetches on manual refresh', async () => {
        const user = userEvent.setup();
        mockGetPendingSubmissions.mockResolvedValueOnce({
            success: true,
            data: [buildWritingSubmission({ id: 'initial-sub', studentName: 'Initial Student' })],
        });

        render(<TeacherGradingPage />);
        expect(await screen.findByText('Initial Student')).toBeTruthy();

        let resolveSlow!: (val: { success: true; data: WritingSubmission[] }) => void;
        const slowPromise = new Promise<{ success: true; data: WritingSubmission[] }>((resolve) => {
            resolveSlow = resolve;
        });
        mockGetPendingSubmissions.mockReturnValueOnce(slowPromise);

        await user.click(screen.getByRole('button', { name: 'Refresh queue' }));

        // Trigger a faster refresh via import completion while slow refresh is in flight
        await user.click(screen.getByRole('button', { name: 'Import submission' }));
        mockGetPendingSubmissions.mockResolvedValueOnce({
            success: true,
            data: [buildWritingSubmission({ id: 'newest-sub', studentName: 'Newest Student' })],
        });
        await user.click(screen.getByRole('button', { name: 'Complete mocked import' }));

        expect(await screen.findByText('Newest Student')).toBeTruthy();

        // Now resolve the stale slow fetch; UI must keep Newest Student
        resolveSlow({
            success: true,
            data: [buildWritingSubmission({ id: 'stale-sub', studentName: 'Stale Student' })],
        });

        await waitFor(() => {
            expect(screen.getByText('Newest Student')).toBeTruthy();
            expect(screen.queryByText('Stale Student')).toBeNull();
        });
    });

    it('restores filters and tab from TeacherOriginState and announces import via shared toast', async () => {
        const user = userEvent.setup();
        mockUseLocation.mockReturnValue({
            pathname: '/teacher/grading/writing',
            state: createTeacherOriginState({
                originRoute: 'TEACHER_GRADING_QUEUE',
                originLabel: 'Grading',
                tab: 'writing',
                search: '',
                filters: { sources: 'homework', sort: 'oldest' },
            }),
        });

        render(<TeacherGradingPage />);

        expect(await screen.findByRole('button', { name: 'Oldest' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByRole('region', { name: 'Active filters' })).toBeTruthy();

        const importButton = screen.getByRole('button', { name: 'Import submission' });
        await user.click(importButton);
        expect(mockTrackAction).toHaveBeenCalledWith('importSubmissionOpen', {
            source: 'teacher_grading_writing_tab',
        });

        await user.click(screen.getByRole('button', { name: 'Complete mocked import' }));

        await waitFor(() => {
            expect(mockToastSuccess).toHaveBeenCalledWith(
                'Imported writing submission. Opening grading desk.'
            );
            expect(mockNavigateTo).toHaveBeenCalledWith(
                'TEACHER_GRADING_DETAIL',
                { submissionId: 'shared-submission-id' },
                expect.objectContaining({
                    state: expect.objectContaining({
                        gradingIntent: 'import',
                        teacherOrigin: expect.objectContaining({
                            tab: 'writing',
                            search: '',
                            filters: expect.objectContaining({
                                sources: 'homework',
                            }),
                        }),
                    }),
                })
            );
        });
    });

    it('remediates P1/P2 audit findings: clears cached rows on PERMISSION_DENIED, supports keyboard row preview, and forwards post-import homework filter on grade-now', async () => {
        const user = userEvent.setup();
        mockGetPendingSubmissions.mockResolvedValueOnce({
            success: true,
            data: [
                buildWritingSubmission({
                    id: 'sub-kbd',
                    studentName: 'Keyboard Student',
                    context: { type: 'solo-practice' },
                }),
            ],
        });

        render(<TeacherGradingPage />);
        const row = await screen.findByRole('listitem');

        // 1. Keyboard activation on focused ledger row opens Quick-Preview Inspector
        row.focus();
        fireEvent.keyDown(row, { key: 'Enter' });
        expect(screen.getByRole('dialog', { name: 'Keyboard Student' })).toBeTruthy();
        fireEvent.keyDown(document, { key: 'Escape' });

        // 2. Active solo-practice filter + search before grade-now import must forward post-import homework filter
        await user.click(screen.getByRole('button', { name: /Filters/ }));
        const popover = screen.getByRole('dialog', { name: 'Filter writing queue' });
        await user.click(within(popover).getByLabelText('Solo practice'));
        fireEvent.keyDown(document, { key: 'Escape' });
        await user.type(screen.getByRole('searchbox', { name: 'Search writing submissions' }), 'Keyboard');

        mockGetPendingSubmissions.mockResolvedValueOnce({
            success: true,
            data: [buildWritingSubmission({ id: 'shared-submission-id', studentName: 'Imported Student' })],
        });
        await user.click(screen.getByRole('button', { name: 'Import submission' }));
        await user.click(screen.getByRole('button', { name: 'Complete mocked import' }));

        await waitFor(() => {
            expect(mockNavigateTo).toHaveBeenLastCalledWith(
                'TEACHER_GRADING_DETAIL',
                { submissionId: 'shared-submission-id' },
                expect.objectContaining({
                    state: expect.objectContaining({
                        teacherOrigin: expect.objectContaining({
                            search: '',
                            filters: expect.objectContaining({ sources: 'homework' }),
                        }),
                    }),
                })
            );
        });

        // 3. PERMISSION_DENIED on refresh must clear previously cached rows and reset KPI count to 0
        mockGetPendingSubmissions.mockResolvedValueOnce({
            success: false,
            error: 'PERMISSION_DENIED: Missing or insufficient permissions',
        });
        await user.click(screen.getByRole('button', { name: 'Refresh queue' }));

        expect(await screen.findByText('Could not load writing queue')).toBeTruthy();
        expect(screen.getByTestId('grading-metric-total').textContent).toBe('0');
        expect(screen.queryByText('Imported Student')).toBeNull();
    });

    it('lazy-loads Recently graded submissions and exposes published band + View / Reopen action', async () => {
        const user = userEvent.setup();
        mockGetRecentlyGradedSubmissions.mockResolvedValueOnce({
            success: true,
            data: [
                buildWritingSubmission({
                    id: 'sub-graded-1',
                    studentName: 'Le Thu Ha',
                    markingStatus: 'graded',
                    publishedGrading: {
                        teacherId: 'teacher-1',
                        teacherName: 'Teacher One',
                        gradedAt: Date.UTC(2026, 11, 15, 3, 0, 0),
                        updatedAt: Date.UTC(2026, 11, 15, 3, 0, 0),
                        overallBand: 7.0,
                        overallSummary: '<p>Strong work</p>',
                        auditVersion: 1,
                        perTask: {},
                    },
                }),
            ],
        });

        render(<TeacherGradingPage />);
        expect(mockGetRecentlyGradedSubmissions).not.toHaveBeenCalled();

        await user.click(screen.getByRole('button', { name: 'Recently graded' }));

        expect(await screen.findByText('Le Thu Ha')).toBeTruthy();
        expect(screen.getByText('Band 7.0')).toBeTruthy();
        expect(mockGetRecentlyGradedSubmissions).toHaveBeenCalledWith('teacher-1', 30);

        await user.click(screen.getByRole('button', { name: 'View / Reopen' }));
        expect(mockNavigateTo).toHaveBeenCalledWith(
            'TEACHER_GRADING_DETAIL',
            { submissionId: 'sub-graded-1' },
            expect.objectContaining({
                state: expect.objectContaining({
                    gradingIntent: 'inspect',
                }),
            })
        );
    });
});
