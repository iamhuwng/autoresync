import React, { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { getCourse, getModulesByCourse, getMaterialsByCourse, getStudentCourseProgress } from '../services/courseManager';
import { getEnrollmentsByStudent } from '../services/enrollmentManager';
import { getClass } from '../services/classManager';
import { StudentLayout } from '../components/layout/StudentLayout';
import { StudentSectionState } from '../components/student/ui';
import { ref, get } from 'firebase/database';
// @ts-ignore
import { database } from '../services/firebase';
import { resolvePracticeSettings } from '../services/practiceSettingsResolver';
import { getStudentResults } from '../services/testResults.service';
import { clearSoloProgress } from '../hooks/solo/useSoloAutoSave';
import { SoloResumeModal } from '../components/test/SoloResumeModal';
import { toast } from '../components/modern/ToastNotification';
import type { Course, CourseEnrollment, Module, CourseMaterial } from '../types/course.types';
import type { ClassSession } from '../types/class.types';
import type { SoloSessionProgress } from '../types/practice.types';
import { useResolvedStudentShellData } from '../context/StudentShellDataContext';
import { storage } from '../core/platform/storage';
import { buildSoloProgressStorageKey } from '../services/soloProgress.service';
import {
  buildReadingV2LaunchReadPlan,
  createReadingV2LaunchMaterialSummary,
  isReadingV2LaunchCandidate,
} from '../services/reading-v2/readingV2LaunchIntegration.service';
import type { ReadingV2DerivedProjection } from '../services/reading-v2/readingV2Projection.service';
import type { ReadingV2MaterialMetadata } from '../services/reading-v2/readingV2MaterialMetadata.service';
import {
  createCourseBookPlacementBrowserClient,
  isCourseBookPlacementPresentationEnabled,
} from '../services/book-delivery/courseBookPlacement.browser';
import { buildBookPlacementPracticeTarget } from '../services/book-delivery/bookPlacementLaunch.browser';
import { CourseBookPrepareAction } from '../components/course/CourseBookPrepareAction';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import { useAppNavigate } from '../hooks/useAppNavigate';
import { homeworkServerAuthorityEnabled } from '../services/homeworkAttemptClient';
import { readThcsCourseSummaries } from '../services/thcsStudentClient';

interface TestMeta {
  title: string;
  type: string;
  duration?: number;
  testType?: string;
  metadata?: unknown;
}

interface PopulatedModule extends Module {
  materials: CourseMaterial[];
  status: 'locked' | 'available' | 'completed';
  completionCount: number;
}

interface StudentCourseDetailCacheEntry {
  course: Course;
  classData: ClassSession | null;
  modules: PopulatedModule[];
  overallProgress: number;
  expandedModule: string | null;
  testMeta: Record<string, TestMeta>;
  directEnrollmentId: string | null;
}

const studentCourseDetailCache = new Map<string, StudentCourseDetailCacheEntry>();

function getStudentCourseDetailCache(
  studentId?: string | null,
  courseId?: string,
): StudentCourseDetailCacheEntry | null {
  if (!studentId || !courseId) return null;
  return studentCourseDetailCache.get(`${studentId}:${courseId}`) ?? null;
}

const fallbackCourseMaterialMeta = (): TestMeta => ({
  title: 'Course material',
  type: 'test',
});

async function readCourseMaterialMeta(materialId: string): Promise<TestMeta> {
  try {
    const metadataPlan = buildReadingV2LaunchReadPlan({
      surface: 'course-material',
      materialId,
    });
    const metadataSnap = await get(ref(database, metadataPlan.metadataPath));
    const metadata = metadataSnap.exists()
      ? (metadataSnap.val() as ReadingV2MaterialMetadata)
      : null;

    if (metadata && isReadingV2LaunchCandidate(metadata)) {
      let projection: ReadingV2DerivedProjection | null = null;

      try {
        const projectionPlan = buildReadingV2LaunchReadPlan({
          surface: 'course-material',
          materialId,
          snapshotVersionId: metadata.publishedSnapshotVersionId,
        });
        const projectionSnap = await get(ref(database, projectionPlan.projectionPath));
        projection = projectionSnap.exists()
          ? (projectionSnap.val() as ReadingV2DerivedProjection)
          : null;
      } catch {
        projection = null;
      }

      const summary = createReadingV2LaunchMaterialSummary({ metadata, projection });

      return {
        title: summary.title,
        type: 'ReadingV2',
        duration: summary.durationMinutes,
        testType: 'ReadingV2',
        metadata: summary.metadata,
      };
    }
  } catch {
    // Non-Reading V2 legacy course materials can be denied at the Reading V2 metadata path.
  }

  try {
    const snap = await get(ref(database, `tests/${materialId}`));
    const data = snap.exists() ? snap.val() : null;
    const isThcs = data?.testType === 'THCS-THPT';
    const title = isThcs ? (data?.metadata?.title || 'Untitled THCS Test') : (data?.title || 'Untitled');

    return {
      title,
      type: data?.type || 'test',
      duration: isThcs ? data?.metadata?.duration : data?.duration,
      testType: data?.testType,
      metadata: data?.metadata,
    };
  } catch {
    return fallbackCourseMaterialMeta();
  }
}

type CourseStatusTone = 'locked' | 'completed' | 'available';

const CourseStatusBadge = ({ status }: { readonly status: CourseStatusTone }) => {
  const pillClass =
    status === 'locked'
      ? 'student-pill student-pill--lavender'
      : status === 'completed'
        ? 'student-pill student-pill--sage'
        : 'student-pill student-pill--honey';

  return (
    <span className={pillClass}>
      {status === 'locked' ? 'Locked' : status === 'completed' ? 'Done' : 'Available'}
    </span>
  );
};

const CourseProgressBar = ({ value }: { readonly value: number }) => {
  const safeValue = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={safeValue}
      className="student-progress-track"
    >
      <div aria-hidden="true" className="student-progress-fill" style={{ width: `${safeValue}%` }} />
    </div>
  );
};

