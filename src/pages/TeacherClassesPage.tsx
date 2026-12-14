import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    IconAlertTriangle,
    IconArchive,
    IconArchiveOff,
    IconArrowUpRight,
    IconBook2,
    IconClipboardList,
    IconCopy,
    IconPlayerPlay,
    IconPlus,
    IconRefresh,
    IconSearch,
    IconTrash,
    IconUsers,
    IconX,
} from '@tabler/icons-react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { useClipboard } from '../core/platform/hooks/useClipboard';
import { classManager, getTeacherClassesWithMembers } from '../services/classManager';
import type { ClassStatus, ClassSummary } from '../types/class.types';
import { LinkCourseModal } from '../components/course/LinkCourseModal';
import {
    WorkspaceLedgerLayout,
    TeacherMetricStrip,
    TeacherUnderlineTabs,
    TeacherStateBlock,
    TeacherConfirmDialog,
    createTeacherOriginState,
    readTeacherOriginState,
    toast,
    type TeacherBreadcrumbItem,
    type TeacherMetricItem,
    type TeacherUnderlineTabItem,
} from '../components/teacher-ui';
import { FEATURE_IDS } from '../config/featureRegistry';
import { CreateClassDialog } from './teacher-classes/CreateClassDialog';
import {
    classInitials,
    classStatusLabel,
    classStatusTone,
    formatVietnamDate,
} from './teacher-classes/classPresentation';
import './teacher-classes/TeacherClasses.css';

interface ClassLedgerRow extends ClassSummary {
    readonly pendingRequestCount: number;
    readonly activeStudentCount: number;
}

type StatusTab = 'all' | 'active' | 'paused' | 'archived';
type SortOption = 'newest' | 'pending' | 'students' | 'name';
type LifecycleAction = 'archive' | 'restore' | 'resume' | 'delete';

interface PendingLifecycleConfirmation {
    readonly row: ClassLedgerRow;
    readonly action: LifecycleAction;
}

const BREADCRUMBS: readonly TeacherBreadcrumbItem[] = [
    { label: 'Home', route: 'TEACHER_HOME' },
    { label: 'Classes' },
];

const VALID_TABS: readonly StatusTab[] = ['all', 'active', 'paused', 'archived'];
const VALID_SORTS: readonly SortOption[] = ['newest', 'pending', 'students', 'name'];

function parseInitialTab(tab?: string): StatusTab {
    return VALID_TABS.includes(tab as StatusTab) ? (tab as StatusTab) : 'all';
}

function parseInitialSort(sort?: string): SortOption {
    return VALID_SORTS.includes(sort as SortOption) ? (sort as SortOption) : 'newest';
}

