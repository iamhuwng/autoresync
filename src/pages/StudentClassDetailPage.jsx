import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { getClass, subscribeToClass, subscribeToActiveSessions } from '../services/classManager';
import { getSession } from '../services/sessionManager';
import { sessionService } from '../services/sessionService';
import { StudentLayout } from '../components/layout/StudentLayout';
import { StudentSectionState, useScrollFade } from '../components/student/ui';
import { useNavigation } from '../hooks/useNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import { createClassBookPlacementBrowserClient } from '../services/book-delivery/classBookPlacement.browser';
import { buildBookPlacementPracticeTarget } from '../services/book-delivery/bookPlacementLaunch.browser';
import { getEffectiveClassStatus, isTermAwareActiveOrCompleted } from '../types/class.types';
import { isTeacherScheduleWorkerConfigured } from '../services/teacherSchedule.service';
import {
  getStudentMyAttendance,
  isClassScheduleWorkerError,
} from '../services/classScheduleAttendance.service';
import {
  formatMinuteAs24h,
  formatVietnamDateHeading,
  formatVietnamLocalDate,
  formatVietnamShortDate,
  formatVietnamTime24,
  isPermissionDeniedError,
} from '../services/studentAgenda.service';
import { useResolvedStudentHomeworkList } from '../context/StudentShellDataContext';
import { buildClassHomeworkLessonBuckets } from './teacher-classes/classHomeworkLessons';
import {
  getHomeworkLifecycleMeta,
  getMaterialFamilyLabel,
  normalizeMaterialFamily,
} from '../components/student/homework/homeworkTimelineModel';
import './StudentClassDetailPage.css';

const touchActionStyle = {
  minHeight: '44px',
  minWidth: '44px',
  whiteSpace: 'nowrap',
};

const getClassBookPlacement = (assignment, classId) => {
  const placement = assignment?.bookPlacement;
  if (
    !placement
    || placement.status !== 'active'
    || placement.classId !== classId
    || typeof placement.copyId !== 'string'
    || typeof placement.classPlacementId !== 'string'
    || typeof placement.courseMaterialId !== 'string'
    || typeof placement.pins?.bookId !== 'string'
  ) {
    return null;
  }
  return placement;
};

const getAttendanceStatusPill = (session) => {
  if (session.canceled || session.exceptionKind === 'off') {
    return { label: 'Off', pillClass: 'student-pill student-pill--neutral' };
  }
  switch (session.status) {
    case 'present':
      return { label: 'Present', pillClass: 'student-pill student-pill--sage' };
    case 'late':
      return { label: 'Late', pillClass: 'student-pill student-pill--honey' };
    case 'absent':
      return { label: 'Absent', pillClass: 'student-pill student-pill--urgent' };
    case 'excused':
      return { label: 'Excused', pillClass: 'student-pill student-pill--lavender' };
    default:
      return {
        label: session.isPast ? 'Unmarked' : 'Upcoming',
        pillClass: 'student-pill student-pill--neutral',
      };
  }
};

const getSessionKindPills = (session) => {
  const isOff = session.canceled || session.exceptionKind === 'off';
  const pills = [];
  if (session.occurrenceKind === 'makeup') {
    pills.push({ key: 'makeup', label: 'Make-up', pillClass: 'student-pill student-pill--honey' });
  } else if (session.occurrenceKind === 'extra') {
    pills.push({ key: 'extra', label: 'Extra', pillClass: 'student-pill student-pill--lavender' });
  }
  if (!isOff && session.exceptionKind === 'moved') {
    pills.push({ key: 'moved', label: 'Moved', pillClass: 'student-pill student-pill--lavender' });
  }
  return pills;
};

const formatLessonHomeworkDueLabel = (effectiveDueDate) => {
  if (typeof effectiveDueDate !== 'number' || !Number.isFinite(effectiveDueDate) || effectiveDueDate <= 0) {
    return null;
  }
  const datePart = formatVietnamShortDate(formatVietnamLocalDate(effectiveDueDate));
  const timePart = formatVietnamTime24(effectiveDueDate);
  return `Due ${datePart}, ${timePart}`;
};

const getLessonHomeworkStatusPill = (entry, meta, nowMs) => {
  if (meta.kind === 'graded' || meta.kind === 'optional_retake') {
    const label =
      meta.visibleOutcomeLabel && meta.visibleOutcomeLabel !== 'Graded'
        ? `Graded · ${meta.visibleOutcomeLabel}`
        : 'Graded';
    return { label, pillClass: 'student-pill student-pill--sage' };
  }
  if (meta.kind === 'awaiting_grading') {
    return { label: 'Awaiting grading', pillClass: 'student-pill student-pill--sage' };
  }
  if (
    meta.kind === 'closed'
    || meta.kind === 'attempts_exhausted'
    || meta.kind === 'scheduled_not_open'
  ) {
    return { label: meta.badgeLabel, pillClass: 'student-pill student-pill--neutral' };
  }
  if (meta.kind === 'overdue_allowed' || entry.isOverdue) {
    return { label: meta.badgeLabel, pillClass: 'student-pill student-pill--urgent' };
  }
  if (meta.kind === 'in_progress') {
    return { label: meta.badgeLabel, pillClass: 'student-pill student-pill--honey' };
  }
  const isDueSoon =
    meta.effectiveDueDate > nowMs
    && meta.effectiveDueDate - nowMs <= 48 * 60 * 60 * 1000;
  return {
    label: meta.badgeLabel,
    pillClass: isDueSoon
      ? 'student-pill student-pill--honey'
      : 'student-pill student-pill--lavender',
  };
};

const getLessonHomeworkAction = (meta) => {
  if (meta.kind === 'in_progress') {
    return { label: 'Continue', buttonClass: 'student-btn student-btn--primary' };
  }
  if (
    meta.kind === 'todo'
    || meta.kind === 'book_homework'
    || meta.kind === 'overdue_allowed'
  ) {
    return { label: 'Start', buttonClass: 'student-btn student-btn--primary' };
  }
  return { label: 'Review', buttonClass: 'student-btn' };
};

