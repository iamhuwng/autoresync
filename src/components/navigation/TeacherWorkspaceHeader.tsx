import { useEffect, useId, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { IconMenu2, IconLock, IconChevronDown, IconDots } from '@tabler/icons-react';
import { NotificationBell, type NotificationBellHandle } from '../notifications/NotificationBell';
import type { RouteName, RouteParams } from '../../constants/routes';
import { useAppNavigate } from '../../hooks/useAppNavigate';
import { AppLink, isPlainLeftClick } from './AppLink';
import { toast } from '../modern/ToastNotification';
import type { TeacherBreadcrumbItem } from '../../context/TeacherShellContext';
import type { TeacherHeaderProps } from './TeacherHeader';
import './TeacherWorkspaceHeader.css';
import { TeacherGlobalSearch } from './TeacherGlobalSearch';

// Private presentation owned by TeacherHeader / TeacherShellRoute.
function Disclosure({ label, children, trigger, onToggle, className = 'teacher-workspace-icon' }: {
    label: string; children: ReactNode; trigger: ReactNode; onToggle: (open: boolean) => void; className?: string;
}) {
    const id = useId();
    const triggerRef = useRef<HTMLButtonElement>(null);
    const [native] = useState(() => typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'popover'));
    if (!native) return <details className="teacher-workspace-disclosure" onToggle={event => onToggle(event.currentTarget.open)}
        onKeyDown={event => {
            if (event.key === 'Escape') { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); }
        }}>
        <summary className={className} aria-label={label}>{trigger}</summary><div className="teacher-workspace-panel" onClick={event => {
            if (event.target instanceof Element && event.target.closest('button, a')) event.currentTarget.closest('details')?.removeAttribute('open');
        }}>{children}</div>
    </details>;
    return <>
        <button type="button" className={className} popoverTarget={id} aria-label={label} ref={triggerRef}
            onPointerDown={event => {
                // Keep a collapsed trigger under the pointer until native click opens it.
                // Focusing first would expand the box and move the trigger before pointerup.
                if (event.currentTarget.closest('header')?.dataset.collapsed === 'true') event.preventDefault();
            }}>{trigger}</button>
        <div id={id} popover="auto" className="teacher-workspace-panel" onToggle={event => {
            const open = event.newState === 'open';
            onToggle(open);
            if (open) triggerRef.current?.focus();
        }}
            onClick={event => { if (event.target instanceof Element && event.target.closest('button, a')) event.currentTarget.hidePopover(); }}>
            {children}
        </div>
    </>;
}

export const TEACHER_MENU_ROOT_ROUTES: ReadonlySet<RouteName> = new Set<RouteName>([
    'TEACHER_HOME',
    'TEACHER_MATERIALS',
    'TEACHER_HOMEWORK',
    'TEACHER_GRADING',
    'TEACHER_CLASSES',
    'TEACHER_COURSES',
    'TEACHER_STUDENTS',
    'ADMIN_PEOPLE',
]);

