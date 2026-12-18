/**
 * Route Security Configuration
 * 
 * Centralized security policy for all application routes.
 * This file serves as the single source of truth for route-role mappings.
 * 
 * @security This file should be reviewed in any PR that modifies App.jsx routes
 */

// Note: ROUTES and RouteName are available for future use when implementing route validation
// import { ROUTES, RouteName } from '../constants/routes';

// =============================================================================
// TYPE DEFINITIONS
// =============================================================================

export type UserRole = 'student' | 'teacher' | 'super_admin' | 'guest';

export type RouteAccessLevel = 'public' | 'authenticated' | 'role-restricted';

export interface RouteSecurityConfig {
    path: string;
    accessLevel: RouteAccessLevel;
    allowedRoles: UserRole[];
    allowPostLoginRedirect?: boolean;
    requiresOwnership?: boolean; // For routes with :userId or similar params
    ownershipField?: string; // Field to check for ownership (e.g., 'studentId', 'teacherId')
    description?: string;
}

// =============================================================================
// SECURITY POLICY
// =============================================================================

/**
 * Route Security Matrix
 * 
 * CRITICAL: When adding new routes to App.jsx:
 * 1. Add entry here FIRST
 * 2. Ensure PrivateRoute in App.jsx matches allowedRoles
 * 3. Run security tests
 */
