import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { IconMenu2, IconX } from '@tabler/icons-react';
import { AdminSidebar } from './AdminSidebar';
import { AdminTopBar } from './AdminTopBar';
import { Breadcrumbs } from './Breadcrumbs';
import { useNavigationContext } from '../../hooks/useNavigationContext';
import { useScreenSize } from '../../core/platform';
import { useOptionalAdminShell } from '../../context/AdminShellContext';
import '../admin/admin-warm-matte.css';

const FOCUSABLE_SELECTOR = [
    'a[href]',
    'area[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    'summary',
    '[tabindex]',
].join(', ');

function isElementVisibleForFocus(element: HTMLElement, boundary: HTMLElement): boolean {
    if (element.hasAttribute('disabled') || element.matches(':disabled, input[type="hidden"]')) {
        return false;
    }

    if (element.hasAttribute('hidden') || element.closest('[hidden], [inert], [aria-hidden="true"]')) {
        return false;
    }

    const tabIndexAttr = element.getAttribute('tabindex');
    if (tabIndexAttr !== null) {
        const parsed = Number.parseInt(tabIndexAttr, 10);
        if (Number.isNaN(parsed) || parsed < 0) {
            return false;
        }
    } else if (element.tabIndex < 0) {
        return false;
    }

    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        const elementStyle = window.getComputedStyle(element);
        if (elementStyle.visibility === 'hidden' || elementStyle.visibility === 'collapse') {
            return false;
        }

        let current: HTMLElement | null = element;
        while (current) {
            if (window.getComputedStyle(current).display === 'none') {
                return false;
            }
            if (current === boundary) {
                break;
            }
            current = current.parentElement;
        }
    }

    return true;
}

function getVisibleFocusableElements(container: HTMLElement): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (element) => isElementVisibleForFocus(element, container)
    );
}

export interface AdminLayoutProps {
    children: React.ReactNode;
    pageTitle: string;
    currentPage: string;
    onNavigate: (page: string) => void;
    onLogout: () => void;
    userRole?: string;
}

/**
 * AdminLayout - Complete Warm-Matte admin page wrapper
 *
 * Combines:
 * - AdminSidebar (fixed left navigation on desktop, accessible drawer on mobile)
 * - AdminTopBar (sticky matte bar with Georgia serif title & mobile drawer trigger)
 * - Breadcrumbs below top bar
 * - Main content area on Warm-Matte canvas (#FAF8F3)
 */
