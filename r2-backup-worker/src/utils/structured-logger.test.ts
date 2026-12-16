import { describe, expect, it, vi } from 'vitest';
import {
    buildCorsHeaders,
    corsPreflightResponse,
    withBackupCorsHeaders,
} from './cors';
import {
    computeActorHash,
    emitWorkerStructuredLog,
    extractRequestCorrelation,
    resolveWorkerEnvironment,
    scrubStructuredLogText,
} from './structured-logger';
import worker from '../index';
import type { WorkerEnv } from '../types';

const parseAllowHeaders = (raw: string | null | undefined): Set<string> =>
    new Set(
        (raw ?? '')
            .split(',')
            .map((header) => header.trim().toLowerCase())
            .filter(Boolean)
    );

const sha256Hex = async (input: string): Promise<string> => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
};

const makeEnv = (): WorkerEnv => ({
    PRIMARY_R2: {} as R2Bucket,
    FIREBASE_PROJECT_ID: 'temp-a1437',
    FIREBASE_DB_URL: 'https://temp-a1437-default-rtdb.firebaseio.com',
    BACKUP_RETENTION_COUNT: '10',
    MEDIA_CHECKPOINT_INTERVAL: '6',
    ADMIN_UID: 'admin-uid',
    GOOGLE_SA_KEY: '{}',
    BACKUP_R2_ACCESS_KEY_ID: 'key',
    BACKUP_R2_SECRET_ACCESS_KEY: 'secret',
    BACKUP_R2_BUCKET_NAME: 'backup-bucket',
    BACKUP_R2_ENDPOINT: 'https://r2.example.test',
});