export const ROUTE_SECURITY_CONFIG: Record<string, RouteSecurityConfig> = {
    '/teacher/home': {
        path: '/teacher/home',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Teacher operational Home',
    },
    '/teacher/search': {
        path: '/teacher/search',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher'],
        description: 'Teacher global search workspace',
    },
    '/teacher/schedule': {
        path: '/teacher/schedule',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Teacher scheduled events and recurring series',
    },
    // =========================================================================
    // PUBLIC ROUTES - No authentication required
    // =========================================================================
    '/': {
        path: '/',
        accessLevel: 'public',
        allowedRoles: ['guest', 'student', 'teacher', 'super_admin'],
        description: 'Login page'
    },
    '/access-denied': {
        path: '/access-denied',
        accessLevel: 'public',
        allowedRoles: ['guest', 'student', 'teacher', 'super_admin'],
        description: 'Access denied notice'
    },
    '/blocked': {
        path: '/blocked',
        accessLevel: 'public',
        allowedRoles: ['guest', 'student', 'teacher', 'super_admin'],
        description: 'Blocked account notice'
    },
    '/guest-join': {
        path: '/guest-join',
        accessLevel: 'public',
        allowedRoles: ['guest'],
        description: 'Guest session join'
    },
    '/guest-results': {
        path: '/guest-results',
        accessLevel: 'public',
        allowedRoles: ['guest'],
        description: 'Guest results view'
    },
    '/teacher-invite': {
        path: '/teacher-invite',
        accessLevel: 'public',
        allowedRoles: ['guest', 'student'],
        allowPostLoginRedirect: true,
        description: 'Teacher invitation landing'
    },

    // =========================================================================
    // ADMIN ROUTES - super_admin ONLY
    // =========================================================================
    '/admin': {
        path: '/admin', accessLevel: 'role-restricted', allowedRoles: ['super_admin'], description: 'Admin root redirect to overview'
    },
    '/admin/overview': {
        path: '/admin/overview', accessLevel: 'role-restricted', allowedRoles: ['super_admin'], description: 'Admin operations overview'
    },
    '/admin/people': {
        path: '/admin/people', accessLevel: 'role-restricted', allowedRoles: ['super_admin'], description: 'People and access administration'
    },
    '/admin/academics': {
        path: '/admin/academics', accessLevel: 'role-restricted', allowedRoles: ['super_admin'], description: 'Classes and courses administration'
    },
    '/admin/health': {
        path: '/admin/health', accessLevel: 'role-restricted', allowedRoles: ['super_admin'], description: 'Health and audit administration'
    },
    '/admin/users': {
        path: '/admin/users',
        accessLevel: 'role-restricted',
        allowedRoles: ['super_admin'],
        description: 'Full user management console'
    },
    '/admin/migration': {
        path: '/admin/migration',
        accessLevel: 'role-restricted',
        allowedRoles: ['super_admin'],
        description: 'Database migration tools'
    },
    '/admin/dashboard': {
        path: '/admin/dashboard',
        accessLevel: 'role-restricted',
        allowedRoles: ['super_admin'],
        description: 'Admin dashboard'
    },
    '/admin/materials': {
        path: '/admin/materials',
        accessLevel: 'role-restricted',
        allowedRoles: ['super_admin'],
        description: 'Materials management'
    },
    '/admin/sessions': {
        path: '/admin/sessions',
        accessLevel: 'role-restricted',
        allowedRoles: ['super_admin'],
        description: 'Session management'
    },
    '/admin/courses': {
        path: '/admin/courses',
        accessLevel: 'role-restricted',
        allowedRoles: ['super_admin'],
        description: 'Course management'
    },
    '/admin/classes': {
        path: '/admin/classes',
        accessLevel: 'role-restricted',
        allowedRoles: ['super_admin'],
        description: 'Class management'
    },
    '/admin/settings': {
        path: '/admin/settings',
        accessLevel: 'role-restricted',
        allowedRoles: ['super_admin'],
        description: 'Admin settings'
    },
    '/admin/backup': {
        path: '/admin/backup',
        accessLevel: 'role-restricted',
        allowedRoles: ['super_admin'],
        description: 'Backup & disaster recovery (PRD-0026)'
    },
    '/admin/reports': {
        path: '/admin/reports',
        accessLevel: 'role-restricted',
        allowedRoles: ['super_admin'],
        description: 'Production reporting & observability'
    },

    // =========================================================================
    // TEACHER-ONLY ROUTES - teacher role exclusively
    // =========================================================================
    '/teacher/students': {
        path: '/teacher/students',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher'],
        description: 'Teacher student management (filtered to assigned students)'
    },

    // =========================================================================
    // TEACHER + ADMIN ROUTES - Teachers and super_admins
    // =========================================================================
    '/lobby': {
        path: '/lobby',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Teacher lobby / dashboard'
    },
    '/teacher-lobby/:sessionCode': {
        path: '/teacher-lobby/:sessionCode',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Teacher session lobby'
    },
    '/sessions': {
        path: '/sessions',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Session management'
    },
    '/teacher/results': {
        path: '/teacher/results',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Teacher results dashboard'
    },
    '/teacher/materials/books/:bookId': {
        path: '/teacher/materials/books/:bookId',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Compatibility redirect to Teacher Materials Book editor modal'
    },
    '/create-test': {
        path: '/create-test',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Test builder'
    },
    '/teacher-wait/:gameSessionId': {
        path: '/teacher-wait/:gameSessionId',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Teacher waiting room'
    },
    '/teacher-quiz/:gameSessionId': {
        path: '/teacher-quiz/:gameSessionId',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Teacher quiz control'
    },
    '/teacher-test/:sessionCode': {
        path: '/teacher-test/:sessionCode',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Teacher test monitor'
    },
    '/teacher-test-results/:sessionCode': {
        path: '/teacher-test-results/:sessionCode',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Teacher test results view'
    },
    '/teacher-feedback/:gameSessionId': {
        path: '/teacher-feedback/:gameSessionId',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Teacher feedback management'
    },
    '/teacher-results/:gameSessionId': {
        path: '/teacher-results/:gameSessionId',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Teacher quiz results'
    },
    '/teacher/classes': {
        path: '/teacher/classes',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Teacher class management'
    },
    '/teacher/courses': {
        path: '/teacher/courses',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Teacher course management'
    },
    '/teacher/courses/:courseId': {
        path: '/teacher/courses/:courseId',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Course detail page'
    },
    '/material/:materialId': {
        path: '/material/:materialId',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Material profile page'
    },
    '/teacher/classes/:classId': {
        path: '/teacher/classes/:classId',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Class detail page'
    },
    '/teacher/student/:studentId/history': {
        path: '/teacher/student/:studentId/history',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        requiresOwnership: true,
        ownershipField: 'studentId',
        description: 'Student history (should verify assignment)'
    },

    // =========================================================================
    // TEACHER THCS-THPT ROUTES (PRD-0027)
    // =========================================================================
    '/teacher/thcs-test/create': {
        path: '/teacher/thcs-test/create',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'THCS-THPT test editor — create new (PRD-0027)'
    },
    '/teacher/thcs-test/edit/:draftId': {
        path: '/teacher/thcs-test/edit/:draftId',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'THCS-THPT test editor — edit existing draft (PRD-0027)'
    },

    // =========================================================================
    // TEACHER IELTS WRITING ROUTES (PRD-0030)
    // =========================================================================
    '/teacher/writing-test/create': {
        path: '/teacher/writing-test/create',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'IELTS Writing test builder — create new (PRD-0030)'
    },
    '/teacher/writing-test/edit/:draftId': {
        path: '/teacher/writing-test/edit/:draftId',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'IELTS Writing test builder — edit existing draft (PRD-0030)'
    },
    '/teacher/grading': {
        path: '/teacher/grading',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Teacher grading workspace'
    },
    '/teacher/grading/writing': {
        path: '/teacher/grading/writing',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'IELTS Writing grading queue (PRD-0030)'
    },
    '/teacher/grading/writing/:submissionId': {
        path: '/teacher/grading/writing/:submissionId',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'IELTS Writing grading detail (PRD-0030)'
    },

    // =========================================================================
    // TEACHER LISTENING V2 STUDIO ROUTES
    // =========================================================================
    '/teacher/listening-v2/create': {
        path: '/teacher/listening-v2/create',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Listening V2 Studio — create new draft'
    },
    '/teacher/listening-v2/drafts/:testId': {
        path: '/teacher/listening-v2/drafts/:testId',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Listening V2 Studio — edit draft'
    },
    '/teacher/listening-v2/materials/:testId/revise': {
        path: '/teacher/listening-v2/materials/:testId/revise',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Listening V2 Studio — revise published material'
    },

    // =========================================================================
    // STUDENT ROUTES - student role only
    // =========================================================================
    '/student': {
        path: '/student',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Student dashboard redirect'
    },
    '/student/dashboard': {
        path: '/student/dashboard',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Student main dashboard'
    },
    '/student/courses': {
        path: '/student/courses',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Student enrolled courses'
    },
    '/student/courses/:courseId': {
        path: '/student/courses/:courseId',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Student course detail'
    },
    '/student/courses/catalog': {
        path: '/student/courses/catalog',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Course catalog for enrollment'
    },
    '/student/classes/:classId': {
        path: '/student/classes/:classId',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Student class detail'
    },
    '/student/academic-record': {
        path: '/student/academic-record',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Academic record page'
    },
    '/student/academic-record/history': {
        path: '/student/academic-record/history',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Student academic record result history'
    },
    '/student/agenda': {
        path: '/student/agenda',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Student personal agenda and homework deadlines'
    },
    '/student/library/books': {
        path: '/student/library/books',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Student all books catalogue'
    },
    '/student/settings': {
        path: '/student/settings',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Student account and notification settings'
    },

    // =========================================================================
    // STUDENT SESSION ROUTES - PROTECTED (PRD-0016)
    // These routes are now wrapped with PrivateRoute in App.jsx
    // =========================================================================
    '/student-wait/:gameSessionId': {
        path: '/student-wait/:gameSessionId',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Student waiting room'
    },
    '/student-quiz/:gameSessionId': {
        path: '/student-quiz/:gameSessionId',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Student quiz page'
    },
    '/student-test/:sessionCode': {
        path: '/student-test/:sessionCode',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Student test page'
    },
    '/student-test-results/:sessionCode': {
        path: '/student-test-results/:sessionCode',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Student test results'
    },
    '/student-feedback/:gameSessionId': {
        path: '/student-feedback/:gameSessionId',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Student feedback page'
    },
    '/student-results/:gameSessionId': {
        path: '/student-results/:gameSessionId',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Student results page'
    },
    '/student/results/:sessionCode': {
        path: '/student/results/:sessionCode',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Student test results page (nested route)'
    },

    // =========================================================================
    // TEACHER HOMEWORK ROUTES (PRD-0016: Solo Study & Homework System)
    // =========================================================================
    '/teacher/homework': {
        path: '/teacher/homework',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher'],
        description: 'Teacher homework management dashboard'
    },
    '/teacher/homework/student/:studentId': {
        path: '/teacher/homework/student/:studentId',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher'],
        requiresOwnership: true,
        ownershipField: 'studentId',
        description: 'Teacher homework student profile (should verify assignment)'
    },
    '/teacher/homework/:homeworkId': {
        path: '/teacher/homework/:homeworkId',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher'],
        requiresOwnership: true,
        ownershipField: 'homeworkId',
        description: 'Homework detail (should verify teacher owns this homework)'
    },

    // =========================================================================
    // STUDENT HOMEWORK & LIBRARY ROUTES (PRD-0016: Solo Study & Homework System)
    // =========================================================================
    '/student/homework': {
        path: '/student/homework',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Student homework list'
    },
    '/student/homework/:homeworkId': {
        path: '/student/homework/:homeworkId',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        requiresOwnership: true,
        ownershipField: 'homeworkId',
        description: 'Homework detail (should verify student is assigned this homework)'
    },
    '/student/homework/:homeworkId/test': {
        path: '/student/homework/:homeworkId/test',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        requiresOwnership: true,
        ownershipField: 'homeworkId',
        description: 'Student homework test runtime'
    },
    '/student/library': {
        path: '/student/library',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Student material library for self-study'
    },
    '/student/practice/:materialId': {
        path: '/student/practice/:materialId',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Solo practice page for self-study or course material (PRD-0025)'
    },
    '/student/solo-test/:materialId': {
        path: '/student/solo-test/:materialId',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Legacy solo test alias for StudentPracticePage'
    },

    // =========================================================================
    // SHARED ROUTES - Multiple roles
    // =========================================================================
    '/profile': {
        path: '/profile',
        accessLevel: 'authenticated',
        allowedRoles: ['student', 'teacher', 'super_admin'],
        description: 'Profile view/edit'
    },
    '/result/:resultId': {
        path: '/result/:resultId',
        accessLevel: 'role-restricted',
        allowedRoles: ['student', 'teacher', 'super_admin'],
        requiresOwnership: true,
        ownershipField: 'resultId',
        description: 'Result detail (needs ownership check)'
    },
    '/login': {
        path: '/login',
        accessLevel: 'public',
        allowedRoles: ['guest', 'student', 'teacher', 'super_admin'],
        description: 'Canonical login route'
    },
    '/submission-complete': {
        path: '/submission-complete',
        accessLevel: 'role-restricted',
        allowedRoles: ['student'],
        description: 'Post-submission confirmation screen'
    },
    '/teacher/test/create': {
        path: '/teacher/test/create',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Teacher test creation redirect/builder entry'
    },
    '/teacher/reading-v2/create': {
        path: '/teacher/reading-v2/create',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Reading V2 Studio create route'
    },
    '/teacher/reading-v2/import': {
        path: '/teacher/reading-v2/import',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Reading V2 Studio import route'
    },
    '/teacher/reading-v2/drafts/:draftId': {
        path: '/teacher/reading-v2/drafts/:draftId',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Reading V2 Studio draft editor'
    },
    '/teacher/reading-v2/materials/:materialId/revise': {
        path: '/teacher/reading-v2/materials/:materialId/revise',
        accessLevel: 'role-restricted',
        allowedRoles: ['teacher', 'super_admin'],
        description: 'Reading V2 Studio material revision editor'
    },
    '/material-unavailable/:materialId': {
        path: '/material-unavailable/:materialId',
        accessLevel: 'authenticated',
        allowedRoles: ['student', 'teacher', 'super_admin'],
        description: 'Retired or purged material unavailable notice'
    }
};

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

