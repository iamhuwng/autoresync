import { describe, expect, it, vi } from 'vitest';
import { deliverListeningV2 } from '../src/upload-worker/listening-v2-delivery.ts';
import {
  createListeningV2ArchiveWorkerHandler,
  createListeningV2RestoreWorkerHandler,
  listeningV2PartArchiveIndexPath,
} from '../src/upload-worker/listening-v2-archive.ts';

function makeEnv(store: Record<string, unknown>) {
  const readDatabaseValue = async (path: string) => {
    const segments = path.replace(/^\/+/u, '').split('/').filter(Boolean);
    let current: unknown = store;
    for (const seg of segments) {
      if (current && typeof current === 'object' && seg in (current as Record<string, unknown>)) {
        current = (current as Record<string, unknown>)[seg];
      } else {
        return null;
      }
    }
    return current;
  };
  return {
    FIREBASE_DB_URL: 'http://127.0.0.1:9000/?ns=demo-luyentap-local',
    EXTERNAL_AUDIO_ROUTES_ENABLED: 'enabled',
    EXTERNAL_AUDIO_DRAFTS_ENABLED: 'enabled',
    EXTERNAL_AUDIO_PUBLIC_LISTENING_ENABLED: 'enabled',
    EXTERNAL_AUDIO_PRIVATE_HOMEWORK_ENABLED: 'enabled',
    LISTENING_DELIVERY_SECRET: 'test-secret-32-chars-minimum-value!',
    readDatabaseValue,
  };
}

describe('M5A Worker: mode teacher_preview delivery authorization', () => {
  const baseStore = () => ({
    users: {
      'teacher-1': { role: 'teacher' },
      'teacher-2': { role: 'teacher' },
      'admin-1': { role: 'super_admin' },
      'student-1': { role: 'student' },
    },
    listening_v2: {
      material_metadata: {
        'part-private': {
          engine: 'listening-v2',
          testId: 'part-private',
          ownerId: 'teacher-1',
          materialKind: 'listening-v2-part',
          state: 'published',
          visibility: 'private',
          latestVersionId: 'part-private_v1',
          latestVersionNumber: 1,
        },
        'part-archived': {
          engine: 'listening-v2',
          testId: 'part-archived',
          ownerId: 'teacher-1',
          materialKind: 'listening-v2-part',
          state: 'archived',
          visibility: 'private',
          archivedFromVisibility: 'public',
          latestVersionId: 'part-archived_v1',
          latestVersionNumber: 1,
        },
        'part-public': {
          engine: 'listening-v2',
          testId: 'part-public',
          ownerId: 'teacher-1',
          materialKind: 'listening-v2-part',
          state: 'published',
          visibility: 'public',
          latestVersionId: 'part-public_v2',
          latestVersionNumber: 2,
        },
      },
      versions: {
        'part-private_v1': { versionId: 'part-private_v1', testId: 'part-private', ownerId: 'teacher-1', materialKind: 'listening-v2-part', document: { engine: 'listening-v2', parts: [] } },
        'part-archived_v1': { versionId: 'part-archived_v1', testId: 'part-archived', ownerId: 'teacher-1', materialKind: 'listening-v2-part', document: { engine: 'listening-v2', parts: [] } },
        'part-public_v1': { versionId: 'part-public_v1', testId: 'part-public', ownerId: 'teacher-1', materialKind: 'listening-v2-part', document: { engine: 'listening-v2', parts: [] } },
        'part-public_v2': { versionId: 'part-public_v2', testId: 'part-public', ownerId: 'teacher-1', materialKind: 'listening-v2-part', document: { engine: 'listening-v2', parts: [] } },
      },
      projections: {
        student_safe: {
          'part-private_v1': { engine: 'listening-v2', projectionKind: 'student', testId: 'part-private', versionId: 'part-private_v1' },
          'part-archived_v1': { engine: 'listening-v2', projectionKind: 'student', testId: 'part-archived', versionId: 'part-archived_v1' },
          'part-public_v1': { engine: 'listening-v2', projectionKind: 'student', testId: 'part-public', versionId: 'part-public_v1' },
          'part-public_v2': { engine: 'listening-v2', projectionKind: 'student', testId: 'part-public', versionId: 'part-public_v2' },
        },
      },
    },
  });

  async function callPreview(uid: string, testId: string, versionId: string) {
    const store = baseStore();
    const env = makeEnv(store);
    return deliverListeningV2({
      request: new Request('https://worker.example.com/api/listening-v2/delivery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ testId, versionId, mode: 'teacher_preview' }),
      }),
      env: env as never,
      uid,
      now: () => 1_760_000_000_000,
    });
  }

  it('allows owner teacher for private active & archived items, super_admin, and other teachers for public latest only', async () => {
    expect((await callPreview('teacher-1', 'part-private', 'part-private_v1')).init.status).toBe(200);
    expect((await callPreview('teacher-1', 'part-archived', 'part-archived_v1')).init.status).toBe(200);
    expect((await callPreview('admin-1', 'part-private', 'part-private_v1')).init.status).toBe(200);
    expect((await callPreview('teacher-2', 'part-public', 'part-public_v2')).init.status).toBe(200);
  });

  it('denies non-owner teacher on private/archived/non-latest public items and denies student role', async () => {
    expect((await callPreview('teacher-2', 'part-private', 'part-private_v1')).init.status).toBe(403);
    expect((await callPreview('teacher-2', 'part-archived', 'part-archived_v1')).init.status).toBe(403);
    expect((await callPreview('teacher-2', 'part-public', 'part-public_v1')).init.status).toBe(403);
    expect((await callPreview('student-1', 'part-public', 'part-public_v2')).init.status).toBe(403);
  });
});

