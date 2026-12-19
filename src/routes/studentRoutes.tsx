import React from 'react';
import { Navigate, useLocation, type RouteObject } from 'react-router-dom';
import { lazyWithRetry } from '../utils/lazyWithRetry.ts';
import PrivateRoute from '../components/PrivateRoute.jsx';
import { ErrorBoundary } from '../components/ErrorBoundary.tsx';
import type { FeatureId } from '../config/featureRegistry.ts';
import { LEGACY_REDIRECTS } from '../constants/routeManifest.ts';
import { ROUTES } from '../constants/routes.ts';
import LegacyRedirectRoute from './LegacyRedirectRoute.tsx';
import { withTrackedRoute } from './routeHelpers.tsx';
import StudentShellRoute from './StudentShellRoute.tsx';
import RetiredMaterialNoticePage from '../pages/RetiredMaterialNoticePage';

const StudentDashboardPage = lazyWithRetry(() => import('../pages/StudentDashboardPage.jsx'));
const StudentCoursesPage = lazyWithRetry(() => import('../pages/StudentCoursesPage.tsx'));
const StudentCourseDetailPage = lazyWithRetry(() => import('../pages/StudentCourseDetailPage.tsx'));
const StudentClassDetailPage = lazyWithRetry(() => import('../pages/StudentClassDetailPage.jsx'));
const StudentLibraryPage = lazyWithRetry(() => import('../pages/StudentLibraryPage.tsx'));
const StudentAllBooksPage = lazyWithRetry(() => import('../pages/StudentAllBooksPage.tsx'));
const StudentHomeworkListPage = lazyWithRetry(() => import('../pages/StudentHomeworkListPage.tsx'));
const AcademicRecordPage = lazyWithRetry(() => import('../pages/AcademicRecordPage.tsx'));
const AcademicRecordHistoryPage = lazyWithRetry(() => import('../pages/AcademicRecordHistoryPage.tsx'));
const StudentAgendaPage = lazyWithRetry(() => import('../pages/StudentAgendaPage.tsx'));
const StudentSettingsPage = lazyWithRetry(() => import('../pages/StudentSettingsPage.tsx'));
const StudentTestResultsPage = lazyWithRetry(() => import('../pages/StudentTestResultsPage.tsx'));
const StudentPracticePage = lazyWithRetry(() => import('../pages/StudentPracticePage.tsx'));
const StudentCourseCatalogPage = lazyWithRetry(() => import('../pages/CourseCatalogPage.tsx'));
const StudentHomeworkDetailPage = lazyWithRetry(() => import('../pages/StudentHomeworkDetailPage.tsx'));
const SubmissionCompletePage = lazyWithRetry(() => import('../pages/SubmissionCompletePage.tsx'));

function normalizeStudentPathname(raw?: string | null): string {
  if (!raw) return '';
  const withoutHash = raw.split('#')[0] ?? '';
  const withoutQuery = withoutHash.split('?')[0] ?? '';
  if (withoutQuery.length > 1) {
    return withoutQuery.replace(/\/+$/, '');
  }
  return withoutQuery;
}

export async function preloadStudentRoute(pathname?: string): Promise<void> {
  const normalized = normalizeStudentPathname(pathname);
  let target: { preload?: () => Promise<unknown> } = StudentDashboardPage;

  if (!normalized || normalized === '/student' || normalized === '/student/dashboard') {
    target = StudentDashboardPage;
  } else if (normalized === '/student/courses/catalog') {
    target = StudentCourseCatalogPage;
  } else if (normalized === '/student/courses') {
    target = StudentCoursesPage;
  } else if (/^\/student\/courses\/[^/]+$/.test(normalized)) {
    target = StudentCourseDetailPage;
  } else if (/^\/student\/classes\/[^/]+$/.test(normalized)) {
    target = StudentClassDetailPage;
  } else if (normalized === '/student/agenda') {
    target = StudentAgendaPage;
  } else if (normalized === '/student/library/books') {
    target = StudentAllBooksPage;
  } else if (normalized === '/student/library') {
    target = StudentLibraryPage;
  } else if (normalized === '/student/homework') {
    target = StudentHomeworkListPage;
  } else if (/^\/student\/homework\/[^/]+$/.test(normalized)) {
    target = pathname?.includes('detail=full') ? StudentHomeworkDetailPage : StudentHomeworkListPage;
  } else if (normalized === '/student/academic-record/history') {
    target = AcademicRecordHistoryPage;
  } else if (normalized === '/student/academic-record') {
    target = AcademicRecordPage;
  } else if (normalized === '/student/settings') {
    target = StudentSettingsPage;
  } else if (
    /^\/student\/practice\/[^/]+$/.test(normalized)
    || /^\/student\/solo-test\/[^/]+$/.test(normalized)
  ) {
    target = StudentPracticePage;
  } else if (
    /^\/student\/results\/[^/]+$/.test(normalized)
    || /^\/student-test-results\/[^/]+$/.test(normalized)
  ) {
    target = StudentTestResultsPage;
  }

  await Promise.resolve(target.preload?.()).catch(() => {});
}

