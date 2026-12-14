import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '@testing-library/jest-dom';
import TeacherCourseProfilePage from './TeacherCourseProfilePage';
import {
    getCourse,
    getModulesByCourse,
    updateCourse,
    archiveCourse,
    restoreCourse,
    hardDeleteCourse,
} from '../services/courseManager';
import { getRequestsByCourse } from '../services/courseRequestManager';
import { getClasses } from '../services/classManager';
import { getLinkedCourses, getEnrollmentsByCourse } from '../services/enrollmentManager';
import { getCourseAnnouncements } from '../services/courseAnnouncementService';
import { ToastContainer, toast } from '../components/modern/ToastNotification';

const mockNavigateTo = vi.fn();
const mockTrackAction = vi.fn();

vi.mock('../services/firebase', () => ({
    database: {},
    auth: {},
    storage: {},
}));

vi.mock('react-router-dom', async () => {
    const actual = await vi.importActual('react-router-dom');
    return {
        ...actual,
        useParams: () => ({ courseId: 'c1' }),
    };
});

vi.mock('../hooks/useAuth', () => ({
    useAuth: () => ({
        user: { uid: 't1', displayName: 'Teacher One' },
        profile: { role: 'teacher', displayName: 'Teacher One' },
        loading: false,
    }),
}));

vi.mock('../hooks/useNavigation', () => ({
    useNavigation: () => ({ navigateTo: mockNavigateTo }),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({ trackAction: mockTrackAction }),
}));

vi.mock('../core/platform/hooks/useClipboard', () => ({
    useClipboard: () => ({ writeText: vi.fn().mockResolvedValue(true) }),
}));

vi.mock('../services/courseManager', () => ({
    getCourse: vi.fn(),
    getModulesByCourse: vi.fn(),
    updateCourse: vi.fn(),
    archiveCourse: vi.fn(),
    restoreCourse: vi.fn(),
    hardDeleteCourse: vi.fn(),
    getCourseTypes: vi.fn().mockResolvedValue([]),
}));

vi.mock('../services/courseRequestManager', () => ({
    getRequestsByCourse: vi.fn(),
    approveCourseRequest: vi.fn(),
    processCourseRequest: vi.fn(),
}));

vi.mock('../services/classManager', () => ({
    getClasses: vi.fn(),
}));

vi.mock('../services/enrollmentManager', () => ({
    getLinkedCourses: vi.fn(),
    getEnrollmentsByCourse: vi.fn(),
}));

vi.mock('../services/courseAnnouncementService', async () => {
    const actual = await vi.importActual('../services/courseAnnouncementService');
    return {
        ...actual,
        getCourseAnnouncements: vi.fn(),
    };
});

vi.mock('../components/course/ModuleList', () => ({
    ModuleList: ({ onInspectMaterial }: any) => (
        <div data-testid="module-list">
            <button
                type="button"
                onClick={() =>
                    onInspectMaterial?.({
                        id: 'link1',
                        courseId: 'c1',
                        moduleId: 'm1',
                        materialId: 'mat-1',
                        title: 'Reading Test 1',
                        order: 0,
                        isCopy: false,
                    })
                }
            >
                Inspect Reading Test 1
            </button>
        </div>
    ),
}));

vi.mock('./teacher-courses/CourseMaterialInspector', () => ({
    CourseMaterialInspector: ({ target, mode, onClose }: any) =>
        target ? (
            <aside data-testid="split-material-inspector" data-mode={mode}>
                <span>{target.title}</span>
                <button type="button" onClick={onClose}>
                    Close Inspector
                </button>
            </aside>
        ) : null,
}));

vi.mock('../components/PracticeSettingsModal', () => ({
    PracticeSettingsModal: () => <div data-testid="practice-settings-inline">Practice Settings Form</div>,
}));

vi.mock('../components/course/CourseCreateModal', () => ({
    CourseCreateModal: () => null,
}));

vi.mock('../components/teacher-ui', async (importOriginal) => {
    const actual: any = await importOriginal();
    return {
        ...actual,
        RecordDetailLayout: ({
            pageTitle,
            backLabel,
            onBack,
            masthead,
            actions,
            tabs,
            inspectorOpen,
            inspector,
            children,
        }: any) => (
            <div>
                <h1>{pageTitle}</h1>
                {onBack && backLabel && (
                    <button type="button" onClick={onBack}>
                        {backLabel}
                    </button>
                )}
                {masthead}
                {actions}
                {tabs}
                {children}
                {inspectorOpen && inspector}
            </div>
        ),
    };
});

const mockCourse = {
    id: 'c1',
    name: 'Test Course',
    code: 'TEST101',
    type: 'THPT',
    visibility: 'public',
    ownerId: 't1',
    duration: { value: 3, unit: 'months' },
    createdAt: 1700000000000,
    archivedAt: null,
    autoApproveWithCode: false,
    note: 'Internal prep notes',
};

const mockRequest = {
    id: 'req1',
    studentId: 's1',
    studentName: 'Student X',
    courseId: 'c1',
    teacherId: 't1',
    type: 'join',
    status: 'pending',
    requestedAt: Date.now(),
    expiresAt: Date.now() + 100000,
};

