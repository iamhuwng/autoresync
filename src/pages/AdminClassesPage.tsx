/**
 * AdminClassesPage
 *
 * Super admin page for managing all classes in the system.
 * Provides a comprehensive view of all classes across all teachers.
 *
 * Route: /admin/classes
 * Allowed Roles: super_admin only
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    IconSearch,
    IconTrash,
    IconExternalLink,
    IconDotsVertical,
    IconUsers,
} from '@tabler/icons-react';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { AdminLayout } from '../components/navigation';
import { deleteClass, getClasses } from '../services/classManager';
import { toast } from '../components/modern/ToastNotification';
import { TeacherConfirmDialog } from '../components/teacher-ui/TeacherConfirmDialog';
import type { ClassSummary } from '../types/class.types';
import '../components/admin/admin-warm-matte.css';

interface ClassRowActionMenuProps {
    cls: ClassSummary;
    onViewDetails: (cls: ClassSummary) => void;
    onDelete: (cls: ClassSummary) => void;
}

const ClassRowActionMenu: React.FC<ClassRowActionMenuProps> = ({
    cls,
    onViewDetails,
    onDelete,
}) => {
    const [open, setOpen] = useState(false);
    const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null);
    const containerRef = useRef<HTMLDivElement | null>(null);
    const triggerRef = useRef<HTMLButtonElement | null>(null);

    const closeMenu = useCallback((restoreFocus = false) => {
        setOpen(false);
        if (restoreFocus) {
            triggerRef.current?.focus();
        }
    }, []);

    const computePosition = useCallback(() => {
        const trigger = triggerRef.current;
        if (!trigger) return;
        const rect = trigger.getBoundingClientRect();
        const viewportHeight = window.innerHeight || 800;
        const viewportWidth = window.innerWidth || 1280;
        const estimatedHeight = 120;
        const spaceBelow = viewportHeight - rect.bottom;
        const top =
            spaceBelow < estimatedHeight && rect.top > estimatedHeight
                ? Math.max(8, rect.top - estimatedHeight - 4)
                : Math.min(viewportHeight - 48, rect.bottom + 4);
        const right = Math.max(8, viewportWidth - rect.right);
        setMenuPos({ top, right });
    }, []);

    useEffect(() => {
        if (!open) return undefined;

        computePosition();

        const handlePointerDown = (event: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
                closeMenu(false);
            }
        };

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                closeMenu(true);
            }
        };

        const handleViewportChange = () => computePosition();

        document.addEventListener('mousedown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);
        window.addEventListener('resize', handleViewportChange);
        window.addEventListener('scroll', handleViewportChange, true);

        return () => {
            document.removeEventListener('mousedown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('resize', handleViewportChange);
            window.removeEventListener('scroll', handleViewportChange, true);
        };
    }, [open, closeMenu, computePosition]);

    const handleToggle = () => {
        if (open) {
            closeMenu(false);
        } else {
            computePosition();
            setOpen(true);
        }
    };

    return (
        <div className="admin-wm-menu" ref={containerRef}>
            <button
                ref={triggerRef}
                type="button"
                className="admin-wm-icon-btn"
                aria-label={`More actions for ${cls.name}`}
                aria-haspopup="menu"
                aria-expanded={open}
                title="More actions"
                onClick={handleToggle}
            >
                <IconDotsVertical size={16} aria-hidden="true" />
            </button>

            {open && (
                <div
                    role="menu"
                    aria-label={`Actions for ${cls.name}`}
                    className="admin-wm-menu-dropdown"
                    style={
                        menuPos && (menuPos.top > 0 || menuPos.right > 0)
                            ? {
                                  position: 'fixed',
                                  top: menuPos.top,
                                  right: menuPos.right,
                                  maxHeight: 'calc(100dvh - 16px)',
                                  overflowY: 'auto',
                              }
                            : undefined
                    }
                >
                    <button
                        type="button"
                        role="menuitem"
                        className="admin-wm-menu-item"
                        onClick={() => {
                            closeMenu(false);
                            onViewDetails(cls);
                        }}
                    >
                        <IconExternalLink size={15} aria-hidden="true" />
                        <span>View Details</span>
                    </button>
                    <div className="admin-wm-menu-divider" role="separator" />
                    <button
                        type="button"
                        role="menuitem"
                        className="admin-wm-menu-item admin-wm-menu-item--danger"
                        onClick={() => {
                            closeMenu(false);
                            onDelete(cls);
                        }}
                    >
                        <IconTrash size={15} aria-hidden="true" />
                        <span>Delete Class</span>
                    </button>
                </div>
            )}
        </div>
    );
};

const AdminClassesPage: React.FC = () => {
    const { profile, logout } = useAuth();
    const { navigateTo } = useNavigation('admin');

    // State
    const [classes, setClasses] = useState<ClassSummary[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [pendingDeleteClass, setPendingDeleteClass] = useState<ClassSummary | null>(null);
    const [deleting, setDeleting] = useState(false);

    // Role check
    const isSuperAdmin = profile?.role === 'super_admin';

    const loadData = useCallback(async () => {
        setLoading(true);
        try {
            const allClasses = await getClasses();
            setClasses(allClasses);
        } catch (error) {
            console.error('Error loading admin class data:', error);
            toast.error('Failed to load classes');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (isSuperAdmin) {
            void loadData();
        }
    }, [isSuperAdmin, loadData]);

    const handleLogout = async () => {
        await logout();
        navigateTo('LOGIN', {}, { reason: 'admin_logout', replace: true });
    };

    const handleSidebarNavigate = (page: string) => {
        const pageRoutes: Record<string, string> = {
            dashboard: 'ADMIN_DASHBOARD',
            materials: 'ADMIN_MATERIALS',
            users: 'ADMIN_USERS',
            courses: 'ADMIN_COURSES',
            classes: 'ADMIN_CLASSES',
            sessions: 'ADMIN_SESSIONS',
            settings: 'ADMIN_SETTINGS',
            backup: 'ADMIN_BACKUP',
            reports: 'ADMIN_REPORTS',
        };

        const route = pageRoutes[page];
        if (route) {
            navigateTo(route as any, {}, { reason: `admin_nav_${page}` });
        }
    };

    const handleConfirmDeleteClass = async () => {
        if (!pendingDeleteClass) return;
        const target = pendingDeleteClass;
        setDeleting(true);
        try {
            const deleted = await deleteClass(target.id);
            if (deleted) {
                toast.success(`Removed class "${target.name}".`);
                setPendingDeleteClass(null);
                await loadData();
            } else {
                toast.error(`Failed to remove class "${target.name}".`);
                setPendingDeleteClass(null);
            }
        } catch (error) {
            console.error('Error deleting class:', error);
            toast.error(`Failed to remove class "${target.name}".`);
            setPendingDeleteClass(null);
        } finally {
            setDeleting(false);
        }
    };

    const filteredClasses = useMemo(
        () =>
            classes.filter((cls) => {
                const query = searchTerm.toLowerCase();
                return (
                    cls.name.toLowerCase().includes(query) ||
                    cls.classCode.toLowerCase().includes(query)
                );
            }),
        [classes, searchTerm]
    );

    const totalStudents = useMemo(
        () => classes.reduce((sum, cls) => sum + (cls.studentCount || 0), 0),
        [classes]
    );

    const getStatusBadgeClass = (status: ClassSummary['status']): string => {
        if (status === 'active') return 'admin-wm-badge admin-wm-badge--sage';
        if (status === 'paused') return 'admin-wm-badge admin-wm-badge--warm';
        return 'admin-wm-badge';
    };

    if (!isSuperAdmin) {
        return (
            <div className="admin-wm-root admin-wm-page" style={{ padding: '2rem' }}>
                <div className="admin-wm-sheet admin-wm-empty" style={{ maxWidth: '480px', margin: '0 auto' }}>
                    <h2 className="admin-wm-heading" style={{ marginBottom: '8px' }}>
                        Access Denied
                    </h2>
                    <p className="admin-wm-muted" style={{ margin: 0 }}>
                        This page is only accessible to super administrators.
                    </p>
                </div>
            </div>
        );
    }

    return (
        <AdminLayout
            pageTitle="Class Management"
            currentPage="classes"
            onNavigate={handleSidebarNavigate}
            onLogout={handleLogout}
            userRole={profile?.role}
        >
            <div className="admin-wm-root" style={{ maxWidth: '1400px', margin: '0 auto' }}>
                <div className="admin-wm-stack">
                    {/* Filters */}
                    <div className="admin-wm-group admin-wm-group--between">
                        <div className="admin-wm-input-wrap" style={{ width: 'min(100%, 300px)' }}>
                            <span className="admin-wm-input-icon" aria-hidden="true">
                                <IconSearch size={15} />
                            </span>
                            <input
                                type="search"
                                className="admin-wm-input admin-wm-input--with-icon"
                                placeholder="Search classes..."
                                aria-label="Search classes"
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.currentTarget.value)}
                            />
                        </div>

                        <button
                            type="button"
                            className="admin-wm-btn admin-wm-btn--soft"
                            onClick={() => void loadData()}
                            disabled={loading}
                        >
                            Refresh List
                        </button>
                    </div>

                    {/* Summary Stats */}
                    {!loading && classes.length > 0 && (
                        <div className="admin-wm-group">
                            <span className="admin-wm-badge admin-wm-badge--blue">
                                {classes.length} Total Classes
                            </span>
                            <span className="admin-wm-badge admin-wm-badge--sage">
                                {totalStudents} Total Students
                            </span>
                        </div>
                    )}

                    {/* Table */}
                    {loading ? (
                        <div className="admin-wm-sheet admin-wm-empty" role="status">
                            <span className="admin-wm-spinner" aria-hidden="true" />
                            <div className="admin-wm-muted" style={{ marginTop: '10px' }}>
                                Loading classes...
                            </div>
                        </div>
                    ) : filteredClasses.length === 0 ? (
                        <div className="admin-wm-sheet admin-wm-empty">
                            No classes found matching criteria
                        </div>
                    ) : (
                        <div className="admin-wm-table-wrap">
                            <table className="admin-wm-table">
                                <thead>
                                    <tr>
                                        <th>Class Name / Code</th>
                                        <th>Status</th>
                                        <th>Students</th>
                                        <th>Created</th>
                                        <th style={{ textAlign: 'right' }}>Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredClasses.map((cls) => (
                                        <tr key={cls.id}>
                                            <td>
                                                <div className="admin-wm-stack" style={{ gap: '4px' }}>
                                                    <span style={{ fontWeight: 600 }}>{cls.name}</span>
                                                    <span>
                                                        <span className="admin-wm-badge">{cls.classCode}</span>
                                                    </span>
                                                </div>
                                            </td>
                                            <td>
                                                <span className={getStatusBadgeClass(cls.status)}>
                                                    {cls.status}
                                                </span>
                                            </td>
                                            <td>
                                                <span className="admin-wm-badge admin-wm-badge--sage">
                                                    <IconUsers size={12} aria-hidden="true" />
                                                    <span>{cls.studentCount || 0}</span>
                                                </span>
                                            </td>
                                            <td>
                                                <span className="admin-wm-muted">
                                                    {cls.createdAt
                                                        ? new Date(cls.createdAt).toLocaleDateString('vi-VN', {
                                                              timeZone: 'Asia/Ho_Chi_Minh',
                                                          })
                                                        : 'N/A'}
                                                </span>
                                            </td>
                                            <td>
                                                <div
                                                    className="admin-wm-group admin-wm-group--end admin-wm-group--nowrap"
                                                    style={{ gap: '4px' }}
                                                >
                                                    <button
                                                        type="button"
                                                        className="admin-wm-icon-btn admin-wm-icon-btn--accent"
                                                        aria-label={`View details for ${cls.name}`}
                                                        title="View Details"
                                                        onClick={() =>
                                                            navigateTo('TEACHER_CLASS_DETAIL', {
                                                                classId: cls.id,
                                                            })
                                                        }
                                                    >
                                                        <IconExternalLink size={16} aria-hidden="true" />
                                                    </button>
                                                    <ClassRowActionMenu
                                                        cls={cls}
                                                        onViewDetails={(target) =>
                                                            navigateTo('TEACHER_CLASS_DETAIL', {
                                                                classId: target.id,
                                                            })
                                                        }
                                                        onDelete={setPendingDeleteClass}
                                                    />
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            </div>

            <TeacherConfirmDialog
                open={pendingDeleteClass !== null}
                title="Remove Class"
                message={`Remove class "${pendingDeleteClass?.name ?? ''}"? Enrolled students will lose access to this class.`}
                confirmLabel="Remove Class"
                cancelLabel="Cancel"
                tone="danger"
                busy={deleting}
                onConfirm={handleConfirmDeleteClass}
                onCancel={() => {
                    if (!deleting) setPendingDeleteClass(null);
                }}
            />
        </AdminLayout>
    );
};

export default AdminClassesPage;
