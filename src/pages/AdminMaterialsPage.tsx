/**
 * AdminMaterialsPage
 *
 * Super admin page for managing supported test materials in the system.
 * Provides full CRUD functionality including delete, edit, and toggle public/private.
 *
 * Route: /admin/materials
 * Allowed Roles: super_admin only
 */
import React, { useState, useEffect, useCallback, useId, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { useClipboard } from '../core/platform/hooks/useClipboard';
import { AdminLayout } from '../components/navigation';
import { NativeDialog } from '../components/assignment/NativeDialog';
import { TeacherConfirmDialog } from '../components/teacher-ui/TeacherConfirmDialog';
import { toast } from '../components/modern/ToastNotification';
import {
    IconSearch,
    IconPlus,
    IconEdit,
    IconTrash,
    IconPlayerPlay,
    IconDotsVertical,
    IconRefresh,
    IconFileText,
    IconWorld,
    IconLock,
    IconCopy,
    IconFilter,
} from '@tabler/icons-react';

// @ts-ignore - JS module without type declarations
import firebaseQueryOptimizer, { CacheTypes } from '../services/firebaseQueryOptimizer';
// @ts-ignore - JS module without type declarations
import { createSession } from '../services/sessionManager';
import { getClasses } from '../services/classManager';
// @ts-ignore - firebase.js doesn't have type declarations
import { deleteTestFromFirebase, updateTestInFirebase } from '../services/testStorage';

// Editor modal for editing tests (Track M3a seam — renders its own NativeModal overlay)
import TestEditor from '../components/TestEditor';
// Test Creation Modal for new test flow
import TestCreationModal from '../components/test-creation/TestCreationModal';
import '../components/admin/admin-warm-matte.css';

interface Material {
    id: string;
    title: string;
    description?: string;
    type: 'test';
    testType?: string;
    questionCount?: number;
    isPublic?: boolean;
    createdBy?: string;
    ownerId?: string;
    createdAt?: any;
    updatedAt?: any;
    metadata?: { title?: string; gradeLevel?: string; [key: string]: any };
}

interface ClassOption {
    id: string;
    name: string;
    classCode: string;
}

interface MaterialCardActionMenuProps {
    material: Material;
    onEdit: (material: Material) => void;
    onTogglePublic: (material: Material) => void;
    onDelete: (material: Material) => void;
}

const MaterialCardActionMenu: React.FC<MaterialCardActionMenuProps> = ({
    material,
    onEdit,
    onTogglePublic,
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
        const estimatedHeight = 160;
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
                aria-label={`More actions for ${material.title || 'Untitled'}`}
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
                    aria-label={`Actions for ${material.title || 'Untitled'}`}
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
                            onEdit(material);
                        }}
                    >
                        <IconEdit size={15} aria-hidden="true" />
                        <span>Edit</span>
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        className="admin-wm-menu-item"
                        onClick={() => {
                            closeMenu(false);
                            onTogglePublic(material);
                        }}
                    >
                        {material.isPublic ? (
                            <IconLock size={15} aria-hidden="true" />
                        ) : (
                            <IconWorld size={15} aria-hidden="true" />
                        )}
                        <span>{material.isPublic ? 'Make Private' : 'Make Public'}</span>
                    </button>
                    <div className="admin-wm-menu-divider" role="separator" />
                    <button
                        type="button"
                        role="menuitem"
                        className="admin-wm-menu-item admin-wm-menu-item--danger"
                        onClick={() => {
                            closeMenu(false);
                            onDelete(material);
                        }}
                    >
                        <IconTrash size={15} aria-hidden="true" />
                        <span>Delete</span>
                    </button>
                </div>
            )}
        </div>
    );
};

