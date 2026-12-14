import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TeacherStudentHistoryPage from './TeacherStudentHistoryPage';

const {
    getTeacherStudentResultsMock,
    signOutMock,
    trackActionMock,
    renderResultFiltersMock,
    chartShouldThrow,
} = vi.hoisted(() => ({
    getTeacherStudentResultsMock: vi.fn(),
    signOutMock: vi.fn(),
    trackActionMock: vi.fn(),
    renderResultFiltersMock: vi.fn(),
    chartShouldThrow: { value: false },
}));

const { classifyTeacherResultVisibilityMock } = vi.hoisted(() => ({
    classifyTeacherResultVisibilityMock: vi.fn(),
}));

let ownershipCheckState: {
    allowed: boolean;
    loading: boolean;
    denialReason: string | undefined;
} = {
    allowed: true,
    loading: false,
    denialReason: undefined,
};

let currentUser: {
    uid: string;
    email?: string | null;
    displayName?: string | null;
    photoURL?: string | null;
} | null = {
    uid: 'teacher-1',
    email: 'teacher@example.com',
    displayName: 'Teacher One',
    photoURL: null,
};
let authLoading = false;

vi.mock('firebase/auth', () => ({
    getAuth: () => ({
        currentUser,
    }),
    signOut: signOutMock,
}));

vi.mock('../hooks/useAuth', () => ({
    useAuth: () => ({
        user: currentUser,
        profile: currentUser ? { role: 'teacher', displayName: currentUser.displayName, email: currentUser.email } : null,
        loading: authLoading,
        logout: signOutMock,
    }),
}));

vi.mock('../services/testResults.service', () => ({
    getTeacherStudentResults: getTeacherStudentResultsMock,
}));

vi.mock('../services/resultVisibility.service', () => ({
    classifyTeacherResultVisibility: classifyTeacherResultVisibilityMock,
}));

vi.mock('../hooks/useOwnershipCheck', () => ({
    useStudentDataAccessCheck: () => ownershipCheckState,
}));

vi.mock('../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({
        trackAction: trackActionMock,
    }),
}));

vi.mock('../components/navigation', () => ({
    TeacherHeader: ({ pageTitle }: { pageTitle: string }) => (
        <div>Teacher Header: {pageTitle}</div>
    ),
}));

vi.mock('../components/modern', () => ({
    Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
    Card: ({ children, ...props }: any) => <div {...props}>{children}</div>,
    CardBody: ({ children, ...props }: any) => <div {...props}>{children}</div>,
}));

vi.mock('./teacher-student-history/StudentProgressionChart', () => ({
    StudentProgressionChart: ({ points, metric }: { points: readonly unknown[]; metric: string }) => {
        if (chartShouldThrow.value) throw new Error('chart failed');
        return <div data-testid="student-progression-chart">Progression Chart ({points.length} pts, {metric})</div>;
    },
}));

vi.mock('../components/results/ResultFilters', () => ({
    ResultFilters: (props: any) => {
        renderResultFiltersMock(props);
        return <div>Filters</div>;
    },
}));

