import React from 'react';
import {
    IconBook,
    IconChartBar,
    IconChevronLeft,
    IconChevronRight,
    IconDeviceGamepad2,
    IconFileText,
    IconLayoutDashboard,
    IconLogout,
    IconSchool,
    IconSettings,
    IconShieldCheck,
    IconUsers,
} from '@tabler/icons-react';
import '../admin/admin-warm-matte.css';

export interface AdminSidebarProps {
    currentPage: string;
    onNavigate: (page: string) => void;
    onLogout: () => void;
    collapsed?: boolean;
    onToggleCollapse?: () => void;
    embedded?: boolean;
}

interface NavItem {
    id: string;
    label: string;
    icon: React.ReactNode;
}

interface NavSection {
    title: string;
    items: NavItem[];
}

const NAV_SECTIONS: NavSection[] = [
    {
        title: 'Overview',
        items: [
            { id: 'dashboard', label: 'Dashboard', icon: <IconLayoutDashboard size={18} stroke={1.8} aria-hidden="true" /> },
        ],
    },
    {
        title: 'Content',
        items: [
            { id: 'materials', label: 'Materials', icon: <IconFileText size={18} stroke={1.8} aria-hidden="true" /> },
        ],
    },
    {
        title: 'Management',
        items: [
            { id: 'users', label: 'Users', icon: <IconUsers size={18} stroke={1.8} aria-hidden="true" /> },
            { id: 'courses', label: 'Courses', icon: <IconBook size={18} stroke={1.8} aria-hidden="true" /> },
            { id: 'classes', label: 'Classes', icon: <IconSchool size={18} stroke={1.8} aria-hidden="true" /> },
        ],
    },
    {
        title: 'Activity',
        items: [
            { id: 'sessions', label: 'Sessions', icon: <IconDeviceGamepad2 size={18} stroke={1.8} aria-hidden="true" /> },
        ],
    },
    {
        title: 'System',
        items: [
            { id: 'settings', label: 'Settings', icon: <IconSettings size={18} stroke={1.8} aria-hidden="true" /> },
            { id: 'backup', label: 'Backup & Recovery', icon: <IconShieldCheck size={18} stroke={1.8} aria-hidden="true" /> },
            { id: 'reports', label: 'Reports', icon: <IconChartBar size={18} stroke={1.8} aria-hidden="true" /> },
        ],
    },
];

/**
 * AdminSidebar - Left navigation sidebar for admin workspace
 *
 * Warm-Matte Teacher-View-aligned sidebar:
 * - Matte cream surface (#FFFEFA) with whisper border (#E7E3D8)
 * - Forest Sage active highlight (#E7F0E4 bg / #3F6A58 ink)
 * - Botanical Charcoal Georgia serif brand heading (#384A3B)
 * - Clean @tabler/icons-react SVG iconography (zero emoji)
 */
