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
});