describe('r2-backup-worker structured logger & CORS correlation contract', () => {
    it('extracts valid X-Request-Id and cf-ray headers and falls back to UUID on invalid input', () => {
        const validReq = new Request('https://r2-backup-worker.test/api/backup/health', {
            headers: {
                'X-Request-Id': 'req_abc-123.45:67',
                'cf-ray': '8f1234567890abcd-SGN',
            },
        });
        expect(extractRequestCorrelation(validReq)).toEqual({
            requestId: 'req_abc-123.45:67',
            cfRay: '8f1234567890abcd-SGN',
        });

        const invalidReq = new Request('https://r2-backup-worker.test/api/backup/health', {
            headers: {
                'X-Request-Id': 'invalid header with spaces & <script>',
                'cf-ray': 'bad ray value',
            },
        });
        const fallback = extractRequestCorrelation(invalidReq);
        expect(fallback.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu);
        expect(fallback.cfRay).toBeUndefined();
    });

    it('computes server-side keyed HMAC-SHA256 actorHash and never leaks raw UIDs or unsalted SHA-256', async () => {
        const uid = 'student-uid-secret-99';
        const unsalted = (await sha256Hex(uid)).slice(0, 24);

        const hashA1 = await computeActorHash(uid, 'rotation-secret-a');
        const hashA2 = await computeActorHash(uid, 'rotation-secret-a');
        const hashB = await computeActorHash(uid, 'rotation-secret-b');

        expect(hashA1).toMatch(/^hmac_[0-9a-f]{24}$/u);
        expect(hashA1).toBe(hashA2);
        expect(hashA1).not.toBe(hashB);
        expect(hashA1).not.toContain(uid);
        expect(hashA1).not.toContain(unsalted);

        const ephemeralHash = await computeActorHash(uid, undefined);
        expect(ephemeralHash).toMatch(/^ephemeral:[0-9a-f]{24}$/u);
        expect(ephemeralHash).not.toContain(uid);
        expect(ephemeralHash).not.toContain(unsalted);
        expect(await computeActorHash('   ', 'rotation-secret-a')).toBeUndefined();
        expect(await computeActorHash(null, 'rotation-secret-a')).toBeUndefined();
    });

    it('routes failure logs to error sink, scrubs PII/tokens, and drops non-HMAC actorHash values', async () => {
        const logs: string[] = [];
        const errors: string[] = [];
        const sink = {
            log: (line: string) => logs.push(line),
            error: (line: string) => errors.push(line),
        };
        const actorHash = await computeActorHash('uid-12345', 'test-hmac-secret');

        emitWorkerStructuredLog({
            service: 'r2-backup-worker',
            environment: resolveWorkerEnvironment({ FIREBASE_PROJECT_ID: 'temp-a1437' }),
            requestId: 'req-ok-1',
            cfRay: 'ray-1-SGN',
            actorHash,
            action: 'attempt_submit',
            outcome: 'success',
            status: 200,
            durationMs: 42.7,
        }, sink);

        expect(logs).toHaveLength(1);
        expect(errors).toHaveLength(0);
        const successPayload = JSON.parse(logs[0]);
        expect(successPayload).toMatchObject({
            schemaVersion: 1,
            service: 'r2-backup-worker',
            environment: 'production',
            requestId: 'req-ok-1',
            cfRay: 'ray-1-SGN',
            actorHash,
            action: 'attempt_submit',
            outcome: 'success',
            status: 200,
            durationMs: 43,
        });

        emitWorkerStructuredLog({
            service: 'r2-backup-worker',
            environment: resolveWorkerEnvironment({ FIREBASE_PROJECT_ID: 'luyentap-pdf-qa-20261021' }),
            requestId: 'req-err-1',
            actorHash: 'raw-firebase-uid-must-be-dropped',
            action: 'attempt_submit',
            outcome: 'failure',
            status: 500,
            durationMs: -5,
            errorCode: 'failed for student@example.com with Bearer secretToken123 and eyJhbGciOiJIUzI1NiJ9.eyJ1aWQiOiIxMjMifQ.sig_123456789?auth=topsecret',
        }, sink);

        expect(errors).toHaveLength(1);
        const failurePayload = JSON.parse(errors[0]);
        expect(failurePayload.actorHash).toBeUndefined();
        expect(failurePayload.environment).toBe('spare');
        expect(failurePayload.durationMs).toBe(0);
        expect(failurePayload.errorCode).not.toContain('student@example.com');
        expect(failurePayload.errorCode).not.toContain('secretToken123');
        expect(failurePayload.errorCode).not.toContain('eyJhbGciOiJIUzI1NiJ9');
        expect(failurePayload.errorCode).not.toContain('topsecret');
        expect(scrubStructuredLogText('ok_code')).toBe('ok_code');
    });

    it('allows X-Request-Id in both preflight and actual CORS headers and logs live worker requests', async () => {
        const preflightReq = new Request('https://r2-backup-worker.test/api/backup/health', {
            method: 'OPTIONS',
            headers: {
                Origin: 'https://kahut1.web.app',
                'Access-Control-Request-Method': 'POST',
                'Access-Control-Request-Headers': 'authorization, content-type, x-request-id',
                'X-Request-Id': 'req-preflight-1',
                'cf-ray': 'ray-preflight-SGN',
            },
        });

        const builtHeaders = buildCorsHeaders(preflightReq);
        expect(parseAllowHeaders(builtHeaders['Access-Control-Allow-Headers']).has('x-request-id')).toBe(true);

        const preflightRes = corsPreflightResponse(preflightReq);
        expect(preflightRes.status).toBe(204);
        expect(parseAllowHeaders(preflightRes.headers.get('Access-Control-Allow-Headers')).has('x-request-id')).toBe(true);

        const actualRes = withBackupCorsHeaders(
            new Response(JSON.stringify({ ok: true }), { status: 200 }),
            new Request('https://r2-backup-worker.test/api/backup/health', {
                headers: { Origin: 'https://kahut1.web.app' },
            })
        );
        expect(parseAllowHeaders(actualRes.headers.get('Access-Control-Allow-Headers')).has('x-request-id')).toBe(true);

        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        try {
            const ctx = {
                waitUntil: vi.fn(),
                passThroughOnException: vi.fn(),
            } as unknown as ExecutionContext;
            const livePreflight = await worker.fetch(preflightReq, makeEnv(), ctx);
            expect(livePreflight.status).toBe(204);
            expect(livePreflight.headers.get('X-Request-Id')).toBe('req-preflight-1');
            expect(parseAllowHeaders(livePreflight.headers.get('Access-Control-Allow-Headers')).has('x-request-id')).toBe(true);
            const structuredLines = logSpy.mock.calls
                .map((args) => args[0])
                .filter((line): line is string => typeof line === 'string' && line.startsWith('{'));
            expect(structuredLines.length).toBeGreaterThanOrEqual(1);
            const parsed = JSON.parse(structuredLines[structuredLines.length - 1]);
            expect(parsed).toMatchObject({
                schemaVersion: 1,
                service: 'r2-backup-worker',
                requestId: 'req-preflight-1',
                cfRay: 'ray-preflight-SGN',
                action: 'cors_preflight',
                outcome: 'success',
                status: 204,
            });
        } finally {
            logSpy.mockRestore();
        }
    });
});
