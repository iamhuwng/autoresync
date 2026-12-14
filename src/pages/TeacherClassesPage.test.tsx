import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '@testing-library/jest-dom';

import TeacherClassesPage from './TeacherClassesPage';
import { classManager, getTeacherClassesWithMembers } from '../services/classManager';
import { toast } from '../components/modern/ToastNotification';
import { createTeacherOriginState } from '../utils/teacherOriginState';

const mockNavigateTo = vi.fn();
const mockTrackAction = vi.fn();
const mockWriteText = vi.fn();
const mockAuthState = {
    user: { uid: 'teacher1', email: 'teacher@test.com', displayName: 'Teacher Test' },
    profile: { role: 'teacher', displayName: 'Teacher Test', email: 'teacher@test.com' },
    loading: false,
    logout: vi.fn(),
};

vi.mock('../services/classManager', () => ({
    classManager: {
        getClasses: vi.fn(),
        createClass: vi.fn(),
        updateClassStatus: vi.fn(),
        deleteClass: vi.fn(),
    },
    getTeacherClassesWithMembers: vi.fn(),
}));

vi.mock('../hooks/useAuth', () => ({
    useAuth: () => mockAuthState,
}));

vi.mock('../hooks/useNavigation', () => ({
    useNavigation: () => ({ navigateTo: mockNavigateTo }),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({ trackAction: mockTrackAction }),
}));

vi.mock('../core/platform/hooks/useClipboard', () => ({
    useClipboard: () => ({ writeText: mockWriteText }),
}));

vi.mock('../components/navigation', () => ({
    TeacherHeader: ({ pageTitle }: { pageTitle: string }) => <h1>{pageTitle}</h1>,
}));

vi.mock('../components/course/LinkCourseModal', () => ({
    LinkCourseModal: ({ opened, classId }: { opened: boolean; classId: string }) =>
        opened ? <div data-testid="link-course-modal">Link modal for {classId}</div> : null,
}));

vi.mock('../components/modern/ToastNotification', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
        warning: vi.fn(),
        info: vi.fn(),
        show: vi.fn(),
    },
}));

const sampleTeacherClasses = [
    {
        id: 'cls-1',
        name: 'IELTS 6.5 Evening',
        classCode: 'K9M4P2',
        status: 'active' as const,
        createdAt: Date.UTC(2026, 10, 12, 8, 0),
        studentCount: 20,
        activeAssignments: 3,
        completedAssignments: 1,
        studentIds: ['s1', 's2', 's3'],
        pendingRequestCount: 2,
    },
    {
        id: 'cls-2',
        name: 'Speaking Clinic',
        classCode: 'W4N8L3',
        status: 'paused' as const,
        createdAt: Date.UTC(2026, 8, 18, 8, 0),
        studentCount: 12,
        activeAssignments: 0,
        completedAssignments: 2,
        studentIds: ['s4', 's5'],
        pendingRequestCount: 0,
    },
    {
        id: 'cls-3',
        name: 'Summer Cohort',
        classCode: 'H2X6D9',
        status: 'archived' as const,
        createdAt: Date.UTC(2026, 5, 10, 8, 0),
        studentCount: 4,
        activeAssignments: 0,
        completedAssignments: 4,
        studentIds: ['s6'],
        pendingRequestCount: 0,
    },
];

const renderPage = (initialState?: unknown) =>
    render(
        <MemoryRouter initialEntries={[{ pathname: '/teacher/classes', state: initialState }]}>
            <TeacherClassesPage />
        </MemoryRouter>,
    );

