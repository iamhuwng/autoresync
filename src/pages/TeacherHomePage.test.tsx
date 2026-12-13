import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TeacherHomePage from './TeacherHomePage';

const mocks = vi.hoisted(() => ({
    auth: { user: { uid: 'teacher-a', displayName: 'Teacher A' }, profile: { role: 'teacher', displayName: 'Teacher A' }, logout: vi.fn() },
    navigate: vi.fn(), track: vi.fn(), classes: vi.fn(), writing: vi.fn(), homework: vi.fn(),
    drafts: { drafts: [] as any[], loading: false, error: null as string | null, refreshDrafts: vi.fn() },
    draftsReader: vi.fn(),
}));
vi.mock('../hooks/useAuth', () => ({ useAuth: () => mocks.auth }));
vi.mock('../hooks/useNavigation', () => ({ useNavigation: () => ({ navigateTo: mocks.navigate }) }));
vi.mock('../hooks/useFeatureTracking', () => ({ useFeatureTracking: () => ({ trackAction: mocks.track }) }));
vi.mock('../hooks/thcs/useTeacherDrafts', () => ({ useTeacherDrafts: mocks.draftsReader }));
vi.mock('../services/classManager', () => ({ getTeacherClassesWithMembers: mocks.classes }));
vi.mock('../services/writingSubmissionService', () => ({ getPendingSubmissions: mocks.writing }));
vi.mock('../services/homeworkManager', () => ({ getHomeworkByTeacher: mocks.homework }));
vi.mock('../components/navigation/TeacherHeader', () => ({ TeacherHeader: ({ pageTitle }: any) => <header><h1>{pageTitle}</h1></header> }));
vi.mock('../components/modern/ToastNotification', () => ({ toast: { error: vi.fn() } }));

