/**
 * Pure Request/Response HTTP Router for External Notifications
 *
 * Works in both the local Node isolated worker and Cloudflare Worker deployments
 * without Node-specific HTTP dependencies.
 *
 * Route namespaces:
 * - `POST /zalo/webhook/:connectionId` — unauthenticated by Firebase JWT;
 *   authenticated strictly by `X-Bot-Api-Secret-Token` BEFORE JSON parsing.
 * - `/external-notifications/*` — authenticated by Firebase Auth JWT.
 */

import { ZALO_DISPOSABLE_PROJECT_ID } from './allowlist';
import type {
    CheckReadinessServiceInput,
    ConnectTeacherBotInput,
    DisconnectConnectionInput,
    DispatchServiceInput,
    EvaluateRemindersServiceInput,
    ExternalNotificationService,
    IssueLinkCodeInput,
    RotateTeacherBotTokenInput,
    UpsertConnectionInput,
} from './service';
import { assertSafeId, ServiceHttpError } from './serviceErrors';
import { ZaloCredentialStoreError } from './zaloCredentialStore';
import { MAX_ZALO_WEBHOOK_BODY_BYTES } from './zaloWebhookParser';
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
        headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, DELETE, OPTIONS';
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

async function readBoundedTextStream(
    request: Request,
    maxBytes: number,
): Promise<{ readonly ok: true; readonly text: string } | { readonly ok: false }> {
    const contentLengthHeader = request.headers.get('content-length');
    if (contentLengthHeader) {
        const declared = Number(contentLengthHeader);
        if (Number.isFinite(declared) && declared > maxBytes) {
            await request.body?.cancel().catch(() => undefined);
            return { ok: false };
        }
    }
    if (!request.body) return { ok: true, text: '' };
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            totalBytes += value.byteLength;
            if (totalBytes > maxBytes) {
                await reader.cancel().catch(() => undefined);
                return { ok: false };
            }
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }
    const combined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
        combined.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return { ok: true, text: new TextDecoder().decode(combined) };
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

function decodeRouteId(segment: string, label = 'id') {
    let decoded: string;
    try {
        decoded = decodeURIComponent(segment);
    } catch {
        throw new ServiceHttpError(400, 'INVALID_ID', `Invalid ${label}.`);
    }
    return assertSafeId(decoded, label);
}

