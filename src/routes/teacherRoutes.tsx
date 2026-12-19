import React from 'react';
import { Navigate, useLocation, type RouteObject } from 'react-router-dom';
import { lazyWithRetry } from '../utils/lazyWithRetry.ts';
import PrivateRoute from '../components/PrivateRoute.jsx';
import { ErrorBoundary } from '../components/ErrorBoundary.tsx';
import { buildRoute, ROUTES } from '../constants/routes.ts';
import { LEGACY_REDIRECTS } from '../constants/routeManifest.ts';
import { FEATURE_IDS, type FeatureId } from '../config/featureRegistry.ts';
import {
  isMaterialBookEditorEnabled,
  isReadingV2TeacherRouteExposureAllowed,
} from '../config/readingV2FeatureFlags.ts';
import LegacyRedirectRoute from './LegacyRedirectRoute.tsx';
import { withTrackedRoute } from './routeHelpers.tsx';
import TeacherMaterialBookRedirect, { preloadTeacherMaterialBookRoute } from './TeacherMaterialBookRedirect';
import RetiredMaterialNoticePage from '../pages/RetiredMaterialNoticePage';

const TeacherLobbyPage = lazyWithRetry(() => import('../pages/TeacherLobbyPage.jsx'));
const TeacherHomePage = lazyWithRetry(() => import('../pages/TeacherHomePage'));
const TeacherSearchPage = lazyWithRetry(() => import('../pages/TeacherSearchPage'));
const TeacherSchedulePage = lazyWithRetry(() => import('../pages/TeacherSchedulePage'));
const TeacherResultsDashboard = lazyWithRetry(() => import('../pages/TeacherResultsDashboard.jsx'));
const TestBuilderRouter = lazyWithRetry(() => import('../pages/TestBuilderRouter'));
const TeacherTestResultsPage = lazyWithRetry(() => import('../pages/TeacherTestResultsPage.tsx'));
const TeacherClassesPage = lazyWithRetry(() => import('../pages/TeacherClassesPage.tsx'));
const TeacherCoursesPage = lazyWithRetry(() => import('../pages/TeacherCoursesPage.tsx'));
const TeacherCourseProfilePage = lazyWithRetry(() => import('../pages/TeacherCourseProfilePage.tsx'));
const MaterialProfilePage = lazyWithRetry(() => import('../pages/MaterialProfilePage.tsx'));
const TeacherClassDetailPage = lazyWithRetry(() => import('../pages/TeacherClassDetailPage.tsx'));
const TeacherStudentHistoryPage = lazyWithRetry(() => import('../pages/TeacherStudentHistoryPage.tsx'));
const StudentHomeworkProfile = lazyWithRetry(() => import('../pages/StudentHomeworkProfile.tsx'));
const TeacherHomeworkDetailPage = lazyWithRetry(() => import('../pages/TeacherHomeworkDetailPage.tsx'));
const TeacherHomeworkListPage = lazyWithRetry(() => import('../pages/TeacherHomeworkListPage.tsx'));
const ReadingV2StudioPage = lazyWithRetry(() => import('../pages/ReadingV2StudioPage.tsx'));
const ListeningV2StudioPage = lazyWithRetry(() => import('../pages/ListeningV2StudioPage.tsx'));
const THCSTestEditorPage = lazyWithRetry(() => import('../pages/THCSTestEditorPage.tsx'));
const TeacherGradingPage = lazyWithRetry(() => import('../pages/TeacherGradingPage.tsx'));
const WritingTestBuilder = lazyWithRetry(() => import('../pages/WritingTestBuilder.tsx'));
const WritingGradingPage = lazyWithRetry(() => import('../pages/WritingGradingPage.tsx'));
const TeacherStudentsPage = lazyWithRetry(() => import('../pages/TeacherStudentsPage.tsx'));
export const TEACHER_MATERIALS_BOOK_EDITOR_DISABLED_NOTICE = 'book-editor-disabled';

