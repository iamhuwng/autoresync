import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkerEnv } from '../types';
import { handleRefreshListeningV2HomeworkVersion } from './refresh-listening-v2';

vi.mock('../auth/firebase-auth', () => ({
    isLocalHomeworkEmulator: (env: WorkerEnv) => env.LOCAL_EMULATOR_AUTH === 'true',
    verifyFirebaseToken: vi.fn(async (header: string | null) => {
        if (!header || !header.startsWith('Bearer ')) {
            return { valid: false, error: 'Missing token' };
        }
        return { valid: true, uid: header.replace('Bearer ', '').trim() };
    }),
}));

vi.mock('../auth/google-oauth', () => ({
    getFirebaseAccessToken: vi.fn(async () => 'sa-token'),
}));

function makeEnv(): WorkerEnv {
    return {
        FIREBASE_PROJECT_ID: 'demo-luyentap-local',
        FIREBASE_DB_URL: 'http://localhost:9000?ns=demo-luyentap-local',
        LOCAL_EMULATOR_AUTH: 'true',
        FIRESTORE_EMULATOR_HOST: 'localhost:8080',
    } as unknown as WorkerEnv;
}

function makeHomeworkDoc(overrides?: { started?: number; version?: string; updateTime?: string }) {
    return {
        updateTime: overrides?.updateTime ?? '2026-12-05T10:00:00.000Z',
        fields: {
            id: { stringValue: 'hw_m6_1' },
            createdBy: { stringValue: 'teacher_1' },
            createdAt: { integerValue: '1000' },
            materialId: { stringValue: 'part_1' },
            materialTitle: { stringValue: 'Part 1 Old' },
            archived: { booleanValue: false },
            stats: { mapValue: { fields: { started: { integerValue: String(overrides?.started ?? 0) }, totalAssigned: { integerValue: '1' } } } },
            target: { mapValue: { fields: { type: { stringValue: 'students' }, studentIds: { arrayValue: { values: [{ stringValue: 'student_1' }] } } } } },
            contentRef: {
                mapValue: {
                    fields: {
                        contentKind: { stringValue: 'ielts_listening' },
                        contentId: { stringValue: 'part_1' },
                        version: { stringValue: overrides?.version ?? 'part_1_v1' },
                        source: { stringValue: 'listening-v2' },
                        title: { stringValue: 'Part 1 Old' },
                    },
                },
            },
        },
    };
}

const originalFetch = globalThis.fetch;

afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.clearAllMocks();
});