function StudentHomeworkRouteGate() {
  const location = useLocation();
  const params = new URLSearchParams(location.search || '');
  const state = location.state as { fullDetail?: boolean } | null;
  if (params.get('detail') === 'full' || state?.fullDetail === true) {
    return <StudentHomeworkDetailPage />;
  }
  return <StudentHomeworkListPage />;
}

function RouteErrorBoundary({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  return <ErrorBoundary resetKey={location.key}>{children}</ErrorBoundary>;
}

function asStudentPage(children: React.ReactNode, featureName?: FeatureId) {
  return (
    <PrivateRoute allowedRoles={['student']}>
      <RouteErrorBoundary>
        {withTrackedRoute(children, featureName)}
      </RouteErrorBoundary>
    </PrivateRoute>
  );
}

function asStudentProfilePage(children: React.ReactNode, featureName?: FeatureId) {
  return asStudentPage(children, featureName);
}

export const studentRoutes: RouteObject[] = [
  {
    path: '/student',
    element: <StudentShellRoute />,
    children: [
      {
        index: true,
        element: asStudentProfilePage(<LegacyRedirectRoute entry={LEGACY_REDIRECTS.STUDENT_ROOT} />),
      },
      {
        path: 'dashboard',
        element: asStudentProfilePage(<StudentDashboardPage />),
      },
      {
        path: 'courses',
        element: asStudentPage(<StudentCoursesPage />, 'courses'),
      },
      {
        path: 'courses/:courseId',
        element: asStudentPage(<StudentCourseDetailPage />, 'courses'),
      },
      {
        path: 'courses/catalog',
        element: asStudentPage(<StudentCourseCatalogPage />, 'courses'),
      },
      {
        path: 'classes/:classId',
        element: asStudentPage(<StudentClassDetailPage />, 'classes'),
      },
      {
        path: 'agenda',
        element: asStudentPage(<StudentAgendaPage />, 'studentAgenda'),
      },
      {
        path: 'library',
        element: asStudentPage(<StudentLibraryPage />, 'materials'),
      },
      {
        path: 'library/books',
        element: asStudentPage(<StudentAllBooksPage />, 'materials'),
      },
      {
        path: 'homework',
        element: asStudentPage(<StudentHomeworkListPage />, 'homework'),
      },
      {
        path: 'homework/:homeworkId',
        element: asStudentPage(<StudentHomeworkRouteGate />, 'homework'),
      },
      {
        path: 'homework/:homeworkId/test',
        element: asStudentPage(<StudentPracticePage />, 'testTaking'),
      },
      {
        path: 'academic-record',
        element: asStudentPage(<AcademicRecordPage />, 'academicRecords'),
      },
      {
        path: 'academic-record/history',
        element: asStudentPage(<AcademicRecordHistoryPage />, 'academicRecords'),
      },
      {
        path: 'settings',
        element: asStudentPage(<StudentSettingsPage />, 'studentSettings'),
      },
      {
        path: 'results/:sessionCode',
        element: asStudentPage(<StudentTestResultsPage />, 'results'),
      },
      {
        path: '*',
        element: asStudentPage(<Navigate to={ROUTES.STUDENT_DASHBOARD} replace />),
      },
    ],
  },
  {
    path: '/student-wait/:gameSessionId',
    element: asStudentPage(
      <RetiredMaterialNoticePage audience="student" retiredFeature="live-session" />,
      'liveSessions',
    ),
  },
  {
    path: '/student-quiz/:gameSessionId',
    element: asStudentPage(<RetiredMaterialNoticePage audience="student" retiredFeature="quiz" />),
  },
  {
    path: '/student-test/:sessionCode',
    element: asStudentPage(
      <RetiredMaterialNoticePage audience="student" retiredFeature="live-session" />,
      'testTaking',
    ),
  },
  {
    path: LEGACY_REDIRECTS.STUDENT_LEGACY_TEST_RESULTS.from,
    element: asStudentPage(
      <LegacyRedirectRoute entry={LEGACY_REDIRECTS.STUDENT_LEGACY_TEST_RESULTS} />,
      'results',
    ),
  },
  {
    path: '/student-feedback/:gameSessionId',
    element: asStudentPage(<RetiredMaterialNoticePage audience="student" retiredFeature="quiz" />),
  },
  {
    path: '/student-results/:gameSessionId',
    element: asStudentPage(<RetiredMaterialNoticePage audience="student" retiredFeature="quiz" />),
  },
  {
    path: ROUTES.MATERIAL_UNAVAILABLE,
    element: asStudentPage(
      <RetiredMaterialNoticePage audience="student" retiredFeature="material" />,
      'materials',
    ),
  },
  {
    path: ROUTES.STUDENT_PRACTICE,
    element: asStudentPage(<StudentPracticePage />, 'testTaking'),
  },
  {
    path: LEGACY_REDIRECTS.STUDENT_SOLO_TEST.from,
    element: asStudentPage(
      <LegacyRedirectRoute entry={LEGACY_REDIRECTS.STUDENT_SOLO_TEST} />,
      'testTaking',
    ),
  },
  {
    path: '/submission-complete',
    element: asStudentPage(<SubmissionCompletePage />, 'results'),
  },
  {
    path: '*',
    element: asStudentPage(<Navigate to={ROUTES.STUDENT_DASHBOARD} replace />),
  },
];
