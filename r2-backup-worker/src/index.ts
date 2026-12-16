/**
 * r2-backup-worker — Cloudflare Worker Entry Point (PRD-0026)
 *
 * HTTP Router + Scheduled Cron Handler for Backup & Disaster Recovery.
 *
 * ═══════════════════════════════════════════════════════════════
 * API Routes (PRD §7.1.2):
 * ═══════════════════════════════════════════════════════════════
 *  1. POST   /api/backup/trigger               — Trigger manual data backup
 *  2. GET    /api/backup/status/:backupId       — Get backup progress
 *  3. GET    /api/backup/history                — List all backup history
 *  4. GET    /api/backup/download/:backupId     — Download backup ZIP
 *  5. GET    /api/backup/health                 — System health check
 *  6. POST   /api/backup/media/delta            — Calculate media delta & get download URLs
 *  7. GET    /api/backup/media/download         — Proxy-download a single media file from primary R2
 *  8. POST   /api/restore/preview               — Generate restore preview diff
 *  9. POST   /api/restore/execute               — Execute restore operation
 * 10. GET    /api/restore/status/:restoreId     — Get restore progress
 * ═══════════════════════════════════════════════════════════════
 */

import type { WorkerEnv, StatusTrackerState } from './types';
import { verifyAdminToken } from './auth/firebase-auth';
import { BackupR2Client } from './utils/r2-client';
import { clearStaleRestoreFlag } from './backup/auto-backup';
import { handleReadingV2Submit } from './reading-v2/submit';
import { handleCreateHomeworkAssignment } from './homework/assignments';
import { handleRefreshListeningV2HomeworkVersion } from './homework/refresh-listening-v2';
import {
    corsPreflightResponse,
    rejectDisallowedBackupOrigin,
    withBackupCorsHeaders,
} from './utils/cors';
import {
    emitWorkerStructuredLog,
    extractRequestCorrelation,
    resolveWorkerEnvironment,
} from './utils/structured-logger';

// ─── Helpers ───────────────────────────────────────────────────────────

function jsonResponse(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            'Content-Type': 'application/json',
            Vary: 'Origin',
        },
    });
}

function errorResponse(message: string, status = 400): Response {
    return jsonResponse({ error: message }, status);
}

function createR2Client(env: WorkerEnv): BackupR2Client {
    return new BackupR2Client(
        env.BACKUP_R2_ACCESS_KEY_ID,
        env.BACKUP_R2_SECRET_ACCESS_KEY,
        env.BACKUP_R2_ENDPOINT,
        env.BACKUP_R2_BUCKET_NAME
    );
}

// ─── Route Handlers (stubs — implemented in subsequent tasks) ──────────

async function handleBackupTrigger(
    env: WorkerEnv,
    r2: BackupR2Client,
    ctx: ExecutionContext
): Promise<Response> {
    const { executeStep1_RTDB } = await import('./backup/data-backup');
    const { StatusTracker } = await import('./backup/status-tracker');

    const tracker = new StatusTracker('backup');
    tracker.setR2Client(r2);
    const backupId = tracker.state.id;

    // Persist initial status immediately so polling finds it right away
    await tracker.persist();

    // Step 1: RTDB backup (runs async, client polls for completion)
    ctx.waitUntil(
        executeStep1_RTDB(env, r2, 'manual', tracker)
            .catch(err => console.error('[Step1] Error:', err))
    );

    return jsonResponse({ backupId });
}

/**
 * Continue backup to the next step.
 * Client calls this when it sees "rtdb_complete" or "firestore_complete".
 */
async function handleBackupContinue(
    backupId: string,
    env: WorkerEnv,
    r2: BackupR2Client,
    ctx: ExecutionContext
): Promise<Response> {
    // Read current status to determine which step to run next
    const statusData = await r2.getObjectAsJson<{ phase: string }>(
        `backup_status_${backupId}.json`
    );

    if (!statusData) {
        return errorResponse(`Backup ${backupId} not found`, 404);
    }

    if (statusData.phase === 'rtdb_complete') {
        // Run Step 2: Firestore
        const { executeStep2_Firestore } = await import('./backup/data-backup');
        ctx.waitUntil(
            executeStep2_Firestore(env, r2, backupId)
                .catch(err => console.error('[Step2] Error:', err))
        );
        return jsonResponse({ status: 'step2_started', backupId });
    }

    if (statusData.phase === 'firestore_complete') {
        // Run Step 3: Finalize
        const { executeStep3_Finalize } = await import('./backup/data-backup');
        ctx.waitUntil(
            executeStep3_Finalize(env, r2, backupId)
                .catch(err => console.error('[Step3] Error:', err))
        );
        return jsonResponse({ status: 'step3_started', backupId });
    }

    return jsonResponse({ status: statusData.phase, message: 'No action needed' });
}