function normalizeTeacherPathname(raw?: string | null): string {
  if (!raw) return '';
  const withoutHash = raw.split('#')[0] ?? '';
  const withoutQuery = withoutHash.split('?')[0] ?? '';
  if (withoutQuery.length > 1) {
    return withoutQuery.replace(/\/+$/, '');
  }
  return withoutQuery;
}

export async function preloadTeacherRoute(pathname?: string): Promise<void> {
  const normalized = normalizeTeacherPathname(pathname);
  let target: { preload?: () => Promise<unknown> } | null = null;

  if (!normalized || normalized === ROUTES.TEACHER_HOME) {
    target = TeacherHomePage;
  } else if (
    normalized === ROUTES.TEACHER_MATERIALS
    || normalized === LEGACY_REDIRECTS.LOBBY.from
    || normalized === LEGACY_REDIRECTS.TEACHER_TEST_CREATE.from
  ) {
    target = TeacherLobbyPage;
  } else if (normalized === '/teacher/classes') {
    target = TeacherClassesPage;
  } else if (/^\/teacher\/classes\/[^/]+$/.test(normalized)) {
    target = TeacherClassDetailPage;
  } else if (normalized === '/teacher/courses') {
    target = TeacherCoursesPage;
  } else if (/^\/teacher\/courses\/[^/]+$/.test(normalized)) {
    target = TeacherCourseProfilePage;
  } else if (normalized === '/teacher/homework') {
    target = TeacherHomeworkListPage;
  } else if (/^\/teacher\/homework\/student\/[^/]+$/.test(normalized)) {
    target = StudentHomeworkProfile;
  } else if (/^\/teacher\/homework\/[^/]+$/.test(normalized)) {
    target = TeacherHomeworkDetailPage;
  } else if (/^\/teacher\/materials\/books\/[^/]+$/.test(normalized) && isMaterialBookEditorEnabled()) {
    target = { preload: preloadTeacherMaterialBookRoute };
  } else if (normalized === '/teacher/students') {
    target = TeacherStudentsPage;
  } else if (normalized === '/create-test') {
    target = TestBuilderRouter;
  } else if (/^\/teacher-test-results\/[^/]+$/.test(normalized)) {
    target = TeacherTestResultsPage;
  } else if ((normalized === '/teacher/reading-v2/create'
    || normalized === '/teacher/reading-v2/import'
    || /^\/teacher\/reading-v2\/drafts\/[^/]+$/.test(normalized)
    || /^\/teacher\/reading-v2\/materials\/[^/]+\/revise$/.test(normalized)) && isReadingV2TeacherRouteExposureAllowed()) {
    target = ReadingV2StudioPage;
  } else if (normalized === '/teacher/listening-v2/create'
    || /^\/teacher\/listening-v2\/drafts\/[^/]+$/.test(normalized)
    || /^\/teacher\/listening-v2\/materials\/[^/]+\/revise$/.test(normalized)) {
    target = ListeningV2StudioPage;
  } else if (normalized === '/teacher/thcs-test/create' || /^\/teacher\/thcs-test\/edit\/[^/]+$/.test(normalized)) {
    target = THCSTestEditorPage;
  } else if (normalized === '/teacher/writing-test/create' || /^\/teacher\/writing-test\/edit\/[^/]+$/.test(normalized)) {
    target = WritingTestBuilder;
  } else if (normalized === ROUTES.TEACHER_SCHEDULE) {
    target = TeacherSchedulePage;
  } else if (normalized === ROUTES.TEACHER_SEARCH) {
    target = TeacherSearchPage;
  } else if (/^\/material\/[^/]+$/.test(normalized)) {
    target = MaterialProfilePage;
  } else if (/^\/teacher\/student\/[^/]+\/history$/.test(normalized)) {
    target = TeacherStudentHistoryPage;
  } else if (
    normalized === ROUTES.TEACHER_GRADING
    || normalized === LEGACY_REDIRECTS.TEACHER_GRADING_QUEUE.from
  ) {
    target = TeacherGradingPage;
  } else if (/^\/teacher\/grading\/writing\/[^/]+$/.test(normalized)) {
    target = WritingGradingPage;
  } else if (normalized === ROUTES.TEACHER_RESULTS_DASHBOARD) {
    target = TeacherResultsDashboard;
  }

  await Promise.resolve(target?.preload?.()).catch(() => {});
}