describe('TeacherStudentHistoryPage', () => {
    const renderPage = () =>
        render(
            <MemoryRouter initialEntries={['/teacher/student/student-1/history']}>
                <Routes>
                    <Route path="/teacher/student/:studentId/history" element={<TeacherStudentHistoryPage />} />
                </Routes>
            </MemoryRouter>,
        );

    beforeEach(() => {
        vi.clearAllMocks();
        ownershipCheckState = {
            allowed: true,
            loading: false,
            denialReason: undefined,
        };

        currentUser = {
            uid: 'teacher-1',
            email: 'teacher@example.com',
            displayName: 'Teacher One',
            photoURL: null,
        };
        authLoading = false;
        chartShouldThrow.value = false;

        getTeacherStudentResultsMock.mockResolvedValue([
            {
                resultId: 'result-1',
                sessionCode: 'session-1',
                testId: 'test-1',
                studentId: 'student-1',
                studentName: 'Student One',
                teacherId: 'teacher-1',
                totalScore: 18,
                maxScore: 20,
                percentage: 90,
                bandScore: 8,
                questionResults: [],
                correct: 18,
                incorrect: 2,
                partialCredit: 0,
                totalQuestions: 20,
                submittedAt: 1_700_000_000_000,
                timeElapsed: 900_000,
                testDuration: 3_600,
                createdAt: 1_700_000_000_000,
                testTitle: 'Reading Test',
                testType: 'test',
                testSkill: 'reading',
                visibility: {
                    contextType: 'class_session',
                    sourceType: 'session',
                    sourceId: 'session-1',
                    sourceNameSnapshot: 'Reading Test',
                    visibilityOwnerTeacherId: 'teacher-1',
                    ownerResolutionSource: 'session.createdByUserId',
                    ownershipResolved: true,
                    unresolvedReason: null,
                    homeworkId: null,
                    sessionCode: 'session-1',
                    courseId: null,
                    classId: null,
                    assignmentId: null,
                },
            },
            {
                resultId: 'result-2',
                sessionCode: 'session-2',
                testId: 'test-2',
                studentId: 'student-1',
                studentName: 'Student One',
                teacherId: 'teacher-2',
                totalScore: 16,
                maxScore: 20,
                percentage: 80,
                bandScore: 7,
                questionResults: [],
                correct: 16,
                incorrect: 4,
                partialCredit: 0,
                totalQuestions: 20,
                submittedAt: 1_700_000_100_000,
                timeElapsed: 850_000,
                testDuration: 3_600,
                createdAt: 1_700_000_100_000,
                testTitle: 'Listening Test',
                testType: 'homework',
                testSkill: 'listening',
                visibility: {
                    contextType: 'homework',
                    sourceType: 'homework',
                    sourceId: 'hw-2',
                    sourceNameSnapshot: 'Listening Test',
                    visibilityOwnerTeacherId: 'teacher-1',
                    ownerResolutionSource: 'homework.createdBy',
                    ownershipResolved: true,
                    unresolvedReason: null,
                    homeworkId: 'hw-2',
                    sessionCode: 'session-2',
                    courseId: null,
                    classId: null,
                    assignmentId: null,
                },
            },
        ]);
        classifyTeacherResultVisibilityMock.mockImplementation(({ result }: any) => ({
            soloPractice: { isSoloPractice: false },
            shouldDisplayInTeacherHistory: result.resultId === 'result-2',
        }));
    });

    it('scopes chi đỗ’s history, scores and chart by program, source and assessment format', async () => {
        const rows = [13, 11, 13, 33].map((correct, i) => ({
            studentName: 'chi đỗ', resultId: String(i), testTitle: `Reading ${i}`, submittedAt: i + 1,
            testSkill: 'reading', testType: 'ielts', maxScore: i === 3 ? 40 : 13, totalScore: correct,
            percentage: i === 3 ? 83 : correct * 100 / 13, bandScore: i === 3 ? 7.5 : 9,
            visibility: { contextType: 'homework' },
        }));
        getTeacherStudentResultsMock.mockResolvedValue([
            ...rows,
            { ...rows[0], resultId: 'solo', testTitle: 'Solo drill', visibility: { contextType: 'solo_practice' } },
            { ...rows[3], resultId: 'school', testTitle: 'School test', testType: 'thcs' },
            { ...rows[0], resultId: 'other', testTitle: 'Quiz', testType: 'quiz', testSkill: 'grammar' },
        ]);
        classifyTeacherResultVisibilityMock.mockImplementation(({ result }) => ({
            shouldDisplayInTeacherHistory: true, soloPractice: { isSoloPractice: result.resultId === 'solo' },
            excludeFromAnalytics: result.resultId === 'solo',
        }));
        renderPage();
        expect(await screen.findByText('Solo drill')).toBeInTheDocument();
        const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
        expect(screen.queryByText('School test')).toBeNull();
        expect(screen.getByTestId('teacher-history-scope-bar')).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 2, name: 'IELTS Submissions (5)' })).toBeInTheDocument();
        expect(screen.getByTestId('teacher-history-submissions-meta')).toHaveTextContent('1 standard test · 4 mixed materials');
        expect(screen.getByTestId('teacher-history-mixed')).toHaveTextContent('94.9%');
        expect(screen.getByTestId('teacher-history-mixed')).toHaveTextContent('3 materials');
        click('Assigned work');
        expect(screen.queryByText('Solo drill')).toBeNull();
        expect(screen.getByRole('heading', { level: 2, name: 'Assigned IELTS Submissions (4)' })).toBeInTheDocument();
        expect(screen.getByTestId('teacher-history-submissions-meta')).toHaveTextContent('1 standard test · 3 mixed materials');
        expect(screen.getByTestId('teacher-history-momentum')).toHaveTextContent('Band 7.5');
        expect(screen.getByTestId('teacher-history-momentum')).toHaveTextContent('1 test · 83% avg');
        expect(screen.getAllByText('Mixed Material')).toHaveLength(3);
        expect(screen.getByText('Standard Test')).toBeInTheDocument();
        expect(screen.queryByTestId('history-delta-3')).toBeNull();
        expect(screen.queryByText('Needs grading')).toBeNull();
        expect(screen.queryByText('9')).toBeNull();
        fireEvent.click(screen.getByTestId('teacher-history-mixed'));
        expect(await screen.findByTestId('student-progression-chart')).toHaveTextContent('3 pts');
        expect(screen.getByTestId('teacher-history-prog-ribbon')).toHaveTextContent('Band 7.5');
        expect(screen.getByTestId('teacher-history-prog-ribbon')).toHaveTextContent('94.9%');
        expect(screen.queryByRole('group', { name: 'Filter chart by skill' })).toBeNull();
        expect(screen.queryByText('Reviewed')).toBeNull();
        expect(screen.queryByText('Needs practice')).toBeNull();
        expect(screen.queryByText('Band Score')).toBeNull();
        click('Standard Tests');
        expect(screen.getByTestId('student-progression-chart')).toHaveTextContent('1 pts');
        click('Solo practice');
        expect(screen.getByTestId('student-progression-chart')).toHaveTextContent('1 pts');
        fireEvent.click(screen.getByRole('tab', { name: /Overview/ }));
        expect(screen.getByRole('heading', { level: 2, name: 'IELTS Solo Practice (1)' })).toBeInTheDocument();
        click('All');
        click(/THCS/);
        expect(screen.getByText('School test')).toBeInTheDocument();
        expect(screen.queryByText('Reading 3')).toBeNull();
        click(/Other/);
        expect(screen.getByText('Quiz')).toBeInTheDocument();
    });

    it('renders the teacher shell while the history request is still loading', () => {
        getTeacherStudentResultsMock.mockReturnValue(new Promise(() => {}));

        renderPage();

        expect(screen.getByText('Teacher Header: Student History')).toBeInTheDocument();
        expect(screen.getByText('Loading student history...')).toBeInTheDocument();
    });

    it('keeps the loading shell up while assignment access is still resolving', () => {
        ownershipCheckState = {
            allowed: false,
            loading: true,
            denialReason: undefined,
        };

        renderPage();

        expect(screen.getByText('Teacher Header: Student History')).toBeInTheDocument();
        expect(screen.getByText('Loading student history...')).toBeInTheDocument();
        expect(getTeacherStudentResultsMock).not.toHaveBeenCalled();
    });

    it('keeps auth hydration in-shell and does not fetch before auth resolves', () => {
        authLoading = true;
        renderPage();
        expect(screen.getByText('Loading student history...')).toBeInTheDocument();
        expect(getTeacherStudentResultsMock).not.toHaveBeenCalled();
    });

    it('loads canonical teacher-student results through the dedicated service path', async () => {
        getTeacherStudentResultsMock.mockResolvedValue([
            {
                resultId: 'teacher-owned-row',
                sessionCode: 'SESSION-TEACHER',
                testId: 'TEST-TEACHER',
                studentId: 'student-1',
                studentName: 'Student One',
                teacherId: 'teacher-1',
                totalScore: 19,
                maxScore: 20,
                percentage: 95,
                bandScore: 8.5,
                questionResults: [],
                correct: 19,
                incorrect: 1,
                partialCredit: 0,
                totalQuestions: 20,
                submittedAt: 1_700_000_500_000,
                timeElapsed: 700_000,
                testDuration: 3_600,
                createdAt: 1_700_000_500_000,
                testTitle: 'Teacher-Owned Reading',
                testType: 'test',
                testSkill: 'reading',
                visibility: {
                    contextType: 'class_session',
                    sourceType: 'session',
                    sourceId: 'SESSION-TEACHER',
                    sourceNameSnapshot: 'Teacher-Owned Reading',
                    visibilityOwnerTeacherId: 'teacher-1',
                    ownerResolutionSource: 'session.createdByUserId',
                    ownershipResolved: true,
                    unresolvedReason: null,
                    homeworkId: null,
                    sessionCode: 'SESSION-TEACHER',
                    courseId: null,
                    classId: null,
                    assignmentId: null,
                },
            },
        ]);
        classifyTeacherResultVisibilityMock.mockImplementation(({ result }: any) => ({
            soloPractice: { isSoloPractice: false },
            shouldDisplayInTeacherHistory: result.resultId === 'teacher-owned-row',
            excludeFromAnalytics: false,
        }));

        renderPage();

        await screen.findByText("Student One's History");

        expect(getTeacherStudentResultsMock).toHaveBeenCalledWith(
            'teacher-1',
            'student-1',
            undefined,
            { hasAssignmentAccess: true },
        );
        expect(screen.getByText('Teacher-Owned Reading')).toBeInTheDocument();
    });

    it('uses the shared visibility classifier and passes only classified results to ResultFilters', async () => {
        renderPage();

        await screen.findByText("Student One's History");

        expect(screen.queryByText('Reading Test')).not.toBeInTheDocument();
        expect(screen.getByText('Listening Test')).toBeInTheDocument();
        expect(screen.getByText('Teacher Header: Student History')).toBeInTheDocument();

        expect(classifyTeacherResultVisibilityMock.mock.calls.length).toBeGreaterThanOrEqual(2);
        expect(classifyTeacherResultVisibilityMock).toHaveBeenCalledWith(
            expect.objectContaining({
                teacherId: 'teacher-1',
                hasAssignmentAccess: true,
                result: expect.objectContaining({ resultId: 'result-1' }),
            }),
        );
        expect(classifyTeacherResultVisibilityMock).toHaveBeenCalledWith(
            expect.objectContaining({
                teacherId: 'teacher-1',
                hasAssignmentAccess: true,
                result: expect.objectContaining({ resultId: 'result-2' }),
            }),
        );

        const latestResultFiltersCall = renderResultFiltersMock.mock.calls.at(-1)?.[0];
        expect(latestResultFiltersCall.results).toEqual([
            expect.objectContaining({ resultId: 'result-2' }),
        ]);
    });

    it('keeps solo-practice rows in the history list while excluding them from analytics cards', async () => {
        getTeacherStudentResultsMock.mockResolvedValue([
            {
                resultId: 'result-owned',
                sessionCode: 'session-owned',
                testId: 'test-owned',
                studentId: 'student-1',
                studentName: 'Student One',
                teacherId: 'teacher-1',
                totalScore: 18,
                maxScore: 20,
                percentage: 90,
                bandScore: 8,
                questionResults: [],
                correct: 18,
                incorrect: 2,
                partialCredit: 0,
                totalQuestions: 40,
                submittedAt: 1_700_000_000_000,
                timeElapsed: 900_000,
                testDuration: 3_600,
                createdAt: 1_700_000_000_000,
                testTitle: 'Teacher-Owned Reading Test',
                testType: 'test',
                testSkill: 'reading',
                visibility: {
                    contextType: 'class_session',
                    sourceType: 'session',
                    sourceId: 'session-owned',
                    sourceNameSnapshot: 'Teacher-Owned Reading Test',
                    visibilityOwnerTeacherId: 'teacher-1',
                    ownerResolutionSource: 'session.createdByUserId',
                    ownershipResolved: true,
                    unresolvedReason: null,
                    homeworkId: null,
                    sessionCode: 'session-owned',
                    courseId: null,
                    classId: null,
                    assignmentId: null,
                },
            },
            {
                resultId: 'result-solo',
                sessionCode: 'session-solo',
                testId: 'test-solo',
                studentId: 'student-1',
                studentName: 'Student One',
                teacherId: 'legacy-raw-teacher',
                totalScore: 12,
                maxScore: 20,
                percentage: 60,
                bandScore: 6,
                questionResults: [],
                correct: 12,
                incorrect: 8,
                partialCredit: 0,
                totalQuestions: 20,
                submittedAt: 1_700_000_100_000,
                timeElapsed: 850_000,
                testDuration: 3_600,
                createdAt: 1_700_000_100_000,
                testTitle: 'Solo Practice Reading',
                testType: 'self_study',
                testSkill: 'reading',
                visibility: {
                    contextType: 'solo_practice',
                    sourceType: 'solo_practice',
                    sourceId: 'solo-source',
                    sourceNameSnapshot: 'Solo Practice Reading',
                    visibilityOwnerTeacherId: null,
                    ownerResolutionSource: 'solo_practice',
                    ownershipResolved: true,
                    unresolvedReason: null,
                    homeworkId: null,
                    sessionCode: 'session-solo',
                    courseId: null,
                    classId: null,
                    assignmentId: null,
                },
            },
        ]);

        classifyTeacherResultVisibilityMock.mockImplementation(({ result }: any) => ({
            soloPractice: { isSoloPractice: false },
            shouldDisplayInTeacherHistory: true,
            excludeFromAnalytics: false,
        }));

        renderPage();

        await screen.findByText("Student One's History");

        expect(screen.getByText('Teacher-Owned Reading Test')).toBeInTheDocument();
        expect(screen.getByText('Solo Practice Reading')).toBeInTheDocument();
        expect(screen.getByTestId('teacher-history-total-tests')).toHaveTextContent('1');
        expect(screen.getByTestId('teacher-history-momentum')).toHaveTextContent('Band 8');
        expect(screen.getByTestId('teacher-history-momentum')).toHaveTextContent('90% avg');
        expect(screen.getByTestId('teacher-history-mixed')).toHaveTextContent('No mixed materials yet');
        expect(screen.queryByTestId('history-badge-review-result-solo')).not.toBeInTheDocument();
    });

    it('renders solo-practice and deleted-source badges while unresolved rows remain excluded', async () => {
        getTeacherStudentResultsMock.mockResolvedValue([
            {
                resultId: 'solo-row',
                sessionCode: 'solo-session',
                testId: 'test-solo',
                studentId: 'student-1',
                studentName: 'Student One',
                teacherId: null,
                totalScore: 15,
                maxScore: 20,
                percentage: 75,
                bandScore: 6.5,
                questionResults: [],
                correct: 15,
                incorrect: 5,
                partialCredit: 0,
                totalQuestions: 20,
                submittedAt: 1_700_000_200_000,
                timeElapsed: 800_000,
                testDuration: 3_600,
                createdAt: 1_700_000_200_000,
                testTitle: 'Solo Reading Practice',
                testType: 'self_study',
                testSkill: 'reading',
                visibility: {
                    contextType: 'solo_practice',
                    sourceType: 'solo_practice',
                    sourceId: 'material-1',
                    sourceNameSnapshot: 'Solo Reading Practice',
                    visibilityOwnerTeacherId: null,
                    ownerResolutionSource: 'solo_practice',
                    ownershipResolved: true,
                    unresolvedReason: null,
                    homeworkId: null,
                    sessionCode: 'solo-session',
                    courseId: null,
                    classId: null,
                    assignmentId: null,
                    sourceDeleted: false,
                    sourceArchived: false,
                },
            },
            {
                resultId: 'deleted-row',
                sessionCode: 'session-3',
                testId: 'test-deleted',
                studentId: 'student-1',
                studentName: 'Student One',
                teacherId: 'teacher-1',
                totalScore: 17,
                maxScore: 20,
                percentage: 85,
                bandScore: 7.5,
                questionResults: [],
                correct: 17,
                incorrect: 3,
                partialCredit: 0,
                totalQuestions: 20,
                submittedAt: 1_700_000_300_000,
                timeElapsed: 700_000,
                testDuration: 3_600,
                createdAt: 1_700_000_300_000,
                testTitle: 'Deleted Homework Source',
                testType: 'homework',
                testSkill: 'listening',
                visibility: {
                    contextType: 'homework',
                    sourceType: 'homework',
                    sourceId: 'hw-deleted',
                    sourceNameSnapshot: 'Deleted Homework Source',
                    visibilityOwnerTeacherId: 'teacher-1',
                    ownerResolutionSource: 'homework.createdBy',
                    ownershipResolved: true,
                    unresolvedReason: null,
                    homeworkId: 'hw-deleted',
                    sessionCode: 'session-3',
                    courseId: null,
                    classId: null,
                    assignmentId: null,
                    sourceDeleted: true,
                    sourceArchived: false,
                },
            },
            {
                resultId: 'unresolved-row',
                sessionCode: 'session-4',
                testId: 'test-unresolved',
                studentId: 'student-1',
                studentName: 'Student One',
                teacherId: null,
                totalScore: 10,
                maxScore: 20,
                percentage: 50,
                bandScore: 5,
                questionResults: [],
                correct: 10,
                incorrect: 10,
                partialCredit: 0,
                totalQuestions: 20,
                submittedAt: 1_700_000_400_000,
                timeElapsed: 650_000,
                testDuration: 3_600,
                createdAt: 1_700_000_400_000,
                testTitle: 'Unresolved Ownership Row',
                testType: 'test',
                testSkill: 'reading',
                visibility: {
                    contextType: 'course_material',
                    sourceType: 'course',
                    sourceId: 'course-1',
                    sourceNameSnapshot: 'Unresolved Ownership Row',
                    visibilityOwnerTeacherId: null,
                    ownerResolutionSource: 'unresolved',
                    ownershipResolved: false,
                    unresolvedReason: 'owner_not_resolved',
                    homeworkId: null,
                    sessionCode: 'session-4',
                    courseId: 'course-1',
                    classId: null,
                    assignmentId: null,
                    sourceDeleted: false,
                    sourceArchived: false,
                },
            },
        ]);

        classifyTeacherResultVisibilityMock.mockImplementation(({ result }: any) => ({
            soloPractice: { isSoloPractice: false },
            shouldDisplayInTeacherHistory: result.resultId !== 'unresolved-row',
        }));

        render(
            <MemoryRouter initialEntries={['/teacher/student/student-1/history']}>
                <Routes>
                    <Route path="/teacher/student/:studentId/history" element={<TeacherStudentHistoryPage />} />
                </Routes>
            </MemoryRouter>,
        );

        await screen.findByText("Student One's History");

        expect(screen.getByText('Solo Reading Practice')).toBeInTheDocument();
        expect(screen.getByText('Deleted Homework Source')).toBeInTheDocument();
        expect(screen.queryByText('Unresolved Ownership Row')).not.toBeInTheDocument();

        expect(screen.getByTestId('history-badge-solo-practice-solo-row')).toHaveTextContent('Solo Practice');
        expect(screen.getByTestId('history-badge-deleted-source-deleted-row')).toHaveTextContent('Deleted source');
        expect(screen.queryByText(/teacher-owned/i)).not.toBeInTheDocument();
        expect(screen.queryByText(/legacy\/unverified/i)).not.toBeInTheDocument();
    });

    it('preserves literal %2E in the saved result key when opening a report', async () => {
        const [, listening] = await getTeacherStudentResultsMock();
        getTeacherStudentResultsMock.mockResolvedValueOnce([{ ...listening, resultId: 'listen%2Eone' }]);
        classifyTeacherResultVisibilityMock.mockReturnValue({ shouldDisplayInTeacherHistory: true, soloPractice: { isSoloPractice: false } });
        const ReportPath = () => <div>{useLocation().pathname}</div>;
        render(
            <MemoryRouter initialEntries={['/teacher/student/student-1/history']}>
                <Routes>
                    <Route path="/teacher/student/:studentId/history" element={<TeacherStudentHistoryPage />} />
                    <Route path="/result/:resultId" element={<ReportPath />} />
                </Routes>
            </MemoryRouter>,
        );
        fireEvent.click(await screen.findByRole('button', { name: /^View$/i }));
        expect(await screen.findByText('/result/listen%252Eone')).toBeInTheDocument();
    });

    it('opens permanent result detail when a teacher clicks View', async () => {
        render(
            <MemoryRouter initialEntries={['/teacher/student/student-1/history']}>
                <Routes>
                    <Route path="/teacher/student/:studentId/history" element={<TeacherStudentHistoryPage />} />
                    <Route path="/result/:resultId" element={<div>Result Detail Route</div>} />
                </Routes>
            </MemoryRouter>,
        );

        await screen.findByText('Listening Test');

        fireEvent.click(screen.getByRole('button', { name: /^view$/i }));

        await screen.findByText('Result Detail Route');

        await waitFor(() => {
            expect(trackActionMock).toHaveBeenCalledWith('viewResults', {
                source: 'teacher_student_history',
                resultId: 'result-2',
                studentId: 'student-1',
                sessionCode: 'session-2',
            });
        });
    });

    it('supports accessible row expansion and full report navigation', async () => {
        render(
            <MemoryRouter initialEntries={['/teacher/student/student-1/history']}>
                <Routes>
                    <Route path="/teacher/student/:studentId/history" element={<TeacherStudentHistoryPage />} />
                    <Route path="/result/:resultId" element={<div>Result Detail Route</div>} />
                </Routes>
            </MemoryRouter>,
        );
        await screen.findByText('Listening Test');
        const rowToggle = screen.getByRole('button', { name: /Listening Test/i });
        expect(rowToggle).toHaveAttribute('aria-expanded', 'false');
        fireEvent.click(rowToggle);
        expect(rowToggle).toHaveAttribute('aria-expanded', 'true');
        fireEvent.click(screen.getByRole('button', { name: 'Open Full Report' }));
        expect(await screen.findByText('Result Detail Route')).toBeInTheDocument();
        expect(trackActionMock).toHaveBeenCalledWith('viewResults', expect.objectContaining({
            resultId: 'result-2',
            source: 'teacher_student_history',
        }));
    });

    it('retries a transient fetch error and recovers in place', async () => {
        getTeacherStudentResultsMock.mockRejectedValueOnce(new Error('temporary'));
        renderPage();
        await screen.findByText('Failed to load student history.');
        getTeacherStudentResultsMock.mockResolvedValueOnce([{
            resultId: 'retry-result', sessionCode: 'retry-session', testId: 'retry-test', studentId: 'student-1', studentName: 'Student One', teacherId: 'teacher-1', totalScore: 10, maxScore: 10, percentage: 100, bandScore: 9, questionResults: [], correct: 10, incorrect: 0, partialCredit: 0, totalQuestions: 10, submittedAt: 1_700_000_000_000, timeElapsed: 1_000, testDuration: 3_600, createdAt: 1_700_000_000_000, testTitle: 'Recovered Result', testType: 'test', testSkill: 'reading', visibility: { contextType: 'class_session', sourceType: 'session', sourceId: 'retry-session', sourceNameSnapshot: 'Recovered Result', visibilityOwnerTeacherId: 'teacher-1', ownerResolutionSource: 'session.createdByUserId', ownershipResolved: true, unresolvedReason: null, homeworkId: null, sessionCode: 'retry-session', courseId: null, classId: null, assignmentId: null },
        }]);
        classifyTeacherResultVisibilityMock.mockReturnValue({ soloPractice: { isSoloPractice: false }, shouldDisplayInTeacherHistory: true, excludeFromAnalytics: false });
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        expect(await screen.findByText('Recovered Result')).toBeInTheDocument();
    });

    it('renders exactly one page heading owned by the shell', async () => {
        renderPage();
        await screen.findByText("Student One's History");
        expect(screen.queryAllByRole('heading', { level: 1 })).toHaveLength(0);
        expect(screen.getByRole('heading', { level: 2, name: "Student One's History" })).toBeInTheDocument();
    });

    it('contains a chart failure on Progression & Skills while keeping tabs and history rows intact', async () => {
        chartShouldThrow.value = true;
        renderPage();

        await screen.findByText('Listening Test');
        fireEvent.click(screen.getByRole('tab', { name: /Progression & Skills/i }));

        await screen.findByText('Progression chart unavailable');
        fireEvent.click(screen.getByRole('tab', { name: /Overview & History/i }));
        expect(screen.getByText('Listening Test')).toBeInTheDocument();
    });

    it('keeps the teacher shell when auth is missing and shows the error state', async () => {
        currentUser = null;

        renderPage();

        await screen.findByText('Teacher authentication required.');

        expect(screen.getByText('Teacher Header: Student History')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Back to Students' })).toBeInTheDocument();
        expect(getTeacherStudentResultsMock).not.toHaveBeenCalled();
        expect(screen.queryByText('Listening Test')).not.toBeInTheDocument();
    });

    it('renders solo-practice rows with canonical label and no generic legacy ownership badges', async () => {
        getTeacherStudentResultsMock.mockResolvedValue([
            {
                resultId: 'solo-visible',
                sessionCode: 'solo-session',
                testId: 'test-solo',
                studentId: 'student-1',
                studentName: 'Student One',
                teacherId: null,
                totalScore: 12,
                maxScore: 20,
                percentage: 60,
                bandScore: 6,
                questionResults: [],
                correct: 12,
                incorrect: 8,
                partialCredit: 0,
                totalQuestions: 20,
                submittedAt: 1_700_000_200_000,
                timeElapsed: 600_000,
                testDuration: 3_600,
                createdAt: 1_700_000_200_000,
                testTitle: 'Solo Source Snapshot',
                testType: 'solo_practice',
                testSkill: 'reading',
                visibility: {
                    contextType: 'solo_practice',
                    sourceType: 'solo_practice',
                    sourceId: 'material-1',
                    sourceNameSnapshot: 'Solo Source Snapshot',
                    visibilityOwnerTeacherId: null,
                    ownerResolutionSource: 'solo_practice',
                    ownershipResolved: true,
                    unresolvedReason: null,
                    homeworkId: null,
                    sessionCode: 'solo-session',
                    courseId: null,
                    classId: null,
                    assignmentId: null,
                },
            },
        ]);

        classifyTeacherResultVisibilityMock.mockReturnValue({
            soloPractice: { isSoloPractice: false },
            shouldDisplayInTeacherHistory: true,
            excludeFromAnalytics: true,
        });

        renderPage();

        await screen.findByText("Student One's History");
        expect(screen.getByText('Solo Source Snapshot')).toBeInTheDocument();
        expect(screen.getByTestId('history-badge-solo-practice-solo-visible')).toHaveTextContent('Solo Practice');
        expect(screen.getByTestId('teacher-history-total-tests')).toHaveTextContent('0');
        expect(screen.queryByText(/teacher-owned/i)).not.toBeInTheDocument();
        expect(screen.queryByText(/legacy\/unverified/i)).not.toBeInTheDocument();
    });

    it('excludes unresolved rows from teacher history while keeping resolved rows and deleted-source snapshot titles', async () => {
        getTeacherStudentResultsMock.mockResolvedValue([
            {
                resultId: 'resolved-deleted-source',
                sessionCode: 'session-resolved',
                testId: 'test-resolved',
                studentId: 'student-1',
                studentName: 'Student One',
                teacherId: 'teacher-1',
                totalScore: 17,
                maxScore: 20,
                percentage: 85,
                bandScore: 7.5,
                questionResults: [],
                correct: 17,
                incorrect: 3,
                partialCredit: 0,
                totalQuestions: 20,
                submittedAt: 1_700_000_300_000,
                timeElapsed: 610_000,
                testDuration: 3_600,
                createdAt: 1_700_000_300_000,
                testTitle: 'Homework Name At Submission',
                testType: 'homework',
                testSkill: 'listening',
            },
            {
                resultId: 'unresolved-hidden',
                sessionCode: 'session-unresolved',
                testId: 'test-unresolved',
                studentId: 'student-1',
                studentName: 'Student One',
                teacherId: null,
                totalScore: 10,
                maxScore: 20,
                percentage: 50,
                bandScore: 5,
                questionResults: [],
                correct: 10,
                incorrect: 10,
                partialCredit: 0,
                totalQuestions: 20,
                submittedAt: 1_700_000_400_000,
                timeElapsed: 700_000,
                testDuration: 3_600,
                createdAt: 1_700_000_400_000,
                testTitle: 'Unresolved Row',
                testType: 'test',
                testSkill: 'reading',
            },
        ]);

        classifyTeacherResultVisibilityMock.mockImplementation(({ result }: any) => ({
            soloPractice: { isSoloPractice: false },
            shouldDisplayInTeacherHistory: result.resultId === 'resolved-deleted-source',
        }));

        renderPage();

        await screen.findByText("Student One's History");
        expect(screen.getByText('Homework Name At Submission')).toBeInTheDocument();
        expect(screen.queryByText('Unresolved Row')).not.toBeInTheDocument();
    });

    it('shows an in-shell access-denied state when the teacher has no assignment', async () => {
        ownershipCheckState = {
            allowed: false,
            loading: false,
            denialReason: 'ownership',
        };

        renderPage();

        await screen.findByText('Access denied');
        expect(screen.getByText('Teacher Header: Student History')).toBeInTheDocument();
        expect(getTeacherStudentResultsMock).not.toHaveBeenCalled();
    });

    it('returns direct URL entry to the students route', async () => {
        render(
            <MemoryRouter initialEntries={['/teacher/student/student-1/history']}>
                <Routes>
                    <Route path="/teacher/student/:studentId/history" element={<TeacherStudentHistoryPage />} />
                    <Route path="/teacher/students" element={<div>Students Route</div>} />
                </Routes>
            </MemoryRouter>,
        );

        await screen.findByText("Student One's History");
        fireEvent.click(screen.getByRole('button', { name: 'Back to Students' }));
        expect(await screen.findByText('Students Route')).toBeInTheDocument();
    });

    it('resets access history and rows when switching students', async () => {
        const view = renderPage();
        await screen.findByText('Listening Test');

        ownershipCheckState = { allowed: false, loading: false, denialReason: 'ownership' };
        view.rerender(
            <MemoryRouter key="student-2" initialEntries={['/teacher/student/student-2/history']}>
                <Routes>
                    <Route path="/teacher/student/:studentId/history" element={<TeacherStudentHistoryPage />} />
                </Routes>
            </MemoryRouter>,
        );

        expect(await screen.findByText('Access denied')).toBeInTheDocument();
        expect(screen.queryByText('Listening Test')).not.toBeInTheDocument();
        expect(screen.queryByText('Student One\'s History')).not.toBeInTheDocument();
    });

    it('clears visible history and shows an in-shell access-revoked state after mid-view revocation', async () => {
        const view = renderPage();

        await screen.findByText("Student One's History");
        expect(screen.getByText('Listening Test')).toBeInTheDocument();

        ownershipCheckState = {
            allowed: false,
            loading: false,
            denialReason: 'ownership',
        };

        view.rerender(
            <MemoryRouter initialEntries={['/teacher/student/student-1/history']}>
                <Routes>
                    <Route path="/teacher/student/:studentId/history" element={<TeacherStudentHistoryPage />} />
                </Routes>
            </MemoryRouter>,
        );

        await screen.findByText('Access revoked');
        expect(screen.queryByText('Listening Test')).not.toBeInTheDocument();
        expect(screen.getByText('Teacher Header: Student History')).toBeInTheDocument();
    });

    it('uses TeacherOriginState to render Back to Students and return with exact origin context', async () => {
        const originCarrier = {
            teacherOrigin: {
                originRoute: 'TEACHER_STUDENTS' as const,
                originLabel: 'Students',
                tab: 'students',
                search: 'Alice',
                filters: { classFilter: 'class-1', statusFilter: 'active' },
                grouping: 'all',
                layout: 'list',
                scrollTop: 120,
            },
        };

        render(
            <MemoryRouter
                initialEntries={[
                    {
                        pathname: '/teacher/student/student-1/history',
                        state: originCarrier,
                    },
                ]}
            >
                <Routes>
                    <Route path="/teacher/student/:studentId/history" element={<TeacherStudentHistoryPage />} />
                    <Route path="/teacher/students" element={<div>Students Route Restored</div>} />
                </Routes>
            </MemoryRouter>,
        );

        await screen.findByText("Student One's History");
        fireEvent.click(screen.getByRole('button', { name: 'Back to Students' }));
        expect(await screen.findByText('Students Route Restored')).toBeInTheDocument();
    });

    it('renders inline same-skill delta pills, teacher review badges, and supports Needs grading quick filtering', async () => {
        getTeacherStudentResultsMock.mockResolvedValue([
            {
                resultId: 'reading-1',
                sessionCode: 's1',
                testId: 't1',
                studentId: 'student-1',
                studentName: 'Student One',
                teacherId: 'teacher-1',
                totalScore: 14,
                maxScore: 20,
                percentage: 70,
                bandScore: 6.5,
                questionResults: [],
                correct: 14,
                incorrect: 6,
                partialCredit: 0,
                totalQuestions: 20,
                submittedAt: 1_700_000_000_000,
                timeElapsed: 900,
                testDuration: 30,
                createdAt: 1_700_000_000_000,
                testTitle: 'Reading Baseline',
                testType: 'homework',
                testSkill: 'reading',
                markingStatus: 'reviewed',
                overallFeedback: 'Good foundation.',
                visibility: {
                    contextType: 'homework',
                    sourceType: 'homework',
                    sourceId: 'hw-1',
                    sourceNameSnapshot: 'Reading Baseline',
                    visibilityOwnerTeacherId: 'teacher-1',
                    ownerResolutionSource: 'homework.createdBy',
                    ownershipResolved: true,
                    unresolvedReason: null,
                    homeworkId: 'hw-1',
                    sessionCode: 's1',
                    courseId: null,
                    classId: null,
                    assignmentId: null,
                },
            },
            {
                resultId: 'reading-2',
                sessionCode: 's2',
                testId: 't2',
                studentId: 'student-1',
                studentName: 'Student One',
                teacherId: 'teacher-1',
                totalScore: 16,
                maxScore: 20,
                percentage: 80,
                bandScore: 7.5,
                questionResults: [],
                correct: 16,
                incorrect: 4,
                partialCredit: 0,
                totalQuestions: 20,
                submittedAt: 1_700_100_000_000,
                timeElapsed: 965,
                testDuration: 30,
                createdAt: 1_700_100_000_000,
                testTitle: 'Reading Follow-up',
                testType: 'homework',
                testSkill: 'reading',
                markingStatus: 'auto-marked',
                visibility: {
                    contextType: 'homework',
                    sourceType: 'homework',
                    sourceId: 'hw-2',
                    sourceNameSnapshot: 'Reading Follow-up',
                    visibilityOwnerTeacherId: 'teacher-1',
                    ownerResolutionSource: 'homework.createdBy',
                    ownershipResolved: true,
                    unresolvedReason: null,
                    homeworkId: 'hw-2',
                    sessionCode: 's2',
                    courseId: null,
                    classId: null,
                    assignmentId: null,
                },
            },
            {
                resultId: 'writing-pending',
                sessionCode: 's3',
                testId: 't3',
                studentId: 'student-1',
                studentName: 'Student One',
                teacherId: 'teacher-1',
                totalScore: 0,
                maxScore: 0,
                percentage: 0,
                bandScore: 0,
                questionResults: [],
                correct: 12,
                incorrect: 8,
                partialCredit: 0,
                totalQuestions: 20,
                submittedAt: 1_700_200_000_000,
                timeElapsed: 1200,
                testDuration: 40,
                createdAt: 1_700_200_000_000,
                testTitle: 'Writing Task 2',
                testType: 'homework',
                testSkill: 'writing',
                markingStatus: 'pending-review',
                visibility: {
                    contextType: 'homework',
                    sourceType: 'homework',
                    sourceId: 'hw-3',
                    sourceNameSnapshot: 'Writing Task 2',
                    visibilityOwnerTeacherId: 'teacher-1',
                    ownerResolutionSource: 'homework.createdBy',
                    ownershipResolved: true,
                    unresolvedReason: null,
                    homeworkId: 'hw-3',
                    sessionCode: 's3',
                    courseId: null,
                    classId: null,
                    assignmentId: null,
                },
            },
        ]);
        classifyTeacherResultVisibilityMock.mockReturnValue({
            soloPractice: { isSoloPractice: false },
            shouldDisplayInTeacherHistory: true,
            excludeFromAnalytics: false,
        });

        renderPage();

        await screen.findByText('Reading Follow-up');

        expect(screen.queryByTestId('history-delta-reading-1')).not.toBeInTheDocument();
        expect(screen.getByTestId('history-delta-reading-2')).toHaveTextContent('+10%');
        expect(screen.getByTestId('history-badge-review-reading-1')).toHaveTextContent('Reviewed');
        expect(screen.queryByTestId('history-badge-review-reading-2')).not.toBeInTheDocument();
        expect(screen.getByTestId('history-badge-review-writing-pending')).toHaveTextContent('Needs grading');

        // Expand row and verify seconds formatting (965s = 16m 5s)
        fireEvent.click(screen.getByRole('button', { name: /Reading Follow-up/i }));
        expect(screen.getByText('Time Spent: 16m 5s')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /Writing Task 2/i }));
        expect(screen.getByText('Status: Pending review')).toBeInTheDocument();
        expect(screen.queryByText('0.0/0')).not.toBeInTheDocument();
        const momentum = screen.getByTestId('teacher-history-momentum').textContent;
        // Click Needs grading quick-filter pill
        const triagePill = screen.getByTestId('teacher-history-needs-grading-filter');
        expect(triagePill).toHaveTextContent('Needs grading (1)');
        fireEvent.click(triagePill);

        expect(screen.queryByText('Reading Baseline')).not.toBeInTheDocument();
        expect(screen.queryByText('Reading Follow-up')).not.toBeInTheDocument();
        expect(screen.getByText('Writing Task 2')).toBeInTheDocument();

        expect(screen.getByTestId('teacher-history-momentum').textContent).toBe(momentum);
        expect(screen.getByTestId('teacher-history-total-tests')).toHaveTextContent('3 assigned results');
        // Toggle off restores reviewed row
        fireEvent.click(triagePill);
        expect(screen.getByText('Reading Baseline')).toBeInTheDocument();
    });

    it('supports Progression & Skills tab, Skill Focus drill-down, and Filter history to Skill', async () => {
        getTeacherStudentResultsMock.mockResolvedValue([
            {
                resultId: 'r-1',
                sessionCode: 's1',
                testId: 't1',
                studentId: 'student-1',
                studentName: 'Student One',
                teacherId: 'teacher-1',
                totalScore: 18,
                maxScore: 20,
                percentage: 90,
                bandScore: 8,
                questionResults: [],
                correct: 18,
                incorrect: 2,
                partialCredit: 0,
                totalQuestions: 20,
                submittedAt: 1_700_000_000_000,
                timeElapsed: 900,
                testDuration: 30,
                createdAt: 1_700_000_000_000,
                testTitle: 'Strong Reading',
                testType: 'homework',
                testSkill: 'reading',
                markingStatus: 'reviewed',
                visibility: {
                    contextType: 'homework',
                    sourceType: 'homework',
                    sourceId: 'hw-1',
                    sourceNameSnapshot: 'Strong Reading',
                    visibilityOwnerTeacherId: 'teacher-1',
                    ownerResolutionSource: 'homework.createdBy',
                    ownershipResolved: true,
                    unresolvedReason: null,
                    homeworkId: 'hw-1',
                    sessionCode: 's1',
                    courseId: null,
                    classId: null,
                    assignmentId: null,
                },
            },
            {
                resultId: 'l-1',
                sessionCode: 's2',
                testId: 't2',
                studentId: 'student-1',
                studentName: 'Student One',
                teacherId: 'teacher-1',
                totalScore: 11,
                maxScore: 20,
                percentage: 55,
                bandScore: 5.5,
                questionResults: [],
                correct: 11,
                incorrect: 9,
                partialCredit: 0,
                totalQuestions: 20,
                submittedAt: 1_700_100_000_000,
                timeElapsed: 1200,
                testDuration: 30,
                createdAt: 1_700_100_000_000,
                testTitle: 'Focus Listening',
                testType: 'homework',
                testSkill: 'listening',
                markingStatus: 'auto-marked',
                visibility: {
                    contextType: 'homework',
                    sourceType: 'homework',
                    sourceId: 'hw-2',
                    sourceNameSnapshot: 'Focus Listening',
                    visibilityOwnerTeacherId: 'teacher-1',
                    ownerResolutionSource: 'homework.createdBy',
                    ownershipResolved: true,
                    unresolvedReason: null,
                    homeworkId: 'hw-2',
                    sessionCode: 's2',
                    courseId: null,
                    classId: null,
                    assignmentId: null,
                },
            },
        ]);
        classifyTeacherResultVisibilityMock.mockReturnValue({
            soloPractice: { isSoloPractice: false },
            shouldDisplayInTeacherHistory: true,
            excludeFromAnalytics: false,
        });

        renderPage();
        await screen.findByText('Strong Reading');

        // Default landing is Overview & History (no progression chart rendered on screen 1)
        expect(screen.queryByTestId('student-progression-chart')).not.toBeInTheDocument();

        // Click Skill Focus snapshot card -> opens Progression & Skills scoped to weakest skill (listening)
        const skillFocusBtn = screen.getByTestId('teacher-history-skill-focus');
        expect(skillFocusBtn).toHaveTextContent('Listening · 55%');
        fireEvent.click(skillFocusBtn);

        await screen.findByTestId('student-progression-chart');
        expect(screen.getByTestId('student-progression-chart')).toHaveTextContent('1 pts');
        expect(screen.getByTestId('skill-trajectory-listening')).toBeInTheDocument();

        // Click "Filter submissions to Listening" -> switches back to Overview & History filtered to listening
        fireEvent.click(screen.getByRole('button', { name: /Filter submissions to Listening/i }));
        await screen.findByText('Focus Listening');
        expect(screen.queryByText('Strong Reading')).not.toBeInTheDocument();
    });

    it('passes TeacherOriginState chain to Result Detail and restores tab and filters from restoredHistoryContext', async () => {
        let capturedResultState: unknown = null;
        const ResultDetailProbe = () => {
            const loc = useLocation();
            capturedResultState = loc.state;
            return <div>Result Detail Probe</div>;
        };

        const parentOrigin = {
            originRoute: 'TEACHER_STUDENTS' as const,
            originLabel: 'Students',
            tab: 'students',
            search: 'One',
        };

        render(
            <MemoryRouter
                initialEntries={[
                    {
                        pathname: '/teacher/student/student-1/history',
                        state: {
                            teacherOrigin: parentOrigin,
                            restoredHistoryContext: {
                                tab: 'overview',
                                filters: { skill: 'listening', program: 'ielts', workSource: 'assigned' },
                            },
                        },
                    },
                ]}
            >
                <Routes>
                    <Route path="/teacher/student/:studentId/history" element={<TeacherStudentHistoryPage />} />
                    <Route path="/result/:resultId" element={<ResultDetailProbe />} />
                </Routes>
            </MemoryRouter>,
        );

        await screen.findByText('Listening Test');

        fireEvent.click(screen.getByRole('button', { name: /^View$/i }));
        await screen.findByText('Result Detail Probe');

        expect(capturedResultState).toEqual({
            teacherOrigin: expect.objectContaining({
                originRoute: 'TEACHER_STUDENT_HISTORY',
                originLabel: "Student One's History",
                originParams: { studentId: 'student-1' },
                tab: 'overview',
                filters: { skill: 'listening', program: 'ielts', workSource: 'assigned' },
                parentOrigin: expect.objectContaining({
                    originRoute: 'TEACHER_STUDENTS',
                    originLabel: 'Students',
                }),
            }),
        });
    });
});