/**
 * Check if a role is allowed to access a route
 */
export const isRoleAllowed = (route: string, role: UserRole): boolean => {
    const config = ROUTE_SECURITY_CONFIG[route];
    if (!config) {
        console.warn(`[Security] Unknown route: ${route}`);
        return false;
    }
    return config.allowedRoles.includes(role);
};

export interface PostLoginRedirectLocation {
    pathname: string;
    search?: string;
    hash?: string;
}

const DISALLOWED_POST_LOGIN_PATHS = new Set([
    '/',
    '/login',
    '/access-denied',
    '/blocked',
]);

/**
 * Live-session runtime routes require the `sessionService.setPlayerData()` handshake
 * and pre-navigation active-session check (`navigation.md` Rules 2 & 4). Never
 * auto-redirect straight into them from LoginPage without running that handshake.
 */
const HANDSHAKE_REQUIRED_PATTERNS = new Set([
    '/student-test/:sessionCode',
    '/student-wait/:gameSessionId',
]);

function matchesRoutePattern(pattern: string, pathname: string): boolean {
    const patternSegments = pattern.split('/').filter(Boolean);
    const pathSegments = pathname.split('/').filter(Boolean);
    if (patternSegments.length !== pathSegments.length) {
        return false;
    }
    for (let i = 0; i < patternSegments.length; i += 1) {
        const patternSeg = patternSegments[i];
        const pathSeg = pathSegments[i];
        if (patternSeg.startsWith(':')) {
            if (!pathSeg) return false;
            continue;
        }
        if (patternSeg !== pathSeg) {
            return false;
        }
    }
    return true;
}