describe('TeacherCourseProfilePage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        toast.clear();
        (getCourse as any).mockResolvedValue(mockCourse);
        (getModulesByCourse as any).mockResolvedValue([{ id: 'm1', name: 'Module 1' }]);
        (updateCourse as any).mockResolvedValue({ success: true });
        (archiveCourse as any).mockResolvedValue({ success: true });
        (restoreCourse as any).mockResolvedValue({ success: true });
        (hardDeleteCourse as any).mockResolvedValue({ success: true });
        (getRequestsByCourse as any).mockResolvedValue([mockRequest]);
        (getClasses as any).mockResolvedValue([{ id: 'cls-1', name: 'Class 12A' }]);
        (getLinkedCourses as any).mockResolvedValue([
            {
                id: 'lnk-1',
                classId: 'cls-1',
                courseId: 'c1-copy',
                originalCourseId: 'c1',
                linkedAt: 1700000000000,
                expiresAt: Date.now() + 86_400_000,
                isAutoEnroll: true,
            },
        ]);
        (getEnrollmentsByCourse as any).mockResolvedValue([
            { id: 'e1', studentId: 's2', courseId: 'c1', enrollmentType: 'individual', status: 'active' },
        ]);
        (getCourseAnnouncements as any).mockResolvedValue([]);
    });

    const renderPage = () =>
        render(
            <>
                <ToastContainer />
                <MemoryRouter>
                    <TeacherCourseProfilePage />
                </MemoryRouter>
            </>,
        );

    it('renders course masthead, 4 purposeful tabs, and split Option 2 material inspector', async () => {
        renderPage();

        await waitFor(() => {
            expect(screen.getByRole('heading', { name: 'Test Course' })).toBeInTheDocument();
        });

        expect(screen.getByRole('tab', { name: /Modules/i })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: /Classes & Requests/i })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: /Announcements/i })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: /Settings/i })).toBeInTheDocument();
        expect(screen.queryByText(/coming soon/i)).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Inspect Reading Test 1' }));
        const inspector = await screen.findByTestId('split-material-inspector');
        expect(inspector).toHaveAttribute('data-mode', 'split');
        expect(inspector).toHaveTextContent('Reading Test 1');

        // Switching away from Modules closes the inspector
        fireEvent.click(screen.getByRole('tab', { name: /Announcements/i }));
        expect(screen.queryByTestId('split-material-inspector')).not.toBeInTheDocument();
    });

    it('shows pending requests and real linked classes in Classes & Requests tab', async () => {
        renderPage();
        await screen.findByRole('heading', { name: 'Test Course' });

        fireEvent.click(screen.getByRole('tab', { name: /Classes & Requests/i }));

        await waitFor(() => {
            expect(screen.getByText('Student X')).toBeInTheDocument();
            expect(screen.getByText('Class 12A')).toBeInTheDocument();
            expect(screen.getByText('1 direct enrollment')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('button', { name: /Open Class/i }));
        expect(mockNavigateTo).toHaveBeenCalledWith(
            'TEACHER_CLASS_DETAIL',
            { classId: 'cls-1' },
            expect.objectContaining({ reason: 'open_linked_class_from_course' }),
        );
    });

    it('updates Auto-approve switch with rollback on failure and enables working Archive in Settings', async () => {
        renderPage();
        await screen.findByRole('heading', { name: 'Test Course' });

        fireEvent.click(screen.getByRole('tab', { name: /Settings/i }));
        expect(screen.getByTestId('practice-settings-inline')).toBeInTheDocument();
        expect(screen.getByText('Internal prep notes')).toBeInTheDocument();

        const approval = screen.getByRole('switch', { name: 'Auto-approve with code' });
        expect(approval).not.toBeChecked();
        fireEvent.click(approval);
        await waitFor(() =>
            expect(updateCourse).toHaveBeenCalledWith('c1', { autoApproveWithCode: true }),
        );
        expect(approval).toBeChecked();

        (updateCourse as any).mockResolvedValueOnce({ success: false, error: 'Denied' });
        fireEvent.click(approval);
        await waitFor(() => {
            expect(updateCourse).toHaveBeenCalledTimes(2);
            expect(approval).toBeChecked();
        });

        const archiveButton = screen.getByRole('button', { name: 'Archive Course' });
        expect(archiveButton).not.toBeDisabled();
        fireEvent.click(archiveButton);

        const confirmButtons = await screen.findAllByRole('button', { name: 'Archive Course' });
        fireEvent.click(confirmButtons[confirmButtons.length - 1]);

        await waitFor(() => {
            expect(archiveCourse).toHaveBeenCalledWith('c1');
        });
    });

    it('renders announcement object-map audience badges and formatted markdown body', async () => {
        (getCourseAnnouncements as any).mockResolvedValue([
            {
                id: 'ann-1',
                courseId: 'c1',
                courseName: 'Test Course',
                teacherId: 't1',
                teacherName: 'Teacher One',
                title: 'Schedule Update',
                content: '**Important** class reminder',
                targetClassIds: { 'cls-1': true },
                createdAt: 1700000000000,
                notificationPreview: 'Important class reminder',
            },
        ]);

        renderPage();
        await screen.findByRole('heading', { name: 'Test Course' });
        fireEvent.click(screen.getByRole('tab', { name: /Announcements/i }));

        expect(await screen.findByText('Schedule Update')).toBeInTheDocument();
        expect(screen.getByText('Selected classes')).toBeInTheDocument();
        expect(screen.getByText('Important').tagName).toBe('STRONG');
    });
});
