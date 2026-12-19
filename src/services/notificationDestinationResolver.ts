import { equalTo, get, orderByChild, query, ref } from 'firebase/database';
import { doc, getDoc } from 'firebase/firestore';
import { auth, database, firestore } from './firebase';
import { LEGACY_REDIRECTS } from '../constants/routeManifest';
import {
    extractParams,
    extractParamsFromTemplate,
    ROUTES,
    type RouteName,
    type RouteParams,
} from '../constants/routes';
import type {
    BookNotificationMetadata,
    LegacyNotificationMetadata,
    Notification,
} from '../types/notification.types';
import { FEATURE_IDS } from '../config/featureRegistry';
import { telemetryAdapter } from './telemetryAdapter';
import { parseNotificationMetadata } from './notificationMetadata';
import {
  isOpaqueResultHandle,
  OPAQUE_RESULT_HANDLE_MAX_LENGTH,
} from '../constants/resultHandleCodec';
import { resolveResultHandle, ResultHandleClientError } from './resultHandleClient';
import { RESULT_ID_PATTERN, SAFE_ID_PATTERN as SAFE_ID } from './notificationTemplates';

export type NotificationResolverRole = 'student' | 'teacher' | 'admin';

export type NotificationResolutionBlockReason =
    | 'unauthenticated'
    | 'unauthorized'
    | 'invalid-link'
    | 'invalid-metadata'
    | 'unsupported-destination'
    | 'stale-destination'
    | 'destination-state-unavailable';

export type NotificationDestinationResolution =
    | {
        readonly status: 'allowed';
        readonly destination: RouteName;
        readonly params: RouteParams;
    }
    | {
        readonly status: 'blocked';
        readonly reason: NotificationResolutionBlockReason;
    };

export interface NotificationDestinationStateRequest {
    readonly destination: RouteName;
    readonly params: RouteParams;
    readonly metadata?: BookNotificationMetadata;
    readonly userId: string;
    readonly currentPath: string;
}

export interface NotificationDestinationState {
    readonly exists: boolean;
    readonly authorized: boolean;
    readonly active?: boolean;
}

export interface NotificationResolverContext {
    readonly userId: string;
    readonly currentPath: string;
    readonly role: NotificationResolverRole;
    readonly authUserId?: string | null;
    readonly readCurrentState?: (
        request: NotificationDestinationStateRequest
    ) => Promise<NotificationDestinationState>;
}

const INTERNAL_NOTIFICATION_ROUTES: readonly RouteName[] = [
    'PROFILE',
    'STUDENT_DASHBOARD',
    'STUDENT_AGENDA',
    'STUDENT_COURSES',
    'STUDENT_COURSE_DETAIL',
    'STUDENT_COURSE_CATALOG',
    'STUDENT_CLASS_DETAIL',
    'STUDENT_HOMEWORK',
    'STUDENT_HOMEWORK_DETAIL',
    'STUDENT_LIBRARY',
    'STUDENT_ACADEMIC_RECORD',
    'STUDENT_PRACTICE',
    'RESULT_DETAIL',
    'ADMIN_OVERVIEW',
    'TEACHER_HOME',
    'TEACHER_MATERIALS',
    'TEACHER_CLASSES',
    'TEACHER_CLASS_DETAIL',
    'TEACHER_HOMEWORK',
    'TEACHER_HOMEWORK_DETAIL',
    'TEACHER_COURSES',
    'TEACHER_COURSE_DETAIL',
    'TEACHER_STUDENTS',
    'TEACHER_STUDENT_HISTORY',
    'TEACHER_GRADING',
    'TEACHER_GRADING_DETAIL',
    'TEACHER_MATERIAL_BOOK',
    'STUDENT_WAITING',
    'STUDENT_TEST',
    'STUDENT_TEST_RESULTS',
    'TEACHER_WAITING',
    'TEACHER_TEST_MONITOR',
];

