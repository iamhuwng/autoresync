import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ROUTES } from '../../constants/routes';
import { TeacherHeader } from './TeacherHeader';

vi.mock('../notifications/NotificationBell', () => ({
    NotificationBell: ({ onNavigateToSettings }: { onNavigateToSettings?: () => void }) => (
        onNavigateToSettings
            ? <button type="button" onClick={onNavigateToSettings}>Mock Bell Settings</button>
            : null
    ),
}));

vi.mock('../../hooks/useNavigationContext', () => ({
    useNavigationContext: () => ({ isRoot: true, breadcrumbs: [] }),
}));

vi.mock('../../services/reportingService', () => ({
    reportingService: { trackAction: vi.fn() },
}));

function CurrentPath() {
    const loc = useLocation();
    const section = (loc.state as { section?: string } | null)?.section ?? '';
    return <output>{`${loc.pathname}${section ? `#${section}` : ''}`}</output>;
}

describe('Teacher workspace header routing', () => {
    it('marks Materials current and routes the Home breadcrumb to Home', () => {
        render(
            <MemoryRouter initialEntries={[ROUTES.LOBBY]}>
                <TeacherHeader onLogout={vi.fn()} pageTitle="Materials" presentation="workspace" workspaceRoute="LOBBY" />
                <CurrentPath />
            </MemoryRouter>,
        );

        expect(document.title).toBe('Materials | MySTUdent Workspace');
        fireEvent.click(screen.getByLabelText('Open teacher navigation'));
        const menu = screen.getByRole('navigation', { name: 'Teacher workspaces' });
        expect(within(menu).getByRole('button', { name: 'Materials' })).toHaveAttribute('aria-current', 'page');
        expect(within(menu).getByRole('button', { name: 'Grading' })).toBeEnabled();
        const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' });
        expect(within(breadcrumb).getByText('Materials')).toHaveAttribute('aria-current', 'page');
        fireEvent.click(within(breadcrumb).getByRole('button', { name: 'Home' }));
        expect(screen.getByRole('status')).toHaveTextContent(ROUTES.TEACHER_HOME);
    });

    it('uses Home as the document title when the heading is a greeting', () => {
        render(
            <MemoryRouter initialEntries={[ROUTES.TEACHER_HOME]}>
                <TeacherHeader onLogout={vi.fn()} pageTitle="Good morning, Teacher Test." presentation="workspace" />
            </MemoryRouter>,
        );

        expect(document.title).toBe('Home | MySTUdent Workspace');
    });

    it('opens Materials from the drawer on an existing mobile teacher page', () => {
        vi.stubGlobal('innerWidth', 390);
        try {
            render(
                <MemoryRouter initialEntries={[ROUTES.TEACHER_CLASSES]}>
                    <TeacherHeader onLogout={vi.fn()} pageTitle="Classes" />
                    <CurrentPath />
                </MemoryRouter>,
            );

            fireEvent.click(screen.getByRole('button', { name: 'Toggle menu' }));
            fireEvent.click(screen.getByRole('button', { name: /Materials/ }));
            expect(screen.getByRole('status')).toHaveTextContent(/^\/lobby$/);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('wires TeacherWorkspaceHeader NotificationBell settings handoff to /profile alert-preferences and respects beforeNavigate', async () => {
        const beforeNavigate = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
        render(
            <MemoryRouter initialEntries={[ROUTES.TEACHER_HOME]}>
                <TeacherHeader
                    onLogout={vi.fn()}
                    pageTitle="Home"
                    presentation="workspace"
                    workspaceRoute="TEACHER_HOME"
                    userId="teacher-1"
                    beforeNavigate={beforeNavigate}
                />
                <CurrentPath />
            </MemoryRouter>,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Mock Bell Settings' }));
        expect(beforeNavigate).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('status')).toHaveTextContent(ROUTES.TEACHER_HOME);

        fireEvent.click(screen.getByRole('button', { name: 'Mock Bell Settings' }));
        await screen.findByText(`${ROUTES.PROFILE}#alert-preferences`);
        expect(beforeNavigate).toHaveBeenCalledTimes(2);
    });

    it('places direct-typing search in the left header zone outside the right floating box, centers the heading with dateLabel, and omits Notification history from the account menu', () => {
        const { container } = render(
            <MemoryRouter initialEntries={[ROUTES.TEACHER_HOME]}>
                <TeacherHeader
                    onLogout={vi.fn()}
                    pageTitle="Good evening, Teacher Test."
                    dateLabel="Tuesday, December 15"
                    presentation="workspace"
                    workspaceRoute="TEACHER_HOME"
                    userId="teacher-1"
                    userDisplayName="Teacher Test"
                    userEmail="teacher@test.com"
                />
            </MemoryRouter>,
        );

        const header = container.querySelector('header.teacher-workspace-header');
        const searchZone = container.querySelector('header.teacher-workspace-header > .teacher-workspace-search');
        const heading = container.querySelector('header.teacher-workspace-header > .teacher-workspace-heading');
        const floating = container.querySelector('header.teacher-workspace-header > .teacher-workspace-floating');
        expect(header).not.toBeNull();
        expect(searchZone).not.toBeNull();
        expect(heading).not.toBeNull();
        expect(floating).not.toBeNull();

        // Search zone comes first (left), heading second (center), floating controls third (right)
        const directChildren = Array.from((header as HTMLElement).children);
        expect(directChildren.indexOf(searchZone as Element)).toBeLessThan(directChildren.indexOf(heading as Element));
        expect(directChildren.indexOf(heading as Element)).toBeLessThan(directChildren.indexOf(floating as Element));

        expect(within(searchZone as HTMLElement).getByRole('combobox', { name: 'Search workspace' })).toBeInTheDocument();
        expect(within(floating as HTMLElement).queryByRole('combobox', { name: 'Search workspace' })).not.toBeInTheDocument();

        expect(within(heading as HTMLElement).getByRole('heading', { level: 1, name: 'Good evening, Teacher Test.' })).toBeInTheDocument();
        expect(within(heading as HTMLElement).getByText('Tuesday, December 15')).toBeInTheDocument();

        fireEvent.click(screen.getByLabelText('Open teacher account'));
        expect(screen.getByRole('button', { name: 'Profile' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Notification history' })).not.toBeInTheDocument();
    });

    it('keeps the header expanded on downward scroll while search is open', () => {
        const { container } = render(
            <MemoryRouter initialEntries={[ROUTES.TEACHER_HOME]}>
                <div className="teacher-workspace-viewport">
                    <TeacherHeader
                        onLogout={vi.fn()}
                        pageTitle="Home"
                        presentation="workspace"
                        workspaceRoute="TEACHER_HOME"
                        userId="teacher-1"
                    />
                </div>
            </MemoryRouter>,
        );

        const viewport = container.querySelector('.teacher-workspace-viewport') as HTMLElement;
        const header = container.querySelector('header.teacher-workspace-header') as HTMLElement;
        Object.defineProperty(viewport, 'scrollHeight', { configurable: true, value: 1200 });
        Object.defineProperty(viewport, 'clientHeight', { configurable: true, value: 600 });

        const input = screen.getByRole('combobox', { name: 'Search workspace' });
        fireEvent.focus(input);
        expect(container.querySelector('[data-search-open="true"]')).not.toBeNull();

        viewport.scrollTop = 180;
        fireEvent.scroll(viewport);
        expect(header.dataset.collapsed).not.toBe('true');
    });
});
