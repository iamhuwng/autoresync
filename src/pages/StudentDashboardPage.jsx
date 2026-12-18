import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import { useScreenSize } from '../core/platform';
import { useResolvedStudentShellData } from '../context/StudentShellDataContext';
import { firestore as db } from '../services/firebase';
import { sessionService } from '../services/sessionService';
import { verifyLiveSessionActive } from '../services/liveSessionVerification';
import { getStudentResults } from '../services/testResults.service';
import { deriveAcademicRecordBookResults } from '../services/academicRecordBookResults.service';
import { cleanupExpiredProgress } from '../hooks/solo/useSoloAutoSave';
import { toast } from '../components/modern';
import { StudentLayout } from '../components/layout/StudentLayout';
import { DeferredResultSlidePanel } from '../components/results/DeferredResultSlidePanel';
import { useStudentAgenda } from '../hooks/useStudentAgenda';
import { getVietnamTodayDateKey } from '../services/studentAgenda.service';
import {
  getCachedStudentHomeLayoutPreference,
  loadStudentHomeLayoutPreference,
  resolveDesktopHomeLayout,
} from '../services/studentHomeLayoutPreference.service';
import { AgendaEventDetailSheet, PersonalEventFormSheet } from '../components/student/agenda';
import {
  HomeAgendaModule,
  HomeAssignedWorkModule,
  HomeAttentionPyramid,
  HomeIndependentLearningModule,
  HomeReviewImproveModule,
  buildAgendaDeadlineMarkers,
  buildAssignedWorkSummary,
  buildAttentionItems,
  buildLockedHomeworkResultIds,
  buildReleasedHomeworkResultIds,
  buildReviewAndImprovePrograms,
  getStableGreetingSubline,
  loadUnfinishedIndependentActivities,
} from '../components/student/home';
import '../components/student/home/studentHome.css';

function resolvePendingWritingTitle(data) {
  const candidate =
    data?.testMeta?.testTitle ||
    data?.testMeta?.title ||
    data?.homeworkTitle ||
    data?.materialTitle ||
    data?.context?.homeworkTitle ||
    data?.context?.className ||
    data?.context?.courseName;
  if (typeof candidate === 'string' && candidate.trim()) {
    return candidate.trim();
  }
  return 'Writing submission';
}

function getGreetingHeading(displayName) {
  const hour = new Date().getHours();
  const firstName = (displayName || '').trim().split(/\s+/)[0];
  const prefix = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return firstName ? `${prefix}, ${firstName}.` : `${prefix}.`;
}

function formatTodayHeaderDate() {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(new Date());
}