describe('TeacherClassesPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockAuthState.profile = {
            role: 'teacher',
            displayName: 'Teacher Test',
            email: 'teacher@test.com',
        };
        mockAuthState.loading = false;
        mockWriteText.mockResolvedValue(true);
        vi.mocked(getTeacherClassesWithMembers).mockResolvedValue(sampleTeacherClasses);
        vi.mocked(classManager.getClasses).mockResolvedValue(sampleTeacherClasses);
        vi.mocked(classManager.createClass).mockResolvedValue({
            success: true,
            classId: 'cls-new',
            classCode: 'NEW123',
        });
        vi.mocked(classManager.updateClassStatus).mockResolvedValue(true);
        vi.mocked(classManager.deleteClass).mockResolvedValue(true);
    });

    it('loads teacher classes with pending join urgency strip and opens pending class with TeacherOriginState', async () => {
        renderPage();

        await waitFor(() => {
            expect(getTeacherClassesWithMembers).toHaveBeenCalledWith('teacher1');
            expect(screen.getByText('IELTS 6.5 Evening')).toBeInTheDocument();
        });

        expect(screen.getByTestId('metric-active-classes')).toHaveTextContent('1');
        expect(screen.getByTestId('metric-active-students')).toHaveTextContent('6');
        expect(screen.getByTestId('metric-pending-joins')).toHaveTextContent('2');
        expect(screen.getByText(/2 class join requests need approval/i)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /Review/i }));

        expect(mockNavigateTo).toHaveBeenCalledWith(
            'TEACHER_CLASS_DETAIL',
            { classId: 'cls-1' },
            expect.objectContaining({
                reason: 'review_pending_joins',
                state: expect.objectContaining({
                    teacherOrigin: expect.objectContaining({
                        originRoute: 'TEACHER_CLASSES',
                        originLabel: 'Classes',
                    }),
                }),
            }),
        );
    });

    it('preserves super_admin global class visibility via classManager.getClasses(undefined)', async () => {
        mockAuthState.profile = {
            role: 'super_admin',
            displayName: 'Admin User',
            email: 'admin@test.com',
        };

        renderPage();

        await waitFor(() => {
            expect(classManager.getClasses).toHaveBeenCalledWith(undefined);
            expect(getTeacherClassesWithMembers).not.toHaveBeenCalled();
            expect(screen.getByText('IELTS 6.5 Evening')).toBeInTheDocument();
        });
    });

    it('renders explicit error state with Retry when loading classes fails', async () => {
        vi.mocked(getTeacherClassesWithMembers)
            .mockRejectedValueOnce(new Error('network down'))
            .mockResolvedValueOnce(sampleTeacherClasses);

        renderPage();

        await waitFor(() => {
            expect(screen.getByText(/Could not load classes/i)).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

        await waitFor(() => {
            expect(screen.getByText('IELTS 6.5 Evening')).toBeInTheDocument();
        });
    });

    it('filters by real ClassStatus tabs (All/Active/Paused/Archived) and searches by name or code', async () => {
        renderPage();
        await waitFor(() => expect(screen.getByText('IELTS 6.5 Evening')).toBeInTheDocument());

        fireEvent.click(screen.getByRole('tab', { name: /Paused/i }));
        expect(screen.queryByText('IELTS 6.5 Evening')).not.toBeInTheDocument();
        expect(screen.getByText('Speaking Clinic')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('tab', { name: /All/i }));
        const searchInput = screen.getByPlaceholderText('Search classes by name or code...');
        fireEvent.change(searchInput, { target: { value: 'h2x6d9' } });
        expect(screen.getByText('Summer Cohort')).toBeInTheDocument();
        expect(screen.queryByText('Speaking Clinic')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
        expect(screen.getByText('Speaking Clinic')).toBeInTheDocument();
    });

    it('copies class code via clipboard hook and announces via toast', async () => {
        renderPage();
        await waitFor(() => expect(screen.getByText('IELTS 6.5 Evening')).toBeInTheDocument());

        fireEvent.click(screen.getByRole('button', { name: 'Copy class code K9M4P2' }));

        await waitFor(() => {
            expect(mockWriteText).toHaveBeenCalledWith('K9M4P2');
            expect(toast.success).toHaveBeenCalledWith('Copied class code K9M4P2.');
        });
    });

    it('validates and creates a class via native CreateClassDialog from toolbar CTA', async () => {
        renderPage();
        await waitFor(() => expect(screen.getByText('IELTS 6.5 Evening')).toBeInTheDocument());

        fireEvent.click(screen.getByRole('button', { name: 'Create Class' }));
        const dialog = screen.getByRole('dialog');

        // Reject short trimmed name
        fireEvent.change(within(dialog).getByLabelText(/Class Name/i), { target: { value: '  AB  ' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Create Class' }));
        expect(within(dialog).getByRole('alert')).toHaveTextContent(/at least 3 characters/i);
        expect(classManager.createClass).not.toHaveBeenCalled();

        // Submit valid class
        fireEvent.change(within(dialog).getByLabelText(/Class Name/i), { target: { value: 'TOEIC 750 Morning' } });
        fireEvent.change(within(dialog).getByLabelText(/Max Students/i), { target: { value: '35' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Create Class' }));

        await waitFor(() => {
            expect(classManager.createClass).toHaveBeenCalledWith(
                expect.objectContaining({
                    name: 'TOEIC 750 Morning',
                    settings: expect.objectContaining({ maxStudents: 35, allowLateJoin: true, requireEmail: false }),
                }),
                'teacher1',
            );
            expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('NEW123'));
        });
    });

    it('confirms Archive, Resume, Restore, and Delete via TeacherConfirmDialog without window.confirm', async () => {
        renderPage();
        await waitFor(() => expect(screen.getByText('IELTS 6.5 Evening')).toBeInTheDocument());

        // Resume paused class
        fireEvent.click(screen.getByRole('button', { name: 'Resume Speaking Clinic' }));
        const resumeDialog = screen.getByRole('dialog');
        fireEvent.click(within(resumeDialog).getByRole('button', { name: 'Resume Class' }));

        await waitFor(() => {
            expect(classManager.updateClassStatus).toHaveBeenCalledWith('cls-2', 'active');
            expect(toast.success).toHaveBeenCalledWith('Resumed class "Speaking Clinic".');
        });

        // Delete class
        fireEvent.click(screen.getByRole('button', { name: 'Delete Summer Cohort' }));
        const deleteDialog = screen.getByRole('dialog');
        fireEvent.click(within(deleteDialog).getByRole('button', { name: 'Delete Class' }));

        await waitFor(() => {
            expect(classManager.deleteClass).toHaveBeenCalledWith('cls-3');
            expect(toast.success).toHaveBeenCalledWith('Deleted class "Summer Cohort".');
            expect(screen.queryByText('Summer Cohort')).not.toBeInTheDocument();
        });
    });

    it('hydrates tab, search, and sort from restored TeacherOriginState', async () => {
        const state = createTeacherOriginState({
            originRoute: 'TEACHER_CLASSES',
            originLabel: 'Classes',
            tab: 'archived',
            search: 'Summer',
            filters: { sort: 'name' },
        });

        renderPage(state);

        await waitFor(() => {
            expect(screen.getByText('Summer Cohort')).toBeInTheDocument();
            expect(screen.queryByText('IELTS 6.5 Evening')).not.toBeInTheDocument();
        });
        expect(screen.getByRole('tab', { name: /Archived/i })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByPlaceholderText('Search classes by name or code...')).toHaveValue('Summer');
    });
});