async function handleBackupStatus(
    backupId: string,
    r2: BackupR2Client
): Promise<Response> {
    const status = await r2.getObjectAsJson<StatusTrackerState>(
        `backup_status_${backupId}.json`
    );
    if (!status) {
        return errorResponse('Backup not found', 404);
    }
    return jsonResponse(status);
}

async function handleBackupHistory(r2: BackupR2Client): Promise<Response> {
    const history = await r2.getObjectAsJson<unknown[]>('backup_history.json');
    return jsonResponse(history ?? []);
}

async function handleBackupDownload(
    backupId: string,
    r2: BackupR2Client
): Promise<Response> {
    const zipData = await r2.getObject(`backups/${backupId}.zip`);
    if (!zipData) {
        return errorResponse('Backup not found', 404);
    }
    return new Response(zipData, {
        status: 200,
        headers: {
            'Content-Type': 'application/zip',
            'Content-Disposition': `attachment; filename="${backupId}.zip"`,
            Vary: 'Origin',
        },
    });
}

async function handleBackupHealth(
    env: WorkerEnv,
    r2: BackupR2Client
): Promise<Response> {
    try {
        const { checkHealth } = await import('./backup/health');
        const health = await checkHealth(env, r2);
        return jsonResponse(health);
    } catch (err: unknown) {
        return jsonResponse({
            status: 'error',
            _debug: {
                error: err instanceof Error ? err.message : String(err),
                stack: err instanceof Error ? err.stack : undefined,
                hasEndpoint: !!env.BACKUP_R2_ENDPOINT,
                hasAccessKey: !!env.BACKUP_R2_ACCESS_KEY_ID,
                hasBucket: !!env.BACKUP_R2_BUCKET_NAME,
                hasSAKey: !!env.GOOGLE_SA_KEY,
                saKeyLength: env.GOOGLE_SA_KEY?.length ?? 0,
            },
        });
    }
}

async function handleMediaDelta(
    env: WorkerEnv,
    r2: BackupR2Client
): Promise<Response> {
    const { calculateMediaDelta } = await import('./backup/media-delta');
    const delta = await calculateMediaDelta(env, r2);
    return jsonResponse(delta);
}

async function handleMediaDownload(
    key: string,
    env: WorkerEnv
): Promise<Response> {
    if (!key) {
        return errorResponse('Missing "key" query parameter', 400);
    }

    const object = await env.PRIMARY_R2.get(key);
    if (!object) {
        return errorResponse('File not found', 404);
    }

    const headers = new Headers();
    headers.set('Vary', 'Origin');
    headers.set('Content-Type', object.httpMetadata?.contentType ?? 'application/octet-stream');
    headers.set('Content-Disposition', `attachment; filename="${key.split('/').pop()}"`);
    if (object.size) {
        headers.set('Content-Length', String(object.size));
    }

    return new Response(object.body, { status: 200, headers });
}

async function handleRestorePreview(
    body: { backupId: string },
    env: WorkerEnv,
    r2: BackupR2Client
): Promise<Response> {
    const { generateRestorePreview } = await import('./restore/restore-preview');
    const preview = await generateRestorePreview(env, body.backupId, r2);
    return jsonResponse(preview);
}

async function handleRestoreExecute(
    body: {
        backupId: string;
        scope: string[];
        mode: 'smart_auto' | 'per_entity';
        perEntityDecisions?: Record<string, 'skip' | 'overwrite' | 'duplicate'>;
        mergeFirestoreFromBackupId?: string;
    },
    env: WorkerEnv,
    r2: BackupR2Client,
    ctx: ExecutionContext
): Promise<Response> {
    const { executeRestore } = await import('./restore/restore-execute');
    const { StatusTracker } = await import('./backup/status-tracker');

    const tracker = new StatusTracker('restore');
    const restoreId = tracker.state.id;

    ctx.waitUntil(
        (async () => {
            try {
                await executeRestore(env, r2, body.backupId, {
                    scope: body.scope,
                    mode: body.mode,
                    perEntityDecisions: body.perEntityDecisions,
                    mergeFirestoreFromBackupId: body.mergeFirestoreFromBackupId,
                }, tracker);
            } catch (err: unknown) {
                const message = err instanceof Error ? err.message : 'Unknown error';
                tracker.fail(message);
            }
        })()
    );

    return jsonResponse({ restoreId });
}