describe('POST /api/homework/refresh-listening-v2-version', () => {
    it('stages version-keyed grants + R2/B2 retention before Firestore commit without clobbering oldVersionId grant', async () => {
        const rtdbPatches: Array<{ body: Record<string, unknown> }> = [];
        let commitPayload: Record<string, unknown> | null = null;

        globalThis.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
            const url = String(input);
            const method = init?.method ?? 'GET';
            if (url.includes('/users/teacher_1.json')) {
                return new Response(JSON.stringify({ role: 'teacher' }), { status: 200 });
            }
            if (url.includes('/homework_assignments/hw_m6_1') && method === 'GET') {
                return new Response(JSON.stringify(makeHomeworkDoc()), { status: 200 });
            }
            if (url.includes(':runQuery')) {
                return new Response(JSON.stringify([{ readTime: '2026-12-05T10:00:00Z' }]), { status: 200 });
            }
            if (url.includes('/listening_v2/material_metadata/part_1.json')) {
                return new Response(JSON.stringify({
                    engine: 'listening-v2',
                    testId: 'part_1',
                    ownerId: 'teacher_1',
                    state: 'published',
                    visibility: 'public',
                    latestVersionId: 'part_1_v2',
                    title: 'Part 1 New',
                }), { status: 200 });
            }
            if (url.includes('/listening_v2/versions/part_1_v2.json')) {
                return new Response(JSON.stringify({
                    versionId: 'part_1_v2',
                    testId: 'part_1',
                    ownerId: 'teacher_1',
                    publishedVisibility: 'public',
                    document: {
                        title: 'Part 1 New',
                        parts: [
                            { partNumber: 1, audio: { assetId: 'r2_asset_1' } },
                            { partNumber: 2, audio: { externalAudio: { assetId: 'b2_asset_2', scope: 'section' } } },
                        ],
                    },
                }), { status: 200 });
            }
            if (url.includes('/listening_v2/projections/student_safe/part_1_v2.json')) {
                return new Response(JSON.stringify({
                    engine: 'listening-v2',
                    versionId: 'part_1_v2',
                    testId: 'part_1',
                }), { status: 200 });
            }
            if (url.includes('/homework_test_access/part_1/student_1/hw_m6_1.json') && method === 'GET') {
                return new Response(JSON.stringify({
                    contentKind: 'ielts_listening',
                    versionId: 'part_1_v1',
                    teacherId: 'teacher_1',
                    createdAt: 1000,
                    assetIds: ['r2_old_1'],
                }), { status: 200 });
            }
            if (method === 'PATCH') {
                rtdbPatches.push({ body: JSON.parse(String(init?.body ?? '{}')) });
                return new Response(JSON.stringify({}), { status: 200 });
            }
            if (url.includes(':commit')) {
                commitPayload = JSON.parse(String(init?.body ?? '{}'));
                return new Response(JSON.stringify({ writeResults: [{}] }), { status: 200 });
            }
            return new Response('not found', { status: 404 });
        }) as unknown as typeof fetch;

        const req = new Request('https://backup.test/api/homework/refresh-listening-v2-version', {
            method: 'POST',
            headers: { Authorization: 'Bearer teacher_1', 'Content-Type': 'application/json' },
            body: JSON.stringify({ assignmentId: 'hw_m6_1', newVersionId: 'part_1_v2' }),
        });

        const res = await handleRefreshListeningV2HomeworkVersion(req, makeEnv(), 5000);
        expect(res.status).toBe(200);
        const json = await res.json() as Record<string, unknown>;
        expect(json.ok).toBe(true);
        expect(json.versionId).toBe('part_1_v2');

        // First PATCH stages retention + version-keyed grant ONLY (does NOT overwrite top-level versionId)
        expect(rtdbPatches.length).toBe(2);
        const firstPatch = rtdbPatches[0]!.body;
        expect(firstPatch['media_assets/r2_asset_1/references/assignments/hw_m6_1']).toBe(true);
        expect(firstPatch['media_assets/b2_asset_2/references/assignments/hw_m6_1']).toBe(true);
        expect(firstPatch['homework_test_access/part_1/student_1/hw_1/versionId']).toBeUndefined();
        expect(firstPatch['homework_test_access/part_1/student_1/hw_m6_1/versions/part_1_v2']).toEqual({
            contentKind: 'ielts_listening',
            versionId: 'part_1_v2',
            teacherId: 'teacher_1',
            createdAt: 1000,
            publicAudioEligible: true,
            assetIds: ['r2_asset_1', 'b2_asset_2'],
        });

        // Firestore commit includes currentDocument.updateTime fence
        expect(commitPayload).toBeTruthy();
        const writes = (commitPayload as { writes: Array<{ currentDocument?: { updateTime?: string } }> }).writes;
        expect(writes[0]?.currentDocument?.updateTime).toBe('2026-12-05T10:00:00.000Z');
    });

    it('returns 409 already_started when student start wins the Firestore updateTime race and leaves oldVersionId grant intact', async () => {
        const rtdbPatches: Array<Record<string, unknown>> = [];
        globalThis.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
            const url = String(input);
            const method = init?.method ?? 'GET';
            if (url.includes('/users/teacher_1.json')) return new Response(JSON.stringify({ role: 'teacher' }), { status: 200 });
            if (url.includes('/homework_assignments/hw_m6_1') && method === 'GET') {
                return new Response(JSON.stringify(makeHomeworkDoc()), { status: 200 });
            }
            if (url.includes(':runQuery')) return new Response(JSON.stringify([]), { status: 200 });
            if (url.includes('/listening_v2/material_metadata/part_1.json')) {
                return new Response(JSON.stringify({
                    engine: 'listening-v2', testId: 'part_1', ownerId: 'teacher_1', state: 'published', visibility: 'private', latestVersionId: 'part_1_v2',
                }), { status: 200 });
            }
            if (url.includes('/listening_v2/versions/part_1_v2.json')) {
                return new Response(JSON.stringify({
                    versionId: 'part_1_v2', testId: 'part_1', ownerId: 'teacher_1', document: { title: 'Part 1 v2', parts: [] },
                }), { status: 200 });
            }
            if (url.includes('/listening_v2/projections/student_safe/part_1_v2.json')) {
                return new Response(JSON.stringify({ engine: 'listening-v2', versionId: 'part_1_v2', testId: 'part_1' }), { status: 200 });
            }
            if (url.includes('/homework_test_access/part_1/student_1/hw_m6_1.json') && method === 'GET') {
                return new Response(JSON.stringify({
                    contentKind: 'ielts_listening', versionId: 'part_1_v1', teacherId: 'teacher_1', createdAt: 1000,
                }), { status: 200 });
            }
            if (method === 'PATCH') {
                rtdbPatches.push(JSON.parse(String(init?.body ?? '{}')));
                return new Response(JSON.stringify({}), { status: 200 });
            }
            if (url.includes(':commit')) {
                return new Response(JSON.stringify({ error: { status: 'FAILED_PRECONDITION' } }), { status: 412 });
            }
            return new Response('not found', { status: 404 });
        }) as unknown as typeof fetch;

        const req = new Request('https://backup.test/api/homework/refresh-listening-v2-version', {
            method: 'POST',
            headers: { Authorization: 'Bearer teacher_1', 'Content-Type': 'application/json' },
            body: JSON.stringify({ assignmentId: 'hw_m6_1', newVersionId: 'part_1_v2' }),
        });

        const res = await handleRefreshListeningV2HomeworkVersion(req, makeEnv(), 5000);
        expect(res.status).toBe(409);
        const body = await res.json() as Record<string, unknown>;
        expect(body.error).toBe('already_started');
        // Only the additive version-staged patch ran; top-level grant was NEVER overwritten!
        expect(rtdbPatches.length).toBe(1);
        expect(rtdbPatches[0]!['homework_test_access/part_1/student_1/hw_m6_1/versionId']).toBeUndefined();
        // Unmanaged audio (empty assetIds) omitted cleanly on staged grant
        const staged = rtdbPatches[0]!['homework_test_access/part_1/student_1/hw_m6_1/versions/part_1_v2'] as Record<string, unknown>;
        expect(staged.assetIds).toBeUndefined();
    });

    it('rejects refresh immediately with 409 already_started when stats.started > 0', async () => {
        globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
            const url = String(input);
            if (url.includes('/users/teacher_1.json')) return new Response(JSON.stringify({ role: 'teacher' }), { status: 200 });
            if (url.includes('/homework_assignments/hw_m6_1')) {
                return new Response(JSON.stringify(makeHomeworkDoc({ started: 1 })), { status: 200 });
            }
            if (url.includes(':runQuery')) return new Response(JSON.stringify([]), { status: 200 });
            return new Response('not found', { status: 404 });
        }) as unknown as typeof fetch;

        const req = new Request('https://backup.test/api/homework/refresh-listening-v2-version', {
            method: 'POST',
            headers: { Authorization: 'Bearer teacher_1', 'Content-Type': 'application/json' },
            body: JSON.stringify({ assignmentId: 'hw_m6_1', newVersionId: 'part_1_v2' }),
        });

        const res = await handleRefreshListeningV2HomeworkVersion(req, makeEnv(), 5000);
        expect(res.status).toBe(409);
    });

    it('rejects stale refresh with 409 version_conflict when expectedOldVersionId no longer matches', async () => {
        globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
            const url = String(input);
            if (url.includes('/users/teacher_1.json')) return new Response(JSON.stringify({ role: 'teacher' }), { status: 200 });
            if (url.includes('/homework_assignments/hw_m6_1')) {
                return new Response(JSON.stringify(makeHomeworkDoc({ version: 'part_1_v3' })), { status: 200 });
            }
            if (url.includes(':runQuery')) return new Response(JSON.stringify([]), { status: 200 });
            return new Response('not found', { status: 404 });
        }) as unknown as typeof fetch;

        const req = new Request('https://backup.test/api/homework/refresh-listening-v2-version', {
            method: 'POST',
            headers: { Authorization: 'Bearer teacher_1', 'Content-Type': 'application/json' },
            body: JSON.stringify({ assignmentId: 'hw_m6_1', expectedOldVersionId: 'part_1_v1', newVersionId: 'part_1_v2' }),
        });

        const res = await handleRefreshListeningV2HomeworkVersion(req, makeEnv(), 5000);
        expect(res.status).toBe(409);
        const body = await res.json() as Record<string, unknown>;
        expect(body.error).toBe('version_conflict');
    });
});