export const AdminLayout: React.FC<AdminLayoutProps> = ({
    children,
    pageTitle,
    currentPage,
    onNavigate,
    onLogout,
    userRole,
}) => {
    const adminShell = useOptionalAdminShell();
    const setShellPageTitle = adminShell?.setPageTitle;
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
    const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
    const { isMobile } = useScreenSize();
    const menuButtonRef = useRef<HTMLButtonElement | null>(null);
    const drawerRef = useRef<HTMLDivElement | null>(null);
    const drawerCloseButtonRef = useRef<HTMLButtonElement | null>(null);
    const mainShellRef = useRef<HTMLDivElement | null>(null);
    const wasDrawerOpenRef = useRef(false);
    const isMobileDrawerActive = !adminShell && isMobile && mobileDrawerOpen;

    useEffect(() => {
        if (setShellPageTitle && pageTitle) {
            setShellPageTitle(pageTitle);
        }
    }, [setShellPageTitle, pageTitle]);

    // Close mobile drawer automatically if viewport widens beyond mobile breakpoint.
    useEffect(() => {
        if (!isMobile && mobileDrawerOpen) {
            setMobileDrawerOpen(false);
        }
    }, [isMobile, mobileDrawerOpen]);

    // Blur focused background element before marking the background shell inert/aria-hidden,
    // and clear inert before focus restoration runs on close.
    useLayoutEffect(() => {
        const shell = mainShellRef.current as (HTMLDivElement & { inert?: boolean }) | null;
        if (!shell) return;

        if (isMobileDrawerActive) {
            const active = document.activeElement;
            if (active instanceof HTMLElement && shell.contains(active)) {
                active.blur();
            }
            shell.inert = true;
            shell.setAttribute('inert', '');
            shell.setAttribute('aria-hidden', 'true');
            return () => {
                shell.inert = false;
                shell.removeAttribute('inert');
                shell.removeAttribute('aria-hidden');
            };
        }

        shell.inert = false;
        shell.removeAttribute('inert');
        shell.removeAttribute('aria-hidden');
        return undefined;
    }, [isMobileDrawerActive]);

    // Handle initial drawer focus, Tab/Shift+Tab focus trapping, Escape dismissal, and focus restoration.
    useEffect(() => {
        if (isMobileDrawerActive) {
            wasDrawerOpenRef.current = true;
            const drawer = drawerRef.current;
            const initialFocusTarget =
                drawerCloseButtonRef.current ??
                (drawer ? getVisibleFocusableElements(drawer)[0] ?? drawer : null);
            initialFocusTarget?.focus();

            const handleKeyDown = (event: KeyboardEvent) => {
                if (event.defaultPrevented || event.isComposing) return;

                if (event.key === 'Escape') {
                    event.preventDefault();
                    setMobileDrawerOpen(false);
                    return;
                }

                if (event.key !== 'Tab') return;

                const activeDrawer = drawerRef.current;
                if (!activeDrawer) return;

                const focusables = getVisibleFocusableElements(activeDrawer);
                if (focusables.length === 0) {
                    event.preventDefault();
                    activeDrawer.focus();
                    return;
                }

                const first = focusables[0];
                const last = focusables[focusables.length - 1];
                const active =
                    document.activeElement instanceof HTMLElement
                        ? document.activeElement
                        : null;
                const currentIndex = active ? focusables.indexOf(active) : -1;

                if (event.shiftKey) {
                    if (currentIndex <= 0) {
                        event.preventDefault();
                        last.focus();
                    }
                } else if (currentIndex === -1 || currentIndex === focusables.length - 1) {
                    event.preventDefault();
                    first.focus();
                }
            };

            document.addEventListener('keydown', handleKeyDown);
            return () => document.removeEventListener('keydown', handleKeyDown);
        }

        if (wasDrawerOpenRef.current) {
            wasDrawerOpenRef.current = false;
            menuButtonRef.current?.focus();
        }
        return undefined;
    }, [isMobileDrawerActive]);

    const sidebarWidth = sidebarCollapsed ? 64 : 240;

    // Get breadcrumb items from navigation context
    const { breadcrumbs } = useNavigationContext();
    const showBreadcrumbs = Boolean(breadcrumbs && breadcrumbs.length > 1);

    // When mounted inside persistent AdminShellRoute, render content cleanly without duplicating shell chrome.
    if (adminShell) {
        return <div className="admin-wm-root">{children}</div>;
    }

    return (
        <div
            className="admin-wm-root admin-wm-page"
            style={{
                minHeight: '100dvh',
            }}
        >
            {/* Desktop: Fixed Sidebar */}
            {!isMobile && (
                <AdminSidebar
                    currentPage={currentPage}
                    onNavigate={onNavigate}
                    onLogout={onLogout}
                    collapsed={sidebarCollapsed}
                    onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
                />
            )}

            {/* Mobile: Accessible Drawer */}
            {isMobileDrawerActive && (
                <>
                    <div
                        style={{
                            position: 'fixed',
                            inset: 0,
                            background: 'rgba(47, 56, 49, 0.36)',
                            zIndex: 999,
                        }}
                        onClick={() => setMobileDrawerOpen(false)}
                        aria-hidden="true"
                    />
                    <div
                        ref={drawerRef}
                        role="dialog"
                        aria-modal="true"
                        aria-label="Admin navigation"
                        tabIndex={-1}
                        style={{
                            position: 'fixed',
                            top: 0,
                            left: 0,
                            bottom: 0,
                            width: '264px',
                            maxWidth: '85vw',
                            background: 'var(--admin-surface, #fffefa)',
                            borderRight: '1px solid var(--admin-border, #e7e3d8)',
                            boxShadow: '0 20px 44px rgba(47, 56, 49, 0.16)',
                            zIndex: 1000,
                            display: 'flex',
                            flexDirection: 'column',
                            overflow: 'hidden',
                        }}
                    >
                        <div
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'flex-end',
                                padding: '0.5rem 0.65rem 0',
                            }}
                        >
                            <button
                                ref={drawerCloseButtonRef}
                                type="button"
                                className="admin-wm-icon-btn"
                                onClick={() => setMobileDrawerOpen(false)}
                                aria-label="Close navigation"
                                style={{ minWidth: '44px', minHeight: '44px' }}
                            >
                                <IconX size={20} stroke={1.8} aria-hidden="true" />
                            </button>
                        </div>
                        <div style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
                            <AdminSidebar
                                currentPage={currentPage}
                                onNavigate={(page) => {
                                    onNavigate(page);
                                    setMobileDrawerOpen(false);
                                }}
                                onLogout={() => {
                                    onLogout();
                                    setMobileDrawerOpen(false);
                                }}
                                collapsed={false}
                                embedded
                            />
                        </div>
                    </div>
                </>
            )}

            {/* Main Content Area */}
            <div
                ref={mainShellRef}
                style={{
                    marginLeft: isMobile ? 0 : `${sidebarWidth}px`,
                    transition: 'margin-left 0.2s ease',
                    minHeight: '100dvh',
                    display: 'flex',
                    flexDirection: 'column',
                }}
            >
                {/* Sticky Top Bar */}
                <header
                    style={{
                        position: 'sticky',
                        top: 0,
                        zIndex: 100,
                        background: 'var(--admin-surface, #fffefa)',
                        borderBottom: '1px solid var(--admin-border, #e7e3d8)',
                    }}
                >
                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.75rem',
                            padding: isMobile ? '0.65rem 1rem' : '0.75rem 2rem',
                            minHeight: '64px',
                            boxSizing: 'border-box',
                        }}
                    >
                        {isMobile && (
                            <button
                                ref={menuButtonRef}
                                type="button"
                                className="admin-wm-icon-btn"
                                onClick={() => setMobileDrawerOpen((prev) => !prev)}
                                aria-label="Toggle menu"
                                aria-expanded={mobileDrawerOpen}
                                style={{ minWidth: '44px', minHeight: '44px' }}
                            >
                                {mobileDrawerOpen ? (
                                    <IconX size={20} stroke={1.8} aria-hidden="true" />
                                ) : (
                                    <IconMenu2 size={20} stroke={1.8} aria-hidden="true" />
                                )}
                            </button>
                        )}

                        <div style={{ flex: 1, minWidth: 0 }}>
                            <AdminTopBar
                                pageTitle={pageTitle}
                                userRole={userRole}
                            />
                        </div>
                    </div>
                </header>

                {/* Breadcrumbs */}
                {showBreadcrumbs && (
                    <div
                        style={{
                            background: 'var(--admin-subtle, #f3f1ea)',
                            borderBottom: '1px solid var(--admin-border-soft, #efece3)',
                        }}
                    >
                        <Breadcrumbs
                            items={breadcrumbs}
                            condensed={isMobile}
                            style={{
                                background: 'transparent',
                                borderBottom: 'none',
                                padding: isMobile ? '0.5rem 1rem' : '0.6rem 2rem',
                            }}
                        />
                    </div>
                )}

                {/* Main Content */}
                <main
                    style={{
                        flex: 1,
                        padding: isMobile ? '1rem' : '1.75rem 2rem',
                    }}
                >
                    {children}
                </main>
            </div>
        </div>
    );
};
