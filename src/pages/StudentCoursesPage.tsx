import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { getEnrollmentsByStudent, unenrollStudent } from '../services/enrollmentManager';
import { getCourse, getMaterialsByCourse, getStudentCourseProgress } from '../services/courseManager';
import { getUserById } from '../services/userService';
import { createCourseRequest, getRequestsByStudent, cancelCourseRequest } from '../services/courseRequestManager';
import { toast } from '../components/modern/ToastNotification';
import { StudentLayout } from '../components/layout/StudentLayout';
import { StudentOverlaySurface, StudentSectionState, useScrollFade } from '../components/student/ui';
import { useResolvedStudentShellData } from '../context/StudentShellDataContext';
import { useScreenSize } from '../core/platform';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import type { CourseEnrollment, Course, CourseVisibility, CourseRequest } from '../types/course.types';

interface PopulatedEnrollment extends CourseEnrollment {
  course?: Course;
  teacherName?: string;
  progress?: number;
  visibility?: CourseVisibility;
}

interface StudentCoursesCacheEntry {
  enrollments: PopulatedEnrollment[];
  requests: CourseRequest[];
}

type StudentClassesOption = NonNullable<Parameters<typeof getEnrollmentsByStudent>[1]>['studentClasses'];

const studentCoursesCache = new Map<string, StudentCoursesCacheEntry>();

function getStudentCoursesCache(studentId?: string | null): StudentCoursesCacheEntry | null {
  if (!studentId) return null;
  return studentCoursesCache.get(studentId) ?? null;
}

async function fetchStudentCoursesData(
  studentId: string,
  studentClasses: StudentClassesOption = [],
): Promise<StudentCoursesCacheEntry> {
  const [data, reqData] = await Promise.all([
    getEnrollmentsByStudent(studentId, { studentClasses }),
    getRequestsByStudent(studentId, { skipAutoExpire: true }),
  ]);

  const teacherCache = new Map<string, string>();

  const populated = (
    await Promise.all(
      data.map(async (enrollment) => {
        const course = await getCourse(enrollment.courseId);
        if (!course) return null;

        let teacherName = 'Unknown Teacher';
        if (course.ownerId) {
          if (teacherCache.has(course.ownerId)) {
            teacherName = teacherCache.get(course.ownerId)!;
          } else {
            const teacher = await getUserById(course.ownerId);
            teacherName = teacher?.displayName || teacher?.email || 'Unknown Teacher';
            teacherCache.set(course.ownerId, teacherName);
          }
        }

        const [materials, studentProgress] = await Promise.all([
          getMaterialsByCourse(enrollment.courseId),
          getStudentCourseProgress(studentId, enrollment.courseId),
        ]);

        let progress = 0;
        if (materials.length > 0 && studentProgress?.completedMaterials) {
          const completedCount = Object.keys(studentProgress.completedMaterials).length;
          progress = Math.round((completedCount / materials.length) * 100);
        }

        return {
          ...enrollment,
          course,
          teacherName,
          progress,
          visibility: course.visibility || 'private',
        };
      }),
    )
  ).filter(Boolean) as PopulatedEnrollment[];

  return {
    enrollments: populated,
    requests: reqData.filter((r) => r.status === 'pending'),
  };
}

export async function preloadStudentCoursesPageData(
  studentId: string,
  studentClasses: StudentClassesOption = [],
): Promise<StudentCoursesCacheEntry | null> {
  if (!studentId) return null;

  const cachedEntry = getStudentCoursesCache(studentId);
  if (cachedEntry) {
    return cachedEntry;
  }

  const nextEntry = await fetchStudentCoursesData(studentId, studentClasses);
  studentCoursesCache.set(studentId, nextEntry);
  return nextEntry;
}

function showCourseToast(tone: 'success' | 'error' | 'info', title: string, message: string) {
  toast.show({ tone, title, message });
}

function getStatusPillClass(status: string): string {
  switch (status) {
    case 'active':
      return 'student-pill student-pill--sage';
    case 'expired':
      return 'student-pill student-pill--urgent';
    case 'archived':
      return 'student-pill student-pill--neutral';
    default:
      return 'student-pill student-pill--lavender';
  }
}

