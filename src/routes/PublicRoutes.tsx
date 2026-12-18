import { useRoutes, type RouteObject } from 'react-router-dom';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { withTrackedRoute } from './routeHelpers';
import { ROUTES } from '../constants/routes';

const LoginPage = lazyWithRetry(() => import('../pages/LoginPage.jsx'));
const GuestJoinPage = lazyWithRetry(() => import('../pages/GuestJoinPage.jsx'));
const GuestResultsPage = lazyWithRetry(() => import('../pages/GuestResultsPage'));
const AccessDeniedPage = lazyWithRetry(() => import('../pages/AccessDeniedPage'));
const BlockedUserPage = lazyWithRetry(() => import('../pages/BlockedUserPage'));
const TeacherInvitePage = lazyWithRetry(() => import('../pages/TeacherInvitePage.jsx'));
const AuthenticatedRoutes = lazyWithRetry(() => import('./AuthenticatedRoutes'));

export const preloadAuthenticatedRoutes = () => AuthenticatedRoutes.preload?.();
const BookEditorSmokePage = lazyWithRetry(() => import('../pages/BookEditorSmokePage'));
const BookAssemblyWorkspaceSmokePage = lazyWithRetry(() => import('../pages/BookAssemblyWorkspaceSmokePage'));
const BookAssemblySourceStrategySuccessorSmokePage = lazyWithRetry(() => import('../pages/BookAssemblySourceStrategySuccessorSmokePage'));
const BookAssemblyMappingRevisionSmokePage = lazyWithRetry(() => import('../pages/BookAssemblyMappingRevisionSmokePage'));
const BookAssemblyActivityRevisionSmokePage = lazyWithRetry(() => import('../pages/BookAssemblyActivityRevisionSmokePage'));
const BookPdfViewerSmokePage = lazyWithRetry(() => import('../pages/BookPdfViewerSmokePage'));
const BookRuntimeShellSmokePage = lazyWithRetry(() => import('../pages/BookRuntimeShellSmokePage'));
const ReadingV2StudioSmokePage = lazyWithRetry(() => import('../pages/ReadingV2StudioSmokePage'));
const ReadingV2VerticalLoopSmokePage = lazyWithRetry(() => import('../pages/ReadingV2VerticalLoopSmokePage'));
const BookHomeworkPreviewSmokePage = lazyWithRetry(() => import('../pages/BookHomeworkPreviewSmokePage'));
const BookHomeworkCompletionSmokePage = lazyWithRetry(() => import('../pages/BookHomeworkCompletionSmokePage'));
const BookActivityEvaluationSmokePage = lazyWithRetry(() => import('../pages/BookActivityEvaluationSmokePage'));

export function createPublicRoutes(
  includeSmokeRoutes: boolean = Boolean(import.meta.env.DEV || import.meta.env.MODE === 'test'),
): RouteObject[] {
  const routes: RouteObject[] = [
    {
      path: ROUTES.LOGIN,
      element: <LoginPage />,
    },
    {
      path: ROUTES.LOGIN_PAGE,
      element: <LoginPage />,
    },
    {
      path: ROUTES.ACCESS_DENIED,
      element: <AccessDeniedPage />,
    },
    {
      path: ROUTES.BLOCKED,
      element: <BlockedUserPage />,
    },
    {
      path: ROUTES.GUEST_JOIN,
      element: <GuestJoinPage />,
    },
    {
      path: ROUTES.GUEST_RESULTS,
      element: withTrackedRoute(<GuestResultsPage />, 'results'),
    },
    {
      path: ROUTES.TEACHER_INVITE,
      element: <TeacherInvitePage />,
    },
    {
      path: '*',
      element: <AuthenticatedRoutes />,
    },
  ];

  if (includeSmokeRoutes) {
    routes.splice(routes.length - 1, 0, {
      path: '/__smoke/book-editor',
      element: withTrackedRoute(<BookEditorSmokePage />, 'testCreation'),
    }, {
      path: '/__smoke/book-assembly',
      element: withTrackedRoute(<BookAssemblyWorkspaceSmokePage />, 'readingV2Studio'),
    }, {
      path: '/__smoke/book-assembly-successor',
      element: withTrackedRoute(<BookAssemblySourceStrategySuccessorSmokePage />, 'readingV2Studio'),
    }, {
      path: '/__smoke/book-assembly-mapping-revision',
      element: withTrackedRoute(<BookAssemblyMappingRevisionSmokePage />, 'readingV2Studio'),
    }, {
      path: '/__smoke/book-assembly-activity-revision',
      element: withTrackedRoute(<BookAssemblyActivityRevisionSmokePage />, 'readingV2Studio'),
    }, {
      path: '/__smoke/book-viewer',
      element: withTrackedRoute(<BookPdfViewerSmokePage />, 'testCreation'),
    }, {
      path: ROUTES.BOOK_RUNTIME_SMOKE,
      element: withTrackedRoute(<BookRuntimeShellSmokePage />, 'testTaking'),
    }, {
      path: '/__smoke/reading-v2-studio',
      element: withTrackedRoute(<ReadingV2StudioSmokePage />, 'readingV2Studio'),
    }, {
      path: '/__smoke/reading-v2-vertical-loop',
      element: withTrackedRoute(<ReadingV2VerticalLoopSmokePage />, 'testTaking'),
    }, {
      path: '/__smoke/book-homework-preview',
      element: withTrackedRoute(<BookHomeworkPreviewSmokePage />, 'homework'),
    }, {
      path: ROUTES.BOOK_HOMEWORK_COMPLETION_SMOKE,
      element: withTrackedRoute(<BookHomeworkCompletionSmokePage />, 'homework'),
    }, {
      path: ROUTES.BOOK_ACTIVITY_EVALUATION_SMOKE,
      element: withTrackedRoute(<BookActivityEvaluationSmokePage />, 'homework'),
    });
  }

  return routes;
}

export default function PublicRoutes() {
  return useRoutes(createPublicRoutes());
}
