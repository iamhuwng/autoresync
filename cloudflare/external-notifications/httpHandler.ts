/**
 * Pure Request/Response HTTP Router for External Notifications
 *
 * Works in both the local Node isolated worker (`localhost:8791`) and future
 * Cloudflare Worker deployments without Node-specific HTTP dependencies.
 */

import { ZALO_DISPOSABLE_PROJECT_ID } from './allowlist';
import type {
    CheckReadinessServiceInput,
    DispatchServiceInput,
    EvaluateRemindersServiceInput,
    ExternalNotificationService,
    UpsertConnectionInput,
} from './service';
import { assertSafeId, ServiceHttpError } from './serviceErrors';
import type { AuthenticatedCaller, GroupEntityKind } from './storeTypes';
import type {
    NotificationPreference,
    StudentNotificationPreferences,
} from '../../src/services/externalNotifications/types';

export const MAX_REQUEST_BODY_BYTES = 64 * 1024;
export const ZALO_ISOLATED_CORS_ORIGIN_PATTERN = /^http:\/\/localhost:519[3-6]$/u;

export interface HttpHandlerOptions {
    readonly service: ExternalNotificationService;
    readonly authenticate: (request: Request) => Promise<AuthenticatedCaller | null>;
    readonly allowedOriginPattern?: RegExp;
    readonly projectId?: string;
}

function corsHeadersForOrigin(origin: string | null, pattern: RegExp): Record<string, string> {
    const headers: Record<string, string> = { Vary: 'Origin' };
    if (origin && pattern.test(origin)) {
        headers['Access-Control-Allow-Origin'] = origin;
        headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, OPTIONS';
        headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    }
    return headers;
}

function jsonResponse(
    status: number,
    body: unknown,
    corsHeaders: Record<string, string>,
): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
            ...corsHeaders,
        },
    });
}

async function readJsonBody<T>(request: Request): Promise<T> {
    const rawText = await request.text();
    if (new TextEncoder().encode(rawText).byteLength > MAX_REQUEST_BODY_BYTES) {
        throw new ServiceHttpError(413, 'BODY_TOO_LARGE', 'Request body exceeds 64 KB limit.');
    }
    try {
        const parsed = JSON.parse(rawText);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('Expected JSON object.');
        }
        return parsed as T;
    } catch {
        throw new ServiceHttpError(400, 'INVALID_JSON', 'Request body must be a valid JSON object.');
    }
}

function decodeRouteId(segment: string) {
    let decoded: string;
    try {
        decoded = decodeURIComponent(segment);
    } catch {
        throw new ServiceHttpError(400, 'INVALID_ID', 'Invalid homeworkId.');
    }
    return assertSafeId(decoded, 'homeworkId');
}

async function handleSettingsRoute(
    request: Request,
    url: URL,
    caller: AuthenticatedCaller,
    service: ExternalNotificationService,
    corsHeaders: Record<string, string>,
): Promise<Response | undefined> {
    if (url.pathname === '/external-notifications/connections' && request.method === 'GET') {
        const entityKind = url.searchParams.get('entityKind') as
            | 'class'
            | 'saved_group'
            | 'student'
            | null;
        const entityId = url.searchParams.get('entityId') ?? '';
        if (!entityKind || !['class', 'saved_group', 'student'].includes(entityKind)) {
            throw new ServiceHttpError(400, 'INVALID_ENTITY_KIND', 'entityKind must be class, saved_group, or student.');
        }
        const connection = await service.getConnection(caller, { entityKind, entityId });
        return jsonResponse(200, { connection }, corsHeaders);
    }

    if (url.pathname === '/external-notifications/connections' && request.method === 'PUT') {
        const body = await readJsonBody<UpsertConnectionInput>(request);
        if (
            body.targetKind !== 'class' &&
            body.targetKind !== 'saved_group' &&
            body.targetKind !== 'student'
        ) {
            throw new ServiceHttpError(
                400,
                'INVALID_TARGET_KIND',
                'targetKind must be class, saved_group, or student.',
            );
        }
        const result = await service.upsertConnection(caller, body);
        return jsonResponse(200, result, corsHeaders);
    }

    if (url.pathname === '/external-notifications/preferences' && request.method === 'GET') {
        const teacherId = url.searchParams.get('teacherId') ?? caller.uid;
        const entityKind = url.searchParams.get('entityKind') as GroupEntityKind | null;
        const entityId = url.searchParams.get('entityId') ?? '';
        if (!entityKind || !['class', 'saved_group'].includes(entityKind)) {
            throw new ServiceHttpError(400, 'INVALID_ENTITY_KIND', 'entityKind must be class or saved_group.');
        }
        const preference = await service.getTeacherPreference(caller, {
            teacherId,
            entityKind,
            entityId,
        });
        return jsonResponse(200, { preference, capabilities: service.getCapabilities() }, corsHeaders);
    }

    if (url.pathname === '/external-notifications/preferences' && request.method === 'PUT') {
        const body = await readJsonBody<{
            teacherId?: string;
            entityKind: GroupEntityKind;
            entityId: string;
            preference: NotificationPreference;
        }>(request);
        if (!['class', 'saved_group'].includes(body.entityKind)) {
            throw new ServiceHttpError(400, 'INVALID_ENTITY_KIND', 'entityKind must be class or saved_group.');
        }
        const preference = await service.saveTeacherPreference(caller, {
            teacherId: body.teacherId ?? caller.uid,
            entityKind: body.entityKind,
            entityId: body.entityId,
            preference: body.preference,
        });
        return jsonResponse(200, { preference }, corsHeaders);
    }

    if (
        url.pathname === '/external-notifications/student-preferences' &&
        request.method === 'GET'
    ) {
        const studentId = url.searchParams.get('studentId') ?? caller.uid;
        const preference = await service.getStudentPreference(caller, studentId);
        return jsonResponse(200, { preference }, corsHeaders);
    }

    if (
        url.pathname === '/external-notifications/student-preferences' &&
        request.method === 'PUT'
    ) {
        const body = await readJsonBody<{
            studentId?: string;
            preference: StudentNotificationPreferences;
        }>(request);
        const preference = await service.saveStudentPreference(
            caller,
            body.studentId ?? caller.uid,
            body.preference,
        );
        return jsonResponse(200, { preference }, corsHeaders);
    }
}

