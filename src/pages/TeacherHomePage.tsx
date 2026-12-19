import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useAppNavigate } from '../hooks/useAppNavigate';
import { useOpaqueResultNavigation } from '../hooks/useOpaqueResultNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { useTeacherDrafts, type LobbyDraft } from '../hooks/thcs/useTeacherDrafts';
import { useTeacherHomeAttention } from '../hooks/useTeacherHomeAttention';
import {
    OperationalHubLayout,
    createTeacherOriginState,
    toast,
} from '../components/teacher-ui';
import {
    approveClassStudent,
    getTeacherClassesWithMembers,
    rejectClassStudent,
    type TeacherClassWithMembers,
} from '../services/classManager';
import { FEATURE_IDS } from '../config/featureRegistry';
import {
    fetchTeacherSchedule,
    type TeacherScheduleEvent,
    type TeacherScheduleOccurrence,
} from '../services/teacherSchedule.service';
import type { TestResultRecord } from '../services/testResults.service';
import type { RouteName, RouteParams } from '../constants/routes';
import { getEffectiveClassStatus, type ClassStatus } from '../types/class.types';
import { ScheduleEventModal } from '../components/teacher-schedule/ScheduleEventModal';
import {
    extractHomeScheduleDeadlines,
    formatVietnamDate,
    getFirstOfVietnamMonth,
    getTodayVietnamKey,
    getVietnamHour,
    shiftVietnamMonth,
    type HomeScheduleDeadline,
    type TeacherSchedulePayloadWithTargets,
} from '../components/teacher-schedule/scheduleUtils';
import { DeskCalendarCard, DeskNotesDeck } from '../components/teacher-home/DeskSchedulePlanner';
import { DecisionInbox, type DecisionMutationResult } from '../components/teacher-home/DecisionInbox';
import { TeacherStatsPanel } from '../components/teacher-home/TeacherStatsPanel';
import { PocketFoldersRow } from '../components/teacher-home/PocketFoldersRow';
import {
    TEACHER_HOME_ORIGIN,
    buildDecisionInboxItems,
    buildDeskDayAgenda,
    buildTeacherHomeStats,
    type DecisionInboxItem,
    type FanScheduleCardAction,
    type TeacherStatsPeriod,
} from '../components/teacher-home/teacherHomeModel';
import {
    usePlaceholderAiConnectionStatus,
    usePendingClassJoinRequests,
    useTeacherDeskOnlineTime,
    useTeacherRecentResults,
} from '../components/teacher-home/useTeacherHomeData';
import '../styles/teacher-workspace.css';
import './TeacherHomePage.css';

type ClassState = { status: 'loading' | 'ready' | 'error'; rows: TeacherClassWithMembers[] };
type ScheduleState = { status: 'loading' | 'ready' | 'error'; payload: TeacherSchedulePayloadWithTargets | null };
type ModalState =
    | { readonly kind: 'closed' }
    | { readonly kind: 'create'; readonly date: string }
    | { readonly kind: 'edit'; readonly occurrence: TeacherScheduleOccurrence };

// Account-keyed content prevents a prior account's async results appearing after an auth change.
export default function TeacherHomePage() {
    const { user } = useAuth();
    return <TeacherHomeContent key={user?.uid ?? 'signed-out'} />;
}