async function handleRestoreStatus(
    restoreId: string,
    r2: BackupR2Client
): Promise<Response> {
    const status = await r2.getObjectAsJson<StatusTrackerState>(
        `restore_status_${restoreId}.json`
    );
    if (!status) {
        return errorResponse('Restore not found', 404);
    }
    return jsonResponse(status);
}

// ─── Main Router ───────────────────────────────────────────────────────

async function handleRequest(
    request: Request,
    env: WorkerEnv,
    ctx: ExecutionContext,
    correlation?: { readonly requestId: string; readonly cfRay?: string }
): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    // CORS preflight
    if (method === 'OPTIONS') {
        return corsPreflightResponse(request, env);
    }

    const disallowedOrigin = rejectDisallowedBackupOrigin(request, env);
    if (disallowedOrigin) {
        return disallowedOrigin;
    }

    if (method === 'POST' && path === '/api/reading-v2/submit') {
        return handleReadingV2Submit(request, env, correlation);
    }

    if (method === 'POST' && path === '/api/homework/assignments') {
        return handleCreateHomeworkAssignment(request, env);
    }

    if (method === 'POST' && path === '/api/homework/refresh-listening-v2-version') {
        return handleRefreshListeningV2HomeworkVersion(request, env);
    }

    const r2 = createR2Client(env);

    // Clear stale restore flag on every request (PRD §4.6, safety net)
    // Non-blocking: don't await — fire and forget
    clearStaleRestoreFlag(env).catch((err: unknown) =>
        console.warn('[Router] clearStaleRestoreFlag error (non-blocking):', err)
    );

    // ─── Route matching ─────────────────────────────────────────

    // All remaining /api/* routes require admin authentication
    if (path.startsWith('/api/')) {
        const authResult = await verifyAdminToken(
            request.headers.get('Authorization'),
            env
        );
        if (!authResult.valid) {
            return errorResponse(authResult.error ?? 'Unauthorized', 403);
        }
    }

    // POST /api/backup/trigger
    if (method === 'POST' && path === '/api/backup/trigger') {
        return handleBackupTrigger(env, r2, ctx);
    }

    // POST /api/backup/continue/:backupId — client triggers next step
    if (method === 'POST' && path.startsWith('/api/backup/continue/')) {
        const backupId = path.slice('/api/backup/continue/'.length);
        return handleBackupContinue(backupId, env, r2, ctx);
    }

    // GET /api/backup/status/:backupId
    if (method === 'GET' && path.startsWith('/api/backup/status/')) {
        const backupId = path.slice('/api/backup/status/'.length);
        return handleBackupStatus(backupId, r2);
    }

    // GET /api/backup/history
    if (method === 'GET' && path === '/api/backup/history') {
        return handleBackupHistory(r2);
    }

    // GET /api/backup/download/:backupId
    if (method === 'GET' && path.startsWith('/api/backup/download/')) {
        const backupId = path.slice('/api/backup/download/'.length);
        return handleBackupDownload(backupId, r2);
    }

    // GET /api/backup/health
    if (method === 'GET' && path === '/api/backup/health') {
        return handleBackupHealth(env, r2);
    }

    // POST /api/backup/unlock — Force release stale lock
    if (method === 'POST' && path === '/api/backup/unlock') {
        const { releaseLock } = await import('./backup/backup-lock');
        await releaseLock(r2);
        return jsonResponse({ status: 'ok', message: 'Lock released' });
    }

    // POST /api/backup/media/delta
    if (method === 'POST' && path === '/api/backup/media/delta') {
        return handleMediaDelta(env, r2);
    }

    // GET /api/backup/media/download?key=...
    if (method === 'GET' && path === '/api/backup/media/download') {
        const key = url.searchParams.get('key') ?? '';
        return handleMediaDownload(key, env);
    }

    // POST /api/restore/preview
    if (method === 'POST' && path === '/api/restore/preview') {
        const body = await request.json();
        return handleRestorePreview(body as { backupId: string }, env, r2);
    }

    // POST /api/restore/execute
    if (method === 'POST' && path === '/api/restore/execute') {
        const body = await request.json();
        return handleRestoreExecute(body as Parameters<typeof handleRestoreExecute>[0], env, r2, ctx);
    }

    // GET /api/restore/status/:restoreId
    if (method === 'GET' && path.startsWith('/api/restore/status/')) {
        const restoreId = path.slice('/api/restore/status/'.length);
        return handleRestoreStatus(restoreId, r2);
    }

    return errorResponse('Not found', 404);
}

