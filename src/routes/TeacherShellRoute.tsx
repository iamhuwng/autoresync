import React, { Suspense, useCallback } from 'react';
import { Outlet } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { TeacherHeader } from '../components/navigation';
import { TeacherStateBlock } from '../components/teacher-ui';
import { toast } from '../components/modern/ToastNotification';
import { TeacherShellProvider, useTeacherShellContext } from '../context/TeacherShellContext';
import '../styles/teacher-workspace.css';

const PASSTHROUGH_STYLE: React.CSSProperties = { display: 'contents' };

const TeacherShellFrame: React.FC = () => {
    const shell = useTeacherShellContext();
    const { user, profile, logout } = useAuth();
    const { navigateTo } = useNavigation(profile?.role === 'super_admin' ? 'admin' : 'teacher');
    const config = shell?.headerConfig ?? null;

    const handleDefaultLogout = useCallback(async () => {
        try {
            await logout();
            navigateTo('LOGIN_PAGE', undefined, { reason: 'teacher_shell_sign_out', replace: true });
        } catch {
            toast.error('Could not sign out. Please try again.');
        }
    }, [logout, navigateTo]);

    const handleLogout = useCallback(() => {
        if (config?.onLogout && shell?.invokeLogout) {
            return shell.invokeLogout();
        }
        return handleDefaultLogout();
    }, [config?.onLogout, shell, handleDefaultLogout]);

    const displayName = profile?.displayName || user?.displayName || user?.email || 'Teacher';
    const userRole = profile?.role === 'super_admin' ? 'super_admin' : 'teacher';
    const viewportClasses = config
        ? ['teacher-workspace-viewport', config.viewportClassName].filter(Boolean).join(' ')
        : undefined;
    const layoutClasses = config
        ? ['teacher-workspace-layout', config.layoutClassName].filter(Boolean).join(' ')
        : undefined;

    // Keep <Outlet /> at a constant tree depth so toggling between migrated workspace pages
    // and unmigrated/studio pages never unmounts and remounts active route children.
    return (
        <div
            className={viewportClasses}
            style={config ? undefined : PASSTHROUGH_STYLE}
            ref={config ? shell?.viewportRef : undefined}
        >
            {config?.skipHref && (
                <a className="teacher-workspace-skip" href={config.skipHref}>
                    {config.skipLabel ?? 'Skip to workspace content'}
                </a>
            )}
            <div
                className={layoutClasses}
                style={config ? undefined : PASSTHROUGH_STYLE}
                {...(config?.layoutAttrs ?? {})}
            >
                {config && (
                    <TeacherHeader
                        presentation="workspace"
                        workspaceRoute={config.route}
                        pageTitle={config.pageTitle}
                        documentTitle={config.documentTitle}
                        dateLabel={config.dateLabel}
                        breadcrumbs={config.breadcrumbs}
                        userId={user?.uid}
                        userRole={userRole}
                        userDisplayName={displayName}
                        userEmail={profile?.email || user?.email || undefined}
                        userAvatarUrl={profile?.avatarUrl || profile?.photoURL || user?.photoURL || undefined}
                        onLogout={handleLogout}
                        onWorkspaceAction={shell?.invokeWorkspaceAction}
                        beforeNavigate={shell?.runNavigationGuard}
                    />
                )}
                <Suspense
                    fallback={
                        <div className="teacher-workspace-route-loading" aria-live="polite">
                            <TeacherStateBlock variant="loading" title="Loading workspace…" />
                        </div>
                    }
                >
                    <Outlet />
                </Suspense>
            </div>
        </div>
    );
};

export default function TeacherShellRoute() {
    return (
        <TeacherShellProvider>
            <TeacherShellFrame />
        </TeacherShellProvider>
    );
}