function TeacherHomeContent() {
    const { user, profile, logout } = useAuth();
    const { navigateTo } = useAppNavigate();
    const { openResultDetail } = useOpaqueResultNavigation();
    const { trackAction } = useFeatureTracking(FEATURE_IDS.teacherHome);

    const [classes, setClasses] = useState<ClassState>({ status: user?.uid ? 'loading' : 'ready', rows: [] });
    const [classRequest, setClassRequest] = useState(0);
    const [attentionRequest, setAttentionRequest] = useState(0);
    const [scheduleRequest, setScheduleRequest] = useState(0);
    const [resultsRequest, setResultsRequest] = useState(0);
    const [schedule, setSchedule] = useState<ScheduleState>({
        status: user?.uid ? 'loading' : 'ready',
        payload: null,
    });

    const nowMs = Date.now();
    const todayKey = getTodayVietnamKey(nowMs);
    const [monthAnchor, setMonthAnchor] = useState<string>(() => getFirstOfVietnamMonth(todayKey));
    const [selectedScheduleDay, setSelectedScheduleDay] = useState<string>(() => todayKey);
    const [dismissedDecisionIds, setDismissedDecisionIds] = useState<ReadonlySet<string>>(() => new Set());
    const [modalState, setModalState] = useState<ModalState>({ kind: 'closed' });
    const [statsPeriod, setStatsPeriod] = useState<TeacherStatsPeriod>('week');
    const [homeView, setHomeView] = useState<'overview' | 'work'>('overview');
    const viewport = useRef<HTMLDivElement>(null);

    const attention = useTeacherHomeAttention(user?.uid ?? '', attentionRequest);
    const drafts = useTeacherDrafts({ userId: user?.uid ?? '', enabled: Boolean(user?.uid), scope: 'thcs-writing' });
    const recentResults = useTeacherRecentResults(user?.uid ?? '', resultsRequest);
    const deskOnlineTime = useTeacherDeskOnlineTime(user?.uid ?? '', todayKey);
    // PLACEHOLDER (#489 / BYO AI M1): Platform AI is currently always on by default; swap to owner-aware `useAIStatus()` once BYO AI merges.
    const aiConnection = usePlaceholderAiConnectionStatus(Boolean(user?.uid));
    const pendingJoinRequests = usePendingClassJoinRequests(
        user?.uid ?? '',
        classes.status,
        classes.rows,
        classRequest,
    );

    const displayName = profile?.displayName || user?.displayName || 'Teacher';
    const vnHour = getVietnamHour(nowMs);
    const greeting = vnHour < 12 ? 'Good morning' : vnHour < 18 ? 'Good afternoon' : 'Good evening';

    useEffect(() => {
        let current = true;
        if (!user?.uid) {
            setClasses({ status: 'ready', rows: [] });
            return;
        }
        setClasses({ status: 'loading', rows: [] });
        void getTeacherClassesWithMembers(user.uid)
            .then((rows) => {
                if (current) setClasses({ status: 'ready', rows });
            })
            .catch(() => {
                if (current) setClasses({ status: 'error', rows: [] });
            });
        return () => {
            current = false;
        };
    }, [user?.uid, classRequest]);

    useEffect(() => {
        let current = true;
        if (!user?.uid) {
            setSchedule({ status: 'ready', payload: null });
            return () => {
                current = false;
            };
        }
        setSchedule((prev) => ({ status: 'loading', payload: prev.payload }));
        void fetchTeacherSchedule()
            .then((payload) => {
                if (current) setSchedule({ status: 'ready', payload: payload as TeacherSchedulePayloadWithTargets });
            })
            .catch(() => {
                if (current) setSchedule({ status: 'error', payload: null });
            });
        return () => {
            current = false;
        };
    }, [user?.uid, scheduleRequest]);

    const go = useCallback(
        (
            destination: RouteName,
            params?: RouteParams,
            action = 'openWorkspace',
            extraState?: Record<string, unknown>,
        ) => {
            trackAction(action, { destination, ...params });
            navigateTo(destination, params, {
                state: {
                    ...createTeacherOriginState(TEACHER_HOME_ORIGIN),
                    ...(extraState ?? {}),
                },
            });
        },
        [navigateTo, trackAction],
    );

    const signOut = async () => {
        try {
            await logout();
            navigateTo('LOGIN_PAGE', undefined, { replace: true });
        } catch {
            toast.error('Could not sign out. Please try again.');
        }
    };

    const activeClasses = useMemo(
        () => classes.rows.filter((row) => getEffectiveClassStatus(row, nowMs) === 'active'),
        [classes.rows, nowMs],
    );

    const classStatusById = useMemo(() => {
        const map: Record<string, ClassStatus> = {};
        for (const row of classes.rows) {
            map[row.id] = getEffectiveClassStatus(row, nowMs);
        }
        return map;
    }, [classes.rows, nowMs]);

    const supportedDrafts = useMemo(
        () => drafts.drafts.filter((draft) => draft.draftKind === 'thcs' || draft.draftKind === 'writing'),
        [drafts.drafts],
    );

    const scheduleEventsById = useMemo(() => {
        const map = new Map<string, TeacherScheduleEvent>();
        for (const ev of schedule.payload?.events ?? []) {
            map.set(ev.eventId, ev);
        }
        return map;
    }, [schedule.payload?.events]);

    const scheduleOccurrences = useMemo(
        () => (schedule.payload?.occurrences ?? []) as TeacherScheduleOccurrence[],
        [schedule.payload?.occurrences],
    );

    const occurrencesByDay = useMemo(() => {
        const map = new Map<string, TeacherScheduleOccurrence[]>();
        for (const item of scheduleOccurrences) {
            const list = map.get(item.localDate) ?? [];
            list.push(item);
            map.set(item.localDate, list);
        }
        map.forEach((list) => list.sort((a, b) => a.startMinute - b.startMinute));
        return map;
    }, [scheduleOccurrences]);

    const homeDeadlines = useMemo(
        () => extractHomeScheduleDeadlines(attention.homework.rows, nowMs),
        [attention.homework.rows, nowMs],
    );

    const deadlinesByDay = useMemo(() => {
        const map = new Map<string, HomeScheduleDeadline[]>();
        for (const item of homeDeadlines) {
            const list = map.get(item.localDate) ?? [];
            list.push(item);
            map.set(item.localDate, list);
        }
        return map;
    }, [homeDeadlines]);

    const deskDayAgenda = useMemo(
        () =>
            buildDeskDayAgenda({
                selectedDay: selectedScheduleDay,
                todayKey,
                nowMs,
                occurrences: scheduleOccurrences,
                deadlines: homeDeadlines,
                homeworkRows: attention.homework.rows,
                classes: classes.rows,
            }),
        [
            selectedScheduleDay,
            todayKey,
            nowMs,
            scheduleOccurrences,
            homeDeadlines,
            attention.homework.rows,
            classes.rows,
        ],
    );

    const decisionItems = useMemo(
        () =>
            buildDecisionInboxItems({
                writingRows: attention.writing.rows,
                homeworkRows: attention.homework.rows,
                classes: classes.rows,
                pendingJoinRequests: pendingJoinRequests.rows,
                pendingRequestsLoaded: pendingJoinRequests.status === 'ready',
                nowMs,
            }),
        [
            attention.writing.rows,
            attention.homework.rows,
            classes.rows,
            pendingJoinRequests.rows,
            pendingJoinRequests.status,
            nowMs,
        ],
    );

    const homeStats = useMemo(
        () =>
            buildTeacherHomeStats({
                period: statsPeriod,
                todayKey,
                writingGradedCount: attention.writingOverview.gradedCount,
                writingTotalCount: attention.writingOverview.totalCount,
                writingPendingCount: attention.writing.rows.length,
                speakingGradedCount: recentResults.speakingSummary.gradedCount,
                speakingTotalCount: recentResults.speakingSummary.totalCount,
                speakingPendingCount: recentResults.speakingSummary.pendingCount,
                writingActivity: attention.writingOverview.activityEntries,
                resultActivity: recentResults.activityEntries,
                homeworkRows: attention.homework.rows,
                classes: classes.rows,
                todaySeconds: deskOnlineTime.todaySeconds,
                weekSeconds: deskOnlineTime.weekSeconds,
                monthSeconds: deskOnlineTime.monthSeconds,
            }),
        [
            statsPeriod,
            todayKey,
            attention.writingOverview.gradedCount,
            attention.writingOverview.totalCount,
            attention.writing.rows.length,
            recentResults.speakingSummary.gradedCount,
            recentResults.speakingSummary.totalCount,
            recentResults.speakingSummary.pendingCount,
            attention.writingOverview.activityEntries,
            recentResults.activityEntries,
            attention.homework.rows,
            classes.rows,
            deskOnlineTime.todaySeconds,
            deskOnlineTime.weekSeconds,
            deskOnlineTime.monthSeconds,
        ],
    );

    const attentionLoading =
        [attention.writing, attention.homework, classes].some((state) => state.status === 'loading') ||
        pendingJoinRequests.status === 'loading';

    const attentionErrors = [
        attention.writing.status === 'error' ? 'Writing' : null,
        attention.homework.status === 'error' ? 'Homework' : null,
        classes.status === 'error' ? 'Join requests' : null,
    ].filter((entry): entry is string => Boolean(entry));

    const activeEditEvent =
        modalState.kind === 'edit' ? (scheduleEventsById.get(modalState.occurrence.eventId) ?? null) : null;

    const handleShiftMonth = (deltaMonths: number) => {
        const nextAnchor = shiftVietnamMonth(monthAnchor, deltaMonths);
        trackAction('selectScheduleDay', { action: 'shiftMonth', monthAnchor: nextAnchor });
        setMonthAnchor(nextAnchor);
    };

    const handleSelectDay = (dayKey: string) => {
        trackAction('selectScheduleDay', { date: dayKey });
        setSelectedScheduleDay(dayKey);
        const dayMonth = getFirstOfVietnamMonth(dayKey);
        if (dayMonth !== monthAnchor) {
            setMonthAnchor(dayMonth);
        }
    };

    const handleOpenClassSchedule = useCallback(
        (classId: string, occurrenceId: string, targetView: 'roll-call' | 'timetable') => {
            trackAction('openClassScheduleFromHome', { classId, occurrenceId, view: targetView });
            navigateTo('TEACHER_CLASS_DETAIL', { classId }, {
                query: {
                    tab: 'schedule',
                    view: targetView,
                    ...(occurrenceId ? { occurrence: occurrenceId } : {}),
                },
                state: createTeacherOriginState(TEACHER_HOME_ORIGIN),
            });
        },
        [navigateTo, trackAction],
    );

    const handleRunScheduleAction = (action: FanScheduleCardAction) => {
        if (action.kind === 'openClass') {
            go('TEACHER_CLASS_DETAIL', { classId: action.classId }, 'openClass');
            return;
        }
        if (action.kind === 'openClassSchedule') {
            handleOpenClassSchedule(action.classId, action.occurrenceId, action.view);
            return;
        }
        if (action.kind === 'openHomework') {
            go('TEACHER_HOMEWORK_DETAIL', { homeworkId: action.homeworkId }, 'openScheduleDeadline');
            return;
        }
        trackAction('openScheduleEvent', {
            eventId: action.occurrence.eventId,
            occurrenceId: action.occurrence.occurrenceId,
        });
        setModalState({ kind: 'edit', occurrence: action.occurrence });
    };

    const handleApproveJoinRequest = async (
        item: Extract<DecisionInboxItem, { kind: 'join-request' }>,
    ): Promise<DecisionMutationResult> => {
        if (!user?.uid) return { ok: false };
        trackAction('openAttention', {
            kind: 'approveJoinRequest',
            classId: item.classId,
            studentId: item.studentId,
        });
        const result = await approveClassStudent(item.classId, item.studentId, user.uid);
        if (!result.success) {
            toast.error(result.error || `Could not approve ${item.studentName}.`);
            return { ok: false };
        }
        toast.success(`Approved ${item.studentName} for ${item.className}.`);
        setClassRequest((n) => n + 1);
        return { ok: true, confirmedText: `Approved · added to ${item.className}` };
    };

    const handleDeclineJoinRequest = async (
        item: Extract<DecisionInboxItem, { kind: 'join-request' }>,
    ): Promise<DecisionMutationResult> => {
        trackAction('openAttention', {
            kind: 'declineJoinRequest',
            classId: item.classId,
            studentId: item.studentId,
        });
        const result = await rejectClassStudent(item.classId, item.studentId);
        if (!result.success) {
            toast.error(result.error || `Could not decline ${item.studentName}'s request.`);
            return { ok: false };
        }
        toast.warning(`Declined ${item.studentName}'s join request for ${item.className}.`);
        setClassRequest((n) => n + 1);
        return { ok: true, confirmedText: 'Request declined' };
    };

    const handleOpenDecisionItem = (item: DecisionInboxItem) => {
        if (item.kind === 'writing') {
            go('TEACHER_GRADING_DETAIL', { submissionId: item.submissionId }, 'openAttention');
            return;
        }
        if (item.kind === 'homework') {
            go('TEACHER_HOMEWORK_DETAIL', { homeworkId: item.homeworkId }, 'openAttention');
            return;
        }
        go('TEACHER_CLASS_DETAIL', { classId: item.classId }, 'openAttention');
    };

    const handleDismissDecisionLater = (item: DecisionInboxItem) => {
        trackAction('openAttention', { kind: 'deferLater', itemId: item.id });
        setDismissedDecisionIds((prev) => {
            const next = new Set(prev);
            next.add(item.id);
            return next;
        });
    };

    const handleOpenDraft = (draft: LobbyDraft) => {
        go(
            draft.draftKind === 'writing' ? 'TEACHER_WRITING_EDIT' : 'TEACHER_THCS_EDIT',
            { draftId: draft.id },
            'resumeDraft',
        );
    };

    const handleOpenResult = (result: TestResultRecord) => {
        void openResultDetail(
            result.resultId,
            { state: createTeacherOriginState(TEACHER_HOME_ORIGIN) },
            {
                onBeforeNavigate: (handle) => {
                    trackAction('openWorkspace', { destination: 'RESULT_DETAIL', resultId: handle });
                },
            },
        );
    };

    const viewSwitch = (
        <nav className="teacher-home-view-switch" aria-label="Home views">
            {([['overview', 'Overview'], ['work', 'Your work']] as const).map(([view, label]) => (
                <button
                    key={view}
                    type="button"
                    aria-pressed={homeView === view}
                    onClick={() => {
                        trackAction('switchHomeView', { view });
                        setHomeView(view);
                        if (viewport.current) viewport.current.scrollTop = 0;
                    }}
                >
                    {label}
                </button>
            ))}
        </nav>
    );

    return (
        <OperationalHubLayout
            route="TEACHER_HOME"
            pageTitle={`${greeting}, ${displayName}.`}
            documentTitle="Home"
            dateLabel={formatVietnamDate(todayKey, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
            skipHref="#teacher-home-work"
            skipLabel="Skip to your work"
            viewportClassName="teacher-home"
            layoutClassName="teacher-home-layout"
            layoutAttrs={{ 'data-home-view': homeView }}
            viewportRef={viewport}
            viewSwitch={viewSwitch}
            mainId="teacher-home-work"
            mainClassName="teacher-home-main"
            onLogout={signOut}
            onWorkspaceAction={trackAction}
        >
            <div className="tactile-top-grid">
                <div className="tactile-left-col">
                    <DeskCalendarCard
                        monthAnchor={monthAnchor}
                        todayKey={todayKey}
                        selectedDay={selectedScheduleDay}
                        occurrencesByDay={occurrencesByDay}
                        deadlinesByDay={deadlinesByDay}
                        onShiftMonth={handleShiftMonth}
                        onSelectDay={handleSelectDay}
                        onAddEvent={() => {
                            trackAction('addScheduleEvent', {
                                date: selectedScheduleDay,
                                source: 'home_calendar',
                            });
                            setModalState({ kind: 'create', date: selectedScheduleDay });
                        }}
                        onOpenFullSchedule={() => go('TEACHER_SCHEDULE', undefined, 'openSchedule')}
                    />

                    <DeskNotesDeck
                        agenda={deskDayAgenda}
                        scheduleStatus={schedule.status}
                        hasSchedulePayload={Boolean(schedule.payload)}
                        onRunAction={handleRunScheduleAction}
                        onAddEvent={() => {
                            trackAction('addScheduleEvent', {
                                date: selectedScheduleDay,
                                source: 'home_notes',
                            });
                            setModalState({ kind: 'create', date: selectedScheduleDay });
                        }}
                        onOpenFullSchedule={() => go('TEACHER_SCHEDULE', undefined, 'openSchedule')}
                        onRetrySchedule={() => {
                            trackAction('retrySchedule');
                            setScheduleRequest((n) => n + 1);
                        }}
                    />
                </div>

                <div className="tactile-right-col">
                    <DecisionInbox
                        items={decisionItems}
                        dismissedIds={dismissedDecisionIds}
                        isLoading={attentionLoading}
                        errorSources={attentionErrors}
                        onApproveJoinRequest={handleApproveJoinRequest}
                        onDeclineJoinRequest={handleDeclineJoinRequest}
                        onOpenItem={handleOpenDecisionItem}
                        onDismissLater={handleDismissDecisionLater}
                        onRetryAttention={() => {
                            trackAction('retryAttention');
                            setAttentionRequest((n) => n + 1);
                            if (classes.status === 'error') setClassRequest((n) => n + 1);
                        }}
                    />

                    <TeacherStatsPanel
                        stats={homeStats}
                        period={statsPeriod}
                        onPeriodChange={setStatsPeriod}
                        writingStatus={attention.writingOverview.status}
                        speakingStatus={recentResults.status}
                        homeworkStatus={attention.homework.status}
                        classesStatus={classes.status}
                        aiConnection={aiConnection}
                        onOpenGrading={() => go('TEACHER_GRADING', undefined, 'openWorkspace')}
                        onOpenSpeaking={() => go('TEACHER_RESULTS_DASHBOARD', undefined, 'openWorkspace')}
                        onOpenHomework={() => go('TEACHER_HOMEWORK', undefined, 'openWorkspace')}
                        onOpenClasses={() => go('TEACHER_CLASSES', undefined, 'openWorkspace')}
                    />
                </div>
            </div>

            <div className="tactile-bottom-zone">
                <PocketFoldersRow
                    drafts={supportedDrafts}
                    draftsTotalCount={supportedDrafts.length}
                    draftsLoading={drafts.loading}
                    draftsError={drafts.error}
                    onOpenDraft={handleOpenDraft}
                    onOpenAllDrafts={() => go('TEACHER_MATERIALS', undefined, 'openWorkspace', { tab: 'drafts' })}
                    onRetryDrafts={() => {
                        trackAction('retryDrafts');
                        void drafts.refreshDrafts();
                    }}
                    recentResults={recentResults.rows}
                    recentResultsTotalCount={recentResults.totalCount}
                    recentResultsStatus={recentResults.status}
                    onOpenResult={handleOpenResult}
                    onOpenGrading={() => go('TEACHER_GRADING', undefined, 'openWorkspace')}
                    onRetryResults={() => {
                        trackAction('retryAttention', { scope: 'recentResults' });
                        setResultsRequest((n) => n + 1);
                    }}
                    activeClasses={activeClasses}
                    classesStatus={classes.status}
                    onOpenClass={(cls) => go('TEACHER_CLASS_DETAIL', { classId: cls.id }, 'openClass')}
                    onOpenAllClasses={() => go('TEACHER_CLASSES', undefined, 'openWorkspace')}
                    onRetryClasses={() => {
                        trackAction('retryClasses');
                        setClassRequest((n) => n + 1);
                    }}
                />
            </div>

            <ScheduleEventModal
                open={modalState.kind !== 'closed'}
                mode={modalState.kind === 'edit' ? 'edit' : 'create'}
                initialDate={modalState.kind === 'create' ? modalState.date : selectedScheduleDay}
                targets={schedule.payload?.targets}
                occurrence={modalState.kind === 'edit' ? modalState.occurrence : null}
                event={activeEditEvent}
                allOccurrences={scheduleOccurrences}
                onClose={() => setModalState({ kind: 'closed' })}
                onSaved={() => {
                    setScheduleRequest((n) => n + 1);
                }}
                onSelectOccurrence={(occ) => {
                    setModalState({ kind: 'edit', occurrence: occ });
                }}
                onOpenClassSchedule={handleOpenClassSchedule}
                classStatusById={classStatusById}
                onTrackAction={trackAction}
                nowMs={nowMs}
            />
        </OperationalHubLayout>
    );
}