function findMatchingRouteSecurityConfig(pathname: string): RouteSecurityConfig | null {
    const exact = ROUTE_SECURITY_CONFIG[pathname];
    if (exact) return exact;

    for (const config of Object.values(ROUTE_SECURITY_CONFIG)) {
        if (config.path.includes(':') && matchesRoutePattern(config.path, pathname)) {
            return config;
        }
    }
    return null;
}

/**
 * Validate and resolve a post-login redirect target (CJ-3).
 *
 * Accepts either a structured location `{ pathname, search, hash }` or a legacy string.
 * Rejects external/protocol-relative URLs, login/root/error routes, and routes not
 * explicitly allowed for the authenticated user's role in `ROUTE_SECURITY_CONFIG`.
 */
export const resolvePostLoginRedirectTarget = (
    from: PostLoginRedirectLocation | string | null | undefined,
    role: UserRole | string | null | undefined,
): string | null => {
    if (!from || !role) return null;

    let rawPathname = '';
    let rawSearch = '';
    let rawHash = '';

    if (typeof from === 'string') {
        const trimmed = from.trim();
        if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\') || /[\r\n]/.test(trimmed)) {
            return null;
        }
        try {
            const parsed = new URL(trimmed, 'http://localhost');
            if (parsed.origin !== 'http://localhost') return null;
            rawPathname = parsed.pathname;
            rawSearch = parsed.search;
            rawHash = parsed.hash;
        } catch {
            return null;
        }
    } else if (typeof from === 'object' && typeof from.pathname === 'string') {
        rawPathname = from.pathname.trim();
        rawSearch = typeof from.search === 'string' ? from.search : '';
        rawHash = typeof from.hash === 'string' ? from.hash : '';
    } else {
        return null;
    }

    if (
        !rawPathname.startsWith('/')
        || rawPathname.startsWith('//')
        || rawPathname.includes('\\')
        || /[\r\n]/.test(rawPathname)
        || /[\r\n]/.test(rawSearch)
        || /[\r\n]/.test(rawHash)
    ) {
        return null;
    }

    const normalizedSearch = rawSearch && !rawSearch.startsWith('?') ? `?${rawSearch}` : rawSearch;
    const normalizedHash = rawHash && !rawHash.startsWith('#') ? `#${rawHash}` : rawHash;
    const candidate = `${rawPathname}${normalizedSearch}${normalizedHash}`;

    let parsedUrl: URL;
    try {
        parsedUrl = new URL(candidate, 'http://localhost');
    } catch {
        return null;
    }

    if (parsedUrl.origin !== 'http://localhost') {
        return null;
    }

    const normalizedPathname = parsedUrl.pathname.length > 1
        ? parsedUrl.pathname.replace(/\/+$/, '')
        : parsedUrl.pathname;

    if (DISALLOWED_POST_LOGIN_PATHS.has(normalizedPathname)) {
        return null;
    }

    const matchedConfig = findMatchingRouteSecurityConfig(normalizedPathname);
    if (!matchedConfig || (matchedConfig.accessLevel === 'public' && !matchedConfig.allowPostLoginRedirect)) {
        return null;
    }

    if (HANDSHAKE_REQUIRED_PATTERNS.has(matchedConfig.path)) {
        return null;
    }

    if (!matchedConfig.allowedRoles.includes(role as UserRole)) {
        return null;
    }

    // AuthenticatedRoutes only mounts AdminRoleRoutes (plus shared /profile & /result/:resultId)
    // for super_admin, so never redirect super_admin to teacher routes such as /lobby.
    if (
        role === 'super_admin'
        && matchedConfig.path !== '/admin'
        && !matchedConfig.path.startsWith('/admin/')
        && matchedConfig.path !== '/profile'
        && matchedConfig.path !== '/result/:resultId'
    ) {
        return null;
    }

    return `${normalizedPathname}${parsedUrl.search}${parsedUrl.hash}`;
};