export const AdminSidebar: React.FC<AdminSidebarProps> = ({
    currentPage,
    onNavigate,
    onLogout,
    collapsed = false,
    onToggleCollapse,
    embedded = false,
}) => {
    const sidebarWidth = collapsed ? '64px' : '240px';

    return (
        <aside
            className="admin-wm-root"
            aria-label="Admin sidebar"
            style={{
                position: embedded ? 'relative' : 'fixed',
                left: embedded ? undefined : 0,
                top: embedded ? undefined : 0,
                height: embedded ? '100%' : '100dvh',
                width: embedded ? '100%' : sidebarWidth,
                background: 'var(--admin-surface, #fffefa)',
                borderRight: embedded ? 'none' : '1px solid var(--admin-border, #e7e3d8)',
                display: 'flex',
                flexDirection: 'column',
                transition: 'width 0.2s ease',
                zIndex: embedded ? undefined : 1000,
                boxSizing: 'border-box',
            }}
        >
            {/* Brand Header */}
            <div
                style={{
                    padding: collapsed ? '0.95rem 0.5rem' : '1.15rem 1rem',
                    borderBottom: '1px solid var(--admin-border-soft, #efece3)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: collapsed ? 'center' : 'space-between',
                    minHeight: '64px',
                    boxSizing: 'border-box',
                }}
            >
                {!collapsed && (
                    <div
                        className="admin-wm-heading"
                        style={{
                            fontSize: '1.375rem',
                            lineHeight: 1.2,
                        }}
                    >
                        Admin
                    </div>
                )}
                {onToggleCollapse && (
                    <button
                        type="button"
                        className="admin-wm-icon-btn"
                        onClick={onToggleCollapse}
                        title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                    >
                        {collapsed ? (
                            <IconChevronRight size={18} stroke={1.8} aria-hidden="true" />
                        ) : (
                            <IconChevronLeft size={18} stroke={1.8} aria-hidden="true" />
                        )}
                    </button>
                )}
            </div>

            {/* Navigation Sections */}
            <nav
                aria-label="Admin sections"
                style={{
                    flex: 1,
                    overflowY: 'auto',
                    overflowX: 'hidden',
                    padding: collapsed ? '0.65rem 0.35rem' : '1rem 0.65rem',
                }}
            >
                {NAV_SECTIONS.map((section, sectionIndex) => (
                    <div key={section.title} style={{ marginBottom: '1.25rem' }}>
                        {!collapsed && (
                            <div
                                style={{
                                    fontSize: '0.6875rem',
                                    fontWeight: 700,
                                    color: 'var(--admin-dim, #77786d)',
                                    textTransform: 'uppercase',
                                    letterSpacing: '0.06em',
                                    padding: '0 0.65rem',
                                    marginBottom: '0.4rem',
                                }}
                            >
                                {section.title}
                            </div>
                        )}

                        {collapsed && sectionIndex > 0 && (
                            <div
                                style={{
                                    height: '1px',
                                    background: 'var(--admin-border-soft, #efece3)',
                                    margin: '0.45rem 0.45rem 0.85rem',
                                }}
                            />
                        )}

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                            {section.items.map((item) => {
                                const isActive = currentPage === item.id;
                                return (
                                    <button
                                        key={item.id}
                                        type="button"
                                        onClick={() => onNavigate(item.id)}
                                        aria-current={isActive ? 'page' : undefined}
                                        aria-label={collapsed ? item.label : undefined}
                                        title={collapsed ? item.label : undefined}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '0.65rem',
                                            minHeight: '44px',
                                            padding: collapsed ? '0.5rem' : '0.5rem 0.75rem',
                                            background: isActive
                                                ? 'var(--admin-accent-soft, #e7f0e4)'
                                                : 'transparent',
                                            border: isActive
                                                ? '1px solid #d1e2cd'
                                                : '1px solid transparent',
                                            borderRadius: '8px',
                                            cursor: 'pointer',
                                            transition: 'background-color 140ms ease, color 140ms ease',
                                            fontSize: '0.875rem',
                                            fontWeight: isActive ? 600 : 500,
                                            color: isActive
                                                ? 'var(--admin-accent, #3f6a58)'
                                                : 'var(--admin-muted, #63685e)',
                                            width: '100%',
                                            textAlign: 'left',
                                            justifyContent: collapsed ? 'center' : 'flex-start',
                                            fontFamily: 'inherit',
                                        }}
                                        onMouseEnter={(e) => {
                                            if (!isActive) {
                                                e.currentTarget.style.background = 'var(--admin-subtle, #f3f1ea)';
                                                e.currentTarget.style.color = 'var(--admin-ink, #2f3831)';
                                            }
                                        }}
                                        onMouseLeave={(e) => {
                                            if (!isActive) {
                                                e.currentTarget.style.background = 'transparent';
                                                e.currentTarget.style.color = 'var(--admin-muted, #63685e)';
                                            }
                                        }}
                                    >
                                        <span
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                flexShrink: 0,
                                            }}
                                        >
                                            {item.icon}
                                        </span>
                                        {!collapsed && <span>{item.label}</span>}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                ))}
            </nav>

            {/* Logout Section */}
            <div
                style={{
                    padding: collapsed ? '0.75rem 0.4rem' : '0.85rem 0.75rem',
                    borderTop: '1px solid var(--admin-border-soft, #efece3)',
                }}
            >
                <button
                    type="button"
                    className="admin-wm-btn admin-wm-btn--subtle"
                    onClick={onLogout}
                    aria-label={collapsed ? 'Logout' : undefined}
                    title={collapsed ? 'Logout' : undefined}
                    style={{
                        width: '100%',
                        minHeight: '44px',
                        justifyContent: collapsed ? 'center' : 'flex-start',
                        padding: collapsed ? '0.5rem' : '0.5rem 0.75rem',
                    }}
                >
                    <IconLogout size={18} stroke={1.8} aria-hidden="true" />
                    {!collapsed && <span>Logout</span>}
                </button>
            </div>
        </aside>
    );
};