function RouteErrorBoundary({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  return <ErrorBoundary resetKey={location.key}>{children}</ErrorBoundary>;
}

function asTeacherPage(
  children: React.ReactNode,
  featureName?: FeatureId,
  allowedRoles: string[] = ['teacher']
) {
  return (
    <PrivateRoute allowedRoles={allowedRoles}>
      <RouteErrorBoundary>
        {withTrackedRoute(children, featureName)}
      </RouteErrorBoundary>
    </PrivateRoute>
  );
}

function asTeacherProfilePage(
  children: React.ReactNode,
  featureName?: FeatureId,
  allowedRoles: string[] = ['teacher']
) {
  return asTeacherPage(children, featureName, allowedRoles);
}

function asTeacherErrorBoundaryPage(
  children: React.ReactNode,
  featureName?: FeatureId,
  allowedRoles: string[] = ['teacher']
) {
  return asTeacherPage(children, featureName, allowedRoles);
}

const readingV2StudioRoutes = (): RouteObject[] => [
  {
    path: '/teacher/reading-v2/create',
    element: asTeacherErrorBoundaryPage(<ReadingV2StudioPage />, 'readingV2Studio', ['teacher', 'super_admin']),
  },
  {
    path: '/teacher/reading-v2/import',
    element: asTeacherErrorBoundaryPage(<ReadingV2StudioPage />, 'readingV2Studio', ['teacher', 'super_admin']),
  },
  {
    path: '/teacher/reading-v2/drafts/:draftId',
    element: asTeacherErrorBoundaryPage(<ReadingV2StudioPage />, 'readingV2Studio', ['teacher', 'super_admin']),
  },
  {
    path: '/teacher/reading-v2/materials/:materialId/revise',
    element: asTeacherErrorBoundaryPage(<ReadingV2StudioPage />, 'readingV2Studio', ['teacher', 'super_admin']),
  },
];

export interface TeacherRoutesOptions {
  readonly exposeReadingV2StudioRoutes?: boolean;
  readonly exposeMaterialBookEditorRoutes?: boolean;
}

export const createTeacherRoutes = (
  options: TeacherRoutesOptions = {},
): RouteObject[] => {
  const exposeReadingV2StudioRoutes =
    options.exposeReadingV2StudioRoutes ?? isReadingV2TeacherRouteExposureAllowed();
  const exposeMaterialBookEditorRoutes =
    options.exposeMaterialBookEditorRoutes ?? isMaterialBookEditorEnabled();

  return [
  {
    path: ROUTES.TEACHER_HOME,
    element: asTeacherPage(<TeacherHomePage />, FEATURE_IDS.teacherHome),
  },
  {
    path: ROUTES.TEACHER_SEARCH,
    element: asTeacherPage(<TeacherSearchPage />, FEATURE_IDS.teacherSearch),
  },
  {
    path: ROUTES.TEACHER_SCHEDULE,
    element: asTeacherPage(<TeacherSchedulePage />, FEATURE_IDS.teacherSchedule),
  },
  {
    path: '/teacher/students',
    element: asTeacherPage(<TeacherStudentsPage />, FEATURE_IDS.teacherStudents),
  },
  {
    path: '/teacher/homework/student/:studentId',
    element: asTeacherErrorBoundaryPage(<StudentHomeworkProfile />, 'homework'),
  },
  {
    path: '/teacher/homework/:homeworkId',
    element: asTeacherErrorBoundaryPage(<TeacherHomeworkDetailPage />, 'homework'),
  },
  {
    path: '/teacher/homework',
    element: asTeacherErrorBoundaryPage(<TeacherHomeworkListPage />, 'homework'),
  },
  {
    path: '/teacher/materials/books/:bookId',
    element: exposeMaterialBookEditorRoutes
      ? asTeacherErrorBoundaryPage(<TeacherMaterialBookRedirect />, 'readingV2Studio', ['teacher', 'super_admin'])
      : asTeacherErrorBoundaryPage(
        <Navigate
          to={buildRoute('TEACHER_MATERIALS')}
          replace
          state={{ teacherMaterialsNotice: TEACHER_MATERIALS_BOOK_EDITOR_DISABLED_NOTICE }}
        />,
        'readingV2Studio',
        ['teacher', 'super_admin'],
      ),
  },
  {
    path: ROUTES.TEACHER_MATERIALS,
    element: asTeacherProfilePage(<TeacherLobbyPage />),
  },
  {
    path: LEGACY_REDIRECTS.LOBBY.from,
    element: asTeacherPage(
      <LegacyRedirectRoute entry={LEGACY_REDIRECTS.LOBBY} />,
      FEATURE_IDS.testCreation,
      ['teacher', 'super_admin'],
    ),
  },
  {
    path: '/teacher-lobby/:sessionCode',
    element: asTeacherPage(
      <RetiredMaterialNoticePage audience="teacher" retiredFeature="live-session" />,
      'testCreation',
      ['teacher', 'super_admin'],
    ),
  },
  {
    path: '/sessions',
    element: asTeacherPage(
      <RetiredMaterialNoticePage audience="teacher" retiredFeature="live-session" />,
      'sessions',
      ['teacher', 'super_admin'],
    ),
  },
  {
    path: ROUTES.TEACHER_RESULTS_DASHBOARD,
    element: asTeacherPage(<TeacherResultsDashboard />, 'results', ['teacher', 'super_admin']),
  },
  {
    path: '/create-test',
    element: asTeacherPage(<TestBuilderRouter />, 'testCreation'),
  },
  {
    path: '/teacher-wait/:gameSessionId',
    element: asTeacherPage(
      <RetiredMaterialNoticePage audience="teacher" retiredFeature="quiz" />,
      undefined,
      ['teacher', 'super_admin'],
    ),
  },
  {
    path: '/teacher-quiz/:gameSessionId',
    element: asTeacherPage(
      <RetiredMaterialNoticePage audience="teacher" retiredFeature="quiz" />,
      undefined,
      ['teacher', 'super_admin'],
    ),
  },
  {
    path: '/teacher-test/:sessionCode',
    element: asTeacherPage(
      <RetiredMaterialNoticePage audience="teacher" retiredFeature="live-session" />,
      'liveSessions',
      ['teacher', 'super_admin'],
    ),
  },
  {
    path: '/teacher-test-results/:sessionCode',
    element: asTeacherPage(<TeacherTestResultsPage />, 'results', ['teacher', 'super_admin']),
  },
  {
    path: '/teacher-feedback/:gameSessionId',
    element: asTeacherPage(
      <RetiredMaterialNoticePage audience="teacher" retiredFeature="quiz" />,
      undefined,
      ['teacher', 'super_admin'],
    ),
  },
  {
    path: '/teacher-results/:gameSessionId',
    element: asTeacherPage(
      <RetiredMaterialNoticePage audience="teacher" retiredFeature="quiz" />,
      undefined,
      ['teacher', 'super_admin'],
    ),
  },
  {
    path: ROUTES.MATERIAL_UNAVAILABLE,
    element: asTeacherPage(
      <RetiredMaterialNoticePage audience="teacher" retiredFeature="material" />,
      'materials',
      ['teacher', 'super_admin'],
    ),
  },
  {
    path: '/teacher/classes',
    element: asTeacherPage(<TeacherClassesPage />, 'classes'),
  },
  {
    path: '/teacher/courses',
    element: asTeacherPage(<TeacherCoursesPage />, 'courses'),
  },
  {
    path: '/teacher/courses/:courseId',
    element: asTeacherPage(<TeacherCourseProfilePage />, 'courses'),
  },
  {
    path: '/material/:materialId',
    element: asTeacherPage(<MaterialProfilePage />, 'materials'),
  },
  {
    path: '/teacher/classes/:classId',
    element: asTeacherPage(<TeacherClassDetailPage />, 'classes'),
  },
  {
    path: '/teacher/student/:studentId/history',
    element: asTeacherPage(<TeacherStudentHistoryPage />, 'results'),
  },
  {
    path: LEGACY_REDIRECTS.TEACHER_TEST_CREATE.from,
    element: asTeacherPage(
      <LegacyRedirectRoute entry={LEGACY_REDIRECTS.TEACHER_TEST_CREATE} />,
      'testCreation',
      ['teacher', 'super_admin'],
    ),
  },
  // Reading V2 route URLs remain registered for feature ownership, but the
  // route table mounts them only after the rollout mode allows teacher entry.
  ...(exposeReadingV2StudioRoutes ? readingV2StudioRoutes() : []),
  {
    path: ROUTES.TEACHER_LISTENING_V2_CREATE,
    element: asTeacherErrorBoundaryPage(
      <ListeningV2StudioPage />,
      FEATURE_IDS.listeningV2Studio,
      ['teacher', 'super_admin'],
    ),
  },
  {
    path: ROUTES.TEACHER_LISTENING_V2_DRAFT,
    element: asTeacherErrorBoundaryPage(
      <ListeningV2StudioPage />,
      FEATURE_IDS.listeningV2Studio,
      ['teacher', 'super_admin'],
    ),
  },
  {
    path: ROUTES.TEACHER_LISTENING_V2_REVISE,
    element: asTeacherErrorBoundaryPage(
      <ListeningV2StudioPage />,
      FEATURE_IDS.listeningV2Studio,
      ['teacher', 'super_admin'],
    ),
  },
  {
    path: '/teacher/thcs-test/create',
    element: asTeacherErrorBoundaryPage(<THCSTestEditorPage />, 'testCreation'),
  },
  {
    path: '/teacher/thcs-test/edit/:draftId',
    element: asTeacherErrorBoundaryPage(<THCSTestEditorPage />, 'testCreation'),
  },
  {
    path: '/teacher/grading',
    element: asTeacherErrorBoundaryPage(<TeacherGradingPage />, 'grading', ['teacher', 'super_admin']),
  },
  {
    path: '/teacher/writing-test/create',
    element: asTeacherErrorBoundaryPage(<WritingTestBuilder />, 'testCreation', ['teacher', 'super_admin']),
  },
  {
    path: '/teacher/writing-test/edit/:draftId',
    element: asTeacherErrorBoundaryPage(<WritingTestBuilder />, 'testCreation', ['teacher', 'super_admin']),
  },
  {
    path: LEGACY_REDIRECTS.TEACHER_GRADING_QUEUE.from,
    element: asTeacherErrorBoundaryPage(
      <LegacyRedirectRoute entry={LEGACY_REDIRECTS.TEACHER_GRADING_QUEUE} />,
      'grading',
      ['teacher', 'super_admin'],
    ),
  },
  {
    path: '/teacher/grading/writing/:submissionId',
    element: asTeacherErrorBoundaryPage(<WritingGradingPage />, 'grading', ['teacher', 'super_admin']),
  },
  {
    path: '*',
    element: asTeacherPage(<Navigate to={ROUTES.TEACHER_HOME} replace />),
  },
  ];
};

export const teacherRoutes: RouteObject[] = createTeacherRoutes();