function CourseProgressBar({ value }: { value: number }) {
  const safeValue = Math.max(0, Math.min(100, value || 0));
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={safeValue}
      className="student-progress-track"
    >
      <div className="student-progress-fill" style={{ width: `${safeValue}%` }} />
    </div>
  );
}

const StudentCoursesPage: React.FC = () => {
  const { user, profile } = useAuth();
  const { trackAction } = useFeatureTracking(FEATURE_IDS.courses);
  const { navigateTo } = useNavigation('student');
  const { enrolledClasses } = useResolvedStudentShellData();
  const initialCacheEntry = getStudentCoursesCache(user?.uid);
  const { isMobile } = useScreenSize();
  const overlayVariant = isMobile ? 'bottom-sheet' : 'dialog';
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const tabFade = useScrollFade(tabsRef);

  const [enrollments, setEnrollments] = useState<PopulatedEnrollment[]>(
    () => initialCacheEntry?.enrollments ?? [],
  );
  const [requests, setRequests] = useState<CourseRequest[]>(
    () => initialCacheEntry?.requests ?? [],
  );
  const [loading, setLoading] = useState(() => Boolean(user?.uid) && !initialCacheEntry);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'active' | 'expired' | 'pending' | 'all'>('active');

  const [unenrollConfirm, setUnenrollConfirm] = useState<{
    id: string;
    name: string;
    courseId: string;
  } | null>(null);
  const [processing, setProcessing] = useState(false);
  const [cancelRequestConfirm, setCancelRequestConfirm] = useState<string | null>(null);

  useEffect(() => {
    if (user?.uid) {
      const cachedEntry = getStudentCoursesCache(user.uid);
      if (cachedEntry) {
        setEnrollments(cachedEntry.enrollments);
        setRequests(cachedEntry.requests);
        setLoading(false);
      }

      void loadEnrollments();
      return;
    }

    setEnrollments([]);
    setRequests([]);
    setLoading(false);
    setError(null);
  }, [enrolledClasses, user?.uid]);

  const loadEnrollments = async () => {
    if (!user?.uid) return;
    const cachedEntry = getStudentCoursesCache(user.uid);
    if (cachedEntry) {
      setEnrollments(cachedEntry.enrollments);
      setRequests(cachedEntry.requests);
    }

    setLoading(!cachedEntry);
    setError(null);
    try {
      const nextEntry = await fetchStudentCoursesData(user.uid, enrolledClasses);
      setEnrollments(nextEntry.enrollments);
      setRequests(nextEntry.requests);
      studentCoursesCache.set(user.uid, nextEntry);
    } catch (err) {
      console.error('Error loading student enrollments:', err);
      setError('Failed to load your courses. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleCancelRequest = (requestId: string) => {
    setCancelRequestConfirm(requestId);
  };

  const confirmCancelRequest = async () => {
    if (!cancelRequestConfirm) return;
    setProcessing(true);
    trackAction('cancelCourseRequest', { requestId: cancelRequestConfirm });
    try {
      const res = await cancelCourseRequest(cancelRequestConfirm);
      if (res.success) {
        setRequests((prev) => {
          const nextRequests = prev.filter((r) => r.id !== cancelRequestConfirm);
          if (user?.uid) {
            studentCoursesCache.set(user.uid, {
              enrollments,
              requests: nextRequests,
            });
          }
          return nextRequests;
        });
        showCourseToast('success', 'Request Cancelled', 'Your course request has been cancelled');
      } else {
        showCourseToast('error', 'Error', res.error || 'Failed to cancel request');
      }
    } catch {
      showCourseToast('error', 'Error', 'Failed to cancel request. Please try again.');
    } finally {
      setProcessing(false);
      setCancelRequestConfirm(null);
    }
  };

  const filteredEnrollments = enrollments.filter((e) => {
    if (activeTab === 'all') return !e.course?.archivedAt;
    if (activeTab === 'active') return e.status === 'active' && !e.course?.archivedAt;
    if (activeTab === 'expired') return e.status === 'expired' && !e.course?.archivedAt;
    return true;
  });

  const handleUnenroll = async () => {
    if (!user?.uid || !unenrollConfirm) return;
    setProcessing(true);
    trackAction('unenrollCourse', { courseId: unenrollConfirm.courseId });
    try {
      const res = await unenrollStudent(user.uid, unenrollConfirm.courseId);
      if (res.success) {
        setUnenrollConfirm(null);
        await loadEnrollments();
        showCourseToast(
          'success',
          'Successfully Unenrolled',
          `You have been unenrolled from "${unenrollConfirm.name}"`,
        );
      } else {
        showCourseToast('error', 'Unenrollment Failed', res.error || 'Failed to unenroll from this course');
      }
    } catch (err) {
      console.error('Unenroll error:', err);
      showCourseToast('error', 'Error', 'Failed to unenroll. Please try again later.');
    } finally {
      setProcessing(false);
    }
  };

  const handleUnenrollRequest = async (enrollment: PopulatedEnrollment) => {
    if (!user?.uid || !enrollment.course?.ownerId) {
      showCourseToast(
        'error',
        'Request Failed',
        'This course does not have an available owner to receive your request.',
      );
      return;
    }
    trackAction('requestUnenroll', { courseId: enrollment.courseId });
    setProcessing(true);
    try {
      const result = await createCourseRequest(
        user.uid,
        profile?.name || user.displayName || 'Student',
        enrollment.courseId,
        enrollment.course.name,
        enrollment.course.ownerId,
        'unenroll',
      );
      if (!result.success) {
        showCourseToast(
          'error',
          'Request Failed',
          result.error || 'Could not submit your unenrollment request.',
        );
        return;
      }
      await loadEnrollments();
      showCourseToast(
        'success',
        'Request Sent',
        `Your unenrollment request for "${enrollment.course.name}" was sent to the course owner.`,
      );
    } catch {
      showCourseToast(
        'error',
        'Request Failed',
        'Could not submit your unenrollment request. Please try again.',
      );
    } finally {
      setProcessing(false);
    }
  };

  const renderContent = () => {
    const hasVisibleContent = enrollments.length > 0 || requests.length > 0;

    if (loading && !hasVisibleContent) {
      return <StudentSectionState kind="loading" title="Loading your courses" rows={4} />;
    }

    if (error && !hasVisibleContent) {
      return (
        <StudentSectionState
          kind="error"
          title="Unable to load courses"
          message={error}
          onRetry={() => {
            void loadEnrollments();
          }}
          retryLabel="Try Again"
        />
      );
    }

    if (activeTab === 'pending') {
      if (requests.length === 0) {
        return (
          <StudentSectionState
            kind="empty"
            title="No pending requests"
            message="You have no outstanding enrollment or unenrollment requests."
          />
        );
      }

      return (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: isMobile ? '1fr' : 'repeat(auto-fill, minmax(300px, 1fr))',
            gap: isMobile ? 12 : 16,
          }}
        >
          {requests.map((req) => (
            <article
              key={req.id}
              className="student-editorial-card"
              style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <span className="student-pill student-pill--honey">
                  {req.type === 'join' ? 'Enrollment' : 'Unenrollment'}
                </span>
                <span className="student-muted-on-surface" style={{ fontSize: '0.78rem' }}>
                  Requested {new Date(req.requestedAt).toLocaleDateString()}
                </span>
              </div>

              <div style={{ minWidth: 0 }}>
                <h3
                  className="student-heading-section"
                  style={{
                    fontSize: '1.1rem',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {req.courseName}
                </h3>
                <p className="student-muted-on-surface" style={{ margin: '4px 0 2px', fontSize: '0.85rem' }}>
                  Status: <strong style={{ color: 'var(--student-ink)' }}>{req.status}</strong>
                </p>
                <p className="student-muted-on-surface" style={{ margin: 0, fontSize: '0.78rem' }}>
                  Expires: {new Date(req.expiresAt).toLocaleDateString()}
                </p>
              </div>

              <div style={{ marginTop: 'auto', paddingTop: 8 }}>
                <button
                  type="button"
                  className="student-btn student-btn--danger-outline"
                  style={{ width: '100%' }}
                  onClick={() => handleCancelRequest(req.id)}
                >
                  Cancel Request
                </button>
              </div>
            </article>
          ))}
        </div>
      );
    }

    if (filteredEnrollments.length === 0) {
      return (
        <StudentSectionState
          kind="empty"
          title="No courses found"
          message={`You haven't been enrolled in any ${activeTab} courses yet.`}
          action={
            <button
              type="button"
              className="student-btn student-btn--primary"
              style={{ width: isMobile ? '100%' : 'auto' }}
              onClick={() => {
                trackAction('openCourseCatalog');
                navigateTo('STUDENT_COURSE_CATALOG', undefined, { reason: 'courses_empty_catalog' });
              }}
            >
              Browse Course Catalog
            </button>
          }
        />
      );
    }

    return (
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: isMobile ? '1fr' : 'repeat(auto-fill, minmax(300px, 1fr))',
          gap: isMobile ? 12 : 16,
        }}
      >
        {filteredEnrollments.map((enrollment) => (
          <article
            key={enrollment.id}
            className="student-editorial-card"
            style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <span className={getStatusPillClass(enrollment.status)}>
                {enrollment.status.toUpperCase()}
              </span>
              {enrollment.expiresAt > 0 ? (
                <span className="student-muted-on-surface" style={{ fontSize: '0.78rem' }}>
                  Expires: {new Date(enrollment.expiresAt).toLocaleDateString()}
                </span>
              ) : null}
            </div>

            <div style={{ minWidth: 0 }}>
              <h3
                className="student-heading-section"
                style={{
                  fontSize: '1.15rem',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {enrollment.course?.originalName || enrollment.course?.name || 'Untitled Course'}
              </h3>
              <p
                className="student-muted-on-surface"
                style={{
                  margin: '4px 0 0',
                  fontSize: '0.85rem',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                by {enrollment.teacherName}
              </p>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--student-ink-heading)' }}>
                  Progress
                </span>
                <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--student-accent)' }}>
                  {enrollment.progress}%
                </span>
              </div>
              <CourseProgressBar value={enrollment.progress || 0} />
            </div>

            <div>
              <span className="student-pill student-pill--neutral">
                {enrollment.enrollmentType === 'class-based' ? 'Class Enrollment' : 'Individual'}
              </span>
            </div>

            <div
              style={{
                marginTop: 'auto',
                paddingTop: 12,
                borderTop: '1px solid var(--student-border-quiet)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <button
                type="button"
                className={enrollment.status === 'expired' ? 'student-btn' : 'student-btn student-btn--primary'}
                style={{ width: '100%' }}
                disabled={enrollment.status === 'expired'}
                onClick={() => {
                  trackAction('openCourseDetail', { courseId: enrollment.courseId });
                  navigateTo('STUDENT_COURSE_DETAIL', { courseId: enrollment.courseId });
                }}
              >
                {enrollment.status === 'expired' ? 'Course Expired' : 'Continue Learning'}
              </button>

              {enrollment.status !== 'expired' && enrollment.visibility !== 'private' ? (
                <button
                  type="button"
                  className={
                    enrollment.visibility === 'public'
                      ? 'student-btn student-btn--danger-outline'
                      : 'student-btn student-btn--ghost'
                  }
                  style={{ width: '100%' }}
                  disabled={processing}
                  onClick={() => {
                    if (enrollment.visibility === 'public') {
                      setUnenrollConfirm({
                        id: enrollment.id,
                        name: enrollment.course?.name || 'this course',
                        courseId: enrollment.courseId,
                      });
                    } else {
                      void handleUnenrollRequest(enrollment);
                    }
                  }}
                >
                  {enrollment.visibility === 'public' ? 'Unenroll' : 'Request Unenroll'}
                </button>
              ) : null}
            </div>
          </article>
        ))}
      </div>
    );
  };

  return (
    <StudentLayout mobileTitle="My Courses">
      <div className="student-delegated-page">
        <header
          style={{
            display: 'flex',
            alignItems: isMobile ? 'flex-start' : 'flex-end',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <h1
              className="student-heading-display"
              style={{ fontSize: 'clamp(1.65rem, 2.8vw, 2.15rem)' }}
            >
              My Courses
            </h1>
            <p className="student-muted-on-paper" style={{ margin: '6px 0 0', fontSize: '0.9rem' }}>
              Structured courses you are enrolled in and any pending course requests.
            </p>
          </div>
          <button
            type="button"
            className="student-btn"
            style={{ width: isMobile ? '100%' : 'auto' }}
            onClick={() => {
              trackAction('openCourseCatalog');
              navigateTo('STUDENT_COURSE_CATALOG', undefined, { reason: 'courses_header_catalog' });
            }}
          >
            Browse Course Catalog
          </button>
        </header>

        <div
          ref={tabsRef}
          role="tablist"
          aria-label="Course status filter"
          className="student-tab-bar student-scroll-fade"
          data-fade-left={tabFade.fadeLeft ? 'true' : undefined}
          data-fade-right={tabFade.fadeRight ? 'true' : undefined}
        >
          {([
            { id: 'active', label: 'Active' },
            { id: 'expired', label: 'Expired' },
            { id: 'pending', label: `Pending (${requests.length})` },
            { id: 'all', label: 'All Courses' },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className="student-tab-btn"
              onClick={() => {
                trackAction('viewCourseTab', { tab: tab.id });
                setActiveTab(tab.id);
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {error && (enrollments.length > 0 || requests.length > 0) ? (
          <div
            role="alert"
            data-testid="courses-refresh-error-banner"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 12,
              padding: '12px 16px',
              background: 'var(--student-error-surface)',
              color: 'var(--student-error-ink)',
              borderRadius: 'var(--student-radius-md)',
              border: '1px solid var(--student-error-border)',
              fontSize: '0.88rem',
            }}
          >
            <span>{error}</span>
            <button
              type="button"
              className="student-btn"
              onClick={() => {
                void loadEnrollments();
              }}
            >
              Retry
            </button>
          </div>
        ) : null}

        {renderContent()}

        <StudentOverlaySurface
          open={Boolean(unenrollConfirm)}
          onClose={() => !processing && setUnenrollConfirm(null)}
          variant={overlayVariant}
          title="Confirm Unenrollment"
          testId="courses-unenroll-overlay"
          footer={
            <div style={{ display: 'flex', gap: 10, flexDirection: isMobile ? 'column' : 'row' }}>
              <button
                type="button"
                className="student-btn"
                style={{ flex: 1 }}
                onClick={() => setUnenrollConfirm(null)}
                disabled={processing}
              >
                Cancel
              </button>
              <button
                type="button"
                className="student-btn student-btn--danger"
                style={{ flex: 1 }}
                onClick={() => {
                  void handleUnenroll();
                }}
                disabled={processing}
              >
                {processing ? 'Processing…' : 'Confirm Unenroll'}
              </button>
            </div>
          }
        >
          <p style={{ margin: 0, fontSize: '0.92rem', lineHeight: 1.55, color: 'var(--student-ink)' }}>
            Are you sure you want to unenroll from <strong>{unenrollConfirm?.name}</strong>?
            This will remove your access to all materials and modules in this course.
          </p>
        </StudentOverlaySurface>

        <StudentOverlaySurface
          open={Boolean(cancelRequestConfirm)}
          onClose={() => !processing && setCancelRequestConfirm(null)}
          variant={overlayVariant}
          title="Cancel Course Request"
          testId="courses-cancel-request-overlay"
          footer={
            <div style={{ display: 'flex', gap: 10, flexDirection: isMobile ? 'column' : 'row' }}>
              <button
                type="button"
                className="student-btn"
                style={{ flex: 1 }}
                onClick={() => setCancelRequestConfirm(null)}
                disabled={processing}
              >
                Keep Request
              </button>
              <button
                type="button"
                className="student-btn student-btn--danger"
                style={{ flex: 1 }}
                onClick={() => {
                  void confirmCancelRequest();
                }}
                disabled={processing}
              >
                {processing ? 'Cancelling…' : 'Cancel Request'}
              </button>
            </div>
          }
        >
          <p style={{ margin: 0, fontSize: '0.92rem', lineHeight: 1.55, color: 'var(--student-ink)' }}>
            Are you sure you want to cancel your course enrollment request? You can always request enrollment again later.
          </p>
        </StudentOverlaySurface>
      </div>
    </StudentLayout>
  );
};

export default StudentCoursesPage;