const TeacherClassesPage: React.FC = () => {
    const location = useLocation();
    const restoredOrigin = useMemo(() => readTeacherOriginState(location.state), [location.state]);
    const viewportRef = useRef<HTMLDivElement | null>(null);
    const scrollRestoredRef = useRef(false);
    const requestIdRef = useRef(0);

    const { user, profile, loading: authLoading } = useAuth();
    const { navigateTo } = useNavigation('teacher');
    const { trackAction } = useFeatureTracking(FEATURE_IDS.classes);
    const { writeText } = useClipboard();

    const isSuperAdmin = profile?.role === 'super_admin';

    const [rows, setRows] = useState<ClassLedgerRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);

    const [statusTab, setStatusTab] = useState<StatusTab>(() => parseInitialTab(restoredOrigin?.tab));
    const [searchTerm, setSearchTerm] = useState(() => restoredOrigin?.search ?? '');
    const [sortBy, setSortBy] = useState<SortOption>(() => parseInitialSort(restoredOrigin?.filters?.sort));

    const [showCreateDialog, setShowCreateDialog] = useState(false);
    const [linkCourseClassId, setLinkCourseClassId] = useState<string | null>(null);
    const [pendingConfirm, setPendingConfirm] = useState<PendingLifecycleConfirmation | null>(null);
    const [confirmBusy, setConfirmBusy] = useState(false);

    const loadClasses = useCallback(async (isManualRefresh = false) => {
        if (authLoading) return;
        if (!user?.uid) {
            setRows([]);
            setLoading(false);
            setRefreshing(false);
            return;
        }

        const reqId = ++requestIdRef.current;
        if (isManualRefresh) {
            setRefreshing(true);
        } else {
            setLoading(true);
        }
        setLoadError(null);

        try {
            if (isSuperAdmin) {
                const summaries = await classManager.getClasses(undefined);
                if (reqId !== requestIdRef.current) return;
                setRows(
                    summaries.map((cls) => ({
                        ...cls,
                        pendingRequestCount: 0,
                        activeStudentCount: cls.studentCount,
                    })),
                );
            } else {
                const enriched = await getTeacherClassesWithMembers(user.uid);
                if (reqId !== requestIdRef.current) return;
                setRows(
                    enriched.map((cls) => ({
                        ...cls,
                        pendingRequestCount: cls.pendingRequestCount || 0,
                        activeStudentCount: cls.studentIds?.length ?? cls.studentCount,
                    })),
                );
            }
        } catch (error) {
            console.error('Error loading classes:', error);
            if (reqId !== requestIdRef.current) return;
            setLoadError('Could not load classes. Please try again.');
            setRows([]);
        } finally {
            if (reqId === requestIdRef.current) {
                setLoading(false);
                setRefreshing(false);
            }
        }
    }, [authLoading, isSuperAdmin, user?.uid]);

    useEffect(() => {
        void loadClasses(false);
        return () => {
            requestIdRef.current += 1;
        };
    }, [loadClasses]);

    useEffect(() => {
        if (loading || scrollRestoredRef.current || typeof restoredOrigin?.scrollTop !== 'number') {
            return;
        }
        scrollRestoredRef.current = true;
        const container = viewportRef.current;
        if (container) {
            container.scrollTop = restoredOrigin.scrollTop;
        }
    }, [loading, restoredOrigin?.scrollTop]);

    const statusCounts = useMemo(() => {
        let active = 0;
        let paused = 0;
        let archived = 0;
        for (const row of rows) {
            if (row.status === 'active') active += 1;
            else if (row.status === 'paused') paused += 1;
            else if (row.status === 'archived') archived += 1;
        }
        return { all: rows.length, active, paused, archived };
    }, [rows]);

    const classesWithPending = useMemo(
        () =>
            rows
                .filter((row) => row.pendingRequestCount > 0)
                .sort((left, right) => right.pendingRequestCount - left.pendingRequestCount),
        [rows],
    );

    const totalPendingJoins = useMemo(
        () => classesWithPending.reduce((sum, row) => sum + row.pendingRequestCount, 0),
        [classesWithPending],
    );

    const totalActiveStudents = useMemo(
        () => rows.reduce((sum, row) => sum + row.activeStudentCount, 0),
        [rows],
    );

    const totalActiveTests = useMemo(
        () => rows.reduce((sum, row) => sum + row.activeAssignments, 0),
        [rows],
    );

    const filteredRows = useMemo(() => {
        const query = searchTerm.trim().toLowerCase();
        const matches = rows.filter((row) => {
            const matchesStatus = statusTab === 'all' || row.status === statusTab;
            if (!matchesStatus) return false;
            if (!query) return true;
            const name = (row.name || '').toLowerCase();
            const code = (row.classCode || '').toLowerCase();
            return name.includes(query) || code.includes(query);
        });

        return [...matches].sort((left, right) => {
            switch (sortBy) {
                case 'pending':
                    if (right.pendingRequestCount !== left.pendingRequestCount) {
                        return right.pendingRequestCount - left.pendingRequestCount;
                    }
                    return right.createdAt - left.createdAt;
                case 'students':
                    if (right.activeStudentCount !== left.activeStudentCount) {
                        return right.activeStudentCount - left.activeStudentCount;
                    }
                    return right.createdAt - left.createdAt;
                case 'name':
                    return (left.name || '').localeCompare(right.name || '');
                case 'newest':
                default:
                    return right.createdAt - left.createdAt;
            }
        });
    }, [rows, searchTerm, sortBy, statusTab]);

    const buildCurrentOriginState = useCallback(
        () =>
            createTeacherOriginState({
                originRoute: 'TEACHER_CLASSES',
                originLabel: 'Classes',
                tab: statusTab,
                search: searchTerm,
                filters: { sort: sortBy },
                scrollTop: viewportRef.current?.scrollTop ?? 0,
            }),
        [searchTerm, sortBy, statusTab],
    );

    const handleOpenClass = useCallback(
        (row: ClassLedgerRow, reason = 'open_class_detail') => {
            trackAction('openClass', { classId: row.id });
            navigateTo('TEACHER_CLASS_DETAIL', { classId: row.id }, {
                reason,
                state: buildCurrentOriginState(),
            });
        },
        [buildCurrentOriginState, navigateTo, trackAction],
    );

    const handleCopyCode = useCallback(
        async (row: ClassLedgerRow) => {
            const copied = await writeText(row.classCode);
            if (copied) {
                trackAction('copyClassCode', { classId: row.id });
                toast.success(`Copied class code ${row.classCode}.`);
            } else {
                toast.error('Could not copy class code.');
            }
        },
        [trackAction, writeText],
    );

    const handleConfirmLifecycle = useCallback(async () => {
        if (!pendingConfirm) return;
        const { row, action } = pendingConfirm;
        setConfirmBusy(true);

        try {
            if (action === 'delete') {
                const ok = await classManager.deleteClass(row.id);
                if (!ok) {
                    toast.error(`Could not delete "${row.name}".`);
                    return;
                }
                trackAction('deleteClass', { classId: row.id });
                toast.success(`Deleted class "${row.name}".`);
                setRows((current) => current.filter((item) => item.id !== row.id));
                setPendingConfirm(null);
                return;
            }

            const nextStatus: ClassStatus = action === 'archive' ? 'archived' : 'active';
            const ok = await classManager.updateClassStatus(row.id, nextStatus);
            if (!ok) {
                toast.error(`Could not update status for "${row.name}".`);
                return;
            }

            trackAction(action === 'archive' ? 'archiveClass' : 'restoreClass', {
                classId: row.id,
                nextStatus,
            });
            const verb = action === 'archive' ? 'Archived' : action === 'resume' ? 'Resumed' : 'Restored';
            toast.success(`${verb} class "${row.name}".`);
            setPendingConfirm(null);
            await loadClasses(true);
        } catch (error) {
            console.error('Error applying class lifecycle action:', error);
            toast.error('An unexpected error occurred while updating the class.');
        } finally {
            setConfirmBusy(false);
        }
    }, [loadClasses, pendingConfirm, trackAction]);

    const metricItems = useMemo<TeacherMetricItem[]>(() => {
        if (isSuperAdmin) {
            return [
                {
                    id: 'active-classes',
                    label: 'Active Classes',
                    value: statusCounts.active,
                    note: `${statusCounts.all} total`,
                    icon: <IconBook2 size={17} stroke={1.65} />,
                    testId: 'metric-active-classes',
                },
                {
                    id: 'total-students',
                    label: 'Total Students',
                    value: totalActiveStudents,
                    note: 'Across all classes',
                    icon: <IconUsers size={17} stroke={1.65} />,
                    testId: 'metric-total-students',
                },
                {
                    id: 'active-tests',
                    label: 'Active Tests',
                    value: totalActiveTests,
                    note: 'Assigned to classes',
                    icon: <IconClipboardList size={17} stroke={1.65} />,
                    testId: 'metric-active-tests',
                },
            ];
        }

        return [
            {
                id: 'active-classes',
                label: 'Active Classes',
                value: statusCounts.active,
                note: statusCounts.paused > 0 ? `${statusCounts.paused} paused` : 'Currently open',
                icon: <IconBook2 size={17} stroke={1.65} />,
                testId: 'metric-active-classes',
            },
            {
                id: 'active-students',
                label: 'Active Students',
                value: totalActiveStudents,
                note: 'Across your classes',
                icon: <IconUsers size={17} stroke={1.65} />,
                testId: 'metric-active-students',
            },
            {
                id: 'pending-joins',
                label: 'Pending Joins',
                value: totalPendingJoins,
                note: totalPendingJoins > 0 ? 'Awaiting approval' : 'All caught up',
                icon: <IconAlertTriangle size={17} stroke={1.65} />,
                testId: 'metric-pending-joins',
            },
        ];
    }, [isSuperAdmin, statusCounts, totalActiveStudents, totalActiveTests, totalPendingJoins]);

    const tabItems = useMemo<TeacherUnderlineTabItem<StatusTab>[]>(
        () => [
            { id: 'all', label: 'All', count: statusCounts.all },
            { id: 'active', label: 'Active', count: statusCounts.active },
            { id: 'paused', label: 'Paused', count: statusCounts.paused },
            { id: 'archived', label: 'Archived', count: statusCounts.archived },
        ],
        [statusCounts],
    );

    const pendingSummaryText = useMemo(() => {
        if (classesWithPending.length === 0) return '';
        const preview = classesWithPending
            .slice(0, 2)
            .map((cls) => `${cls.name} (${cls.pendingRequestCount})`)
            .join(' · ');
        const remaining = classesWithPending.length - 2;
        return remaining > 0 ? `${preview} · +${remaining} more` : preview;
    }, [classesWithPending]);

    const confirmDialogCopy = useMemo(() => {
        if (!pendingConfirm) return null;
        const { row, action } = pendingConfirm;
        switch (action) {
            case 'delete':
                return {
                    title: `Delete "${row.name}"?`,
                    message:
                        'This hides the class from active teacher and student lists and removes active student class projections. Existing historical test results are preserved.',
                    confirmLabel: confirmBusy ? 'Deleting...' : 'Delete Class',
                    tone: 'danger' as const,
                };
            case 'archive':
                return {
                    title: `Archive "${row.name}"?`,
                    message:
                        'Archived classes become read-only for historical access. You can restore this class at any time.',
                    confirmLabel: confirmBusy ? 'Archiving...' : 'Archive Class',
                    tone: 'default' as const,
                };
            case 'resume':
                return {
                    title: `Resume "${row.name}"?`,
                    message: 'Resuming reopens this paused class for active student participation.',
                    confirmLabel: confirmBusy ? 'Resuming...' : 'Resume Class',
                    tone: 'default' as const,
                };
            case 'restore':
                return {
                    title: `Restore "${row.name}"?`,
                    message: 'Restoring moves this class back to Active status.',
                    confirmLabel: confirmBusy ? 'Restoring...' : 'Restore Class',
                    tone: 'default' as const,
                };
        }
    }, [confirmBusy, pendingConfirm]);

    const hasFilters = Boolean(searchTerm.trim() || statusTab !== 'all');

    let ledgerBody: React.ReactNode;
    if (authLoading || loading) {
        ledgerBody = <TeacherStateBlock variant="loading" title="Loading classes..." />;
    } else if (loadError) {
        ledgerBody = (
            <TeacherStateBlock
                variant="error"
                title={loadError}
                actionLabel="Retry"
                onAction={() => void loadClasses(false)}
            />
        );
    } else if (rows.length === 0) {
        ledgerBody = (
            <TeacherStateBlock
                variant="empty"
                title="No classes yet"
                detail="Create your first class to manage students, share courses, and assign homework."
                actionLabel="Create Class"
                onAction={() => setShowCreateDialog(true)}
            />
        );
    } else if (filteredRows.length === 0) {
        ledgerBody = (
            <TeacherStateBlock
                variant="empty"
                title="No classes match these filters"
                actionLabel="Clear filters"
                onAction={() => {
                    setSearchTerm('');
                    setStatusTab('all');
                }}
            />
        );
    } else {
        ledgerBody = (
            <div className="tc-ledger" role="region" aria-label="Classes ledger">
                <div className="tc-ledger__head" aria-hidden="true">
                    <span>Class &amp; Code</span>
                    <span className="tc-col-num">Students</span>
                    <span className="tc-col-num">Tests</span>
                    <span className="tc-col-right">Actions</span>
                </div>
                {filteredRows.map((row) => {
                    const tone = classStatusTone(row.status);
                    const lifecycleAction: LifecycleAction =
                        row.status === 'archived'
                            ? 'restore'
                            : row.status === 'paused'
                                ? 'resume'
                                : 'archive';
                    const lifecycleLabel =
                        lifecycleAction === 'restore'
                            ? `Restore ${row.name}`
                            : lifecycleAction === 'resume'
                                ? `Resume ${row.name}`
                                : `Archive ${row.name}`;

                    return (
                        <article key={row.id} className={`tc-ledger__row ${tone}`}>
                            <div className="tc-ledger__primary">
                                <span className={`tc-monogram ${tone}`} aria-hidden="true">
                                    {classInitials(row.name)}
                                </span>
                                <div className="tc-ledger__copy">
                                    <button
                                        type="button"
                                        className="tc-row-link"
                                        onClick={() => handleOpenClass(row)}
                                    >
                                        {row.name}
                                    </button>
                                    <div className="tc-row-meta">
                                        <button
                                            type="button"
                                            className="tc-code-btn"
                                            aria-label={`Copy class code ${row.classCode}`}
                                            title="Copy class code"
                                            onClick={() => void handleCopyCode(row)}
                                        >
                                            <code>{row.classCode}</code>
                                            <IconCopy size={12} stroke={1.8} aria-hidden="true" />
                                        </button>
                                        {row.pendingRequestCount > 0 && (
                                            <button
                                                type="button"
                                                className="tc-pill is-warm is-clickable"
                                                onClick={() => handleOpenClass(row, 'review_pending_joins')}
                                            >
                                                {row.pendingRequestCount} pending
                                            </button>
                                        )}
                                        {row.status !== 'active' && (
                                            <span className={`tc-pill ${tone}`}>
                                                {classStatusLabel(row.status)}
                                            </span>
                                        )}
                                        <span className="tc-meta-date">
                                            Created {formatVietnamDate(row.createdAt)}
                                        </span>
                                    </div>
                                </div>
                            </div>

                            <div className="tc-ledger__stat tc-ledger__stat--students" data-label="Students">
                                <span className="tc-tabular">{row.activeStudentCount}</span>
                            </div>

                            <div className="tc-ledger__stat tc-ledger__stat--tests" data-label="Tests">
                                <span className="tc-tabular">{row.activeAssignments}</span>
                            </div>

                            <div className="tc-icon-rail">
                                <button
                                    type="button"
                                    className="tc-icon-btn"
                                    title={`Open ${row.name}`}
                                    aria-label={`Open ${row.name}`}
                                    onClick={() => handleOpenClass(row)}
                                >
                                    <IconArrowUpRight size={15} stroke={1.8} aria-hidden="true" />
                                </button>
                                {row.status !== 'archived' && (
                                    <button
                                        type="button"
                                        className="tc-icon-btn"
                                        title={`Link course to ${row.name}`}
                                        aria-label={`Link course to ${row.name}`}
                                        onClick={() => {
                                            trackAction('linkCourse', { classId: row.id });
                                            setLinkCourseClassId(row.id);
                                        }}
                                    >
                                        <IconBook2 size={15} stroke={1.8} aria-hidden="true" />
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className="tc-icon-btn"
                                    title={lifecycleLabel}
                                    aria-label={lifecycleLabel}
                                    onClick={() => setPendingConfirm({ row, action: lifecycleAction })}
                                >
                                    {lifecycleAction === 'restore' ? (
                                        <IconArchiveOff size={15} stroke={1.8} aria-hidden="true" />
                                    ) : lifecycleAction === 'resume' ? (
                                        <IconPlayerPlay size={15} stroke={1.8} aria-hidden="true" />
                                    ) : (
                                        <IconArchive size={15} stroke={1.8} aria-hidden="true" />
                                    )}
                                </button>
                                <button
                                    type="button"
                                    className="tc-icon-btn is-danger"
                                    title={`Delete ${row.name}`}
                                    aria-label={`Delete ${row.name}`}
                                    onClick={() => setPendingConfirm({ row, action: 'delete' })}
                                >
                                    <IconTrash size={15} stroke={1.8} aria-hidden="true" />
                                </button>
                            </div>
                        </article>
                    );
                })}
            </div>
        );
    }

    return (
        <>
            <WorkspaceLedgerLayout
                route="TEACHER_CLASSES"
                pageTitle="Classes"
                documentTitle="Classes — LuyenTap"
                breadcrumbs={BREADCRUMBS}
                viewportRef={viewportRef}
                mainClassName="teacher-classes-page"
                topContext={
                    <div className="tc-top-context">
                        <TeacherMetricStrip items={metricItems} ariaLabel="Classes summary" />
                        {totalPendingJoins > 0 && (
                            <div
                                className="tc-attention-strip"
                                role="region"
                                aria-label="Pending class join requests"
                            >
                                <div className="tc-attention-strip__copy">
                                    <span className="tc-attention-strip__icon" aria-hidden="true">
                                        <IconAlertTriangle size={15} stroke={1.8} />
                                    </span>
                                    <span className="tc-attention-strip__text">
                                        <strong>
                                            {totalPendingJoins}{' '}
                                            {totalPendingJoins === 1
                                                ? 'class join request needs approval'
                                                : 'class join requests need approval'}
                                        </strong>
                                        <span>{pendingSummaryText}</span>
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    className="tc-attention-strip__action"
                                    onClick={() => {
                                        if (classesWithPending[0]) {
                                            handleOpenClass(classesWithPending[0], 'review_pending_joins');
                                        }
                                    }}
                                >
                                    <span>Review</span>
                                    <IconArrowUpRight size={14} stroke={1.8} aria-hidden="true" />
                                </button>
                            </div>
                        )}
                    </div>
                }
                tabs={
                    <TeacherUnderlineTabs
                        items={tabItems}
                        activeId={statusTab}
                        onChange={(nextTab) => {
                            setStatusTab(nextTab);
                            trackAction('filterClasses', { status: nextTab });
                        }}
                        ariaLabel="Filter classes by status"
                    />
                }
                toolbar={
                    <div className="tc-toolbar">
                        <div className="tc-search-field">
                            <IconSearch size={15} stroke={1.8} aria-hidden="true" className="tc-search-field__icon" />
                            <input
                                type="search"
                                aria-label="Search classes by name or code"
                                placeholder="Search classes by name or code..."
                                value={searchTerm}
                                onChange={(event) => {
                                    setSearchTerm(event.currentTarget.value);
                                    trackAction('searchClasses');
                                }}
                            />
                            {searchTerm && (
                                <button
                                    type="button"
                                    className="tc-search-field__clear"
                                    aria-label="Clear search"
                                    onClick={() => setSearchTerm('')}
                                >
                                    <IconX size={14} stroke={2} aria-hidden="true" />
                                </button>
                            )}
                        </div>

                        <div className="tc-toolbar__right">
                            {hasFilters && (
                                <button
                                    type="button"
                                    className="tc-quiet-btn"
                                    onClick={() => {
                                        setSearchTerm('');
                                        setStatusTab('all');
                                    }}
                                >
                                    Clear
                                </button>
                            )}
                            <select
                                className="tc-select"
                                aria-label="Sort classes"
                                value={sortBy}
                                onChange={(event) => {
                                    const nextSort = event.currentTarget.value as SortOption;
                                    setSortBy(nextSort);
                                    trackAction('sortClasses', { sort: nextSort });
                                }}
                            >
                                <option value="newest">Sort: Newest</option>
                                {!isSuperAdmin && <option value="pending">Sort: Pending first</option>}
                                <option value="students">Sort: Most students</option>
                                <option value="name">Sort: Name A–Z</option>
                            </select>
                            <button
                                type="button"
                                className="tc-btn"
                                disabled={refreshing || loading}
                                onClick={() => {
                                    trackAction('refreshClasses');
                                    void loadClasses(true);
                                }}
                            >
                                <IconRefresh
                                    size={14}
                                    stroke={1.8}
                                    className={refreshing ? 'tc-spin' : undefined}
                                    aria-hidden="true"
                                />
                                <span>Refresh</span>
                            </button>
                            <button
                                type="button"
                                className="tc-btn is-primary"
                                onClick={() => setShowCreateDialog(true)}
                            >
                                <IconPlus size={15} stroke={2} aria-hidden="true" />
                                <span>Create Class</span>
                            </button>
                        </div>
                    </div>
                }
            >
                {ledgerBody}
            </WorkspaceLedgerLayout>

            <CreateClassDialog
                open={showCreateDialog}
                userId={user?.uid}
                onClose={() => setShowCreateDialog(false)}
                onCreated={(created) => {
                    trackAction('createClass', created);
                    void loadClasses(true);
                }}
            />

            <LinkCourseModal
                opened={Boolean(linkCourseClassId)}
                onClose={() => setLinkCourseClassId(null)}
                classId={linkCourseClassId || ''}
                teacherId={user?.uid || ''}
                onSuccess={() => {
                    setLinkCourseClassId(null);
                    void loadClasses(true);
                }}
            />

            <TeacherConfirmDialog
                open={Boolean(pendingConfirm && confirmDialogCopy)}
                title={confirmDialogCopy?.title ?? 'Confirm action'}
                message={confirmDialogCopy?.message ?? ''}
                confirmLabel={confirmDialogCopy?.confirmLabel}
                tone={confirmDialogCopy?.tone}
                busy={confirmBusy}
                onCancel={() => {
                    if (!confirmBusy) setPendingConfirm(null);
                }}
                onConfirm={handleConfirmLifecycle}
            />
        </>
    );
};

export default TeacherClassesPage;