const STUDENT_NOTIFICATION_ROUTES = new Set<RouteName>([
    'STUDENT_DASHBOARD',
    'STUDENT_AGENDA',
    'STUDENT_COURSES',
    'STUDENT_COURSE_DETAIL',
    'STUDENT_COURSE_CATALOG',
    'STUDENT_CLASS_DETAIL',
    'STUDENT_HOMEWORK',
    'STUDENT_HOMEWORK_DETAIL',
    'STUDENT_LIBRARY',
    'STUDENT_ACADEMIC_RECORD',
    'STUDENT_PRACTICE',
    'STUDENT_WAITING',
    'STUDENT_TEST',
    'STUDENT_TEST_RESULTS',
]);

const TEACHER_NOTIFICATION_ROUTES = new Set<RouteName>([
    'PROFILE',
    'TEACHER_HOME',
    'TEACHER_MATERIALS',
    'TEACHER_CLASSES',
    'TEACHER_CLASS_DETAIL',
    'TEACHER_HOMEWORK',
    'TEACHER_HOMEWORK_DETAIL',
    'TEACHER_COURSES',
    'TEACHER_COURSE_DETAIL',
    'TEACHER_STUDENTS',
    'TEACHER_STUDENT_HISTORY',
    'TEACHER_GRADING',
    'TEACHER_GRADING_DETAIL',
    'TEACHER_MATERIAL_BOOK',
    'TEACHER_WAITING',
    'TEACHER_TEST_MONITOR',
]);

const ADMIN_NOTIFICATION_ROUTES = new Set<RouteName>(['ADMIN_OVERVIEW']);
const INTERNAL_NOTIFICATION_ROUTE_SET = new Set<RouteName>(INTERNAL_NOTIFICATION_ROUTES);

const SESSION_ROUTES = new Set<RouteName>([
    'STUDENT_WAITING',
    'STUDENT_TEST',
    'TEACHER_WAITING',
    'TEACHER_TEST_MONITOR',
]);

const RESULT_ROUTES = new Set<RouteName>(['STUDENT_TEST_RESULTS']);
const STATE_GATED_LEGACY_ROUTES = new Set<RouteName>([
    'STUDENT_COURSE_DETAIL',
    'STUDENT_HOMEWORK_DETAIL',
    'STUDENT_CLASS_DETAIL',
    'TEACHER_CLASS_DETAIL',
    'RESULT_DETAIL',
    'TEACHER_GRADING_DETAIL',
    'STUDENT_PRACTICE',
    'TEACHER_COURSE_DETAIL',
    'TEACHER_HOMEWORK_DETAIL',
    'TEACHER_MATERIAL_BOOK',
]);

const roleCanOpen = (destination: RouteName, role: NotificationResolverRole): boolean => {
    if (ADMIN_NOTIFICATION_ROUTES.has(destination)) return role === 'admin';
    if (STUDENT_NOTIFICATION_ROUTES.has(destination)) return role === 'student';
    if (TEACHER_NOTIFICATION_ROUTES.has(destination)) return role === 'teacher' || role === 'admin';
    return true;
};

const safeParams = (destination: RouteName, params: RouteParams): boolean =>
    Object.entries(params).every(([key, value]) => value === undefined || (
        typeof value === 'string' && (
            destination === 'RESULT_DETAIL' && key === 'resultId'
                ? isOpaqueResultHandle(value) || RESULT_ID_PATTERN.test(value)
                : SAFE_ID.test(value)
        )
    ));