const AdminMaterialsPage: React.FC = () => {
    const { profile, logout, user } = useAuth();
    const { navigateTo } = useNavigation('admin');
    const { writeText } = useClipboard();
    const classSelectId = useId();

    // State
    const [tests, setTests] = useState<Material[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [activeTab, setActiveTab] = useState<'all' | 'tests'>('all');
    const [visibilityFilter, setVisibilityFilter] = useState<string>('all');
    const [classes, setClasses] = useState<ClassOption[]>([]);

    // Session start modal state
    const [sessionModal, setSessionModal] = useState<{
        open: boolean;
        material: Material | null;
        mode: 'test' | null;
    }>({ open: false, material: null, mode: null });
    const [selectedClassId, setSelectedClassId] = useState<string>('');
    const [startingSession, setStartingSession] = useState(false);

    // Delete confirmation modal state
    const [deleteModal, setDeleteModal] = useState<{
        open: boolean;
        material: Material | null;
    }>({ open: false, material: null });
    const [deleting, setDeleting] = useState(false);

    // Toggle public action state
    const [togglingPublic, setTogglingPublic] = useState<string | null>(null);

    // Edit modal states
    const [showEditTestModal, setShowEditTestModal] = useState(false);
    const [selectedTest, setSelectedTest] = useState<any>(null);

    // Test Creation Modal state
    const [showTestCreationModal, setShowTestCreationModal] = useState(false);

    const [searchParams, setSearchParams] = useSearchParams();
    const isSuperAdmin = profile?.role === 'super_admin';

    const loadData = useCallback(async () => {
        setLoading(true);
        try {
            // Always skip cache to ensure fresh data on load/refresh
            const [testsData, classesData] = await Promise.all([
                firebaseQueryOptimizer.getAllTests(true).catch(() => []),
                getClasses().catch(() => []),
            ]);

            setTests(
                testsData.map((t: any) => ({
                    ...t,
                    type: 'test' as const,
                    // Resolve THCS title from metadata.title
                    title:
                        (t.testType === 'THCS-THPT' ? t.metadata?.title || t.title : t.title) ||
                        'Untitled',
                    questionCount: t.questions?.length || 0,
                }))
            );

            setClasses(
                classesData.map((c: any) => ({
                    id: c.id,
                    name: c.name,
                    classCode: c.classCode,
                }))
            );
        } catch (error) {
            console.error('[AdminMaterials] Error loading data:', error);
            toast.error('Failed to load materials');
        } finally {
            setLoading(false);
        }
    }, []);

    // Load data
    useEffect(() => {
        if (isSuperAdmin) {
            void loadData();
        }
    }, [isSuperAdmin, loadData]);

    // Handle openCreateModal query param (for redirect from /teacher/test/create)
    useEffect(() => {
        if (searchParams.get('openCreateModal') === 'true') {
            setShowTestCreationModal(true);
            // Clear the query param after opening
            setSearchParams({}, { replace: true });
        }
    }, [searchParams, setSearchParams]);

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

    const handleStartSession = (material: Material, mode: 'test') => {
        setSessionModal({ open: true, material, mode });
        setSelectedClassId('');
    };

    const confirmStartSession = async () => {
        if (!sessionModal.material || !sessionModal.mode) return;

        setStartingSession(true);
        try {
            const result = await createSession(
                sessionModal.material.id,
                sessionModal.mode,
                selectedClassId || undefined
            );

            if (result.success && result.sessionCode) {
                toast.success(`Session started. Code: ${result.sessionCode}`);
                navigateTo('TEACHER_TEST_MONITOR', { sessionCode: result.sessionCode });
            } else {
                throw new Error(result.error || 'Failed to create session');
            }
        } catch (error: any) {
            console.error('[AdminMaterials] Error starting session:', error);
            toast.error(error?.message || 'Failed to start session');
        } finally {
            setStartingSession(false);
            setSessionModal({ open: false, material: null, mode: null });
        }
    };

    const handleCreateNew = () => {
        setShowTestCreationModal(true);
    };

    const handleTestCreationClose = () => {
        setShowTestCreationModal(false);
    };

    const handleEdit = (material: Material) => {
        const fullTest = tests.find((t) => t.id === material.id);
        if (fullTest) {
            setSelectedTest(fullTest);
            setShowEditTestModal(true);
        }
    };

    const handleCloseEditTestModal = () => {
        setShowEditTestModal(false);
        setSelectedTest(null);
        // Refresh data to get updated test
        void loadData();
    };

    const handleDeleteClick = (material: Material) => {
        setDeleteModal({ open: true, material });
    };

    const confirmDelete = async () => {
        if (!deleteModal.material) return;

        setDeleting(true);
        try {
            const material = deleteModal.material;
            const cacheType = CacheTypes.TEST;
            const result = await deleteTestFromFirebase(material.id);
            if (!result.success) {
                throw new Error(result.error || 'Failed to delete test');
            }

            toast.success(`Permanently deleted "${material.title}".`);

            // Invalidate cache
            firebaseQueryOptimizer.invalidateAll(cacheType);

            // Refresh the list
            await loadData();
        } catch (error: any) {
            console.error('[AdminMaterials] Error deleting material:', error);
            toast.error(error?.message || 'Failed to delete material');
        } finally {
            setDeleting(false);
            setDeleteModal({ open: false, material: null });
        }
    };

    const handleTogglePublic = async (material: Material) => {
        setTogglingPublic(material.id);
        try {
            const newIsPublic = !material.isPublic;
            const cacheType = CacheTypes.TEST;
            const result = await updateTestInFirebase(material.id, { isPublic: newIsPublic } as any);
            if (!result.success) {
                throw new Error(result.error || 'Failed to update test');
            }

            if (newIsPublic) {
                toast.success(`"${material.title}" is now public and visible to all teachers.`);
            } else {
                toast.info(`"${material.title}" is now private.`);
            }

            // Invalidate cache
            firebaseQueryOptimizer.invalidateAll(cacheType);

            // Refresh the list
            await loadData();
        } catch (error: any) {
            console.error('[AdminMaterials] Error toggling public:', error);
            toast.error(error?.message || 'Failed to update visibility');
        } finally {
            setTogglingPublic(null);
        }
    };

    const handleCopyId = async (event: React.MouseEvent, materialId: string) => {
        event.stopPropagation();
        const copied = await writeText(materialId);
        if (copied) {
            toast.success(`Copied "${materialId}" to clipboard.`);
        } else {
            toast.error('Failed to copy ID to clipboard');
        }
    };

    // ── Visibility filter helper (Task 6.6 / 6.7) ──────────────────────
    const applyVisibilityFilter = useCallback(
        (items: Material[]) => {
            if (visibilityFilter === 'public') {
                return items.filter((m) => m.isPublic === true);
            }
            if (visibilityFilter === 'my-content') {
                const uid = user?.uid || profile?.uid;
                return items.filter((m) => m.ownerId === uid || m.createdBy === uid);
            }
            return items; // 'all'
        },
        [visibilityFilter, user?.uid, profile?.uid]
    );

    // Filter materials (search + visibility)
    const filteredTests = useMemo(
        () =>
            applyVisibilityFilter(
                tests.filter((t) =>
                    (t.title || '').toLowerCase().includes(searchTerm.toLowerCase())
                )
            ),
        [applyVisibilityFilter, tests, searchTerm]
    );

    const allMaterials = useMemo(
        () =>
            [...filteredTests].sort((a, b) => {
                const dateA = a.updatedAt?.toDate?.() || a.createdAt?.toDate?.() || new Date(0);
                const dateB = b.updatedAt?.toDate?.() || b.createdAt?.toDate?.() || new Date(0);
                return dateB.getTime() - dateA.getTime();
            }),
        [filteredTests]
    );

    const displayMaterials = activeTab === 'tests' ? filteredTests : allMaterials;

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
            pageTitle="Materials"
            currentPage="materials"
            onNavigate={handleSidebarNavigate}
            onLogout={handleLogout}
            userRole={profile?.role}
        >
            <div className="admin-wm-root" style={{ maxWidth: '1400px', margin: '0 auto' }}>
                <div className="admin-wm-stack admin-wm-stack--lg">
                    {/* Header */}
                    <div className="admin-wm-group admin-wm-group--between">
                        <h1 className="admin-wm-heading" style={{ fontSize: '1.625rem' }}>
                            Materials Management
                        </h1>
                        <div className="admin-wm-group">
                            <button
                                type="button"
                                className="admin-wm-btn"
                                onClick={() => void loadData()}
                                disabled={loading}
                            >
                                <IconRefresh size={16} aria-hidden="true" />
                                <span>Refresh</span>
                            </button>
                            <button
                                type="button"
                                className="admin-wm-btn admin-wm-btn--primary"
                                onClick={handleCreateNew}
                            >
                                <IconPlus size={16} aria-hidden="true" />
                                <span>Create New Test</span>
                            </button>
                        </div>
                    </div>

                    {/* Search and Filters */}
                    <div className="admin-wm-group admin-wm-group--between">
                        <div className="admin-wm-group" style={{ flex: '1 1 auto' }}>
                            <div className="admin-wm-input-wrap" style={{ flex: '1 1 240px', maxWidth: '400px' }}>
                                <span className="admin-wm-input-icon" aria-hidden="true">
                                    <IconSearch size={16} />
                                </span>
                                <input
                                    type="search"
                                    className="admin-wm-input admin-wm-input--with-icon"
                                    placeholder="Search materials..."
                                    aria-label="Search materials"
                                    value={searchTerm}
                                    onChange={(e) => setSearchTerm(e.currentTarget.value)}
                                />
                            </div>

                            <div className="admin-wm-input-wrap" style={{ width: 'min(100%, 210px)' }}>
                                <span className="admin-wm-input-icon" aria-hidden="true">
                                    <IconFilter size={15} />
                                </span>
                                <select
                                    className="admin-wm-select admin-wm-input--with-icon"
                                    aria-label="Filter by visibility"
                                    value={visibilityFilter}
                                    onChange={(e) => setVisibilityFilter(e.currentTarget.value)}
                                >
                                    <option value="all">All Materials</option>
                                    <option value="public">Public Library</option>
                                    <option value="my-content">My Content</option>
                                </select>
                            </div>
                        </div>

                        <span className="admin-wm-badge admin-wm-badge--sage">
                            {filteredTests.length} Tests
                        </span>
                    </div>

                    {/* Tabs */}
                    <div className="admin-wm-tablist" role="tablist" aria-label="Material categories">
                        <button
                            type="button"
                            role="tab"
                            aria-selected={activeTab === 'all'}
                            className="admin-wm-tab"
                            onClick={() => setActiveTab('all')}
                        >
                            All ({allMaterials.length})
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={activeTab === 'tests'}
                            className="admin-wm-tab"
                            onClick={() => setActiveTab('tests')}
                        >
                            Tests ({filteredTests.length})
                        </button>
                    </div>

                    {loading ? (
                        <div className="admin-wm-sheet admin-wm-empty" role="status">
                            <span className="admin-wm-spinner" aria-hidden="true" />
                            <div className="admin-wm-muted" style={{ marginTop: '10px' }}>
                                Loading materials...
                            </div>
                        </div>
                    ) : displayMaterials.length === 0 ? (
                        <div className="admin-wm-sheet admin-wm-empty">
                            <IconFileText
                                size={42}
                                style={{ color: 'var(--admin-dim)', marginBottom: '12px' }}
                                aria-hidden="true"
                            />
                            <div className="admin-wm-section-title" style={{ marginBottom: '6px' }}>
                                No materials found
                            </div>
                            <div className="admin-wm-muted" style={{ marginBottom: '16px' }}>
                                {searchTerm
                                    ? 'Try adjusting your search or filter.'
                                    : 'Create your first material to get started.'}
                            </div>
                            {!searchTerm && (
                                <button
                                    type="button"
                                    className="admin-wm-btn admin-wm-btn--primary"
                                    onClick={handleCreateNew}
                                >
                                    <IconPlus size={16} aria-hidden="true" />
                                    <span>Create Material</span>
                                </button>
                            )}
                        </div>
                    ) : (
                        <div
                            style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 310px), 1fr))',
                                gap: '16px',
                            }}
                        >
                            {displayMaterials.map((material) => (
                                <article
                                    key={material.id}
                                    className="admin-wm-sheet admin-wm-stack"
                                    style={{ justifyContent: 'space-between' }}
                                >
                                    <div className="admin-wm-stack admin-wm-stack--sm">
                                        <div className="admin-wm-group admin-wm-group--between">
                                            <div className="admin-wm-group" style={{ gap: '6px' }}>
                                                <span className="admin-wm-badge admin-wm-badge--sage">
                                                    <IconFileText size={12} aria-hidden="true" />
                                                    <span>Test</span>
                                                </span>
                                                <button
                                                    type="button"
                                                    className={`admin-wm-icon-btn ${material.isPublic ? 'admin-wm-icon-btn--accent' : ''}`}
                                                    disabled={togglingPublic === material.id}
                                                    title={
                                                        material.isPublic
                                                            ? 'Public - Visible to all teachers'
                                                            : 'Private - Only visible to owner'
                                                    }
                                                    aria-label={
                                                        material.isPublic
                                                            ? `Make "${material.title}" private`
                                                            : `Make "${material.title}" public`
                                                    }
                                                    onClick={() => void handleTogglePublic(material)}
                                                >
                                                    {material.isPublic ? (
                                                        <IconWorld size={15} aria-hidden="true" />
                                                    ) : (
                                                        <IconLock size={15} aria-hidden="true" />
                                                    )}
                                                </button>
                                            </div>

                                            <MaterialCardActionMenu
                                                material={material}
                                                onEdit={handleEdit}
                                                onTogglePublic={(target) => void handleTogglePublic(target)}
                                                onDelete={handleDeleteClick}
                                            />
                                        </div>

                                        <h2
                                            className="admin-wm-section-title"
                                            title={material.title || 'Untitled'}
                                            style={{
                                                fontSize: '1.0625rem',
                                                display: '-webkit-box',
                                                WebkitLineClamp: 2,
                                                WebkitBoxOrient: 'vertical',
                                                overflow: 'hidden',
                                            }}
                                        >
                                            {material.title || 'Untitled'}
                                        </h2>

                                        {/* Material ID - Copyable for reference */}
                                        <div className="admin-wm-group admin-wm-group--nowrap" style={{ gap: '6px' }}>
                                            <code
                                                className="admin-wm-dim"
                                                style={{
                                                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                                                    overflow: 'hidden',
                                                    textOverflow: 'ellipsis',
                                                    whiteSpace: 'nowrap',
                                                }}
                                            >
                                                ID: {material.id}
                                            </code>
                                            <button
                                                type="button"
                                                className="admin-wm-icon-btn"
                                                style={{ width: '28px', height: '28px' }}
                                                title="Copy ID"
                                                aria-label={`Copy ID for ${material.title || 'Untitled'}`}
                                                onClick={(e) => void handleCopyId(e, material.id)}
                                            >
                                                <IconCopy size={13} aria-hidden="true" />
                                            </button>
                                        </div>

                                        {material.description && (
                                            <p
                                                className="admin-wm-muted"
                                                style={{
                                                    margin: 0,
                                                    display: '-webkit-box',
                                                    WebkitLineClamp: 2,
                                                    WebkitBoxOrient: 'vertical',
                                                    overflow: 'hidden',
                                                }}
                                            >
                                                {material.description}
                                            </p>
                                        )}

                                        <div className="admin-wm-group" style={{ gap: '6px', paddingTop: '4px' }}>
                                            <span className="admin-wm-badge">
                                                {material.questionCount || 0} questions
                                            </span>
                                            <span
                                                className={`admin-wm-badge ${material.isPublic ? 'admin-wm-badge--sage' : ''}`}
                                            >
                                                {material.isPublic ? (
                                                    <IconWorld size={11} aria-hidden="true" />
                                                ) : (
                                                    <IconLock size={11} aria-hidden="true" />
                                                )}
                                                <span>{material.isPublic ? 'Public' : 'Private'}</span>
                                            </span>
                                        </div>
                                    </div>

                                    <button
                                        type="button"
                                        className="admin-wm-btn admin-wm-btn--primary"
                                        style={{ width: '100%' }}
                                        onClick={() => handleStartSession(material, material.type)}
                                    >
                                        <IconPlayerPlay size={16} aria-hidden="true" />
                                        <span>Start Session</span>
                                    </button>
                                </article>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {/* Start Session Modal */}
            <NativeDialog
                opened={sessionModal.open}
                onClose={() => {
                    if (!startingSession) {
                        setSessionModal({ open: false, material: null, mode: null });
                    }
                }}
                title="Start Test Session"
                size="sm"
                busy={startingSession}
                footerEndAligned
                footer={
                    <div className="admin-wm-root admin-wm-group admin-wm-group--end">
                        <button
                            type="button"
                            className="admin-wm-btn"
                            disabled={startingSession}
                            onClick={() =>
                                setSessionModal({ open: false, material: null, mode: null })
                            }
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            className="admin-wm-btn admin-wm-btn--primary"
                            disabled={startingSession}
                            onClick={() => void confirmStartSession()}
                        >
                            {startingSession ? 'Starting...' : 'Start Session'}
                        </button>
                    </div>
                }
            >
                <div className="admin-wm-root admin-wm-stack">
                    <div className="admin-wm-muted">
                        Starting: <strong style={{ color: 'var(--admin-ink)' }}>{sessionModal.material?.title}</strong>
                    </div>

                    {classes.length > 0 && (
                        <div className="admin-wm-field">
                            <label htmlFor={classSelectId} className="admin-wm-label">
                                Assign to a class (optional)
                            </label>
                            <select
                                id={classSelectId}
                                className="admin-wm-select"
                                value={selectedClassId}
                                onChange={(e) => setSelectedClassId(e.currentTarget.value)}
                                disabled={startingSession}
                            >
                                <option value="">No class (open session)</option>
                                {classes.map((cls) => (
                                    <option key={cls.id} value={cls.id}>
                                        {cls.name} ({cls.classCode})
                                    </option>
                                ))}
                            </select>
                        </div>
                    )}
                </div>
            </NativeDialog>

            {/* Delete Confirmation Modal */}
            <TeacherConfirmDialog
                open={deleteModal.open}
                title="Delete Material"
                message={`Are you sure you want to delete "${deleteModal.material?.title ?? ''}"? This action cannot be undone and all associated data will be permanently removed.`}
                confirmLabel="Delete Permanently"
                cancelLabel="Cancel"
                tone="danger"
                busy={deleting}
                onConfirm={confirmDelete}
                onCancel={() => {
                    if (!deleting) {
                        setDeleteModal({ open: false, material: null });
                    }
                }}
            />

            {/* Test Editor Modal (Track M3a seam — TestEditor owns its NativeModal overlay) */}
            {selectedTest && (
                <TestEditor
                    show={showEditTestModal}
                    handleClose={handleCloseEditTestModal}
                    test={selectedTest}
                />
            )}

            {/* Test Creation Modal */}
            <TestCreationModal
                opened={showTestCreationModal}
                onClose={handleTestCreationClose}
            />
        </AdminLayout>
    );
};

export default AdminMaterialsPage;