describe('Teacher Home data and destinations', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.auth.user = { uid: 'teacher-a', displayName: 'Teacher A' };
        mocks.auth.profile = { role: 'teacher', displayName: 'Teacher A' };
        mocks.classes.mockResolvedValue([]);
        mocks.writing.mockResolvedValue({ success: true, data: [] });
        mocks.homework.mockResolvedValue([]);
        mocks.drafts.drafts = [];
        mocks.drafts.loading = false;
        mocks.drafts.error = null;
        mocks.draftsReader.mockReturnValue(mocks.drafts);
    });

    it('uses scoped classes, excludes inactive rows and opens matching class and draft owners', async () => {
        mocks.classes.mockResolvedValue([
            { id: 'class-1', name: 'Evening class', status: 'active', studentIds: ['s1'], classCode: 'EVEN' },
            { id: 'class-2', name: 'Archived class', status: 'archived', studentIds: [], classCode: 'OLD' },
        ]);
        mocks.drafts.drafts = [
            { id: 'same-id', draftKind: 'writing', metadata: { title: 'Writing draft' } },
            { id: 'same-id', draftKind: 'thcs', metadata: { title: 'THCS draft' } },
        ];
        render(<TeacherHomePage />);
        await screen.findByText('Evening class');
        expect(mocks.classes).toHaveBeenCalledWith('teacher-a');
        expect(screen.queryByText('Archived class')).not.toBeInTheDocument();
        expect(screen.getByText('1 student · EVEN')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Open Evening class' }));
        expect(mocks.navigate).toHaveBeenLastCalledWith('TEACHER_CLASS_DETAIL', { classId: 'class-1' }, expect.anything());
        fireEvent.click(screen.getByRole('button', { name: 'Resume Writing draft' }));
        expect(mocks.navigate).toHaveBeenLastCalledWith('TEACHER_WRITING_EDIT', { draftId: 'same-id' }, expect.anything());
        fireEvent.click(screen.getByRole('button', { name: 'Resume THCS draft' }));
        expect(mocks.navigate).toHaveBeenLastCalledWith('TEACHER_THCS_EDIT', { draftId: 'same-id' }, expect.anything());
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /add event/i })).not.toBeInTheDocument();
    });

    it('shows the two most recent supported drafts in a mixed list', async () => {
        mocks.drafts.drafts = [
            { id: 'reading', draftKind: 'reading-v2-composition', title: 'Reading master' },
            { id: 'listening-v2', draftKind: 'listening-v2', title: 'Listening V2 draft' },
            { id: 'writing', draftKind: 'writing', title: 'Recent writing' },
            { id: 'listening', draftKind: 'listening', title: 'Listening draft' },
            { id: 'thcs', draftKind: 'thcs', title: 'Recent THCS' },
            { id: 'older', draftKind: 'writing', title: 'Older writing' },
        ];
        render(<TeacherHomePage />);
        await screen.findByText('No active classes yet.');

        expect(mocks.draftsReader).toHaveBeenCalledWith({ userId: 'teacher-a', enabled: true, scope: 'thcs-writing' });
        const resumeButtons = screen.getAllByRole('button', { name: /^Resume / });
        expect(resumeButtons).toHaveLength(2);
        expect(resumeButtons[0]).toHaveAccessibleName('Resume Recent writing');
        expect(resumeButtons[1]).toHaveAccessibleName('Resume Recent THCS');
        fireEvent.click(resumeButtons[0]);
        expect(mocks.navigate).toHaveBeenLastCalledWith('TEACHER_WRITING_EDIT', { draftId: 'writing' }, expect.anything());
        fireEvent.click(resumeButtons[1]);
        expect(mocks.navigate).toHaveBeenLastCalledWith('TEACHER_THCS_EDIT', { draftId: 'thcs' }, expect.anything());
    });

    it('distinguishes failed reads from empty data and retries through the same owner', async () => {
        mocks.classes.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([]);
        render(<TeacherHomePage />);
        await screen.findByText('Your classes could not be loaded.');
        expect(screen.queryByText(/No active classes yet/)).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
        await screen.findByText(/No active classes yet/);
        expect(mocks.classes).toHaveBeenCalledTimes(2);
        expect(mocks.track).toHaveBeenCalledWith('retryClasses');
    });

    it('does not display an old account response after the teacher changes', async () => {
        let resolveOld!: (rows: any[]) => void;
        mocks.classes.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
        const view = render(<TeacherHomePage />);
        mocks.auth.user = { uid: 'teacher-b', displayName: 'Teacher B' };
        mocks.auth.profile = { role: 'teacher', displayName: 'Teacher B' };
        view.rerender(<TeacherHomePage />);
        await waitFor(() => expect(mocks.classes).toHaveBeenCalledWith('teacher-b'));
        await act(async () => resolveOld([{ id: 'old', name: 'Private old class', status: 'active', studentIds: [] }]));
        expect(screen.queryByText('Private old class')).not.toBeInTheDocument();
        expect(screen.getByText(/No active classes yet/)).toBeInTheDocument();
    });

    it('switches compact Home views without reloading or dropping the existing data', async () => {
        mocks.classes.mockResolvedValue([{ id: 'class-1', name: 'Evening class', status: 'active', studentIds: [], classCode: 'EVEN' }]);
        render(<TeacherHomePage />);
        await screen.findByText('Evening class');
        fireEvent.click(screen.getByRole('button', { name: 'Your work', hidden: true }));
        expect(document.querySelector('.teacher-home-layout')).toHaveAttribute('data-home-view', 'work');
        expect(mocks.track).toHaveBeenCalledWith('switchHomeView', { view: 'work' });
        fireEvent.click(screen.getByRole('button', { name: 'Overview', hidden: true }));
        expect(document.querySelector('.teacher-home-layout')).toHaveAttribute('data-home-view', 'overview');
        expect(screen.getByText('Evening class')).toBeInTheDocument();
        expect(mocks.classes).toHaveBeenCalledTimes(1);
    });

    it('shows actual work with context and routes into the matching existing workflows', async () => {
        mocks.writing.mockResolvedValue({ success: true, data: [{ id: 'w', markingStatus: 'pending-review', submittedAt: 10, testMeta: { testTitle: 'Urban transport' }, context: { classId: 'c' }, studentName: 'Minh' }] });
        mocks.homework.mockResolvedValue([{ id: 'h', createdBy: 'teacher-a', title: 'Listening 3', status: 'active', scheduling: { dueDate: 10 }, stats: { totalAssigned: 1, submitted: 0 } }]);
        mocks.classes.mockResolvedValue([{ id: 'c', name: 'Evening class', status: 'active', studentIds: [], pendingRequestCount: 2 }]);
        render(<TeacherHomePage />);
        fireEvent.click(await screen.findByRole('button', { name: /1 Writing submission.*Grade/ }));
        expect(mocks.navigate).toHaveBeenLastCalledWith('TEACHER_GRADING', undefined, expect.anything());
        expect(screen.getByText('Urban transport · Evening class · Minh')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /1 assignment to inspect.*Inspect/ }));
        expect(mocks.navigate).toHaveBeenLastCalledWith('TEACHER_HOMEWORK_DETAIL', { homeworkId: 'h' }, expect.anything());
        fireEvent.click(screen.getByRole('button', { name: /2 class join requests.*Review/ }));
        expect(mocks.navigate).toHaveBeenLastCalledWith('TEACHER_CLASS_DETAIL', { classId: 'c' }, expect.anything());
        expect(mocks.writing).toHaveBeenCalledWith('teacher-a');
        expect(mocks.homework).toHaveBeenCalledWith('teacher-a');
    });

    it('retains successful attention categories when another fails, and retries without a false empty state', async () => {
        mocks.writing.mockResolvedValue({ success: false, error: 'offline' });
        mocks.homework.mockResolvedValue([{ id: 'h', createdBy: 'teacher-a', title: 'Listening 3', status: 'active', scheduling: { dueDate: 10 }, stats: { totalAssigned: 1, submitted: 0 } }]);
        render(<TeacherHomePage />);
        await screen.findByText('Writing unavailable.');
        expect(screen.getByText('1 assignment to inspect')).toBeInTheDocument();
        expect(screen.queryByText(/No attention items/)).not.toBeInTheDocument();
        mocks.writing.mockResolvedValue({ success: true, data: [] });
        fireEvent.click(screen.getByRole('button', { name: 'Retry attention' }));
        await waitFor(() => expect(screen.queryByText('Writing unavailable.')).not.toBeInTheDocument());
        expect(screen.getByText('1 assignment to inspect')).toBeInTheDocument();
    });

    it('ignores stale attention responses after an account switch', async () => {
        let resolveOld!: (value: unknown) => void;
        mocks.writing.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
        const view = render(<TeacherHomePage />);
        mocks.auth.user = { uid: 'teacher-b', displayName: 'Teacher B' };
        view.rerender(<TeacherHomePage />);
        await screen.findByText(/No attention items/);
        await act(async () => resolveOld({ success: true, data: [{ id: 'old', markingStatus: 'pending-review', testMeta: { testTitle: 'Private work' }, context: {} }] }));
        expect(screen.queryByText('Private work')).not.toBeInTheDocument();
    });
});
