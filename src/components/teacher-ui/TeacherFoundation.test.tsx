import React, { useState } from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import TeacherShellRoute from '../../routes/TeacherShellRoute';
import {
    WorkspaceLedgerLayout,
    RecordDetailLayout,
    FocusedStudioLayout,
    TeacherContextualInspector,
    TeacherStateBlock,
    TeacherConfirmDialog,
    TeacherMetricStrip,
    TeacherUnderlineTabs,
    TeacherBulkDock,
    TeacherFloatingAction,
    createTeacherOriginState,
    readTeacherOriginState,
    buildOriginBackLabel,
} from './index';
import { toast } from '../modern/ToastNotification';

const navigateToMock = vi.fn();
const logoutMock = vi.fn().mockResolvedValue(undefined);
let bellMountCount = 0;

vi.mock('../../hooks/useAuth', () => ({
    useAuth: () => ({
        user: { uid: 'teacher-1', displayName: 'Ms. Lan', email: 'lan@hocthem.net' },
        profile: { role: 'teacher', displayName: 'Ms. Lan', email: 'lan@hocthem.net' },
        logout: logoutMock,
    }),
}));

vi.mock('../../hooks/useNavigation', () => ({
    useNavigation: () => ({
        navigateTo: navigateToMock,
    }),
}));

vi.mock('../notifications/NotificationBell', () => ({
    NotificationBell: React.forwardRef(function MockBell() {
        React.useEffect(() => {
            bellMountCount += 1;
        }, []);
        return <button type="button" aria-label="Notifications">Bell</button>;
    }),
}));

const PageA: React.FC = () => {
    const navigate = useNavigate();
    return (
        <WorkspaceLedgerLayout
            route="TEACHER_HOME"
            pageTitle="Home"
            toolbar={<div>Toolbar A</div>}
        >
            <button type="button" onClick={() => navigate('/lobby')}>Go to Materials</button>
        </WorkspaceLedgerLayout>
    );
};

const PageB: React.FC<{ guardAllow?: boolean }> = ({ guardAllow = true }) => (
    <RecordDetailLayout
        route="TEACHER_CLASS_DETAIL"
        pageTitle="IELTS 6.5 Evening"
        breadcrumbs={[
            { label: 'Home', route: 'TEACHER_HOME' },
            { label: 'Classes', route: 'TEACHER_CLASSES' },
            { label: 'Term 2', route: 'TEACHER_CLASSES' },
            { label: 'IELTS 6.5 Evening' },
        ]}
        backLabel="Back to Classes"
        onBack={() => navigateToMock('TEACHER_CLASSES')}
        navigationGuard={() => guardAllow}
    >
        <div>Class body</div>
    </RecordDetailLayout>
);

