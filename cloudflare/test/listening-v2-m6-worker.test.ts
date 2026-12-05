import { describe, expect, it, vi } from 'vitest';
import {
  createListeningV2UpgradePartRefWorkerHandler,
  isListeningV2MasterDraftClean,
} from '../src/upload-worker/listening-v2-upgrade-ref.ts';
import { authorizeListeningHomework } from '../src/upload-worker/listening-delivery.ts';
import { createCanonical40QuestionListeningV2Document } from '../../src/services/listening-v2/fixtures/listeningV2CanonicalFixtures.ts';
import { extractListeningV2PartPackage } from '../../src/services/listening-v2/listeningV2PartPackages.service.ts';
import type {
  ListeningV2DraftRecord,
  ListeningV2MaterialMetadata,
  ListeningV2PublishedVersionRecord,
} from '../../src/services/listening-v2/listeningV2Publish.types.ts';

function buildFixtureSet() {
  const masterId = 'master_m6_1';
  const baseDoc = { ...createCanonical40QuestionListeningV2Document(), documentId: masterId };
  const part1MatId = `${masterId}_part_${baseDoc.parts[0].partId}`;
  const part2MatId = 'lib_part_ext_2';

  const part1Doc = extractListeningV2PartPackage(baseDoc, baseDoc.parts[0], part1MatId, {
    canonicalTitle: 'Derived Part 1',
    ieltsPartType: 1,
  });
  const part2V1Doc = extractListeningV2PartPackage(baseDoc, baseDoc.parts[1], part2MatId, {
    canonicalTitle: 'Library Part 2 v1',
    ieltsPartType: 2,
  });
  const part2V2Doc = {
    ...part2V1Doc,
    title: 'Library Part 2 v2',
    parts: [
      { ...part2V1Doc.parts[0], title: 'Updated Library Part 2 Subtitle' },
      part2V1Doc.parts[1],
      part2V1Doc.parts[2],
      part2V1Doc.parts[3],
    ] as ListeningV2PublishedVersionRecord['document']['parts'],
  };

  const partRefs = [
    { slot: 1 as const, partMaterialId: part1MatId, versionId: `${part1MatId}_v1` },
    { slot: 2 as const, partMaterialId: part2MatId, versionId: `${part2MatId}_v1` },
    { slot: 3 as const, partMaterialId: `${masterId}_part_${baseDoc.parts[2].partId}`, versionId: `${masterId}_part_${baseDoc.parts[2].partId}_v1` },
    { slot: 4 as const, partMaterialId: `${masterId}_part_${baseDoc.parts[3].partId}`, versionId: `${masterId}_part_${baseDoc.parts[3].partId}_v1` },
  ];

  const publishedVersion: ListeningV2PublishedVersionRecord = {
    versionId: `${masterId}_revision_1`,
    versionNumber: 1,
    testId: masterId,
    ownerId: 'teacher_1',
    publishedAt: 1000,
    document: baseDoc,
    materialKind: 'listening-v2-full-test',
    partRefs,
    publishedVisibility: 'private',
  };

  const cleanDraftDoc = {
    ...baseDoc,
    parts: baseDoc.parts.map((part) => (
      part.partNumber === 2
        ? { ...part, libraryPin: { partMaterialId: part2MatId, versionId: `${part2MatId}_v1`, versionNumber: 1 } }
        : part
    )) as ListeningV2DraftRecord['document']['parts'],
  };

  const cleanDraft: ListeningV2DraftRecord = {
    testId: masterId,
    ownerId: 'teacher_1',
    revision: 3,
    document: cleanDraftDoc,
    publishedVersionId: publishedVersion.versionId,
    publishedVersionNumber: 1,
    updatedAt: 1000,
  };

  const masterMeta: ListeningV2MaterialMetadata = {
    engine: 'listening-v2',
    materialKind: 'listening-v2-full-test',
    testId: masterId,
    ownerId: 'teacher_1',
    title: baseDoc.title,
    description: baseDoc.description,
    difficulty: baseDoc.difficulty,
    tags: baseDoc.tags,
    visibility: 'private',
    state: 'published',
    latestVersionId: publishedVersion.versionId,
    latestVersionNumber: 1,
    totalQuestions: 40,
    durationMinutes: baseDoc.durationMinutes,
    partRefSummary: {
      '1': { partMaterialId: part1MatId, versionId: `${part1MatId}_v1` },
      '2': { partMaterialId: part2MatId, versionId: `${part2MatId}_v1` },
      '3': { partMaterialId: `${masterId}_part_part-3`, versionId: `${masterId}_part_part-3_v1` },
      '4': { partMaterialId: `${masterId}_part_part-4`, versionId: `${masterId}_part_part-4_v1` },
    },
    updatedAt: 1000,
  };

  const part2Meta: ListeningV2MaterialMetadata = {
    engine: 'listening-v2',
    materialKind: 'listening-v2-part',
    testId: part2MatId,
    ownerId: 'teacher_1',
    title: 'Library Part 2 v2',
    description: '',
    difficulty: 'Intermediate',
    tags: [],
    visibility: 'private',
    state: 'published',
    latestVersionId: `${part2MatId}_v2`,
    latestVersionNumber: 2,
    totalQuestions: 10,
    durationMinutes: 8,
    updatedAt: 2000,
  };

  const part2V2Record: ListeningV2PublishedVersionRecord = {
    versionId: `${part2MatId}_v2`,
    versionNumber: 2,
    testId: part2MatId,
    ownerId: 'teacher_1',
    publishedAt: 2000,
    document: part2V2Doc,
    materialKind: 'listening-v2-part',
    publishedVisibility: 'private',
  };

  return {
    masterId,
    part1MatId,
    part2MatId,
    part1Doc,
    part2V1Doc,
    part2V2Doc,
    publishedVersion,
    cleanDraft,
    masterMeta,
    part2Meta,
    part2V2Record,
  };
}