async function handleDeliveryRoute(
    request: Request,
    url: URL,
    caller: AuthenticatedCaller,
    service: ExternalNotificationService,
    corsHeaders: Record<string, string>,
): Promise<Response | undefined> {
    if (url.pathname === '/external-notifications/readiness' && request.method === 'POST') {
        const body = await readJsonBody<CheckReadinessServiceInput>(request);
        const result = await service.checkReadiness(caller, body);
        return jsonResponse(200, result, corsHeaders);
    }

    if (url.pathname === '/external-notifications/dispatch' && request.method === 'POST') {
        const body = await readJsonBody<DispatchServiceInput>(request);
        const result = await service.dispatch(caller, body);
        return jsonResponse(200, result, corsHeaders);
    }

    const deliveriesMatch = /^\/external-notifications\/deliveries\/([^/]+)$/u.exec(
        url.pathname,
    );
    if (deliveriesMatch && request.method === 'GET') {
        const homeworkId = decodeRouteId(deliveriesMatch[1]);
        const runs = await service.getDeliveries(caller, homeworkId);
        return jsonResponse(200, { homeworkId, runs }, corsHeaders);
    }

    if (url.pathname === '/external-notifications/retry' && request.method === 'POST') {
        const body = await readJsonBody<{ homeworkId: string; runId: string }>(request);
        const result = await service.retryRun(caller, body);
        return jsonResponse(200, result, corsHeaders);
    }

    if (
        url.pathname === '/external-notifications/reminders/evaluate' &&
        request.method === 'POST'
    ) {
        const body = await readJsonBody<EvaluateRemindersServiceInput>(request);
        const result = await service.evaluateReminders(caller, body);
        return jsonResponse(200, result, corsHeaders);
    }
}

export function createExternalNotificationHttpHandler(options: HttpHandlerOptions) {
    const { service, authenticate } = options;
    const originPattern = options.allowedOriginPattern ?? ZALO_ISOLATED_CORS_ORIGIN_PATTERN;
    const projectId = options.projectId ?? ZALO_DISPOSABLE_PROJECT_ID;

    return async function handleRequest(request: Request): Promise<Response> {
        const url = new URL(request.url);
        const corsHeaders = corsHeadersForOrigin(request.headers.get('origin'), originPattern);

        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: corsHeaders });
        }

        if (url.pathname === '/health' && request.method === 'GET') {
            return jsonResponse(
                200,
                {
                    status: 'ok',
                    service: 'external-notifications',
                    project: projectId,
                    zaloConfigured: service.isZaloConfigured(),
                },
                corsHeaders,
            );
        }

        const isKnownNamespace =
            url.pathname === '/external-notifications' ||
            url.pathname.startsWith('/external-notifications/');

        if (!isKnownNamespace) {
            return jsonResponse(
                501,
                { status: 'disabled_in_zalo_isolation', path: url.pathname },
                corsHeaders,
            );
        }

        let caller: AuthenticatedCaller | null;
        try {
            caller = await authenticate(request);
        } catch (error) {
            if (error instanceof ServiceHttpError) {
                console.error('external_notifications_auth_error', error.code);
                return jsonResponse(
                    error.statusCode,
                    {
                        status: 'error',
                        code: error.code,
                        error: error.message,
                    },
                    corsHeaders,
                );
            }
            console.error('external_notifications_auth_error', 'AUTH_UNEXPECTED_ERROR');
            return jsonResponse(
                401,
                {
                    status: 'unauthenticated',
                    error: 'Authentication failed.',
                },
                corsHeaders,
            );
        }
        if (!caller) {
            return jsonResponse(401, { status: 'unauthenticated' }, corsHeaders);
        }

        try {
            const response = await handleSettingsRoute(request, url, caller, service, corsHeaders)
                ?? await handleDeliveryRoute(request, url, caller, service, corsHeaders);
            if (response) return response;

            return jsonResponse(
                501,
                { status: 'disabled_in_zalo_isolation', path: url.pathname, method: request.method },
                corsHeaders,
            );
        } catch (error) {
            if (error instanceof ServiceHttpError) {
                return jsonResponse(
                    error.statusCode,
                    { status: 'error', code: error.code, error: error.message },
                    corsHeaders,
                );
            }
            return jsonResponse(
                500,
                {
                    status: 'error',
                    code: 'INTERNAL_ERROR',
                    error: 'Unexpected server error.',
                },
                corsHeaders,
            );
        }
    };
}