const parseLegacyDestination = (
    link: string,
    metadata?: LegacyNotificationMetadata,
): { destination: RouteName; params: RouteParams } | null => {
    if (!link.startsWith('/') || link.startsWith('//')) return null;

    let url: URL;
    try {
        url = new URL(link, 'https://notification.invalid');
    } catch {
        return null;
    }

    if (url.pathname === '/student/results') {
        const sessionCode = metadata?.sessionCode;
        return typeof sessionCode === 'string' && SAFE_ID.test(sessionCode)
            ? { destination: 'STUDENT_TEST_RESULTS', params: { sessionCode } }
            : null;
    }

    const announcement = url.pathname.match(/^\/courses\/([^/]+)\/announcements\/([^/]+)$/u);
    if (announcement && SAFE_ID.test(announcement[1]) && SAFE_ID.test(announcement[2])) {
        return {
            destination: 'STUDENT_COURSE_DETAIL',
            params: { courseId: announcement[1] },
        };
    }

    for (const destination of INTERNAL_NOTIFICATION_ROUTES) {
        const params = extractParams(destination, url.pathname);
        if (!params) continue;
        if (destination === 'RESULT_DETAIL' && typeof params.resultId === 'string') {
            const rawId = params.resultId;
            // Accept opaque rh1_ handles up to OPAQUE_RESULT_HANDLE_MAX_LENGTH BEFORE legacy 512-char raw-ID validation.
            if (rawId.length <= OPAQUE_RESULT_HANDLE_MAX_LENGTH && isOpaqueResultHandle(rawId)) {
                return { destination, params };
            }
            // Step 1 (unconditional, BEFORE %25 check): reject oversized inputs, malformed % escapes, & raw encoded separators/nulls
            if (rawId.length > 512 || /%(?![0-9A-Fa-f]{2})|%(?:2f|5c|00)/iu.test(rawId)) continue;
            let normalizedId = rawId;
            // Step 2 (only when single-encoded %25 is present): decode once & reject decoded separators/nulls, malformed % escapes (%25ZZ -> %ZZ), or residual %25
            if (rawId.includes('%25')) {
                try {
                    normalizedId = decodeURIComponent(rawId);
                } catch {
                    continue;
                }
                if (/[/\\\0]|%(?![0-9A-Fa-f]{2})|%(?:2f|5c|00|25)/iu.test(normalizedId)) continue;
            }
            const candidateParams = { ...params, resultId: normalizedId };
            if (safeParams(destination, candidateParams)) {
                return { destination, params: candidateParams };
            }
            continue;
        }
        if (safeParams(destination, params)) {
            return { destination, params };
        }
    }

    for (const redirect of Object.values(LEGACY_REDIRECTS)) {
        if (!INTERNAL_NOTIFICATION_ROUTE_SET.has(redirect.to)) continue;
        const params = extractParamsFromTemplate(redirect.from, url.pathname);
        if (!params) continue;
        if (safeParams(redirect.to, params)) {
            return { destination: redirect.to, params };
        }
    }

    return null;
};

const bookDestination = (
    metadata: BookNotificationMetadata,
    role: NotificationResolverRole
): { destination: RouteName; params: RouteParams } | null => {
    const teacher = role === 'teacher' || role === 'admin';

    switch (metadata.contextType) {
        case 'book':
        case 'book-activity':
            return teacher
                ? { destination: 'TEACHER_MATERIAL_BOOK', params: { bookId: metadata.contextId } }
                : { destination: 'STUDENT_PRACTICE', params: { materialId: metadata.contextId } };
        case 'book-homework':
            return teacher
                ? { destination: 'TEACHER_HOMEWORK_DETAIL', params: { homeworkId: metadata.contextId } }
                : { destination: 'STUDENT_HOMEWORK_DETAIL', params: { homeworkId: metadata.contextId } };
        default:
            return null;
    }
};