describe('Teacher Overhaul Foundation (Shell, Archetypes & Primitives)', () => {
    beforeEach(() => {
        bellMountCount = 0;
        navigateToMock.mockReset();
        logoutMock.mockClear();
    });

    it('keeps NotificationBell persistently mounted across migrated teacher routes in TeacherShellRoute', async () => {
        render(
            <MemoryRouter initialEntries={['/teacher/home']}>
                <Routes>
                    <Route element={<TeacherShellRoute />}>
                        <Route path="/teacher/home" element={<PageA />} />
                        <Route path="/lobby" element={<PageB />} />
                    </Route>
                </Routes>
            </MemoryRouter>,
        );

        expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeInTheDocument();
        expect(bellMountCount).toBe(1);

        fireEvent.click(screen.getByRole('button', { name: 'Go to Materials' }));
        expect(await screen.findByRole('heading', { level: 1, name: 'IELTS 6.5 Evening' })).toBeInTheDocument();
        // Persistent shell did not unmount NotificationBell across route change.
        expect(bellMountCount).toBe(1);
    });

    it('folds 4+ level breadcrumbs behind an intermediate disclosure and handles Locked Sessions toast', async () => {
        const infoSpy = vi.spyOn(toast, 'info').mockImplementation(() => 'toast-1');
        render(
            <MemoryRouter initialEntries={['/detail']}>
                <Routes>
                    <Route element={<TeacherShellRoute />}>
                        <Route path="/detail" element={<PageB />} />
                    </Route>
                </Routes>
            </MemoryRouter>,
        );

        expect(await screen.findByRole('heading', { level: 1, name: 'IELTS 6.5 Evening' })).toBeInTheDocument();
        expect(screen.getByLabelText('Show intermediate breadcrumbs')).toBeInTheDocument();

        const lockedBtn = screen.getByRole('button', { name: /Sessions.*Locked/i });
        fireEvent.click(lockedBtn);
        expect(infoSpy).toHaveBeenCalledWith('Live Sessions are currently paused.');
        infoSpy.mockRestore();
    });

    it('blocks shell navigation when useTeacherNavigationGuard returns false', async () => {
        render(
            <MemoryRouter initialEntries={['/detail']}>
                <Routes>
                    <Route element={<TeacherShellRoute />}>
                        <Route path="/detail" element={<PageB guardAllow={false} />} />
                    </Route>
                </Routes>
            </MemoryRouter>,
        );

        expect(await screen.findByRole('heading', { level: 1, name: 'IELTS 6.5 Evening' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Materials' }));
        await waitFor(() => {
            expect(navigateToMock).not.toHaveBeenCalled();
        });
    });

    it('dismisses TeacherContextualInspector on Escape and restores focus to opener', () => {
        const Harness: React.FC = () => {
            const [open, setOpen] = useState(false);
            return (
                <div>
                    <button type="button" onClick={() => setOpen(true)}>Inspect Student</button>
                    <TeacherContextualInspector
                        open={open}
                        title="Minh Anh"
                        subtitle="IELTS 6.5"
                        onClose={() => setOpen(false)}
                    >
                        <p>Inspector body</p>
                    </TeacherContextualInspector>
                </div>
            );
        };

        render(<Harness />);
        const opener = screen.getByRole('button', { name: 'Inspect Student' });
        opener.focus();
        fireEvent.click(opener);

        expect(screen.getByRole('dialog', { name: 'Minh Anh' })).toBeInTheDocument();
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByRole('dialog', { name: 'Minh Anh' })).not.toBeInTheDocument();
        expect(document.activeElement).toBe(opener);
    });

    it('sets aria-modal="true" and traps Tab focus in overlay viewports (<= 1119px) while leaving desktop (>= 1120px) non-modal', () => {
        const originalInnerWidth = window.innerWidth;
        const setWidth = (value: number) => {
            Object.defineProperty(window, 'innerWidth', {
                configurable: true,
                writable: true,
                value,
            });
            fireEvent(window, new Event('resize'));
        };

        try {
            setWidth(900);
            const onClose = vi.fn();
            const { rerender } = render(
                <div>
                    <button type="button">Outside Action</button>
                    <TeacherContextualInspector
                        open
                        title="Minh Anh"
                        onClose={onClose}
                        footer={<button type="button">Mark as Done</button>}
                    >
                        <button type="button">View History</button>
                        <button type="button" hidden>Hidden Action</button>
                    </TeacherContextualInspector>
                </div>,
            );

            const dialog = screen.getByRole('dialog', { name: 'Minh Anh' });
            expect(dialog).toHaveAttribute('aria-modal', 'true');

            const closeBtn = screen.getByRole('button', { name: 'Close Minh Anh' });
            const doneBtn = screen.getByRole('button', { name: 'Mark as Done' });

            // Shift+Tab on first focusable wraps to last visible focusable
            closeBtn.focus();
            fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
            expect(document.activeElement).toBe(doneBtn);

            // Tab on last visible focusable wraps to first focusable
            fireEvent.keyDown(document, { key: 'Tab' });
            expect(document.activeElement).toBe(closeBtn);

            // Tab while focus is outside pulls focus inside
            screen.getByRole('button', { name: 'Outside Action' }).focus();
            fireEvent.keyDown(document, { key: 'Tab' });
            expect(document.activeElement).toBe(closeBtn);

            // Yield Escape and Tab when a top-layer native <dialog open> is active
            rerender(
                <div>
                    <button type="button">Outside Action</button>
                    <TeacherContextualInspector
                        open
                        title="Minh Anh"
                        onClose={onClose}
                        footer={<button type="button">Mark as Done</button>}
                    >
                        <button type="button">View History</button>
                    </TeacherContextualInspector>
                    <dialog open>
                        <button type="button">Confirm Nested Action</button>
                    </dialog>
                </div>,
            );

            const nestedBtn = screen.getByRole('button', { name: 'Confirm Nested Action' });
            nestedBtn.focus();
            fireEvent.keyDown(document, { key: 'Escape' });
            expect(onClose).not.toHaveBeenCalled();
            fireEvent.keyDown(document, { key: 'Tab' });
            expect(document.activeElement).toBe(nestedBtn);

            // Desktop >= 1120px renders non-modal push panel
            setWidth(1440);
            expect(screen.getByRole('dialog', { name: 'Minh Anh' })).toHaveAttribute('aria-modal', 'false');
        } finally {
            setWidth(originalInnerWidth);
        }
    });

    it('tracks constrained .teacher-workspace-viewport container width via ResizeObserver and locks viewport scroll in overlay mode', () => {
        const originalInnerWidth = window.innerWidth;
        const originalResizeObserver = globalThis.ResizeObserver;
        let observerCallback: ResizeObserverCallback | null = null;

        class MockResizeObserver {
            constructor(cb: ResizeObserverCallback) {
                observerCallback = cb;
            }
            observe() {}
            unobserve() {}
            disconnect() {}
        }

        Object.defineProperty(window, 'innerWidth', {
            configurable: true,
            writable: true,
            value: 1440,
        });
        globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

        try {
            const { container, rerender } = render(
                <div className="teacher-workspace-viewport" data-testid="workspace-container">
                    <TeacherContextualInspector
                        open
                        title="Minh Anh"
                        onClose={vi.fn()}
                    >
                        <button type="button">Action</button>
                    </TeacherContextualInspector>
                </div>,
            );

            const workspaceEl = container.querySelector('.teacher-workspace-viewport') as HTMLElement;
            // Viewport is 1440px, so initially non-modal and unlocked
            expect(screen.getByRole('dialog', { name: 'Minh Anh' })).toHaveAttribute('aria-modal', 'false');
            expect(workspaceEl).not.toHaveAttribute('data-inspector-scroll-lock');

            // Constrain the workspace container to 960px while viewport stays 1440px
            act(() => {
                observerCallback?.(
                    [{ contentRect: { width: 960 } } as ResizeObserverEntry],
                    {} as ResizeObserver,
                );
            });

            expect(screen.getByRole('dialog', { name: 'Minh Anh' })).toHaveAttribute('aria-modal', 'true');
            expect(workspaceEl).toHaveAttribute('data-inspector-scroll-lock', 'true');

            // Closing the inspector clears the scroll lock cleanly
            rerender(
                <div className="teacher-workspace-viewport" data-testid="workspace-container">
                    <TeacherContextualInspector
                        open={false}
                        title="Minh Anh"
                        onClose={vi.fn()}
                    >
                        <button type="button">Action</button>
                    </TeacherContextualInspector>
                </div>,
            );
            expect(workspaceEl).not.toHaveAttribute('data-inspector-scroll-lock');
        } finally {
            Object.defineProperty(window, 'innerWidth', {
                configurable: true,
                writable: true,
                value: originalInnerWidth,
            });
            globalThis.ResizeObserver = originalResizeObserver;
        }
    });

    it('renders TeacherStateBlock variants and TeacherConfirmDialog', () => {
        const retryMock = vi.fn();
        const confirmMock = vi.fn();
        const cancelMock = vi.fn();

        render(
            <>
                <TeacherStateBlock
                    variant="error"
                    title="Could not load roster"
                    actionLabel="Retry"
                    onAction={retryMock}
                />
                <TeacherStateBlock
                    variant="partial"
                    title="Showing 18 of 20 students"
                />
                <TeacherConfirmDialog
                    open
                    title="Archive item"
                    message="This moves the item out of active view."
                    confirmLabel="Archive"
                    tone="danger"
                    onConfirm={confirmMock}
                    onCancel={cancelMock}
                />
            </>,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        expect(retryMock).toHaveBeenCalledTimes(1);
        expect(screen.getByText('Showing 18 of 20 students')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
        expect(confirmMock).toHaveBeenCalledTimes(1);
    });

    it('round-trips TeacherOriginState cleanly', () => {
        const carrier = createTeacherOriginState({
            originRoute: 'TEACHER_STUDENTS',
            originLabel: 'Students',
            search: 'minh',
            filters: { classId: 'cls-1' },
            showDone: true,
            scrollTop: 240,
        });
        const parsed = readTeacherOriginState(carrier);
        expect(parsed?.originRoute).toBe('TEACHER_STUDENTS');
        expect(parsed?.filters?.classId).toBe('cls-1');
        expect(buildOriginBackLabel(parsed, 'Roster')).toBe('Back to Students');
        expect(buildOriginBackLabel(null, 'Roster')).toBe('Back to Roster');
    });

    it('renders FocusedStudioLayout and shared TeacherMetricStrip, TeacherUnderlineTabs, TeacherBulkDock, and TeacherFloatingAction', () => {
        const onTabChange = vi.fn();
        const onBulkAction = vi.fn();
        const onBulkClear = vi.fn();
        const onFabClick = vi.fn();

        render(
            <MemoryRouter initialEntries={['/teacher/home']}>
                <FocusedStudioLayout
                    route="TEACHER_HOME"
                    pageTitle="Studio"
                    toolbar={<div>Studio Toolbar</div>}
                    statusBar={<span>Saved</span>}
                >
                    <TeacherMetricStrip
                        ariaLabel="Summary metrics"
                        items={[
                            { id: 'one', label: 'Active', value: 12, note: 'Teaching', testId: 'metric-active' },
                            { id: 'two', label: 'Pending', value: 3, note: 'Awaiting review' },
                        ]}
                    />
                    <TeacherUnderlineTabs
                        ariaLabel="Section tabs"
                        activeId="list"
                        onChange={onTabChange}
                        items={[
                            { id: 'list', label: 'List' },
                            { id: 'requests', label: 'Requests', count: 4, countTestId: 'tab-req-count' },
                        ]}
                    />
                    <TeacherBulkDock
                        selectedCount={2}
                        itemLabelSingular="homework"
                        itemLabelPlural="homeworks"
                        actions={[{ id: 'archive', label: 'Archive', tone: 'primary', onClick: onBulkAction }]}
                        onClear={onBulkClear}
                    />
                    <TeacherFloatingAction label="New Homework" raised onClick={onFabClick} />
                </FocusedStudioLayout>
            </MemoryRouter>,
        );

        expect(screen.getByText('Studio Toolbar')).toBeInTheDocument();
        expect(screen.getByText('Saved')).toBeInTheDocument();
        expect(screen.getByTestId('metric-active')).toHaveTextContent('12');
        expect(screen.getByTestId('tab-req-count')).toHaveTextContent('4');

        fireEvent.click(screen.getByRole('tab', { name: /Requests/i }));
        expect(onTabChange).toHaveBeenCalledWith('requests');

        fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
        expect(onBulkAction).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
        expect(onBulkClear).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByRole('button', { name: 'New Homework' }));
        expect(onFabClick).toHaveBeenCalledTimes(1);
    });
});
