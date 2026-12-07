import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createCanonical40QuestionListeningV2Document } from '../../src/services/listening-v2/fixtures/listeningV2CanonicalFixtures.ts';
import { createEmptyListeningV2Document, type ListeningV2Document } from '../../src/types/listeningV2.types.ts';
import { handleCorsPreflight } from '../src/upload-worker/cors-policy.js';
import { readListeningCourseAccess } from '../src/upload-worker/listening-course-access.ts';
import { deliverListeningV2 } from '../src/upload-worker/listening-v2-delivery.ts';
import { createListeningV2PublishWorkerHandler } from '../src/upload-worker/listening-v2-publish.ts';
import { createListeningV2SubmitWorkerHandlers, type ListeningV2SubmitRepository } from '../src/upload-worker/listening-v2-submit.ts';
import { createExternalAudioConnections } from '../src/upload-worker/external-audio/connections.ts';
import { BackblazeAudioSource } from '../src/upload-worker/external-audio/b2-source.ts';
import { ListeningDeliveryWorkerError } from '../src/upload-worker/listening-delivery.ts';

describe('Listening V2 M4 Worker Verification Gates', () => {
  it('allows X-Listening-V2-Client-Version in CORS OPTIONS preflight (204) and rejects unlisted headers (403)', () => {
    const allowedReq = new Request('https://worker.example.com/api/listening-v2/delivery', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5173',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Authorization, Content-Type, X-Listening-V2-Client-Version',
      },
    });
    const allowedRes = handleCorsPreflight(allowedReq, {});
    expect(allowedRes.status).toBe(204);

    const forbiddenReq = new Request('https://worker.example.com/api/listening-v2/delivery', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5173',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Authorization, X-Arbitrary-Unlisted-Header',
      },
    });
    const forbiddenRes = handleCorsPreflight(forbiddenReq, {});
    expect(forbiddenRes.status).toBe(403);
  });

  it('validates exact materials[placementId] and exact version in readListeningCourseAccess with duplicate same-module placements', async () => {
    const db: Record<string, unknown> = {
      'courses/course-1': { ownerId: 'teacher-1' },
      'course_modules/mod-1': { courseId: 'course-1' },
      course_enrollments: {
        enr1: { studentId: 'student-1', courseId: 'course-1', status: 'active', expiresAt: 0 },
      },
      course_materials: {
        'pl-v1': {
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_part_custom',
          materialKind: 'listening-v2-part',
          snapshotVersionId: 'ver-1',
        },
        'pl-v2': {
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'lisv2_part_custom',
          materialKind: 'listening-v2-part',
          snapshotVersionId: 'ver-2',
        },
      },
      'listening_v2/material_metadata/lisv2_part_custom': {
        testId: 'lisv2_part_custom',
        ownerId: 'teacher-1',
        materialKind: 'listening-v2-part',
        state: 'published',
        visibility: 'private',
        latestVersionId: 'ver-2',
      },
    };
    const read = async (path: string) => db[path] ?? null;

    // Exact pl-v1 with ver-1 succeeds
    const ok = await readListeningCourseAccess(
      read,
      { testId: 'lisv2_part_custom', versionId: 'ver-1', courseId: 'course-1', moduleId: 'mod-1', placementId: 'pl-v1' },
      'student-1',
      'teacher-1',
      1000,
      { listeningV2: true },
    );
    expect(ok?.placement?.snapshotVersionId).toBe('ver-1');

    // Exact pl-v1 with ver-2 MUST fail even though pl-v2 in the same module has ver-2!
    const mismatch = await readListeningCourseAccess(
      read,
      { testId: 'lisv2_part_custom', versionId: 'ver-2', courseId: 'course-1', moduleId: 'mod-1', placementId: 'pl-v1' },
      'student-1',
      'teacher-1',
      1000,
      { listeningV2: true },
    );
    expect(mismatch).toBeNull();
  });

  it('preserves 409 JSON { error, message } in deliverListeningV2', async () => {
    const req = new Request('https://worker.example.com/api/listening-v2/delivery', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer student-token',
        'X-Listening-V2-Client-Version': 'm4',
      },
      body: JSON.stringify({
        testId: 'test-1',
        versionId: 'v1',
        mode: 'course_material',
        courseId: 'course-1',
        moduleId: 'mod-1',
        placementId: 'pl-1',
      }),
    });
    const result = await deliverListeningV2({
      request: req,
      env: {
        readDatabaseValue: async (path: string) => {
          if (path === 'users/student-1') return { role: 'student', status: 'active' };
          if (path === 'listening_v2/versions/v1') {
            return {
              versionId: 'v1',
              testId: 'test-1',
              ownerId: 'teacher-1',
              document: { engine: 'listening-v2', parts: [] },
            };
          }
          if (path === 'listening_v2/material_metadata/test-1') {
            return {
              testId: 'test-1',
              ownerId: 'teacher-1',
              materialKind: 'listening-v2-full-test',
              state: 'published',
              visibility: 'private',
              latestVersionId: 'v1',
            };
          }
          if (path === 'courses/course-1') return { ownerId: 'teacher-1' };
          if (path === 'course_modules/mod-1') return { courseId: 'course-1' };
          if (path === 'course_enrollments') {
            return { e1: { studentId: 'student-1', courseId: 'course-1', status: 'active', expiresAt: 0 } };
          }
          if (path === 'course_materials') {
            return {
              'pl-1': {
                courseId: 'course-1',
                moduleId: 'mod-1',
                materialId: 'test-1',
                materialKind: 'listening-v2-full-test',
                snapshotVersionId: 'v1',
              },
            };
          }
          if (path === 'listening_v2/projections/student_safe/v1') {
            throw new ListeningDeliveryWorkerError(
              'course_session_reload_required_please_reload_page_answers_saved',
              409,
              'Please reload the page to submit — your saved answers are preserved.',
            );
          }
          return {};
        },
      } as any,
      uid: 'student-1',
      now: () => 1000,
    });
    expect(result.init.status).toBe(409);
    expect(result.body).toEqual({
      error: 'course_session_reload_required_please_reload_page_answers_saved',
      message: 'Please reload the page to submit — your saved answers are preserved.',
    });
  });

  it('commits M4 Course submit via rule-evaluated commitCourseM4Submit with course_draft_claims, replays m4_submitted, and returns 409 on m5_attached', async () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const store = new Map<string, unknown>([
      ['users/student-1', { role: 'student', status: 'active' }],
      ['listening_v2/versions/v1', { versionId: 'v1', versionNumber: 1, testId: 'lisv2_test_1', ownerId: 'teacher-1', publishedAt: 100, document: doc }],
      ['listening_v2/material_metadata/lisv2_test_1', { testId: 'lisv2_test_1', ownerId: 'teacher-1', materialKind: 'listening-v2-full-test', state: 'published', visibility: 'private', latestVersionId: 'v1' }],
      ['courses/course-1', { ownerId: 'teacher-1', name: 'IELTS Course' }],
      ['course_modules/mod-1', { courseId: 'course-1' }],
      ['course_enrollments', { e1: { studentId: 'student-1', courseId: 'course-1', status: 'active', expiresAt: 0 } }],
      ['course_materials', { 'pl-1': { courseId: 'course-1', moduleId: 'mod-1', materialId: 'lisv2_test_1', materialKind: 'listening-v2-full-test', snapshotVersionId: 'v1' } }],
    ]);

    const commitCourseM4Submit = vi.fn(async ({ updates }: { updates: Readonly<Record<string, unknown>> }) => {
      for (const [k, v] of Object.entries(updates)) {
        store.set(k, structuredClone(v));
      }
    });
    const adminUpdate = vi.fn();

    const repository: ListeningV2SubmitRepository = {
      read: async (path) => (store.has(path) ? structuredClone(store.get(path)) : null),
      readWithEtag: async (path) => ({ data: store.has(path) ? structuredClone(store.get(path)) : null, etag: 'etag-1' }),
      createIfUnchanged: async () => false,
      update: adminUpdate,
      commitCourseM4Submit,
      completeHomework: vi.fn(),
    };

    const handler = createListeningV2SubmitWorkerHandlers({ repository });
    const makeReq = (opId: string) =>
      new Request('https://worker.example.com/api/listening-v2/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer student-token',
          'X-Listening-V2-Client-Version': 'm4',
        },
        body: JSON.stringify({
          mode: 'course_material',
          testId: 'lisv2_test_1',
          versionId: 'v1',
          operationId: opId,
          courseId: 'course-1',
          moduleId: 'mod-1',
          placementId: 'pl-1',
          answers: { i1: 'Harrison' },
        }),
      });

    // 1. First M4 submit commits atomically via commitCourseM4Submit (NEVER adminUpdate!)
    const first = await handler.submit({ request: makeReq('draft-sub-1'), env: {} as any, uid: 'student-1', now: () => 5000 });
    expect(first.init.status).toBe(200);
    expect(commitCourseM4Submit).toHaveBeenCalledTimes(1);
    expect(adminUpdate).not.toHaveBeenCalled();

    const claim = store.get('listening_v2/course_draft_claims/pl-1/student-1/draft-sub-1') as Record<string, unknown>;
    expect(claim).toMatchObject({ kind: 'm4_submitted', resultId: first.body.resultId, versionId: 'v1' });
    const savedResult = store.get(`test_results/${String(first.body.resultId)}`) as Record<string, any>;
    expect(savedResult.listeningContext.placementId).toBe('pl-1');

    // 2. Retry replays cleanly without committing a second time
    const replay = await handler.submit({ request: makeReq('draft-sub-1'), env: {} as any, uid: 'student-1', now: () => 5100 });
    expect(replay.init.status).toBe(200);
    expect(replay.body.resultId).toBe(first.body.resultId);
    expect(commitCourseM4Submit).toHaveBeenCalledTimes(1);

    // 3. When M5 already claimed course_draft_claims as m5_attached, M4 submit returns 409 reload required
    store.set('listening_v2/course_draft_claims/pl-1/student-1/draft-sub-raced', {
      kind: 'm5_attached',
      attemptId: 'att-1',
      versionId: 'v1',
      attachedAt: 4999,
    });
    const conflict = await handler.submit({ request: makeReq('draft-sub-raced'), env: {} as any, uid: 'student-1', now: () => 5200 });
    expect(conflict.init.status).toBe(409);
    expect(conflict.body).toEqual({
      ok: false,
      error: 'course_session_reload_required_please_reload_page_answers_saved',
      message: 'Please reload the page to submit — your saved answers are preserved.',
    });
  });

  it('publishes 1-Part draft as standalone listening-v2-part via Worker and supports Gate 4 foreign audio carry-forward on Master republish', async () => {
    const full = createCanonical40QuestionListeningV2Document();
    const empty = createEmptyListeningV2Document();
    const soloPart = full.parts[0]!;
    const soloDoc: ListeningV2Document = {
      ...full,
      title: 'Hotel Reservation Dialogue',
      parts: [
        { ...soloPart, audio: { audioUrl: 'https://cdn.example/own.mp3', assetId: 'asset-own-1' } },
        empty.parts[1],
        empty.parts[2],
        empty.parts[3],
      ],
      taskGroups: Object.fromEntries(
        Object.entries(full.taskGroups).filter(([id]) => soloPart.taskGroupIds.includes(id)),
      ),
      interactions: Object.fromEntries(
        Object.entries(full.interactions).filter(([, inter]) => soloPart.taskGroupIds.includes(inter.taskGroupId)),
      ),
    };

    const audioBytes = new TextEncoder().encode('solo-audio-bytes');
    const audioChecksum = createHash('sha256').update(audioBytes).digest('hex');
    const durableKey = 'assessment-assets/listening/teacher-1/asset-own-1/own.mp3';
    const db: Record<string, unknown> = {
      'users/teacher-1': { role: 'teacher', status: 'active' },
      'listening_v2/drafts/lisv2_test_solo': {
        testId: 'lisv2_test_solo',
        ownerId: 'teacher-1',
        revision: 1,
        document: soloDoc,
        updatedAt: 100,
      },
      'listening_v2/material_metadata/lisv2_test_solo': {
        engine: 'listening-v2',
        testId: 'lisv2_test_solo',
        ownerId: 'teacher-1',
        materialKind: 'listening-v2-draft',
        title: soloDoc.title,
        visibility: 'private',
        state: 'draft',
        updatedAt: 100,
      },
      'media_assets/asset-own-1': {
        assetId: 'asset-own-1',
        canonicalAssetId: 'asset-own-1',
        ownerId: 'teacher-1',
        state: 'committed',
        publicUrl: 'https://cdn.example/own.mp3',
        uploadSessionId: 'up-1',
        tempKey: 'temp/listening/teacher-1/up-1/asset-own-1-own.mp3',
        durableKey,
        contentType: 'audio/mpeg',
        sizeBytes: audioBytes.byteLength,
        checksum: audioChecksum,
        checksumAlgorithm: 'sha256',
      },
    };
    const committed: Record<string, unknown>[] = [];
    const handler = createListeningV2PublishWorkerHandler({
      read: async (path) => db[path] ?? null,
      commit: async (updates) => { committed.push(updates); },
    });

    const res = await handler({
      request: new Request('https://worker.example.com/api/listening-v2/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ testId: 'lisv2_test_solo', expectedRevision: 1, visibility: 'private' }),
      }),
      env: {
        LISTENING_AUDIO_BUCKET: {
          head: async (k: string) =>
            k === durableKey
              ? { size: audioBytes.byteLength, httpMetadata: { contentType: 'audio/mpeg' } }
              : null,
          get: async (k: string) =>
            k === durableKey
              ? {
                  size: audioBytes.byteLength,
                  httpMetadata: { contentType: 'audio/mpeg' },
                  arrayBuffer: async () => audioBytes.buffer,
                }
              : null,
        },
      } as any,
      uid: 'teacher-1',
      now: 200,
    });
    expect(res.status).toBe(200);
    expect((res.payload as any).result.materialKind).toBe('listening-v2-part');
    expect(committed).toHaveLength(1);
    expect(committed[0]!['tests/lisv2_test_solo']).toBeUndefined();
  });

  it('scans listening_v2 drafts and published versions in external-audio connection impact()', async () => {
    const mockStore = {
      read: async () => ({
        generation: 1,
        value: {
          generation: 1,
          connections: {
            conn1: {
              id: 'conn1',
              scope: { bucketId: 'b1', bucketName: 'bk', prefix: 'audio/' },
              envelope: { keyId: 'k1', iv: 'AA==', ciphertext: 'AA==' },
              checkedAt: 1,
              health: 'healthy',
            },
          },
        },
      }),
      readDraftAssets: async () => ({
        'asset-b2-1': {
          asset: {
            assetId: 'asset-b2-1',
            ownerId: 'teacher-1',
            storageProvider: 'b2',
            connectionId: 'conn1',
            objectKey: 'audio/part1.mp3',
            providerVersionId: 'ver-1',
          },
        },
      }),
    } as any;

    const connections = createExternalAudioConnections({
      store: mockStore,
      source: new BackblazeAudioSource(),
      now: () => 1000,
      readAppValue: async (path) => {
        if (path === 'listening_v2') {
          return {
            drafts: {
              lisv2_draft_1: {
                testId: 'lisv2_draft_1',
                document: { parts: [{ audio: { externalAudio: { assetId: 'asset-b2-1' } } }] },
              },
            },
            versions: {
              lisv2_v1: {
                testId: 'lisv2_part_1',
                assetIds: { 'asset-b2-1': true },
              },
            },
            material_metadata: {
              lisv2_part_1: { state: 'published', visibility: 'public' },
            },
          };
        }
        return {};
      },
    });

    const impact = await connections.impact('teacher-1', 'conn1');
    expect(impact.linkedFileCount).toBe(1);
    expect(impact.draftCount).toBe(1);
    expect(impact.publishedCount).toBe(1);
    expect(impact.publicTestCount).toBe(1);
    expect(impact.cleanupEligible).toBe(false);
  });
});