const StudentDashboardPage = () => {
  const { user, profile } = useAuth();
  const { navigateTo } = useNavigation('student');
  const { trackAction } = useFeatureTracking(FEATURE_IDS.studentDashboard);
  const { isMobile } = useScreenSize();
  const shellData = useResolvedStudentShellData();

  const {
    classLiveSessions = [],
    homeworkItems = [],
    sortedAssignments = [],
    isHomeworkLoading = false,
    homeworkError = null,
    refreshHomeworkData,
  } = shellData;

  const effectiveHomeworkItems = homeworkItems.length > 0 ? homeworkItems : sortedAssignments;
  const studentId = user?.uid || '';
  const displayName = profile?.displayName || user?.displayName || 'Student';

  const [pendingWritingReviews, setPendingWritingReviews] = useState([]);
  const [pendingReviewsError, setPendingReviewsError] = useState(null);
  const [unfinishedActivities, setUnfinishedActivities] = useState([]);
  const [independentError, setIndependentError] = useState(null);
  const [testResults, setTestResults] = useState([]);
  const [isResultsLoading, setIsResultsLoading] = useState(Boolean(studentId));
  const [resultsError, setResultsError] = useState(null);
  const [selectedResultId, setSelectedResultId] = useState(null);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddDate, setQuickAddDate] = useState(() => getVietnamTodayDateKey());
  const [quickAddStartMinute, setQuickAddStartMinute] = useState(null);
  const [editingAgendaTarget, setEditingAgendaTarget] = useState(null);
  const [detailOccurrenceId, setDetailOccurrenceId] = useState(null);

  // Per-visit random roll stays stable across data refreshes so 'random' never flips mid-visit.
  const visitRandomRollRef = useRef(Math.random());
  const [desktopHomeLayout, setDesktopHomeLayout] = useState(() =>
    resolveDesktopHomeLayout(
      getCachedStudentHomeLayoutPreference(studentId) ?? 'random',
      () => visitRandomRollRef.current,
    ),
  );

  useEffect(() => {
    let cancelled = false;
    loadStudentHomeLayoutPreference(studentId).then((preference) => {
      if (cancelled) return;
      setDesktopHomeLayout(
        resolveDesktopHomeLayout(preference, () => visitRandomRollRef.current),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [studentId]);

  const {
    capability: agendaCapability,
    agenda: personalAgenda,
    refresh: refreshPersonalAgenda,
  } = useStudentAgenda(studentId);

  const greetingHeading = useMemo(() => getGreetingHeading(displayName), [displayName]);
  const greetingSubline = useMemo(() => getStableGreetingSubline(), []);
  const formattedDate = useMemo(() => formatTodayHeaderDate(), []);

  const loadRecentResults = useCallback(async () => {
    if (!studentId) {
      setTestResults([]);
      setIsResultsLoading(false);
      return;
    }

    setIsResultsLoading(true);
    setResultsError(null);
    try {
      const results = await getStudentResults(studentId);
      setTestResults(Array.isArray(results) ? results : []);
    } catch (error) {
      console.warn('[StudentDashboardPage] Failed to load student results:', error);
      setResultsError('Could not load recent results right now.');
    } finally {
      setIsResultsLoading(false);
    }
  }, [studentId]);

  const loadIndependentActivities = useCallback(async () => {
    if (!studentId) {
      setUnfinishedActivities([]);
      setIndependentError(null);
      return;
    }
    setIndependentError(null);
    try {
      const activities = await loadUnfinishedIndependentActivities(studentId);
      setUnfinishedActivities(activities);
    } catch (error) {
      console.warn('[StudentDashboardPage] Failed to load unfinished independent activities:', error);
      setIndependentError('Could not load saved practice drafts right now.');
    }
  }, [studentId]);

  const loadPendingReviews = useCallback(async () => {
    if (!studentId || !db) return;
    setPendingReviewsError(null);
    try {
      const pendingQuery = query(
        collection(db, 'writing_submissions'),
        where('studentId', '==', studentId),
        where('markingStatus', '==', 'pending-review'),
        orderBy('submittedAt', 'desc'),
        limit(6),
      );
      const snap = await getDocs(pendingQuery);
      const items = snap.docs.map((docSnap) => {
        const data = docSnap.data();
        return {
          id: docSnap.id,
          testTitle: resolvePendingWritingTitle(data),
          submittedAt: data.submittedAt || data.createdAt || 0,
          contextType: data.context?.type || 'solo-practice',
        };
      });
      setPendingWritingReviews(items);
    } catch (error) {
      console.warn('[StudentDashboardPage] Failed to load pending writing reviews:', error);
      setPendingReviewsError('Could not refresh pending reviews right now.');
    }
  }, [studentId]);

  useEffect(() => {
    if (!studentId) return undefined;
    cleanupExpiredProgress();
    void loadRecentResults();
    void loadIndependentActivities();
    void loadPendingReviews();
    return undefined;
  }, [loadIndependentActivities, loadPendingReviews, loadRecentResults, studentId]);

  const attention = useMemo(
    () =>
      buildAttentionItems({
        classLiveSessions,
        homeworkItems: effectiveHomeworkItems,
        pendingWritingReviews,
        studentId,
      }),
    [classLiveSessions, effectiveHomeworkItems, pendingWritingReviews, studentId],
  );

  const assignedWorkSummary = useMemo(
    () => buildAssignedWorkSummary(effectiveHomeworkItems, studentId),
    [effectiveHomeworkItems, studentId],
  );

  const agendaMarkers = useMemo(
    () => buildAgendaDeadlineMarkers(effectiveHomeworkItems, studentId),
    [effectiveHomeworkItems, studentId],
  );

  const lockedResultIds = useMemo(
    () => buildLockedHomeworkResultIds(effectiveHomeworkItems),
    [effectiveHomeworkItems],
  );

  const releasedResultIds = useMemo(
    () => buildReleasedHomeworkResultIds(effectiveHomeworkItems),
    [effectiveHomeworkItems],
  );

  const reviewBookResults = useMemo(() => {
    if (!studentId || effectiveHomeworkItems.length === 0) return [];
    const releasedItems = effectiveHomeworkItems.filter((item) => item.canViewFeedback);
    const rows = deriveAcademicRecordBookResults({
      studentId,
      homeworkItems: releasedItems,
      dateRange: 'all',
    });
    return rows
      .filter((row) => row.resultHandle && row.gradingState !== 'review_required')
      .map((row) => ({
        resultId: row.resultHandle,
        id: row.resultHandle,
        testTitle: `${row.homeworkTitle} · ${row.activityLabel}`,
        testType: 'book-activity',
        submittedAt: row.submittedAt,
        bookId: row.bookId ?? undefined,
        activityId: row.activityId,
        bookScoreLabel: row.scoreLabel || row.statusLabel,
      }));
  }, [effectiveHomeworkItems, studentId]);

  const reviewPrograms = useMemo(
    () =>
      buildReviewAndImprovePrograms([...testResults, ...reviewBookResults], lockedResultIds, {
        homeworkReleaseReady: !isHomeworkLoading && !homeworkError,
        releasedHomeworkResultIds: releasedResultIds,
      }),
    [homeworkError, isHomeworkLoading, lockedResultIds, releasedResultIds, reviewBookResults, testResults],
  );

  const handleActivateAttentionItem = useCallback(
    async (item) => {
      if (item.kind === 'live' && item.liveSession && studentId) {
        const check = await verifyLiveSessionActive(item.liveSession.code);
        if (!check.active) {
          toast.info(
            check.reason === 'unavailable'
              ? 'Could not verify the live session right now. Please try again.'
              : 'This live session has already ended.',
          );
          return;
        }
        trackAction('joinLiveSession', { code: item.liveSession.code, source: 'home_attention' });
        sessionService.setPlayerData(studentId, displayName, item.liveSession.code);
        navigateTo(
          'STUDENT_WAITING',
          { gameSessionId: item.liveSession.code },
          { reason: 'home_attention_live_join' },
        );
        return;
      }

      if (item.resultId) {
        trackAction('openFeedResult', { resultId: item.resultId, source: 'home_attention' });
        setSelectedResultId(item.resultId);
        return;
      }

      if (item.homeworkItem?.homework?.id) {
        trackAction('openHomeworkAssignment', {
          homeworkId: item.homeworkItem.homework.id,
          source: 'home_attention',
        });
        navigateTo(
          'STUDENT_HOMEWORK',
          undefined,
          {
            reason: 'home_attention_homework_inspect',
            state: {
              intent: {
                homeworkId: item.homeworkItem.homework.id,
                view: 'outstanding',
              },
            },
          },
        );
      }
    },
    [displayName, navigateTo, studentId, trackAction],
  );

  const handleOpenHomeworkFromAgenda = useCallback(
    (homeworkId) => {
      trackAction('openHomeworkAssignment', { homeworkId, source: 'home_agenda' });
      navigateTo('STUDENT_HOMEWORK', undefined, {
        reason: 'home_agenda_homework_inspect',
        state: {
          intent: {
            homeworkId,
          },
        },
      });
    },
    [navigateTo, trackAction],
  );

  const handleOpenHomeworkIntent = useCallback(
    (view, deadline) => {
      trackAction('openHomeworkList', { view, deadline: deadline || 'all', source: 'home_assigned_work' });
      navigateTo('STUDENT_HOMEWORK', undefined, {
        reason: 'home_assigned_work_filter',
        state: {
          intent: {
            view,
            ...(deadline ? { deadline } : {}),
          },
        },
      });
    },
    [navigateTo, trackAction],
  );

  const handleResumeIndependent = useCallback(
    (activity) => {
      trackAction('shellQuickJump', { route: 'STUDENT_PRACTICE', source: 'home_independent_resume' });
      navigateTo(
        'STUDENT_PRACTICE',
        { materialId: activity.materialId },
        {
          reason: 'home_independent_resume',
          state: {
            ...(activity.materialKind ? { materialKind: activity.materialKind } : {}),
            ...(activity.readingV2ProjectionId ? { readingV2ProjectionId: activity.readingV2ProjectionId } : {}),
            returnContext: {
              route: 'STUDENT_DASHBOARD',
              originLabel: 'Home',
            },
          },
        },
      );
    },
    [navigateTo, trackAction],
  );

  const handleOpenLibrary = useCallback(() => {
    trackAction('shellQuickJump', { route: 'STUDENT_LIBRARY', source: 'home_independent' });
    navigateTo('STUDENT_LIBRARY', undefined, { reason: 'home_open_library' });
  }, [navigateTo, trackAction]);

  const handleOpenFullAgenda = useCallback(() => {
    trackAction('shellQuickJump', { route: 'STUDENT_AGENDA', source: 'home_agenda' });
    navigateTo('STUDENT_AGENDA', undefined, { reason: 'home_open_agenda' });
  }, [navigateTo, trackAction]);

  const handleQuickAddStudy = useCallback(
    (dateKey, startMinute = null) => {
      trackAction('openQuickAddStudyEvent', {
        date: dateKey,
        ...(typeof startMinute === 'number' ? { startMinute } : {}),
        source: 'home_agenda',
      });
      setEditingAgendaTarget(null);
      setQuickAddDate(dateKey || getVietnamTodayDateKey());
      setQuickAddStartMinute(typeof startMinute === 'number' ? startMinute : null);
      setQuickAddOpen(true);
    },
    [trackAction],
  );

  const handleSelectPersonalOccurrence = useCallback(
    (occurrence) => {
      trackAction('openPersonalEventFromHome', {
        eventId: occurrence.eventId,
        occurrenceId: occurrence.occurrenceId,
      });
      setDetailOccurrenceId(occurrence.occurrenceId);
    },
    [trackAction],
  );

  const handleOpenLinkedMaterialFromHome = useCallback(
    (item, launchTarget) => {
      setDetailOccurrenceId(null);
      navigateTo(
        'STUDENT_PRACTICE',
        { materialId: launchTarget.materialId },
        {
          query: launchTarget.query,
          reason: 'home_agenda_linked_material_open',
          state: {
            context: { type: 'self_study', source: { type: 'library', id: item.materialId, name: item.title } },
            returnContext: {
              route: 'STUDENT_DASHBOARD',
              originLabel: 'Home',
            },
          },
        },
      );
    },
    [navigateTo],
  );

  const detailOccurrence = useMemo(
    () => personalAgenda.occurrences.find((occ) => occ.occurrenceId === detailOccurrenceId) ?? null,
    [detailOccurrenceId, personalAgenda.occurrences],
  );

  const detailEvent = useMemo(
    () =>
      detailOccurrence
        ? personalAgenda.events.find((ev) => ev.eventId === detailOccurrence.eventId) ?? null
        : null,
    [detailOccurrence, personalAgenda.events],
  );

  const handleOpenAcademicRecord = useCallback(() => {
    trackAction('shellQuickJump', { route: 'STUDENT_ACADEMIC_RECORD', source: 'home_review' });
    navigateTo('STUDENT_ACADEMIC_RECORD', undefined, { reason: 'home_open_academic_record' });
  }, [navigateTo, trackAction]);

  const handleOpenReviewResult = useCallback(
    (resultId) => {
      trackAction('openFeedResult', { resultId, source: 'home_review_improve' });
      setSelectedResultId(resultId);
    },
    [trackAction],
  );

  const agendaElement = (
    <HomeAgendaModule
      isMobile={isMobile}
      isLoading={isHomeworkLoading}
      error={homeworkError}
      markers={agendaMarkers}
      personalOccurrences={personalAgenda.occurrences}
      assignedOccurrences={personalAgenda.assignedOccurrences}
      agendaAvailable={agendaCapability.agendaAvailable}
      remindersEnabled={agendaCapability.remindersEnabled}
      onRetry={() => {
        void refreshHomeworkData?.();
        void refreshPersonalAgenda();
      }}
      onOpenHomework={handleOpenHomeworkFromAgenda}
      onOpenFullAgenda={handleOpenFullAgenda}
      onQuickAddStudy={handleQuickAddStudy}
      onSelectPersonalOccurrence={handleSelectPersonalOccurrence}
    />
  );

  const attentionError = homeworkError || pendingReviewsError;
  const attentionElement = (
    <HomeAttentionPyramid
      isMobile={isMobile}
      layoutMode={desktopHomeLayout}
      attention={attention}
      error={attentionError}
      onRetry={() => {
        void refreshHomeworkData?.();
        void loadPendingReviews();
      }}
      onActivateItem={(item) => {
        void handleActivateAttentionItem(item);
      }}
      onOpenAcademicRecord={handleOpenAcademicRecord}
    />
  );

  return (
    <StudentLayout mobileTitle="Home" desktopDate={formattedDate} shellData={shellData}>
      <div className="student-home" data-testid="student-home-workspace">
        <header className="student-home__header">
          <div className="student-home__greeting-group">
            <h1 className="student-heading-display student-home__greeting">
              {greetingHeading}
            </h1>
            <p className="student-home__subline">{greetingSubline}</p>
          </div>
        </header>

        {/* Desktop: Beside-agenda or Above-agenda (default Random per visit, selectable in Settings). Phone: Situational order (HM-5). */}
        {isMobile ? (
          <div className="student-home__top-grid" data-testid="home-mobile-situational-stack" data-order={attention.hasUrgentOrLive ? 'attention-first' : 'today-first'}>
            {attention.hasUrgentOrLive ? (
              <>
                {attentionElement}
                {agendaElement}
              </>
            ) : (
              <>
                {agendaElement}
                {attentionElement}
              </>
            )}
          </div>
        ) : (
          <div
            className={
              desktopHomeLayout === 'above'
                ? 'student-home__top-grid student-home__top-grid--above'
                : 'student-home__top-grid'
            }
            data-testid={
              desktopHomeLayout === 'above'
                ? 'home-desktop-above-agenda'
                : 'home-desktop-beside-agenda'
            }
            data-home-layout={desktopHomeLayout}
          >
            {desktopHomeLayout === 'above' ? (
              <>
                {attentionElement}
                {agendaElement}
              </>
            ) : (
              <>
                {agendaElement}
                {attentionElement}
              </>
            )}
          </div>
        )}

        <div className="student-home__mid-grid">
          <HomeAssignedWorkModule
            isMobile={isMobile}
            isLoading={isHomeworkLoading}
            error={homeworkError}
            summary={assignedWorkSummary}
            onRetry={() => {
              void refreshHomeworkData?.();
            }}
            onOpenHomeworkIntent={handleOpenHomeworkIntent}
          />

          <HomeIndependentLearningModule
            isMobile={isMobile}
            activities={unfinishedActivities}
            error={independentError}
            onRetry={() => {
              void loadIndependentActivities();
            }}
            onResumeActivity={handleResumeIndependent}
            onOpenLibrary={handleOpenLibrary}
          />
        </div>

        <HomeReviewImproveModule
          isMobile={isMobile}
          isLoading={isResultsLoading}
          error={resultsError}
          programs={reviewPrograms}
          onRetry={() => {
            void loadRecentResults();
          }}
          onOpenResult={handleOpenReviewResult}
          onOpenAcademicRecord={handleOpenAcademicRecord}
        />
      </div>

      {selectedResultId && (
        <DeferredResultSlidePanel
          resultId={selectedResultId}
          presentation="student"
          releasedResultIds={releasedResultIds}
          homeworkReleaseReady={!isHomeworkLoading && !homeworkError}
          onClose={() => {
            trackAction('closeResultSlidePanel', { source: 'student_home' });
            setSelectedResultId(null);
          }}
        />
      )}

      {agendaCapability.agendaAvailable && (
        <PersonalEventFormSheet
          open={quickAddOpen}
          isMobile={isMobile}
          studentId={studentId}
          remindersEnabled={agendaCapability.remindersEnabled}
          reminderPreferences={personalAgenda.reminderPreferences}
          existingOccurrences={personalAgenda.occurrences}
          initialDate={quickAddDate}
          initialStartMinute={quickAddStartMinute}
          editingEvent={editingAgendaTarget?.event ?? null}
          editingOccurrence={editingAgendaTarget?.occurrence ?? null}
          onClose={() => {
            setQuickAddOpen(false);
            setEditingAgendaTarget(null);
            setQuickAddStartMinute(null);
          }}
          onSaved={() => {
            void refreshPersonalAgenda();
          }}
        />
      )}

      <AgendaEventDetailSheet
        open={Boolean(detailOccurrence && detailEvent)}
        isMobile={isMobile}
        studentId={studentId}
        agendaAvailable={agendaCapability.agendaAvailable}
        remindersEnabled={agendaCapability.remindersEnabled}
        event={detailEvent}
        occurrence={detailOccurrence}
        onClose={() => setDetailOccurrenceId(null)}
        onEdit={(ev, occ) => {
          setDetailOccurrenceId(null);
          setEditingAgendaTarget({ event: ev, occurrence: occ });
          setQuickAddDate(occ.localDate);
          setQuickAddOpen(true);
        }}
        onUpdated={() => {
          void refreshPersonalAgenda();
        }}
        onOpenLinkedMaterial={handleOpenLinkedMaterialFromHome}
      />
    </StudentLayout>
  );
};

export default StudentDashboardPage;