describe('Listening V2 M6 Worker: isListeningV2MasterDraftClean', () => {
  it('accepts clean draft where derived slot has no libraryPin and external Library slot has exact libraryPin', () => {
    const f = buildFixtureSet();
    expect(isListeningV2MasterDraftClean({
      masterId: f.masterId,
      expectedMasterVersionId: f.publishedVersion.versionId,
      latestVersionNumber: 1,
      publishedVersion: f.publishedVersion,
      draft: f.cleanDraft,
    })).toBe(true);
  });

  it('marks draft DIRTY when explicit libraryPin is dropped on an external/Library Part slot', () => {
    const f = buildFixtureSet();
    const droppedPinDraft: ListeningV2DraftRecord = {
      ...f.cleanDraft,
      document: {
        ...f.cleanDraft.document,
        parts: f.cleanDraft.document.parts.map((part) => {
          if (part.partNumber !== 2) return part;
          const { libraryPin: _dropped, ...rest } = part;
          return rest;
        }) as ListeningV2DraftRecord['document']['parts'],
      },
    };
    expect(isListeningV2MasterDraftClean({
      masterId: f.masterId,
      expectedMasterVersionId: f.publishedVersion.versionId,
      latestVersionNumber: 1,
      publishedVersion: f.publishedVersion,
      draft: droppedPinDraft,
    })).toBe(false);
  });

  it('marks draft DIRTY when wrapper field targetBand or title diverges from latestVersion.document', () => {
    const f = buildFixtureSet();
    const editedBandDraft: ListeningV2DraftRecord = {
      ...f.cleanDraft,
      document: { ...f.cleanDraft.document, targetBand: 8.5 },
    };
    expect(isListeningV2MasterDraftClean({
      masterId: f.masterId,
      expectedMasterVersionId: f.publishedVersion.versionId,
      latestVersionNumber: 1,
      publishedVersion: f.publishedVersion,
      draft: editedBandDraft,
    })).toBe(false);
  });
});

