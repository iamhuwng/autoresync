/**
 * TeacherStudentsPage
 *
 * Directory-first student management workspace for teachers on Archetype 2
 * (WorkspaceLedgerLayout) inside the persistent Teacher Workspace Shell.
 *
 * @security Teachers can ONLY view and manage students assigned to them.
 * @route /teacher/students
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
    IconPlus,
    IconUserPlus,
    IconUsers,
} from '@tabler/icons-react';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import {
    useTeacherStudentRoster,
    type StudentClassTag,
} from '../hooks/admin/useTeacherStudentRoster';
import { enrollStudent, removeStudentFromClass } from '../services/classManager';
import { createStudentRequest, removeAssignments } from '../services/assignmentManager';
import type { UserProfile } from '../services/userService';
import {
    WorkspaceLedgerLayout,
    TeacherStateBlock,
    TeacherConfirmDialog,
    createTeacherOriginState,
    readTeacherOriginState,
    toast,
    type TeacherBreadcrumbItem,
} from '../components/teacher-ui';
import {
    getStudentDisplayName,
    type StudentGroupingMode,
    type StudentLayoutMode,
    type StudentStatusFilter,
    type TeacherStudentsTab,
} from './teacher-students/studentPresentation';
import { StudentsMetricsAndAttention } from './teacher-students/StudentsMetricsAndAttention';
import { StudentsFilterBar } from './teacher-students/StudentsFilterBar';
import { StudentsRosterView } from './teacher-students/StudentsRosterView';
import { StudentInspectorPanel } from './teacher-students/StudentInspectorPanel';
import { StudentsRequestsPanel } from './teacher-students/StudentsRequestsPanel';
import {
    StudentsAddToClassModal,
    StudentsClassJoinChooserModal,
    StudentsRequestModal,
} from './teacher-students/StudentsDialogs';
import './TeacherStudentsPage.css';

const BREADCRUMBS: readonly TeacherBreadcrumbItem[] = [
    { label: 'Home', route: 'TEACHER_HOME' },
    { label: 'Students' },
];

type PendingDoneAction = {
    students: UserProfile[];
    markAsDone: boolean;
};

type PendingClassRemoval = {
    student: UserProfile;
    cls: StudentClassTag;
};

const TeacherStudentsPage: React.FC = () => {
    const location = useLocation();
    const restoredOrigin = useMemo(() => readTeacherOriginState(location.state), [location.state]);
    const viewportRef = useRef<HTMLDivElement | null>(null);
    const scrollRestoredRef = useRef(false);

    const { user, profile, loading: authLoading, logout } = useAuth();
    const { navigateTo } = useNavigation('teacher');
    const { trackAction } = useFeatureTracking(FEATURE_IDS.teacherStudents);

    const isTeacher = profile?.role === 'teacher';
    const roster = useTeacherStudentRoster(isTeacher ? user?.uid : null);

    // Workspace state (hydrated from TeacherOriginState when returning from Student History)
    const [activeTab, setActiveTab] = useState<TeacherStudentsTab>(
        restoredOrigin?.tab === 'requests' ? 'requests' : 'students'
    );
    const [searchTerm, setSearchTerm] = useState(restoredOrigin?.search ?? '');
    const [classFilter, setClassFilter] = useState(restoredOrigin?.filters?.classFilter ?? 'all');
    const [statusFilter, setStatusFilter] = useState<StudentStatusFilter>(
        restoredOrigin?.filters?.statusFilter === 'done' || restoredOrigin?.filters?.statusFilter === 'all'
            ? restoredOrigin.filters.statusFilter
            : 'active'
    );
    const [grouping, setGrouping] = useState<StudentGroupingMode>(
        restoredOrigin?.grouping === 'class' ? 'class' : 'all'
    );
    const [layout, setLayout] = useState<StudentLayoutMode>(
        restoredOrigin?.layout === 'cards' ? 'cards' : 'list'
    );

    // Selection & inspector state
    const [selectionMode, setSelectionMode] = useState(false);
    const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
    const [inspectedStudentId, setInspectedStudentId] = useState<string | null>(null);

    // Modal state
    const [studentForClass, setStudentForClass] = useState<UserProfile | null>(null);
    const [pendingClassRemoval, setPendingClassRemoval] = useState<PendingClassRemoval | null>(null);
    const [pendingDoneAction, setPendingDoneAction] = useState<PendingDoneAction | null>(null);
    const [studentToRelease, setStudentToRelease] = useState<UserProfile | null>(null);
    const [requestModalState, setRequestModalState] = useState<{ open: boolean; prefillEmail: string }>({
        open: false,
        prefillEmail: '',
    });
    const [classJoinChooserOpen, setClassJoinChooserOpen] = useState(false);
    const [confirmBusy, setConfirmBusy] = useState(false);

    // Restore scroll position once roster settles after returning from Student History
    useEffect(() => {
        if (
            scrollRestoredRef.current ||
            roster.loading ||
            !restoredOrigin?.scrollTop ||
            !viewportRef.current
        ) {
            return;
        }
        scrollRestoredRef.current = true;
        viewportRef.current.scrollTop = restoredOrigin.scrollTop;
    }, [roster.loading, restoredOrigin]);

    const studentsByEmail = useMemo(() => {
        const map = new Map<string, UserProfile>();
        roster.students.forEach((student) => {
            if (student.email) {
                map.set(student.email.trim().toLowerCase(), student);
            }
        });
        return map;
    }, [roster.students]);

    const pendingRequestEmails = useMemo(() => {
        const set = new Set<string>();
        roster.requests.forEach((req) => {
            if (req.status === 'pending' && req.studentEmail) {
                set.add(req.studentEmail.trim().toLowerCase());
            }
        });
        return set;
    }, [roster.requests]);

    const doneCount = useMemo(
        () => roster.students.filter((student) => Boolean(roster.doneStudentIds[student.uid])).length,
        [roster.students, roster.doneStudentIds]
    );
    const activeStudentsCount = Math.max(0, roster.students.length - doneCount);

    const inspectedStudent = useMemo(
        () => (inspectedStudentId ? roster.students.find((s) => s.uid === inspectedStudentId) ?? null : null),
        [inspectedStudentId, roster.students]
    );

    const filteredStudents = useMemo(() => {
        const normalizedSearch = searchTerm.trim().toLowerCase();

        return roster.students.filter((student) => {
            const isDone = Boolean(roster.doneStudentIds[student.uid]);
            if (statusFilter === 'active' && isDone) return false;
            if (statusFilter === 'done' && !isDone) return false;

            const studentClasses = roster.classesByStudent[student.uid] || [];
            if (classFilter === 'none') {
                if (studentClasses.length > 0) return false;
            } else if (classFilter !== 'all') {
                if (!studentClasses.some((cls) => cls.id === classFilter)) return false;
            }

            if (!normalizedSearch) return true;

            const classText = studentClasses
                .map((cls) => `${cls.name} ${cls.classCode}`)
                .join(' ')
                .toLowerCase();

            return (
                (student.displayName || '').toLowerCase().includes(normalizedSearch) ||
                (student.email || '').toLowerCase().includes(normalizedSearch) ||
                ((student.studentGroup as string | undefined) || '').toLowerCase().includes(normalizedSearch) ||
                classText.includes(normalizedSearch)
            );
        });
    }, [roster.students, roster.classesByStudent, roster.doneStudentIds, searchTerm, classFilter, statusFilter]);

    const activeFilterCount = (classFilter !== 'all' ? 1 : 0) + (statusFilter !== 'active' ? 1 : 0);
    const hasActiveFilters = searchTerm.trim().length > 0 || activeFilterCount > 0;

    const selectedStudents = useMemo(
        () => filteredStudents.filter((student) => selectedIds.has(student.uid)),
        [filteredStudents, selectedIds]
    );

    const selectedStudentEnrolledClassIds = useMemo(() => {
        if (!studentForClass) return [];
        return (roster.classesByStudent[studentForClass.uid] || []).map((cls) => cls.id);
    }, [studentForClass, roster.classesByStudent]);

    // Keep selection set pruned to currently visible students
    useEffect(() => {
        if (selectedIds.size === 0) return;
        const visibleSet = new Set(filteredStudents.map((s) => s.uid));
        setSelectedIds((prev) => {
            let changed = false;
            const next = new Set<string>();
            prev.forEach((id) => {
                if (visibleSet.has(id)) {
                    next.add(id);
                } else {
                    changed = true;
                }
            });
            return changed ? next : prev;
        });
    }, [filteredStudents, selectedIds.size]);

    const buildCurrentOriginState = useCallback(() => createTeacherOriginState({
        originRoute: 'TEACHER_STUDENTS',
        originLabel: 'Students',
        tab: activeTab,
        search: searchTerm,
        filters: { classFilter, statusFilter },
        grouping,
        layout,
        scrollTop: viewportRef.current?.scrollTop ?? 0,
    }), [activeTab, searchTerm, classFilter, statusFilter, grouping, layout]);

    // ============================================================================
    // HANDLERS
    // ============================================================================
    const handleLogout = useCallback(async () => {
        await logout();
        navigateTo('LOGIN', {}, { reason: 'teacher_logout', replace: true });
    }, [logout, navigateTo]);

    const handleSwitchTab = (tab: TeacherStudentsTab) => {
        setActiveTab(tab);
        if (tab === 'requests') {
            setInspectedStudentId(null);
            setSelectionMode(false);
            setSelectedIds(new Set());
        }
        trackAction('switchStudentsTab', { tab });
    };

    const handleSync = async () => {
        trackAction('syncStudents', { tab: activeTab });
        await roster.reload();
    };

    const handleClassFilterChange = (value: string) => {
        setClassFilter(value);
        trackAction('filterStudentsByClass', { classFilter: value });
    };

    const handleClearSearch = () => {
        setSearchTerm('');
        trackAction('clearStudentSearch');
    };

    const handleClearFilters = () => {
        setSearchTerm('');
        setClassFilter('all');
        setStatusFilter('active');
        trackAction('clearStudentFilters');
    };

    const handleToggleSelectionMode = () => {
        setSelectionMode((prev) => {
            if (prev) setSelectedIds(new Set());
            return !prev;
        });
    };

    const handleToggleSelectStudent = (studentId: string) => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(studentId)) {
                next.delete(studentId);
            } else {
                next.add(studentId);
            }
            return next;
        });
    };

    const handleInspectStudent = (student: UserProfile) => {
        setInspectedStudentId(student.uid);
        trackAction('inspectStudent', { studentId: student.uid });
    };

    const handleViewAnalytics = (studentId: string) => {
        trackAction('openStudentAnalytics', { studentId });
        navigateTo(
            'TEACHER_STUDENT_HISTORY',
            { studentId },
            {
                reason: 'view_student_history',
                state: buildCurrentOriginState(),
            }
        );
    };

    const handleReviewClassJoins = () => {
        if (roster.classesWithPendingJoins.length === 1) {
            const target = roster.classesWithPendingJoins[0];
            navigateTo(
                'TEACHER_CLASS_DETAIL',
                { classId: target.id },
                { reason: 'review_class_join_requests', state: buildCurrentOriginState() }
            );
            return;
        }
        if (roster.classesWithPendingJoins.length > 1) {
            setClassJoinChooserOpen(true);
        }
    };

    const handleOpenAddToClass = (student: UserProfile) => {
        trackAction('openAddToClassModal', { studentId: student.uid });
        setStudentForClass(student);
    };

    const handleOpenRelease = (student: UserProfile) => {
        trackAction('openReleaseStudentModal', { studentId: student.uid });
        setStudentToRelease(student);
    };

    const handleOpenRequestModal = (prefillEmail = '') => {
        trackAction('openRequestStudentModal');
        setRequestModalState({ open: true, prefillEmail });
    };

    const handleConfirmAddToClass = async (classId: string) => {
        if (!studentForClass) return;
        const student = studentForClass;
        const studentLabel = getStudentDisplayName(student);
        const targetClass = roster.classes.find((cls) => cls.id === classId);

        const result = await enrollStudent(
            classId,
            student.uid,
            studentLabel,
            student.email,
            { approvalMode: 'active' }
        );

        if (!result.success) {
            const message = result.error || 'Could not add student to class.';
            toast.error(message);
            throw new Error(message);
        }

        trackAction('addStudentToClass', { studentId: student.uid, classId });
        toast.success(
            targetClass
                ? `Added ${studentLabel} to ${targetClass.name}.`
                : `Added ${studentLabel} to class.`
        );
        await roster.reloadClasses();
    };

    const handleConfirmRemoveFromClass = async () => {
        if (!pendingClassRemoval) return;
        const { student, cls } = pendingClassRemoval;
        const studentLabel = getStudentDisplayName(student);
        setConfirmBusy(true);
        try {
            const result = await removeStudentFromClass(cls.id, student.uid);
            if (!result.success) {
                toast.error(result.error || `Could not remove ${studentLabel} from ${cls.name}.`);
                return;
            }
            trackAction('removeStudentFromClass', { studentId: student.uid, classId: cls.id });
            toast.success(`Removed ${studentLabel} from ${cls.name}. Teacher oversight remains unchanged.`);
            setPendingClassRemoval(null);
            await roster.reloadClasses();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : `Could not remove ${studentLabel} from ${cls.name}.`);
        } finally {
            setConfirmBusy(false);
        }
    };

    const handleConfirmDoneChange = async () => {
        if (!pendingDoneAction || pendingDoneAction.students.length === 0) return;
        const { students: targetStudents, markAsDone } = pendingDoneAction;
        setConfirmBusy(true);
        try {
            await roster.setStudentsDone(
                targetStudents.map((s) => s.uid),
                markAsDone
            );
            trackAction(markAsDone ? 'markStudentsDone' : 'restoreStudentsActive', {
                count: targetStudents.length,
            });
            const label = targetStudents.length === 1
                ? getStudentDisplayName(targetStudents[0])
                : `${targetStudents.length} students`;
            toast.success(
                markAsDone
                    ? `Marked ${label} as Done.`
                    : `Restored ${label} to Active.`
            );
            setPendingDoneAction(null);
            setSelectedIds(new Set());
            setSelectionMode(false);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Could not update student status.');
        } finally {
            setConfirmBusy(false);
        }
    };

    const handleConfirmRelease = async () => {
        if (!studentToRelease) return;
        const student = studentToRelease;
        const studentLabel = getStudentDisplayName(student);
        const assignmentIds = (roster.assignmentsByStudent[student.uid] || [])
            .filter((item) => (!user?.uid || item.teacherId === user.uid) && item.status === 'active')
            .map((item) => item.id);

        if (assignmentIds.length === 0) {
            toast.error('No active teacher assignment found for this student.');
            return;
        }

        setConfirmBusy(true);
        try {
            const result = await removeAssignments(assignmentIds, 'Released by teacher');
            const succeededCount = result.releasedIds.length;
            const failureMessages = result.failed.map(
                (item) => item.error || 'Failed to release assignment.'
            );

            if (succeededCount > 0) {
                await roster.reload();
            }

            if (failureMessages.length > 0 || !result.success) {
                const failedCount = Math.max(failureMessages.length, assignmentIds.length - succeededCount);
                const firstError = failureMessages[0] || `Failed to release ${failedCount} assignment(s).`;
                const message = succeededCount > 0
                    ? `Released ${succeededCount} of ${assignmentIds.length} assignments for ${studentLabel}, but ${failedCount} failed: ${firstError}`
                    : firstError;
                if (succeededCount > 0) {
                    trackAction('releaseStudent', {
                        studentId: student.uid,
                        assignmentCount: assignmentIds.length,
                        releasedCount: succeededCount,
                        failedCount,
                    });
                }
                toast.error(message);
                return;
            }

            trackAction('releaseStudent', {
                studentId: student.uid,
                assignmentCount: assignmentIds.length,
            });
            toast.success(`Released ${studentLabel} from your oversight.`);
            if (inspectedStudentId === student.uid) {
                setInspectedStudentId(null);
            }
            setStudentToRelease(null);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Could not release student.');
        } finally {
            setConfirmBusy(false);
        }
    };

    const handleRequestStudent = async (email: string) => {
        if (!user?.uid) {
            const message = 'No teacher account is signed in.';
            toast.error(message);
            throw new Error(message);
        }

        const normalizedEmail = email.trim().toLowerCase();
        const result = await createStudentRequest(user.uid, normalizedEmail);
        if (!result.success) {
            const message = result.error || 'Could not submit student request.';
            toast.error(message);
            throw new Error(message);
        }

        trackAction('requestStudent', { studentEmail: normalizedEmail });
        toast.success(`Requested access to ${normalizedEmail}. Pending admin approval.`);
        await roster.reloadRequests();
    };

    // ============================================================================
    // RENDER GUARDS
    // ============================================================================
    if (authLoading) {
        return (
            <WorkspaceLedgerLayout
                route="TEACHER_STUDENTS"
                pageTitle="Students"
                documentTitle="Students — LuyenTap"
                breadcrumbs={BREADCRUMBS}
                onLogout={handleLogout}
                viewportRef={viewportRef}
            >
                <TeacherStateBlock variant="loading" title="Loading your students..." />
            </WorkspaceLedgerLayout>
        );
    }

    if (!isTeacher) {
        return (
            <div className="ts-access-denied">
                <div className="ts-access-denied__card">
                    <h1>Access Denied</h1>
                    <p>This page is for teachers only. Super admins can manage users in Admin Console.</p>
                    <button
                        type="button"
                        className="teacher-confirm-dialog__btn is-primary"
                        onClick={() => navigateTo('LOGIN', {}, { replace: true })}
                    >
                        Go to Login
                    </button>
                </div>
            </div>
        );
    }

    const bulkActionMarksDone = statusFilter !== 'done';

    const tabsNode = (
        <nav className="ts-tabs" role="tablist" aria-label="Student workspace sections">
            <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'students'}
                className={`ts-tab${activeTab === 'students' ? ' is-active' : ''}`}
                onClick={() => handleSwitchTab('students')}
            >
                <IconUsers size={15} stroke={1.75} aria-hidden="true" />
                <span>Students</span>
            </button>
            <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'requests'}
                className={`ts-tab${activeTab === 'requests' ? ' is-active' : ''}`}
                onClick={() => handleSwitchTab('requests')}
            >
                <IconUserPlus size={15} stroke={1.75} aria-hidden="true" />
                <span>My Requests</span>
                {roster.pendingRequestCount > 0 && (
                    <span className="ts-count-pill" data-testid="stat-pending-requests">
                        {roster.pendingRequestCount}
                    </span>
                )}
            </button>
        </nav>
    );

    const selectionDockNode = activeTab === 'students' && selectionMode && selectedStudents.length > 0 ? (
        <div className="ts-selection-dock" role="region" aria-label="Bulk student actions">
            <span className="ts-selection-dock__count">
                <strong>{selectedStudents.length}</strong>{' '}
                {selectedStudents.length === 1 ? 'student' : 'students'} selected
            </span>
            <div className="ts-selection-dock__actions">
                <button
                    type="button"
                    className="ts-selection-dock__btn is-primary"
                    onClick={() =>
                        setPendingDoneAction({
                            students: selectedStudents,
                            markAsDone: bulkActionMarksDone,
                        })
                    }
                >
                    {bulkActionMarksDone ? 'Mark as Done' : 'Restore to Active'}
                </button>
                <button
                    type="button"
                    className="ts-selection-dock__btn"
                    onClick={() => {
                        setSelectedIds(new Set());
                        setSelectionMode(false);
                    }}
                >
                    Clear
                </button>
            </div>
        </div>
    ) : null;

    const inspectorNode = inspectedStudent ? (
        <StudentInspectorPanel
            student={inspectedStudent}
            teacherId={user?.uid}
            classes={roster.classesByStudent[inspectedStudent.uid] || []}
            isDone={Boolean(roster.doneStudentIds[inspectedStudent.uid])}
            onClose={() => setInspectedStudentId(null)}
            onAddToClass={handleOpenAddToClass}
            onRemoveFromClass={(student, cls) => setPendingClassRemoval({ student, cls })}
            onOpenFullHistory={handleViewAnalytics}
            onToggleDone={(student, markAsDone) =>
                setPendingDoneAction({ students: [student], markAsDone })
            }
            onReleaseStudent={handleOpenRelease}
        />
    ) : null;

    return (
        <WorkspaceLedgerLayout
            route="TEACHER_STUDENTS"
            pageTitle="Students"
            documentTitle="Students — LuyenTap"
            breadcrumbs={BREADCRUMBS}
            onLogout={handleLogout}
            viewportRef={viewportRef}
            mainClassName="ts-page-main"
            inspector={inspectorNode}
            inspectorOpen={Boolean(inspectedStudent)}
            selectionDock={selectionDockNode}
            topContext={
                <StudentsMetricsAndAttention
                    activeCount={activeStudentsCount}
                    totalCount={roster.verifiedStudentCount}
                    expectedCount={roster.expectedStudentCount}
                    isPartial={roster.isPartial}
                    newLast30DaysCount={roster.newLast30DaysCount}
                    doneCount={doneCount}
                    classesWithPendingJoins={roster.classesWithPendingJoins}
                    totalPendingClassJoins={roster.totalPendingClassJoins}
                    onReviewClassJoins={handleReviewClassJoins}
                />
            }
            tabs={tabsNode}
            toolbar={
                activeTab === 'students' ? (
                    <StudentsFilterBar
                        grouping={grouping}
                        onGroupingChange={setGrouping}
                        searchTerm={searchTerm}
                        onSearchChange={setSearchTerm}
                        onClearSearch={handleClearSearch}
                        statusFilter={statusFilter}
                        onStatusFilterChange={setStatusFilter}
                        classFilter={classFilter}
                        onClassFilterChange={handleClassFilterChange}
                        classOptions={roster.classOptions}
                        doneCount={doneCount}
                        activeFilterCount={activeFilterCount}
                        onClearFilters={handleClearFilters}
                        layout={layout}
                        onLayoutChange={setLayout}
                        selectionMode={selectionMode}
                        onToggleSelectionMode={handleToggleSelectionMode}
                        syncing={roster.loading || roster.refreshing}
                        onSync={() => void handleSync()}
                    />
                ) : undefined
            }
        >
            {activeTab === 'students' ? (
                <div className="ts-roster-body">
                    {(roster.error || roster.classesError) && (
                        <div className="ts-recovery-stack">
                            {roster.error && (
                                <TeacherStateBlock
                                    variant={roster.isPartial ? 'partial' : 'error'}
                                    title={roster.error}
                                    actionLabel="Retry roster"
                                    onAction={() => void handleSync()}
                                    compact
                                />
                            )}
                            {roster.classesError && (
                                <TeacherStateBlock
                                    variant="error"
                                    title={roster.classesError}
                                    actionLabel="Retry classes"
                                    onAction={() => void roster.reloadClasses()}
                                    compact
                                />
                            )}
                        </div>
                    )}

                    {roster.loading ? (
                        <TeacherStateBlock variant="loading" title="Loading your students..." />
                    ) : roster.students.length === 0 ? (
                        roster.error ? null : (
                            <TeacherStateBlock
                                variant="empty"
                                title="No students assigned yet"
                                detail="Request access to an existing student by email to start managing their classes and progress."
                                actionLabel="Request Student"
                                onAction={() => handleOpenRequestModal()}
                            />
                        )
                    ) : filteredStudents.length === 0 ? (
                        <TeacherStateBlock
                            variant="empty"
                            title={
                                statusFilter === 'done' && !searchTerm.trim() && classFilter === 'all'
                                    ? 'No Done students yet'
                                    : 'No students match your filter'
                            }
                            detail={
                                statusFilter === 'done' && !searchTerm.trim() && classFilter === 'all'
                                    ? 'Students you mark as Done appear here while keeping their class memberships and history.'
                                    : 'Try adjusting your search or filter selections.'
                            }
                            actionLabel={hasActiveFilters ? 'Clear Filters' : undefined}
                            onAction={hasActiveFilters ? handleClearFilters : undefined}
                        />
                    ) : (
                        <>
                            <div className="ts-roster-meta">
                                <span>
                                    Showing <strong>{filteredStudents.length}</strong>{' '}
                                    {filteredStudents.length === 1 ? 'student' : 'students'}
                                    {statusFilter === 'done'
                                        ? ' · Done'
                                        : statusFilter === 'all'
                                            ? ' · All'
                                            : ''}
                                </span>
                                <div className="ts-roster-meta__right">
                                    {hasActiveFilters && (
                                        <button
                                            type="button"
                                            className="ts-mini-link"
                                            onClick={handleClearFilters}
                                        >
                                            Clear Filters
                                        </button>
                                    )}
                                    <span>Sort: <strong>Name · A–Z</strong></span>
                                </div>
                            </div>

                            <StudentsRosterView
                                students={filteredStudents}
                                classes={roster.classes}
                                classesByStudent={roster.classesByStudent}
                                doneStudentIds={roster.doneStudentIds}
                                grouping={grouping}
                                layout={layout}
                                selectionMode={selectionMode}
                                selectedIds={selectedIds}
                                inspectedStudentId={inspectedStudentId}
                                onInspectStudent={handleInspectStudent}
                                onToggleSelectStudent={handleToggleSelectStudent}
                                onAddToClass={handleOpenAddToClass}
                                onToggleDone={(student, markAsDone) =>
                                    setPendingDoneAction({ students: [student], markAsDone })
                                }
                                onReleaseStudent={handleOpenRelease}
                            />
                        </>
                    )}
                </div>
            ) : (
                <StudentsRequestsPanel
                    requests={roster.requests}
                    studentsByEmail={studentsByEmail}
                    error={roster.requestsError}
                    syncing={roster.loading || roster.refreshing}
                    onSync={() => void handleSync()}
                    onRetryRequests={() => void roster.reloadRequests()}
                    onOpenRequestModal={handleOpenRequestModal}
                    onViewApprovedStudent={(student) => {
                        setActiveTab('students');
                        setStatusFilter('all');
                        setInspectedStudentId(student.uid);
                    }}
                />
            )}

            {/* Floating Request Student action (hidden while inspector is open) */}
            {!inspectedStudent && (
                <button
                    type="button"
                    className={`ts-request-fab${selectionMode && selectedStudents.length > 0 ? ' is-raised' : ''}`}
                    aria-label="Request Student"
                    onClick={() => handleOpenRequestModal()}
                >
                    <IconPlus size={17} stroke={2} aria-hidden="true" />
                    <span>Request Student</span>
                </button>
            )}

            {/* Warm Editorial Native <dialog> Modals */}
            <StudentsRequestModal
                opened={requestModalState.open}
                initialEmail={requestModalState.prefillEmail}
                pendingEmails={pendingRequestEmails}
                onClose={() => setRequestModalState({ open: false, prefillEmail: '' })}
                onSubmit={handleRequestStudent}
            />

            <StudentsAddToClassModal
                opened={Boolean(studentForClass)}
                student={studentForClass}
                classes={roster.classOptions}
                enrolledClassIds={selectedStudentEnrolledClassIds}
                onClose={() => setStudentForClass(null)}
                onConfirm={handleConfirmAddToClass}
            />

            <StudentsClassJoinChooserModal
                opened={classJoinChooserOpen}
                classes={roster.classesWithPendingJoins}
                onClose={() => setClassJoinChooserOpen(false)}
                onOpenClass={(classId) =>
                    navigateTo(
                        'TEACHER_CLASS_DETAIL',
                        { classId },
                        { reason: 'review_class_join_requests', state: buildCurrentOriginState() }
                    )
                }
            />

            <TeacherConfirmDialog
                open={Boolean(pendingClassRemoval)}
                title={
                    pendingClassRemoval
                        ? `Remove from ${pendingClassRemoval.cls.name}?`
                        : 'Remove from class?'
                }
                message={
                    pendingClassRemoval
                        ? `Only ${getStudentDisplayName(pendingClassRemoval.student)}'s membership in ${pendingClassRemoval.cls.name} and its class-derived access will be removed. Other classes and your teacher oversight remain unchanged.`
                        : ''
                }
                confirmLabel={confirmBusy ? 'Removing...' : 'Remove from class'}
                cancelLabel="Keep membership"
                tone="danger"
                busy={confirmBusy}
                onCancel={() => setPendingClassRemoval(null)}
                onConfirm={handleConfirmRemoveFromClass}
            />

            <TeacherConfirmDialog
                open={Boolean(pendingDoneAction)}
                title={
                    pendingDoneAction
                        ? pendingDoneAction.markAsDone
                            ? pendingDoneAction.students.length === 1
                                ? `Mark ${getStudentDisplayName(pendingDoneAction.students[0])} as Done?`
                                : `Mark ${pendingDoneAction.students.length} students as Done?`
                            : pendingDoneAction.students.length === 1
                                ? `Restore ${getStudentDisplayName(pendingDoneAction.students[0])} to Active?`
                                : `Restore ${pendingDoneAction.students.length} students to Active?`
                        : ''
                }
                message={
                    pendingDoneAction?.markAsDone
                        ? 'This changes the teaching-engagement classification only. Class memberships, teacher oversight, and the student account remain unchanged.'
                        : 'Existing teacher relationships and class memberships are preserved. The student returns to your Active roster.'
                }
                confirmLabel={
                    confirmBusy
                        ? 'Saving...'
                        : pendingDoneAction?.markAsDone
                            ? 'Mark as Done'
                            : 'Restore to Active'
                }
                cancelLabel="Cancel"
                busy={confirmBusy}
                onCancel={() => setPendingDoneAction(null)}
                onConfirm={handleConfirmDoneChange}
            >
                {pendingDoneAction && pendingDoneAction.students.length > 1 && (
                    <div className="ts-confirm-list">
                        {pendingDoneAction.students.map((student) => (
                            <span key={student.uid}>· {getStudentDisplayName(student)}</span>
                        ))}
                    </div>
                )}
            </TeacherConfirmDialog>

            <TeacherConfirmDialog
                open={Boolean(studentToRelease)}
                title={
                    studentToRelease
                        ? `Release ${getStudentDisplayName(studentToRelease)} from your oversight?`
                        : 'Release student?'
                }
                message="This ends your teacher–student oversight relationship and revokes access to protected Student History. Existing class memberships and course enrollments remain in place."
                confirmLabel={confirmBusy ? 'Releasing...' : 'Confirm Release'}
                cancelLabel="Keep oversight"
                tone="danger"
                busy={confirmBusy}
                onCancel={() => setStudentToRelease(null)}
                onConfirm={handleConfirmRelease}
            />
        </WorkspaceLedgerLayout>
    );
};

export default TeacherStudentsPage;
