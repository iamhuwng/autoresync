import React from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import { TeacherWorkspaceHeader } from './TeacherWorkspaceHeader';
import type { TeacherHeaderProps } from './TeacherHeader';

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

function LocationProbe() {
    const location = useLocation();
    return <div data-testid="header-location">{`${location.pathname}${location.search}`}</div>;
}

function renderHeader(
    props: TeacherHeaderProps,
    initialEntry = '/teacher/home',
) {
    return render(
        <MemoryRouter initialEntries={[initialEntry]}>
            <TeacherWorkspaceHeader {...props} />
            <LocationProbe />
        </MemoryRouter>,
    );
}

describe('TeacherWorkspaceHeader', () => {
    it('keeps floating chrome single-row with only persistent controls and moves breadcrumbs into the heading flow without Home root', () => {
        const title = '[G9] ĐỀ KIỂM TRA GIỮA HỌC KÌ - TEST 3 (No Listening)';
        const { container } = renderHeader(
            {
                pageTitle: title,
                workspaceRoute: 'TEACHER_HOMEWORK_DETAIL',
                userId: 'teacher-1',
                userDisplayName: 'Nguyen Minh',
                userEmail: 'teacher@test.com',
                onLogout: vi.fn(),
                breadcrumbs: [
                    { label: 'Homework', route: 'TEACHER_HOMEWORK' },
                    { label: title },
                ],
            },
            '/teacher/homework/hw-3',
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

        // Redundant final breadcrumb matching pageTitle is omitted; section root stays a real link without Home.
        const crumbs = within(breadcrumbNav);
        expect(crumbs.queryByRole('link', { name: 'Home' })).not.toBeInTheDocument();
        expect(crumbs.getByRole('link', { name: 'Homework' })).toHaveAttribute('href', '/teacher/homework');
        expect(breadcrumbNav).not.toHaveTextContent(title);
        expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();

        // Workspace menu and account Profile render real <a href> anchors
        const workspaceNav = screen.getByRole('navigation', { name: 'Teacher workspaces' });
        expect(within(workspaceNav).getByRole('link', { name: 'Classes' })).toHaveAttribute('href', '/teacher/classes');
        expect(within(workspaceNav).getByRole('link', { name: 'Materials' })).toHaveAttribute('href', '/teacher/materials');
        expect(screen.getByRole('link', { name: 'Profile' })).toHaveAttribute('href', '/profile');
    });

    it('treats every top-level menu page as its own root with no Home breadcrumb', () => {
        const menuRoots = [
            ['TEACHER_HOME', 'Good morning, Minh.'],
            ['TEACHER_MATERIALS', 'Materials'],
            ['TEACHER_HOMEWORK', 'Homework'],
            ['TEACHER_GRADING', 'Grading'],
            ['TEACHER_CLASSES', 'Classes'],
            ['TEACHER_COURSES', 'Courses'],
            ['TEACHER_STUDENTS', 'Students'],
        ] as const;

        for (const [route, title] of menuRoots) {
            const { unmount } = renderHeader({
                pageTitle: title,
                workspaceRoute: route,
                userId: 'teacher-1',
                userDisplayName: 'Minh',
                onLogout: vi.fn(),
            });

            expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).not.toBeInTheDocument();
            expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
            unmount();
        }
    });

    it('omits breadcrumbs on menu root pages even if a caller passes a legacy Home trail', () => {
        renderHeader({
            pageTitle: 'Classes',
            workspaceRoute: 'TEACHER_CLASSES',
            userId: 'teacher-1',
            userDisplayName: 'Minh',
            onLogout: vi.fn(),
            breadcrumbs: [
                { label: 'Home', route: 'TEACHER_HOME' },
                { label: 'Classes' },
            ],
        });

        expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).not.toBeInTheDocument();
    });

    it('strips a leading Home root on child pages when the next segment is already a menu root', () => {
        renderHeader(
            {
                pageTitle: 'Grade 9A',
                workspaceRoute: 'TEACHER_CLASS_DETAIL',
                userId: 'teacher-1',
                userDisplayName: 'Minh',
                onLogout: vi.fn(),
                breadcrumbs: [
                    { label: 'Home', route: 'TEACHER_HOME' },
                    { label: 'Classes', route: 'TEACHER_CLASSES' },
                    { label: 'Grade 9A' },
                ],
            },
            '/teacher/classes/c1',
        );

        const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
        expect(crumbs.queryByRole('link', { name: 'Home' })).not.toBeInTheDocument();
        expect(crumbs.getByRole('link', { name: 'Classes' })).toHaveAttribute('href', '/teacher/classes');
    });

    it('keeps a non-matching final breadcrumb segment and preserves Home when Home is the genuine parent', () => {
        renderHeader(
            {
                pageTitle: 'Teaching schedule',
                workspaceRoute: 'TEACHER_SCHEDULE',
                userId: 'teacher-1',
                userDisplayName: 'Minh',
                onLogout: vi.fn(),
                breadcrumbs: [
                    { label: 'Home', route: 'TEACHER_HOME' },
                    { label: 'Schedule' },
                ],
            },
            '/teacher/schedule',
        );

        const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
        const current = crumbs.getByText('Schedule');
        expect(current).toHaveAttribute('aria-current', 'page');
        const homeLink = crumbs.getByRole('link', { name: 'Home' });
        expect(homeLink).toHaveAttribute('href', '/teacher/home');
        expect(homeLink).not.toHaveAttribute('aria-current');
    });

    it('supports synchronous allow, async allow/block, custom thenable, and Ctrl+click bypass on beforeNavigate', async () => {
        // 1. Synchronous allow: native <AppLink> navigation happens immediately
        const syncGuard = vi.fn().mockReturnValue(true);
        const onWorkspaceAction = vi.fn();

        const { unmount } = renderHeader(
            {
                pageTitle: 'Test 3',
                workspaceRoute: 'TEACHER_HOMEWORK_DETAIL',
                userId: 'teacher-1',
                userDisplayName: 'Minh',
                onLogout: vi.fn(),
                beforeNavigate: syncGuard,
                onWorkspaceAction,
                breadcrumbs: [
                    { label: 'Homework', route: 'TEACHER_HOMEWORK' },
                    { label: 'Test 3' },
                ],
            },
            '/teacher/homework/hw-3',
        );

        const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
        // Ctrl+click bypasses beforeNavigate so browser opens new tab natively
        fireEvent.click(crumbs.getByRole('link', { name: 'Homework' }), { ctrlKey: true });
        expect(syncGuard).not.toHaveBeenCalled();
        expect(screen.getByTestId('header-location')).toHaveTextContent('/teacher/homework/hw-3');

        // Plain left-click triggers sync guard and navigates natively
        fireEvent.click(crumbs.getByRole('link', { name: 'Homework' }));
        expect(syncGuard).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('header-location')).toHaveTextContent('/teacher/homework');
        expect(onWorkspaceAction).toHaveBeenCalledWith('openWorkspace', { destination: 'TEACHER_HOMEWORK' });
        unmount();

        // 2. Async block: prevents navigation
        const asyncBlockGuard = vi.fn().mockResolvedValue(false);
        const blockedRender = renderHeader(
            {
                pageTitle: 'Test 3',
                workspaceRoute: 'TEACHER_HOMEWORK_DETAIL',
                userId: 'teacher-1',
                userDisplayName: 'Minh',
                onLogout: vi.fn(),
                beforeNavigate: asyncBlockGuard,
                breadcrumbs: [
                    { label: 'Homework', route: 'TEACHER_HOMEWORK' },
                    { label: 'Test 3' },
                ],
            },
            '/teacher/homework/hw-3',
        );

        fireEvent.click(within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole('link', { name: 'Homework' }));
        await waitFor(() => {
            expect(asyncBlockGuard).toHaveBeenCalledTimes(1);
        });
        expect(screen.getByTestId('header-location')).toHaveTextContent('/teacher/homework/hw-3');
        blockedRender.unmount();

        // 3. Cross-realm / custom thenable allow: cancels default then navigates via useAppNavigate
        const customThenableGuard = vi.fn().mockImplementation(
            () => ({
                then(onFulfilled: (value: boolean) => void) {
                    queueMicrotask(() => onFulfilled(true));
                },
            }) as unknown as Promise<boolean>,
        );
        const thenableRender = renderHeader(
            {
                pageTitle: 'Test 3',
                workspaceRoute: 'TEACHER_HOMEWORK_DETAIL',
                userId: 'teacher-1',
                userDisplayName: 'Minh',
                onLogout: vi.fn(),
                beforeNavigate: customThenableGuard,
                breadcrumbs: [
                    { label: 'Homework', route: 'TEACHER_HOMEWORK' },
                    { label: 'Test 3' },
                ],
            },
            '/teacher/homework/hw-3',
        );

        fireEvent.click(within(screen.getByRole('navigation', { name: 'Breadcrumb' })).getByRole('link', { name: 'Homework' }));
        await waitFor(() => {
            expect(customThenableGuard).toHaveBeenCalledTimes(1);
            expect(screen.getByTestId('header-location')).toHaveTextContent('/teacher/homework');
        });
        thenableRender.unmount();
    });

    it('folds intermediate ancestors into real links and auto-closes <details> fallback when clicking an AppLink', () => {
        const { container } = renderHeader(
            {
                pageTitle: 'Question 4',
                workspaceRoute: 'RESULT_DETAIL',
                userId: 'teacher-1',
                userDisplayName: 'Minh',
                onLogout: vi.fn(),
                breadcrumbs: [
                    { label: 'Classes', route: 'TEACHER_CLASSES' },
                    { label: 'Grade 9A', route: 'TEACHER_CLASS_DETAIL', params: { classId: 'c1' } },
                    { label: 'An Nguyen', route: 'TEACHER_STUDENT_HISTORY', params: { studentId: 's1' } },
                    { label: 'Attempt 2', route: 'RESULT_DETAIL', params: { resultId: 'r1' } },
                    { label: 'Question 4' },
                ],
            },
            '/result/r1',
        );

        const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
        expect(crumbs.getByRole('link', { name: 'Classes' })).toHaveAttribute('href', '/teacher/classes');
        expect(crumbs.getByLabelText('Show intermediate breadcrumbs')).toBeInTheDocument();
        expect(crumbs.getByRole('link', { name: 'An Nguyen' })).toHaveAttribute('href', '/teacher/student/s1/history');
        expect(crumbs.getByRole('link', { name: 'Attempt 2' })).toHaveAttribute('href', '/result/r1');

        // Open folded breadcrumbs <details> and click Grade 9A link -> closes <details> and navigates
        const details = container.querySelector('details.teacher-workspace-disclosure') as HTMLDetailsElement;
        expect(details).toBeInTheDocument();
        details.setAttribute('open', '');
        const foldedLink = crumbs.getByRole('link', { name: 'Grade 9A' });
        expect(foldedLink).toHaveAttribute('href', '/teacher/classes/c1');
        fireEvent.click(foldedLink);
        expect(details).not.toHaveAttribute('open');
        expect(screen.getByTestId('header-location')).toHaveTextContent('/teacher/classes/c1');
    });

    it('closes native [popover="auto"] disclosures via hidePopover() when clicking an AppLink or SVG child', () => {
        const originalPopoverDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'popover');
        const originalHidePopoverDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'hidePopover');
        const hidePopoverSpy = vi.fn();

        Object.defineProperty(HTMLElement.prototype, 'popover', {
            configurable: true,
            get() {
                return this.getAttribute('popover');
            },
            set(value: string | null) {
                if (value == null) this.removeAttribute('popover');
                else this.setAttribute('popover', String(value));
            },
        });
        Object.defineProperty(HTMLElement.prototype, 'hidePopover', {
            configurable: true,
            writable: true,
            value: hidePopoverSpy,
        });

        try {
            renderHeader(
                {
                    pageTitle: 'Home',
                    workspaceRoute: 'TEACHER_HOME',
                    userId: 'teacher-1',
                    userDisplayName: 'Minh',
                    onLogout: vi.fn(),
                },
                '/teacher/home',
            );

            const workspaceNav = screen.getByRole('navigation', { name: 'Teacher workspaces' });
            const classesLink = within(workspaceNav).getByRole('link', { name: 'Classes' });
            fireEvent.click(classesLink);
            expect(hidePopoverSpy).toHaveBeenCalledTimes(1);
            expect(screen.getByTestId('header-location')).toHaveTextContent('/teacher/classes');

            // Verify clicking a nested SVG child inside an anchor also closes via Element.closest('button, a')
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            classesLink.appendChild(svg);
            fireEvent.click(svg);
            expect(hidePopoverSpy).toHaveBeenCalledTimes(2);
        } finally {
            if (originalPopoverDescriptor) {
                Object.defineProperty(HTMLElement.prototype, 'popover', originalPopoverDescriptor);
            } else {
                delete (HTMLElement.prototype as { popover?: unknown }).popover;
            }
            if (originalHidePopoverDescriptor) {
                Object.defineProperty(HTMLElement.prototype, 'hidePopover', originalHidePopoverDescriptor);
            } else {
                delete (HTMLElement.prototype as { hidePopover?: unknown }).hidePopover;
            }
        }
    });
});
