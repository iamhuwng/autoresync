import type { WorkerEnv } from '../types';
import { verifyFirebaseToken } from '../auth/firebase-auth';
import { getFirebaseAccessToken } from '../auth/google-oauth';
import {
    computeActorHash,
    emitWorkerStructuredLog,
    extractRequestCorrelation,
    getTelemetryHmacSecret,
    resolveWorkerEnvironment,
} from '../utils/structured-logger';
import {
    decodeFirestoreDocument,
    isReadingPassageSetSubmit,
    loadReadingPassageSetRecords,
    loadStandardReadingV2Records,
    type ReadingV2LoaderSource,
} from '../../../shared/reading-v2/index';
import {
    buildReadingV2TrustedSubmissionPlan,
    getMaterialIdFromRequest,
    parseReadingV2TrustedSubmissionRequest,
    sanitizeRtdbValue,
    type ReadingV2SubmitAuthContext,
    type ReadingV2SubmitLoadedRecords,
} from '../../../functions/src/readingV2SubmitCore';

const MAX_SUBMISSION_BODY_BYTES = 512 * 1024;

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
    return jsonResponse({ error: message, message }, status);
}

function encodeRtdbPath(path: string): string {
    return path
        .split('/')
        .filter((part) => part.length > 0)
        .map((part) => encodeURIComponent(part))
        .join('/');
}

function rtdbUrl(env: WorkerEnv, path: string): string {
    const baseUrl = env.FIREBASE_DB_URL.replace(/\/$/, '');
    const encodedPath = encodeRtdbPath(path);
    return encodedPath ? `${baseUrl}/${encodedPath}.json` : `${baseUrl}/.json`;
}

function firestoreUrl(env: WorkerEnv, documentPath: string): string {
    const encodedPath = documentPath
        .split('/')
        .filter((part) => part.length > 0)
        .map((part) => encodeURIComponent(part))
        .join('/');
    const emulatorHost = (env as unknown as Record<string, string | undefined>).FIRESTORE_EMULATOR_URL
        ?? ((env as unknown as Record<string, string | undefined>).FIRESTORE_EMULATOR_HOST
            ? `http://${(env as unknown as Record<string, string>).FIRESTORE_EMULATOR_HOST}`
            : null);
    const origin = emulatorHost ? emulatorHost.replace(/\/+$/u, '') : 'https://firestore.googleapis.com';
    return `${origin}/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/databases/(default)/documents/${encodedPath}`;
}

function parseJsonBody(text: string): unknown {
    if (!text.trim()) {
        return null;
    }

    try {
        return JSON.parse(text);
    } catch {
        return text;
    }
}

function firebaseErrorMessage(body: unknown): string {
    if (body && typeof body === 'object' && 'error' in body) {
        return String((body as { error?: unknown }).error);
    }

    return String(body ?? 'Unknown Firebase REST error');
}

const isRecord = (value: unknown): value is Record<string, any> =>
    Boolean(value && typeof value === 'object' && !Array.isArray(value));

async function firebaseRequest<T>(input: {
    env: WorkerEnv;
    accessToken: string;
    method: 'GET' | 'PUT' | 'PATCH';
    path: string;
    body?: unknown;
}): Promise<T> {
    const headers = new Headers({
        Authorization: `Bearer ${input.accessToken}`,
    });

    if (input.body !== undefined) {
        headers.set('Content-Type', 'application/json');
    }

    const response = await fetch(rtdbUrl(input.env, input.path), {
        method: input.method,
        headers,
        body: input.body !== undefined ? JSON.stringify(input.body) : undefined,
    });
    const text = await response.text();
    const body = parseJsonBody(text);

    if (!response.ok) {
        throw new Error(
            `Firebase RTDB ${input.method} ${input.path || '/'} failed (${response.status}): ${firebaseErrorMessage(body)}`
        );
    }

    return body as T;
}

const loadRtdb = async <T>(
    env: WorkerEnv,
    accessToken: string,
    path: string
): Promise<T | null> =>
    firebaseRequest<T | null>({
        env,
        accessToken,
        method: 'GET',
        path,
    });

