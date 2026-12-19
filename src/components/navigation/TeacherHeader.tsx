/**
 * TeacherHeader Component
 *
 * Unified header component for all teacher pages combining:
 * - Left section: Back button + Page Title
 * - Center section: TeacherNavigation (navigation buttons) - desktop only
 * - Right section: NotificationBell + Logout (desktop) / Hamburger menu (mobile)
 * - Bottom section: Breadcrumbs (displayed below header)
 *
 * Responsive Behavior:
 * - Desktop (>768px): Full navigation bar with buttons
 * - Mobile (≤768px): Hamburger menu with slide-in drawer
 *
 * This component provides consistent navigation across all teacher pages.
 */

import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../modern';
import { TeacherNavigation } from './TeacherNavigation';
import { Breadcrumbs } from './Breadcrumbs';
import { MobileMenu, HamburgerButton } from './MobileMenu';
import { useNavigationContext } from '../../hooks/useNavigationContext';
import { NotificationBell, type NotificationBellHandle } from '../notifications/NotificationBell';
import { ROUTES, type RouteName } from '../../constants/routes';
import { useDocumentTitle, useScreenSize } from '../../core/platform';
import { TeacherWorkspaceHeader } from './TeacherWorkspaceHeader';
import type { TeacherBreadcrumbItem, TeacherNavigationGuard } from '../../context/TeacherShellContext';
import { reportingService } from '../../services/reportingService';
import { FEATURE_IDS } from '../../config/featureRegistry';

export interface TeacherHeaderProps {
    /** Opt-in presentation for migrated workspace pages; existing pages retain their current chrome. */
    presentation?: 'current' | 'workspace';
    dateLabel?: string;
    workspaceRoute?: RouteName;
    documentTitle?: string;
    breadcrumbs?: readonly TeacherBreadcrumbItem[];
    beforeNavigate?: TeacherNavigationGuard;
    onWorkspaceAction?: (action: string, metadata?: Record<string, unknown>) => void;
    /** Page title to display */
    pageTitle: string;
    /** Current user ID for notifications */
    userId?: string;
    /** User role for conditional navigation */
    userRole?: 'teacher' | 'super_admin';
    /** Teacher display name shown in profile trigger */
    userDisplayName?: string;
    /** Teacher email shown in profile menu */
    userEmail?: string;
    /** Teacher avatar URL shown in profile trigger */
    userAvatarUrl?: string;
    /** Callback when logout is clicked */
    onLogout: () => void;
    /** Hide back button even if not on root (optional override) */
    hideBackButton?: boolean;
    /** Hide navigation buttons (useful for specific pages) */
    hideNavigation?: boolean;
    /** Hide breadcrumbs (optional override) */
    hideBreadcrumbs?: boolean;
}

/**
 * TeacherHeader Component
 *
 * @example
 * <TeacherHeader
 *   pageTitle="Classes"
 *   userId={currentUser.id}
 *   onLogout={handleLogout}
 * />
 */