describe('Listening V2 M6 Worker: POST /api/listening-v2/upgrade-part-reference', () => {
  it('upgrades published Master from latestVersion.document and atomically updates clean Studio draft', async () => {
    const f = buildFixtureSet();
    const committed: { updates?: Record<string, unknown>; claim?: Record<string, unknown> } = {};
    const dbMap: Record<string, unknown> = {
      'users/teacher_1': { role: 'teacher' },
      'system_flags/restore_in_progress': false,
      [`listening_v2/material_metadata/${f.masterId}`]: f.masterMeta,
      [`listening_v2/versions/${f.publishedVersion.versionId}`]: f.publishedVersion,
      [`listening_v2/drafts/${f.masterId}`]: f.cleanDraft,
      [`listening_v2/material_metadata/${f.part2MatId}`]: f.part2Meta,
      [`listening_v2/versions/${f.part2V2Record.versionId}`]: f.part2V2Record,
      [`tests/${f.masterId}`]: null,
    };

    const handler = createListeningV2UpgradePartRefWorkerHandler({
      read: async (path) => dbMap[path] ?? null,
      commit: async (updates, claim) => {
        committed.updates = updates;
        committed.claim = claim as unknown as Record<string, unknown>;
      },
    });

    const req = new Request('https://worker.test/api/listening-v2/upgrade-part-reference', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        masterId: f.masterId,
        expectedMasterVersionId: f.publishedVersion.versionId,
        slot: 2,
        partMaterialId: f.part2MatId,
        oldPartVersionId: `${f.part2MatId}_v1`,
        newPartVersionId: f.part2V2Record.versionId,
      }),
    });

    const res = await handler({ request: req, env: {}, uid: 'teacher_1', now: 5000 });
    expect(res.status).toBe(200);
    expect(res.payload).toMatchObject({
      ok: true,
      result: {
        masterId: f.masterId,
        previousVersionId: f.publishedVersion.versionId,
        newVersionId: `${f.masterId}_upgrade_v2`,
        newVersionNumber: 2,
        draftUpdated: true,
        draftRebaseRequired: false,
      },
    });
    expect(committed.claim).toEqual({
      op: 'upgrade_ref',
      id: f.masterId,
      fromVer: f.publishedVersion.versionId,
      toVer: `${f.masterId}_upgrade_v2`,
      draftRev: 3,
    });
    const updatedDraft = committed.updates?.[`listening_v2/drafts/${f.masterId}`] as ListeningV2DraftRecord;
    expect(updatedDraft.revision).toBe(4);
    expect(updatedDraft.publishedVersionId).toBe(`${f.masterId}_upgrade_v2`);
    expect(updatedDraft.publishedVersionNumber).toBe(2);
    expect(updatedDraft.document.parts[1].libraryPin?.versionId).toBe(f.part2V2Record.versionId);
  });

  it('NEVER ships unfinished dirty Studio draft edits and preserves dirty draft for rebase', async () => {
    const f = buildFixtureSet();
    const dirtyDraft: ListeningV2DraftRecord = {
      ...f.cleanDraft,
      document: { ...f.cleanDraft.document, title: 'UNFINISHED WIP TITLE' },
    };
    const committed: { updates?: Record<string, unknown>; claim?: Record<string, unknown> } = {};
    const dbMap: Record<string, unknown> = {
      'users/teacher_1': { role: 'teacher' },
      'system_flags/restore_in_progress': false,
      [`listening_v2/material_metadata/${f.masterId}`]: f.masterMeta,
      [`listening_v2/versions/${f.publishedVersion.versionId}`]: f.publishedVersion,
      [`listening_v2/drafts/${f.masterId}`]: dirtyDraft,
      [`listening_v2/material_metadata/${f.part2MatId}`]: f.part2Meta,
      [`listening_v2/versions/${f.part2V2Record.versionId}`]: f.part2V2Record,
      [`tests/${f.masterId}`]: null,
    };

    const handler = createListeningV2UpgradePartRefWorkerHandler({
      read: async (path) => dbMap[path] ?? null,
      commit: async (updates, claim) => {
        committed.updates = updates;
        committed.claim = claim as unknown as Record<string, unknown>;
      },
    });

    const req = new Request('https://worker.test/api/listening-v2/upgrade-part-reference', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        masterId: f.masterId,
        expectedMasterVersionId: f.publishedVersion.versionId,
        slot: 2,
        partMaterialId: f.part2MatId,
        oldPartVersionId: `${f.part2MatId}_v1`,
        newPartVersionId: f.part2V2Record.versionId,
      }),
    });

    const res = await handler({ request: req, env: {}, uid: 'teacher_1', now: 6000 });
    expect(res.status).toBe(200);
    expect(res.payload).toMatchObject({
      ok: true,
      result: {
        draftUpdated: false,
        draftRebaseRequired: true,
        newVersionNumber: 2,
      },
    });
    expect(committed.claim?.draftRev).toBeUndefined();
    expect(committed.updates?.[`listening_v2/drafts/${f.masterId}`]).toBeUndefined();
    const nextVersion = committed.updates?.[`listening_v2/versions/${f.masterId}_upgrade_v2`] as ListeningV2PublishedVersionRecord;
    expect(nextVersion.document.title).toBe(f.publishedVersion.document.title);
    expect(nextVersion.document.title).not.toBe('UNFINISHED WIP TITLE');
  });

  it('returns 409 when master version or slot pin changed concurrently', async () => {
    const f = buildFixtureSet();
    const dbMap: Record<string, unknown> = {
      'users/teacher_1': { role: 'teacher' },
      'system_flags/restore_in_progress': false,
      [`listening_v2/material_metadata/${f.masterId}`]: { ...f.masterMeta, latestVersionId: `${f.masterId}_revision_9` },
      [`listening_v2/versions/${f.publishedVersion.versionId}`]: f.publishedVersion,
      [`listening_v2/drafts/${f.masterId}`]: f.cleanDraft,
      [`listening_v2/material_metadata/${f.part2MatId}`]: f.part2Meta,
      [`listening_v2/versions/${f.part2V2Record.versionId}`]: f.part2V2Record,
    };

    const handler = createListeningV2UpgradePartRefWorkerHandler({
      read: async (path) => dbMap[path] ?? null,
    });

    const req = new Request('https://worker.test/api/listening-v2/upgrade-part-reference', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        masterId: f.masterId,
        expectedMasterVersionId: f.publishedVersion.versionId,
        slot: 2,
        partMaterialId: f.part2MatId,
        oldPartVersionId: `${f.part2MatId}_v1`,
        newPartVersionId: f.part2V2Record.versionId,
      }),
    });

    const res = await handler({ request: req, env: {}, uid: 'teacher_1', now: 7000 });
    expect(res.status).toBe(409);
  });
});