async function handleTeacherBotAndLinkRoutes(
    request: Request,
    url: URL,
    caller: AuthenticatedCaller,
    service: ExternalNotificationService,
    corsHeaders: Record<string, string>,
): Promise<Response | undefined> {
    if (url.pathname === '/external-notifications/teacher-bot' && request.method === 'GET') {
        const teacherId = url.searchParams.get('teacherId') ?? undefined;
        const bot = await service.getTeacherBotStatus(caller, teacherId);
        return jsonResponse(200, { bot }, corsHeaders);
    }

    if (url.pathname === '/external-notifications/teacher-bot' && request.method === 'POST') {
        const body = await readJsonBody<ConnectTeacherBotInput>(request);
        const bot = await service.connectTeacherBot(caller, body);
        return jsonResponse(200, { bot }, corsHeaders);
    }

    if (url.pathname === '/external-notifications/teacher-bot/recheck' && request.method === 'POST') {
        const bot = await service.recheckTeacherBot(caller);
        return jsonResponse(200, { bot }, corsHeaders);
    }

    if (url.pathname === '/external-notifications/teacher-bot/rotate-token' && request.method === 'POST') {
        const body = await readJsonBody<RotateTeacherBotTokenInput>(request);
        const bot = await service.rotateTeacherBotToken(caller, body);
        return jsonResponse(200, { bot }, corsHeaders);
    }

    if (url.pathname === '/external-notifications/teacher-bot' && request.method === 'DELETE') {
        const teacherId = url.searchParams.get('teacherId') ?? undefined;
        const bot = await service.disconnectTeacherBot(caller, teacherId);
        return jsonResponse(200, { bot }, corsHeaders);
    }

    if (url.pathname === '/external-notifications/link-codes' && request.method === 'POST') {
        const body = await readJsonBody<IssueLinkCodeInput>(request);
        const issued = await service.issueLinkCode(caller, body);
        return jsonResponse(200, issued, corsHeaders);
    }

    const confirmMatch = /^\/external-notifications\/link-codes\/([^/]+)\/confirm$/u.exec(url.pathname);
    if (confirmMatch && request.method === 'POST') {
        const codeSessionId = decodeRouteId(confirmMatch[1], 'codeSessionId');
        const result = await service.confirmLinkCodeSession(caller, codeSessionId);
        return jsonResponse(200, result, corsHeaders);
    }

    const sessionMatch = /^\/external-notifications\/link-codes\/([^/]+)$/u.exec(url.pathname);
    if (sessionMatch && request.method === 'GET') {
        const codeSessionId = decodeRouteId(sessionMatch[1], 'codeSessionId');
        const session = await service.getLinkCodeSession(caller, codeSessionId);
        return jsonResponse(200, { session }, corsHeaders);
    }

    if (sessionMatch && request.method === 'DELETE') {
        const codeSessionId = decodeRouteId(sessionMatch[1], 'codeSessionId');
        const session = await service.cancelLinkCodeSession(caller, codeSessionId);
        return jsonResponse(200, { session }, corsHeaders);
    }

    if (url.pathname === '/external-notifications/student-teacher-links' && request.method === 'GET') {
        const studentId = url.searchParams.get('studentId') ?? undefined;
        const links = await service.listStudentTeacherLinks(caller, studentId);
        return jsonResponse(200, { links }, corsHeaders);
    }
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
        const teacherBotConnectionId = url.searchParams.get('teacherBotConnectionId') ?? undefined;
        if (!entityKind || !['class', 'saved_group', 'student'].includes(entityKind)) {
            throw new ServiceHttpError(400, 'INVALID_ENTITY_KIND', 'entityKind must be class, saved_group, or student.');
        }
        const connection = await service.getConnection(caller, {
            entityKind,
            entityId,
            ...(teacherBotConnectionId ? { teacherBotConnectionId } : {}),
        });
        return jsonResponse(200, { connection }, corsHeaders);
    }

    if (url.pathname === '/external-notifications/connections/disconnect' && request.method === 'POST') {
        const body = await readJsonBody<DisconnectConnectionInput>(request);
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
        const result = await service.disconnectConnection(caller, body);
        return jsonResponse(200, result, corsHeaders);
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
        const homeworkId = decodeRouteId(deliveriesMatch[1], 'homeworkId');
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
                    mode: 'byo_teacher_bot',
                },
                corsHeaders,
            );
        }

        // Inbound Zalo Bot webhook — authenticated by X-Bot-Api-Secret-Token BEFORE reading body, NOT Firebase JWT.
        const webhookMatch = /^\/zalo\/webhook\/([^/]+)$/u.exec(url.pathname);
        if (webhookMatch && request.method === 'POST') {
            let connectionId: string;
            try {
                connectionId = decodeURIComponent(webhookMatch[1]);
            } catch {
                return jsonResponse(404, { ok: false, code: 'BOT_CONNECTION_NOT_FOUND' }, {});
            }
            const secretHeader = request.headers.get('X-Bot-Api-Secret-Token');
            try {
                const auth = await service.verifyZaloWebhookAuth(connectionId, secretHeader);
                if (!auth.ok) {
                    await request.body?.cancel().catch(() => undefined);
                    return jsonResponse(auth.status, { ok: false, code: auth.code }, {});
                }
                if (auth.pendingProbe) {
                    await request.body?.cancel().catch(() => undefined);
                    return jsonResponse(200, { ok: true, probe: true }, {});
                }
                const bounded = await readBoundedTextStream(request, MAX_ZALO_WEBHOOK_BODY_BYTES);
                if (!bounded.ok) {
                    return jsonResponse(413, { ok: false, code: 'BODY_TOO_LARGE' }, {});
                }
                const result = await service.handleZaloWebhook(connectionId, secretHeader, bounded.text);
                return jsonResponse(result.status, result.body, {});
            } catch {
                return jsonResponse(500, { ok: false, code: 'INTERNAL_ERROR' }, {});
            }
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
            const response =
                (await handleTeacherBotAndLinkRoutes(request, url, caller, service, corsHeaders)) ??
                (await handleSettingsRoute(request, url, caller, service, corsHeaders)) ??
                (await handleDeliveryRoute(request, url, caller, service, corsHeaders));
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
            if (error instanceof ZaloCredentialStoreError) {
                const status =
                    error.code === 'ZALO_CREDENTIAL_INVALID_REQUEST'
                        ? 400
                        : error.code === 'ZALO_CREDENTIAL_GENERATION_CONFLICT' ||
                            error.code === 'ZALO_BOT_ALREADY_CLAIMED'
                          ? 409
                          : 503;
                return jsonResponse(
                    status,
                    { status: 'error', code: error.code, error: 'Zalo credential store request could not be completed.' },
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
