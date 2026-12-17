import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    IconAlertCircle,
    IconAlertTriangle,
    IconArchive,
    IconArchiveOff,
    IconArrowUpRight,
    IconBook2,
    IconCalendarEvent,
    IconCalendarPlus,
    IconCheck,
    IconCopy,
    IconPlayerPlay,
    IconPlus,
    IconRefresh,
    IconRepeat,
    IconSearch,
    IconTrash,
    IconX,
} from '@tabler/icons-react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { useClipboard } from '../core/platform/hooks/useClipboard';
import { classManager, getTeacherClassesWithMembers } from '../services/classManager';
import { isTeacherScheduleWorkerConfigured } from '../services/teacherSchedule.service';
import {
    createOperationId,
    isClassScheduleWorkerError,
    runClassLifecycle,
} from '../services/classScheduleAttendance.service';
import {
    getEffectiveClassStatus,
    type ClassStatus,
    type ClassSummary,
} from '../types/class.types';
import { LinkCourseModal } from '../components/course/LinkCourseModal';
import {
    WorkspaceLedgerLayout,
    TeacherUnderlineTabs,
    TeacherStateBlock,
    TeacherConfirmDialog,
    createTeacherOriginState,
    readTeacherOriginState,
    toast,
    type TeacherUnderlineTabItem,
} from '../components/teacher-ui';
import { FEATURE_IDS } from '../config/featureRegistry';
import { CreateClassDialog } from './teacher-classes/CreateClassDialog';
import { ReuseClassDialog } from './teacher-classes/ReuseClassDialog';
import { ExtendClassTermDialog } from './teacher-classes/ExtendClassTermDialog';
import {
    classSpineTone,
    classStatusLabel,
    classStatusTone,
    formatClassTermRange,
    formatVietnamDate,
} from './teacher-classes/classPresentation';
import './teacher-classes/TeacherClasses.css';

interface ClassLedgerRow extends ClassSummary {
    readonly pendingRequestCount: number;
    readonly activeStudentCount: number;
}

type StatusTab = 'all' | 'active' | 'paused' | 'completed' | 'archived';
type SortOption = 'newest' | 'pending' | 'students' | 'name';
type LifecycleAction = 'pause' | 'archive' | 'restore' | 'resume' | 'delete';

interface PendingLifecycleConfirmation {
    readonly row: ClassLedgerRow;
    readonly action: LifecycleAction;
}

interface LifecycleConflictNotice {
    readonly classId: string;
    readonly className: string;
    readonly message: string;
}