describe('M5A Worker: archive & restore handlers', () => {
  it('archives a public Listening Part with archivedFromVisibility, everPublicVersionIds, and ISO archivedAt', async () => {
    const committed: Array<{ updates: Record<string, unknown>; claim: unknown }> = [];
    const data: Record<string, unknown> = {
      'users/teacher-1': { role: 'teacher' },
      'system_flags/restore_in_progress': null,
      'listening_v2/material_metadata/part-1': {
        engine: 'listening-v2',
        testId: 'part-1',
        ownerId: 'teacher-1',
        materialKind: 'listening-v2-part',
        title: 'Museum Tour',
        state: 'published',
        visibility: 'public',
        latestVersionId: 'part-1_v1',
        latestVersionNumber: 1,
        ieltsPartType: 2,
        totalQuestions: 10,
      },
      'material_catalog/material_summary_indexes/v1/by_id/part-1': {
        schemaVersion: 1,
        materialId: 'part-1',
        producerId: 'listening-v2-part',
        materialKind: 'listening-v2-part',
        surfaceFamily: 'listening-part',
        ownerId: 'teacher-1',
        title: 'Museum Tour',
        visibility: 'public',
        lifecycleState: 'active',
        primaryTestTypeId: 'ielts',
        testTypeIds: ['ielts'],
        testTypeMembership: { ielts: true },
        tags: ['listening-v2-part'],
        questionCount: 10,
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    };
    const handler = createListeningV2ArchiveWorkerHandler({
      read: async (path) => data[path] ?? null,
      commit: async (updates, claim) => { committed.push({ updates, claim }); },
    });

    const now = Date.parse('2026-12-05T05:00:00.000Z');
    const res = await handler({
      request: new Request('https://worker.example.com/api/listening-v2/archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ materialId: 'part-1' }),
      }),
      env: {} as never,
      uid: 'teacher-1',
      now,
    });

    expect(res.status).toBe(200);
    expect(committed).toHaveLength(1);
    expect(committed[0].claim).toEqual({ op: 'archive', id: 'part-1', ver: 'part-1_v1' });
    const nextMeta = committed[0].updates['listening_v2/material_metadata/part-1'] as Record<string, unknown>;
    expect(nextMeta.state).toBe('archived');
    expect(nextMeta.visibility).toBe('private');
    expect(nextMeta.archivedFromVisibility).toBe('public');
    expect(nextMeta.everPublicVersionIds).toEqual({ 'part-1_v1': true });
    const archiveRow = committed[0].updates[listeningV2PartArchiveIndexPath('teacher-1', 'part-1')] as Record<string, unknown>;
    expect(archiveRow.archivedAt).toBe('2026-12-05T05:00:00.000Z');
    expect(archiveRow.sourceOrderDisplay).toBe('Part 2');
    expect(committed[0].updates['material_catalog/material_summary_indexes/v1/by_id/part-1']).toBeNull();
  });

  it('atomically archives Master + ONLY owned derived Parts, never touching reused foreign/independent Parts', async () => {
    const committed: Array<{ updates: Record<string, unknown>; claim: unknown }> = [];
    const data: Record<string, unknown> = {
      'users/teacher-1': { role: 'teacher' },
      'system_flags/restore_in_progress': null,
      'listening_v2/material_metadata/master-1': {
        engine: 'listening-v2',
        testId: 'master-1',
        ownerId: 'teacher-1',
        materialKind: 'listening-v2-full-test',
        title: 'Full Test 1',
        state: 'published',
        visibility: 'private',
        latestVersionId: 'master-1_v1',
        latestVersionNumber: 1,
        partRefSummary: {
          '1': { partMaterialId: 'master-1_part_1', versionId: 'p1_v1' },
          '2': { partMaterialId: 'foreign-part-9', versionId: 'f9_v1' },
        },
      },
      'tests/master-1': { engine: 'listening-v2', ownerId: 'teacher-1', isPublished: true, isPublic: false },
      'listening_v2/material_metadata/master-1_part_1': {
        engine: 'listening-v2',
        testId: 'master-1_part_1',
        ownerId: 'teacher-1',
        materialKind: 'listening-v2-part',
        sourceFullTestId: 'master-1',
        title: 'Full Test 1 — Part 1',
        state: 'published',
        visibility: 'private',
        latestVersionId: 'p1_v1',
        latestVersionNumber: 1,
      },
      'listening_v2/material_metadata/foreign-part-9': {
        engine: 'listening-v2',
        testId: 'foreign-part-9',
        ownerId: 'teacher-2',
        materialKind: 'listening-v2-part',
        title: 'Foreign Library Part',
        state: 'published',
        visibility: 'public',
        latestVersionId: 'f9_v1',
        latestVersionNumber: 1,
      },
    };
    const handler = createListeningV2ArchiveWorkerHandler({
      read: async (path) => data[path] ?? null,
      commit: async (updates, claim) => { committed.push({ updates, claim }); },
    });

    const res = await handler({
      request: new Request('https://worker.example.com/api/listening-v2/archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ materialId: 'master-1', includeDerivedParts: true }),
      }),
      env: {} as never,
      uid: 'teacher-1',
      now: Date.parse('2026-12-05T05:00:00.000Z'),
    });

    expect(res.status).toBe(200);
    expect((res.payload as { archivedDerivedPartIds: string[] }).archivedDerivedPartIds).toEqual(['master-1_part_1']);
    expect(committed[0].updates['listening_v2/material_metadata/master-1_part_1']).toBeDefined();
    expect(committed[0].updates['listening_v2/material_metadata/foreign-part-9']).toBeUndefined();
    expect((committed[0].updates['tests/master-1'] as Record<string, unknown>).isPublished).toBe(false);
  });

  it('restores an archived Listening Part as Public, clears archivedFromVisibility & archive index, and restores MaterialSummary', async () => {
    const committed: Array<{ updates: Record<string, unknown>; claim: unknown }> = [];
    const data: Record<string, unknown> = {
      'users/teacher-1': { role: 'teacher' },
      'system_flags/restore_in_progress': null,
      'listening_v2/material_metadata/part-1': {
        engine: 'listening-v2',
        testId: 'part-1',
        ownerId: 'teacher-1',
        materialKind: 'listening-v2-part',
        title: 'Museum Tour',
        state: 'archived',
        visibility: 'private',
        archivedFromVisibility: 'private',
        latestVersionId: 'part-1_v1',
        latestVersionNumber: 1,
        ieltsPartType: 2,
        totalQuestions: 10,
        durationMinutes: 8,
      },
      'listening_v2/projections/student_safe/part-1_v1': {
        engine: 'listening-v2',
        schemaVersion: '2.0',
        projectionKind: 'student',
        versionId: 'part-1_v1',
        testId: 'part-1',
        documentId: 'part-1',
        totalQuestions: 10,
        numbering: { totalQuestions: 10 },
        parts: [{}, {}, {}, {}],
        taskGroups: {},
        interactions: {},
      },
    };
    const handler = createListeningV2RestoreWorkerHandler({
      read: async (path) => data[path] ?? null,
      commit: async (updates, claim) => { committed.push({ updates, claim }); },
    });

    const res = await handler({
      request: new Request('https://worker.example.com/api/listening-v2/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ materialId: 'part-1', visibility: 'public' }),
      }),
      env: {} as never,
      uid: 'teacher-1',
      now: Date.parse('2026-12-05T06:00:00.000Z'),
    });

    expect(res.status).toBe(200);
    expect(committed[0].claim).toEqual({ op: 'restore', id: 'part-1', ver: 'part-1_v1' });
    const nextMeta = committed[0].updates['listening_v2/material_metadata/part-1'] as Record<string, unknown>;
    expect(nextMeta.state).toBe('published');
    expect(nextMeta.visibility).toBe('public');
    expect(nextMeta.archivedFromVisibility).toBeUndefined();
    expect(nextMeta.everPublicVersionIds).toEqual({ 'part-1_v1': true });
    expect(committed[0].updates[listeningV2PartArchiveIndexPath('teacher-1', 'part-1')]).toBeNull();
    expect(committed[0].updates['material_catalog/material_summary_indexes/v1/by_id/part-1']).toBeDefined();
  });
});