const defaultStateReader = async (
    request: NotificationDestinationStateRequest,
    role: NotificationResolverRole
): Promise<NotificationDestinationState> => {
    let path: string | null = null;

    if (request.destination === 'TEACHER_GRADING_DETAIL') {
        const snapshot = await getDoc(doc(firestore, 'writing_submissions', request.params.submissionId ?? ''));
        if (!snapshot.exists()) return { exists: false, authorized: false };
        const context = snapshot.data().context;
        return { exists: true, authorized: role === 'admin' || context?.assigningTeacherId === request.userId || context?.selectedTeacherId === request.userId };
    } else if (request.destination === 'STUDENT_HOMEWORK_DETAIL') {
        const snapshot = await getDoc(doc(firestore, 'homework_assignments', request.params.homeworkId ?? ''));
        if (!snapshot.exists()) return { exists: false, authorized: false };
        const target = snapshot.data().target;
        if (target?.studentIds?.includes(request.userId) === true) return { exists: true, authorized: true };
        if (target?.type !== 'class' || !SAFE_ID.test(target.classId ?? '')) return { exists: true, authorized: false };
        const membership = await get(ref(database, `classes/${target.classId}/students/${request.userId}`));
        return { exists: true, authorized: membership.exists() && (!membership.val().status || membership.val().status === 'active') };
    } else if (request.destination === 'RESULT_DETAIL') {
        const resultId = request.params.resultId ?? '';
        if (isOpaqueResultHandle(resultId)) {
            try {
                await resolveResultHandle(resultId);
                return { exists: true, authorized: true };
            } catch (error) {
                if (error instanceof ResultHandleClientError) {
                    if (error.code === 'forbidden' || error.code === 'unauthorized') {
                        return { exists: true, authorized: false };
                    }
                    if (error.code === 'not_found' || error.code === 'invalid_handle') {
                        return { exists: false, authorized: false };
                    }
                }
                throw new Error('Notification destination state unavailable');
            }
        }
        const snapshot = await get(ref(database, `test_results/${resultId}`));
        if (!snapshot.exists()) return { exists: false, authorized: false };
        const value = snapshot.val();
        return { exists: true, authorized: role === 'admin' || (role === 'student' ? value.studentId === request.userId : value.teacherId === request.userId || value.createdBy === request.userId) };
    } else if (request.destination === 'STUDENT_CLASS_DETAIL' || request.destination === 'TEACHER_CLASS_DETAIL') {
        const snapshot = await get(ref(database, `classes/${request.params.classId ?? ''}`));
        if (!snapshot.exists() || snapshot.val().status === 'deleted') return { exists: false, authorized: false };
        const value = snapshot.val();
        return { exists: true, authorized: role === 'admin' || (role === 'student' ? Boolean(value.students?.[request.userId]) && (!value.students[request.userId].status || value.students[request.userId].status === 'active') : value.createdBy === request.userId) };
    } else if (request.destination === 'TEACHER_HOMEWORK_DETAIL') {
        try {
            const snapshot = await getDoc(doc(
                firestore,
                'homework_assignments',
                request.params.homeworkId ?? '',
            ));
            if (!snapshot.exists()) return { exists: false, authorized: false };
            const ownerId = snapshot.data().createdBy;
            return {
                exists: true,
                authorized: role === 'admin' || ownerId === request.userId,
            };
        } catch {
            throw new Error('Notification destination state unavailable');
        }
    } else if (request.destination === 'STUDENT_COURSE_DETAIL') {
        try {
            const courseId = request.params.courseId ?? '';
            const [course, enrollments] = await Promise.all([
                get(ref(database, `courses/${courseId}`)),
                get(query(
                    ref(database, 'course_enrollments'),
                    orderByChild('studentId'),
                    equalTo(request.userId),
                )),
            ]);
            if (!course.exists()) return { exists: false, authorized: false };
            const records = enrollments.exists()
                ? Object.values(enrollments.val() as Record<string, Record<string, unknown>>)
                : [];
            const authorized = records.some((record) =>
                record.courseId === courseId
                && record.status === 'active'
                && (record.expiresAt === 0
                    || (typeof record.expiresAt === 'number' && record.expiresAt > Date.now())));
            return { exists: true, authorized };
        } catch {
            throw new Error('Notification destination state unavailable');
        }
    } else if (RESULT_ROUTES.has(request.destination)) {
        const sessionId = request.params.gameSessionId ?? request.params.sessionCode;
        if (sessionId) path = `game_sessions/${sessionId}`;
    } else if (request.destination === 'TEACHER_COURSE_DETAIL') {
        path = `courses/${request.params.courseId ?? ''}`;
    } else if (
        request.metadata?.contextType === 'book-homework'
        || (request.metadata && role === 'student')
        || request.destination === 'STUDENT_PRACTICE'
    ) {
        throw new Error('Trusted Book destination reader unavailable');
    } else if (role === 'teacher' || role === 'admin') {
        path = `material_catalog/books/${request.metadata?.contextId ?? request.params.bookId ?? ''}`;
    }

    if (!path) return { exists: true, authorized: true };

    try {
        const snapshot = await get(ref(database, path));
        if (!snapshot.exists()) return { exists: false, authorized: false, active: false };

        const value = snapshot.val() as Record<string, unknown> | null;
        if (
            (
                request.metadata
                || request.destination === 'TEACHER_COURSE_DETAIL'
                || request.destination === 'TEACHER_MATERIAL_BOOK'
            )
            && (role === 'teacher' || role === 'admin')
            && value
        ) {
            const ownerId = value.ownerId ?? value.createdBy ?? value.teacherId;
            if (role !== 'admin' && (typeof ownerId !== 'string' || ownerId !== request.userId)) {
                return { exists: true, authorized: false };
            }
        }

        if (RESULT_ROUTES.has(request.destination) && role === 'student') {
            const players = value?.players;
            const authorized = typeof players === 'object'
                && players !== null
                && !Array.isArray(players)
                && Object.prototype.hasOwnProperty.call(players, request.userId);
            return { exists: true, authorized };
        }

        return { exists: true, authorized: true };
    } catch {
        throw new Error('Notification destination state unavailable');
    }
};