const startActionStyle: React.CSSProperties = {
  minHeight: '44px',
  minWidth: '44px',
  whiteSpace: 'nowrap',
};

const StudentCourseDetailPage: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const { navigateTo } = useAppNavigate();
  const { user } = useAuth();
  const { enrolledClasses } = useResolvedStudentShellData();
  const initialCacheEntry = getStudentCourseDetailCache(user?.uid, courseId);
  const { trackAction } = useFeatureTracking(FEATURE_IDS.courses);
  const courseBookEnabled = isCourseBookPlacementPresentationEnabled();
  const courseBookClient = useMemo(
    () => (courseBookEnabled ? createCourseBookPlacementBrowserClient() : null),
    [courseBookEnabled],
  );

  const [course, setCourse] = useState<Course | null>(() => initialCacheEntry?.course ?? null);
  const [classData, setClassData] = useState<ClassSession | null>(() => initialCacheEntry?.classData ?? null);
  const [modules, setModules] = useState<PopulatedModule[]>(() => initialCacheEntry?.modules ?? []);
  const [loading, setLoading] = useState(() => Boolean(user?.uid && courseId) && !initialCacheEntry);
  const [error, setError] = useState<string | null>(null);
  const [overallProgress, setOverallProgress] = useState(() => initialCacheEntry?.overallProgress ?? 0);
  const [expandedModule, setExpandedModule] = useState<string | null>(
    () => initialCacheEntry?.expandedModule ?? null,
  );
  const [testMeta, setTestMeta] = useState<Record<string, TestMeta>>(() => initialCacheEntry?.testMeta ?? {});
  const [directEnrollmentId, setDirectEnrollmentId] = useState<string | null>(
    () => initialCacheEntry?.directEnrollmentId ?? null,
  );

  const [resumeModalOpen, setResumeModalOpen] = useState(false);
  const [pendingMaterial, setPendingMaterial] = useState<{
    materialId: string;
    moduleId: string;
    duration?: number;
  } | null>(null);
  const [pendingProgress, setPendingProgress] = useState<SoloSessionProgress | null>(null);

  useEffect(() => {
    if (user?.uid && courseId) {
      const cachedEntry = getStudentCourseDetailCache(user.uid, courseId);
      if (cachedEntry) {
        setCourse(cachedEntry.course);
        setClassData(cachedEntry.classData);
        setModules(cachedEntry.modules);
        setOverallProgress(cachedEntry.overallProgress);
        setExpandedModule(cachedEntry.expandedModule);
        setTestMeta(cachedEntry.testMeta);
        setDirectEnrollmentId(cachedEntry.directEnrollmentId);
        setLoading(false);
      }

      void loadCourseData();
      return;
    }

    setCourse(null);
    setClassData(null);
    setModules([]);
    setOverallProgress(0);
    setExpandedModule(null);
    setTestMeta({});
    setDirectEnrollmentId(null);
    setLoading(false);
    setError(null);
  }, [courseId, enrolledClasses, user?.uid]);

  const loadCourseData = async () => {
    if (!user?.uid || !courseId) return;
    const cachedEntry = getStudentCourseDetailCache(user.uid, courseId);
    if (cachedEntry) {
      setCourse(cachedEntry.course);
      setClassData(cachedEntry.classData);
      setModules(cachedEntry.modules);
      setOverallProgress(cachedEntry.overallProgress);
      setExpandedModule(cachedEntry.expandedModule);
      setTestMeta(cachedEntry.testMeta);
      setDirectEnrollmentId(cachedEntry.directEnrollmentId);
    }

    setLoading(!cachedEntry);
    setError(null);
    try {
      const [courseRes, allEnrollments, modulesRes, materialsRes, progressRes] = await Promise.all([
        getCourse(courseId),
        getEnrollmentsByStudent(user.uid, { studentClasses: enrolledClasses }),
        getModulesByCourse(courseId),
        getMaterialsByCourse(courseId),
        getStudentCourseProgress(user.uid, courseId),
      ]);

      if (!courseRes) throw new Error('Course not found');
      if (courseRes.archivedAt) {
        throw new Error('This course has been archived by the teacher and is no longer accessible.');
      }
      setCourse(courseRes);

      const directEnrollment = allEnrollments.find(
        (e) =>
          e.courseId === courseId
          && !e.sourceClassId
          && e.enrollmentType !== 'class-based'
          && e.status === 'active',
      );
      const studentEnrollment =
        directEnrollment ?? allEnrollments.find((e) => e.courseId === courseId && e.status === 'active');
      if (!studentEnrollment) throw new Error('You are not enrolled in this course');
      const nextDirectEnrollmentId = directEnrollment?.id ?? null;
      setDirectEnrollmentId(nextDirectEnrollmentId);

      let currentClass: ClassSession | null = null;
      const linkedClassId =
        studentEnrollment.sourceClassId
        || (studentEnrollment as CourseEnrollment & { classId?: string }).classId;
      const isClassLinkedEnrollment =
        !directEnrollment
        && (Boolean(linkedClassId) || studentEnrollment.enrollmentType === 'class-based');
      if (linkedClassId) {
        try {
          currentClass = await getClass(linkedClassId);
        } catch {
          currentClass = null;
        }
        if (
          isClassLinkedEnrollment
          && (
            !currentClass
            || currentClass.status === 'deleted'
            || (
              Boolean(currentClass.students)
              && currentClass.students?.[user.uid]?.status !== 'active'
            )
          )
        ) {
          throw new Error('Your class access to this course is no longer active.');
        }
        setClassData(currentClass);
      } else if (isClassLinkedEnrollment) {
        throw new Error('Your class access to this course is no longer active.');
      } else {
        setClassData(null);
      }

      let nextTestMeta: Record<string, TestMeta> = {};
      if (materialsRes.length > 0) {
        const uniqueIds = [
          ...new Set(materialsRes.filter((m) => !m.materialKind).map((m) => m.materialId)),
        ];
        const thcsSummaries: Record<string, TestMeta> = {};
        if (homeworkServerAuthorityEnabled() && uniqueIds.length > 0) {
          try {
            const summaries = await readThcsCourseSummaries({ courseId, testIds: uniqueIds });
            for (const [tid, summary] of Object.entries(summaries)) {
              thcsSummaries[tid] = {
                title: summary.title || 'Untitled THCS Test',
                type: 'THCS-THPT',
                duration: summary.duration,
                testType: 'THCS-THPT',
                metadata: {
                  title: summary.title,
                  duration: summary.duration,
                  questionCount: summary.questionCount,
                },
              };
            }
          } catch {
            // Non-THCS course materials or offline Worker fall back to readCourseMaterialMeta below.
          }
        }
        const entries = await Promise.all(
          uniqueIds.map(async (tid) => {
            if (thcsSummaries[tid]) {
              return [tid, thcsSummaries[tid]] as [string, TestMeta];
            }
            return [tid, await readCourseMaterialMeta(tid)] as [string, TestMeta];
          }),
        );
        nextTestMeta = Object.fromEntries(entries);
        for (const material of materialsRes) {
          if (material.materialKind === 'listening-v2-part') {
            nextTestMeta[material.materialId] = {
              title: material.titleSnapshot || 'Listening Part',
              type: 'test',
              testType: 'IELTS',
            };
          }
        }
      }
      setTestMeta(nextTestMeta);

      const isCourseMaterialCompleted = (material: CourseMaterial) =>
        Boolean(
          progressRes?.completedMaterials?.[material.materialId]
            || progressRes?.completedMaterials?.[material.id],
        );

      const populated = modulesRes.map((mod) => {
        const modMaterials = materialsRes.filter((m) => m.moduleId === mod.id);
        const completedCount = modMaterials.filter(isCourseMaterialCompleted).length;

        let status: 'locked' | 'available' | 'completed' = 'available';
        const classProgress = currentClass?.moduleProgress?.[mod.id];
        if (classProgress) status = classProgress.status;
        if (modMaterials.length > 0 && completedCount === modMaterials.length) status = 'completed';

        return { ...mod, materials: modMaterials, status, completionCount: completedCount };
      });

      setModules(populated);
      const nextExpandedModule =
        populated.length > 0
          ? populated.find((m) => m.status === 'available')?.id ?? populated[0]?.id ?? null
          : null;
      setExpandedModule(nextExpandedModule);

      let nextOverallProgress = 0;
      if (materialsRes.length > 0) {
        const totalCompleted = materialsRes.filter(isCourseMaterialCompleted).length;
        nextOverallProgress = Math.round((totalCompleted / materialsRes.length) * 100);
      }
      setOverallProgress(nextOverallProgress);

      studentCourseDetailCache.set(`${user.uid}:${courseId}`, {
        course: courseRes,
        classData: currentClass,
        modules: populated,
        overallProgress: nextOverallProgress,
        expandedModule: nextExpandedModule,
        testMeta: nextTestMeta,
        directEnrollmentId: nextDirectEnrollmentId,
      });
    } catch (err) {
      const nextError = err instanceof Error ? err.message : 'Failed to load course details';
      setError(nextError);

      if (/course not found|not enrolled|archived|class access|no longer active|permission/i.test(nextError)) {
        studentCourseDetailCache.delete(`${user.uid}:${courseId}`);
        setCourse(null);
        setClassData(null);
        setModules([]);
        setOverallProgress(0);
        setExpandedModule(null);
        setTestMeta({});
        setDirectEnrollmentId(null);
      }
    } finally {
      setLoading(false);
    }
  };

  const buildCourseReturnContext = () => ({
    route: 'STUDENT_COURSE_DETAIL' as const,
    params: courseId ? { courseId } : undefined,
    originLabel: course?.originalName || course?.name || 'Course',
  });

  const handleStartMaterial = async (material: CourseMaterial, moduleId: string) => {
    if (!user?.uid) return;
    const studentId = user.uid;
    trackAction('startCourseMaterial', { courseId, moduleId, materialId: material.materialId });

    try {
      const resolved = await resolvePracticeSettings(courseId!, moduleId, material.materialId, {
        timerMinutes: testMeta[material.materialId]?.duration ?? null,
        feedbackTiming: 'after_completion',
      });

      if (!resolved.enabled) {
        toast.show({
          title: 'Not Available',
          message: 'Practice not available for this material',
          tone: 'warning',
        });
        return;
      }

      if (resolved.maxAttempts !== null) {
        const allResults = await getStudentResults(studentId);
        const materialResults = allResults.filter((r: any) => r.testId === material.materialId);
        if (materialResults.length >= resolved.maxAttempts) {
          toast.show({
            title: 'Limit Reached',
            message: `Maximum attempts reached (${materialResults.length}/${resolved.maxAttempts})`,
            tone: 'error',
          });
          return;
        }
      }

      const returnContext = buildCourseReturnContext();

      if (
        (material.materialKind === 'listening-v2-part'
          || material.materialKind === 'listening-v2-full-test')
        && material.snapshotVersionId
      ) {
        navigateTo(
          'STUDENT_PRACTICE',
          { materialId: material.materialId },
          {
            query: { courseId: courseId ?? undefined, moduleId, placementId: material.id },
            state: {
              courseId,
              moduleId,
              placementId: material.id,
              returnContext,
              listeningPart: {
                versionId: material.snapshotVersionId,
                title:
                  material.titleSnapshot
                  || (material.materialKind === 'listening-v2-part' ? 'Listening Part' : 'Listening Test'),
                materialKind: material.materialKind,
              },
            },
          },
        );
        return;
      }

      const key = buildSoloProgressStorageKey({
        materialId: material.materialId,
        studentId,
        scopeContext: {
          mode: 'course_material',
          courseId: courseId || undefined,
          moduleId,
        },
      });
      const saved = await storage.get<SoloSessionProgress>(key);
      if (saved) {
        setPendingMaterial({
          materialId: material.materialId,
          moduleId,
          duration: testMeta[material.materialId]?.duration,
        });
        setPendingProgress(saved);
        setResumeModalOpen(true);
        return;
      }

      navigateTo(
        'STUDENT_PRACTICE',
        { materialId: material.materialId },
        {
          query: { courseId: courseId ?? undefined, moduleId, placementId: material.id },
          state: {
            courseId,
            moduleId,
            placementId: material.id,
            courseName: course?.originalName || course?.name || '',
            returnContext,
            context: {
              type: 'course_material',
              source: { type: 'course', id: courseId, name: course?.originalName || course?.name || '' },
            },
          },
        },
      );
    } catch (err) {
      console.error('Failed to start material:', err);
      toast.show({ title: 'Error', message: 'Failed to start practice mode.', tone: 'error' });
    }
  };

  if (loading && !course) {
    return (
      <StudentLayout mobileTitle="Loading...">
        <div className="student-delegated-page">
          <StudentSectionState kind="loading" title="Loading course" rows={4} />
        </div>
      </StudentLayout>
    );
  }

  if (!course) {
    return (
      <StudentLayout mobileTitle="Course unavailable">
        <div className="student-delegated-page">
          <StudentSectionState
            kind="error"
            title="Access Error"
            message={error || 'An unexpected error occurred.'}
            action={
              <button
                type="button"
                className="student-btn"
                onClick={() => navigateTo('STUDENT_COURSES')}
              >
                Back to My Courses
              </button>
            }
          />
        </div>
      </StudentLayout>
    );
  }

  const totalMaterials = modules.reduce((acc, m) => acc + m.materials.length, 0);
  const completedMaterials = modules.reduce((acc, m) => acc + m.completionCount, 0);

  return (
    <StudentLayout mobileTitle={course.originalName || course.name}>
      <div className="student-delegated-page">
        <header style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            type="button"
            className="student-btn student-btn--ghost"
            style={{ padding: '0 10px', minWidth: 44 }}
            onClick={() => navigateTo('STUDENT_COURSES')}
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
              {course.originalName || course.name}
            </h1>
            {course.type ? (
              <p className="student-muted-on-paper" style={{ margin: '4px 0 0', fontSize: '0.875rem' }}>
                {course.type}
              </p>
            ) : null}
          </div>
        </header>

        {error ? (
          <div
            role="alert"
            style={{
              padding: '12px 16px',
              background: 'var(--student-error-surface)',
              color: 'var(--student-error-ink)',
              borderRadius: 'var(--student-radius-md)',
              border: '1px solid var(--student-error-border)',
              fontSize: '0.88rem',
            }}
          >
            {error}
          </div>
        ) : null}

        {/* Progress Summary */}
        <section
          aria-label="Course progress"
          className="student-editorial-card"
          style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}
        >
          <div style={{ position: 'relative', width: 72, height: 72, flexShrink: 0 }}>
            <svg width="72" height="72" viewBox="0 0 72 72" aria-hidden="true">
              <circle cx="36" cy="36" r="30" fill="none" stroke="#ECE7DA" strokeWidth="6" />
              <circle
                cx="36"
                cy="36"
                r="30"
                fill="none"
                stroke="var(--student-accent)"
                strokeWidth="6"
                strokeDasharray={`${2 * Math.PI * 30}`}
                strokeDashoffset={`${2 * Math.PI * 30 * (1 - overallProgress / 100)}`}
                strokeLinecap="round"
                style={{
                  transform: 'rotate(-90deg)',
                  transformOrigin: 'center',
                  transition: 'stroke-dashoffset 0.4s ease',
                }}
              />
            </svg>
            <span
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 700,
                fontSize: '0.9rem',
                color: 'var(--student-ink-heading)',
              }}
            >
              {overallProgress}%
            </span>
          </div>
          <div style={{ flex: 1, minWidth: 200 }}>
            <h2 className="student-heading-section" style={{ fontSize: '1.1rem', marginBottom: 4 }}>
              Your Progress
            </h2>
            <p className="student-muted-on-surface" style={{ fontSize: '0.875rem', margin: '0 0 10px' }}>
              {completedMaterials} of {totalMaterials} materials completed
            </p>
            <CourseProgressBar value={overallProgress} />
          </div>
        </section>

        {/* Linked Class Banner */}
        {classData ? (
          <div
            style={{
              background: 'var(--student-sage)',
              border: '1px solid var(--student-status-graded-border)',
              borderRadius: 'var(--student-radius-md)',
              padding: '12px 16px',
              display: 'flex',
              gap: 10,
              alignItems: 'flex-start',
              color: 'var(--student-status-graded-ink)',
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true">
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
            </svg>
            <p style={{ fontSize: '0.875rem', margin: 0, lineHeight: 1.5 }}>
              Linked to class: <strong>{classData.name}</strong> — your teacher controls which modules are unlocked.
            </p>
          </div>
        ) : null}

        {/* Modules */}
        {modules.length === 0 ? (
          <StudentSectionState
            kind="empty"
            title="No modules yet"
            message="Your teacher hasn't added any modules to this course yet."
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {modules.map((module, idx) => {
              const isExpanded = expandedModule === module.id;
              const isLocked = module.status === 'locked';
              const isCompleted = module.status === 'completed';

              const badgeBg = isLocked
                ? 'var(--student-status-locked-surface)'
                : isCompleted
                  ? 'var(--student-status-graded-surface)'
                  : 'var(--student-honey-wash)';
              const badgeColor = isLocked
                ? 'var(--student-status-locked-ink)'
                : isCompleted
                  ? 'var(--student-status-graded-ink)'
                  : 'var(--student-honey-ink)';

              return (
                <section
                  key={module.id}
                  className="student-editorial-card"
                  style={{ padding: 0, overflow: 'hidden' }}
                >
                  <button
                    type="button"
                    aria-expanded={!isLocked ? isExpanded : undefined}
                    disabled={isLocked}
                    onClick={() => !isLocked && setExpandedModule(isExpanded ? null : module.id)}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 12,
                      width: '100%',
                      minHeight: 68,
                      padding: '14px 18px',
                      border: 'none',
                      background: 'transparent',
                      textAlign: 'left',
                      cursor: isLocked ? 'not-allowed' : 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }}>
                      <div
                        style={{
                          width: 38,
                          height: 38,
                          borderRadius: 10,
                          background: badgeBg,
                          color: badgeColor,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                          fontWeight: 700,
                          fontSize: '0.88rem',
                        }}
                        aria-hidden="true"
                      >
                        {isLocked ? (
                          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="3" y="11" width="18" height="11" rx="2" />
                            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                          </svg>
                        ) : isCompleted ? (
                          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                        ) : (
                          idx + 1
                        )}
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontWeight: 600,
                            color: isLocked ? 'var(--student-ink-secondary)' : 'var(--student-ink)',
                            fontSize: '0.96rem',
                          }}
                        >
                          {module.name}
                        </div>
                        <div className="student-muted-on-surface" style={{ fontSize: '0.8125rem', marginTop: 2 }}>
                          {module.materials.length} material{module.materials.length !== 1 ? 's' : ''}
                          {!isLocked ? ` · ${module.completionCount} done` : ''}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                      <CourseStatusBadge
                        status={isLocked ? 'locked' : isCompleted ? 'completed' : 'available'}
                      />
                      {!isLocked ? (
                        <svg
                          width="18"
                          height="18"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="var(--student-ink-secondary)"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                          style={{
                            transform: isExpanded ? 'rotate(180deg)' : 'rotate(0deg)',
                            transition: 'transform 0.2s',
                          }}
                        >
                          <polyline points="6 9 12 15 18 9" />
                        </svg>
                      ) : null}
                    </div>
                  </button>

                  {isExpanded && !isLocked ? (
                    <div style={{ borderTop: '1px solid var(--student-border-quiet)' }}>
                      {module.materials.length === 0 ? (
                        <div
                          className="student-muted-on-surface"
                          style={{ padding: '18px 20px', fontSize: '0.875rem', textAlign: 'center' }}
                        >
                          No materials added to this module yet.
                        </div>
                      ) : (
                        module.materials.map((material, mIndex) => (
                          <div
                            key={material.id}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              flexWrap: 'wrap',
                              gap: 12,
                              padding: '14px 18px',
                              borderTop: mIndex > 0 ? '1px solid var(--student-border-quiet)' : 'none',
                              background: '#FAF8F1',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 180 }}>
                              <div
                                style={{
                                  width: 34,
                                  height: 34,
                                  borderRadius: 8,
                                  background: 'var(--student-sage)',
                                  color: 'var(--student-accent)',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  flexShrink: 0,
                                }}
                                aria-hidden="true"
                              >
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <polygon points="5 3 19 12 5 21 5 3" />
                                </svg>
                              </div>
                              <div style={{ minWidth: 0 }}>
                                <p
                                  style={{
                                    fontWeight: 600,
                                    color: 'var(--student-ink)',
                                    margin: '0 0 4px',
                                    fontSize: '0.9rem',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {material.materialKind === 'book-delivery'
                                    ? material.bookDeliveryPlacement?.displayTitle || 'Book activity'
                                    : testMeta[material.materialId]?.title || 'Untitled'}
                                </p>
                                {material.materialKind === 'book-delivery' ? (
                                  <span className="student-pill student-pill--lavender">Book</span>
                                ) : testMeta[material.materialId]?.testType === 'THCS-THPT' ? (
                                  <span className="student-pill student-pill--honey">THCS-THPT</span>
                                ) : (
                                  <span className="student-pill student-pill--neutral">
                                    {testMeta[material.materialId]?.type === 'Custom' ? 'Quiz' : 'Test'}
                                  </span>
                                )}
                              </div>
                            </div>

                            {material.materialKind === 'book-delivery' ? (
                              courseBookClient ? (
                                <CourseBookPrepareAction
                                  courseMaterialId={material.id}
                                  legacyEnrollmentId={directEnrollmentId}
                                  prepare={(request) => courseBookClient.prepare(request)}
                                  onPrepared={(preparedProjection) => {
                                    const candidate = preparedProjection as {
                                      projectionKind?: unknown;
                                      bindingId?: unknown;
                                      context?: { kind?: unknown; contextId?: unknown };
                                    };
                                    if (
                                      candidate.projectionKind !== 'book-runtime-delivery'
                                      || typeof candidate.bindingId !== 'string'
                                      || candidate.context?.kind !== 'course'
                                      || candidate.context.contextId !== material.id
                                    ) {
                                      throw new Error('course_book_canonical_projection_required');
                                    }
                                    const target = buildBookPlacementPracticeTarget(material.materialId, {
                                      kind: 'course',
                                      surface: 'course',
                                      courseMaterialId: material.id,
                                      bindingId: candidate.bindingId,
                                    });
                                    navigateTo(
                                      'STUDENT_PRACTICE',
                                      target.params,
                                      {
                                        query: target.query,
                                        state: { returnContext: buildCourseReturnContext() },
                                      },
                                    );
                                  }}
                                  trackAction={trackAction}
                                  style={{
                                    ...startActionStyle,
                                    background: 'var(--student-accent)',
                                    color: 'var(--student-accent-ink)',
                                    border: 'none',
                                    borderRadius: 8,
                                    padding: '0 16px',
                                    fontWeight: 600,
                                    fontSize: '0.84rem',
                                    cursor: 'pointer',
                                  }}
                                />
                              ) : (
                                <button
                                  type="button"
                                  className="student-btn"
                                  style={startActionStyle}
                                  disabled
                                >
                                  Unavailable
                                </button>
                              )
                            ) : (
                              <button
                                type="button"
                                className="student-btn student-btn--primary"
                                style={startActionStyle}
                                onClick={() => {
                                  void handleStartMaterial(material, module.id);
                                }}
                              >
                                Start →
                              </button>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  ) : null}
                </section>
              );
            })}
          </div>
        )}

        {pendingMaterial ? (
          <SoloResumeModal
            opened={resumeModalOpen}
            onClose={() => {
              setResumeModalOpen(false);
              setPendingMaterial(null);
              setPendingProgress(null);
            }}
            onResume={() => {
              setResumeModalOpen(false);
              navigateTo(
                'STUDENT_PRACTICE',
                { materialId: pendingMaterial.materialId },
                {
                  state: {
                    courseId,
                    moduleId: pendingMaterial.moduleId,
                    courseName: course?.originalName || course?.name || '',
                    returnContext: buildCourseReturnContext(),
                    context: {
                      type: 'course_material',
                      source: { type: 'course', id: courseId, name: course?.originalName || course?.name || '' },
                    },
                    resumeFrom: pendingProgress,
                  },
                },
              );
            }}
            onStartNew={() => {
              void clearSoloProgress(pendingMaterial.materialId, user?.uid || '', {
                mode: 'course_material',
                courseId: courseId || undefined,
                moduleId: pendingMaterial.moduleId,
              });
              setResumeModalOpen(false);
              setPendingProgress(null);
              navigateTo(
                'STUDENT_PRACTICE',
                { materialId: pendingMaterial.materialId },
                {
                  state: {
                    courseId,
                    moduleId: pendingMaterial.moduleId,
                    courseName: course?.originalName || course?.name || '',
                    returnContext: buildCourseReturnContext(),
                    context: {
                      type: 'course_material',
                      source: { type: 'course', id: courseId, name: course?.originalName || course?.name || '' },
                    },
                  },
                },
              );
            }}
            savedProgress={
              pendingProgress || {
                materialId: pendingMaterial.materialId,
                studentId: user?.uid || '',
                answers: {},
                currentQuestion: 1,
                timeElapsed: 0,
                startedAt: Date.now(),
                lastSavedAt: Date.now(),
              }
            }
            totalQuestions={0}
          />
        ) : null}
      </div>
    </StudentLayout>
  );
};

export default StudentCourseDetailPage;