function normalizeBreadcrumbLabel(label: string): string {
    return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

function resolveBreadcrumbs(
    workspaceRoute: RouteName,
    pageTitle: string,
    breadcrumbs?: readonly TeacherBreadcrumbItem[],
): readonly TeacherBreadcrumbItem[] {
    if (!breadcrumbs || breadcrumbs.length === 0) {
        return [];
    }

    if (TEACHER_MENU_ROOT_ROUTES.has(workspaceRoute)) {
        return [];
    }

    let rawTrail: readonly TeacherBreadcrumbItem[] = breadcrumbs;
    if (
        rawTrail.length >= 2
        && rawTrail[0]?.route === 'TEACHER_HOME'
        && rawTrail[1]?.route
        && TEACHER_MENU_ROOT_ROUTES.has(rawTrail[1].route)
    ) {
        rawTrail = rawTrail.slice(1);
    }

    const last = rawTrail[rawTrail.length - 1];
    if (
        last
        && !last.route
        && normalizeBreadcrumbLabel(last.label) === normalizeBreadcrumbLabel(pageTitle)
    ) {
        return rawTrail.slice(0, -1);
    }

    return rawTrail;
}

export function TeacherWorkspaceHeader({
    pageTitle,
    userId,
    userDisplayName,
    userEmail,
    userAvatarUrl,
    userRole,
    onLogout,
    dateLabel,
    workspaceRoute = 'TEACHER_HOME',
    breadcrumbs,
    beforeNavigate,
    onWorkspaceAction = () => {},
}: TeacherHeaderProps) {
    const { navigateTo } = useAppNavigate();
    const bell = useRef<NotificationBellHandle>(null);
    const header = useRef<HTMLElement>(null);

    // Component-local counterpart of the approved HTML's scroll-collapse behavior.
    // There is no shared scroll abstraction in the current platform layer.
    useEffect(() => {
        const viewport = header.current?.closest<HTMLElement>('.teacher-workspace-viewport');
        let lastY = Math.max(0, viewport?.scrollTop ?? window.scrollY);
        const onScroll = () => {
            const root = header.current;
            if (!root) return;
            const page = viewport ?? document.documentElement;
            const y = Math.max(0, Math.min(viewport?.scrollTop ?? window.scrollY, Math.max(0, page.scrollHeight - page.clientHeight)));
            if (Math.abs(y - lastY) < 12) return;
            const open = root.matches(':focus-within')
                || root.querySelector('[role="dialog"], details[open], [data-search-open="true"]')
                || [...root.querySelectorAll('[popover]')].some(panel => panel.matches(':popover-open'));
            if (!open) root.dataset.collapsed = String(y > lastY && y > 64);
            lastY = y;
        };
        const scrollTarget = viewport ?? window;
        scrollTarget.addEventListener('scroll', onScroll, { passive: true });
        return () => scrollTarget.removeEventListener('scroll', onScroll);
    }, []);

    const displayName = userDisplayName?.trim() || 'Teacher';

    const createGuardedLinkClick =
        (route: RouteName, action = 'openWorkspace', params?: RouteParams) =>
        (event: ReactMouseEvent<HTMLAnchorElement>) => {
            if (!isPlainLeftClick(event)) {
                return;
            }
            if (!beforeNavigate) {
                onWorkspaceAction(action, { destination: route, ...(params ?? {}) });
                return;
            }
            let guardResult: boolean | Promise<boolean>;
            try {
                guardResult = beforeNavigate();
            } catch {
                event.preventDefault();
                return;
            }
            if (guardResult === true) {
                onWorkspaceAction(action, { destination: route, ...(params ?? {}) });
                return;
            }
            event.preventDefault();
            if (guardResult === false) {
                return;
            }
            void Promise.resolve(guardResult).then(
                (allowed) => {
                    if (!allowed) return;
                    onWorkspaceAction(action, { destination: route, ...(params ?? {}) });
                    navigateTo(route, params);
                },
                () => {},
            );
        };

    const handleOpenNotificationSettings = async () => {
        if (beforeNavigate) {
            const allowed = await beforeNavigate();
            if (!allowed) return;
        }
        onWorkspaceAction('openNotificationSettings', { destination: 'PROFILE', section: 'alert-preferences' });
        navigateTo('PROFILE', undefined, {
            state: { section: 'alert-preferences', focusRequestId: Date.now() },
        });
    };

    const handleLogoutClick = async () => {
        if (beforeNavigate) {
            const allowed = await beforeNavigate();
            if (!allowed) return;
        }
        onWorkspaceAction('signOut');
        onLogout();
    };

    const handleLockedSessionsClick = () => {
        onWorkspaceAction('lockedSessionsNotice', { feature: 'sessions' });
        toast.info('Live Sessions are currently paused.');
    };

    type TeacherMenuRoute =
        | 'TEACHER_HOME'
        | 'TEACHER_MATERIALS'
        | 'TEACHER_HOMEWORK'
        | 'TEACHER_GRADING'
        | 'TEACHER_CLASSES'
        | 'TEACHER_COURSES'
        | 'TEACHER_STUDENTS'
        | 'ADMIN_PEOPLE';

    const items: readonly [string, TeacherMenuRoute][] = [
        ['Home', 'TEACHER_HOME'], ['Materials', 'TEACHER_MATERIALS'], ['Homework', 'TEACHER_HOMEWORK'],
        ['Grading', 'TEACHER_GRADING'], ['Classes', 'TEACHER_CLASSES'], ['Courses', 'TEACHER_COURSES'],
        ['Students', userRole === 'super_admin' ? 'ADMIN_PEOPLE' : 'TEACHER_STUDENTS'],
    ];

    const trail = resolveBreadcrumbs(workspaceRoute, pageTitle, breadcrumbs);
    const shouldFoldTrail = trail.length >= 4;
    const firstCrumb = trail[0] ?? null;
    const middleCrumbs = shouldFoldTrail ? trail.slice(1, -2) : trail.slice(1, -1);
    const penultimateCrumb = shouldFoldTrail ? trail[trail.length - 2] : null;
    const lastCrumb = trail.length > 1 ? trail[trail.length - 1] : null;

    const renderCrumb = (crumb: TeacherBreadcrumbItem, isLast = false) => {
        const isCurrent = isLast && !crumb.route;
        if (isCurrent || !crumb.route) {
            return (
                <span
                    className="teacher-workspace-breadcrumb-current"
                    aria-current={isCurrent ? 'page' : undefined}
                >
                    {crumb.label}
                </span>
            );
        }
        return (
            <AppLink
                to={crumb.route}
                params={crumb.params}
                className="teacher-workspace-breadcrumb-link"
                onClick={createGuardedLinkClick(crumb.route, 'openWorkspace', crumb.params)}
            >
                {crumb.label}
            </AppLink>
        );
    };

    return <header className="teacher-workspace-header" data-workspace-route={workspaceRoute} ref={header}>
        {userRole !== 'super_admin' && (
            <div className="teacher-workspace-search">
                <TeacherGlobalSearch
                    key={userId}
                    pageTitle={pageTitle}
                    beforeNavigate={beforeNavigate}
                    workspaceRoute={workspaceRoute}
                />
            </div>
        )}
        <div className="teacher-workspace-heading">
            {firstCrumb && (
                <nav className="teacher-workspace-breadcrumb" aria-label="Breadcrumb">
                    <ol className="teacher-workspace-breadcrumb-list">
                        <li>{renderCrumb(firstCrumb, trail.length === 1)}</li>
                        {shouldFoldTrail ? (
                            <>
                                <li>
                                    <Disclosure
                                        label="Show intermediate breadcrumbs"
                                        className="teacher-workspace-breadcrumb-more"
                                        trigger={<IconDots size={13} aria-hidden="true" />}
                                        onToggle={() => {}}
                                    >
                                        {middleCrumbs.map((crumb, idx) => (
                                            crumb.route ? (
                                                <AppLink
                                                    key={`mid-${idx}`}
                                                    to={crumb.route}
                                                    params={crumb.params}
                                                    onClick={createGuardedLinkClick(crumb.route, 'openWorkspace', crumb.params)}
                                                >
                                                    {crumb.label}
                                                </AppLink>
                                            ) : (
                                                <span key={`mid-${idx}`} className="teacher-workspace-panel-label">{crumb.label}</span>
                                            )
                                        ))}
                                    </Disclosure>
                                </li>
                                {penultimateCrumb && (
                                    <li>{renderCrumb(penultimateCrumb, false)}</li>
                                )}
                            </>
                        ) : (
                            middleCrumbs.map((crumb, idx) => (
                                <li key={`mid-${idx}`}>{renderCrumb(crumb, false)}</li>
                            ))
                        )}
                        {lastCrumb && (
                            <li>{renderCrumb(lastCrumb, true)}</li>
                        )}
                    </ol>
                </nav>
            )}
            <h1>{pageTitle}</h1>
            {dateLabel && <p className="teacher-workspace-date">{dateLabel}</p>}
        </div>
        <div className="teacher-workspace-floating">
            <div className="teacher-workspace-controls">
                <Disclosure label="Open teacher navigation" trigger={<IconMenu2 size={17} stroke={1.9} aria-hidden="true" />}
                    onToggle={open => {
                        if (open && header.current) header.current.dataset.collapsed = 'false';
                        onWorkspaceAction('toggleNavigation', { open });
                    }}>
                    <p className="teacher-workspace-panel-label">Your workspace</p>
                    <nav aria-label="Teacher workspaces">
                        {items.map(([label, route]) => (
                            <AppLink
                                key={route}
                                to={route}
                                aria-current={route === workspaceRoute ? 'page' : undefined}
                                onClick={createGuardedLinkClick(route, 'openWorkspace')}
                            >
                                {label}
                            </AppLink>
                        ))}
                    </nav>
                    <button
                        type="button"
                        className="teacher-workspace-locked"
                        data-locked="true"
                        aria-label="Sessions (Locked)"
                        onClick={handleLockedSessionsClick}
                    >
                        <span>Sessions</span>
                        <span><IconLock size={13} aria-hidden="true" /> Locked</span>
                    </button>
                </Disclosure>
                {userId && (
                    <>
                        <span className="teacher-workspace-split" aria-hidden="true" />
                        <div className="teacher-workspace-secondary">
                            <NotificationBell
                                ref={bell}
                                userId={userId}
                                compact
                                role={userRole === 'super_admin' ? 'admin' : 'teacher'}
                                onNavigateToSettings={() => void handleOpenNotificationSettings()}
                            />
                        </div>
                    </>
                )}
                <span className="teacher-workspace-split" aria-hidden="true" />
                <div className="teacher-workspace-secondary">
                    <Disclosure label="Open teacher account" trigger={<span className="teacher-workspace-account-trigger"><span className="teacher-workspace-avatar">{userAvatarUrl
                        ? <img src={userAvatarUrl} alt="" /> : displayName.slice(0, 1).toUpperCase()}</span><span className="teacher-workspace-name" title={displayName}>{displayName}</span><IconChevronDown size={12} stroke={1.9} aria-hidden="true" /></span>}
                        onToggle={open => onWorkspaceAction('toggleAccount', { open })}>
                        <p className="teacher-workspace-account-name">{displayName}</p>
                        {userEmail && <p className="teacher-workspace-account-email">{userEmail}</p>}
                        <AppLink to="PROFILE" onClick={createGuardedLinkClick('PROFILE', 'openProfile')}>Profile</AppLink>
                        <button type="button" onClick={() => void handleLogoutClick()}>Sign out</button>
                    </Disclosure>
                </div>
            </div>
        </div>
    </header>;
}