const applyStateGate = async (
    target: { destination: RouteName; params: RouteParams },
    context: NotificationResolverContext,
    metadata?: BookNotificationMetadata
): Promise<NotificationDestinationResolution> => {
    const stateReader = context.readCurrentState ?? ((request) => defaultStateReader(request, context.role));
    try {
        const state = await stateReader({
            ...target,
            metadata,
            userId: context.userId,
            currentPath: context.currentPath,
        });

        const currentUserId = context.authUserId === undefined ? auth.currentUser?.uid : context.authUserId;
        if (currentUserId !== context.userId) return { status: 'blocked', reason: 'unauthorized' };
        if (!state.exists) return { status: 'blocked', reason: 'stale-destination' };
        if (!state.authorized || state.active === false) return { status: 'blocked', reason: 'unauthorized' };
        return { status: 'allowed', ...target };
    } catch (error) {
        telemetryAdapter.recordTelemetryError(
            'notification_dispatch',
            FEATURE_IDS.notifications,
            error instanceof Error ? error : new Error(String(error)),
            { source: 'notification_destination', destination: target.destination },
        );
        return { status: 'blocked', reason: 'destination-state-unavailable' };
    }
};

export async function resolveNotificationDestination(
    notification: Notification,
    context: NotificationResolverContext
): Promise<NotificationDestinationResolution> {
    const authenticatedUserId = context.authUserId === undefined
        ? auth.currentUser?.uid ?? null
        : context.authUserId;

    if (!context.userId || !authenticatedUserId || authenticatedUserId !== context.userId) {
        return { status: 'blocked', reason: authenticatedUserId ? 'unauthorized' : 'unauthenticated' };
    }

    const parsedMetadata = parseNotificationMetadata(notification.metadata);
    if (parsedMetadata.kind === 'invalid') {
        return { status: 'blocked', reason: 'invalid-metadata' };
    }

    if (parsedMetadata.kind === 'book') {
        const target = bookDestination(parsedMetadata.metadata, context.role);
        if (!target) return { status: 'blocked', reason: 'unsupported-destination' };
        return applyStateGate(target, context, parsedMetadata.metadata);
    }

    if (!notification.link) {
        return { status: 'blocked', reason: 'invalid-link' };
    }

    const target = parseLegacyDestination(
        notification.link,
        parsedMetadata.kind === 'legacy' ? parsedMetadata.metadata : undefined,
    );
    if (!target) return { status: 'blocked', reason: 'invalid-link' };
    if (!roleCanOpen(target.destination, context.role)) {
        return { status: 'blocked', reason: 'unauthorized' };
    }

    if (SESSION_ROUTES.has(target.destination)) {
        return { status: 'blocked', reason: 'stale-destination' };
    }

    if (
        !RESULT_ROUTES.has(target.destination)
        && !STATE_GATED_LEGACY_ROUTES.has(target.destination)
    ) {
        return { status: 'allowed', ...target };
    }

    return applyStateGate(target, context);
}

export const isRegisteredNotificationRoute = (path: string): boolean =>
    INTERNAL_NOTIFICATION_ROUTES.some((route) => Boolean(extractParams(route, path)));

export const notificationRouteRegistry = ROUTES;