const VALID_TABS: readonly StatusTab[] = ['all', 'active', 'paused', 'completed', 'archived'];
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
    const workerConfigured = isTeacherScheduleWorkerConfigured();

    const [rows, setRows] = useState<ClassLedgerRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);

    const [statusTab, setStatusTab] = useState<StatusTab>(() => parseInitialTab(restoredOrigin?.tab));
    const [searchTerm, setSearchTerm] = useState(() => restoredOrigin?.search ?? '');
    const [sortBy, setSortBy] = useState<SortOption>(() => parseInitialSort(restoredOrigin?.filters?.sort));
    const [selectedClassId, setSelectedClassId] = useState<string | null>(
        () => restoredOrigin?.filters?.selectedClassId ?? null,
    );
    const [copiedCodeClassId, setCopiedCodeClassId] = useState<string | null>(null);
    const copyFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const [showCreateDialog, setShowCreateDialog] = useState(false);
    const [linkCourseClassId, setLinkCourseClassId] = useState<string | null>(null);
    const [reuseSourceClassId, setReuseSourceClassId] = useState<string | null>(null);
    const [extendTarget, setExtendTarget] = useState<{ readonly id: string; readonly name: string } | null>(null);
    const [pendingConfirm, setPendingConfirm] = useState<PendingLifecycleConfirmation | null>(null);
    const [confirmBusy, setConfirmBusy] = useState(false);
    const [lifecycleConflict, setLifecycleConflict] = useState<LifecycleConflictNotice | null>(null);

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
        let completed = 0;
        let archived = 0;
        for (const row of rows) {
            const effectiveStatus = getEffectiveClassStatus(row);
            if (effectiveStatus === 'active') active += 1;
            else if (effectiveStatus === 'paused') paused += 1;
            else if (effectiveStatus === 'completed') completed += 1;
            else if (effectiveStatus === 'archived') archived += 1;
        }
        return { all: rows.length, active, paused, completed, archived };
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
            const effectiveStatus = getEffectiveClassStatus(row);
            const matchesStatus = statusTab === 'all' || effectiveStatus === statusTab;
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

    useEffect(() => {
        return () => {
            if (copyFeedbackTimerRef.current) {
                clearTimeout(copyFeedbackTimerRef.current);
                copyFeedbackTimerRef.current = null;
            }
        };
    }, []);

    const activeRow = useMemo(
        () => filteredRows.find((row) => row.id === selectedClassId) ?? filteredRows[0] ?? null,
        [filteredRows, selectedClassId],
    );

    const buildCurrentOriginState = useCallback(
        (overrideClassId?: string) => {
            const focusedId = overrideClassId ?? activeRow?.id;
            return createTeacherOriginState({
                originRoute: 'TEACHER_CLASSES',
                originLabel: 'Classes',
                tab: statusTab,
                search: searchTerm,
                filters: {
                    sort: sortBy,
                    ...(focusedId ? { selectedClassId: focusedId } : {}),
                },
                scrollTop: viewportRef.current?.scrollTop ?? 0,
            });
        },
        [activeRow?.id, searchTerm, sortBy, statusTab],
    );

    const handleOpenClass = useCallback(
        (row: ClassLedgerRow, reason = 'open_class_detail') => {
            setSelectedClassId(row.id);
            trackAction('openClass', { classId: row.id });
            navigateTo('TEACHER_CLASS_DETAIL', { classId: row.id }, {
                reason,
                userInitiated: true,
                state: buildCurrentOriginState(row.id),
            });
        },
        [buildCurrentOriginState, navigateTo, trackAction],
    );

    const handleOpenClassById = useCallback(
        (classId: string, reason = 'open_class_detail') => {
            setSelectedClassId(classId);
            trackAction('openClass', { classId });
            navigateTo('TEACHER_CLASS_DETAIL', { classId }, {
                reason,
                state: buildCurrentOriginState(classId),
            });
        },
        [buildCurrentOriginState, navigateTo, trackAction],
    );

    const handleOpenClassSchedule = useCallback(
        (classId: string, reason = 'open_class_schedule_timetable') => {
            setSelectedClassId(classId);
            trackAction('openClassSchedule', { classId });
            navigateTo('TEACHER_CLASS_DETAIL', { classId }, {
                query: { tab: 'schedule', view: 'timetable' },
                reason,
                state: buildCurrentOriginState(classId),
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
                setCopiedCodeClassId(row.id);
                if (copyFeedbackTimerRef.current) {
                    clearTimeout(copyFeedbackTimerRef.current);
                }
                copyFeedbackTimerRef.current = setTimeout(() => {
                    setCopiedCodeClassId((current) => (current === row.id ? null : current));
                    copyFeedbackTimerRef.current = null;
                }, 1800);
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
            if (Boolean(row.term)) {
                if (!workerConfigured) {
                    toast.error(
                        'Class lifecycle updates for scheduled classes require the Teacher Schedule Worker to be configured.',
                    );
                    setPendingConfirm(null);
                    return;
                }

                const result = await runClassLifecycle(row.id, {
                    operationId: createOperationId('lifecycle'),
                    action,
                });

                setLifecycleConflict((current) => (current?.classId === row.id ? null : current));

                if (action === 'delete') {
                    trackAction('deleteClass', { classId: row.id });
                    toast.success(`Deleted class "${row.name}".`);
                    setRows((current) => current.filter((item) => item.id !== row.id));
                    setPendingConfirm(null);
                    return;
                }

                trackAction(action === 'archive' ? 'archiveClass' : 'restoreClass', {
                    classId: row.id,
                    nextStatus: result.status,
                });
                const verb =
                    action === 'pause'
                        ? 'Paused'
                        : action === 'archive'
                            ? 'Archived'
                            : action === 'resume'
                                ? 'Resumed'
                                : 'Restored';
                if ((action === 'resume' || action === 'restore') && result.status === 'completed') {
                    toast.success(`${verb} "${row.name}" — its term has ended (Completed).`);
                } else {
                    toast.success(`${verb} class "${row.name}".`);
                }
                setPendingConfirm(null);
                await loadClasses(true);
                return;
            }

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

            const nextStatus: ClassStatus =
                action === 'archive' ? 'archived' : action === 'pause' ? 'paused' : 'active';
            const ok = await classManager.updateClassStatus(row.id, nextStatus);
            if (!ok) {
                toast.error(`Could not update status for "${row.name}".`);
                return;
            }

            trackAction(action === 'archive' ? 'archiveClass' : 'restoreClass', {
                classId: row.id,
                nextStatus,
            });
            const verb =
                action === 'pause'
                    ? 'Paused'
                    : action === 'archive'
                        ? 'Archived'
                        : action === 'resume'
                            ? 'Resumed'
                            : 'Restored';
            toast.success(`${verb} class "${row.name}".`);
            setPendingConfirm(null);
            await loadClasses(true);
        } catch (error) {
            console.error('Error applying class lifecycle action:', error);
            if (
                isClassScheduleWorkerError(error)
                && error.code === 'OVERLAP_CONFLICT'
                && (action === 'resume' || action === 'restore')
            ) {
                setLifecycleConflict({
                    classId: row.id,
                    className: row.name,
                    message: error.message,
                });
                setPendingConfirm(null);
                toast.error(error.message);
                return;
            }
            const message =
                error instanceof Error && error.message
                    ? error.message
                    : 'An unexpected error occurred while updating the class.';
            toast.error(message);
        } finally {
            setConfirmBusy(false);
        }
    }, [loadClasses, pendingConfirm, trackAction, workerConfigured]);

    const tabItems = useMemo<TeacherUnderlineTabItem<StatusTab>[]>(
        () => [
            { id: 'all', label: 'All', count: statusCounts.all },
            { id: 'active', label: 'Active', count: statusCounts.active },
            { id: 'paused', label: 'Paused', count: statusCounts.paused },
            { id: 'completed', label: 'Completed', count: statusCounts.completed },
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
            case 'pause':
                return {
                    title: `Pause "${row.name}"?`,
                    message:
                        'Pausing temporarily suspends upcoming sessions until you resume the class.',
                    confirmLabel: confirmBusy ? 'Pausing...' : 'Pause Class',
                    tone: 'default' as const,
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

    let ledgerBody: React.ReactNode = null;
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
    } else if (activeRow) {
        const activeEffectiveStatus = getEffectiveClassStatus(activeRow);
        const activeTone = classStatusTone(activeEffectiveStatus);
        const activeLifecycleAction: LifecycleAction =
            activeEffectiveStatus === 'archived'
                ? 'restore'
                : activeEffectiveStatus === 'paused'
                    ? 'resume'
                    : 'archive';
        const activeLifecycleText =
            activeLifecycleAction === 'restore'
                ? 'Restore'
                : activeLifecycleAction === 'resume'
                    ? 'Resume'
                    : 'Archive';
        const activeLifecycleLabel = `${activeLifecycleText} ${activeRow.name}`;
        const activeTermRange = formatClassTermRange(activeRow.term);
        const canExtendActiveRow =
            workerConfigured
            && Boolean(activeRow.term)
            && activeEffectiveStatus !== 'archived'
            && activeEffectiveStatus !== 'deleted';
        const canLinkCourse =
            activeEffectiveStatus !== 'archived'
            && activeEffectiveStatus !== 'completed'
            && activeEffectiveStatus !== 'deleted';
        const activeConflictNotice =
            lifecycleConflict && lifecycleConflict.classId === activeRow.id ? lifecycleConflict : null;
        const isCodeCopied = copiedCodeClassId === activeRow.id;
        const leftEyebrow = statusTab === 'all'
            ? `Classes · ${filteredRows.length} shown`
            : `${classStatusLabel(statusTab)} · ${filteredRows.length}`;

        ledgerBody = (
            <div className="tc-shelf-shell" data-testid="tc-class-shelf">
                <div className="tc-book-spread">
                    <div className="tc-book-left">
                        <div className="tc-book-left__eyebrow">{leftEyebrow}</div>
                        <ul className="tc-rail-list" role="list" aria-label="Classes index">
                            {filteredRows.map((row) => {
                                const isSelected = row.id === activeRow.id;
                                const rowEffectiveStatus = getEffectiveClassStatus(row);
                                const tone = classStatusTone(rowEffectiveStatus);
                                const spine = rowEffectiveStatus === 'active'
                                    ? classSpineTone(row.id || row.name)
                                    : rowEffectiveStatus === 'paused'
                                        ? 'ochre'
                                        : rowEffectiveStatus === 'completed'
                                            ? 'slate'
                                            : 'muted';

                                return (
                                    <li key={row.id} className="tc-rail-item">
                                        <button
                                            type="button"
                                            className={`tc-rail-btn ${tone}${isSelected ? ' is-selected' : ''}`}
                                            aria-pressed={isSelected}
                                            data-selected={isSelected ? 'true' : 'false'}
                                            data-testid={`tc-shelf-item-${row.id}`}
                                            onClick={() => setSelectedClassId(row.id)}
                                            onDoubleClick={() => handleOpenClass(row)}
                                        >
                                            <span
                                                className={`tc-rail-pip tc-rail-pip--${spine}`}
                                                aria-hidden="true"
                                            />
                                            <span className="tc-rail-copy">
                                                <span className="tc-rail-name">{row.name}</span>
                                                <span className="tc-rail-meta">
                                                    <span className="tc-rail-code">{row.classCode}</span>
                                                    <span aria-hidden="true">·</span>
                                                    <span>{formatVietnamDate(row.createdAt)}</span>
                                                    {row.pendingRequestCount > 0 ? (
                                                        <>
                                                            <span aria-hidden="true">·</span>
                                                            <span className="tc-rail-pending">
                                                                {row.pendingRequestCount} pending
                                                            </span>
                                                        </>
                                                    ) : null}
                                                    {rowEffectiveStatus !== 'active' ? (
                                                        <>
                                                            <span aria-hidden="true">·</span>
                                                            <span className="tc-rail-status">
                                                                {classStatusLabel(rowEffectiveStatus)}
                                                            </span>
                                                        </>
                                                    ) : null}
                                                </span>
                                            </span>
                                            <span className="tc-rail-count tc-tabular">
                                                {row.activeStudentCount}
                                                <span className="tc-sr-only">
                                                    {row.activeStudentCount === 1 ? ' student' : ' students'}
                                                </span>
                                            </span>
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    </div>

                    <div className="tc-book-right">
                        <article
                            key={activeRow.id}
                            className={`tc-dossier ${activeTone}`}
                            data-testid="tc-class-dossier"
                            aria-labelledby="tc-active-dossier-title"
                        >
                            <header className="tc-dossier__head">
                                <div className="tc-dossier__heading-copy">
                                    <h2 id="tc-active-dossier-title" className="tc-dossier__title">
                                        {activeRow.name}
                                    </h2>
                                    <p className="tc-dossier__sub">
                                        Created {formatVietnamDate(activeRow.createdAt)}
                                    </p>
                                </div>
                                <span className={`tc-dossier__status-ink ${activeTone}`}>
                                    <span className="tc-dossier__status-dot" aria-hidden="true" />
                                    <span>{classStatusLabel(activeEffectiveStatus)}</span>
                                </span>
                            </header>

                            {activeRow.scheduleSummary?.label || activeTermRange ? (
                                <div className="tc-dossier__schedule" data-testid="tc-dossier-schedule">
                                    {activeRow.scheduleSummary?.label ? (
                                        <span className="tc-dossier__schedule-cadence">
                                            <IconCalendarEvent size={14} stroke={1.85} aria-hidden="true" />
                                            <span>{activeRow.scheduleSummary.label}</span>
                                        </span>
                                    ) : null}
                                    {activeRow.scheduleSummary?.label && activeTermRange ? (
                                        <span aria-hidden="true">·</span>
                                    ) : null}
                                    {activeTermRange ? (
                                        <span className="tc-dossier__schedule-term tc-tabular">
                                            {activeTermRange}
                                        </span>
                                    ) : null}
                                </div>
                            ) : null}

                            {activeConflictNotice ? (
                                <div
                                    className="tc-dossier__conflict-bar"
                                    role="alert"
                                    data-testid="tc-dossier-conflict-bar"
                                >
                                    <span className="tc-dossier__conflict-copy">
                                        <IconAlertCircle size={15} stroke={1.9} aria-hidden="true" />
                                        <span>{activeConflictNotice.message}</span>
                                    </span>
                                    <div className="tc-dossier__conflict-actions">
                                        <button
                                            type="button"
                                            className="tc-dossier__pending-btn"
                                            onClick={() =>
                                                handleOpenClassSchedule(
                                                    activeRow.id,
                                                    'resolve_lifecycle_overlap',
                                                )
                                            }
                                        >
                                            <span>Adjust timetable</span>
                                            <IconArrowUpRight size={13} stroke={1.9} aria-hidden="true" />
                                        </button>
                                        <button
                                            type="button"
                                            className="tc-quiet-btn"
                                            aria-label="Dismiss conflict notice"
                                            onClick={() => setLifecycleConflict(null)}
                                        >
                                            Dismiss
                                        </button>
                                    </div>
                                </div>
                            ) : null}

                            <div className="tc-book-code-row" data-testid="tc-dossier-join-code">
                                <div className="tc-book-code-pill">
                                    <span className="tc-book-code-label">Join code</span>
                                    <code className="tc-book-code-value">{activeRow.classCode}</code>
                                    <button
                                        type="button"
                                        className={`tc-book-copy-btn${isCodeCopied ? ' is-copied' : ''}`}
                                        aria-label={`Copy code ${activeRow.classCode}`}
                                        onClick={() => void handleCopyCode(activeRow)}
                                    >
                                        {isCodeCopied ? (
                                            <>
                                                <IconCheck size={13.5} stroke={2.1} aria-hidden="true" />
                                                <span>Copied</span>
                                            </>
                                        ) : (
                                            <>
                                                <IconCopy size={13.5} stroke={1.85} aria-hidden="true" />
                                                <span>Copy</span>
                                            </>
                                        )}
                                    </button>
                                </div>
                            </div>

                            {activeRow.pendingRequestCount > 0 ? (
                                <div className="tc-dossier__pending-bar" data-testid="tc-dossier-pending-bar">
                                    <span className="tc-dossier__pending-copy">
                                        <IconAlertTriangle size={14} stroke={1.9} aria-hidden="true" />
                                        <span>
                                            {activeRow.pendingRequestCount}{' '}
                                            {activeRow.pendingRequestCount === 1
                                                ? 'student join request waiting'
                                                : 'student join requests waiting'}
                                        </span>
                                    </span>
                                    <button
                                        type="button"
                                        className="tc-dossier__pending-btn"
                                        onClick={() => handleOpenClass(activeRow, 'review_pending_joins')}
                                    >
                                        <span>Review</span>
                                        <IconArrowUpRight size={13} stroke={1.9} aria-hidden="true" />
                                    </button>
                                </div>
                            ) : null}

                            <div className="tc-book-stats" aria-label="Class summary numbers">
                                <div className="tc-book-stat">
                                    <strong className="tc-tabular" data-testid="tc-dossier-students">
                                        {activeRow.activeStudentCount}
                                    </strong>
                                    <span>
                                        {activeRow.activeStudentCount === 1 ? 'Student · 1-on-1' : 'Students'}
                                    </span>
                                </div>
                                <div className="tc-book-stat">
                                    <strong className="tc-tabular" data-testid="tc-dossier-tests">
                                        {activeRow.activeAssignments}
                                    </strong>
                                    <span>Active tests</span>
                                </div>
                                <div className="tc-book-stat">
                                    <strong
                                        className={`tc-tabular${!isSuperAdmin && activeRow.pendingRequestCount > 0 ? ' is-alert' : ''}`}
                                        data-testid="tc-dossier-third-stat"
                                    >
                                        {isSuperAdmin ? classStatusLabel(activeEffectiveStatus) : activeRow.pendingRequestCount}
                                    </strong>
                                    <span>{isSuperAdmin ? 'Status' : 'Pending joins'}</span>
                                </div>
                            </div>

                            <div className="tc-dossier__actions">
                                <button
                                    type="button"
                                    className="tc-btn is-primary tc-dossier__action-primary"
                                    aria-label={`Open Class ${activeRow.name}`}
                                    onClick={() => handleOpenClass(activeRow)}
                                >
                                    <span>Open Class</span>
                                    <IconArrowUpRight size={15} stroke={2} aria-hidden="true" />
                                </button>

                                {canLinkCourse ? (
                                    <button
                                        type="button"
                                        className="tc-book-act tc-book-act--tinted"
                                        aria-label={`Link Course to ${activeRow.name}`}
                                        onClick={() => {
                                            trackAction('linkCourse', { classId: activeRow.id });
                                            setLinkCourseClassId(activeRow.id);
                                        }}
                                    >
                                        <IconBook2 size={14} stroke={1.85} aria-hidden="true" />
                                        <span>Link Course</span>
                                    </button>
                                ) : null}

                                {canExtendActiveRow ? (
                                    <button
                                        type="button"
                                        className="tc-book-act tc-book-act--tinted"
                                        aria-label={`Extend term for ${activeRow.name}`}
                                        onClick={() => {
                                            trackAction('extendClassTerm', { classId: activeRow.id });
                                            setExtendTarget({ id: activeRow.id, name: activeRow.name });
                                        }}
                                    >
                                        <IconCalendarPlus size={14} stroke={1.85} aria-hidden="true" />
                                        <span>Extend term</span>
                                    </button>
                                ) : null}

                                <button
                                    type="button"
                                    className="tc-book-act"
                                    aria-label={`Reuse ${activeRow.name} for next term`}
                                    onClick={() => {
                                        trackAction('reuseClass', { classId: activeRow.id });
                                        setReuseSourceClassId(activeRow.id);
                                    }}
                                >
                                    <IconRepeat size={14} stroke={1.85} aria-hidden="true" />
                                    <span>Reuse for next term</span>
                                </button>

                                <button
                                    type="button"
                                    className="tc-book-act"
                                    aria-label={activeLifecycleLabel}
                                    onClick={() => setPendingConfirm({ row: activeRow, action: activeLifecycleAction })}
                                >
                                    {activeLifecycleAction === 'restore' ? (
                                        <IconArchiveOff size={14} stroke={1.85} aria-hidden="true" />
                                    ) : activeLifecycleAction === 'resume' ? (
                                        <IconPlayerPlay size={14} stroke={1.85} aria-hidden="true" />
                                    ) : (
                                        <IconArchive size={14} stroke={1.85} aria-hidden="true" />
                                    )}
                                    <span>{activeLifecycleText}</span>
                                </button>

                                <button
                                    type="button"
                                    className="tc-book-act tc-book-act--danger tc-dossier__action-danger"
                                    aria-label={`Delete ${activeRow.name}`}
                                    onClick={() => setPendingConfirm({ row: activeRow, action: 'delete' })}
                                >
                                    <IconTrash size={14} stroke={1.85} aria-hidden="true" />
                                    <span>Delete</span>
                                </button>
                            </div>
                        </article>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <>
            <WorkspaceLedgerLayout
                route="TEACHER_CLASSES"
                pageTitle="Classes"
                documentTitle="Classes — LuyenTap"
                viewportRef={viewportRef}
                mainClassName="teacher-classes-page"
                topContext={
                    totalPendingJoins > 0 ? (
                        <div className="tc-top-context">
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
                        </div>
                    ) : undefined
                }
                tabs={
                    <div className="tc-tabs-bar">
                        <TeacherUnderlineTabs
                            items={tabItems}
                            activeId={statusTab}
                            onChange={(nextTab) => {
                                setStatusTab(nextTab);
                                trackAction('filterClasses', { status: nextTab });
                            }}
                            ariaLabel="Filter classes by status"
                        />
                        <div className="tc-inline-summary" aria-label="Classes summary">
                            <span data-testid="metric-active-classes">
                                <strong className="tc-tabular">{statusCounts.active}</strong> active
                            </span>
                            <span className="tc-inline-sep" aria-hidden="true">·</span>
                            <span data-testid={isSuperAdmin ? 'metric-total-students' : 'metric-active-students'}>
                                <strong className="tc-tabular">{totalActiveStudents}</strong> students
                            </span>
                            <span className="tc-inline-sep" aria-hidden="true">·</span>
                            {isSuperAdmin ? (
                                <span data-testid="metric-active-tests">
                                    <strong className="tc-tabular">{totalActiveTests}</strong> tests
                                </span>
                            ) : (
                                <span
                                    data-testid="metric-pending-joins"
                                    className={totalPendingJoins > 0 ? 'is-alert' : undefined}
                                >
                                    <strong className="tc-tabular">{totalPendingJoins}</strong> pending
                                </span>
                            )}
                        </div>
                    </div>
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

            <ReuseClassDialog
                open={Boolean(reuseSourceClassId)}
                sourceClassId={reuseSourceClassId}
                userId={user?.uid}
                onClose={() => setReuseSourceClassId(null)}
                onCompleted={() => {
                    void loadClasses(true);
                }}
                onOpenClass={(classId) => handleOpenClassById(classId, 'open_reused_class')}
                onOpenClassSchedule={(classId) =>
                    handleOpenClassSchedule(classId, 'adjust_reused_class_timetable')
                }
            />

            <ExtendClassTermDialog
                open={Boolean(extendTarget)}
                classId={extendTarget?.id ?? null}
                className={extendTarget?.name}
                onClose={() => setExtendTarget(null)}
                onExtended={() => {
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