/**
 * Get allowed roles for a route
 */
export const getAllowedRoles = (route: string): UserRole[] => {
    return ROUTE_SECURITY_CONFIG[route]?.allowedRoles || [];
};

/**
 * Check if route requires ownership validation
 */
export const requiresOwnershipCheck = (route: string): boolean => {
    return ROUTE_SECURITY_CONFIG[route]?.requiresOwnership || false;
};

/**
 * Get all unprotected routes (for security audits)
 */
export const getUnprotectedRoutes = (): string[] => {
    return Object.entries(ROUTE_SECURITY_CONFIG)
        .filter(([_, config]) => config.accessLevel === 'public')
        .map(([path]) => path);
};

/**
 * Get routes with security warnings
 */
export const getSecurityWarnings = (): RouteSecurityConfig[] => {
    return Object.values(ROUTE_SECURITY_CONFIG)
        .filter(config => config.description?.includes('⚠️'));
};

/**
 * Validate route-role mapping against App.jsx routes
 * Call this during development to detect mismatches
 */
export const validateRouteSecurity = (
    appRoutes: Array<{ path: string; allowedRoles?: string[] }>
): { valid: boolean; errors: string[] } => {
    const errors: string[] = [];

    for (const appRoute of appRoutes) {
        const config = ROUTE_SECURITY_CONFIG[appRoute.path];

        if (!config) {
            errors.push(`Route ${appRoute.path} not in security config`);
            continue;
        }

        if (appRoute.allowedRoles) {
            const configRoles = new Set(config.allowedRoles);
            const appRoles = new Set(appRoute.allowedRoles);

            for (const role of appRoute.allowedRoles) {
                if (!configRoles.has(role as UserRole)) {
                    errors.push(`Route ${appRoute.path}: App allows '${role}' but config doesn't`);
                }
            }

            for (const role of config.allowedRoles) {
                if (!appRoles.has(role)) {
                    errors.push(`Route ${appRoute.path}: Config allows '${role}' but App doesn't`);
                }
            }
        }
    }

    return { valid: errors.length === 0, errors };
};

// =============================================================================
// SECURITY AUDIT HELPERS
// =============================================================================

/**
 * Print security summary to console (development only)
 */
export const printSecuritySummary = (): void => {
    if (process.env.NODE_ENV !== 'development') return;

    console.group('🔒 Route Security Summary');

    const publicRoutes = Object.entries(ROUTE_SECURITY_CONFIG)
        .filter(([_, c]) => c.accessLevel === 'public').length;
    const protectedRoutes = Object.entries(ROUTE_SECURITY_CONFIG)
        .filter(([_, c]) => c.accessLevel === 'role-restricted').length;
    const warningRoutes = getSecurityWarnings().length;

    console.log(`📊 Total Routes: ${Object.keys(ROUTE_SECURITY_CONFIG).length}`);
    console.log(`🌐 Public: ${publicRoutes}`);
    console.log(`🔐 Protected: ${protectedRoutes}`);
    console.log(`⚠️ Warnings: ${warningRoutes}`);

    if (warningRoutes > 0) {
        console.group('⚠️ Routes with Warnings:');
        getSecurityWarnings().forEach(r => console.log(`  - ${r.path}: ${r.description}`));
        console.groupEnd();
    }

    console.groupEnd();
};

export default ROUTE_SECURITY_CONFIG;