function classifyRouteAction(method: string, pathname: string): string {
    if (method === 'OPTIONS') return 'cors_preflight';
    if (method === 'POST' && pathname === '/api/reading-v2/submit') return 'reading_v2.submit';
    if (method === 'POST' && pathname === '/api/homework/assignments') return 'homework.create_assignment';
    if (method === 'POST' && pathname === '/api/homework/refresh-listening-v2-version') return 'homework.refresh_listening_v2';
    if (method === 'POST' && pathname === '/api/backup/trigger') return 'backup.trigger';
    if (method === 'POST' && pathname.startsWith('/api/backup/continue/')) return 'backup.continue';
    if (method === 'GET' && pathname.startsWith('/api/backup/status/')) return 'backup.status';
    if (method === 'GET' && pathname === '/api/backup/history') return 'backup.history';
    if (method === 'GET' && pathname.startsWith('/api/backup/download/')) return 'backup.download';
    if (method === 'GET' && pathname === '/api/backup/health') return 'backup.health';
    if (method === 'POST' && pathname === '/api/backup/unlock') return 'backup.unlock';
    if (method === 'POST' && pathname === '/api/backup/media/delta') return 'backup.media_delta';
    if (method === 'GET' && pathname === '/api/backup/media/download') return 'backup.media_download';
    if (method === 'POST' && pathname === '/api/restore/preview') return 'restore.preview';
    if (method === 'POST' && pathname === '/api/restore/execute') return 'restore.execute';
    if (method === 'GET' && pathname.startsWith('/api/restore/status/')) return 'restore.status';
    return 'http.not_found';
}

function withRequestIdHeader(response: Response, requestId: string): Response {
    const headers = new Headers(response.headers);
    headers.set('X-Request-Id', requestId);
    return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
    });
}

// ─── Worker Export ─────────────────────────────────────────────────────

export default {
    async fetch(
        request: Request,
        env: WorkerEnv,
        ctx: ExecutionContext
    ): Promise<Response> {
        const startedAt = Date.now();
        const correlation = extractRequestCorrelation(request);
        const url = new URL(request.url);
        const action = classifyRouteAction(request.method, url.pathname);
        const environment = resolveWorkerEnvironment(env);

        try {
            const response = await handleRequest(request, env, ctx, correlation);
            const finalResponse = request.method === 'OPTIONS'
                ? withRequestIdHeader(response, correlation.requestId)
                : withRequestIdHeader(withBackupCorsHeaders(response, request, env), correlation.requestId);
            emitWorkerStructuredLog({
                service: 'r2-backup-worker',
                environment,
                requestId: correlation.requestId,
                cfRay: correlation.cfRay,
                action,
                outcome: finalResponse.status >= 500
                    ? 'failure'
                    : finalResponse.status >= 400
                        ? 'rejected'
                        : 'success',
                status: finalResponse.status,
                durationMs: Math.max(0, Date.now() - startedAt),
                errorCode: finalResponse.status >= 400 ? `http_${finalResponse.status}` : undefined,
            });
            return finalResponse;
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : 'Internal server error';
            emitWorkerStructuredLog({
                service: 'r2-backup-worker',
                environment,
                requestId: correlation.requestId,
                cfRay: correlation.cfRay,
                action,
                outcome: 'failure',
                status: 500,
                durationMs: Math.max(0, Date.now() - startedAt),
                errorCode: 'unhandled_exception',
            });
            return withRequestIdHeader(
                withBackupCorsHeaders(errorResponse(message, 500), request, env),
                correlation.requestId
            );
        }
    },

    async scheduled(
        event: ScheduledEvent,
        env: WorkerEnv,
        ctx: ExecutionContext
    ): Promise<void> {
        // Auto-backup with retry logic (PRD §4.10) — implemented in Task 2.6
        const { runAutoBackup } = await import('./backup/auto-backup');
        ctx.waitUntil(runAutoBackup(env));
    },
};