const loadFirestoreDoc = async <T>(
    env: WorkerEnv,
    accessToken: string,
    path: string
): Promise<T | null> => {
    const response = await fetch(firestoreUrl(env, path), {
        method: 'GET',
        headers: {
            Authorization: `Bearer ${accessToken}`,
        },
    });
    const text = await response.text();
    const body = parseJsonBody(text);

    if (response.status === 404) {
        return null;
    }

    if (!response.ok) {
        throw new Error(
            `Firestore GET ${path} failed (${response.status}): ${firebaseErrorMessage(body)}`
        );
    }

    if (!isRecord(body) || !isRecord(body.fields)) {
        return null;
    }

    return decodeFirestoreDocument<T>(body);
};

const setRtdb = async (
    env: WorkerEnv,
    accessToken: string,
    path: string,
    value: unknown
): Promise<void> => {
    await firebaseRequest<unknown>({
        env,
        accessToken,
        method: 'PUT',
        path,
        body: value,
    });
};

const updateRtdbRoot = async (
    env: WorkerEnv,
    accessToken: string,
    updates: Record<string, unknown>
): Promise<void> => {
    await firebaseRequest<unknown>({
        env,
        accessToken,
        method: 'PATCH',
        path: '',
        body: updates,
    });
};

const classifySubmissionError = (message: string): number => {
    if (
        message.includes('not found') ||
        message.includes('could not load')
    ) {
        return 404;
    }

    if (message.includes('does not match')) {
        return 409;
    }

    if (
        message.includes('missing') ||
        message.includes('requires') ||
        message.includes('must be') ||
        message.includes('unsupported') ||
        message.includes('binding')
    ) {
        return 400;
    }

    return 500;
};

const classifySubmissionErrorCode = (status: number): string => {
    if (status === 404) return 'submission_resource_not_found';
    if (status === 409) return 'submission_conflict';
    if (status === 400) return 'invalid_submission';
    return 'submission_failed';
};

