# Central App Routing Architecture

Canonical map of application-level routing, role-split lazy loading, route security, and navigation helpers across Public, Student, Teacher, and Admin surfaces.

**Primary code owners:**
- [`src/App.jsx`](../../src/App.jsx)
- [`src/routes/PublicRoutes.tsx`](../../src/routes/PublicRoutes.tsx)
- [`src/routes/AuthenticatedRoutes.tsx`](../../src/routes/AuthenticatedRoutes.tsx)
- [`src/routes/AuthenticatedChrome.tsx`](../../src/routes/AuthenticatedChrome.tsx)
- [`src/routes/StudentRoleRoutes.tsx`](../../src/routes/StudentRoleRoutes.tsx) & [`src/routes/studentRoutes.tsx`](../../src/routes/studentRoutes.tsx)
- [`src/routes/TeacherRoleRoutes.tsx`](../../src/routes/TeacherRoleRoutes.tsx) & [`src/routes/teacherRoutes.tsx`](../../src/routes/teacherRoutes.tsx)
- [`src/routes/AdminRoleRoutes.tsx`](../../src/routes/AdminRoleRoutes.tsx) & [`src/routes/adminRoutes.tsx`](../../src/routes/adminRoutes.tsx)
- [`src/constants/routes.ts`](../../src/constants/routes.ts) (`ROUTES`, `buildRoute()`)
- [`src/config/routeSecurity.ts`](../../src/config/routeSecurity.ts) (`ROUTE_SECURITY_CONFIG`)
- [`src/components/PrivateRoute.jsx`](../../src/components/PrivateRoute.jsx)
- [`src/hooks/useNavigation.ts`](../../src/hooks/useNavigation.ts) & [`src/context/NavigationContext.jsx`](../../src/context/NavigationContext.jsx)

---

## 1. Layered Route Tree

```text
BrowserRouter (src/App.jsx)
 └─ RoutedAppContent  [resets document.title via formatDocumentTitle() on location.key]
     ├─ PublicRoutes (src/routes/PublicRoutes.tsx)
     │   ├─ / , /login                  -> LoginPage
     │   ├─ /access-denied, /blocked    -> AccessDeniedPage, BlockedUserPage
     │   ├─ /guest-join, /guest-results -> GuestJoinPage, GuestResultsPage
     │   ├─ /teacher-invite             -> TeacherInvitePage
     │   ├─ /__smoke/* (DEV/test only)  -> Book / Reading V2 smoke pages
     │   └─ * (lazy)                    -> AuthenticatedRoutes
     │       └─ AuthenticatedChrome (src/routes/AuthenticatedRoutes.tsx)
     │           ├─ /profile            -> RoleAwareProfileRoute (wraps student in StudentShellDataProvider)
     │           ├─ /result/:resultId   -> ResultDetailPage (redirects students -> /student/academic-record?result=...)
     │           └─ * (PrivateRoute -> RoleScopedRoutes)
     │               ├─ role === 'student'     -> lazy StudentRoleRoutes (src/routes/studentRoutes.tsx)
     │               │   ├─ /student/*         -> StudentShellRoute (StudentShellDataProvider + StudentResumeBootstrap)
     │               │   └─ standalone runtime -> /student-wait/*, /student-test/*, /student/practice/*, /submission-complete
     │               ├─ role === 'teacher'     -> lazy TeacherRoleRoutes (src/routes/teacherRoutes.tsx)
     │               └─ role === 'super_admin' -> lazy AdminRoleRoutes (src/routes/adminRoutes.tsx)
     ├─ ConfirmDialog
     └─ ToastContainer (shared bottom-right announcement system)
```

---

## 2. Role-Split Bundle Isolation

- `PublicRoutes` loads only login/guest entry bundles at startup and defers `AuthenticatedRoutes` behind `lazyWithRetry`.
- `AuthenticatedRoutes` (`RoleScopedRoutes`) dynamically imports **only** the route tree matching `profile.role` (`StudentRoleRoutes`, `TeacherRoleRoutes`, or `AdminRoleRoutes`) so students never download Teacher Lobby/authoring or Admin bundles. See [`documentation/architecture/student-startup-bundle-segmentation.md`](./student-startup-bundle-segmentation.md).
- Every page module inside role route tables is wrapped with `lazyWithRetry(...)` to survive chunk-hash rotation across deployments.

---

## 3. Shared Cross-Role Routes

| Route | Handler | Role Behavior |
|---|---|---|
| `/profile` | `RoleAwareProfileRoute` (`AuthenticatedRoutes.tsx:23-33`) | Students render `ProfilePage` inside `StudentShellDataProvider` + `StudentLayout`; teachers/admins render teacher/admin profile chrome. |
| `/result/:resultId` | `ResultDetailPage` (`AuthenticatedRoutes.tsx:88-90`) | Students redirect to `/student/academic-record?result={resultId}` (opening `ResultSlidePanel`); teachers/admins render `LegacyResultDetailView` with canonical ownership checks. |

---

## 4. Central Navigation & Security Contract

All route changes MUST keep **four registries synchronized** (see [`documentation/rules/navigation.md`](../rules/navigation.md) and [`documentation/rules/observability.md`](../rules/observability.md)):

1. **Route definition:** Mounted in `PublicRoutes.tsx`, `AuthenticatedRoutes.tsx`, `studentRoutes.tsx`, `teacherRoutes.tsx`, or `adminRoutes.tsx` with `PrivateRoute` + `withTrackedRoute(element, featureName)`.
2. **Route constants:** Registered in `ROUTES` (`src/constants/routes.ts`) so callers use `useNavigation().navigateTo(...)` / `buildRoute(...)` rather than hardcoded paths or direct `useNavigate()` (Rules 1 & 21).
3. **Route security:** Declared in `ROUTE_SECURITY_CONFIG` (`src/config/routeSecurity.ts`) with exact allowed roles.
4. **Feature observability:** Registered in `src/config/featureRegistry.ts` (`FEATURE_IDS`) so page views and actions map cleanly to analytics/error reporting.

---

## 5. Domain Routing References

- **Student Workspace Routes & Shell Overlays:** [`documentation/student-view/shell-navigation-and-overlays.md`](../student-view/shell-navigation-and-overlays.md)
- **Teacher Workspace Shell, Navigation & Search:** [`documentation/teacher-view/shell-navigation-search-and-notifications.md`](../teacher-view/shell-navigation-search-and-notifications.md)
- **Browser Document Title Ownership:** [`documentation/architecture/browser-document-title-architecture.md`](./browser-document-title-architecture.md)
- **Navigation Safety Rules:** [`documentation/rules/navigation.md`](../rules/navigation.md)
- **Teacher/Admin Navigation UX Guide:** [`documentation/system/navigation-ux-guide.md`](../system/navigation-ux-guide.md)
