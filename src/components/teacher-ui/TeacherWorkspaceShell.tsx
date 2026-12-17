import React, { useCallback, useMemo, useRef } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { useNavigation } from '../../hooks/useNavigation';
import { TeacherHeader } from '../navigation';
import { toast } from '../modern/ToastNotification';
import {
    useTeacherNavigationGuard,
    useTeacherShellActions,
    useTeacherShellHeader,
    type TeacherBreadcrumbItem,
    type TeacherNavigationGuard,
    type TeacherShellHeaderConfig,
} from '../../context/TeacherShellContext';
import type { RouteName } from '../../constants/routes';
import '../../styles/teacher-workspace.css';

export interface TeacherWorkspaceShellProps {
    readonly route: RouteName;
    readonly pageTitle: string;
    readonly documentTitle?: string;
    readonly dateLabel?: string;
    readonly breadcrumbs?: readonly TeacherBreadcrumbItem[];
    readonly skipHref?: string;
    readonly skipLabel?: string;
    readonly viewportClassName?: string;
    readonly layoutClassName?: string;
    readonly layoutAttrs?: Record<string, string | undefined>;
    readonly navigationGuard?: TeacherNavigationGuard | null;
    readonly onWorkspaceAction?: (action: string, metadata?: Record<string, unknown>) => void;
    readonly onLogout?: () => void | Promise<void>;
    readonly viewportRef?: React.Ref<HTMLDivElement>;
    readonly children: React.ReactNode;
}

function assignRef<T>(ref: React.Ref<T> | undefined, value: T | null): void {
    if (!ref) return;
    if (typeof ref === 'function') {
        ref(value);
    } else {
        (ref as React.MutableRefObject<T | null>).current = value;
    }
}

/**
 * Shared Teacher Workspace Shell.
 * - Inside TeacherShellRoute (normal app routing): registers header/guard with the persistent shell
 *   so TeacherWorkspaceHeader and NotificationBell remain mounted across teacher route transitions.
 * - Outside TeacherShellRoute (standalone unit tests or cross-role /profile & /result/:resultId):
 *   renders the exact same viewport, layout, and TeacherWorkspaceHeader locally.
 */
export const TeacherWorkspaceShell: React.FC<TeacherWorkspaceShellProps> = ({
    route,
    pageTitle,
    documentTitle,
    dateLabel,
    breadcrumbs,
    skipHref,
    skipLabel,
    viewportClassName,
    layoutClassName,
    layoutAttrs,
    navigationGuard = null,
    onWorkspaceAction,
    onLogout,
    viewportRef,
    children,
}) => {
    const shell = useTeacherShellActions();
    const { user, profile, logout } = useAuth();
    const { navigateTo } = useNavigation(profile?.role === 'super_admin' ? 'admin' : 'teacher');
    const localViewportRef = useRef<HTMLDivElement | null>(null);

    const headerConfig = useMemo<TeacherShellHeaderConfig>(() => ({
        route,
        pageTitle,
        documentTitle,
        dateLabel,
        breadcrumbs,
        skipHref,
        skipLabel,
        viewportClassName,
        layoutClassName,
        layoutAttrs,
        onWorkspaceAction,
        onLogout,
    }), [
        route,
        pageTitle,
        documentTitle,
        dateLabel,
        breadcrumbs,
        skipHref,
        skipLabel,
        viewportClassName,
        layoutClassName,
        layoutAttrs,
        onWorkspaceAction,
        onLogout,
    ]);

    useTeacherShellHeader(headerConfig);
    useTeacherNavigationGuard(navigationGuard);

    React.useEffect(() => {
        if (shell?.isPersistentShell) {
            assignRef(viewportRef, shell.viewportRef.current);
            return () => assignRef(viewportRef, null);
        }
        return undefined;
    }, [shell, viewportRef]);

    const handleDefaultLogout = useCallback(async () => {
        try {
            await logout();
            navigateTo('LOGIN_PAGE', undefined, { reason: 'teacher_workspace_sign_out', replace: true, userInitiated: true });
        } catch {
            toast.error('Could not sign out. Please try again.');
        }
    }, [logout, navigateTo]);

    // Persistent shell renders the outer viewport + TeacherWorkspaceHeader once above <Outlet />.
    if (shell?.isPersistentShell) {
        return <>{children}</>;
    }

    const displayName = profile?.displayName || user?.displayName || user?.email || 'Teacher';
    const userRole = profile?.role === 'super_admin' ? 'super_admin' : 'teacher';
    const viewportClasses = ['teacher-workspace-viewport', viewportClassName].filter(Boolean).join(' ');
    const layoutClasses = ['teacher-workspace-layout', layoutClassName].filter(Boolean).join(' ');

    return (
        <div
            className={viewportClasses}
            ref={(node) => {
                localViewportRef.current = node;
                assignRef(viewportRef, node);
            }}
        >
            {skipHref && (
                <a className="teacher-workspace-skip" href={skipHref}>
                    {skipLabel ?? 'Skip to workspace content'}
                </a>
            )}
            <div className={layoutClasses} {...(layoutAttrs ?? {})}>
                <TeacherHeader
                    presentation="workspace"
                    workspaceRoute={route}
                    pageTitle={pageTitle}
                    documentTitle={documentTitle}
                    dateLabel={dateLabel}
                    breadcrumbs={breadcrumbs}
                    userId={user?.uid}
                    userRole={userRole}
                    userDisplayName={displayName}
                    userEmail={profile?.email || user?.email || undefined}
                    userAvatarUrl={profile?.avatarUrl || profile?.photoURL || user?.photoURL || undefined}
                    onLogout={onLogout ?? handleDefaultLogout}
                    onWorkspaceAction={onWorkspaceAction}
                    beforeNavigate={navigationGuard ?? undefined}
                />
                {children}
            </div>
        </div>
    );
};
