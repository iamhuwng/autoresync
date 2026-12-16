import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TeacherWorkspaceHeader } from './TeacherWorkspaceHeader';

const mockNavigateTo = vi.fn();

vi.mock('../../hooks/useNavigation', () => ({
    useNavigation: () => ({
        navigateTo: mockNavigateTo,
    }),
}));

vi.mock('../notifications/NotificationBell', () => ({
    NotificationBell: () => <button type="button" aria-label="Notifications">Bell</button>,
}));

vi.mock('./TeacherGlobalSearch', () => ({
    TeacherGlobalSearch: () => <div data-testid="teacher-global-search">Search</div>,
}));

vi.mock('../modern/ToastNotification', () => ({
    toast: {
        info: vi.fn(),
        success: vi.fn(),
        warning: vi.fn(),
        error: vi.fn(),
    },
}));

describe('TeacherWorkspaceHeader', () => {
    beforeEach(() => {
        mockNavigateTo.mockReset();
    });

    it('keeps floating chrome single-row with only persistent controls and moves breadcrumbs into the heading flow without Home root', () => {
        const title = '[G9] ĐỀ KIỂM TRA GIỮA HỌC KÌ - TEST 3 (No Listening)';
        const { container } = render(
            <TeacherWorkspaceHeader
                pageTitle={title}
                workspaceRoute="TEACHER_HOMEWORK_DETAIL"
                userId="teacher-1"
                userDisplayName="Nguyen Minh"
                userEmail="teacher@test.com"
                onLogout={vi.fn()}
                breadcrumbs={[
                    { label: 'Homework', route: 'TEACHER_HOMEWORK' },
                    { label: title },
                ]}
            />,
        );

        const floating = container.querySelector('.teacher-workspace-floating');
        const heading = container.querySelector('.teacher-workspace-heading');
        const breadcrumbNav = screen.getByRole('navigation', { name: 'Breadcrumb' });

        expect(floating).toBeInTheDocument();
        expect(floating?.querySelector('nav[aria-label="Breadcrumb"]')).toBeNull();
        expect(floating?.querySelector('[aria-label="Open teacher navigation"]')).toBeInTheDocument();
        expect(floating?.querySelector('[aria-label="Notifications"]')).toBeInTheDocument();
        expect(floating?.querySelector('[aria-label="Open teacher account"]')).toBeInTheDocument();

        expect(heading).toContainElement(breadcrumbNav);
        expect(breadcrumbNav.querySelector('ol.teacher-workspace-breadcrumb-list')).toBeInTheDocument();

        // Redundant final breadcrumb matching pageTitle is omitted; section root stays clickable without Home.
        const crumbs = within(breadcrumbNav);
        expect(crumbs.queryByRole('button', { name: 'Home' })).not.toBeInTheDocument();
        expect(crumbs.getByRole('button', { name: 'Homework' })).toBeInTheDocument();
        expect(breadcrumbNav).not.toHaveTextContent(title);
        expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    });

    it('treats every top-level menu page as its own root with no Home breadcrumb', () => {
        const menuRoots = [
            ['TEACHER_HOME', 'Good morning, Minh.'],
            ['LOBBY', 'Materials'],
            ['TEACHER_HOMEWORK', 'Homework'],
            ['TEACHER_GRADING', 'Grading'],
            ['TEACHER_CLASSES', 'Classes'],
            ['TEACHER_COURSES', 'Courses'],
            ['TEACHER_STUDENTS', 'Students'],
        ] as const;

        for (const [route, title] of menuRoots) {
            const { unmount } = render(
                <TeacherWorkspaceHeader
                    pageTitle={title}
                    workspaceRoute={route}
                    userId="teacher-1"
                    userDisplayName="Minh"
                    onLogout={vi.fn()}
                />,
            );

            expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).not.toBeInTheDocument();
            expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
            unmount();
        }
    });

    it('omits breadcrumbs on menu root pages even if a caller passes a legacy Home trail', () => {
        render(
            <TeacherWorkspaceHeader
                pageTitle="Classes"
                workspaceRoute="TEACHER_CLASSES"
                userId="teacher-1"
                userDisplayName="Minh"
                onLogout={vi.fn()}
                breadcrumbs={[
                    { label: 'Home', route: 'TEACHER_HOME' },
                    { label: 'Classes' },
                ]}
            />,
        );

        expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).not.toBeInTheDocument();
    });

    it('strips a leading Home root on child pages when the next segment is already a menu root', () => {
        render(
            <TeacherWorkspaceHeader
                pageTitle="Grade 9A"
                workspaceRoute="TEACHER_CLASS_DETAIL"
                userId="teacher-1"
                userDisplayName="Minh"
                onLogout={vi.fn()}
                breadcrumbs={[
                    { label: 'Home', route: 'TEACHER_HOME' },
                    { label: 'Classes', route: 'TEACHER_CLASSES' },
                    { label: 'Grade 9A' },
                ]}
            />,
        );

        const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
        expect(crumbs.queryByRole('button', { name: 'Home' })).not.toBeInTheDocument();
        expect(crumbs.getByRole('button', { name: 'Classes' })).toBeInTheDocument();
    });

    it('keeps a non-matching final breadcrumb segment and preserves Home when Home is the genuine parent', () => {
        render(
            <TeacherWorkspaceHeader
                pageTitle="Teaching schedule"
                workspaceRoute="TEACHER_SCHEDULE"
                userId="teacher-1"
                userDisplayName="Minh"
                onLogout={vi.fn()}
                breadcrumbs={[
                    { label: 'Home', route: 'TEACHER_HOME' },
                    { label: 'Schedule' },
                ]}
            />,
        );

        const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
        const current = crumbs.getByText('Schedule');
        expect(current).toHaveAttribute('aria-current', 'page');
        expect(crumbs.getByRole('button', { name: 'Home' })).not.toHaveAttribute('aria-current');
    });

    it('navigates when clicking a breadcrumb ancestor and respects beforeNavigate guard', async () => {
        const beforeNavigate = vi.fn().mockResolvedValue(true);
        const onWorkspaceAction = vi.fn();

        render(
            <TeacherWorkspaceHeader
                pageTitle="Test 3"
                workspaceRoute="TEACHER_HOMEWORK_DETAIL"
                userId="teacher-1"
                userDisplayName="Minh"
                onLogout={vi.fn()}
                beforeNavigate={beforeNavigate}
                onWorkspaceAction={onWorkspaceAction}
                breadcrumbs={[
                    { label: 'Homework', route: 'TEACHER_HOMEWORK' },
                    { label: 'Test 3' },
                ]}
            />,
        );

        const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
        fireEvent.click(crumbs.getByRole('button', { name: 'Homework' }));

        await waitFor(() => {
            expect(beforeNavigate).toHaveBeenCalledTimes(1);
            expect(mockNavigateTo).toHaveBeenCalledWith(
                'TEACHER_HOMEWORK',
                undefined,
                expect.objectContaining({ userInitiated: true }),
            );
        });
        expect(onWorkspaceAction).toHaveBeenCalledWith('openWorkspace', { destination: 'TEACHER_HOMEWORK' });
    });

    it('folds intermediate ancestors when 4 or more crumbs remain', () => {
        render(
            <TeacherWorkspaceHeader
                pageTitle="Question 4"
                workspaceRoute="RESULT_DETAIL"
                userId="teacher-1"
                userDisplayName="Minh"
                onLogout={vi.fn()}
                breadcrumbs={[
                    { label: 'Classes', route: 'TEACHER_CLASSES' },
                    { label: 'Grade 9A', route: 'TEACHER_CLASS_DETAIL', params: { classId: 'c1' } },
                    { label: 'An Nguyen', route: 'TEACHER_STUDENT_HISTORY', params: { studentId: 's1' } },
                    { label: 'Attempt 2', route: 'RESULT_DETAIL', params: { resultId: 'r1' } },
                    { label: 'Question 4' },
                ]}
            />,
        );

        const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
        expect(crumbs.getByRole('button', { name: 'Classes' })).toBeInTheDocument();
        expect(crumbs.getByLabelText('Show intermediate breadcrumbs')).toBeInTheDocument();
        expect(crumbs.getByRole('button', { name: 'An Nguyen' })).toBeInTheDocument();
        expect(crumbs.getByRole('button', { name: 'Attempt 2' })).toBeInTheDocument();
    });
});
