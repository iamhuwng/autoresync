/**
 * TeacherGradingPage — Tier 2 Overhaul onto persistent TeacherShellRoute +
 * WorkspaceLedgerLayout (Archetype 2) + TeacherContextualInspector.
 *
 * Routes: /teacher/grading and /teacher/grading/writing
 * Policy: IELTS Writing & THCS Grading are both active, unlocked first-class tabs (T-Q36).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
    IconAlertTriangle,
    IconClipboardCheck,
    IconEdit,
    IconPlus,
    IconRefresh,
    IconSearch,
    IconX,
} from '@tabler/icons-react';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import {
    WorkspaceLedgerLayout,
    TeacherMetricStrip,
    TeacherUnderlineTabs,
    TeacherFloatingAction,
    TeacherStateBlock,
    createTeacherOriginState,
    readTeacherOriginState,
    toast,
    type TeacherBreadcrumbItem,
    type TeacherMetricItem,
    type TeacherUnderlineTabItem,
} from '../components/teacher-ui';
import { GradingTestCard } from '../components/thcs-grading/GradingTestCard';
import ImportWritingSubmissionModal from '../components/writing-grading/ImportWritingSubmissionModal';
import type { WritingExternalSubmissionImportResult } from '../services/writingExternalSubmissionImport.service';
import type { WritingSubmission } from '../types/ielts-writing.types';
import {
    EMPTY_WRITING_FILTERS,
    computeGradingMetrics,
    countActiveWritingFilters,
    filterAndSortWritingSubmissions,
    filterThcsCards,
    getWritingQueueStatus,
    restoreGradingStateFromOrigin,
    serializeGradingOriginFilters,
    type GradingTab,
    type ThcsReviewFilter,
    type WritingFilterSelection,
    type WritingQueueScope,
    type WritingSortOption,
} from './teacher-grading/gradingPresentation';
import { useTeacherGradingData } from './teacher-grading/useTeacherGradingData';
import { WritingFilterChips, WritingFilterMenu } from './teacher-grading/WritingFilterMenu';
import { WritingLedgerView } from './teacher-grading/WritingLedgerView';
import { WritingInspectorPanel } from './teacher-grading/WritingInspectorPanel';
import './TeacherGradingPage.css';

const BREADCRUMBS: readonly TeacherBreadcrumbItem[] = [
    { label: 'Home', route: 'TEACHER_HOME' },
    { label: 'Grading' },
];

export function TeacherGradingPage(): React.ReactElement {
    const location = useLocation();
    const { user, logout } = useAuth();
    const { navigateTo } = useNavigation('teacher');
    const { trackAction } = useFeatureTracking(FEATURE_IDS.grading);

    const restoredOrigin = useMemo(() => readTeacherOriginState(location.state), [location.state]);
    const legacyLocationTab = (location.state as { tab?: unknown } | null)?.tab;
    const initialState = useMemo(
        () => restoreGradingStateFromOrigin(restoredOrigin, legacyLocationTab),
        [restoredOrigin, legacyLocationTab]
    );

    const [gradingTab, setGradingTab] = useState<GradingTab>(initialState.tab);
    const [writingSearch, setWritingSearch] = useState<string>(
        initialState.tab === 'writing' ? initialState.search : ''
    );
    const [thcsSearch, setThcsSearch] = useState<string>(
        initialState.tab === 'thcs' ? initialState.search : ''
    );
    const [writingFilters, setWritingFilters] = useState<WritingFilterSelection>(
        initialState.writingFilters
    );
    const [writingSort, setWritingSort] = useState<WritingSortOption>(initialState.writingSort);
    const [writingScope, setWritingScope] = useState<WritingQueueScope>(initialState.writingScope);
    const [thcsFilter, setThcsFilter] = useState<ThcsReviewFilter>(initialState.thcsFilter);
    const [inspectedSubmissionId, setInspectedSubmissionId] = useState<string | null>(null);
    const [importModalOpen, setImportModalOpen] = useState(false);

    const viewportRef = useRef<HTMLDivElement | null>(null);
    const scrollRestoredRef = useRef(false);

    // Sync explicit inbound tab change when navigating to /teacher/grading with location.state
    useEffect(() => {
        if (restoredOrigin) {
            const restored = restoreGradingStateFromOrigin(restoredOrigin, legacyLocationTab);
            setGradingTab(restored.tab);
            if (restored.tab === 'writing') {
                setWritingSearch(restored.search);
            } else {
                setThcsSearch(restored.search);
            }
            setWritingFilters(restored.writingFilters);
            setWritingSort(restored.writingSort);
            setWritingScope(restored.writingScope);
            setThcsFilter(restored.thcsFilter);
        } else if (legacyLocationTab === 'thcs') {
            setGradingTab('thcs');
        } else if (legacyLocationTab === 'writing') {
            setGradingTab('writing');
        }
    }, [restoredOrigin, legacyLocationTab]);

    const {
        writingSubmissions,
        writingLoading,
        writingError,
        reloadWriting,
        recentGradedSubmissions,
        recentGradedLoading,
        recentGradedError,
        recentGradedLoaded,
        reloadRecentGraded,
        thcsCards,
        thcsLoading,
        thcsError,
        reloadThcs,
    } = useTeacherGradingData(user?.uid);

    // Lazy-load recently graded list when switching into Recently graded scope
    useEffect(() => {
        if (gradingTab === 'writing' && writingScope === 'graded' && !recentGradedLoaded && !recentGradedLoading) {
            void reloadRecentGraded();
        }
    }, [gradingTab, recentGradedLoaded, recentGradedLoading, reloadRecentGraded, writingScope]);

    // Restore scroll position once data settles when returning via TeacherOriginState
    useEffect(() => {
        if (
            scrollRestoredRef.current ||
            !restoredOrigin?.scrollTop ||
            !viewportRef.current ||
            (gradingTab === 'writing' ? writingLoading : thcsLoading)
        ) {
            return;
        }
        scrollRestoredRef.current = true;
        viewportRef.current.scrollTop = restoredOrigin.scrollTop;
    }, [gradingTab, restoredOrigin?.scrollTop, thcsLoading, writingLoading]);

    const activeWritingPool = writingScope === 'graded' ? recentGradedSubmissions : writingSubmissions;
    const activeWritingLoading = writingScope === 'graded' ? recentGradedLoading : writingLoading;
    const activeWritingError = writingScope === 'graded' ? recentGradedError : writingError;

    const filteredWriting = useMemo(
        () =>
            filterAndSortWritingSubmissions(activeWritingPool, {
                search: writingSearch,
                filters: writingScope === 'graded'
                    ? { ...writingFilters, statuses: [] }
                    : writingFilters,
                sort: writingSort,
                currentTeacherId: user?.uid,
            }),
        [activeWritingPool, writingScope, writingSearch, writingFilters, writingSort, user?.uid]
    );

    const filteredThcs = useMemo(
        () => filterThcsCards(thcsCards, thcsSearch, thcsFilter),
        [thcsCards, thcsSearch, thcsFilter]
    );

    const metrics = useMemo(
        () => computeGradingMetrics(writingSubmissions, thcsCards, user?.uid),
        [writingSubmissions, thcsCards, user?.uid]
    );

    // Reconcile/close stale open inspector if item disappears after refresh or filtering
    const inspectedSubmission = useMemo(() => {
        if (gradingTab !== 'writing' || !inspectedSubmissionId) {
            return null;
        }
        return filteredWriting.find((item) => item.id === inspectedSubmissionId) ?? null;
    }, [filteredWriting, gradingTab, inspectedSubmissionId]);

    useEffect(() => {
        if (inspectedSubmissionId && !inspectedSubmission) {
            setInspectedSubmissionId(null);
        }
    }, [inspectedSubmission, inspectedSubmissionId]);

    const buildCurrentOriginState = useCallback(
        (overrides?: {
            readonly tab?: GradingTab;
            readonly search?: string;
            readonly writingFilters?: WritingFilterSelection;
            readonly writingSort?: WritingSortOption;
            readonly writingScope?: WritingQueueScope;
            readonly thcsFilter?: ThcsReviewFilter;
        }) => {
            const nextTab = overrides?.tab ?? gradingTab;
            const nextSearch =
                overrides?.search !== undefined
                    ? overrides.search
                    : nextTab === 'writing'
                        ? writingSearch
                        : thcsSearch;
            const nextWritingFilters = overrides?.writingFilters ?? writingFilters;
            const nextWritingSort = overrides?.writingSort ?? writingSort;
            const nextWritingScope = overrides?.writingScope ?? writingScope;
            const nextThcsFilter = overrides?.thcsFilter ?? thcsFilter;

            return createTeacherOriginState({
                originRoute: 'TEACHER_GRADING_QUEUE',
                originLabel: 'Grading',
                tab: nextTab,
                search: nextSearch,
                filters: serializeGradingOriginFilters({
                    writingFilters: nextWritingFilters,
                    writingSort: nextWritingSort,
                    writingScope: nextWritingScope,
                    thcsFilter: nextThcsFilter,
                }),
                scrollTop: viewportRef.current?.scrollTop ?? 0,
            });
        },
        [gradingTab, writingSearch, thcsSearch, writingFilters, writingSort, writingScope, thcsFilter]
    );

    const handleLogout = useCallback(async () => {
        try {
            await logout();
            navigateTo('LOGIN', {}, { reason: 'teacher_logout', replace: true });
        } catch (err) {
            console.error('Logout error:', err);
        }
    }, [logout, navigateTo]);

    const handleSwitchTab = useCallback(
        (nextTab: GradingTab) => {
            setGradingTab(nextTab);
            if (nextTab !== 'writing') {
                setInspectedSubmissionId(null);
            }
            trackAction('switchTab', { tab: nextTab, surface: 'teacher_grading_queue' });
        },
        [trackAction]
    );

    const handleRefreshActiveQueue = useCallback(() => {
        trackAction('refreshQueue', { tab: gradingTab, scope: writingScope });
        if (gradingTab === 'writing') {
            if (writingScope === 'graded') {
                void reloadRecentGraded();
            } else {
                void reloadWriting();
            }
        } else {
            void reloadThcs();
        }
    }, [gradingTab, reloadRecentGraded, reloadThcs, reloadWriting, trackAction, writingScope]);

    const handleWritingFilterChange = useCallback(
        (next: WritingFilterSelection) => {
            setWritingFilters(next);
            trackAction('filterQueue', {
                tab: 'writing',
                sources: next.sources,
                statuses: next.statuses,
                signals: next.signals,
            });
        },
        [trackAction]
    );

    const handleRemoveFilterChip = useCallback(
        (group: 'sources' | 'statuses' | 'signals', value: string) => {
            setWritingFilters((prev) => ({
                ...prev,
                [group]: (prev[group] as readonly string[]).filter((item) => item !== value),
            }));
        },
        []
    );

    const handleClearWritingFilters = useCallback(() => {
        setWritingFilters(EMPTY_WRITING_FILTERS);
        setWritingSearch('');
        trackAction('filterQueue', { tab: 'writing', reset: true });
    }, [trackAction]);

    const handleResetThcsFilters = useCallback(() => {
        setThcsSearch('');
        setThcsFilter('all');
        trackAction('filterQueue', { tab: 'thcs', reset: true });
    }, [trackAction]);

    const handlePreviewSubmission = useCallback(
        (submission: WritingSubmission) => {
            setInspectedSubmissionId((current) => {
                const next = current === submission.id ? null : submission.id;
                if (next) {
                    trackAction('previewSubmission', {
                        submissionId: submission.id,
                        contextType: submission.context?.type,
                    });
                }
                return next;
            });
        },
        [trackAction]
    );

    const handleOpenWritingSubmission = useCallback(
        (submission: WritingSubmission, source: 'button' | 'inspector') => {
            const status = getWritingQueueStatus(submission, user?.uid);
            const gradingIntent = status.key === 'draft'
                ? 'resume'
                : status.key === 'pending'
                    ? 'grade'
                    : 'inspect';
            const queueSubmissionIds = writingScope === 'pending'
                ? filteredWriting
                    .filter((item) => {
                        const itemStatus = getWritingQueueStatus(item, user?.uid);
                        return itemStatus.key === 'pending' || itemStatus.key === 'draft';
                    })
                    .map((item) => item.id)
                : [];

            trackAction('openSubmission', {
                source: `teacher_grading_queue_${source}`,
                submissionId: submission.id,
                queueState: status.analyticsState,
                contextType: submission.context?.type,
            });

            navigateTo(
                'TEACHER_GRADING_DETAIL',
                { submissionId: submission.id },
                {
                    reason: 'teacher_open_writing_submission',
                    state: {
                        ...buildCurrentOriginState(),
                        gradingIntent,
                        queueSubmissionIds,
                    },
                }
            );
        },
        [buildCurrentOriginState, filteredWriting, navigateTo, trackAction, user?.uid, writingScope]
    );

    const handleOpenStudentHistory = useCallback(
        (studentId: string) => {
            const normalizedStudentId = studentId.trim();
            if (!normalizedStudentId) return;

            trackAction('openStudentHistory', {
                studentId: normalizedStudentId,
                source: 'teacher_grading_queue',
            });

            navigateTo(
                'TEACHER_STUDENT_HISTORY',
                { studentId: normalizedStudentId },
                {
                    reason: 'teacher_grading_student_history',
                    state: buildCurrentOriginState(),
                }
            );
        },
        [buildCurrentOriginState, navigateTo, trackAction]
    );

    const handleOpenThcsGrading = useCallback(
        (sessionCode: string) => {
            trackAction('openThcsGrading', { sessionCode });
            navigateTo(
                'TEACHER_TEST_MONITOR',
                { sessionCode },
                {
                    reason: 'teacher_open_thcs_grading',
                    state: buildCurrentOriginState(),
                }
            );
        },
        [buildCurrentOriginState, navigateTo, trackAction]
    );

    const handleOpenImportModal = useCallback(() => {
        trackAction('importSubmissionOpen', {
            source: 'teacher_grading_writing_tab',
        });
        setInspectedSubmissionId(null);
        setImportModalOpen(true);
    }, [trackAction]);

    const handleWritingImportComplete = useCallback(
        async (
            result: WritingExternalSubmissionImportResult,
            options: { gradeNow: boolean }
        ) => {
            const nextFilters: WritingFilterSelection = {
                sources: ['homework'],
                statuses: [],
                signals: [],
            };

            setImportModalOpen(false);
            setGradingTab('writing');
            setWritingScope('pending');
            setWritingFilters(nextFilters);
            setWritingSearch('');

            await reloadWriting();

            toast.success(
                options.gradeNow
                    ? 'Imported writing submission. Opening grading desk.'
                    : 'Imported writing submission into the Homework queue.'
            );

            if (options.gradeNow) {
                navigateTo(
                    'TEACHER_GRADING_DETAIL',
                    { submissionId: result.submissionId },
                    {
                        reason: 'teacher_import_writing_submission_grade_now',
                        state: {
                            ...buildCurrentOriginState({
                                tab: 'writing',
                                search: '',
                                writingScope: 'pending',
                                writingFilters: nextFilters,
                            }),
                            gradingIntent: 'import',
                        },
                    }
                );
            }
        },
        [buildCurrentOriginState, navigateTo, reloadWriting]
    );

    const metricItems: readonly TeacherMetricItem[] = useMemo(() => {
        const attentionParts: string[] = [];
        if (metrics.pasteAlertCount > 0) {
            attentionParts.push(`${metrics.pasteAlertCount} paste`);
        }
        if (metrics.lateCount > 0) {
            attentionParts.push(`${metrics.lateCount} late`);
        }
        if (metrics.overdueThcsCount > 0) {
            attentionParts.push(`${metrics.overdueThcsCount} overdue`);
        }

        return [
            {
                id: 'needs-grading',
                label: 'Needs grading',
                value: metrics.totalNeedsGrading,
                note: `${metrics.writingCount} Writing · ${metrics.thcsPendingCount} THCS`,
                icon: <IconClipboardCheck size={16} stroke={1.85} />,
                testId: 'grading-metric-total',
            },
            {
                id: 'my-drafts',
                label: 'My drafts',
                value: metrics.myDraftCount,
                note:
                    metrics.lockConflictCount > 0
                        ? `${metrics.lockConflictCount} lock ${metrics.lockConflictCount === 1 ? 'conflict' : 'conflicts'}`
                        : 'Ready to resume',
                icon: <IconEdit size={16} stroke={1.85} />,
                testId: 'grading-metric-drafts',
            },
            {
                id: 'attention',
                label: 'Attention',
                value: metrics.attentionCount,
                note: attentionParts.length > 0 ? attentionParts.join(' · ') : 'No alerts flagged',
                icon: <IconAlertTriangle size={16} stroke={1.85} />,
                testId: 'grading-metric-attention',
            },
        ];
    }, [metrics]);

    const tabItems: readonly TeacherUnderlineTabItem<GradingTab>[] = useMemo(
        () => [
            {
                id: 'writing',
                label: 'IELTS Writing',
                count: metrics.writingCount,
                countTestId: 'grading-tab-writing-count',
            },
            {
                id: 'thcs',
                label: 'THCS Grading',
                count: metrics.thcsPendingCount,
                countTestId: 'grading-tab-thcs-count',
            },
        ],
        [metrics.thcsPendingCount, metrics.writingCount]
    );

    const hasActiveWritingFilters =
        Boolean(writingSearch.trim()) || countActiveWritingFilters(writingFilters) > 0;
    const hasActiveThcsFilters = Boolean(thcsSearch.trim()) || thcsFilter !== 'all';
    const inspectorOpen = Boolean(inspectedSubmission);

    const tabsRegion = (
        <div className="tg-tabs-row">
            <TeacherUnderlineTabs
                items={tabItems}
                activeId={gradingTab}
                onChange={handleSwitchTab}
                ariaLabel="Grading queues"
            />
            <div className="tg-tabs-aside">
                <span
                    className="tg-timezone-pill"
                    title="All timestamps displayed in Vietnam Standard Time (Asia/Ho_Chi_Minh)"
                >
                    ICT · UTC+7
                </span>
                <TeacherFloatingAction
                    label="Import submission"
                    icon={<IconPlus size={15} stroke={2} aria-hidden="true" />}
                    hidden={gradingTab !== 'writing' || importModalOpen || !user?.uid}
                    className="tg-import-action"
                    onClick={handleOpenImportModal}
                />
            </div>
        </div>
    );

    const toolbarRegion =
        gradingTab === 'writing' ? (
            <div className="tg-toolbar-stack">
                <div className="tg-toolbar">
                    <div className="tg-search-wrap">
                        <span className="tg-search-icon" aria-hidden="true">
                            <IconSearch size={15} stroke={1.85} />
                        </span>
                        <input
                            type="search"
                            className="tg-search-input"
                            placeholder="Search student or prompt..."
                            aria-label="Search writing submissions"
                            value={writingSearch}
                            onChange={(event) => setWritingSearch(event.target.value)}
                        />
                        {writingSearch && (
                            <button
                                type="button"
                                className="tg-search-clear"
                                aria-label="Clear writing search"
                                onClick={() => setWritingSearch('')}
                            >
                                <IconX size={13} stroke={2} aria-hidden="true" />
                            </button>
                        )}
                    </div>

                    <div className="tg-segmented" role="group" aria-label="Submission status view">
                        <button
                            type="button"
                            aria-pressed={writingScope === 'pending'}
                            onClick={() => {
                                setWritingScope('pending');
                                setInspectedSubmissionId(null);
                            }}
                        >
                            Pending
                        </button>
                        <button
                            type="button"
                            aria-pressed={writingScope === 'graded'}
                            onClick={() => {
                                setWritingScope('graded');
                                setInspectedSubmissionId(null);
                            }}
                        >
                            Recently graded
                        </button>
                    </div>

                    <WritingFilterMenu
                        filters={writingFilters}
                        onChange={handleWritingFilterChange}
                        onClearAll={handleClearWritingFilters}
                    />

                    <div className="tg-segmented" role="group" aria-label="Sort submissions">
                        <button
                            type="button"
                            aria-pressed={writingSort === 'newest'}
                            onClick={() => setWritingSort('newest')}
                        >
                            Newest
                        </button>
                        <button
                            type="button"
                            aria-pressed={writingSort === 'oldest'}
                            onClick={() => setWritingSort('oldest')}
                        >
                            Oldest
                        </button>
                    </div>

                    <button
                        type="button"
                        className="tg-icon-btn"
                        aria-label="Refresh queue"
                        disabled={activeWritingLoading}
                        onClick={handleRefreshActiveQueue}
                    >
                        <IconRefresh size={15} stroke={1.85} aria-hidden="true" />
                    </button>
                </div>

                <WritingFilterChips
                    filters={writingFilters}
                    onRemove={handleRemoveFilterChip}
                    onClearAll={handleClearWritingFilters}
                />
            </div>
        ) : (
            <div className="tg-toolbar">
                <div className="tg-search-wrap">
                    <span className="tg-search-icon" aria-hidden="true">
                        <IconSearch size={15} stroke={1.85} />
                    </span>
                    <input
                        type="search"
                        className="tg-search-input"
                        placeholder="Search THCS tests..."
                        aria-label="Search THCS tests"
                        value={thcsSearch}
                        onChange={(event) => setThcsSearch(event.target.value)}
                    />
                    {thcsSearch && (
                        <button
                            type="button"
                            className="tg-search-clear"
                            aria-label="Clear THCS search"
                            onClick={() => setThcsSearch('')}
                        >
                            <IconX size={13} stroke={2} aria-hidden="true" />
                        </button>
                    )}
                </div>

                <div className="tg-segmented" role="group" aria-label="Filter THCS tests">
                    <button
                        type="button"
                        aria-pressed={thcsFilter === 'all'}
                        onClick={() => setThcsFilter('all')}
                    >
                        All tests
                    </button>
                    <button
                        type="button"
                        aria-pressed={thcsFilter === 'pending'}
                        onClick={() => setThcsFilter('pending')}
                    >
                        Needs review
                    </button>
                </div>

                <button
                    type="button"
                    className="tg-icon-btn"
                    aria-label="Refresh queue"
                    disabled={thcsLoading}
                    onClick={handleRefreshActiveQueue}
                >
                    <IconRefresh size={15} stroke={1.85} aria-hidden="true" />
                </button>
            </div>
        );

    return (
        <>
            <WorkspaceLedgerLayout
                route="TEACHER_GRADING"
                pageTitle="Grading"
                documentTitle="Grading | LuyenTap"
                breadcrumbs={BREADCRUMBS}
                onLogout={handleLogout}
                onWorkspaceAction={trackAction}
                viewportRef={viewportRef}
                mainClassName="tg-page-main"
                topContext={
                    <TeacherMetricStrip items={metricItems} ariaLabel="Grading queue summary" />
                }
                tabs={tabsRegion}
                toolbar={toolbarRegion}
                inspectorOpen={inspectorOpen}
                inspector={
                    <WritingInspectorPanel
                        submission={inspectedSubmission}
                        currentTeacherId={user?.uid}
                        onClose={() => setInspectedSubmissionId(null)}
                        onOpenGrading={handleOpenWritingSubmission}
                        onOpenStudent={handleOpenStudentHistory}
                    />
                }
            >
                {gradingTab === 'writing' ? (
                    activeWritingLoading ? (
                        <div className="tg-state-pad">
                            <TeacherStateBlock
                                variant="loading"
                                title={
                                    writingScope === 'graded'
                                        ? 'Loading recently graded submissions...'
                                        : 'Loading writing submissions...'
                                }
                                detail={
                                    writingScope === 'graded'
                                        ? 'Checking your recently published IELTS Writing evaluations.'
                                        : 'Checking pending IELTS Writing essays across Homework, Live Sessions, and Solo Practice.'
                                }
                            />
                        </div>
                    ) : activeWritingError ? (
                        <div className="tg-state-pad">
                            <TeacherStateBlock
                                variant="error"
                                title="Could not load writing queue"
                                detail={activeWritingError}
                                actionLabel="Retry"
                                onAction={() => void (writingScope === 'graded' ? reloadRecentGraded() : reloadWriting())}
                            />
                        </div>
                    ) : filteredWriting.length === 0 ? (
                        <div className="tg-state-pad">
                            <TeacherStateBlock
                                variant="empty"
                                title={
                                    hasActiveWritingFilters
                                        ? 'No matching submissions'
                                        : writingScope === 'graded'
                                            ? 'No recently graded submissions'
                                            : 'No pending reviews'
                                }
                                detail={
                                    hasActiveWritingFilters
                                        ? 'No IELTS Writing submissions match the current search or filters.'
                                        : writingScope === 'graded'
                                            ? 'Published writing evaluations you have graded will appear here for quick reopening.'
                                            : 'All writing submissions have been graded. Check back later or import an offline homework essay.'
                                }
                                actionLabel={hasActiveWritingFilters ? 'Reset filters' : undefined}
                                onAction={hasActiveWritingFilters ? handleClearWritingFilters : undefined}
                            />
                        </div>
                    ) : (
                        <WritingLedgerView
                            submissions={filteredWriting}
                            currentTeacherId={user?.uid}
                            inspectedId={inspectedSubmission?.id ?? null}
                            onPreview={handlePreviewSubmission}
                            onOpenGrading={handleOpenWritingSubmission}
                            onOpenStudent={handleOpenStudentHistory}
                        />
                    )
                ) : thcsLoading ? (
                    <div className="tg-state-pad">
                        <TeacherStateBlock
                            variant="loading"
                            title="Loading THCS grading queue..."
                            detail="Gathering writing questions across your THCS sessions."
                        />
                    </div>
                ) : thcsError ? (
                    <div className="tg-state-pad">
                        <TeacherStateBlock
                            variant="error"
                            title="Could not load THCS grading queue"
                            detail={thcsError}
                            actionLabel="Retry"
                            onAction={() => void reloadThcs()}
                        />
                    </div>
                ) : filteredThcs.length === 0 ? (
                    <div className="tg-state-pad">
                        <TeacherStateBlock
                            variant="empty"
                            title={
                                hasActiveThcsFilters
                                    ? 'All caught up'
                                    : 'No tests with writing questions'
                            }
                            detail={
                                hasActiveThcsFilters
                                    ? 'No THCS tests match the current search or review filter.'
                                    : 'THCS tests with writing questions will appear here after students submit.'
                            }
                            actionLabel={hasActiveThcsFilters ? 'Reset filters' : undefined}
                            onAction={hasActiveThcsFilters ? handleResetThcsFilters : undefined}
                        />
                    </div>
                ) : (
                    <div className="tg-thcs-list" role="list" aria-label="THCS grading tests">
                        {filteredThcs.map((card) => (
                            <GradingTestCard
                                key={`${card.testId}-${card.sessionCode}`}
                                data={card}
                                onOpenGrading={handleOpenThcsGrading}
                            />
                        ))}
                    </div>
                )}
            </WorkspaceLedgerLayout>

            <ImportWritingSubmissionModal
                isOpen={importModalOpen}
                teacherId={user?.uid}
                onClose={() => setImportModalOpen(false)}
                onImported={handleWritingImportComplete}
                trackAction={trackAction}
            />
        </>
    );
}

export default TeacherGradingPage;
