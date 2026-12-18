import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildRoute } from '../../../constants/routes';
import type { WritingSubmission } from '../../../types/ielts-writing.types';
import { WritingLedgerView } from '../WritingLedgerView';
import { WritingInspectorPanel } from '../WritingInspectorPanel';

const mockTrackAction = vi.fn();
const mockReloadWriting = vi.fn();
const mockReloadThcs = vi.fn();
const mockUseTeacherGradingData = vi.fn();

let latestLocation: { pathname: string; state: unknown } | null = null;

function LocationObserver() {
    const location = useLocation();
    latestLocation = { pathname: location.pathname, state: location.state };
    return null;
}

vi.mock('../../../hooks/useAuth', () => ({
    useAuth: () => ({
        user: { uid: 'teacher-1', displayName: 'Ms. Lan', email: 'lan@test.com' },
        logout: vi.fn(),
    }),
}));

vi.mock('../../../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({
        trackAction: mockTrackAction,
    }),
}));

vi.mock('../useTeacherGradingData', () => ({
    useTeacherGradingData: (teacherId?: string) => mockUseTeacherGradingData(teacherId),
}));

vi.mock('../../../components/teacher-ui', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../components/teacher-ui')>();
    return {
        ...actual,
        WorkspaceLedgerLayout: ({
            topContext,
            tabs,
            toolbar,
            inspector,
            inspectorOpen,
            children,
        }: {
            topContext?: React.ReactNode;
            tabs?: React.ReactNode;
            toolbar?: React.ReactNode;
            inspector?: React.ReactNode;
            inspectorOpen?: boolean;
            children: React.ReactNode;
        }) => (
            <div data-testid="workspace-ledger-layout" data-inspector-open={inspectorOpen ? 'true' : 'false'}>
                {topContext}
                {tabs}
                {toolbar}
                <div className="teacher-archetype-ledger-stage" data-inspector-open={inspectorOpen ? 'true' : 'false'}>
                    <div>{children}</div>
                    {inspector}
                </div>
            </div>
        ),
    };
});

vi.mock('../../../components/writing-grading/ImportWritingSubmissionModal', () => ({
    default: () => null,
}));

function makeSubmission(overrides: Partial<WritingSubmission> = {}): WritingSubmission {
    return {
        id: 'sub-1',
        studentId: 'student-42',
        studentName: 'Nguyen Minh Anh',
        context: {
            type: 'homework',
            className: 'IELTS 6.5 Evening',
        },
        testMeta: {
            testId: 'test-1',
            testTitle: 'Academic Writing Task 2 — Urban Transport',
            format: 'task2-only',
            duration: 40,
        },
        tasks: [
            {
                taskNumber: 2,
                taskType: 'opinion',
                promptText: 'Discuss urban transport priorities.',
                wordMinimum: 250,
                essayText: 'Public transit reduces congestion across major cities.',
                wordCount: 274,
                activeTimeSeconds: 1800,
            },
        ],
        submittedAt: Date.UTC(2026, 2, 15, 7, 30),
        totalElapsedTimeSeconds: 1800,
        pasteAttemptCount: 0,
        markingStatus: 'pending-review',
        annotations: [],
        auditTrail: [],
        ...overrides,
    };
}

