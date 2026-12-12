import React, { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { getClass, subscribeToClass, subscribeToActiveSessions } from '../services/classManager';
import { getSession } from '../services/sessionManager';
import { sessionService } from '../services/sessionService';
import { StudentLayout } from '../components/layout/StudentLayout';
import { StudentSectionState } from '../components/student/ui';
import { useNavigation } from '../hooks/useNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import { createClassBookPlacementBrowserClient } from '../services/book-delivery/classBookPlacement.browser';
import { buildBookPlacementPracticeRouteParams } from '../services/book-delivery/bookPlacementLaunch.browser';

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

const StudentClassDetailPage = () => {
  const { classId } = useParams();
  const { navigateTo } = useNavigation('student');
  const { trackAction } = useFeatureTracking(FEATURE_IDS.classes);
  const { user } = useAuth();
  const [classData, setClassData] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [retryToken, setRetryToken] = useState(0);
  const [activeTab, setActiveTab] = useState('assignments');
  const [, setSelfStudyContent] = useState({ tests: [], quizzes: [] });
  const [, setIsLoadingSelfStudy] = useState(false);
  const [, setActiveSessions] = useState([]);
  const [launchingBookAssignmentId, setLaunchingBookAssignmentId] = useState(null);
  const [bookLaunchError, setBookLaunchError] = useState(null);
  const classBookClient = useMemo(() => createClassBookPlacementBrowserClient(), []);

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
          setLoadError("This class doesn't exist or you don't have access to it.");
        } else {
          setClassData(data);
          setLoadError(null);
        }
      } catch (error) {
        if (cancelled) return;
        console.error('Error loading class:', error);
        setClassData(null);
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
        setLoadError('You no longer have access to this class, or it is currently unavailable.');
        setIsLoading(false);
      },
    );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [classId, retryToken]);

  useEffect(() => {
    if (!classData?.settings?.allowSelfStudy || activeTab !== 'self-study') return;

    const loadSelfStudyContent = async () => {
      setIsLoadingSelfStudy(true);
      try {
        setSelfStudyContent({ tests: [], quizzes: [] });
      } catch (error) {
        console.error('Error loading self-study content:', error);
      } finally {
        setIsLoadingSelfStudy(false);
      }
    };

    void loadSelfStudyContent();
  }, [classData, activeTab]);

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
      navigateTo(
        'STUDENT_PRACTICE',
        buildBookPlacementPracticeRouteParams(placement.pins.bookId, {
          kind: 'class',
          surface: 'class',
          classId,
          copyId: placement.copyId,
          classPlacementId: placement.classPlacementId,
          classCourseMaterialId: placement.courseMaterialId,
          bindingId: projection.bindingId,
        }),
        {
          force: true,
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
  const allowSelfStudy = classData.settings?.allowSelfStudy;

  return (
    <StudentLayout mobileTitle={classData.name || 'Class Details'}>
      <div className="student-delegated-page">
        <header style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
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
          <div style={{ minWidth: 0 }}>
            <h1
              className="student-heading-display"
              style={{ fontSize: 'clamp(1.55rem, 2.6vw, 2.05rem)' }}
            >
              {classData.name}
            </h1>
            <p className="student-muted-on-paper" style={{ margin: '4px 0 0', fontSize: '0.875rem' }}>
              Code: <span style={{ fontFamily: 'var(--student-font-mono)' }}>{classData.classCode}</span>
            </p>
          </div>
        </header>

        {allowSelfStudy ? (
          <div role="tablist" aria-label="Class sections" className="student-tab-bar">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'assignments'}
              className="student-tab-btn"
              onClick={() => {
                trackAction('switchClassDetailTab', { classId, tab: 'assignments' });
                setActiveTab('assignments');
              }}
            >
              Assignments ({assignments.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'self-study'}
              className="student-tab-btn"
              onClick={() => {
                trackAction('switchClassDetailTab', { classId, tab: 'self-study' });
                setActiveTab('self-study');
              }}
            >
              Self-Study
            </button>
          </div>
        ) : null}

        {activeTab === 'assignments' ? (
          assignments.length === 0 ? (
            <StudentSectionState
              kind="empty"
              title="No Assignments Yet"
              message="Your teacher hasn't assigned any tests yet. Check back later."
            />
          ) : (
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
          )
        ) : null}

        {activeTab === 'self-study' ? (
          <StudentSectionState
            kind="empty"
            title="Self-Study Materials Coming Soon"
            message="Your teacher will enable access to practice materials here."
          />
        ) : null}
      </div>
    </StudentLayout>
  );
};

export default StudentClassDetailPage;