describe('Listening V2 M6 Delivery: version-staged homework grant resolution', () => {
  it('resolves row.versions[content.version] before legacy top-level grant and falls back cleanly', async () => {
    const originalFetch = globalThis.fetch;
    const mockFirestoreDoc = (fields: Record<string, unknown>) => ({
      ok: true,
      status: 200,
      json: async () => ({ fields }),
    });
    const hwFields = {
      id: { stringValue: 'hw_1' },
      createdBy: { stringValue: 'teacher_1' },
      createdAt: { integerValue: '1000' },
      materialId: { stringValue: 'part_1' },
      materialType: { stringValue: 'test' },
      materialSkill: { stringValue: 'listening' },
      archived: { booleanValue: false },
      status: { stringValue: 'active' },
      contentRef: {
        mapValue: {
          fields: {
            contentKind: { stringValue: 'ielts_listening' },
            contentId: { stringValue: 'part_1' },
            version: { stringValue: 'part_1_v2' },
            source: { stringValue: 'listening-v2' },
          },
        },
      },
      scheduling: {
        mapValue: {
          fields: {
            availableFrom: { integerValue: '500' },
            dueDate: { integerValue: '999999' },
          },
        },
      },
      target: {
        mapValue: {
          fields: {
            type: { stringValue: 'students' },
            studentIds: { arrayValue: { values: [{ stringValue: 'student_1' }] } },
          },
        },
      },
    };
    const subFields = {
      id: { stringValue: 'sub_1' },
      homeworkId: { stringValue: 'hw_1' },
      studentId: { stringValue: 'student_1' },
      teacherId: { stringValue: 'teacher_1' },
      listeningVersionId: { stringValue: 'part_1_v2' },
      status: { stringValue: 'in_progress' },
    };

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const href = String(url);
      if (href.includes('homework_assignments/hw_1')) return mockFirestoreDoc(hwFields) as unknown as Response;
      if (href.includes('homework_submissions/sub_1')) return mockFirestoreDoc(subFields) as unknown as Response;
      return new Response('not found', { status: 404 });
    }) as unknown as typeof fetch;

    try {
      const env = {
        FIREBASE_PROJECT_ID: 'demo-luyentap-local',
        FIREBASE_DB_URL: 'http://127.0.0.1:9000/?ns=demo-luyentap-local',
        readDatabaseValue: async (path: string) => {
          if (path === 'homework_test_access/part_1/student_1/hw_1') {
            return {
              // Top-level still points to v1 (e.g. best-effort update not yet applied),
              // while versions.part_1_v2 holds the full staged grant!
              contentKind: 'ielts_listening',
              versionId: 'part_1_v1',
              teacherId: 'teacher_1',
              createdAt: 1000,
              assetIds: ['asset_v1'],
              versions: {
                part_1_v2: {
                  contentKind: 'ielts_listening',
                  versionId: 'part_1_v2',
                  teacherId: 'teacher_1',
                  createdAt: 1000,
                  publicAudioEligible: true,
                },
              },
            };
          }
          return null;
        },
      };

      const result = await authorizeListeningHomework({
        env: env as never,
        scope: {
          mode: 'homework',
          testId: 'part_1',
          versionId: 'part_1_v2',
          studentId: 'student_1',
          homeworkId: 'hw_1',
          submissionId: 'sub_1',
        },
        authorization: 'Bearer token',
        now: 5000,
      });

      expect(result.grant.versionId).toBe('part_1_v2');
      expect(result.grant.publicAudioEligible).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