describe('WritingLedgerView', () => {
    it('opens the student page when clicking the student name without toggling preview', async () => {
        const user = userEvent.setup();
        const submission = makeSubmission();
        const onPreview = vi.fn();
        const onOpenGrading = vi.fn();
        const onOpenStudent = vi.fn();

        render(
            <WritingLedgerView
                submissions={[submission]}
                currentTeacherId="teacher-1"
                inspectedId={null}
                onPreview={onPreview}
                onOpenGrading={onOpenGrading}
                onOpenStudent={onOpenStudent}
            />
        );

        const studentButton = screen.getByRole('button', { name: 'Nguyen Minh Anh' });
        expect(studentButton).toHaveClass('tg-student-name', 'tg-student-name--link');
        expect(studentButton).toHaveAttribute('title', "Open Nguyen Minh Anh's page");

        await user.click(studentButton);

        expect(onOpenStudent).toHaveBeenCalledTimes(1);
        expect(onOpenStudent).toHaveBeenCalledWith('student-42', 'Nguyen Minh Anh');
        expect(onPreview).not.toHaveBeenCalled();
    });

    it('activates student navigation with Enter and Space without invoking row preview', async () => {
        const user = userEvent.setup();
        const submission = makeSubmission();
        const onPreview = vi.fn();
        const onOpenGrading = vi.fn();
        const onOpenStudent = vi.fn();

        render(
            <WritingLedgerView
                submissions={[submission]}
                currentTeacherId="teacher-1"
                inspectedId={null}
                onPreview={onPreview}
                onOpenGrading={onOpenGrading}
                onOpenStudent={onOpenStudent}
            />
        );

        const studentButton = screen.getByRole('button', { name: 'Nguyen Minh Anh' });
        studentButton.focus();

        await user.keyboard('{Enter}');
        await user.keyboard(' ');

        expect(onOpenStudent).toHaveBeenCalledTimes(2);
        expect(onOpenStudent).toHaveBeenNthCalledWith(1, 'student-42', 'Nguyen Minh Anh');
        expect(onOpenStudent).toHaveBeenNthCalledWith(2, 'student-42', 'Nguyen Minh Anh');
        expect(onPreview).not.toHaveBeenCalled();
    });

    it('still opens row quick-preview when clicking outside the student name', async () => {
        const user = userEvent.setup();
        const submission = makeSubmission();
        const onPreview = vi.fn();
        const onOpenGrading = vi.fn();
        const onOpenStudent = vi.fn();

        render(
            <WritingLedgerView
                submissions={[submission]}
                currentTeacherId="teacher-1"
                inspectedId={null}
                onPreview={onPreview}
                onOpenGrading={onOpenGrading}
                onOpenStudent={onOpenStudent}
            />
        );

        await user.click(screen.getByText('Academic Writing Task 2 — Urban Transport'));

        expect(onPreview).toHaveBeenCalledTimes(1);
        expect(onPreview).toHaveBeenCalledWith(submission);
        expect(onOpenStudent).not.toHaveBeenCalled();
    });

    it('renders non-interactive text for deleted students or missing studentId without crashing', () => {
        const deletedSubmission = makeSubmission({
            id: 'sub-deleted',
            studentId: 'student-99',
            studentName: '',
        });
        const missingIdSubmission = makeSubmission({
            id: 'sub-no-id',
            studentId: '   ',
            studentName: 'Tran Gia Bao',
        });

        render(
            <WritingLedgerView
                submissions={[deletedSubmission, missingIdSubmission]}
                currentTeacherId="teacher-1"
                inspectedId={null}
                onPreview={vi.fn()}
                onOpenGrading={vi.fn()}
                onOpenStudent={vi.fn()}
            />
        );

        expect(screen.queryByRole('button', { name: 'Deleted student' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Tran Gia Bao' })).not.toBeInTheDocument();

        const deletedEl = screen.getByText('Deleted student');
        expect(deletedEl.tagName).toBe('SPAN');
        expect(deletedEl).toHaveClass('tg-student-name', 'is-deleted');

        const missingIdEl = screen.getByText('Tran Gia Bao');
        expect(missingIdEl.tagName).toBe('SPAN');
        expect(missingIdEl).toHaveClass('tg-student-name');
    });
});

describe('WritingInspectorPanel student link', () => {
    it('renders Open student page action for valid students and hides it when student is deleted', async () => {
        const user = userEvent.setup();
        const onOpenStudent = vi.fn();
        const submission = makeSubmission();

        const { rerender } = render(
            <WritingInspectorPanel
                submission={submission}
                currentTeacherId="teacher-1"
                onClose={vi.fn()}
                onOpenGrading={vi.fn()}
                onOpenStudent={onOpenStudent}
            />
        );

        await user.click(screen.getByRole('button', { name: /Open student page/i }));
        expect(onOpenStudent).toHaveBeenCalledTimes(1);
        expect(onOpenStudent).toHaveBeenCalledWith('student-42', 'Nguyen Minh Anh');

        rerender(
            <WritingInspectorPanel
                submission={makeSubmission({ studentName: '' })}
                currentTeacherId="teacher-1"
                onClose={vi.fn()}
                onOpenGrading={vi.fn()}
                onOpenStudent={onOpenStudent}
            />
        );

        expect(screen.queryByRole('button', { name: /Open student page/i })).not.toBeInTheDocument();
    });
});

describe('TeacherGradingPage student navigation wiring', () => {
    beforeEach(() => {
        latestLocation = null;
        mockTrackAction.mockReset();
        mockReloadWriting.mockReset();
        mockReloadThcs.mockReset();
        mockUseTeacherGradingData.mockReturnValue({
            writingSubmissions: [makeSubmission()],
            writingLoading: false,
            writingError: null,
            reloadWriting: mockReloadWriting,
            thcsCards: [],
            thcsLoading: false,
            thcsError: null,
            reloadThcs: mockReloadThcs,
        });
    });

    it('navigates to TEACHER_STUDENT_HISTORY with TeacherOriginState when clicking a student name', async () => {
        const user = userEvent.setup();
        const { TeacherGradingPage } = await import('../../TeacherGradingPage');

        render(
            <MemoryRouter initialEntries={['/teacher/grading/writing']}>
                <TeacherGradingPage />
                <LocationObserver />
            </MemoryRouter>
        );

        await user.click(screen.getByRole('button', { name: 'Nguyen Minh Anh' }));

        expect(mockTrackAction).toHaveBeenCalledWith('openStudentHistory', {
            studentId: 'student-42',
            source: 'teacher_grading_queue',
        });

        expect(latestLocation).toEqual({
            pathname: buildRoute('TEACHER_STUDENT_HISTORY', { studentId: 'student-42' }),
            state: {
                teacherOrigin: expect.objectContaining({
                    originRoute: 'TEACHER_GRADING_QUEUE',
                    originLabel: 'Grading',
                    tab: 'writing',
                }),
            },
        });
    });

    it('keeps the docked Import submission button mounted when quick-preview inspector opens', async () => {
        const user = userEvent.setup();
        const { TeacherGradingPage } = await import('../../TeacherGradingPage');

        render(
            <MemoryRouter initialEntries={['/teacher/grading/writing']}>
                <TeacherGradingPage />
            </MemoryRouter>
        );

        const importBtnBefore = screen.getByRole('button', { name: 'Import submission' });
        expect(importBtnBefore).toBeInTheDocument();

        const row = screen.getByRole('listitem');
        await user.click(within(row).getByRole('button', { name: 'Quick preview Nguyen Minh Anh' }));

        expect(screen.getByTestId('workspace-ledger-layout')).toHaveAttribute('data-inspector-open', 'true');
        expect(screen.getByRole('button', { name: 'Import submission' })).toBeInTheDocument();
    });
});
