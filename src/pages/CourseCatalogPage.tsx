import React, { useEffect, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import { getPublicCourses, getCourseByCode } from '../services/courseManager';
import { getEnrollmentsByStudent, enrollStudentInCourse } from '../services/enrollmentManager';
import { createCourseRequest } from '../services/courseRequestManager';
import { getUserById } from '../services/userService';
import { toast } from '../components/modern';
import { StudentLayout } from '../components/layout/StudentLayout';
import { StudentOverlaySurface, StudentSectionState } from '../components/student/ui';
import { useScreenSize } from '../core/platform';
import type { Course } from '../types/course.types';

interface CatalogCourse extends Course {
  teacherName?: string;
  isEnrolled?: boolean;
}

const CourseCatalogPage: React.FC = () => {
  const { user } = useAuth();
  const { navigateTo } = useNavigation('student');
  const { trackAction } = useFeatureTracking(FEATURE_IDS.courses);
  const { isMobile } = useScreenSize();
  const overlayVariant = isMobile ? 'bottom-sheet' : 'dialog';

  const [courses, setCourses] = useState<CatalogCourse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [searchCode, setSearchCode] = useState('');
  const [joiningCode, setJoiningCode] = useState(false);
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [enrollProcessing, setEnrollProcessing] = useState<string | null>(null);
  const [selectedCourse, setSelectedCourse] = useState<CatalogCourse | null>(null);

  useEffect(() => {
    void loadCatalogData();
  }, [user]);

  const loadCatalogData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [publicCourses, studentEnrollments] = await Promise.all([
        getPublicCourses(),
        user ? getEnrollmentsByStudent(user.uid) : Promise.resolve([]),
      ]);

      const teacherCache = new Map<string, string>();
      const populated = await Promise.all(
        publicCourses.map(async (course) => {
          let teacherName = 'Unknown Teacher';
          if (course.ownerId) {
            if (teacherCache.has(course.ownerId)) {
              teacherName = teacherCache.get(course.ownerId)!;
            } else {
              const teacher = await getUserById(course.ownerId);
              teacherName = teacher?.displayName || 'Unknown Teacher';
              teacherCache.set(course.ownerId, teacherName);
            }
          }
          const isEnrolled = studentEnrollments.some(
            (e) => e.courseId === course.id && e.status === 'active',
          );
          return {
            ...course,
            teacherName,
            isEnrolled,
          };
        }),
      );

      setCourses(populated);
    } catch (err) {
      setError('Failed to load course catalog.');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const enrollDirectly = async (course: CatalogCourse, successMessage?: string) => {
    if (!user) {
      toast.error('Please sign in to enroll in courses.');
      return false;
    }

    let expiresAt = 0;
    if (course.duration && course.duration.value > 0) {
      const now = Date.now();
      const multiplier =
        course.duration.unit === 'days'
          ? 86400000
          : course.duration.unit === 'months'
            ? 2592000000
            : 31536000000;
      expiresAt = now + course.duration.value * multiplier;
    }

    const res = await enrollStudentInCourse(user.uid, course.id, 'public', undefined, expiresAt);
    if (res.success) {
      setCourses((prev) =>
        prev.map((c) => (c.id === course.id ? { ...c, isEnrolled: true } : c)),
      );
      toast.success(successMessage || `Enrolled in "${course.name}".`);
      return true;
    }

    toast.error(`Enrollment failed: ${res.error || 'Please try again.'}`);
    return false;
  };

  const handleEnroll = async (course: CatalogCourse) => {
    if (!user) {
      toast.error('Please sign in to enroll in courses.');
      return;
    }

    trackAction('enrollStudent', { courseId: course.id, visibility: course.visibility });
    setEnrollProcessing(course.id);
    try {
      if (course.visibility === 'public') {
        await enrollDirectly(course);
      } else if (course.visibility === 'protected') {
        const studentProfile = await getUserById(user.uid);
        const res = await createCourseRequest(
          user.uid,
          studentProfile?.name || user.displayName || 'Unknown Student',
          course.id,
          course.name,
          course.ownerId,
          'join',
        );

        if (res.success) {
          toast.success(`Your request to join "${course.name}" has been sent for approval.`);
        } else {
          toast.error(res.error || 'Failed to send enrollment request.');
        }
      }
    } catch {
      toast.error('An error occurred during enrollment. Please try again.');
    } finally {
      setEnrollProcessing(null);
    }
  };

  const handleJoinByCode = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = searchCode.trim();
    if (!user || !trimmed) {
      toast.error('Please enter a course code.');
      return;
    }

    trackAction('joinCourseByCode', { codeLength: trimmed.length });
    setJoiningCode(true);
    try {
      const course = await getCourseByCode(trimmed);
      if (!course) {
        toast.error('Course not found. Please check the course code and try again.');
        return;
      }

      if (course.visibility === 'private') {
        toast.error('This course is private. Only teachers can enroll students.');
        return;
      }

      const studentEnrollments = await getEnrollmentsByStudent(user.uid);
      if (studentEnrollments.some((e) => e.courseId === course.id && e.status === 'active')) {
        toast.info(`You are already enrolled in "${course.name}". Opening course.`);
        navigateTo('STUDENT_COURSE_DETAIL', { courseId: course.id });
        return;
      }

      if (
        course.visibility === 'public'
        || (course.visibility === 'protected' && course.autoApproveWithCode)
      ) {
        const ok = await enrollDirectly(
          { ...course, isEnrolled: false },
          course.visibility === 'protected'
            ? `Code accepted. You have been enrolled in "${course.name}".`
            : `Enrolled in "${course.name}".`,
        );
        if (ok) {
          setSearchCode('');
        }
      } else {
        const studentProfile = await getUserById(user.uid);
        const res = await createCourseRequest(
          user.uid,
          studentProfile?.name || user.displayName || 'Unknown Student',
          course.id,
          course.name,
          course.ownerId,
          'join',
        );

        if (res.success) {
          toast.success(`"${course.name}" is a protected course. Your request to join has been sent to the teacher.`);
          setSearchCode('');
        } else {
          toast.error(res.error || 'Failed to send course enrollment request.');
        }
      }
    } catch (err) {
      console.error(err);
      toast.error('Could not look up that course code right now. Please try again.');
    } finally {
      setJoiningCode(false);
    }
  };

  const filteredCourses = courses.filter((c) => {
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q
      || c.name.toLowerCase().includes(q)
      || (c.type || '').toLowerCase().includes(q);
    const matchesType = !typeFilter || c.type === typeFilter;
    return matchesSearch && matchesType;
  });

  const courseTypes = Array.from(new Set(courses.map((c) => c.type).filter(Boolean)));

  return (
    <StudentLayout mobileTitle="Course Catalog">
      <div className="student-delegated-page">
        <header style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              type="button"
              className="student-btn student-btn--ghost"
              style={{ padding: '0 10px', minWidth: 44 }}
              onClick={() => navigateTo('STUDENT_COURSES', undefined, { reason: 'course_catalog_back' })}
              aria-label="Back to My Courses"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M19 12H5M12 19l-7-7 7-7" />
              </svg>
            </button>
            <div style={{ minWidth: 0 }}>
              <h1
                className="student-heading-display"
                style={{ fontSize: 'clamp(1.65rem, 2.8vw, 2.15rem)' }}
              >
                Course Catalog
              </h1>
              <p className="student-muted-on-paper" style={{ margin: '4px 0 0', fontSize: '0.875rem' }}>
                Browse available courses or enroll with a course code.
              </p>
            </div>
          </div>

          {/* Search, Type filter, and Course code enrollment (distinct from Join Class — DL-2) */}
          <div
            className="student-editorial-card"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              padding: 16,
            }}
          >
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: isMobile ? '1fr' : 'minmax(0, 1.4fr) minmax(0, 0.9fr)',
                gap: 10,
              }}
            >
              <input
                type="search"
                className="student-field__input"
                placeholder="Search courses..."
                aria-label="Search courses"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <select
                className="student-field__select"
                aria-label="Filter by type"
                value={typeFilter}
                onChange={(event) => setTypeFilter(event.target.value)}
              >
                <option value="">All course types</option>
                {courseTypes.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </div>

            <form
              onSubmit={(event) => {
                void handleJoinByCode(event);
              }}
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 8,
                paddingTop: 10,
                borderTop: '1px solid var(--student-border-quiet)',
              }}
            >
              <label
                htmlFor="catalog-course-code"
                style={{ fontSize: '0.8rem', color: 'var(--student-ink-secondary-paper)', flexBasis: isMobile ? '100%' : 'auto' }}
              >
                Have a course code? (Not a class code)
              </label>
              <input
                id="catalog-course-code"
                type="text"
                className="student-field__input"
                style={{ flex: '1 1 160px', maxWidth: isMobile ? '100%' : 220 }}
                placeholder="Course Code"
                value={searchCode}
                onChange={(event) => setSearchCode(event.target.value)}
                disabled={joiningCode}
              />
              <button
                type="submit"
                className="student-btn student-btn--primary"
                disabled={joiningCode || !searchCode.trim()}
              >
                {joiningCode ? 'Joining…' : 'Join'}
              </button>
            </form>
          </div>
        </header>

        {error && courses.length > 0 ? (
          <div
            role="alert"
            data-testid="catalog-refresh-error-banner"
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
                void loadCatalogData();
              }}
            >
              Retry
            </button>
          </div>
        ) : null}

        {loading && courses.length === 0 ? (
          <StudentSectionState kind="loading" title="Loading course catalog" rows={4} />
        ) : error && courses.length === 0 ? (
          <StudentSectionState
            kind="error"
            title="Unable to load catalog"
            message={error}
            onRetry={() => {
              void loadCatalogData();
            }}
          />
        ) : filteredCourses.length === 0 ? (
          <StudentSectionState
            kind="empty"
            title="No courses found matching your criteria"
            message="Try adjusting your search or clearing the type filter."
            action={
              <button
                type="button"
                className="student-btn"
                onClick={() => {
                  setSearch('');
                  setTypeFilter('');
                }}
              >
                Clear Filters
              </button>
            }
          />
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: isMobile ? '1fr' : 'repeat(auto-fill, minmax(290px, 1fr))',
              gap: 16,
            }}
          >
            {filteredCourses.map((course) => (
              <article
                key={course.id}
                className="student-editorial-card"
                style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className="student-pill student-pill--lavender">{course.type || 'Course'}</span>
                  <span className="student-pill student-pill--neutral">
                    {course.visibility === 'public' ? 'Open enrollment' : 'Approval required'}
                  </span>
                </div>

                <div style={{ minWidth: 0 }}>
                  <h2
                    className="student-heading-section"
                    style={{ fontSize: '1.18rem', lineHeight: 1.25 }}
                  >
                    {course.name}
                  </h2>
                  <p
                    className="student-muted-on-surface"
                    style={{ margin: '6px 0 0', fontSize: '0.86rem', lineHeight: 1.5 }}
                  >
                    {course.description || 'No description available for this course.'}
                  </p>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.82rem', color: 'var(--student-ink-secondary-paper)' }}>
                  <span>Instructor: {course.teacherName}</span>
                  <span>
                    Duration:{' '}
                    {course.duration?.value
                      ? `${course.duration.value} ${course.duration.unit}`
                      : 'Flexible'}
                  </span>
                </div>

                <div
                  style={{
                    marginTop: 'auto',
                    paddingTop: 12,
                    borderTop: '1px solid var(--student-border-quiet)',
                    display: 'flex',
                    gap: 8,
                    flexDirection: isMobile ? 'column' : 'row',
                  }}
                >
                  <button
                    type="button"
                    className="student-btn"
                    style={{ flex: 1 }}
                    onClick={() => {
                      trackAction('viewCourseDetails', { courseId: course.id });
                      setSelectedCourse(course);
                    }}
                  >
                    View Details
                  </button>
                  <button
                    type="button"
                    className={course.isEnrolled ? 'student-btn' : 'student-btn student-btn--primary'}
                    style={{ flex: 1 }}
                    disabled={course.isEnrolled || enrollProcessing === course.id}
                    onClick={() => {
                      if (!course.isEnrolled) {
                        void handleEnroll(course);
                      }
                    }}
                  >
                    {enrollProcessing === course.id
                      ? 'Enrolling…'
                      : course.isEnrolled
                        ? 'Enrolled'
                        : course.visibility === 'public'
                          ? 'Enroll'
                          : 'Request to Join'}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}

        <StudentOverlaySurface
          open={Boolean(selectedCourse)}
          onClose={() => setSelectedCourse(null)}
          variant={overlayVariant}
          title={selectedCourse?.name}
          description={
            selectedCourse
              ? `${selectedCourse.type || 'Course'} · ${selectedCourse.visibility.toUpperCase()}`
              : undefined
          }
          testId="course-catalog-detail-overlay"
          footer={
            <div style={{ display: 'flex', gap: 10, flexDirection: isMobile ? 'column' : 'row' }}>
              <button
                type="button"
                className="student-btn"
                style={{ flex: 1 }}
                onClick={() => setSelectedCourse(null)}
              >
                Close
              </button>
              {selectedCourse && !selectedCourse.isEnrolled ? (
                <button
                  type="button"
                  className="student-btn student-btn--primary"
                  style={{ flex: 1 }}
                  disabled={enrollProcessing === selectedCourse.id}
                  onClick={() => {
                    const target = selectedCourse;
                    setSelectedCourse(null);
                    void handleEnroll(target);
                  }}
                >
                  {selectedCourse.visibility === 'public' ? 'Enroll Now' : 'Request to Join'}
                </button>
              ) : null}
            </div>
          }
        >
          {selectedCourse ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.55, color: 'var(--student-ink)' }}>
                {selectedCourse.description || 'No description provided.'}
              </p>

              {selectedCourse.entranceRequirements ? (
                <div
                  style={{
                    padding: '12px 14px',
                    borderRadius: 10,
                    background: 'var(--student-lavender-wash)',
                    borderLeft: '3px solid var(--student-lavender-ink)',
                  }}
                >
                  <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--student-lavender-ink)', marginBottom: 4 }}>
                    Requirements
                  </div>
                  <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--student-ink)' }}>
                    {selectedCourse.entranceRequirements}
                  </p>
                </div>
              ) : null}

              {selectedCourse.graduateTarget ? (
                <div
                  style={{
                    padding: '12px 14px',
                    borderRadius: 10,
                    background: 'var(--student-status-graded-surface)',
                    borderLeft: '3px solid var(--student-status-graded-ink)',
                  }}
                >
                  <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--student-status-graded-ink)', marginBottom: 4 }}>
                    Target Outcome
                  </div>
                  <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--student-ink)' }}>
                    {selectedCourse.graduateTarget}
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}
        </StudentOverlaySurface>
      </div>
    </StudentLayout>
  );
};

export default CourseCatalogPage;
