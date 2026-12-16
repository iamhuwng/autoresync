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

    it('keeps floating chrome single-row with only persistent controls and moves breadcrumbs into the heading flow', () => {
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
                    { label: 'Home', route: 'TEACHER_HOME' },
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

        // Redundant final breadcrumb matching pageTitle is omitted; ancestors stay clickable.
        const crumbs = within(breadcrumbNav);
        expect(crumbs.getByRole('button', { name: 'Home' })).toBeInTheDocument();
        expect(crumbs.getByRole('button', { name: 'Homework' })).toBeInTheDocument();
        expect(breadcrumbNav).not.toHaveTextContent(title);
        expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    });

    it('omits breadcrumb nav on TEACHER_HOME when no explicit breadcrumbs are passed', () => {
        render(
            <TeacherWorkspaceHeader
                pageTitle="Good morning, Minh."
                workspaceRoute="TEACHER_HOME"
                dateLabel="Wednesday, 16 December 2026"
                userId="teacher-1"
                userDisplayName="Minh"
                onLogout={vi.fn()}
            />,
        );

        expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).not.toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 1, name: 'Good morning, Minh.' })).toBeInTheDocument();
    });

    it('keeps a non-matching final breadcrumb segment and marks it aria-current="page"', () => {
        render(
            <TeacherWorkspaceHeader
                pageTitle="Grading Queue"
                workspaceRoute="TEACHER_GRADING"
                userId="teacher-1"
                userDisplayName="Minh"
                onLogout={vi.fn()}
                breadcrumbs={[
                    { label: 'Home', route: 'TEACHER_HOME' },
                    { label: 'Grading' },
                ]}
            />,
        );

        const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
        const current = crumbs.getByText('Grading');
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
                    { label: 'Home', route: 'TEACHER_HOME' },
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
                pageTitle="Attempt 2"
                workspaceRoute="RESULT_DETAIL"
                userId="teacher-1"
                userDisplayName="Minh"
                onLogout={vi.fn()}
                breadcrumbs={[
                    { label: 'Home', route: 'TEACHER_HOME' },
                    { label: 'Classes', route: 'TEACHER_CLASSES' },
                    { label: 'Grade 9A', route: 'TEACHER_CLASS_DETAIL', params: { classId: 'c1' } },
                    { label: 'An Nguyen', route: 'TEACHER_STUDENT_HISTORY', params: { studentId: 's1' } },
                    { label: 'Attempt 2' },
                ]}
            />,
        );

        const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
        expect(crumbs.getByRole('button', { name: 'Home' })).toBeInTheDocument();
        expect(crumbs.getByLabelText('Show intermediate breadcrumbs')).toBeInTheDocument();
        expect(crumbs.getByRole('button', { name: 'Grade 9A' })).toBeInTheDocument();
        expect(crumbs.getByRole('button', { name: 'An Nguyen' })).toBeInTheDocument();
    });
});