const StudentClassDetailPage = () => {
  const { classId } = useParams();
  const [searchParams] = useSearchParams();
  const { navigateTo } = useNavigation('student');
  const { trackAction } = useFeatureTracking(FEATURE_IDS.classes);
  const { user } = useAuth();
  const scheduleWorkerConfigured = isTeacherScheduleWorkerConfigured();
  const {
    homeworkItems,
    isLoading: isHomeworkLoading,
  } = useResolvedStudentHomeworkList(user?.uid || '');

  const [clockNowMs] = useState(() => Date.now());
  const [classData, setClassData] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [retryToken, setRetryToken] = useState(0);
  const tabParam = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState(() => (
    scheduleWorkerConfigured && tabParam === 'schedule'
      ? 'schedule'
      : 'assignments'
  ));
  const [selectedLessonKey, setSelectedLessonKey] = useState(null);
  const [, setActiveSessions] = useState([]);
  const [launchingBookAssignmentId, setLaunchingBookAssignmentId] = useState(null);
  const [bookLaunchError, setBookLaunchError] = useState(null);

  const [attendanceData, setAttendanceData] = useState(null);
  const [attendanceLoading, setAttendanceLoading] = useState(false);
  const [attendanceError, setAttendanceError] = useState(null);
  const [attendanceAccessDenied, setAttendanceAccessDenied] = useState(false);
  const [attendanceRetryToken, setAttendanceRetryToken] = useState(0);

  const attendanceSeqRef = useRef(0);
  const tabsRef = useRef(null);
  const lessonStripRef = useRef(null);
  const assignmentsTabRef = useRef(null);
  const scheduleTabRef = useRef(null);
  const classBookClient = useMemo(() => createClassBookPlacementBrowserClient(), []);

  const tabFade = useScrollFade(tabsRef, [scheduleWorkerConfigured, classData?.id]);

  // Reset selected lesson whenever classId or authenticated student changes
  useEffect(() => {
    setSelectedLessonKey(null);
  }, [classId, user?.uid]);

  // Fail-closed clearing whenever classId or authenticated student changes
  useEffect(() => {
    attendanceSeqRef.current += 1;
    setAttendanceData(null);
    setAttendanceLoading(false);
    setAttendanceError(null);
    setAttendanceAccessDenied(false);
    setActiveTab(
      scheduleWorkerConfigured && tabParam === 'schedule'
        ? 'schedule'
        : 'assignments',
    );
  }, [classId, user?.uid, scheduleWorkerConfigured, tabParam]);

  useEffect(() => {
    if (!scheduleWorkerConfigured && activeTab !== 'assignments') {
      setActiveTab('assignments');
    }
  }, [scheduleWorkerConfigured, activeTab]);

  useEffect(() => {
    if (!classId) return;

    const unsubscribeClassSessions = subscribeToActiveSessions(classId, (classSessionPointers) => {
      if (!classSessionPointers) {
        setActiveSessions([]);
        return;
      }

      const codes = Object.keys(classSessionPointers);

      const verifyAndFetchSessions = async () => {
        const validSessions = [];

        for (const code of codes) {
          try {
            const sessionData = await getSession(code);

            if (
              sessionData
              && sessionData.status !== 'completed'
              && sessionData.status !== 'expired'
            ) {
              validSessions.push({
                code,
                ...sessionData,
              });
            }
          } catch (e) {
            console.warn(`Skipping invalid session ${code}`, e);
          }
        }

        setActiveSessions(validSessions);
      };

      void verifyAndFetchSessions();
    });

    return () => unsubscribeClassSessions();
  }, [classId]);

  useEffect(() => {
    if (!classId) return;
    let cancelled = false;

    const loadClass = async () => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const data = await getClass(classId);
        if (cancelled) return;
        if (!data || data.status === 'deleted') {
          setClassData(null);
          setAttendanceData(null);
          setLoadError("This class doesn't exist or you don't have access to it.");
        } else {
          setClassData(data);
          setLoadError(null);
        }
      } catch (error) {
        if (cancelled) return;
        console.error('Error loading class:', error);
        setClassData(null);
        setAttendanceData(null);
        setLoadError('Could not load this class right now. Check your access or try again.');
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    void loadClass();

    const unsubscribe = subscribeToClass(
      classId,
      (data) => {
        if (cancelled) return;
        if (!data || data.status === 'deleted') {
          setClassData(null);
          setActiveSessions([]);
          setAttendanceData(null);
          setLoadError("This class doesn't exist or you no longer have access to it.");
        } else {
          setClassData(data);
          setLoadError(null);
        }
        setIsLoading(false);
      },
      (error) => {
        if (cancelled) return;
        console.error('Class subscription revoked or failed:', error);
        setClassData(null);
        setActiveSessions([]);
        setAttendanceData(null);
        setLoadError('You no longer have access to this class, or it is currently unavailable.');
        setIsLoading(false);
      },
    );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [classId, retryToken]);

  const effectiveStatus = useMemo(
    () => (classData ? getEffectiveClassStatus(classData) : 'active'),
    [classData],
  );
  const hasTerm = Boolean(classData?.term);
  const studentRecord = user?.uid ? classData?.students?.[user.uid] : null;
  const isPendingApproval = studentRecord?.status === 'pending_approval';
  const isEnrolledActive = Boolean(
    studentRecord && (!studentRecord.status || studentRecord.status === 'active'),
  );
  const canLoadClassHomework = Boolean(
    classId
    && user?.uid
    && classData
    && isEnrolledActive
    && !isPendingApproval
    && effectiveStatus !== 'paused'
    && effectiveStatus !== 'archived',
  );
  const classHomeworkItems = useMemo(() => {
    if (!canLoadClassHomework || !Array.isArray(homeworkItems)) {
      return [];
    }
    return homeworkItems.filter(
      (item) =>
        item?.homework?.target?.type === 'class'
        && item.homework.target.classId === classId
        && !item.homework.archived
        && !item.isExempted,
    );
  }, [canLoadClassHomework, classId, homeworkItems]);

  useEffect(() => {
    if (!canLoadClassHomework) {
      setSelectedLessonKey(null);
    }
  }, [canLoadClassHomework]);

  const homeworkItemById = useMemo(() => {
    const map = new Map();
    for (const entry of classHomeworkItems) {
      if (entry?.homework?.id) {
        map.set(entry.homework.id, entry);
      }
    }
    return map;
  }, [classHomeworkItems]);

  const canAccessPrivateSchedule = Boolean(
    classId
    && user?.uid
    && classData
    && scheduleWorkerConfigured
    && isEnrolledActive
    && !isPendingApproval
    && isTermAwareActiveOrCompleted(effectiveStatus, hasTerm),
  );
  const shouldLoadPrivateAttendance = Boolean(
    canAccessPrivateSchedule
    && (activeTab === 'schedule' || (activeTab === 'assignments' && classHomeworkItems.length > 0)),
  );

  // Fetch private attendance strictly via Worker GET /attendance/classes/:classId/me
  useEffect(() => {
    if (!shouldLoadPrivateAttendance) {
      if (!isEnrolledActive || isPendingApproval || !isTermAwareActiveOrCompleted(effectiveStatus, hasTerm)) {
        attendanceSeqRef.current += 1;
        setAttendanceData(null);
        setAttendanceLoading(false);
        setAttendanceError(null);
        setAttendanceAccessDenied(false);
      }
      return undefined;
    }

    const seq = ++attendanceSeqRef.current;
    let cancelled = false;

    const loadMyAttendance = async () => {
      setAttendanceLoading(true);
      setAttendanceError(null);
      setAttendanceAccessDenied(false);
      try {
        const payload = await getStudentMyAttendance(classId);
        if (cancelled || seq !== attendanceSeqRef.current) return;
        if (!payload || payload.classId !== classId) {
          setAttendanceData(null);
          return;
        }
        setAttendanceData(payload);
        setAttendanceError(null);
        setAttendanceAccessDenied(false);
      } catch (err) {
        if (cancelled || seq !== attendanceSeqRef.current) return;
        const statusCode = isClassScheduleWorkerError(err)
          ? err.status
          : typeof err?.status === 'number'
            ? err.status
            : null;
        const denied = statusCode === 401 || statusCode === 403 || isPermissionDeniedError(err);
        if (denied) {
          setAttendanceData(null);
          setAttendanceAccessDenied(true);
          setAttendanceError('You no longer have access to schedule and attendance for this class.');
        } else {
          setAttendanceError(
            err instanceof Error && err.message
              ? err.message
              : 'Could not load class schedule and attendance right now.',
          );
        }
      } finally {
        if (!cancelled && seq === attendanceSeqRef.current) {
          setAttendanceLoading(false);
        }
      }
    };

    void loadMyAttendance();

    return () => {
      cancelled = true;
    };
  }, [
    activeTab,
    attendanceRetryToken,
    classId,
    effectiveStatus,
    hasTerm,
    isEnrolledActive,
    isPendingApproval,
    shouldLoadPrivateAttendance,
    user?.uid,
  ]);

  const resolvedLessonNotesByOccurrence = useMemo(() => {
    const merged = { ...(attendanceData?.lessonNotes ?? {}) };
    for (const session of attendanceData?.sessions ?? []) {
      if (session?.occurrenceId && session.lessonNote && !merged[session.occurrenceId]) {
        merged[session.occurrenceId] = session.lessonNote;
      }
    }
    return merged;
  }, [attendanceData?.lessonNotes, attendanceData?.sessions]);

  const lessonBucketing = useMemo(
    () =>
      buildClassHomeworkLessonBuckets({
        items: classHomeworkItems.map((entry) => entry.homework),
        occurrences: attendanceData?.sessions ?? [],
        lessonNotes: resolvedLessonNotesByOccurrence,
        nowMs: clockNowMs,
      }),
    [attendanceData?.sessions, classHomeworkItems, clockNowMs, resolvedLessonNotesByOccurrence],
  );

  const visibleLessonBuckets = useMemo(() => {
    if (classHomeworkItems.length === 0) return [];
    const nonGeneral = [];
    let generalBucket = null;

    for (const bucket of lessonBucketing.buckets) {
      if (bucket.kind === 'general') {
        if (bucket.items.length > 0) {
          generalBucket = bucket;
        }
        continue;
      }
      const includeBucket =
        bucket.items.length > 0
        || (lessonBucketing.hasSchedule && Boolean(bucket.isCurrent));
      if (includeBucket) {
        nonGeneral.push(bucket);
      }
    }

    nonGeneral.sort((a, b) => {
      const aMs = typeof a.startAtMs === 'number' && Number.isFinite(a.startAtMs) ? a.startAtMs : null;
      const bMs = typeof b.startAtMs === 'number' && Number.isFinite(b.startAtMs) ? b.startAtMs : null;
      if (aMs !== null && bMs !== null && bMs !== aMs) {
        return bMs - aMs;
      }
      const aDate = a.localDate || '';
      const bDate = b.localDate || '';
      if (aDate !== bDate) {
        return bDate.localeCompare(aDate);
      }
      return b.key.localeCompare(a.key);
    });

    return generalBucket ? [...nonGeneral, generalBucket] : nonGeneral;
  }, [classHomeworkItems.length, lessonBucketing.buckets, lessonBucketing.hasSchedule]);

  const selectedBucket = useMemo(() => {
    if (visibleLessonBuckets.length === 0) return null;
    if (selectedLessonKey) {
      const matched = visibleLessonBuckets.find((bucket) => bucket.key === selectedLessonKey);
      if (matched) return matched;
    }
    const currentWithItems = visibleLessonBuckets.find(
      (bucket) => bucket.isCurrent && bucket.items.length > 0,
    );
    if (currentWithItems) return currentWithItems;

    const firstUnfinished = visibleLessonBuckets.find((bucket) =>
      bucket.items.some((hw) => {
        const entry = homeworkItemById.get(hw.id);
        return entry && entry.status !== 'submitted' && entry.status !== 'graded';
      }),
    );
    if (firstUnfinished) return firstUnfinished;

    return visibleLessonBuckets[0];
  }, [homeworkItemById, selectedLessonKey, visibleLessonBuckets]);

  const lessonStripFade = useScrollFade(lessonStripRef, [
    visibleLessonBuckets.length,
    selectedBucket?.key,
    activeTab,
  ]);

  const handleSelectTab = useCallback((nextTab) => {
    trackAction('switchClassDetailTab', { classId, tab: nextTab });
    setActiveTab(nextTab);
    const targetRef = nextTab === 'schedule' ? scheduleTabRef : assignmentsTabRef;
    targetRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [classId, trackAction]);

  const handleTabKeyDown = useCallback((event) => {
    if (!scheduleWorkerConfigured) return;
    let nextTab = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      nextTab = activeTab === 'assignments' ? 'schedule' : 'assignments';
    } else if (event.key === 'Home') {
      nextTab = 'assignments';
    } else if (event.key === 'End') {
      nextTab = 'schedule';
    }
    if (!nextTab) return;
    event.preventDefault();
    handleSelectTab(nextTab);
    const targetRef = nextTab === 'schedule' ? scheduleTabRef : assignmentsTabRef;
    targetRef.current?.focus();
  }, [activeTab, handleSelectTab, scheduleWorkerConfigured]);

  const getStudentAssignments = () => {
    if (!classData || !user?.uid) return [];

    const student = classData.students?.[user.uid];
    if (!student || (student.status && student.status !== 'active')) return [];

    const assignments = Object.values(classData.assignments || {}).map((assignment) => {
      const studentProgress = student.assignments?.[assignment.id];
      return {
        ...assignment,
        studentProgress,
      };
    });

    return assignments.sort((a, b) => {
      const statusOrder = { in_progress: 0, available: 1, scheduled: 2, completed: 3, graded: 4 };
      return (statusOrder[a.status] || 5) - (statusOrder[b.status] || 5);
    });
  };

  const buildClassReturnContext = () => ({
    route: 'STUDENT_CLASS_DETAIL',
    params: classId ? { classId } : undefined,
    originLabel: classData?.name || 'Class',
  });

  const handleOpenLessonHomework = (entry) => {
    if (!entry?.homework?.id) return;
    trackAction('openClassLessonHomework', { classId, homeworkId: entry.homework.id });
    navigateTo('STUDENT_HOMEWORK_DETAIL', { homeworkId: entry.homework.id }, {
      reason: 'student_class_lesson_homework_opened',
      state: {
        fullDetail: true,
        returnContext: buildClassReturnContext(),
      },
    });
  };

  const handleStartTest = (assignment) => {
    trackAction('startClassAssignment', { classId, assignmentId: assignment.id });
    const returnContext = buildClassReturnContext();

    if (assignment.testType === 'quiz') {
      navigateTo('STUDENT_QUIZ', { gameSessionId: assignment.testId }, {
        state: { classId, assignmentId: assignment.id, returnContext },
        reason: 'class_assignment_started',
      });
      return;
    }

    if (user) {
      sessionService.setPlayerData(
        user.uid,
        user.displayName || user.email || 'Student',
        assignment.testId,
      );
    }

    navigateTo('STUDENT_TEST', { sessionCode: assignment.testId }, {
      state: { classId, assignmentId: assignment.id, returnContext },
      reason: 'class_assignment_started',
    });
  };

  const handleStartClassBook = async (assignment, placement) => {
    const membershipStatus = classData?.students?.[user?.uid]?.status;
    if (!classId || !user?.uid || !placement || (membershipStatus && membershipStatus !== 'active')) {
      return;
    }
    trackAction('openClassBookAssignment', { classId, assignmentId: assignment.id });
    setLaunchingBookAssignmentId(assignment.id);
    setBookLaunchError(null);
    try {
      const projection = await classBookClient.prepareDelivery({
        operationId: crypto.randomUUID(),
        classId,
        copyId: placement.copyId,
        classPlacementId: placement.classPlacementId,
        classCourseMaterialId: placement.courseMaterialId,
      });
      if (
        projection?.projectionKind !== 'book-runtime-delivery'
        || typeof projection.bindingId !== 'string'
        || projection.recipientId !== user.uid
        || projection.context?.kind !== 'class'
      ) {
        throw new Error('class_book_canonical_projection_required');
      }
      const target = buildBookPlacementPracticeTarget(placement.pins.bookId, {
        kind: 'class',
        surface: 'class',
        classId,
        copyId: placement.copyId,
        classPlacementId: placement.classPlacementId,
        classCourseMaterialId: placement.courseMaterialId,
        bindingId: projection.bindingId,
      });
      navigateTo(
        'STUDENT_PRACTICE',
        target.params,
        {
          force: true,
          query: target.query,
          reason: 'class_book_runtime_launch',
          state: { returnContext: buildClassReturnContext() },
        },
      );
    } catch (error) {
      setBookLaunchError(error instanceof Error ? error.message : 'class_book_launch_unavailable');
    } finally {
      setLaunchingBookAssignmentId(null);
    }
  };

  const handleViewResults = (assignment) => {
    const progress = classData?.students?.[user?.uid]?.assignments?.[assignment.id];
    const resultId = progress?.resultId;
    if (!resultId) return;
    trackAction('viewClassAssignmentResult', { classId, assignmentId: assignment.id });
    navigateTo('RESULT_DETAIL', { resultId }, {
      reason: 'class_result_viewed',
      state: { returnContext: buildClassReturnContext() },
    });
  };

  const getAssignmentStatusBadge = (assignment) => {
    const { status, studentProgress } = assignment;

    if (studentProgress?.status === 'submitted' || studentProgress?.status === 'graded') {
      return { text: 'Completed', pillClass: 'student-pill student-pill--sage' };
    }
    if (studentProgress?.status === 'in_progress') {
      return { text: 'In Progress', pillClass: 'student-pill student-pill--honey' };
    }
    if (status === 'available') {
      return { text: 'Available', pillClass: 'student-pill student-pill--lavender' };
    }
    if (status === 'scheduled') {
      return { text: 'Scheduled', pillClass: 'student-pill student-pill--neutral' };
    }
    return { text: 'Not Started', pillClass: 'student-pill student-pill--neutral' };
  };

  const formatDeadline = (timestamp) => {
    if (!timestamp) return null;
    const date = new Date(timestamp);
    const now = new Date();
    const diffMs = date - now;
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    const diffDays = Math.floor(diffHours / 24);

    if (diffMs < 0) {
      return { text: 'Overdue', urgent: true };
    }
    if (diffHours < 24) {
      return { text: `Due in ${diffHours}h`, urgent: true };
    }
    if (diffDays < 7) {
      return { text: `Due in ${diffDays}d`, urgent: false };
    }
    return { text: date.toLocaleDateString(), urgent: false };
  };

  if (isLoading) {
    return (
      <StudentLayout mobileTitle="Loading...">
        <div className="student-delegated-page">
          <StudentSectionState kind="loading" title="Loading class" rows={4} />
        </div>
      </StudentLayout>
    );
  }

  if (!classData) {
    return (
      <StudentLayout mobileTitle="Class not found">
        <div className="student-delegated-page">
          <StudentSectionState
            kind="error"
            title="Class Not Found"
            message={loadError || "This class doesn't exist or you don't have access to it."}
            onRetry={() => setRetryToken((count) => count + 1)}
            retryLabel="Retry"
            action={
              <button
                type="button"
                className="student-btn student-btn--primary"
                style={touchActionStyle}
                onClick={() => navigateTo('STUDENT_DASHBOARD', {}, { reason: 'class_not_found_return' })}
              >
                Back to Dashboard
              </button>
            }
          />
        </div>
      </StudentLayout>
    );
  }

  const assignments = getStudentAssignments();
  const cadenceLabel =
    typeof classData.scheduleSummary?.label === 'string' && classData.scheduleSummary.label.trim()
      ? classData.scheduleSummary.label.trim()
      : null;

  const renderScheduleAttendancePanel = () => {
    if (isPendingApproval) {
      return (
        <StudentSectionState
          kind="empty"
          title="Enrollment pending approval"
          message="Your teacher hasn't approved your request to join this class yet. Your schedule and attendance will appear once approved."
          testId="student-class-pending-approval"
        />
      );
    }

    if (effectiveStatus === 'paused') {
      return (
        <StudentSectionState
          kind="empty"
          title="Class is paused"
          message="Schedule and attendance are unavailable while this class is paused."
          testId="student-class-paused-schedule"
        />
      );
    }

    if (effectiveStatus === 'archived') {
      return (
        <StudentSectionState
          kind="empty"
          title="Class is archived"
          message="Schedule and attendance are no longer available for archived classes."
          testId="student-class-archived-schedule"
        />
      );
    }

    if (!isEnrolledActive) {
      return (
        <StudentSectionState
          kind="error"
          title="Enrollment required"
          message="You do not have active enrollment in this class."
          testId="student-class-enrollment-denied"
        />
      );
    }

    if (attendanceLoading && !attendanceData) {
      return (
        <StudentSectionState
          kind="loading"
          title="Loading schedule and attendance"
          rows={4}
          testId="student-class-attendance-loading"
        />
      );
    }

    if (attendanceError && !attendanceData) {
      return (
        <StudentSectionState
          kind="error"
          title={attendanceAccessDenied ? 'Access unavailable' : 'Could not load attendance'}
          message={attendanceError}
          onRetry={attendanceAccessDenied ? undefined : () => setAttendanceRetryToken((count) => count + 1)}
          retryLabel="Retry"
          testId="student-class-attendance-error"
        />
      );
    }

    if (!attendanceData) {
      return (
        <StudentSectionState
          kind="empty"
          title="No sessions scheduled yet"
          message="Your teacher hasn't published a timetable for this class yet."
          testId="student-class-attendance-empty"
        />
      );
    }

    const { summary, sessions, lessonNotes } = attendanceData;

    return (
      <section
        className="student-editorial-card student-class-attendance-card"
        aria-label="Class schedule and attendance"
        data-testid="student-class-attendance-card"
      >
        <div className="student-class-attendance__summary">
          <div className="student-class-attendance__rate-group">
            <p className="student-class-attendance__eyebrow">Attendance</p>
            <p
              className="student-class-attendance__rate"
              data-testid="student-attendance-rate"
            >
              {summary.rateLabel}
            </p>
            {classData.term?.startDate && classData.term?.endDate ? (
              <p className="student-class-attendance__term">
                Term: {formatVietnamShortDate(classData.term.startDate)} – {formatVietnamShortDate(classData.term.endDate)}
              </p>
            ) : null}
          </div>

          <ul
            className="student-class-attendance__counts"
            role="list"
            aria-label="Attendance breakdown"
            data-testid="student-attendance-breakdown"
          >
            <li className="student-class-attendance__count-item">
              <span>Present</span>
              <strong>{summary.present}</strong>
            </li>
            <li className="student-class-attendance__count-item">
              <span>Late</span>
              <strong>{summary.late}</strong>
            </li>
            <li className="student-class-attendance__count-item">
              <span>Absent</span>
              <strong>{summary.absent}</strong>
            </li>
            <li className="student-class-attendance__count-item">
              <span>Excused</span>
              <strong>{summary.excused}</strong>
            </li>
          </ul>
        </div>

        {sessions.length === 0 ? (
          <p className="student-class-attendance__empty-rows">
            No class sessions scheduled yet.
          </p>
        ) : (
          <ul
            className="student-class-attendance__list"
            role="list"
            data-testid="student-attendance-session-list"
          >
            {sessions.map((session) => {
              const isOff = session.canceled || session.exceptionKind === 'off';
              const statusPill = getAttendanceStatusPill(session);
              const kindPills = getSessionKindPills(session);
              const endMinute = Math.min(1440, session.startMinute + session.durationMinutes);
              const resolvedLessonNote = !isOff
                ? (session.lessonNote ?? lessonNotes?.[session.occurrenceId] ?? null)
                : null;
              const lessonNoteText =
                typeof resolvedLessonNote?.text === 'string' && resolvedLessonNote.text.trim()
                  ? resolvedLessonNote.text.trim()
                  : null;

              return (
                <li
                  key={session.occurrenceId}
                  className={`student-class-attendance__row ${isOff ? 'student-class-attendance__row--off' : ''}`}
                  data-testid={`student-attendance-row-${session.occurrenceId}`}
                >
                  <div className="student-class-attendance__row-main">
                    <div className="student-class-attendance__row-head">
                      <span className="student-class-attendance__date">
                        {formatVietnamDateHeading(session.localDate)}
                      </span>
                      <span className="student-class-attendance__time">
                        {formatMinuteAs24h(session.startMinute)}–{formatMinuteAs24h(endMinute)}
                      </span>
                      {kindPills.map((pill) => (
                        <span key={pill.key} className={pill.pillClass}>
                          {pill.label}
                        </span>
                      ))}
                    </div>

                    {!isOff && session.exceptionKind === 'moved' && session.originalDate ? (
                      <p className="student-class-attendance__subline">
                        Moved from {formatVietnamShortDate(session.originalDate)}
                      </p>
                    ) : null}

                    {isOff && session.exceptionReason ? (
                      <p className="student-class-attendance__subline">
                        {session.exceptionReason}
                      </p>
                    ) : null}

                    {!isOff && session.note ? (
                      <p className="student-class-attendance__subline">
                        Note: {session.note}
                      </p>
                    ) : null}

                    {lessonNoteText ? (
                      <p
                        className="student-class-attendance__lesson-note"
                        data-testid={`student-session-lesson-note-${session.occurrenceId}`}
                      >
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.75"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M14 3v4a1 1 0 0 0 1 1h4" />
                          <path d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2z" />
                          <path d="M9 13h6" />
                          <path d="M9 17h4" />
                        </svg>
                        <span>{lessonNoteText}</span>
                      </p>
                    ) : null}
                  </div>

                  <div className="student-class-attendance__row-status">
                    <span className={statusPill.pillClass}>{statusPill.label}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    );
  };

  return (
    <StudentLayout mobileTitle={classData.name || 'Class Details'}>
      <div className="student-delegated-page">
        <header className="student-class-header">
          <button
            type="button"
            className="student-btn student-btn--ghost"
            style={{ padding: '0 10px', minWidth: 44 }}
            onClick={() => navigateTo('STUDENT_COURSES', {}, { reason: 'class_detail_back' })}
            aria-label="Back to courses"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
          </button>
          <div className="student-class-header__body">
            <h1
              className="student-heading-display"
              style={{ fontSize: 'clamp(1.55rem, 2.6vw, 2.05rem)' }}
            >
              {classData.name}
            </h1>
            <div className="student-class-header__meta">
              <p className="student-class-header__code">
                Code: <span style={{ fontFamily: 'var(--student-font-mono)' }}>{classData.classCode}</span>
              </p>
              {cadenceLabel ? (
                <span
                  className="student-pill student-pill--neutral student-class-pill--cadence"
                  data-testid="student-class-cadence-pill"
                >
                  {cadenceLabel}
                </span>
              ) : null}
              {effectiveStatus === 'paused' ? (
                <span
                  className="student-pill student-pill--honey"
                  data-testid="student-class-status-pill"
                >
                  Paused
                </span>
              ) : null}
              {effectiveStatus === 'completed' ? (
                <span
                  className="student-pill student-pill--lavender"
                  data-testid="student-class-status-pill"
                >
                  Completed
                </span>
              ) : null}
              {effectiveStatus === 'archived' ? (
                <span
                  className="student-pill student-pill--neutral"
                  data-testid="student-class-status-pill"
                >
                  Archived
                </span>
              ) : null}
            </div>
          </div>
        </header>

        {scheduleWorkerConfigured ? (
          <div
            ref={tabsRef}
            role="tablist"
            aria-label="Class sections"
            className="student-tab-bar student-scroll-fade student-class-tabs"
            data-fade-left={tabFade.fadeLeft ? 'true' : undefined}
            data-fade-right={tabFade.fadeRight ? 'true' : undefined}
            onKeyDown={handleTabKeyDown}
          >
            <button
              ref={assignmentsTabRef}
              id="student-class-tab-assignments"
              type="button"
              role="tab"
              aria-selected={activeTab === 'assignments'}
              aria-controls="student-class-panel-assignments"
              tabIndex={activeTab === 'assignments' ? 0 : -1}
              className="student-tab-btn"
              onClick={() => handleSelectTab('assignments')}
            >
              Assignments ({assignments.length + classHomeworkItems.length})
            </button>
            <button
              ref={scheduleTabRef}
              id="student-class-tab-schedule"
              type="button"
              role="tab"
              aria-selected={activeTab === 'schedule'}
              aria-controls="student-class-panel-schedule"
              tabIndex={activeTab === 'schedule' ? 0 : -1}
              className="student-tab-btn"
              onClick={() => handleSelectTab('schedule')}
            >
              Schedule & Attendance
            </button>
          </div>
        ) : null}

        {activeTab === 'assignments' ? (
          <div
            id="student-class-panel-assignments"
            role={scheduleWorkerConfigured ? 'tabpanel' : undefined}
            aria-labelledby={scheduleWorkerConfigured ? 'student-class-tab-assignments' : undefined}
            className="student-class-assignments-panel"
          >
            {classHomeworkItems.length > 0 && selectedBucket ? (
              <section
                className="student-lesson-section"
                aria-label="Homework by lesson"
                data-testid="student-lesson-homework-section"
              >
                {assignments.length > 0 ? (
                  <h2 className="student-class-section-heading">Homework by Lesson</h2>
                ) : null}

                <div
                  ref={lessonStripRef}
                  role="group"
                  aria-label="Class lessons"
                  className="student-lesson-strip student-scroll-fade"
                  data-testid="student-lesson-strip"
                  data-fade-left={lessonStripFade.fadeLeft ? 'true' : undefined}
                  data-fade-right={lessonStripFade.fadeRight ? 'true' : undefined}
                >
                  {visibleLessonBuckets.map((bucket) => {
                    const isSelected = bucket.key === selectedBucket.key;
                    let pendingCount = 0;
                    for (const hw of bucket.items) {
                      const entry = homeworkItemById.get(hw.id);
                      if (!entry) continue;
                      const meta = getHomeworkLifecycleMeta(entry, user.uid, clockNowMs);
                      if (meta.isOutstanding) {
                        pendingCount += 1;
                      }
                    }
                    const statusLabel =
                      bucket.items.length === 0
                        ? 'No tasks'
                        : pendingCount === 0
                          ? '✓ Done'
                          : `${pendingCount} due`;
                    const titleLabel = bucket.kind === 'general' ? 'General' : bucket.label;
                    const bottomLabel =
                      bucket.kind === 'general' ? 'No lesson linked' : bucket.dateLabel;

                    return (
                      <button
                        key={bucket.key}
                        type="button"
                        className={`student-lesson-pill ${isSelected ? 'is-selected' : ''}`}
                        aria-pressed={isSelected}
                        data-testid={`student-lesson-pill-${bucket.key}`}
                        onClick={(event) => {
                          trackAction('selectClassHomeworkLesson', {
                            classId,
                            lessonKey: bucket.key,
                          });
                          setSelectedLessonKey(bucket.key);
                          event.currentTarget.scrollIntoView?.({
                            block: 'nearest',
                            inline: 'nearest',
                          });
                        }}
                      >
                        <span className="student-lesson-pill__top">
                          <span className="student-lesson-pill__title">{titleLabel}</span>
                          <span
                            className={`student-lesson-pill__status ${
                              bucket.items.length > 0 && pendingCount === 0
                                ? 'is-done'
                                : pendingCount > 0
                                  ? 'is-due'
                                  : ''
                            }`}
                          >
                            {statusLabel}
                          </span>
                        </span>
                        <span className="student-lesson-pill__date">{bottomLabel}</span>
                      </button>
                    );
                  })}
                </div>

                <section
                  className="student-editorial-card student-lesson-workspace"
                  aria-label={selectedBucket.label}
                  data-testid="student-lesson-workspace"
                >
                  <div className="student-lesson-workspace__header">
                    <div className="student-lesson-workspace__heading-group">
                      <h3 className="student-lesson-workspace__title">{selectedBucket.label}</h3>
                      {selectedBucket.fullDateLabel || selectedBucket.timeLabel ? (
                        <p className="student-lesson-workspace__schedule-meta">
                          {[selectedBucket.fullDateLabel, selectedBucket.timeLabel]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      ) : null}
                    </div>

                    <div className="student-lesson-workspace__pills">
                      {selectedBucket.isCurrent ? (
                        <span className="student-pill student-pill--sage">Current lesson</span>
                      ) : null}
                      {selectedBucket.occurrenceKind === 'extra' ? (
                        <span className="student-pill student-pill--lavender">Extra session</span>
                      ) : null}
                      {selectedBucket.occurrenceKind === 'makeup' ? (
                        <span className="student-pill student-pill--honey">Make-up</span>
                      ) : null}
                      {selectedBucket.kind === 'general' ? (
                        <span className="student-pill student-pill--neutral">General</span>
                      ) : null}
                    </div>
                  </div>

                  {selectedBucket.noteText ? (
                    <p
                      className="student-lesson-workspace__note"
                      data-testid="student-lesson-homework-note"
                    >
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.75"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M14 3v4a1 1 0 0 0 1 1h4" />
                        <path d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2z" />
                        <path d="M9 13h6" />
                        <path d="M9 17h4" />
                      </svg>
                      <span>{selectedBucket.noteText}</span>
                    </p>
                  ) : null}

                  {selectedBucket.items.length === 0 ? (
                    <p className="student-lesson-hw-empty">
                      No homework assigned for this lesson yet.
                    </p>
                  ) : (
                    <ul role="list" className="student-lesson-hw-list">
                      {selectedBucket.items.map((hw) => {
                        const entry = homeworkItemById.get(hw.id);
                        if (!entry) return null;
                        const meta = getHomeworkLifecycleMeta(entry, user.uid, clockNowMs);
                        const familyLabel = getMaterialFamilyLabel(normalizeMaterialFamily(entry));
                        const dueLabel = formatLessonHomeworkDueLabel(meta.effectiveDueDate);
                        const statusPill = getLessonHomeworkStatusPill(entry, meta, clockNowMs);
                        const action = getLessonHomeworkAction(meta);
                        const itemTitle = hw.title || hw.materialTitle || 'Homework';

                        return (
                          <li
                            key={hw.id}
                            className="student-lesson-hw-row"
                            data-testid={`student-lesson-hw-row-${hw.id}`}
                          >
                            <div className="student-lesson-hw-row__main">
                              <p className="student-lesson-hw-row__title">{itemTitle}</p>
                              <div className="student-lesson-hw-row__meta">
                                <span>{familyLabel}</span>
                                {dueLabel ? (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{dueLabel}</span>
                                  </>
                                ) : null}
                                <span className={statusPill.pillClass}>{statusPill.label}</span>
                              </div>
                            </div>

                            <div className="student-lesson-hw-row__action">
                              <button
                                type="button"
                                className={action.buttonClass}
                                style={touchActionStyle}
                                onClick={() => handleOpenLessonHomework(entry)}
                              >
                                {action.label}
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </section>
            ) : null}

            {assignments.length === 0 && classHomeworkItems.length === 0 && canLoadClassHomework && isHomeworkLoading ? (
              <StudentSectionState
                kind="loading"
                title="Loading assignments"
                rows={3}
                testId="student-class-homework-loading"
              />
            ) : assignments.length === 0 && classHomeworkItems.length === 0 ? (
              <StudentSectionState
                kind="empty"
                title="No Assignments Yet"
                message="Your teacher hasn't assigned any tests yet. Check back later."
              />
            ) : assignments.length > 0 ? (
              <div className="student-class-rtdb-section">
                {classHomeworkItems.length > 0 ? (
                  <h2 className="student-class-section-heading">Class Tests & Materials</h2>
                ) : null}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {assignments.map((assignment) => {
                    const statusBadge = getAssignmentStatusBadge(assignment);
                    const deadline = assignment.deadline ? formatDeadline(assignment.deadline) : null;
                    const isCompleted =
                      assignment.studentProgress?.status === 'submitted'
                      || assignment.studentProgress?.status === 'graded';
                    const classBookPlacement = getClassBookPlacement(assignment, classId);
                    const assignmentResultId = assignment.studentProgress?.resultId;
                    const canViewResults = isCompleted && Boolean(assignmentResultId);

                    return (
                      <article key={assignment.id} className="student-editorial-card">
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'flex-start',
                            gap: 16,
                            flexWrap: 'wrap',
                          }}
                        >
                          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
                              <span className={statusBadge.pillClass}>{statusBadge.text}</span>
                              {deadline ? (
                                <span
                                  style={{
                                    fontSize: '0.8rem',
                                    fontWeight: 600,
                                    color: deadline.urgent
                                      ? 'var(--student-error-ink)'
                                      : 'var(--student-ink-secondary-paper)',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                  }}
                                >
                                  {deadline.urgent ? (
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                                      <circle cx="12" cy="12" r="10" />
                                      <polyline points="12 6 12 12 16 14" />
                                    </svg>
                                  ) : null}
                                  {deadline.text}
                                </span>
                              ) : null}
                            </div>

                            <h2
                              className="student-heading-section"
                              style={{ fontSize: '1.12rem', marginBottom: 6 }}
                            >
                              {classBookPlacement?.title || assignment.testTitle}
                            </h2>

                            <div
                              className="student-muted-on-surface"
                              style={{ display: 'flex', gap: 14, fontSize: '0.85rem', flexWrap: 'wrap' }}
                            >
                              {assignment.timeLimit ? <span>{assignment.timeLimit} minutes</span> : null}
                              {assignment.maxAttempts ? (
                                <span>
                                  {assignment.maxAttempts} {assignment.maxAttempts === 1 ? 'attempt' : 'attempts'}
                                </span>
                              ) : null}
                              {assignment.studentProgress?.percentage !== undefined ? (
                                <span style={{ fontWeight: 600, color: 'var(--student-ink-heading)' }}>
                                  Score: {assignment.studentProgress.percentage}%
                                </span>
                              ) : null}
                            </div>
                          </div>

                          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                            {classBookPlacement ? (
                              <button
                                type="button"
                                className="student-btn student-btn--primary"
                                style={touchActionStyle}
                                disabled={launchingBookAssignmentId === assignment.id}
                                onClick={() => {
                                  void handleStartClassBook(assignment, classBookPlacement);
                                }}
                              >
                                {launchingBookAssignmentId === assignment.id ? 'Opening…' : 'Open Book'}
                              </button>
                            ) : canViewResults ? (
                              <button
                                type="button"
                                className="student-btn"
                                style={touchActionStyle}
                                onClick={() => handleViewResults(assignment)}
                              >
                                View Results
                              </button>
                            ) : isCompleted ? (
                              <button
                                type="button"
                                className="student-btn"
                                style={touchActionStyle}
                                disabled
                              >
                                Result Pending
                              </button>
                            ) : assignment.status === 'available' || assignment.studentProgress?.status === 'in_progress' ? (
                              <button
                                type="button"
                                className="student-btn student-btn--primary"
                                style={touchActionStyle}
                                onClick={() => handleStartTest(assignment)}
                              >
                                {assignment.studentProgress?.status === 'in_progress' ? 'Continue' : 'Start'}
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="student-btn"
                                style={touchActionStyle}
                                disabled
                              >
                                Not Available
                              </button>
                            )}
                          </div>

                          {bookLaunchError && classBookPlacement ? (
                            <p
                              role="alert"
                              style={{
                                flexBasis: '100%',
                                margin: '4px 0 0',
                                color: 'var(--student-error-ink)',
                                fontSize: '0.85rem',
                              }}
                            >
                              This Book is currently unavailable. ({bookLaunchError})
                            </p>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {scheduleWorkerConfigured && activeTab === 'schedule' ? (
          <div
            id="student-class-panel-schedule"
            role="tabpanel"
            aria-labelledby="student-class-tab-schedule"
          >
            {renderScheduleAttendancePanel()}
          </div>
        ) : null}
      </div>
    </StudentLayout>
  );
};

export default StudentClassDetailPage;