export const TeacherHeader: React.FC<TeacherHeaderProps> = ({
    pageTitle,
    userId,
    userRole = 'teacher',
    userDisplayName,
    userEmail,
    userAvatarUrl,
    onLogout,
    hideBackButton = false,
    hideNavigation = false,
    hideBreadcrumbs = false,
    presentation = 'current',
    dateLabel,
    workspaceRoute,
    documentTitle,
    breadcrumbs,
    beforeNavigate,
    onWorkspaceAction,
}) => {
    const navigate = useNavigate();
    const { isRoot, navigateToParent, breadcrumbs: contextBreadcrumbs } = useNavigationContext();
    const { width } = useScreenSize();
    useDocumentTitle(documentTitle ?? (presentation === 'workspace' && (workspaceRoute ?? 'TEACHER_HOME') === 'TEACHER_HOME' ? 'Home' : pageTitle));

    const useMobileDrawerNavigation = width <= 768;
    const shouldUseCompactNavigation = width < 1280;
    const mobileControlsRef = useRef<HTMLDivElement>(null);
    const notificationBellRef = useRef<NotificationBellHandle>(null);
    const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

    // Show back button if not on root and not hidden
    const showBackButton = !isRoot && !hideBackButton;

    // Convert breadcrumbs from navigation context to breadcrumb component format
    const breadcrumbItems = contextBreadcrumbs.map((item, index) => ({
        label: item.label,
        path: index < contextBreadcrumbs.length - 1 ? item.path : undefined,
        isActive: index === contextBreadcrumbs.length - 1,
    }));

    const handleNavigate = (route: string, _reason: string) => {
        if (route === ROUTES.TEACHER_HOME) reportingService.trackAction(FEATURE_IDS.teacherHome, 'openWorkspace', { destination: 'TEACHER_HOME', source: 'teacher_header' });
        navigate(route);
    };

    // Mobile menu items
    const mobileMenuItems = [
        { id: 'home', label: 'Home', onClick: () => handleNavigate(ROUTES.TEACHER_HOME, 'nav_to_home'), isActive: false },
        { id: 'materials', label: 'Materials', icon: '📚', onClick: () => navigate(ROUTES.TEACHER_MATERIALS), isActive: false },
        { id: 'classes', label: 'Classes', icon: '🏫', onClick: () => navigate(ROUTES.TEACHER_CLASSES), isActive: false },
        { id: 'courses', label: 'Courses', icon: '📖', onClick: () => navigate(ROUTES.TEACHER_COURSES), isActive: false },
        { id: 'homework', label: 'Homework', icon: '📋', onClick: () => navigate(ROUTES.TEACHER_HOMEWORK), isActive: false },
        { id: 'grading', label: 'Grading', icon: '📝', onClick: () => navigate(ROUTES.TEACHER_GRADING), isActive: false },
        { id: 'students', label: 'Students', icon: '👥', onClick: () => navigate(ROUTES.TEACHER_STUDENTS), isActive: false },
        ...(userId ? [{ id: 'notification-history', label: 'Notification history', onClick: () => notificationBellRef.current?.openHistory(mobileControlsRef.current?.querySelector<HTMLButtonElement>('[aria-label="Toggle menu"]') ?? undefined), isActive: false }] : []),
    ];

    if (presentation === 'workspace') return <TeacherWorkspaceHeader pageTitle={pageTitle} userId={userId}
        workspaceRoute={workspaceRoute}
        documentTitle={documentTitle}
        breadcrumbs={breadcrumbs}
        beforeNavigate={beforeNavigate}
        userRole={userRole} userDisplayName={userDisplayName} userEmail={userEmail} userAvatarUrl={userAvatarUrl}
        onLogout={onLogout} dateLabel={dateLabel} onWorkspaceAction={onWorkspaceAction} />;

    return (
        <div
            style={{
                display: 'flex',
                flexDirection: 'column',
                background: 'rgba(255, 255, 255, 0.95)',
                borderBottom: '1px solid rgba(203, 213, 225, 0.3)',
                boxShadow: '0 1px 3px rgba(0, 0, 0, 0.05)',
            }}
        >
            {/* Main Header Bar */}
            <div
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '0.55rem 1rem',
                    gap: '0.75rem',
                }}
            >
                {/* Left Section: Back Button + Page Title */}
                <div
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.75rem',
                        minWidth: '0', // Allow flex shrinking
                    }}
                >
                    {showBackButton && (
                        <Button
                            variant="glass"
                            onClick={navigateToParent}
                            style={{
                                padding: '0.4rem 0.75rem',
                                fontSize: '0.8125rem',
                                flexShrink: 0,
                            }}
                        >
                            ← Back
                        </Button>
                    )}

                    <h1
                        style={{
                            margin: 0,
                            fontSize: useMobileDrawerNavigation ? '1.0625rem' : '1.25rem',
                            fontWeight: '700',
                            color: '#1e293b',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                        }}
                    >
                        {pageTitle}
                    </h1>
                </div>

                {/* Desktop: Full Navigation */}
                {!hideNavigation && !useMobileDrawerNavigation && (
                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            flex: 1,
                            justifyContent: 'flex-end',
                            minWidth: 0,
                        }}
                    >
                        <TeacherNavigation
                            userId={userId}
                            userRole={userRole}
                            userDisplayName={userDisplayName}
                            userEmail={userEmail}
                            userAvatarUrl={userAvatarUrl}
                            onNavigate={handleNavigate}
                            onLogout={onLogout}
                            compact={shouldUseCompactNavigation}
                        />
                    </div>
                )}

                {/* Mobile: Hamburger Menu */}
                {!hideNavigation && useMobileDrawerNavigation && (
                    <div ref={mobileControlsRef} style={{ display: 'flex', alignItems: 'center' }}>
                        {userId && (
                            <NotificationBell
                                ref={notificationBellRef}
                                userId={userId}
                                role={userRole === 'super_admin' ? 'admin' : 'teacher'}
                                hideTrigger
                                onNavigateToSettings={() => handleNavigate(`${ROUTES.PROFILE}#alert-preferences`, 'teacher_notification_settings')}
                            />
                        )}
                        <HamburgerButton
                            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                            isOpen={mobileMenuOpen}
                        />
                    </div>
                )}
            </div>

            {/* Breadcrumbs Section */}
            {!hideBreadcrumbs && breadcrumbItems.length > 1 && (
                <Breadcrumbs
                    items={breadcrumbItems}
                    condensed={useMobileDrawerNavigation}
                />
            )}

            {/* Mobile Menu Drawer */}
            {useMobileDrawerNavigation && (
                <MobileMenu
                    isOpen={mobileMenuOpen}
                    onClose={() => setMobileMenuOpen(false)}
                    items={mobileMenuItems}
                    onLogout={onLogout}
                    userRole={userRole}
                />
            )}
        </div>
    );
};

export default TeacherHeader;