export async function handleReadingV2Submit(
    request: Request,
    env: WorkerEnv,
    providedCorrelation?: { readonly requestId: string; readonly cfRay?: string }
): Promise<Response> {
    const startedAt = Date.now();
    const correlation = providedCorrelation ?? extractRequestCorrelation(request);
    const environment = resolveWorkerEnvironment(env);
    let actorHash: string | undefined;

    const logOutcome = (status: number, errorCode?: string): void => {
        emitWorkerStructuredLog({
            service: 'r2-backup-worker',
            environment,
            requestId: correlation.requestId,
            cfRay: correlation.cfRay,
            actorHash,
            action: 'attempt_submit',
            outcome: status >= 500 ? 'failure' : status >= 400 ? 'rejected' : 'success',
            status,
            durationMs: Math.max(0, Date.now() - startedAt),
            errorCode,
        });
    };

    const contentLengthHeader = request.headers.get('Content-Length');
    const contentLength = contentLengthHeader ? Number(contentLengthHeader) : 0;

    if (Number.isFinite(contentLength) && contentLength > MAX_SUBMISSION_BODY_BYTES) {
        logOutcome(413, 'payload_too_large');
        return errorResponse('Reading V2 submission payload is too large.', 413);
    }

    const auth = await verifyFirebaseToken(request.headers.get('Authorization'), env);
    if (!auth.valid || !auth.uid) {
        logOutcome(403, 'unauthorized');
        return errorResponse(auth.error ?? 'Unauthorized', 403);
    }

    actorHash = await computeActorHash(auth.uid, getTelemetryHmacSecret(env));

    try {
        const body = await request.json();
        const submission = parseReadingV2TrustedSubmissionRequest(body);
        const materialId = getMaterialIdFromRequest(submission);
        const homeworkId = submission.context?.surface === 'homework' ? submission.context.homeworkId : undefined;
        if (submission.context?.surface === 'homework' && (!homeworkId || !/^[A-Za-z0-9_-]{1,128}$/.test(homeworkId))) {
            logOutcome(400, 'invalid_homework_id');
            return errorResponse('Reading V2 homework submission requires a valid homeworkId.', 400);
        }
        const accessToken = await getFirebaseAccessToken(env.GOOGLE_SA_KEY);
        const restoring = await loadRtdb<unknown>(env, accessToken, 'system_flags/restore_in_progress');
        if (restoring === true || (isRecord(restoring) && (restoring.active === true || restoring.inProgress === true))) {
            logOutcome(503, 'restore_in_progress');
            return errorResponse('Submissions are temporarily paused during system restore.', 503);
        }
        const submittedAt = new Date();
        const sessionPath = submission.context?.sessionCode
            ? `game_sessions/${submission.context.sessionCode}`
            : null;
        const loaderSource: ReadingV2LoaderSource = {
            loadRtdb: <T>(path: string) => loadRtdb<T>(env, accessToken, path),
            loadFirestoreDoc: <T>(path: string) => loadFirestoreDoc<T>(env, accessToken, path),
        };
        const trustedRecordsPromise = isReadingPassageSetSubmit(submission, materialId)
            ? loadReadingPassageSetRecords({
                source: loaderSource,
                request: submission,
                materialId,
                snapshotVersionId: submission.sourceSnapshotVersionId,
                generatedAt: submittedAt.toISOString(),
            })
            : loadStandardReadingV2Records({
                source: loaderSource,
                materialId,
                snapshotVersionId: submission.sourceSnapshotVersionId,
                generatedAt: submittedAt.toISOString(),
            });

        const [records, session, studentProfile, homework] = await Promise.all([
            trustedRecordsPromise,
            sessionPath ? loadRtdb<Record<string, any>>(env, accessToken, sessionPath) : Promise.resolve(null),
            loadRtdb<Record<string, any>>(env, accessToken, `users/${auth.uid}`),
            homeworkId && !isReadingPassageSetSubmit(submission, materialId)
                ? loadFirestoreDoc<Record<string, any>>(env, accessToken, `homework_assignments/${homeworkId}`)
                : Promise.resolve(null),
        ]);

        if (!records.snapshot || Object.keys(records.snapshot).length === 0) {
            logOutcome(404, 'snapshot_not_found');
            return errorResponse('Reading V2 published snapshot was not found.', 404);
        }

        if (!records.reviewProjection || Object.keys(records.reviewProjection).length === 0) {
            logOutcome(404, 'review_projection_not_found');
            return errorResponse('Reading V2 review projection was not found.', 404);
        }

        const authContext: ReadingV2SubmitAuthContext = {
            uid: auth.uid,
            name: auth.name,
            email: auth.email,
        };
        const loadedRecords: ReadingV2SubmitLoadedRecords = {
            ...records,
            session,
            studentProfile,
            homework: records.homework ?? (homework ? { ...homework, id: homework.id ?? homeworkId } : null),
        };
        const plan = buildReadingV2TrustedSubmissionPlan({
            request: submission,
            auth: authContext,
            records: loadedRecords,
            identity: {
                resultId: `reading-v2-result-${crypto.randomUUID()}`,
                attemptId: `reading-v2-attempt-${crypto.randomUUID()}`,
                submittedAtIso: submittedAt.toISOString(),
                submittedAtMs: submittedAt.getTime(),
            },
        });

        await setRtdb(env, accessToken, plan.canonicalResultPath, sanitizeRtdbValue(plan.savedResult));

        if (Object.keys(plan.secondaryUpdates).length > 0) {
            await updateRtdbRoot(env, accessToken, sanitizeRtdbValue(plan.secondaryUpdates));
        }

        logOutcome(200);
        return jsonResponse(plan.response);
    } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Reading V2 trusted submission failed.';
        const status = classifySubmissionError(message);
        logOutcome(status, classifySubmissionErrorCode(status));
        return errorResponse(
            status === 500 ? 'Reading V2 trusted submission failed.' : message,
            status
        );
    }
}
